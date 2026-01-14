/**
 * Middleware Index
 * 
 * Central export for all enterprise middleware
 */

// Rate Limiting
export { 
  RateLimiter,
  createRateLimiter,
  rateLimitMiddleware,
  apiRateLimiter,
  strictRateLimiter,
  adServingRateLimiter,
  authRateLimiter,
  searchRateLimiter
} from './rate-limit/rate-limiter';
export type { RateLimitConfig, RateLimitInfo } from './rate-limit/rate-limiter';

// Circuit Breaker
export {
  CircuitBreaker,
  CircuitBreakerError,
  circuitBreakerRegistry,
  createCircuitBreaker,
  databaseCircuitBreaker,
  externalApiCircuitBreaker,
  mlServiceCircuitBreaker,
  cacheCircuitBreaker,
  CircuitState
} from './circuit-breaker/circuit-breaker';
export type { CircuitBreakerConfig, CircuitBreakerStats } from './circuit-breaker/circuit-breaker';

// Distributed Tracing
export {
  Tracer,
  tracer,
  tracingMiddleware,
  createTracingMiddleware,
  SpanStatus,
  SpanKind,
  PropagatorType
} from './tracing/distributed-tracing';
export type { TraceContext, Span, TracingConfig } from './tracing/distributed-tracing';

// RBAC
export {
  RBACService,
  rbacService,
  requirePermission,
  requireRole,
  Role,
  Permission
} from './rbac/rbac-middleware';
export type { User, Resource, PolicyContext, AuditEntry } from './rbac/rbac-middleware';
