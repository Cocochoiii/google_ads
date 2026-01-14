// ============================================================================
// AdServe Pro - Campaigns API Routes
// Full CRUD operations for campaign management
// ============================================================================

import { Router, Request, Response, NextFunction } from 'express';
import { PrismaClient, CampaignStatus, CampaignObjective, BiddingStrategy } from '@prisma/client';
import { z } from 'zod';

import { CacheManager } from '../../cache/cache-manager';
import { KafkaService, EventType } from '../../kafka/kafka-service';
import { logger } from '../../utils/logger';

// ============================================================================
// Types
// ============================================================================

interface RouterDependencies {
  prisma: PrismaClient;
  cacheManager: CacheManager;
  kafkaService: KafkaService;
}

// ============================================================================
// Validation Schemas
// ============================================================================

const CreateCampaignSchema = z.object({
  name: z.string().min(1).max(255),
  accountId: z.string().uuid(),
  objective: z.nativeEnum(CampaignObjective),
  type: z.enum(['SEARCH', 'DISPLAY', 'VIDEO', 'SHOPPING', 'APP', 'PERFORMANCE_MAX']).optional(),
  
  // Budget
  budgetType: z.enum(['DAILY', 'LIFETIME', 'MONTHLY']).optional(),
  budgetAmount: z.number().positive(),
  totalBudget: z.number().positive().optional(),
  
  // Bidding
  biddingStrategy: z.nativeEnum(BiddingStrategy).optional(),
  targetCpa: z.number().positive().optional(),
  targetRoas: z.number().positive().optional(),
  maxCpc: z.number().positive().optional(),
  maxCpm: z.number().positive().optional(),
  
  // Schedule
  startDate: z.string().datetime(),
  endDate: z.string().datetime().optional(),
  dayParting: z.record(z.array(z.number())).optional(),
  
  // Targeting
  geoTargets: z.array(z.string()).optional(),
  languageTargets: z.array(z.string()).optional(),
  deviceTargets: z.array(z.string()).optional(),
  targetingConfig: z.record(z.any()).optional(),
  
  // Advanced
  frequencyCap: z.object({
    impressions: z.number().positive(),
    period: z.enum(['hour', 'day', 'week', 'month']),
  }).optional(),
  pacing: z.enum(['STANDARD', 'ACCELERATED']).optional(),
  attributionWindow: z.number().positive().optional(),
});

const UpdateCampaignSchema = CreateCampaignSchema.partial().extend({
  status: z.nativeEnum(CampaignStatus).optional(),
});

const BulkOperationSchema = z.object({
  campaignIds: z.array(z.string().uuid()).min(1).max(100),
  operation: z.enum(['pause', 'resume', 'archive', 'delete']),
});

// ============================================================================
// Router Factory
// ============================================================================

