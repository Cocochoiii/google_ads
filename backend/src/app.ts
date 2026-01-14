// ============================================================================
// AdServe Pro - Main Application Entry Point
// Enterprise-grade Express server with comprehensive middleware stack
// ============================================================================

import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { createServer, Server } from 'http';
import { Redis } from 'ioredis';
import { PrismaClient } from '@prisma/client';

import { logger } from './utils/logger';
import { getMetrics, getContentType, metrics } from './monitoring/metrics';
import { createCacheManager } from './cache/cache-manager';
import { createKafkaService } from './kafka/kafka-service';
import { createCTRPredictionService } from './ml/ctr-prediction';
import { createBudgetPacingService } from './core/budget/budget-pacing';
import { createFraudDetectionService } from './core/fraud/fraud-detection';

// Import routes
import { createAdsRouter } from './api/v1/ads.routes';
import { createCampaignRouter } from './api/v1/campaigns.routes';
import { createAnalyticsRouter } from './api/v1/analytics.routes';
import { createBiddingRouter } from './api/v1/bidding.routes';

// ============================================================================
// Configuration
// ============================================================================

interface AppConfig {
  port: number;
  env: string;
  corsOrigins: string[];
  rateLimitWindowMs: number;
  rateLimitMax: number;
  redis: {
    host: string;
    port: number;
    password?: string;
  };
  redisCluster: {
    host: string;
    port: number;
  };
  kafka: {
    brokers: string[];
    clientId: string;
  };
}

const config: AppConfig = {
  port: parseInt(process.env.PORT || '3001', 10),
  env: process.env.NODE_ENV || 'development',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000').split(','),
  rateLimitWindowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
  rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX || '1000', 10),
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD,
  },
  redisCluster: {
    host: process.env.REDIS_CLUSTER_HOST || 'localhost',
    port: parseInt(process.env.REDIS_CLUSTER_PORT || '6380', 10),
  },
  kafka: {
    brokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
    clientId: process.env.KAFKA_CLIENT_ID || 'adserve-pro',
  },
};

// ============================================================================
// Application Factory
// ============================================================================

