// ============================================================================
// AdServe Pro - Budget Pacing Service
// Google-level implementation for intelligent budget distribution
// Supports: Daily/Lifetime budgets, ASAP/Standard pacing, ML optimization
// ============================================================================

import { Redis } from 'ioredis';
import { EventEmitter } from 'events';
import { metrics } from '../monitoring/metrics';
import { logger } from '../utils/logger';

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface BudgetConfig {
  campaignId: string;
  accountId: string;
  
  // Budget settings
  dailyBudget: number;
  totalBudget?: number;
  spentToday: number;
  spentTotal: number;
  
  // Pacing settings
  pacingType: PacingType;
  startDate: Date;
  endDate?: Date;
  
  // Bid settings
  maxBid: number;
  targetCpa?: number;
  targetRoas?: number;
  
  // Schedule
  dayParting?: DayPartingConfig;
  
  // Status
  status: CampaignStatus;
}

export enum PacingType {
  STANDARD = 'STANDARD',     // Spread evenly throughout the day
  ACCELERATED = 'ACCELERATED', // Spend as fast as possible
  OPTIMIZED = 'OPTIMIZED',   // ML-optimized pacing
}

export enum CampaignStatus {
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
  BUDGET_LIMITED = 'BUDGET_LIMITED',
  DAILY_BUDGET_EXHAUSTED = 'DAILY_BUDGET_EXHAUSTED',
  LIFETIME_BUDGET_EXHAUSTED = 'LIFETIME_BUDGET_EXHAUSTED',
}

export interface DayPartingConfig {
  enabled: boolean;
  timezone: string;
  schedule: {
    [day: number]: number[]; // day (0-6) -> hours enabled (0-23)
  };
  bidMultipliers?: {
    [hour: number]: number; // hour -> multiplier
  };
}

export interface PacingState {
  campaignId: string;
  timestamp: number;
  
  // Budget state
  dailyBudget: number;
  dailySpent: number;
  dailyRemaining: number;
  lifetimeBudget?: number;
  lifetimeSpent: number;
  lifetimeRemaining?: number;
  
  // Pacing metrics
  targetSpendRate: number;    // $ per hour target
  actualSpendRate: number;    // $ per hour actual
  pacingRatio: number;        // actual/target (>1 = overpacing)
  
  // Hourly breakdown
  hourlyTarget: number[];     // Expected spend per hour
  hourlyActual: number[];     // Actual spend per hour
  
  // Predictions
  projectedDailySpend: number;
  projectedEOD: number;       // Projected end-of-day remaining
  
  // Adjustments
  currentMultiplier: number;
  recommendedMultiplier: number;
}

export interface SpendEvent {
  campaignId: string;
  accountId: string;
  adId: string;
  amount: number;
  eventType: 'impression' | 'click' | 'conversion';
  timestamp: number;
}

// ============================================================================
// Budget Pacing Service Implementation
// ============================================================================

export class BudgetPacingService extends EventEmitter {
  private redis: Redis;
  private redisCluster: Redis;
  
  // Local cache for hot data
  private budgetCache: Map<string, BudgetConfig> = new Map();
  private pacingCache: Map<string, PacingState> = new Map();
  
  // Configuration
  private readonly CACHE_TTL = 30; // seconds
  private readonly PACING_UPDATE_INTERVAL = 60000; // 1 minute
  private readonly BUDGET_RESERVATION_TTL = 300; // 5 minutes
  
  // Redis keys
  private readonly BUDGET_KEY_PREFIX = 'budget:';
  private readonly SPEND_KEY_PREFIX = 'spend:';
  private readonly PACING_KEY_PREFIX = 'pacing:';
  private readonly RESERVATION_KEY_PREFIX = 'reservation:';
  
  constructor(redis: Redis, redisCluster?: Redis) {
    super();
    this.redis = redis;
    this.redisCluster = redisCluster || redis;
    
    // Start pacing optimizer
    this.startPacingOptimizer();
    
    logger.info('BudgetPacingService initialized');
  }
  
