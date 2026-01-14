// ============================================================================
// AdServe Pro - Ads API Routes
// RESTful API for ad serving, impressions, clicks, and RTB integration
// ============================================================================

import { Router, Request, Response, NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';

import { CacheManager } from '../../cache/cache-manager';
import { KafkaService, EventType } from '../../kafka/kafka-service';
import { CTRPredictionService } from '../../ml/ctr-prediction';
import { BudgetPacingService } from '../../core/budget/budget-pacing';
import { FraudDetectionService } from '../../core/fraud/fraud-detection';
import { metrics } from '../../monitoring/metrics';
import { logger } from '../../utils/logger';

// ============================================================================
// Types
// ============================================================================

interface RouterDependencies {
  prisma: PrismaClient;
  cacheManager: CacheManager;
  kafkaService: KafkaService;
  ctrService: CTRPredictionService;
  budgetService: BudgetPacingService;
  fraudService: FraudDetectionService;
}

// ============================================================================
// Validation Schemas
// ============================================================================

const AdRequestSchema = z.object({
  placement: z.string().min(1),
  format: z.string().optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  userId: z.string().optional(),
  sessionId: z.string().optional(),
  deviceType: z.enum(['mobile', 'desktop', 'tablet', 'tv']).optional(),
  os: z.string().optional(),
  browser: z.string().optional(),
  country: z.string().length(2).optional(),
  region: z.string().optional(),
  city: z.string().optional(),
  language: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  categories: z.array(z.string()).optional(),
  pageUrl: z.string().url().optional(),
  referrer: z.string().optional(),
  ip: z.string().optional(),
});

const ImpressionSchema = z.object({
  adId: z.string().uuid(),
  requestId: z.string(),
  viewTime: z.number().positive().optional(),
  viewable: z.boolean().optional(),
});

const ClickSchema = z.object({
  impressionId: z.string().uuid(),
  adId: z.string().uuid(),
  redirectUrl: z.string().url().optional(),
});

const ConversionSchema = z.object({
  clickId: z.string().uuid().optional(),
  adId: z.string().uuid(),
  type: z.enum(['purchase', 'lead', 'signup', 'add_to_cart', 'custom']),
  value: z.number().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  orderId: z.string().optional(),
  products: z.array(z.object({
    id: z.string(),
    quantity: z.number().positive().optional(),
    price: z.number().nonnegative().optional(),
  })).optional(),
});

// ============================================================================
// Router Factory
// ============================================================================

export function createAdsRouter(deps: RouterDependencies): Router {
  const router = Router();
  const { prisma, cacheManager, kafkaService, ctrService, budgetService, fraudService } = deps;

  // ==========================================================================
  // Ad Request Endpoint (Main Ad Serving)
  // ==========================================================================

  router.post('/serve', async (req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    const requestId = uuidv4();

    try {
      // Validate request
      const validatedData = AdRequestSchema.parse(req.body);

      // Fraud check
      const fraudResult = await fraudService.checkRequest({
        requestId,
        ip: req.ip || validatedData.ip || '',
        userAgent: req.headers['user-agent'] || '',
        userId: validatedData.userId,
        sessionId: validatedData.sessionId,
        timestamp: Date.now(),
        eventType: 'request',
        deviceType: validatedData.deviceType,
        country: validatedData.country,
        headers: req.headers as Record<string, string>,
      });

      if (fraudResult.blocked) {
        logger.warn('Ad request blocked by fraud detection', {
          requestId,
          score: fraudResult.score,
          reasons: fraudResult.reasons.map(r => r.type),
        });
        
        return res.status(204).send(); // No content for blocked requests
      }

      // Find eligible ads
      const eligibleAds = await findEligibleAds(prisma, cacheManager, {
        format: validatedData.format || `${validatedData.width}x${validatedData.height}`,
        placement: validatedData.placement,
        country: validatedData.country,
        deviceType: validatedData.deviceType,
        categories: validatedData.categories,
        keywords: validatedData.keywords,
      });

      if (eligibleAds.length === 0) {
        metrics.auctionNoBid.inc({ reason: 'no_eligible_ads' });
        return res.status(204).send();
      }

      // Score ads with CTR prediction
      const scoredAds = await Promise.all(
        eligibleAds.map(async (ad) => {
          const ctr = await ctrService.predict({
            adId: ad.id,
            adType: ad.type,
            adFormat: ad.format,
            adPosition: 1,
            adQualityScore: ad.qualityScore || 5,
            adHistoricalCtr: ad.historicalCtr || 0.02,
            campaignObjective: ad.campaign?.objective || 'conversions',
            deviceType: validatedData.deviceType || 'mobile',
            os: validatedData.os || 'unknown',
            browser: validatedData.browser || 'unknown',
            country: validatedData.country || 'US',
            region: validatedData.region || 'unknown',
            city: validatedData.city || 'unknown',
            language: validatedData.language || 'en',
            siteDomain: new URL(validatedData.pageUrl || 'https://unknown.com').hostname,
            siteCategory: validatedData.categories?.[0] || 'unknown',
            pageUrl: validatedData.pageUrl || 'unknown',
            hourOfDay: new Date().getHours(),
            dayOfWeek: new Date().getDay(),
            isWeekend: [0, 6].includes(new Date().getDay()),
            isHoliday: false,
            bidFloor: 0,
            inventoryType: 'display',
            userId: validatedData.userId || 'unknown',
          });

          // Calculate eCPM
          const ecpm = ad.maxBid * ctr * 1000;

          return { ad, ctr, ecpm };
        })
      );

      // Select winning ad
      scoredAds.sort((a, b) => b.ecpm - a.ecpm);
      const winner = scoredAds[0];

      if (!winner) {
        return res.status(204).send();
      }

      // Check budget
      const budgetAvailable = await budgetService.reserveBudget(
        winner.ad.campaignId,
        winner.ad.maxBid * winner.ctr
      );

      if (!budgetAvailable) {
        metrics.budgetExhausted.inc({ type: 'daily', campaign_id: winner.ad.campaignId });
        // Try next ad
        const nextWinner = scoredAds[1];
        if (!nextWinner) {
          return res.status(204).send();
        }
      }

      // Generate impression tracking URLs
      const impressionId = uuidv4();
      const baseUrl = process.env.TRACKING_BASE_URL || 'https://track.adserve.pro';

      const response = {
        requestId,
        ad: {
          id: winner.ad.id,
          type: winner.ad.type,
          format: winner.ad.format,
          creative: winner.ad.creative,
          headline: winner.ad.headline,
          description: winner.ad.description,
          displayUrl: winner.ad.displayUrl,
          clickUrl: `${baseUrl}/click?iid=${impressionId}&aid=${winner.ad.id}`,
          impressionUrl: `${baseUrl}/impression?iid=${impressionId}&aid=${winner.ad.id}`,
          finalUrl: winner.ad.finalUrl,
        },
        tracking: {
          impressionId,
          impressionPixel: `${baseUrl}/pixel/${impressionId}.gif`,
          viewabilityScript: `${baseUrl}/viewability.js?iid=${impressionId}`,
        },
        metadata: {
          ctr: winner.ctr,
          latencyMs: Date.now() - startTime,
        },
      };

      // Cache impression data for click tracking
      await cacheManager.set(`impression:${impressionId}`, {
        adId: winner.ad.id,
        campaignId: winner.ad.campaignId,
        accountId: winner.ad.accountId,
        userId: validatedData.userId,
        requestId,
        timestamp: Date.now(),
        cost: winner.ad.maxBid * winner.ctr,
      }, { ttl: 86400 }); // 24 hours

      // Publish impression event (async)
      kafkaService.publishImpression({
        impressionId,
        adId: winner.ad.id,
        campaignId: winner.ad.campaignId,
        userId: validatedData.userId,
        cost: winner.ad.maxBid * winner.ctr,
        context: {
          requestId,
          format: validatedData.format,
          placement: validatedData.placement,
          country: validatedData.country,
          deviceType: validatedData.deviceType,
          ctr: winner.ctr,
        },
      }).catch(err => logger.error('Failed to publish impression', { err }));

      metrics.impressionsTotal.inc({ campaign_id: winner.ad.campaignId, ad_type: winner.ad.type });
      metrics.auctionBid.inc({ status: 'win' });

      res.json(response);

    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          error: 'Validation Error',
          details: error.errors,
        });
      }
      next(error);
    }
  });

  // ==========================================================================
  // Impression Tracking
  // ==========================================================================

  router.get('/impression', async (req: Request, res: Response) => {
    const { iid: impressionId, aid: adId } = req.query;

    if (!impressionId || !adId) {
      return res.status(400).send();
    }

    try {
      // Get impression data from cache
      const impressionData = await cacheManager.get<any>(`impression:${impressionId}`);

      if (impressionData) {
        // Record impression in database (async)
        prisma.impression.create({
          data: {
            id: impressionId as string,
            requestId: impressionData.requestId,
            adId: impressionData.adId,
            userId: impressionData.userId,
            winningBid: impressionData.cost,
            timestamp: new Date(),
            deviceType: req.query.dt as string,
            country: req.query.cc as string,
          },
        }).catch(err => logger.error('Failed to record impression', { err }));
      }

      // Return 1x1 transparent GIF
      const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
      res.set('Content-Type', 'image/gif');
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(gif);

    } catch (error) {
      logger.error('Impression tracking error', { impressionId, error });
      res.status(500).send();
    }
  });

  // Pixel endpoint (alternative to impression)
  router.get('/pixel/:impressionId.gif', async (req: Request, res: Response) => {
    const { impressionId } = req.params;

    // Same logic as /impression
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    res.set('Content-Type', 'image/gif');
    res.set('Cache-Control', 'no-store');
    res.send(gif);
  });

  // ==========================================================================
  // Click Tracking
  // ==========================================================================

  router.get('/click', async (req: Request, res: Response) => {
    const { iid: impressionId, aid: adId } = req.query;

    if (!impressionId || !adId) {
      return res.status(400).json({ error: 'Missing parameters' });
    }

    try {
      // Get impression data
      const impressionData = await cacheManager.get<any>(`impression:${impressionId}`);

      if (!impressionData) {
        logger.warn('Click for unknown impression', { impressionId });
        return res.redirect(302, 'https://adserve.pro');
      }

      // Fraud check for click
      const fraudResult = await fraudService.checkRequest({
        requestId: uuidv4(),
        ip: req.ip || '',
        userAgent: req.headers['user-agent'] || '',
        userId: impressionData.userId,
        sessionId: impressionId as string,
        timestamp: Date.now(),
        eventType: 'click',
      });

      const clickId = uuidv4();
      const isValid = !fraudResult.blocked;

      // Record click
      await prisma.click.create({
        data: {
          id: clickId,
          impressionId: impressionId as string,
          adId: impressionData.adId,
          userId: impressionData.userId,
          cost: impressionData.cost,
          isValid,
          fraudScore: fraudResult.score,
          fraudFlags: fraudResult.reasons.map(r => r.type),
          timestamp: new Date(),
          deviceType: req.query.dt as string,
          country: req.query.cc as string,
        },
      });

      // Record spend
      if (isValid) {
        await budgetService.recordSpend({
          campaignId: impressionData.campaignId,
          accountId: impressionData.accountId,
          adId: impressionData.adId,
          amount: impressionData.cost,
          eventType: 'click',
          timestamp: Date.now(),
        });

        metrics.clicksTotal.inc({ campaign_id: impressionData.campaignId });
      }

      // Publish click event
      kafkaService.publishClick({
        clickId,
        impressionId: impressionId as string,
        adId: impressionData.adId,
        campaignId: impressionData.campaignId,
        userId: impressionData.userId,
        cost: impressionData.cost,
        context: {
          isValid,
          fraudScore: fraudResult.score,
        },
      }).catch(err => logger.error('Failed to publish click', { err }));

      // Get ad final URL
      const ad = await prisma.ad.findUnique({
        where: { id: impressionData.adId },
        select: { finalUrl: true },
      });

      // Redirect to advertiser landing page
      const redirectUrl = ad?.finalUrl || 'https://adserve.pro';
      res.redirect(302, redirectUrl);

    } catch (error) {
      logger.error('Click tracking error', { impressionId, error });
      res.redirect(302, 'https://adserve.pro');
    }
  });

  // ==========================================================================
  // Conversion Tracking
  // ==========================================================================

  router.post('/conversion', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validatedData = ConversionSchema.parse(req.body);
      const conversionId = uuidv4();

      // Get click/ad data
      let clickData: any = null;
      if (validatedData.clickId) {
        clickData = await prisma.click.findUnique({
          where: { id: validatedData.clickId },
          include: { ad: true },
        });
      }

      const adId = validatedData.adId || clickData?.adId;
      const ad = await prisma.ad.findUnique({
        where: { id: adId },
        include: { campaign: true },
      });

      if (!ad) {
        return res.status(404).json({ error: 'Ad not found' });
      }

      // Create conversion record
      const conversion = await prisma.conversion.create({
        data: {
          id: conversionId,
          clickId: validatedData.clickId,
          adId,
          accountId: ad.accountId,
          type: validatedData.type.toUpperCase() as any,
          value: validatedData.value || 0,
          currency: validatedData.currency || 'USD',
          orderId: validatedData.orderId,
          productIds: validatedData.products?.map(p => p.id) || [],
          quantity: validatedData.products?.reduce((sum, p) => sum + (p.quantity || 1), 0) || 1,
          isValid: true,
          timestamp: new Date(),
        },
      });

      // Publish conversion event
      kafkaService.publishConversion({
        conversionId,
        clickId: validatedData.clickId,
        adId,
        campaignId: ad.campaignId,
        accountId: ad.accountId,
        value: validatedData.value || 0,
        type: validatedData.type,
        context: {
          orderId: validatedData.orderId,
          products: validatedData.products,
        },
      }).catch(err => logger.error('Failed to publish conversion', { err }));

      metrics.conversionsTotal.inc({ campaign_id: ad.campaignId, type: validatedData.type });

      res.status(201).json({
        conversionId,
        status: 'recorded',
      });

    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          error: 'Validation Error',
          details: error.errors,
        });
      }
      next(error);
    }
  });

  // ==========================================================================
  // Ad CRUD Operations
  // ==========================================================================

  // Get ad by ID
  router.get('/:adId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { adId } = req.params;

      // Try cache first
      const cached = await cacheManager.get<any>(`ad:${adId}`);
      if (cached) {
        return res.json(cached);
      }

      const ad = await prisma.ad.findUnique({
        where: { id: adId },
        include: {
          campaign: true,
          adGroup: true,
          creative: true,
        },
      });

      if (!ad) {
        return res.status(404).json({ error: 'Ad not found' });
      }

      // Cache for future requests
      await cacheManager.set(`ad:${adId}`, ad, { ttl: 300 });

      res.json(ad);

    } catch (error) {
      next(error);
    }
  });

  // List ads with filtering
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const {
        campaignId,
        adGroupId,
        status,
        type,
        page = '1',
        limit = '20',
      } = req.query;

      const pageNum = parseInt(page as string, 10);
      const limitNum = Math.min(parseInt(limit as string, 10), 100);

      const where: any = {};
      if (campaignId) where.campaignId = campaignId;
      if (adGroupId) where.adGroupId = adGroupId;
      if (status) where.status = status;
      if (type) where.type = type;

      const [ads, total] = await Promise.all([
        prisma.ad.findMany({
          where,
          include: {
            campaign: { select: { name: true, status: true } },
            adGroup: { select: { name: true } },
          },
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
          orderBy: { createdAt: 'desc' },
        }),
        prisma.ad.count({ where }),
      ]);

      res.json({
        data: ads,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          pages: Math.ceil(total / limitNum),
        },
      });

    } catch (error) {
      next(error);
    }
  });

  return router;
}

