// ============================================================================
// AdServe Pro - OpenRTB Bidding API Routes
// OpenRTB 2.5/3.0 compliant real-time bidding endpoints
// ============================================================================

import { Router, Request, Response, NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';

import { CacheManager } from '../../cache/cache-manager';
import { KafkaService } from '../../kafka/kafka-service';
import { CTRPredictionService } from '../../ml/ctr-prediction';
import { BudgetPacingService } from '../../core/budget/budget-pacing';
import { FraudDetectionService } from '../../core/fraud/fraud-detection';
import { metrics } from '../../monitoring/metrics';
import { logger } from '../../utils/logger';

interface RouterDependencies {
  prisma: PrismaClient;
  cacheManager: CacheManager;
  kafkaService: KafkaService;
  ctrService: CTRPredictionService;
  budgetService: BudgetPacingService;
  fraudService: FraudDetectionService;
}

export function createBiddingRouter(deps: RouterDependencies): Router {
  const router = Router();
  const { prisma, cacheManager, kafkaService, ctrService, budgetService, fraudService } = deps;

  // OpenRTB 2.5 Bid Request
  router.post('/ortb/2.5', async (req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    const requestId = req.body.id || uuidv4();

    try {
      const bidRequest = req.body;

      // Validate request structure
      if (!bidRequest.imp || bidRequest.imp.length === 0) {
        return res.status(400).json({ error: 'Invalid bid request: missing impressions' });
      }

      // Extract key information
      const imp = bidRequest.imp[0];
      const device = bidRequest.device || {};
      const user = bidRequest.user || {};
      const site = bidRequest.site || {};
      const geo = device.geo || user.geo || {};

      // Fraud check
      const fraudResult = await fraudService.checkRequest({
        requestId,
        ip: device.ip || req.ip || '',
        userAgent: device.ua || req.headers['user-agent'] || '',
        userId: user.id,
        timestamp: Date.now(),
        eventType: 'request',
        deviceType: device.devicetype?.toString(),
        country: geo.country,
        headers: req.headers as Record<string, string>,
      });

      if (fraudResult.blocked) {
        metrics.auctionNoBid.inc({ reason: 'fraud_blocked' });
        return res.json({
          id: requestId,
          seatbid: [],
          nbr: 4, // Suspected non-human traffic
        });
      }

      // Find eligible ads
      const format = imp.banner ? `${imp.banner.w}x${imp.banner.h}` : 'native';
      
      const eligibleAds = await prisma.ad.findMany({
        where: {
          status: 'APPROVED',
          campaign: { status: 'ACTIVE' },
          creative: { format },
        },
        include: {
          campaign: true,
          creative: true,
        },
        take: 50,
      });

      if (eligibleAds.length === 0) {
        metrics.auctionNoBid.inc({ reason: 'no_eligible_ads' });
        return res.json({
          id: requestId,
          seatbid: [],
          nbr: 8, // Unmatched user
        });
      }

      // Score ads with CTR prediction
      const bidFloor = imp.bidfloor || 0.01;
      const scoredAds = await Promise.all(
        eligibleAds.map(async (ad) => {
          const ctr = await ctrService.predict({
            adId: ad.id,
            adType: ad.type,
            adFormat: format,
            adPosition: imp.banner?.pos || 0,
            adQualityScore: ad.qualityScore || 5,
            adHistoricalCtr: 0.02,
            campaignObjective: ad.campaign?.objective || 'CONVERSIONS',
            deviceType: device.devicetype === 1 ? 'mobile' : 'desktop',
            os: device.os || 'unknown',
            browser: 'unknown',
            country: geo.country || 'US',
            region: geo.region || 'unknown',
            city: geo.city || 'unknown',
            language: device.language || 'en',
            siteDomain: site.domain || 'unknown',
            siteCategory: site.cat?.[0] || 'unknown',
            pageUrl: site.page || 'unknown',
            hourOfDay: new Date().getHours(),
            dayOfWeek: new Date().getDay(),
            isWeekend: [0, 6].includes(new Date().getDay()),
            isHoliday: false,
            bidFloor,
            inventoryType: 'display',
            userId: user.id || 'unknown',
          });

          const maxBid = Number(ad.campaign?.maxCpc || 1);
          const ecpm = maxBid * ctr * 1000;
          const bidPrice = ecpm / 1000;

          return { ad, ctr, ecpm, bidPrice };
        })
      );

      // Filter by floor price and sort
      const validBids = scoredAds
        .filter(b => b.bidPrice >= bidFloor)
        .sort((a, b) => b.ecpm - a.ecpm);

      if (validBids.length === 0) {
        metrics.auctionNoBid.inc({ reason: 'below_floor' });
        return res.json({
          id: requestId,
          seatbid: [],
        });
      }

      // Select winner
      const winner = validBids[0];

      // Check budget
      const budgetAvailable = await budgetService.reserveBudget(
        winner.ad.campaignId,
        winner.bidPrice
      );

      if (!budgetAvailable) {
        metrics.budgetExhausted.inc({ type: 'daily', campaign_id: winner.ad.campaignId });
        // Try next best
        const nextWinner = validBids[1];
        if (!nextWinner) {
          return res.json({ id: requestId, seatbid: [] });
        }
      }

      // Build OpenRTB response
      const bidId = uuidv4();
      const baseUrl = process.env.TRACKING_BASE_URL || 'https://track.adserve.pro';

      const response = {
        id: requestId,
        seatbid: [{
          seat: winner.ad.accountId,
          bid: [{
            id: bidId,
            impid: imp.id,
            price: Number(winner.bidPrice.toFixed(4)),
            nurl: `${baseUrl}/win?bid=${bidId}&price=\${AUCTION_PRICE}`,
            burl: `${baseUrl}/impression?iid=${bidId}&aid=${winner.ad.id}`,
            adm: JSON.stringify(winner.ad.creative?.content || {}),
            adid: winner.ad.id,
            adomain: ['advertiser.com'],
            cid: winner.ad.campaignId,
            crid: winner.ad.creativeId,
            w: imp.banner?.w,
            h: imp.banner?.h,
          }],
        }],
        cur: 'USD',
      };

      // Cache bid data
      await cacheManager.set(`bid:${bidId}`, {
        requestId,
        adId: winner.ad.id,
        campaignId: winner.ad.campaignId,
        accountId: winner.ad.accountId,
        bidPrice: winner.bidPrice,
        timestamp: Date.now(),
      }, { ttl: 3600 });

      // Track metrics
      const latency = Date.now() - startTime;
      metrics.auctionLatency.observe({ status: 'success' }, latency);
      metrics.auctionBid.inc({ status: 'win' });
      metrics.winningBidPrice.observe(winner.bidPrice);

      logger.debug('Bid response sent', {
        requestId,
        bidId,
        price: winner.bidPrice,
        latencyMs: latency,
      });

      res.json(response);

    } catch (error) {
      logger.error('Bidding error', { requestId, error });
      metrics.auctionError.inc();
      
      res.json({
        id: requestId,
        seatbid: [],
        nbr: 1, // Technical error
      });
    }
  });

  // Win notification
  router.get('/win', async (req: Request, res: Response) => {
    const { bid: bidId, price } = req.query;

    if (!bidId) {
      return res.status(400).send();
    }

    try {
      const bidData = await cacheManager.get<any>(`bid:${bidId}`);
      
      if (bidData) {
        const winPrice = parseFloat(price as string) || bidData.bidPrice;
        
        // Record spend
        await budgetService.recordSpend({
          campaignId: bidData.campaignId,
          accountId: bidData.accountId,
          adId: bidData.adId,
          amount: winPrice,
          eventType: 'impression',
          timestamp: Date.now(),
        });

        logger.info('Bid won', { bidId, winPrice });
      }

      res.status(204).send();

    } catch (error) {
      logger.error('Win notification error', { bidId, error });
      res.status(500).send();
    }
  });

  // Health check for SSP integration
  router.get('/health', (req: Request, res: Response) => {
    res.json({
      status: 'ok',
      version: '2.5',
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
