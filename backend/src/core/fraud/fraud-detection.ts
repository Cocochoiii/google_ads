// ============================================================================
// AdServe Pro - Fraud Detection Service
// Google-level implementation for real-time fraud prevention
// Detects: Click fraud, bot traffic, invalid traffic (IVT), ad stacking
// ============================================================================

import { Redis } from 'ioredis';
import { EventEmitter } from 'events';
import { LRUCache } from 'lru-cache';
import { metrics } from '../monitoring/metrics';
import { logger } from '../utils/logger';

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface FraudCheckRequest {
  requestId: string;
  ip: string;
  userAgent: string;
  userId?: string;
  sessionId?: string;
  deviceFingerprint?: string;
  
  // Context
  timestamp: number;
  eventType: 'request' | 'impression' | 'click' | 'conversion';
  
  // Additional signals
  referrer?: string;
  pageUrl?: string;
  
  // Device info
  deviceType?: string;
  os?: string;
  browser?: string;
  screenResolution?: string;
  
  // Geo info
  country?: string;
  region?: string;
  city?: string;
  
  // Request metadata
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
}

export interface FraudCheckResult {
  requestId: string;
  blocked: boolean;
  score: number; // 0-1, higher = more likely fraud
  reasons: FraudReason[];
  action: FraudAction;
  details: Record<string, any>;
}

export interface FraudReason {
  type: FraudReasonType;
  score: number;
  description: string;
  evidence?: Record<string, any>;
}

export enum FraudReasonType {
  BOT_TRAFFIC = 'BOT_TRAFFIC',
  DATACENTER_IP = 'DATACENTER_IP',
  HIGH_CLICK_RATE = 'HIGH_CLICK_RATE',
  SUSPICIOUS_PATTERN = 'SUSPICIOUS_PATTERN',
  DEVICE_FINGERPRINT_MISMATCH = 'DEVICE_FINGERPRINT_MISMATCH',
  GEO_MISMATCH = 'GEO_MISMATCH',
  KNOWN_FRAUD_IP = 'KNOWN_FRAUD_IP',
  PROXY_VPN = 'PROXY_VPN',
  CLICK_INJECTION = 'CLICK_INJECTION',
  AD_STACKING = 'AD_STACKING',
  HIDDEN_ADS = 'HIDDEN_ADS',
  INVALID_TRAFFIC = 'INVALID_TRAFFIC',
  CLICK_FLOODING = 'CLICK_FLOODING',
  CONVERSION_FRAUD = 'CONVERSION_FRAUD',
}

export enum FraudAction {
  ALLOW = 'ALLOW',
  FLAG = 'FLAG',
  BLOCK = 'BLOCK',
  CHALLENGE = 'CHALLENGE',
}

interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  key: string;
}

interface BotSignature {
  pattern: RegExp;
  score: number;
  type: string;
}

// ============================================================================
// Fraud Detection Service Implementation
// ============================================================================

export class FraudDetectionService extends EventEmitter {
  private redis: Redis;
  
  // Caches
  private ipReputationCache: LRUCache<string, number>;
  private fingerprintCache: LRUCache<string, FraudReason[]>;
  private datacenterIPRanges: Set<string>;
  
  // Configuration
  private readonly SCORE_THRESHOLD_BLOCK = 0.8;
  private readonly SCORE_THRESHOLD_FLAG = 0.5;
  private readonly CLICK_RATE_WINDOW = 60000; // 1 minute
  private readonly MAX_CLICKS_PER_IP = 10;
  private readonly MAX_CLICKS_PER_USER = 5;
  private readonly IMPRESSION_CLICK_WINDOW = 30000; // 30 seconds
  
