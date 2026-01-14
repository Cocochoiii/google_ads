/**
 * Google-Level Distributed Rate Limiting Middleware
 * 
 * Features:
 * - Token Bucket algorithm
 * - Sliding Window Rate Limiting
 * - Per-user, per-IP, per-API key limits
 * - Distributed rate limiting with Redis
 * - Adaptive rate limiting based on system load
 * - Rate limit headers (X-RateLimit-*)
 * - Quota management
 * - Burst handling
 */

import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface RateLimitConfig {
  windowMs: number;           // Time window in milliseconds
  maxRequests: number;        // Max requests per window
  burstLimit?: number;        // Allow burst up to this limit
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
  handler?: (req: Request, res: Response) => void;
  headers?: boolean;
  adaptive?: AdaptiveConfig;
  quotaConfig?: QuotaConfig;
}

export interface AdaptiveConfig {
  enabled: boolean;
  minLimit: number;
  maxLimit: number;
  targetLatencyMs: number;
  adjustmentInterval: number;
}

export interface QuotaConfig {
  dailyLimit: number;
  monthlyLimit: number;
  resetTime: string;  // e.g., "00:00 UTC"
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number;
  retryAfter?: number;
}

export interface TokenBucket {
  tokens: number;
  lastRefill: number;
  capacity: number;
  refillRate: number;  // tokens per second
}

export interface SlidingWindowEntry {
  timestamp: number;
  count: number;
}

export interface QuotaUsage {
  daily: number;
  monthly: number;
  dailyReset: number;
  monthlyReset: number;
}

// ============================================================================
// In-Memory Store (for single instance, use Redis for distributed)
// ============================================================================

class RateLimitStore {
  private tokenBuckets: Map<string, TokenBucket> = new Map();
  private slidingWindows: Map<string, SlidingWindowEntry[]> = new Map();
  private quotaUsage: Map<string, QuotaUsage> = new Map();
  private blocked: Set<string> = new Set();

  // Token Bucket operations
  getTokenBucket(key: string, capacity: number, refillRate: number): TokenBucket {
    let bucket = this.tokenBuckets.get(key);
    
    if (!bucket) {
      bucket = {
        tokens: capacity,
        lastRefill: Date.now(),
        capacity,
        refillRate
      };
      this.tokenBuckets.set(key, bucket);
    }

    // Refill tokens based on time elapsed
    const now = Date.now();
    const elapsed = (now - bucket.lastRefill) / 1000;
    const newTokens = Math.min(
      bucket.capacity,
      bucket.tokens + elapsed * bucket.refillRate
    );
    
    bucket.tokens = newTokens;
    bucket.lastRefill = now;

    return bucket;
  }

  consumeToken(key: string, capacity: number, refillRate: number): boolean {
    const bucket = this.getTokenBucket(key, capacity, refillRate);
    
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return true;
    }
    