export function createCampaignRouter(deps: RouterDependencies): Router {
  const router = Router();
  const { prisma, cacheManager, kafkaService } = deps;

  // ==========================================================================
  // List Campaigns
  // ==========================================================================

  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const {
        accountId,
        organizationId,
        status,
        objective,
        search,
        sortBy = 'createdAt',
        sortOrder = 'desc',
        page = '1',
        limit = '20',
      } = req.query;

      const pageNum = parseInt(page as string, 10);
      const limitNum = Math.min(parseInt(limit as string, 10), 100);

      // Build where clause
      const where: any = {};
      if (accountId) where.accountId = accountId;
      if (organizationId) where.organizationId = organizationId;
      if (status) where.status = status;
      if (objective) where.objective = objective;
      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { id: { contains: search } },
        ];
      }

      // Execute query with pagination
      const [campaigns, total] = await Promise.all([
        prisma.campaign.findMany({
          where,
          include: {
            account: { select: { name: true } },
            _count: { select: { ads: true, adGroups: true } },
          },
          orderBy: { [sortBy as string]: sortOrder },
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
        }),
        prisma.campaign.count({ where }),
      ]);

      // Add computed metrics
      const campaignsWithMetrics = campaigns.map(campaign => ({
        ...campaign,
        metrics: {
          impressions: 0,
          clicks: 0,
          conversions: 0,
          spend: Number(campaign.spentAmount),
          ctr: 0,
          cvr: 0,
          cpa: 0,
          roas: 0,
        },
      }));

      res.json({
        data: campaignsWithMetrics,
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

  // ==========================================================================
  // Get Campaign by ID
  // ==========================================================================

  router.get('/:campaignId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { campaignId } = req.params;

      // Try cache first
      const cacheKey = `campaign:${campaignId}`;
      const cached = await cacheManager.get<any>(cacheKey);
      if (cached) {
        return res.json(cached);
      }

      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        include: {
          account: true,
          organization: { select: { name: true } },
          adGroups: {
            include: {
              _count: { select: { ads: true } },
            },
          },
          audienceTargets: {
            include: { audience: true },
          },
          budgetAlerts: true,
          experiments: true,
        },
      });

      if (!campaign) {
        return res.status(404).json({ error: 'Campaign not found' });
      }

      // Cache for future requests
      await cacheManager.set(cacheKey, campaign, { ttl: 300 });

      res.json(campaign);

    } catch (error) {
      next(error);
    }
  });

  // ==========================================================================
  // Create Campaign
  // ==========================================================================

  router.post('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validatedData = CreateCampaignSchema.parse(req.body);

      // Get account's organization
      const account = await prisma.account.findUnique({
        where: { id: validatedData.accountId },
        select: { organizationId: true },
      });

      if (!account) {
        return res.status(404).json({ error: 'Account not found' });
      }

      // Create campaign
      const campaign = await prisma.campaign.create({
        data: {
          organizationId: account.organizationId,
          accountId: validatedData.accountId,
          name: validatedData.name,
          status: CampaignStatus.DRAFT,
          objective: validatedData.objective,
          type: validatedData.type as any || 'DISPLAY',
          
          budgetType: validatedData.budgetType as any || 'DAILY',
          budgetAmount: validatedData.budgetAmount,
          totalBudget: validatedData.totalBudget,
          spentAmount: 0,
          
          biddingStrategy: validatedData.biddingStrategy || BiddingStrategy.MAXIMIZE_CLICKS,
          targetCpa: validatedData.targetCpa,
          targetRoas: validatedData.targetRoas,
          maxCpc: validatedData.maxCpc,
          maxCpm: validatedData.maxCpm,
          
          startDate: new Date(validatedData.startDate),
          endDate: validatedData.endDate ? new Date(validatedData.endDate) : null,
          dayParting: validatedData.dayParting,
          
          geoTargets: validatedData.geoTargets || [],
          languageTargets: validatedData.languageTargets || [],
          deviceTargets: validatedData.deviceTargets || [],
          targetingConfig: validatedData.targetingConfig || {},
          
          frequencyCap: validatedData.frequencyCap,
          pacing: validatedData.pacing as any || 'STANDARD',
          attributionWindow: validatedData.attributionWindow || 30,
        },
        include: {
          account: { select: { name: true } },
        },
      });

      // Create default budget alerts
      await prisma.budgetAlert.createMany({
        data: [
          { campaignId: campaign.id, type: 'SPEND_PERCENTAGE', threshold: 50 },
          { campaignId: campaign.id, type: 'SPEND_PERCENTAGE', threshold: 80 },
          { campaignId: campaign.id, type: 'SPEND_PERCENTAGE', threshold: 100 },
        ],
      });

      // Publish event
      kafkaService.publish({
        eventId: `campaign_created_${campaign.id}`,
        eventType: EventType.CAMPAIGN_UPDATE,
        timestamp: Date.now(),
        campaignId: campaign.id,
        accountId: campaign.accountId,
        data: { action: 'created', campaignName: campaign.name },
        source: 'campaign-api',
        version: '1.0',
      }).catch(err => logger.error('Failed to publish campaign event', { err }));

      logger.info('Campaign created', { campaignId: campaign.id, name: campaign.name });

      res.status(201).json(campaign);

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
  // Update Campaign
  // ==========================================================================

  router.patch('/:campaignId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { campaignId } = req.params;
      const validatedData = UpdateCampaignSchema.parse(req.body);

      // Check if campaign exists
      const existing = await prisma.campaign.findUnique({
        where: { id: campaignId },
      });

      if (!existing) {
        return res.status(404).json({ error: 'Campaign not found' });
      }

      // Build update data
      const updateData: any = {};
      
      if (validatedData.name) updateData.name = validatedData.name;
      if (validatedData.status) updateData.status = validatedData.status;
      if (validatedData.objective) updateData.objective = validatedData.objective;
      if (validatedData.budgetAmount) updateData.budgetAmount = validatedData.budgetAmount;
      if (validatedData.totalBudget) updateData.totalBudget = validatedData.totalBudget;
      if (validatedData.biddingStrategy) updateData.biddingStrategy = validatedData.biddingStrategy;
      if (validatedData.targetCpa) updateData.targetCpa = validatedData.targetCpa;
      if (validatedData.targetRoas) updateData.targetRoas = validatedData.targetRoas;
      if (validatedData.maxCpc) updateData.maxCpc = validatedData.maxCpc;
      if (validatedData.startDate) updateData.startDate = new Date(validatedData.startDate);
      if (validatedData.endDate) updateData.endDate = new Date(validatedData.endDate);
      if (validatedData.geoTargets) updateData.geoTargets = validatedData.geoTargets;
      if (validatedData.languageTargets) updateData.languageTargets = validatedData.languageTargets;
      if (validatedData.deviceTargets) updateData.deviceTargets = validatedData.deviceTargets;
      if (validatedData.targetingConfig) updateData.targetingConfig = validatedData.targetingConfig;

      const campaign = await prisma.campaign.update({
        where: { id: campaignId },
        data: updateData,
        include: {
          account: { select: { name: true } },
        },
      });

      // Invalidate cache
      await cacheManager.delete(`campaign:${campaignId}`);
      await cacheManager.invalidatePattern(`eligible_ads:`);

      // Publish event
      kafkaService.publish({
        eventId: `campaign_updated_${campaign.id}`,
        eventType: EventType.CAMPAIGN_UPDATE,
        timestamp: Date.now(),
        campaignId: campaign.id,
        accountId: campaign.accountId,
        data: { 
          action: 'updated', 
          changes: Object.keys(validatedData),
        },
        source: 'campaign-api',
        version: '1.0',
      }).catch(err => logger.error('Failed to publish campaign event', { err }));

      logger.info('Campaign updated', { campaignId, changes: Object.keys(validatedData) });

      res.json(campaign);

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
  // Delete Campaign
  // ==========================================================================

  router.delete('/:campaignId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { campaignId } = req.params;
      const { permanent } = req.query;

      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
      });

      if (!campaign) {
        return res.status(404).json({ error: 'Campaign not found' });
      }

      if (permanent === 'true') {
        // Hard delete
        await prisma.campaign.delete({
          where: { id: campaignId },
        });
      } else {
        // Soft delete (archive)
        await prisma.campaign.update({
          where: { id: campaignId },
          data: {
            status: CampaignStatus.ARCHIVED,
            deletedAt: new Date(),
          },
        });
      }

      // Invalidate cache
      await cacheManager.delete(`campaign:${campaignId}`);

      logger.info('Campaign deleted', { campaignId, permanent });

      res.status(204).send();

    } catch (error) {
      next(error);
    }
  });

  // ==========================================================================
  // Bulk Operations
  // ==========================================================================

  router.post('/bulk', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validatedData = BulkOperationSchema.parse(req.body);
      const { campaignIds, operation } = validatedData;

      let statusUpdate: CampaignStatus;
      switch (operation) {
        case 'pause':
          statusUpdate = CampaignStatus.PAUSED;
          break;
        case 'resume':
          statusUpdate = CampaignStatus.ACTIVE;
          break;
        case 'archive':
          statusUpdate = CampaignStatus.ARCHIVED;
          break;
        case 'delete':
          await prisma.campaign.updateMany({
            where: { id: { in: campaignIds } },
            data: { deletedAt: new Date(), status: CampaignStatus.ARCHIVED },
          });
          return res.json({ success: true, affected: campaignIds.length });
        default:
          return res.status(400).json({ error: 'Invalid operation' });
      }

      const result = await prisma.campaign.updateMany({
        where: { id: { in: campaignIds } },
        data: { status: statusUpdate },
      });

      // Invalidate caches
      for (const id of campaignIds) {
        await cacheManager.delete(`campaign:${id}`);
      }

      logger.info('Bulk campaign operation', { operation, count: result.count });

      res.json({
        success: true,
        affected: result.count,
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
  // Campaign Statistics
  // ==========================================================================

  router.get('/:campaignId/stats', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { campaignId } = req.params;
      const { startDate, endDate, granularity = 'day' } = req.query;

      const start = startDate ? new Date(startDate as string) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const end = endDate ? new Date(endDate as string) : new Date();

      // Get aggregated stats
      const [impressions, clicks, conversions] = await Promise.all([
        prisma.impression.count({
          where: {
            ad: { campaignId },
            timestamp: { gte: start, lte: end },
          },
        }),
        prisma.click.count({
          where: {
            ad: { campaignId },
            timestamp: { gte: start, lte: end },
            isValid: true,
          },
        }),
        prisma.conversion.count({
          where: {
            ad: { campaignId },
            timestamp: { gte: start, lte: end },
            isValid: true,
          },
        }),
      ]);

      // Get spend
      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { spentAmount: true, budgetAmount: true },
      });

      const spend = Number(campaign?.spentAmount || 0);
      const budget = Number(campaign?.budgetAmount || 0);

      // Calculate metrics
      const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
      const cvr = clicks > 0 ? (conversions / clicks) * 100 : 0;
      const cpc = clicks > 0 ? spend / clicks : 0;
      const cpa = conversions > 0 ? spend / conversions : 0;

      res.json({
        campaignId,
        period: { start, end },
        metrics: {
          impressions,
          clicks,
          conversions,
          spend,
          budget,
          budgetUtilization: budget > 0 ? (spend / budget) * 100 : 0,
          ctr: Number(ctr.toFixed(2)),
          cvr: Number(cvr.toFixed(2)),
          cpc: Number(cpc.toFixed(2)),
          cpa: Number(cpa.toFixed(2)),
        },
      });

    } catch (error) {
      next(error);
    }
  });

  return router;
}
