/**
 * Google-Level Circuit Breaker Implementation
 * 
 * Features:
 * - Three states: Closed, Open, Half-Open
 * - Configurable failure thresholds
 * - Automatic recovery
 * - Fallback support
 * - Bulkhead pattern support
 * - Per-service circuit breakers
 * - Health monitoring
 */

import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export enum CircuitState {
  CLOSED = 'CLOSED',
  OPEN = 'OPEN',
  HALF_OPEN = 'HALF_OPEN'
}

export interface CircuitBreakerConfig {
  name: string;
  failureThreshold: number;        // Number of failures before opening
  successThreshold: number;        // Successes needed in half-open to close
  timeout: number;                 // Time in ms before trying half-open
  volumeThreshold: number;         // Minimum requests before evaluating
  errorThresholdPercentage: number;// Percentage of failures to open
  rollingWindowMs: number;         // Time window for failure counting
  fallback?: <T>() => T | Promise<T>;
  onStateChange?: (from: CircuitState, to: CircuitState) => void;
  onSuccess?: () => void;
  onFailure?: (error: Error) => void;
}

export interface CircuitBreakerStats {
  state: CircuitState;
  failures: number;
  successes: number;
  totalRequests: number;
  lastFailureTime?: Date;
  lastSuccessTime?: Date;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  errorPercentage: number;
}

interface RollingWindowEntry {
  timestamp: number;
  success: boolean;
}

// ============================================================================
// Circuit Breaker Implementation
// ============================================================================