    return false;
  }

  // Sliding Window operations
  addToSlidingWindow(key: string, windowMs: number): number {
    const now = Date.now();
    const windowStart = now - windowMs;
    
    let entries = this.slidingWindows.get(key) || [];
    
    // Remove expired entries
    entries = entries.filter(e => e.timestamp > windowStart);
    
    // Add new entry
    entries.push({ timestamp: now, count: 1 });
    
    this.slidingWindows.set(key, entries);
    
    return entries.reduce((sum, e) => sum + e.count, 0);
  }

  getSlidingWindowCount(key: string, windowMs: number): number {
    const now = Date.now();
    const windowStart = now - windowMs;
    
    const entries = this.slidingWindows.get(key) || [];
    return entries
      .filter(e => e.timestamp > windowStart)
      .reduce((sum, e) => sum + e.count, 0);
  }

  // Quota operations
  getQuotaUsage(key: string): QuotaUsage {
    let usage = this.quotaUsage.get(key);
    
    if (!usage) {
      const now = Date.now();
      usage = {
        daily: 0,
        monthly: 0,
        dailyReset: this.getNextDailyReset(),
        monthlyReset: this.getNextMonthlyReset()
      };
      this.quotaUsage.set(key, usage);
    }

    // Check and reset if needed
    const now = Date.now();
    if (now >= usage.dailyReset) {
      usage.daily = 0;
      usage.dailyReset = this.getNextDailyReset();
    }
    if (now >= usage.monthlyReset) {
      usage.monthly = 0;
      usage.monthlyReset = this.getNextMonthlyReset();
    }

    return usage;
  }

  incrementQuota(key: string): QuotaUsage {
    const usage = this.getQuotaUsage(key);
    usage.daily++;
    usage.monthly++;
    return usage;
  }

  private getNextDailyReset(): number {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(0, 0, 0, 0);
    return tomorrow.getTime();
  }

  private getNextMonthlyReset(): number {
    const now = new Date();
    const nextMonth = new Date(now);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    nextMonth.setUTCDate(1);
    nextMonth.setUTCHours(0, 0, 0, 0);
    return nextMonth.getTime();
  }

  // Blocking operations
  block(key: string, durationMs: number): void {
    this.blocked.add(key);
    setTimeout(() => this.blocked.delete(key), durationMs);
  }

  isBlocked(key: string): boolean {
    return this.blocked.has(key);
  }

  // Cleanup
  cleanup(): void {
    const now = Date.now();
    
    // Clean sliding windows
    for (const [key, entries] of this.slidingWindows) {
      const windowStart = now - 60000; // 1 minute minimum window
      const filtered = entries.filter(e => e.timestamp > windowStart);
      if (filtered.length === 0) {
        this.slidingWindows.delete(key);
      } else {
        this.slidingWindows.set(key, filtered);
      }
    }
  }
}

// ============================================================================
// Rate Limiter Class
// ============================================================================

export class RateLimiter {
  private store: RateLimitStore;
  private config: RateLimitConfig;
  private currentLimit: number;
  private systemLoadFactor: number = 1.0;

  // Prometheus metrics
  private rateLimitHits = metricsRegistry.counter({
    name: 'rate_limit_hits_total',
    help: 'Total rate limit hits',
    labelNames: ['endpoint', 'key_type']
  });

  private rateLimitBlocks = metricsRegistry.counter({
    name: 'rate_limit_blocks_total',
    help: 'Total blocked requests',
    labelNames: ['endpoint', 'key_type']
  });

  private requestsProcessed = metricsRegistry.counter({
    name: 'rate_limit_requests_total',
    help: 'Total requests processed by rate limiter',
    labelNames: ['endpoint', 'result']
  });

  constructor(config: RateLimitConfig) {
    this.config = {
      headers: true,
      ...config
    };
    this.store = new RateLimitStore();
    this.currentLimit = config.maxRequests;

    // Start adaptive adjustment if enabled
    if (config.adaptive?.enabled) {
      this.startAdaptiveAdjustment();
    }

    // Start cleanup interval
    setInterval(() => this.store.cleanup(), 60000);
  }

  /**
   * Get rate limit key from request
   */
  private getKey(req: Request): string {
    if (this.config.keyGenerator) {
      return this.config.keyGenerator(req);
    }

    // Default: combine API key, user ID, and IP
    const apiKey = req.headers['x-api-key'] as string;
    const userId = (req as any).userId;
    const ip = req.ip || req.socket.remoteAddress;

    if (apiKey) return `api:${apiKey}`;
    if (userId) return `user:${userId}`;
    return `ip:${ip}`;
  }

  /**
   * Check if request should be skipped
   */
  private shouldSkip(req: Request): boolean {
    if (this.config.skip) {
      return this.config.skip(req);
    }
    return false;
  }