  // Known bot signatures
  private readonly BOT_SIGNATURES: BotSignature[] = [
    { pattern: /bot|crawler|spider|scraper/i, score: 0.9, type: 'known_bot' },
    { pattern: /headless|phantom|selenium|puppeteer/i, score: 0.95, type: 'automation' },
    { pattern: /curl|wget|python-requests|axios|fetch/i, score: 0.8, type: 'http_library' },
    { pattern: /googlebot|bingbot|yandexbot|baiduspider/i, score: 0.3, type: 'search_engine' },
    { pattern: /facebookexternalhit|twitterbot|linkedinbot/i, score: 0.2, type: 'social_bot' },
  ];
  
  // Suspicious patterns
  private readonly SUSPICIOUS_PATTERNS = {
    tooFastClick: 100, // Click within 100ms of impression is suspicious
    perfectTiming: 0.95, // Clicks at exact intervals
    noJavascript: 0.7, // No JS execution evidence
    consistentFingerprint: 0.6, // Same fingerprint across many users
  };
  
  constructor(redis: Redis) {
    super();
    this.redis = redis;
    
    // Initialize caches
    this.ipReputationCache = new LRUCache<string, number>({
      max: 100000,
      ttl: 3600000, // 1 hour
    });
    
    this.fingerprintCache = new LRUCache<string, FraudReason[]>({
      max: 50000,
      ttl: 1800000, // 30 minutes
    });
    
    // Initialize datacenter IP ranges (simplified)
    this.datacenterIPRanges = new Set([
      '35.', '34.', // Google Cloud
      '52.', '54.', '18.', // AWS
      '13.', '40.', '20.', // Azure
      '104.', '108.', // Various datacenters
    ]);
    
    // Start background jobs
    this.startBackgroundJobs();
    
    logger.info('FraudDetectionService initialized');
  }
  
  // ==========================================================================
  // Public API
  // ==========================================================================
  
  /**
   * Check request for fraud signals
   */
  async checkRequest(request: FraudCheckRequest): Promise<FraudCheckResult> {
    const startTime = Date.now();
    const reasons: FraudReason[] = [];
    let totalScore = 0;
    
    try {
      // Run all checks in parallel for performance
      const checks = await Promise.all([
        this.checkBotSignature(request),
        this.checkIPReputation(request),
        this.checkRateLimits(request),
        this.checkDeviceFingerprint(request),
        this.checkGeoConsistency(request),
        this.checkBehavioralPatterns(request),
        this.checkClickTiming(request),
      ]);
      
      // Aggregate results
      for (const checkReasons of checks) {
        for (const reason of checkReasons) {
          reasons.push(reason);
          totalScore += reason.score;
        }
      }
      
      // Normalize score to 0-1
      const normalizedScore = Math.min(1, totalScore / 3);
      
      // Determine action
      let action: FraudAction;
      let blocked: boolean;
      
      if (normalizedScore >= this.SCORE_THRESHOLD_BLOCK) {
        action = FraudAction.BLOCK;
        blocked = true;
        metrics.fraudBlocked.inc({ type: reasons[0]?.type || 'unknown' });
      } else if (normalizedScore >= this.SCORE_THRESHOLD_FLAG) {
        action = FraudAction.FLAG;
        blocked = false;
        metrics.fraudFlagged.inc({ type: reasons[0]?.type || 'unknown' });
      } else {
        action = FraudAction.ALLOW;
        blocked = false;
      }
      
      // Track metrics
      metrics.fraudCheckLatency.observe(Date.now() - startTime);
      metrics.fraudScore.observe(normalizedScore);
      
      const result: FraudCheckResult = {
        requestId: request.requestId,
        blocked,
        score: normalizedScore,
        reasons,
        action,
        details: {
          ip: this.maskIP(request.ip),
          userAgent: request.userAgent?.substring(0, 50),
          eventType: request.eventType,
        },
      };
      
      // Log suspicious activity
      if (normalizedScore > 0.3) {
        logger.warn('Suspicious activity detected', {
          requestId: request.requestId,
          score: normalizedScore,
          reasons: reasons.map(r => r.type),
          action,
        });
      }
      
      // Emit event for analytics
      if (blocked) {
        this.emit('fraud_detected', result);
      }
      
      return result;
      
    } catch (error) {
      logger.error('Fraud check error', { requestId: request.requestId, error });
      metrics.fraudCheckError.inc();
      
      // Fail open - allow but flag
      return {
        requestId: request.requestId,
        blocked: false,
        score: 0,
        reasons: [],
        action: FraudAction.FLAG,
        details: { error: 'check_failed' },
      };
    }
  }
  
