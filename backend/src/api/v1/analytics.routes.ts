// ============================================================================
// AdServe Pro - Analytics API Routes
// Real-time and historical analytics for advertising performance
// ============================================================================

import { Router, Request, Response, NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import { CacheManager } from '../../cache/cache-manager';
import { logger } from '../../utils/logger';

interface RouterDependencies {
  prisma: PrismaClient;
  cacheManager: CacheManager;
}

export function createAnalyticsRouter(deps: RouterDependencies): Router {
  const router = Router();
  const { prisma, cacheManager } = deps;

  // Dashboard overview
  router.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { accountId, period = '7d' } = req.query;

      const periodDays = parseInt(period.toString().replace('d', ''), 10) || 7;
      const startDate = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);

      const cacheKey = `analytics:overview:${accountId || 'all'}:${period}`;
      const cached = await cacheManager.get<any>(cacheKey);
      if (cached) {
        return res.json(cached);
      }

      const where = accountId ? { ad: { accountId: accountId as string } } : {};

      const [impressions, clicks, conversions, campaigns] = await Promise.all([
        prisma.impression.count({
          where: { ...where, timestamp: { gte: startDate } },
        }),
        prisma.click.count({
          where: { ...where, timestamp: { gte: startDate }, isValid: true },
        }),
        prisma.conversion.count({
          where: { ...where, timestamp: { gte: startDate }, isValid: true },
        }),
        prisma.campaign.count({
          where: accountId ? { accountId: accountId as string, status: 'ACTIVE' } : { status: 'ACTIVE' },
        }),
      ]);

      const result = {
        period: { start: startDate, end: new Date() },
        metrics: {
          impressions,
          clicks,
          conversions,
          activeCampaigns: campaigns,
          ctr: impressions > 0 ? ((clicks / impressions) * 100).toFixed(2) : '0',
          cvr: clicks > 0 ? ((conversions / clicks) * 100).toFixed(2) : '0',
        },
      };

      await cacheManager.set(cacheKey, result, { ttl: 300 });
      res.json(result);

    } catch (error) {
      next(error);
    }
  });

  // Time series data
  router.get('/timeseries', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { 
        accountId, 
        campaignId,
        metric = 'impressions',
        granularity = 'day',
        startDate,
        endDate,
      } = req.query;

      const start = startDate ? new Date(startDate as string) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const end = endDate ? new Date(endDate as string) : new Date();

      // Generate time series data
      const data: { date: string; value: number }[] = [];
      const days = Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));

      for (let i = 0; i < days; i++) {
        const date = new Date(start.getTime() + i * 24 * 60 * 60 * 1000);
        const dayStart = new Date(date.setHours(0, 0, 0, 0));
        const dayEnd = new Date(date.setHours(23, 59, 59, 999));

        const where: any = { timestamp: { gte: dayStart, lte: dayEnd } };
        if (accountId) where.ad = { accountId: accountId as string };
        if (campaignId) where.ad = { ...where.ad, campaignId: campaignId as string };

        let value = 0;
        switch (metric) {
          case 'impressions':
            value = await prisma.impression.count({ where });
            break;
          case 'clicks':
            value = await prisma.click.count({ where: { ...where, isValid: true } });
            break;
          case 'conversions':
            value = await prisma.conversion.count({ where: { ...where, isValid: true } });
            break;
        }

        data.push({
          date: dayStart.toISOString().split('T')[0],
          value,
        });
      }

      res.json({
        metric,
        granularity,
        period: { start, end },
        data,
      });

    } catch (error) {
      next(error);
    }
  });

  // Top performers
  router.get('/top-performers', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { accountId, type = 'campaigns', limit = '10' } = req.query;
      const limitNum = Math.min(parseInt(limit as string, 10), 50);

      // Get top campaigns by performance
      const campaigns = await prisma.campaign.findMany({
        where: accountId ? { accountId: accountId as string, status: 'ACTIVE' } : { status: 'ACTIVE' },
        select: {
          id: true,
          name: true,
          status: true,
          objective: true,
          spentAmount: true,
          budgetAmount: true,
          _count: { select: { ads: true } },
        },
        orderBy: { spentAmount: 'desc' },
        take: limitNum,
      });

      res.json({
        type,
        data: campaigns.map(c => ({
          ...c,
          spentAmount: Number(c.spentAmount),
          budgetAmount: Number(c.budgetAmount),
        })),
      });

    } catch (error) {
      next(error);
    }
  });

  // Real-time metrics
  router.get('/realtime', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { accountId } = req.query;
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

      const where = accountId ? { ad: { accountId: accountId as string } } : {};

      const [impressions, clicks, conversions] = await Promise.all([
        prisma.impression.count({
          where: { ...where, timestamp: { gte: fiveMinutesAgo } },
        }),
        prisma.click.count({
          where: { ...where, timestamp: { gte: fiveMinutesAgo }, isValid: true },
        }),
        prisma.conversion.count({
          where: { ...where, timestamp: { gte: fiveMinutesAgo }, isValid: true },
        }),
      ]);

      res.json({
        window: '5m',
        timestamp: new Date().toISOString(),
        metrics: {
          impressions,
          clicks,
          conversions,
          impressionsPerMinute: (impressions / 5).toFixed(1),
          clicksPerMinute: (clicks / 5).toFixed(1),
        },
      });

    } catch (error) {
      next(error);
    }
  });

  // Export data
  router.get('/export', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { 
        accountId, 
        campaignId, 
        type = 'campaigns',
        format = 'json',
        startDate,
        endDate,
      } = req.query;

      const start = startDate ? new Date(startDate as string) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const end = endDate ? new Date(endDate as string) : new Date();

      let data: any[];

      switch (type) {
        case 'campaigns':
          data = await prisma.campaign.findMany({
            where: accountId ? { accountId: accountId as string } : {},
            include: {
              _count: { select: { ads: true, adGroups: true } },
            },
          });
          break;
        case 'ads':
          data = await prisma.ad.findMany({
            where: campaignId ? { campaignId: campaignId as string } : {},
            include: { campaign: { select: { name: true } } },
          });
          break;
        default:
          data = [];
      }

      if (format === 'csv') {
        const csv = convertToCSV(data);
        res.set('Content-Type', 'text/csv');
        res.set('Content-Disposition', `attachment; filename=${type}-export.csv`);
        return res.send(csv);
      }

      res.json({ type, period: { start, end }, data });

    } catch (error) {
      next(error);
    }
  });

  return router;
}

function convertToCSV(data: any[]): string {
  if (data.length === 0) return '';
  
  const headers = Object.keys(data[0]);
  const rows = data.map(item => 
    headers.map(header => {
      const value = item[header];
      if (typeof value === 'object') return JSON.stringify(value);
      return String(value ?? '');
    }).join(',')
  );
  
  return [headers.join(','), ...rows].join('\n');
}