export class CircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED;
  private failures: number = 0;
  private successes: number = 0;
  private consecutiveFailures: number = 0;
  private consecutiveSuccesses: number = 0;
  private lastFailureTime?: Date;
  private lastSuccessTime?: Date;
  private nextAttemptTime: number = 0;
  private rollingWindow: RollingWindowEntry[] = [];
  private halfOpenRequests: number = 0;
  private maxHalfOpenRequests: number = 3;

  // Prometheus metrics
  private stateGauge = metricsRegistry.gauge({
    name: 'circuit_breaker_state',
    help: 'Circuit breaker state (0=closed, 1=open, 2=half-open)',
    labelNames: ['name']
  });

  private requestsTotal = metricsRegistry.counter({
    name: 'circuit_breaker_requests_total',
    help: 'Total requests through circuit breaker',
    labelNames: ['name', 'result']
  });

  private failuresTotal = metricsRegistry.counter({
    name: 'circuit_breaker_failures_total',
    help: 'Total failures recorded by circuit breaker',
    labelNames: ['name']
  });

  private stateTransitions = metricsRegistry.counter({
    name: 'circuit_breaker_state_transitions_total',
    help: 'Total state transitions',
    labelNames: ['name', 'from', 'to']
  });

  constructor(private config: CircuitBreakerConfig) {
    this.stateGauge.set({ name: config.name }, 0);
    logger.info('Circuit breaker initialized', { name: config.name });
  }

  /**
   * Execute a function through the circuit breaker
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Check if circuit is open
    if (this.state === CircuitState.OPEN) {
      if (Date.now() < this.nextAttemptTime) {
        this.requestsTotal.inc({ name: this.config.name, result: 'rejected' });
        
        if (this.config.fallback) {
          logger.debug('Circuit open, using fallback', { name: this.config.name });
          return this.config.fallback<T>();
        }
        
        throw new CircuitBreakerError(
          `Circuit breaker '${this.config.name}' is open`,
          this.config.name,
          this.state
        );
      }
      
      // Transition to half-open
      this.transitionTo(CircuitState.HALF_OPEN);
    }

    // Check if half-open has too many concurrent requests
    if (this.state === CircuitState.HALF_OPEN) {
      if (this.halfOpenRequests >= this.maxHalfOpenRequests) {
        this.requestsTotal.inc({ name: this.config.name, result: 'rejected' });
        
        if (this.config.fallback) {
          return this.config.fallback<T>();
        }
        
        throw new CircuitBreakerError(
          `Circuit breaker '${this.config.name}' half-open limit reached`,
          this.config.name,
          this.state
        );
      }
      this.halfOpenRequests++;
    }

    try {
      const result = await fn();
      this.recordSuccess();
      return result;
    } catch (error) {
      this.recordFailure(error as Error);
      throw error;
    } finally {
      if (this.state === CircuitState.HALF_OPEN) {
        this.halfOpenRequests--;
      }
    }
  }

  /**
   * Execute with timeout
   */
  async executeWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    return this.execute(() => {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Operation timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        fn()
          .then(result => {
            clearTimeout(timer);
            resolve(result);
          })
          .catch(error => {
            clearTimeout(timer);
            reject(error);
          });
      });
    });
  }

  /**
   * Record a successful operation
   */
  private recordSuccess(): void {
    const now = Date.now();
    this.successes++;
    this.consecutiveSuccesses++;
    this.consecutiveFailures = 0;
    this.lastSuccessTime = new Date();

    // Add to rolling window
    this.rollingWindow.push({ timestamp: now, success: true });
    this.cleanRollingWindow();

    this.requestsTotal.inc({ name: this.config.name, result: 'success' });

    if (this.config.onSuccess) {
      this.config.onSuccess();
    }

    // Check if we should close the circuit
    if (this.state === CircuitState.HALF_OPEN) {
      if (this.consecutiveSuccesses >= this.config.successThreshold) {
        this.transitionTo(CircuitState.CLOSED);
      }
    }

    logger.debug('Circuit breaker success', {
      name: this.config.name,
      state: this.state,
      consecutiveSuccesses: this.consecutiveSuccesses
    });
  }

  /**
   * Record a failed operation
   */
  private recordFailure(error: Error): void {
    const now = Date.now();
    this.failures++;
    this.consecutiveFailures++;
    this.consecutiveSuccesses = 0;
    this.lastFailureTime = new Date();

    // Add to rolling window
    this.rollingWindow.push({ timestamp: now, success: false });
    this.cleanRollingWindow();

    this.requestsTotal.inc({ name: this.config.name, result: 'failure' });
    this.failuresTotal.inc({ name: this.config.name });

    if (this.config.onFailure) {
      this.config.onFailure(error);
    }

    logger.warn('Circuit breaker failure', {
      name: this.config.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      error: error.message
    });

    // Check if we should open the circuit
    if (this.state === CircuitState.CLOSED) {
      if (this.shouldTrip()) {
        this.transitionTo(CircuitState.OPEN);
      }
    } else if (this.state === CircuitState.HALF_OPEN) {
      // Any failure in half-open immediately opens
      this.transitionTo(CircuitState.OPEN);
    }
  }

  /**
   * Check if circuit should trip open
   */
  private shouldTrip(): boolean {
    const windowEntries = this.rollingWindow;
    
    // Check volume threshold
    if (windowEntries.length < this.config.volumeThreshold) {
      return false;
    }

    // Check failure threshold
    if (this.consecutiveFailures >= this.config.failureThreshold) {
      return true;
    }

    // Check error percentage
    const failures = windowEntries.filter(e => !e.success).length;
    const errorPercentage = (failures / windowEntries.length) * 100;
    
    return errorPercentage >= this.config.errorThresholdPercentage;
  }

  /**
   * Transition to a new state
   */
  private transitionTo(newState: CircuitState): void {
    const oldState = this.state;
    this.state = newState;

    // Update metrics
    const stateValue = newState === CircuitState.CLOSED ? 0 : 
                       newState === CircuitState.OPEN ? 1 : 2;
    this.stateGauge.set({ name: this.config.name }, stateValue);
    this.stateTransitions.inc({ name: this.config.name, from: oldState, to: newState });

    // Set next attempt time for open state
    if (newState === CircuitState.OPEN) {
      this.nextAttemptTime = Date.now() + this.config.timeout;
    }

    // Reset counters for half-open
    if (newState === CircuitState.HALF_OPEN) {
      this.consecutiveSuccesses = 0;
      this.halfOpenRequests = 0;
    }

    // Reset counters for closed
    if (newState === CircuitState.CLOSED) {
      this.consecutiveFailures = 0;
      this.consecutiveSuccesses = 0;
      this.rollingWindow = [];
    }

    // Notify state change
    if (this.config.onStateChange) {
      this.config.onStateChange(oldState, newState);
    }

    logger.info('Circuit breaker state transition', {
      name: this.config.name,
      from: oldState,
      to: newState
    });
  }

  /**
   * Clean old entries from rolling window
   */
  private cleanRollingWindow(): void {
    const cutoff = Date.now() - this.config.rollingWindowMs;
    this.rollingWindow = this.rollingWindow.filter(e => e.timestamp > cutoff);
  }

  /**
   * Get current statistics
   */
  getStats(): CircuitBreakerStats {
    this.cleanRollingWindow();
    
    const windowEntries = this.rollingWindow;
    const failures = windowEntries.filter(e => !e.success).length;
    const errorPercentage = windowEntries.length > 0 
      ? (failures / windowEntries.length) * 100 
      : 0;

    return {
      state: this.state,
      failures: this.failures,
      successes: this.successes,
      totalRequests: this.failures + this.successes,
      lastFailureTime: this.lastFailureTime,
      lastSuccessTime: this.lastSuccessTime,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
      errorPercentage
    };
  }

  /**
   * Get current state
   */
  getState(): CircuitState {
    return this.state;
  }

  /**
   * Check if circuit is available
   */
  isAvailable(): boolean {
    if (this.state === CircuitState.CLOSED) {
      return true;
    }
    if (this.state === CircuitState.OPEN) {
      return Date.now() >= this.nextAttemptTime;
    }
    // Half-open: limited availability
    return this.halfOpenRequests < this.maxHalfOpenRequests;
  }

  /**
   * Manually reset the circuit breaker
   */
  reset(): void {
    this.transitionTo(CircuitState.CLOSED);
    this.failures = 0;
    this.successes = 0;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.rollingWindow = [];
    
    logger.info('Circuit breaker manually reset', { name: this.config.name });
  }

  /**
   * Force open the circuit breaker
   */
  forceOpen(): void {
    this.transitionTo(CircuitState.OPEN);
    logger.warn('Circuit breaker force opened', { name: this.config.name });
  }
}