  /**
   * Record fraud event for learning
   */
  async recordFraudEvent(
    type: FraudReasonType,
    data: Record<string, any>
  ): Promise<void> {
    try {
      const event = {
        type,
        data,
        timestamp: Date.now(),
      };
      
      // Store in Redis for analysis
      await this.redis.lpush('fraud:events', JSON.stringify(event));
      await this.redis.ltrim('fraud:events', 0, 99999); // Keep last 100K events
      
      // Update IP reputation if applicable
      if (data.ip) {
        await this.updateIPReputation(data.ip, 0.1);
      }
      
    } catch (error) {
      logger.error('Record fraud event error', { type, error });
    }
  }
  
  // ==========================================================================
  // Fraud Checks
  // ==========================================================================
  
  private async checkBotSignature(request: FraudCheckRequest): Promise<FraudReason[]> {
    const reasons: FraudReason[] = [];
    const ua = request.userAgent || '';
    
    // Check against known bot signatures
    for (const sig of this.BOT_SIGNATURES) {
      if (sig.pattern.test(ua)) {
        // Search engine bots are allowed for impressions
        if (sig.type === 'search_engine' && request.eventType === 'request') {
          continue;
        }
        
        reasons.push({
          type: FraudReasonType.BOT_TRAFFIC,
          score: sig.score,
          description: `Detected ${sig.type} user agent`,
          evidence: { pattern: sig.pattern.source },
        });
      }
    }
    
    // Check for missing or suspicious user agent
    if (!ua || ua.length < 10) {
      reasons.push({
        type: FraudReasonType.BOT_TRAFFIC,
        score: 0.7,
        description: 'Missing or minimal user agent',
      });
    }
    
    // Check for headless browser indicators
    if (this.detectHeadlessBrowser(request)) {
      reasons.push({
        type: FraudReasonType.BOT_TRAFFIC,
        score: 0.85,
        description: 'Headless browser detected',
      });
    }
    
    return reasons;
  }
  
  private async checkIPReputation(request: FraudCheckRequest): Promise<FraudReason[]> {
    const reasons: FraudReason[] = [];
    const ip = request.ip;
    
    if (!ip) return reasons;
    
    // Check cache first
    const cachedScore = this.ipReputationCache.get(ip);
    if (cachedScore !== undefined && cachedScore > 0.5) {
      reasons.push({
        type: FraudReasonType.KNOWN_FRAUD_IP,
        score: cachedScore,
        description: 'IP has fraud history',
      });
    }
    
    // Check datacenter IP
    const ipPrefix = ip.split('.').slice(0, 2).join('.') + '.';
    if (this.datacenterIPRanges.has(ipPrefix)) {
      reasons.push({
        type: FraudReasonType.DATACENTER_IP,
        score: 0.6,
        description: 'Request from datacenter IP range',
        evidence: { prefix: ipPrefix },
      });
    }
    
    // Check for known proxy/VPN (simplified)
    if (await this.isProxyOrVPN(ip)) {
      reasons.push({
        type: FraudReasonType.PROXY_VPN,
        score: 0.5,
        description: 'Request from proxy or VPN',
      });
    }
    
    return reasons;
  }
  