  // ==========================================================================
  // Public API
  // ==========================================================================
  
  /**
   * Get pacing multiplier for a campaign
   * Used by auction engine to adjust bids based on pacing
   */
  async getPacingMultiplier(campaignId: string): Promise<number> {
    const state = await this.getPacingState(campaignId);
    if (!state) return 1.0;
    
    return this.calculatePacingMultiplier(state);
  }
  
  /**
   * Reserve budget before winning an auction
   * Returns true if budget is available
   */
  async reserveBudget(campaignId: string, amount: number): Promise<boolean> {
    const key = `${this.RESERVATION_KEY_PREFIX}${campaignId}`;
    
    try {
      const budget = await this.getBudgetConfig(campaignId);
      if (!budget) return false;
      
      // Check daily budget
      const dailyRemaining = budget.dailyBudget - budget.spentToday;
      if (amount > dailyRemaining) {
        metrics.budgetExhausted.inc({ type: 'daily', campaign_id: campaignId });
        return false;
      }
      
      // Check lifetime budget
      if (budget.totalBudget) {
        const lifetimeRemaining = budget.totalBudget - budget.spentTotal;
        if (amount > lifetimeRemaining) {
          metrics.budgetExhausted.inc({ type: 'lifetime', campaign_id: campaignId });
          return false;
        }
      }
      
      // Atomically reserve the budget
      const reserved = await this.redis.eval(
        `
        local current = tonumber(redis.call('GET', KEYS[1])) or 0
        local budget = tonumber(ARGV[1])
        local amount = tonumber(ARGV[2])
        
        if current + amount <= budget then
          redis.call('INCRBYFLOAT', KEYS[1], amount)
          redis.call('EXPIRE', KEYS[1], ARGV[3])
          return 1
        else
          return 0
        end
        `,
        1,
        key,
        dailyRemaining.toString(),
        amount.toString(),
        this.BUDGET_RESERVATION_TTL.toString()
      );
      
      return reserved === 1;
      
    } catch (error) {
      logger.error('Budget reservation error', { campaignId, amount, error });
      // Fail open - allow the bid but track it
      metrics.budgetReservationError.inc();
      return true;
    }
  }
  
  /**
   * Record actual spend after impression/click/conversion
   */
  async recordSpend(event: SpendEvent): Promise<void> {
    const { campaignId, amount, eventType, timestamp } = event;
    
    try {
      // Get current hour for hourly tracking
      const hour = new Date(timestamp).getHours();
      const dateKey = this.getDateKey(timestamp);
      
      // Update daily spend
      const dailySpendKey = `${this.SPEND_KEY_PREFIX}daily:${campaignId}:${dateKey}`;
      await this.redis.incrbyfloat(dailySpendKey, amount);
      await this.redis.expire(dailySpendKey, 86400 * 2); // 2 days TTL
      
      // Update hourly spend
      const hourlySpendKey = `${this.SPEND_KEY_PREFIX}hourly:${campaignId}:${dateKey}:${hour}`;
      await this.redis.incrbyfloat(hourlySpendKey, amount);
      await this.redis.expire(hourlySpendKey, 86400 * 2);
      
      // Update lifetime spend
      const lifetimeSpendKey = `${this.SPEND_KEY_PREFIX}lifetime:${campaignId}`;
      await this.redis.incrbyfloat(lifetimeSpendKey, amount);
      
      // Update metrics
      metrics.campaignSpend.inc({ 
        campaign_id: campaignId, 
        event_type: eventType 
      }, amount);
      
      // Invalidate cache
      this.budgetCache.delete(campaignId);
      this.pacingCache.delete(campaignId);
      
      // Check budget alerts
      await this.checkBudgetAlerts(campaignId);
      
      // Emit spend event
      this.emit('spend', event);
      
    } catch (error) {
      logger.error('Record spend error', { event, error });
      metrics.spendRecordError.inc();
    }
  }
  