// ============================================================================
// Helper Functions
// ============================================================================

async function findEligibleAds(
  prisma: PrismaClient,
  cacheManager: CacheManager,
  criteria: {
    format?: string;
    placement: string;
    country?: string;
    deviceType?: string;
    categories?: string[];
    keywords?: string[];
  }
): Promise<any[]> {
  // Try cache first
  const cacheKey = `eligible_ads:${criteria.format}:${criteria.country}:${criteria.deviceType}`;
  const cached = await cacheManager.get<any[]>(cacheKey);
  
  if (cached) {
    return cached;
  }

  // Query database for eligible ads
  const ads = await prisma.ad.findMany({
    where: {
      status: 'APPROVED',
      campaign: {
        status: 'ACTIVE',
        startDate: { lte: new Date() },
        OR: [
          { endDate: null },
          { endDate: { gte: new Date() } },
        ],
      },
    },
    include: {
      campaign: {
        select: {
          id: true,
          name: true,
          objective: true,
          budgetAmount: true,
          spentAmount: true,
          maxCpc: true,
          targetingConfig: true,
        },
      },
      creative: true,
    },
    take: 100,
  });

  // Filter by targeting
  const eligible = ads.filter(ad => {
    const targeting = ad.campaign?.targetingConfig as any || {};
    
    // Check geo targeting
    if (targeting.countries?.length && criteria.country) {
      if (!targeting.countries.includes(criteria.country)) {
        return false;
      }
    }

    // Check device targeting
    if (targeting.devices?.length && criteria.deviceType) {
      if (!targeting.devices.includes(criteria.deviceType)) {
        return false;
      }
    }

    // Check format
    if (criteria.format) {
      const [width, height] = criteria.format.split('x').map(Number);
      const creativeFormat = ad.creative?.format;
      if (creativeFormat && creativeFormat !== criteria.format) {
        return false;
      }
    }

    return true;
  }).map(ad => ({
    id: ad.id,
    campaignId: ad.campaign?.id,
    accountId: ad.accountId,
    type: ad.type,
    format: ad.creative?.format || '300x250',
    creative: ad.creative?.content,
    headline: ad.headline,
    description: ad.description,
    displayUrl: ad.displayUrl,
    finalUrl: ad.finalUrl,
    maxBid: Number(ad.campaign?.maxCpc || 1),
    qualityScore: ad.qualityScore || 5,
    historicalCtr: 0.02, // Would come from analytics
    campaign: ad.campaign,
  }));

  // Cache results
  await cacheManager.set(cacheKey, eligible, { ttl: 60 });

  return eligible;
}