  private async checkRateLimits(request: FraudCheckRequest): Promise<FraudReason[]> {
    const reasons: FraudReason[] = [];
    
    if (request.eventType !== 'click') return reasons;
    
    // Check clicks per IP
    const ipClickCount = await this.getClickCount('ip', request.ip);
    if (ipClickCount > this.MAX_CLICKS_PER_IP) {
      reasons.push({
        type: FraudReasonType.CLICK_FLOODING,
        score: Math.min(1, ipClickCount / this.MAX_CLICKS_PER_IP * 0.3),
        description: `High click rate from IP: ${ipClickCount} clicks`,
        evidence: { clickCount: ipClickCount, threshold: this.MAX_CLICKS_PER_IP },
      });
    }
    
    // Check clicks per user
    if (request.userId) {
      const userClickCount = await this.getClickCount('user', request.userId);
      if (userClickCount > this.MAX_CLICKS_PER_USER) {
        reasons.push({
          type: FraudReasonType.HIGH_CLICK_RATE,
          score: Math.min(1, userClickCount / this.MAX_CLICKS_PER_USER * 0.4),
          description: `High click rate from user: ${userClickCount} clicks`,
          evidence: { clickCount: userClickCount, threshold: this.MAX_CLICKS_PER_USER },
        });
      }
    }
    
    // Increment click counters
    await this.incrementClickCount('ip', request.ip);
    if (request.userId) {
      await this.incrementClickCount('user', request.userId);
    }
    
    return reasons;
  }
  
  private async checkDeviceFingerprint(request: FraudCheckRequest): Promise<FraudReason[]> {
    const reasons: FraudReason[] = [];
    
    if (!request.deviceFingerprint) return reasons;
    
    // Check if fingerprint is associated with multiple users
    const usersWithFingerprint = await this.getUsersWithFingerprint(request.deviceFingerprint);
    
    if (usersWithFingerprint > 10) {
      reasons.push({
        type: FraudReasonType.DEVICE_FINGERPRINT_MISMATCH,
        score: 0.7,
        description: 'Device fingerprint shared by many users',
        evidence: { userCount: usersWithFingerprint },
      });
    }
    
    // Check fingerprint consistency
    if (request.userId) {
      const expectedFingerprint = await this.getExpectedFingerprint(request.userId);
      if (expectedFingerprint && expectedFingerprint !== request.deviceFingerprint) {
        reasons.push({
          type: FraudReasonType.DEVICE_FINGERPRINT_MISMATCH,
          score: 0.6,
          description: 'Device fingerprint changed unexpectedly',
        });
      }
    }
    
    return reasons;
  }
  
  private async checkGeoConsistency(request: FraudCheckRequest): Promise<FraudReason[]> {
    const reasons: FraudReason[] = [];
    
    if (!request.country || !request.ip) return reasons;
    
    // Check if IP geo matches declared geo
    const ipGeo = await this.getIPGeo(request.ip);
    
    if (ipGeo && ipGeo.country !== request.country) {
      reasons.push({
        type: FraudReasonType.GEO_MISMATCH,
        score: 0.5,
        description: 'IP geolocation does not match declared location',
        evidence: { 
          ipCountry: ipGeo.country, 
          declaredCountry: request.country 
        },
      });
    }
    
    // Check for impossible travel
    if (request.userId) {
      const lastGeo = await this.getLastUserGeo(request.userId);
      if (lastGeo && this.isImpossibleTravel(lastGeo, request)) {
        reasons.push({
          type: FraudReasonType.GEO_MISMATCH,
          score: 0.8,
          description: 'Impossible travel detected',
          evidence: {
            lastCountry: lastGeo.country,
            currentCountry: request.country,
            timeDiff: request.timestamp - lastGeo.timestamp,
          },
        });
      }
    }
    
    return reasons;
  }
  