  /**
   * Get budget configuration for a campaign
   */
  async getBudgetConfig(campaignId: string): Promise<BudgetConfig | null> {
    // Check local cache
    const cached = this.budgetCache.get(campaignId);
    if (cached) return cached;
    
    try {
      const key = `${this.BUDGET_KEY_PREFIX}${campaignId}`;
      const data = await this.redis.get(key);
      
      if (!data) return null;
      
      const config = JSON.parse(data) as BudgetConfig;
      
      // Get current spend
      const dateKey = this.getDateKey(Date.now());
      const dailySpendKey = `${this.SPEND_KEY_PREFIX}daily:${campaignId}:${dateKey}`;
      const lifetimeSpendKey = `${this.SPEND_KEY_PREFIX}lifetime:${campaignId}`;
      
      const [dailySpent, lifetimeSpent] = await Promise.all([
        this.redis.get(dailySpendKey),
        this.redis.get(lifetimeSpendKey),
      ]);
      
      config.spentToday = parseFloat(dailySpent || '0');
      config.spentTotal = parseFloat(lifetimeSpent || '0');
      
      // Cache it
      this.budgetCache.set(campaignId, config);
      setTimeout(() => this.budgetCache.delete(campaignId), this.CACHE_TTL * 1000);
      
      return config;
      
    } catch (error) {
      logger.error('Get budget config error', { campaignId, error });
      return null;
    }
  }
  
  /**
   * Update budget configuration
   */
  async updateBudgetConfig(config: BudgetConfig): Promise<void> {
    const key = `${this.BUDGET_KEY_PREFIX}${config.campaignId}`;
    
    try {
      await this.redis.set(key, JSON.stringify(config));
      
      // Invalidate cache
      this.budgetCache.delete(config.campaignId);
      this.pacingCache.delete(config.campaignId);
      
      logger.info('Budget config updated', { campaignId: config.campaignId });
      
    } catch (error) {
      logger.error('Update budget config error', { config, error });
      throw error;
    }
  }
  
  // ==========================================================================
  // Pacing Algorithm
  // ==========================================================================
  
  /**
   * Get current pacing state for a campaign
   */
  async getPacingState(campaignId: string): Promise<PacingState | null> {
    // Check cache
    const cached = this.pacingCache.get(campaignId);
    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL * 1000) {
      return cached;
    }
    
    const config = await this.getBudgetConfig(campaignId);
    if (!config) return null;
    
    const state = await this.calculatePacingState(config);
    
    // Cache it
    this.pacingCache.set(campaignId, state);
    