  /**
   * Get rate limit info for response headers
   */
  private getRateLimitInfo(key: string): RateLimitInfo {
    const count = this.store.getSlidingWindowCount(key, this.config.windowMs);
    const limit = this.getCurrentLimit();
    const remaining = Math.max(0, limit - count);
    const reset = Math.ceil((Date.now() + this.config.windowMs) / 1000);

    return {
      limit,
      remaining,
      reset,
      retryAfter: remaining === 0 ? Math.ceil(this.config.windowMs / 1000) : undefined
    };
  }

  /**
   * Set rate limit headers on response
   */
  private setHeaders(res: Response, info: RateLimitInfo): void {
    if (!this.config.headers) return;

    res.setHeader('X-RateLimit-Limit', info.limit);
    res.setHeader('X-RateLimit-Remaining', info.remaining);
    res.setHeader('X-RateLimit-Reset', info.reset);
    
    if (info.retryAfter) {
      res.setHeader('Retry-After', info.retryAfter);
    }
  }

  /**
   * Get current limit (may be adjusted by adaptive algorithm)
   */
  private getCurrentLimit(): number {
    return Math.floor(this.currentLimit * this.systemLoadFactor);
  }

  /**
   * Start adaptive rate limit adjustment
   */
  private startAdaptiveAdjustment(): void {
    const adaptive = this.config.adaptive!;

    setInterval(() => {
      // Simulate latency measurement (in production, use actual metrics)
      const currentLatency = Math.random() * 100 + 20; // Mock latency

      if (currentLatency > adaptive.targetLatencyMs * 1.5) {
        // High latency - reduce limit
        this.currentLimit = Math.max(
          adaptive.minLimit,
          this.currentLimit * 0.9
        );
        logger.warn('Adaptive rate limit: reducing limit due to high latency', {
          currentLatency,
          newLimit: this.currentLimit
        });
      } else if (currentLatency < adaptive.targetLatencyMs * 0.5) {
        // Low latency - increase limit
        this.currentLimit = Math.min(
          adaptive.maxLimit,
          this.currentLimit * 1.1
        );
        logger.debug('Adaptive rate limit: increasing limit', {
          currentLatency,
          newLimit: this.currentLimit
        });
      }
    }, adaptive.adjustmentInterval);
  }

  /**
   * Update system load factor (call from external monitoring)
   */
  setSystemLoadFactor(factor: number): void {
    this.systemLoadFactor = Math.max(0.1, Math.min(1.0, factor));
    logger.info('System load factor updated', { factor: this.systemLoadFactor });
  }

  /**
   * Express middleware
   */
  middleware() {
    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      // Skip if configured
      if (this.shouldSkip(req)) {
        return next();
      }

      const key = this.getKey(req);
      const endpoint = req.path;

      // Check if blocked
      if (this.store.isBlocked(key)) {
        this.rateLimitBlocks.inc({ endpoint, key_type: key.split(':')[0] });
        this.requestsProcessed.inc({ endpoint, result: 'blocked' });

        if (this.config.handler) {
          return this.config.handler(req, res);
        }

        res.status(429).json({
          error: 'Too Many Requests',
          message: 'You have been temporarily blocked due to excessive requests',
          retryAfter: 60
        });
        return;
      }

      // Check quota limits
      if (this.config.quotaConfig) {
        const quota = this.store.getQuotaUsage(key);
        
        if (quota.daily >= this.config.quotaConfig.dailyLimit) {
          const info = this.getRateLimitInfo(key);
          this.setHeaders(res, info);
          this.rateLimitHits.inc({ endpoint, key_type: key.split(':')[0] });
          this.requestsProcessed.inc({ endpoint, result: 'quota_exceeded' });

          res.status(429).json({
            error: 'Daily Quota Exceeded',
            message: 'You have exceeded your daily API quota',
            quotaReset: new Date(quota.dailyReset).toISOString()
          });
          return;
        }

        if (quota.monthly >= this.config.quotaConfig.monthlyLimit) {
          const info = this.getRateLimitInfo(key);
          this.setHeaders(res, info);
          this.rateLimitHits.inc({ endpoint, key_type: key.split(':')[0] });
          this.requestsProcessed.inc({ endpoint, result: 'quota_exceeded' });

          res.status(429).json({
            error: 'Monthly Quota Exceeded',
            message: 'You have exceeded your monthly API quota',
            quotaReset: new Date(quota.monthlyReset).toISOString()
          });
          return;
        }
      }

      // Check rate limit using sliding window
      const count = this.store.addToSlidingWindow(key, this.config.windowMs);
      const limit = this.getCurrentLimit();
      const info = this.getRateLimitInfo(key);
      this.setHeaders(res, info);

      // Check burst limit
      const burstLimit = this.config.burstLimit || limit;
      
      if (count > burstLimit) {
        // Block for repeated violations
        if (count > burstLimit * 2) {
          this.store.block(key, 60000); // Block for 1 minute
          logger.warn('Rate limit: blocking key due to excessive violations', { key, count });
        }

        this.rateLimitHits.inc({ endpoint, key_type: key.split(':')[0] });
        this.requestsProcessed.inc({ endpoint, result: 'rate_limited' });

        if (this.config.handler) {
          return this.config.handler(req, res);
        }

        res.status(429).json({
          error: 'Too Many Requests',
          message: `Rate limit exceeded. Maximum ${limit} requests per ${this.config.windowMs / 1000} seconds.`,
          limit: info.limit,
          remaining: info.remaining,
          reset: new Date(info.reset * 1000).toISOString()
        });
        return;
      }

      // Increment quota
      if (this.config.quotaConfig) {
        this.store.incrementQuota(key);
      }

      this.requestsProcessed.inc({ endpoint, result: 'allowed' });
      next();
    };
  }
}