export async function createApp(): Promise<{ app: Application; server: Server }> {
  const app = express();
  
  // ========================================================================
  // Database & Services Initialization
  // ========================================================================
  
  // Initialize Prisma
  const prisma = new PrismaClient({
    log: config.env === 'development' ? ['query', 'info', 'warn', 'error'] : ['error'],
  });
  
  // Initialize Redis
  const redis = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password,
    retryStrategy: (times) => Math.min(times * 50, 2000),
    maxRetriesPerRequest: 3,
  });
  
  const redisCluster = new Redis({
    host: config.redisCluster.host,
    port: config.redisCluster.port,
    retryStrategy: (times) => Math.min(times * 50, 2000),
  });
  
  // Initialize services
  const cacheManager = createCacheManager(redis, redisCluster);
  const kafkaService = createKafkaService(config.kafka);
  const budgetService = createBudgetPacingService(redis);
  const fraudService = createFraudDetectionService(redis);
  const ctrService = await createCTRPredictionService();
  
  // Connect Kafka
  await kafkaService.connect();
  
  // ========================================================================
  // Middleware Stack
  // ========================================================================
  
  // Security headers
  app.use(helmet({
    contentSecurityPolicy: config.env === 'production',
    crossOriginEmbedderPolicy: false,
  }));
  
  // CORS
  app.use(cors({
    origin: config.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'X-API-Key'],
    credentials: true,
    maxAge: 86400,
  }));
  
  // Compression
  app.use(compression({
    threshold: 1024,
    level: 6,
  }));
  
  // Body parsing
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  
  // Request ID middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    req.id = req.headers['x-request-id'] as string || 
             `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    res.setHeader('X-Request-ID', req.id);
    next();
  });
  
  // Request logging
  app.use((req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    
    res.on('finish', () => {
      const duration = Date.now() - startTime;
      const route = req.route?.path || req.path;
      
      // Record metrics
      metrics.httpRequestDuration.observe(
        { method: req.method, route, status_code: res.statusCode.toString() },
        duration / 1000
      );
      metrics.httpRequestTotal.inc({
        method: req.method,
        route,
        status_code: res.statusCode.toString(),
      });
      
      // Log request
      logger.info('HTTP Request', {
        requestId: req.id,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        duration,
        userAgent: req.headers['user-agent'],
        ip: req.ip,
      });
    });
    
    next();
  });
  
  // Rate limiting
  const limiter = rateLimit({
    windowMs: config.rateLimitWindowMs,
    max: config.rateLimitMax,
    message: { error: 'Too many requests, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
      return req.headers['x-api-key'] as string || req.ip || 'unknown';
    },
    handler: (req, res) => {
      metrics.rateLimitHits.inc({ endpoint: req.path });
      res.status(429).json({ error: 'Rate limit exceeded' });
    },
  });
  
  app.use('/api/', limiter);
  
  // ========================================================================
  // Health & Metrics Endpoints
  // ========================================================================
  
  // Health check
  app.get('/health', async (req: Request, res: Response) => {
    const checks = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: process.env.npm_package_version || '1.0.0',
      services: {
        database: 'unknown',
        redis: 'unknown',
        kafka: 'unknown',
      },
    };
    
    try {
      // Check database
      await prisma.$queryRaw`SELECT 1`;
      checks.services.database = 'healthy';
      metrics.healthCheckStatus.set({ component: 'database' }, 1);
    } catch {
      checks.services.database = 'unhealthy';
      checks.status = 'degraded';
      metrics.healthCheckStatus.set({ component: 'database' }, 0);
    }
    
    try {
      // Check Redis
      await redis.ping();
      checks.services.redis = 'healthy';
      metrics.healthCheckStatus.set({ component: 'redis' }, 1);
    } catch {
      checks.services.redis = 'unhealthy';
      checks.status = 'degraded';
      metrics.healthCheckStatus.set({ component: 'redis' }, 0);
    }
    
    try {
      // Check Kafka
      const kafkaHealthy = await kafkaService.healthCheck();
      checks.services.kafka = kafkaHealthy ? 'healthy' : 'unhealthy';
      metrics.healthCheckStatus.set({ component: 'kafka' }, kafkaHealthy ? 1 : 0);
    } catch {
      checks.services.kafka = 'unhealthy';
      checks.status = 'degraded';
      metrics.healthCheckStatus.set({ component: 'kafka' }, 0);
    }
    
    const statusCode = checks.status === 'healthy' ? 200 : 503;
    res.status(statusCode).json(checks);
  });
  
  // Liveness probe
  app.get('/health/live', (req: Request, res: Response) => {
    res.status(200).json({ status: 'alive' });
  });
  
  // Readiness probe
  app.get('/health/ready', async (req: Request, res: Response) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      await redis.ping();
      res.status(200).json({ status: 'ready' });
    } catch (error) {
      res.status(503).json({ status: 'not ready', error: (error as Error).message });
    }
  });
  
  // Metrics endpoint
  app.get('/metrics', async (req: Request, res: Response) => {
    try {
      res.set('Content-Type', getContentType());
      res.end(await getMetrics());
    } catch (error) {
      res.status(500).json({ error: 'Failed to collect metrics' });
    }
  });
  
  // ========================================================================
  // API Routes
  // ========================================================================
  
  // API versioning
  const apiV1 = express.Router();
  
  // Mount route modules
  apiV1.use('/ads', createAdsRouter({
    prisma,
    cacheManager,
    kafkaService,
    ctrService,
    budgetService,
    fraudService,
  }));
  
  apiV1.use('/campaigns', createCampaignRouter({
    prisma,
    cacheManager,
    kafkaService,
  }));
  
  apiV1.use('/analytics', createAnalyticsRouter({
    prisma,
    cacheManager,
  }));
  
  apiV1.use('/bidding', createBiddingRouter({
    prisma,
    cacheManager,
    kafkaService,
    ctrService,
    budgetService,
    fraudService,
  }));
  
  // Mount API
  app.use('/api/v1', apiV1);
  
  // ========================================================================
  // Error Handling
  // ========================================================================
  
  // 404 handler
  app.use((req: Request, res: Response) => {
    res.status(404).json({
      error: 'Not Found',
      message: `Cannot ${req.method} ${req.path}`,
      requestId: req.id,
    });
  });
  
  // Global error handler
  app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
    logger.error('Unhandled error', {
      requestId: req.id,
      error: err.message,
      stack: err.stack,
      path: req.path,
      method: req.method,
    });
    
    // Don't expose internal errors in production
    const message = config.env === 'production' 
      ? 'Internal server error' 
      : err.message;
    
    res.status(500).json({
      error: 'Internal Server Error',
      message,
      requestId: req.id,
    });
  });
  
  // ========================================================================
  // Server Creation
  // ========================================================================
  
  const server = createServer(app);
  
  // Graceful shutdown
  const gracefulShutdown = async (signal: string) => {
    logger.info(`Received ${signal}, starting graceful shutdown`);
    
    server.close(async () => {
      logger.info('HTTP server closed');
      
      try {
        await kafkaService.disconnect();
        await redis.quit();
        await redisCluster.quit();
        await prisma.$disconnect();
        
        logger.info('All connections closed');
        process.exit(0);
      } catch (error) {
        logger.error('Error during shutdown', { error });
        process.exit(1);
      }
    });
    
    // Force shutdown after timeout
    setTimeout(() => {
      logger.error('Forced shutdown due to timeout');
      process.exit(1);
    }, 30000);
  };
  
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  
  // Store services on app for access in routes
  app.locals.prisma = prisma;
  app.locals.redis = redis;
  app.locals.cacheManager = cacheManager;
  app.locals.kafkaService = kafkaService;
  app.locals.ctrService = ctrService;
  app.locals.budgetService = budgetService;
  app.locals.fraudService = fraudService;
  
  return { app, server };
}

// ============================================================================
// Server Startup
// ============================================================================

async function main() {
  try {
    const { app, server } = await createApp();
    
    server.listen(config.port, () => {
      logger.info(`🚀 AdServe Pro server started`, {
        port: config.port,
        env: config.env,
        nodeVersion: process.version,
      });
      
      // Update uptime metric
      setInterval(() => {
        metrics.systemUptime.set(process.uptime());
      }, 10000);
    });
    
  } catch (error) {
    logger.error('Failed to start server', { error });
    process.exit(1);
  }
}

// Run if main module
if (require.main === module) {
  main();
}

// Extend Express Request type
declare global {
  namespace Express {
    interface Request {
      id?: string;
    }
  }
}

export { config };