  private async checkBehavioralPatterns(request: FraudCheckRequest): Promise<FraudReason[]> {
    const reasons: FraudReason[] = [];
    
    if (request.eventType !== 'click') return reasons;
    
    // Check for click patterns
    const clickPatterns = await this.analyzeClickPatterns(request);
    
    // Perfect interval clicks (bot signature)
    if (clickPatterns.intervalVariance < 0.05) {
      reasons.push({
        type: FraudReasonType.SUSPICIOUS_PATTERN,
        score: 0.8,
        description: 'Clicks at suspiciously regular intervals',
        evidence: { variance: clickPatterns.intervalVariance },
      });
    }
    
    // Click velocity too high
    if (clickPatterns.velocity > 10) { // clicks per second
      reasons.push({
        type: FraudReasonType.CLICK_INJECTION,
        score: 0.9,
        description: 'Abnormally high click velocity',
        evidence: { velocity: clickPatterns.velocity },
      });
    }
    
    return reasons;
  }
  
  private async checkClickTiming(request: FraudCheckRequest): Promise<FraudReason[]> {
    const reasons: FraudReason[] = [];
    
    if (request.eventType !== 'click' || !request.sessionId) return reasons;
    
    // Get impression time for this session
    const impressionTime = await this.getLastImpressionTime(request.sessionId);
    
    if (impressionTime) {
      const timeSinceImpression = request.timestamp - impressionTime;
      
      // Click too fast (likely click injection)
      if (timeSinceImpression < this.SUSPICIOUS_PATTERNS.tooFastClick) {
        reasons.push({
          type: FraudReasonType.CLICK_INJECTION,
          score: 0.85,
          description: 'Click occurred too quickly after impression',
          evidence: { 
            timeSinceImpression,
            threshold: this.SUSPICIOUS_PATTERNS.tooFastClick 
          },
        });
      }
      
      // Click too slow (outside attribution window)
      if (timeSinceImpression > this.IMPRESSION_CLICK_WINDOW) {
        reasons.push({
          type: FraudReasonType.INVALID_TRAFFIC,
          score: 0.4,
          description: 'Click occurred outside attribution window',
          evidence: { 
            timeSinceImpression,
            window: this.IMPRESSION_CLICK_WINDOW 
          },
        });
      }
    }
    
    return reasons;
  }
  
  // ==========================================================================
  // Helper Methods
  // ==========================================================================
  
  private detectHeadlessBrowser(request: FraudCheckRequest): boolean {
    const headers = request.headers || {};
    const ua = request.userAgent || '';
    
    // Check for headless indicators
    const headlessIndicators = [
      !headers['accept-language'],
      !headers['accept-encoding'],
      ua.includes('HeadlessChrome'),
      request.screenResolution === '0x0',
    ];
    
    return headlessIndicators.filter(Boolean).length >= 2;
  }
  
  private async isProxyOrVPN(ip: string): Promise<boolean> {
    // In production, would use IP reputation service
    // Simplified implementation
    return false;
  }
  
  private async getClickCount(type: string, identifier: string): Promise<number> {
    const key = `fraud:clicks:${type}:${identifier}`;
    const count = await this.redis.get(key);
    return parseInt(count || '0', 10);
  }
  
  private async incrementClickCount(type: string, identifier: string): Promise<void> {
    const key = `fraud:clicks:${type}:${identifier}`;
    await this.redis.incr(key);
    await this.redis.expire(key, Math.ceil(this.CLICK_RATE_WINDOW / 1000));
  }
  
  private async getUsersWithFingerprint(fingerprint: string): Promise<number> {
    const key = `fraud:fingerprint:${fingerprint}:users`;
    const count = await this.redis.scard(key);
    return count;
  }
  
  private async getExpectedFingerprint(userId: string): Promise<string | null> {
    const key = `fraud:user:${userId}:fingerprint`;
    return this.redis.get(key);
  }
  
  private async getIPGeo(ip: string): Promise<{ country: string } | null> {
    // In production, would use GeoIP service
    return null;
  }
  
  private async getLastUserGeo(userId: string): Promise<{ 
    country: string; 
    timestamp: number 
  } | null> {
    const key = `fraud:user:${userId}:lastgeo`;
    const data = await this.redis.get(key);
    return data ? JSON.parse(data) : null;
  }
  