// ============================================================================
// Circuit Breaker Error
// ============================================================================

export class CircuitBreakerError extends Error {
  constructor(
    message: string,
    public readonly circuitName: string,
    public readonly circuitState: CircuitState
  ) {
    super(message);
    this.name = 'CircuitBreakerError';
  }
}

// ============================================================================
// Circuit Breaker Registry
// ============================================================================

class CircuitBreakerRegistry {
  private breakers: Map<string, CircuitBreaker> = new Map();

  register(config: CircuitBreakerConfig): CircuitBreaker {
    if (this.breakers.has(config.name)) {
      return this.breakers.get(config.name)!;
    }

    const breaker = new CircuitBreaker(config);
    this.breakers.set(config.name, breaker);
    return breaker;
  }

  get(name: string): CircuitBreaker | undefined {
    return this.breakers.get(name);
  }

  getOrCreate(name: string, config?: Partial<CircuitBreakerConfig>): CircuitBreaker {
    if (this.breakers.has(name)) {
      return this.breakers.get(name)!;
    }

    return this.register({
      name,
      failureThreshold: 5,
      successThreshold: 3,
      timeout: 30000,
      volumeThreshold: 10,
      errorThresholdPercentage: 50,
      rollingWindowMs: 60000,
      ...config
    });
  }

  getAllStats(): Map<string, CircuitBreakerStats> {
    const stats = new Map<string, CircuitBreakerStats>();
    for (const [name, breaker] of this.breakers) {
      stats.set(name, breaker.getStats());
    }
    return stats;
  }

  getHealthSummary(): {
    total: number;
    closed: number;
    open: number;
    halfOpen: number;
    healthy: boolean;
  } {
    let closed = 0, open = 0, halfOpen = 0;
    
    for (const breaker of this.breakers.values()) {
      switch (breaker.getState()) {
        case CircuitState.CLOSED: closed++; break;
        case CircuitState.OPEN: open++; break;
        case CircuitState.HALF_OPEN: halfOpen++; break;
      }
    }

    return {
      total: this.breakers.size,
      closed,
      open,
      halfOpen,
      healthy: open === 0
    };
  }

  resetAll(): void {
    for (const breaker of this.breakers.values()) {
      breaker.reset();
    }
    logger.info('All circuit breakers reset');
  }
}

// ============================================================================
// Pre-configured Circuit Breakers
// ============================================================================

export const circuitBreakerRegistry = new CircuitBreakerRegistry();

// Database circuit breaker
export const databaseCircuitBreaker = circuitBreakerRegistry.register({
  name: 'database',
  failureThreshold: 3,
  successThreshold: 2,
  timeout: 10000,
  volumeThreshold: 5,
  errorThresholdPercentage: 50,
  rollingWindowMs: 30000,
  onStateChange: (from, to) => {
    if (to === CircuitState.OPEN) {
      logger.error('Database circuit breaker opened!');
    }
  }
});

// External API circuit breaker
export const externalApiCircuitBreaker = circuitBreakerRegistry.register({
  name: 'external_api',
  failureThreshold: 5,
  successThreshold: 3,
  timeout: 30000,
  volumeThreshold: 10,
  errorThresholdPercentage: 60,
  rollingWindowMs: 60000
});

// ML Service circuit breaker
export const mlServiceCircuitBreaker = circuitBreakerRegistry.register({
  name: 'ml_service',
  failureThreshold: 3,
  successThreshold: 2,
  timeout: 15000,
  volumeThreshold: 5,
  errorThresholdPercentage: 40,
  rollingWindowMs: 30000,
  fallback: () => ({ prediction: 0.02, confidence: 0.5, fromFallback: true })
});

// Cache circuit breaker
export const cacheCircuitBreaker = circuitBreakerRegistry.register({
  name: 'cache',
  failureThreshold: 5,
  successThreshold: 2,
  timeout: 5000,
  volumeThreshold: 10,
  errorThresholdPercentage: 70,
  rollingWindowMs: 30000
});

// Export factory function
export function createCircuitBreaker(config: CircuitBreakerConfig): CircuitBreaker {
  return circuitBreakerRegistry.register(config);
}