    return state;
  }
  
  /**
   * Calculate comprehensive pacing state
   */
  private async calculatePacingState(config: BudgetConfig): Promise<PacingState> {
    const now = new Date();
    const currentHour = now.getHours();
    const totalHoursInDay = 24;
    const remainingHours = totalHoursInDay - currentHour;
    
    // Get hourly spend data
    const hourlyActual = await this.getHourlySpend(config.campaignId);
    
    // Calculate target spend rate
    const dailyRemaining = config.dailyBudget - config.spentToday;
    const targetSpendRate = remainingHours > 0 ? dailyRemaining / remainingHours : 0;
    
    // Calculate actual spend rate (last 3 hours average)
    const recentSpend = hourlyActual.slice(Math.max(0, currentHour - 3), currentHour);
    const actualSpendRate = recentSpend.length > 0 
      ? recentSpend.reduce((a, b) => a + b, 0) / recentSpend.length 
      : 0;
    
    // Calculate pacing ratio
    const pacingRatio = targetSpendRate > 0 ? actualSpendRate / targetSpendRate : 1;
    
    // Generate hourly targets based on pacing type
    const hourlyTarget = this.generateHourlyTargets(config, hourlyActual);
    
    // Project daily spend
    const projectedDailySpend = this.projectDailySpend(config, hourlyActual, currentHour);
    const projectedEOD = config.dailyBudget - projectedDailySpend;
    
    // Calculate recommended multiplier
    const currentMultiplier = await this.getCurrentMultiplier(config.campaignId);
    const recommendedMultiplier = this.calculateRecommendedMultiplier(
      config,
      pacingRatio,
      dailyRemaining,
      remainingHours
    );
    
    return {
      campaignId: config.campaignId,
      timestamp: Date.now(),
      
      dailyBudget: config.dailyBudget,
      dailySpent: config.spentToday,
      dailyRemaining,
      lifetimeBudget: config.totalBudget,
      lifetimeSpent: config.spentTotal,
      lifetimeRemaining: config.totalBudget ? config.totalBudget - config.spentTotal : undefined,
      
      targetSpendRate,
      actualSpendRate,
      pacingRatio,
      
      hourlyTarget,
      hourlyActual,
      
      projectedDailySpend,
      projectedEOD,
      
      currentMultiplier,
      recommendedMultiplier,
    };
  }
  
  /**
   * Calculate pacing multiplier based on current state
   */
  private calculatePacingMultiplier(state: PacingState): number {
    // If budget is exhausted, return 0
    if (state.dailyRemaining <= 0) return 0;
    if (state.lifetimeRemaining !== undefined && state.lifetimeRemaining <= 0) return 0;
    
    let multiplier = 1.0;
    
    // Adjust based on pacing ratio
    if (state.pacingRatio > 1.2) {
      // Overpacing - slow down
      multiplier *= Math.max(0.5, 1 / state.pacingRatio);
    } else if (state.pacingRatio < 0.8) {
      // Underpacing - speed up
      multiplier *= Math.min(1.5, 1 / state.pacingRatio);
    }
    
    // Adjust based on time of day
    const hour = new Date().getHours();
    
    // Prime time boost (9am-9pm)
    if (hour >= 9 && hour <= 21) {
      multiplier *= 1.1;
    }
    
    // End of day catch-up
    if (hour >= 20 && state.dailyRemaining > state.dailyBudget * 0.3) {
      multiplier *= 1.3;
    }
    
    // Cap multiplier
    multiplier = Math.max(0.1, Math.min(2.0, multiplier));
    
    return Number(multiplier.toFixed(4));
  }
  
  /**
   * Generate hourly spend targets
   */
  private generateHourlyTargets(
    config: BudgetConfig, 
    actualSpend: number[]
  ): number[] {
    const targets: number[] = [];
    const totalBudget = config.dailyBudget;
    const currentHour = new Date().getHours();
    
    // Get traffic pattern weights (would come from historical data)
    const trafficWeights = this.getTrafficWeights();
    const totalWeight = trafficWeights.reduce((a, b) => a + b, 0);
    
    // Adjust for day parting
    const dayParting = config.dayParting;
    const currentDay = new Date().getDay();
    const enabledHours = dayParting?.enabled 
      ? dayParting.schedule[currentDay] || Array.from({ length: 24 }, (_, i) => i)
      : Array.from({ length: 24 }, (_, i) => i);
    
    for (let hour = 0; hour < 24; hour++) {
      if (hour < currentHour) {
        // Past hours - use actual spend
        targets[hour] = actualSpend[hour] || 0;
      } else if (!enabledHours.includes(hour)) {
        // Disabled hour
        targets[hour] = 0;
      } else {
        // Future hour - calculate target
        const remainingBudget = totalBudget - actualSpend.slice(0, currentHour).reduce((a, b) => a + b, 0);
        const remainingWeight = trafficWeights.slice(hour).reduce((a, b) => a + b, 0);
        
        targets[hour] = remainingWeight > 0 
          ? (remainingBudget * trafficWeights[hour]) / remainingWeight
          : 0;
        
        // Apply bid multipliers if configured
        if (dayParting?.bidMultipliers?.[hour]) {
          targets[hour] *= dayParting.bidMultipliers[hour];
        }
      }
    }
    
    return targets;
  }
  
  /**
   * Project daily spend based on current trajectory
   */
  private projectDailySpend(
    config: BudgetConfig,
    hourlyActual: number[],
    currentHour: number
  ): number {
    // Simple linear projection
    const currentSpend = config.spentToday;
    const elapsedHours = currentHour + (new Date().getMinutes() / 60);
    
    if (elapsedHours === 0) return 0;
    
    const spendRate = currentSpend / elapsedHours;
    const projectedSpend = spendRate * 24;
    
    // Apply some smoothing based on historical patterns
    const historicalMultiplier = this.getHistoricalDayMultiplier();
    
    return Math.min(config.dailyBudget, projectedSpend * historicalMultiplier);
  }
  
  /**
   * Calculate recommended multiplier
   */
  private calculateRecommendedMultiplier(
    config: BudgetConfig,
    pacingRatio: number,
    remainingBudget: number,
    remainingHours: number
  ): number {
    if (config.pacingType === PacingType.ACCELERATED) {
      // Accelerated pacing - spend as fast as possible
      return Math.min(2.0, remainingBudget > 0 ? 1.5 : 0);
    }
    
    if (config.pacingType === PacingType.OPTIMIZED) {
      // ML-optimized pacing
      // Would use ML model in production
      return this.calculateOptimizedMultiplier(config, pacingRatio);
    }
    
    // Standard pacing
    let multiplier = 1.0;
    
    if (pacingRatio > 1.3) {
      // Significantly overpacing
      multiplier = 0.7;
    } else if (pacingRatio > 1.1) {
      // Slightly overpacing
      multiplier = 0.9;
    } else if (pacingRatio < 0.7) {
      // Significantly underpacing
      multiplier = 1.3;
    } else if (pacingRatio < 0.9) {
      // Slightly underpacing
      multiplier = 1.1;
    }
    
    // Adjust for remaining time
    if (remainingHours < 4 && remainingBudget > config.dailyBudget * 0.2) {
      multiplier *= 1.2; // Speed up near end of day if budget remains
    }
    
    return Number(multiplier.toFixed(4));
  }
  
  /**
   * ML-optimized multiplier calculation
   */
  private calculateOptimizedMultiplier(config: BudgetConfig, pacingRatio: number): number {
    // This would use a trained ML model in production
    // Factors considered:
    // - Historical conversion rates by hour
    // - Competition levels by time
    // - User engagement patterns
    // - Seasonal trends
    
    // Simplified implementation
    const hour = new Date().getHours();
    const conversionMultiplier = this.getConversionRateMultiplier(hour);
    
    let multiplier = 1.0 / pacingRatio * conversionMultiplier;
    multiplier = Math.max(0.5, Math.min(1.5, multiplier));
    
    return Number(multiplier.toFixed(4));
  }
  
  // ==========================================================================
  // Helper Methods
  // ==========================================================================
  
  private async getHourlySpend(campaignId: string): Promise<number[]> {
    const dateKey = this.getDateKey(Date.now());
    const hourlySpend: number[] = [];
    
    const pipeline = this.redis.pipeline();
    for (let hour = 0; hour < 24; hour++) {
      const key = `${this.SPEND_KEY_PREFIX}hourly:${campaignId}:${dateKey}:${hour}`;
      pipeline.get(key);
    }
    
    const results = await pipeline.exec();
    
    for (let i = 0; i < 24; i++) {
      hourlySpend[i] = parseFloat(results?.[i]?.[1] as string || '0');
    }
    
    return hourlySpend;
  }
  
  private async getCurrentMultiplier(campaignId: string): Promise<number> {
    const key = `${this.PACING_KEY_PREFIX}multiplier:${campaignId}`;
    const value = await this.redis.get(key);
    return parseFloat(value || '1.0');
  }
  
  private async setMultiplier(campaignId: string, multiplier: number): Promise<void> {
    const key = `${this.PACING_KEY_PREFIX}multiplier:${campaignId}`;
    await this.redis.set(key, multiplier.toString(), 'EX', 3600);
  }
  
  private getDateKey(timestamp: number): string {
    return new Date(timestamp).toISOString().split('T')[0];
  }
  
  private getTrafficWeights(): number[] {
    // Traffic pattern weights by hour (0-23)
    // Based on typical ad traffic patterns
    return [
      0.02, 0.01, 0.01, 0.01, 0.01, 0.02, // 0-5 (night)
      0.03, 0.04, 0.06, 0.07, 0.07, 0.07, // 6-11 (morning)
      0.06, 0.06, 0.06, 0.06, 0.06, 0.06, // 12-17 (afternoon)
      0.06, 0.06, 0.06, 0.05, 0.04, 0.03, // 18-23 (evening)
    ];
  }
  
  private getConversionRateMultiplier(hour: number): number {
    // Conversion rate multipliers by hour
    const multipliers: Record<number, number> = {
      9: 1.2, 10: 1.3, 11: 1.2, // Morning peak
      12: 1.0, 13: 0.9, 14: 1.0, // Lunch dip
      15: 1.1, 16: 1.2, 17: 1.1, // Afternoon
      18: 1.0, 19: 1.1, 20: 1.3, 21: 1.2, // Evening peak
    };
    return multipliers[hour] || 1.0;
  }
  
  private getHistoricalDayMultiplier(): number {
    const day = new Date().getDay();
    // Weekend typically has lower spend
    const multipliers: Record<number, number> = {
      0: 0.8, // Sunday
      1: 1.0, // Monday
      2: 1.1, // Tuesday
      3: 1.1, // Wednesday
      4: 1.1, // Thursday
      5: 1.0, // Friday
      6: 0.85, // Saturday
    };
    return multipliers[day] || 1.0;
  }
  
  private async checkBudgetAlerts(campaignId: string): Promise<void> {
    const config = await this.getBudgetConfig(campaignId);
    if (!config) return;
    
    const spendPercentage = config.spentToday / config.dailyBudget;
    
    // 80% budget alert
    if (spendPercentage >= 0.8 && spendPercentage < 0.81) {
      this.emit('budget_alert', {
        type: 'SPEND_PERCENTAGE',
        campaignId,
        threshold: 0.8,
        currentSpend: config.spentToday,
        budget: config.dailyBudget,
      });
    }
    
    // 100% budget exhausted
    if (spendPercentage >= 1) {
      this.emit('budget_exhausted', {
        type: 'daily',
        campaignId,
        totalSpent: config.spentToday,
        budget: config.dailyBudget,
      });
    }
  }
  
  // ==========================================================================
  // Background Jobs
  // ==========================================================================
  
  private startPacingOptimizer(): void {
    setInterval(async () => {
      try {
        await this.optimizeAllCampaigns();
      } catch (error) {
        logger.error('Pacing optimizer error', { error });
      }
    }, this.PACING_UPDATE_INTERVAL);
    
    logger.info('Pacing optimizer started');
  }
  
  private async optimizeAllCampaigns(): Promise<void> {
    // Get all active campaigns
    const pattern = `${this.BUDGET_KEY_PREFIX}*`;
    const keys = await this.redis.keys(pattern);
    
    for (const key of keys) {
      const campaignId = key.replace(this.BUDGET_KEY_PREFIX, '');
      
      try {
        const state = await this.calculatePacingState(
          (await this.getBudgetConfig(campaignId))!
        );
        
        if (state) {
          // Update multiplier if recommendation differs significantly
          if (Math.abs(state.currentMultiplier - state.recommendedMultiplier) > 0.1) {
            await this.setMultiplier(campaignId, state.recommendedMultiplier);
            
            logger.debug('Pacing multiplier updated', {
              campaignId,
              from: state.currentMultiplier,
              to: state.recommendedMultiplier,
            });
          }
        }
      } catch (error) {
        logger.error('Campaign pacing optimization error', { campaignId, error });
      }
    }
  }
}

// ============================================================================
// Export
// ============================================================================

let budgetPacingServiceInstance: BudgetPacingService | null = null;

export function createBudgetPacingService(redis: Redis): BudgetPacingService {
  if (!budgetPacingServiceInstance) {
    budgetPacingServiceInstance = new BudgetPacingService(redis);
  }
  return budgetPacingServiceInstance;
}