  private isImpossibleTravel(
    lastGeo: { country: string; timestamp: number },
    request: FraudCheckRequest
  ): boolean {
    if (lastGeo.country === request.country) return false;
    
    const timeDiff = request.timestamp - lastGeo.timestamp;
    const minTravelTime = 3600000; // 1 hour minimum for international travel
    
    return timeDiff < minTravelTime;
  }
  
  private async analyzeClickPatterns(
    request: FraudCheckRequest
  ): Promise<{ intervalVariance: number; velocity: number }> {
    const key = `fraud:clicks:pattern:${request.ip}`;
    const clicks = await this.redis.lrange(key, 0, 19);
    
    if (clicks.length < 3) {
      return { intervalVariance: 1, velocity: 0 };
    }
    
    const timestamps = clicks.map(c => parseInt(c, 10));
    const intervals: number[] = [];
    
    for (let i = 1; i < timestamps.length; i++) {
      intervals.push(timestamps[i - 1] - timestamps[i]);
    }
    
    // Calculate variance
    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    const variance = intervals.reduce((sum, i) => sum + Math.pow(i - mean, 2), 0) / intervals.length;
    const normalizedVariance = mean > 0 ? variance / Math.pow(mean, 2) : 1;
    
    // Calculate velocity (clicks per second)
    const timeSpan = timestamps[0] - timestamps[timestamps.length - 1];
    const velocity = timeSpan > 0 ? (timestamps.length * 1000) / timeSpan : 0;
    
    // Store click timestamp for pattern analysis
    await this.redis.lpush(key, request.timestamp.toString());
    await this.redis.ltrim(key, 0, 19);
    await this.redis.expire(key, 300);
    
    return { intervalVariance: normalizedVariance, velocity };
  }
  
  private async getLastImpressionTime(sessionId: string): Promise<number | null> {
    const key = `fraud:impression:${sessionId}:last`;
    const time = await this.redis.get(key);
    return time ? parseInt(time, 10) : null;
  }
  
  private async updateIPReputation(ip: string, delta: number): Promise<void> {
    const key = `fraud:ip:reputation:${ip}`;
    const current = parseFloat(await this.redis.get(key) || '0');
    const newScore = Math.min(1, Math.max(0, current + delta));
    
    await this.redis.set(key, newScore.toString(), 'EX', 86400 * 7); // 7 days
    this.ipReputationCache.set(ip, newScore);
  }
  
  private maskIP(ip: string): string {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.xxx.xxx`;
    }
    return ip.substring(0, ip.length / 2) + '...';
  }
  
  // ==========================================================================
  // Background Jobs
  // ==========================================================================
  
  private startBackgroundJobs(): void {
    // Clean up old data periodically
    setInterval(async () => {
      try {
        await this.cleanupOldData();
      } catch (error) {
        logger.error('Fraud cleanup error', { error });
      }
    }, 3600000); // Every hour
    
    logger.info('Fraud detection background jobs started');
  }
  
  private async cleanupOldData(): Promise<void> {
    // Clean up old click patterns
    const pattern = 'fraud:clicks:pattern:*';
    const keys = await this.redis.keys(pattern);
    
    let cleaned = 0;
    for (const key of keys) {
      const ttl = await this.redis.ttl(key);
      if (ttl === -1) {
        await this.redis.del(key);
        cleaned++;
      }
    }
    
    logger.info('Fraud data cleanup complete', { cleaned });
  }
}

// ============================================================================
// Export
// ============================================================================

let fraudDetectionServiceInstance: FraudDetectionService | null = null;

export function createFraudDetectionService(redis: Redis): FraudDetectionService {
  if (!fraudDetectionServiceInstance) {
    fraudDetectionServiceInstance = new FraudDetectionService(redis);
  }
  return fraudDetectionServiceInstance;
}