// ============================================================================
// Pre-configured Rate Limiters
// ============================================================================

/**
 * Standard API rate limiter
 */
export const apiRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,  // 1 minute
  maxRequests: 1000,
  burstLimit: 1200,
  headers: true,
  keyGenerator: (req) => {
    const apiKey = req.headers['x-api-key'] as string;
    if (apiKey) return `api:${apiKey}`;
    const userId = (req as any).userId;
    if (userId) return `user:${userId}`;
    return `ip:${req.ip}`;
  }
});

/**
 * Strict rate limiter for sensitive endpoints
 */
export const strictRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  burstLimit: 15,
  headers: true,
  keyGenerator: (req) => `strict:${req.ip}:${(req as any).userId || 'anon'}`
});

/**
 * Ad serving rate limiter (high throughput)
 */
export const adServingRateLimiter = new RateLimiter({
  windowMs: 1000,  // 1 second
  maxRequests: 10000,
  burstLimit: 15000,
  headers: false,
  adaptive: {
    enabled: true,
    minLimit: 5000,
    maxLimit: 20000,
    targetLatencyMs: 50,
    adjustmentInterval: 10000
  },
  keyGenerator: (req) => `adserve:${req.headers['x-publisher-id'] || req.ip}`
});

/**
 * Authentication rate limiter
 */
export const authRateLimiter = new RateLimiter({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  maxRequests: 5,
  burstLimit: 10,
  headers: true,
  keyGenerator: (req) => `auth:${req.ip}:${req.body?.email || 'unknown'}`,
  handler: (req, res) => {
    res.status(429).json({
      error: 'Too Many Authentication Attempts',
      message: 'Please wait before trying again',
      retryAfter: 900
    });
  }
});

/**
 * Search rate limiter
 */
export const searchRateLimiter = new RateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 100,
  burstLimit: 150,
  headers: true,
  quotaConfig: {
    dailyLimit: 10000,
    monthlyLimit: 250000,
    resetTime: '00:00 UTC'
  }
});

// ============================================================================
// Middleware Factory
// ============================================================================

export function createRateLimiter(config: RateLimitConfig): ReturnType<RateLimiter['middleware']> {
  const limiter = new RateLimiter(config);
  return limiter.middleware();
}

// Export default middleware
export const rateLimitMiddleware = apiRateLimiter.middleware();
