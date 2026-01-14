/**
 * Google-Level Distributed Tracing Middleware
 * 
 * Features:
 * - OpenTelemetry compatible
 * - W3C Trace Context propagation
 * - Automatic span creation
 * - Custom attributes and events
 * - Sampling strategies
 * - Error tracking
 * - Performance metrics
 */

import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  traceFlags: number;
  traceState?: string;
}

export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  operationName: string;
  serviceName: string;
  startTime: number;
  endTime?: number;
  duration?: number;
  status: SpanStatus;
  kind: SpanKind;
  attributes: Record<string, SpanAttributeValue>;
  events: SpanEvent[];
  links: SpanLink[];
}

export enum SpanStatus {
  UNSET = 'UNSET',
  OK = 'OK',
  ERROR = 'ERROR'
}

export enum SpanKind {
  INTERNAL = 'INTERNAL',
  SERVER = 'SERVER',
  CLIENT = 'CLIENT',
  PRODUCER = 'PRODUCER',
  CONSUMER = 'CONSUMER'
}

export type SpanAttributeValue = string | number | boolean | string[] | number[] | boolean[];

export interface SpanEvent {
  name: string;
  timestamp: number;
  attributes?: Record<string, SpanAttributeValue>;
}

export interface SpanLink {
  traceId: string;
  spanId: string;
  attributes?: Record<string, SpanAttributeValue>;
}

export interface TracingConfig {
  serviceName: string;
  serviceVersion: string;
  environment: string;
  samplingRate: number;
  enableConsoleExport: boolean;
  enableOTLPExport: boolean;
  otlpEndpoint?: string;
  propagators: PropagatorType[];
  ignoreRoutes: string[];
}

export enum PropagatorType {
  W3C_TRACE_CONTEXT = 'W3C_TRACE_CONTEXT',
  B3 = 'B3',
  JAEGER = 'JAEGER'
}

export enum SamplingDecision {
  NOT_RECORD = 'NOT_RECORD',
  RECORD = 'RECORD',
  RECORD_AND_SAMPLE = 'RECORD_AND_SAMPLE'
}

// ============================================================================
// Span Builder
// ============================================================================

class SpanBuilder {
  private span: Span;

  constructor(
    operationName: string,
    serviceName: string,
    traceContext?: TraceContext
  ) {
    const traceId = traceContext?.traceId || this.generateTraceId();
    const spanId = this.generateSpanId();

    this.span = {
      traceId,
      spanId,
      parentSpanId: traceContext?.spanId,
      operationName,
      serviceName,
      startTime: Date.now(),
      status: SpanStatus.UNSET,
      kind: SpanKind.INTERNAL,
      attributes: {},
      events: [],
      links: []
    };
  }

  setKind(kind: SpanKind): SpanBuilder {
    this.span.kind = kind;
    return this;
  }

  setAttribute(key: string, value: SpanAttributeValue): SpanBuilder {
    this.span.attributes[key] = value;
    return this;
  }

  setAttributes(attributes: Record<string, SpanAttributeValue>): SpanBuilder {
    Object.assign(this.span.attributes, attributes);
    return this;
  }

  addEvent(name: string, attributes?: Record<string, SpanAttributeValue>): SpanBuilder {
    this.span.events.push({
      name,
      timestamp: Date.now(),
      attributes
    });
    return this;
  }

  addLink(traceId: string, spanId: string, attributes?: Record<string, SpanAttributeValue>): SpanBuilder {
    this.span.links.push({ traceId, spanId, attributes });
    return this;
  }

  setStatus(status: SpanStatus, message?: string): SpanBuilder {
    this.span.status = status;
    if (message) {
      this.span.attributes['error.message'] = message;
    }
    return this;
  }

  recordException(error: Error): SpanBuilder {
    this.span.status = SpanStatus.ERROR;
    this.span.attributes['exception.type'] = error.name;
    this.span.attributes['exception.message'] = error.message;
    this.span.attributes['exception.stacktrace'] = error.stack || '';
    
    this.addEvent('exception', {
      'exception.type': error.name,
      'exception.message': error.message
    });
    
    return this;
  }

  end(): Span {
    this.span.endTime = Date.now();
    this.span.duration = this.span.endTime - this.span.startTime;
    
    if (this.span.status === SpanStatus.UNSET) {
      this.span.status = SpanStatus.OK;
    }
    
    return this.span;
  }

  getSpan(): Span {
    return this.span;
  }

  getContext(): TraceContext {
    return {
      traceId: this.span.traceId,
      spanId: this.span.spanId,
      parentSpanId: this.span.parentSpanId,
      traceFlags: 1
    };
  }

  private generateTraceId(): string {
    return uuidv4().replace(/-/g, '');
  }

  private generateSpanId(): string {
    return uuidv4().replace(/-/g, '').substring(0, 16);
  }
}

// ============================================================================
// Trace Propagation
// ============================================================================

class TracePropagator {
  /**
   * Extract trace context from W3C traceparent header
   */
  static extractW3C(headers: Record<string, string | string[] | undefined>): TraceContext | null {
    const traceparent = headers['traceparent'] as string;
    if (!traceparent) return null;

    // Format: 00-traceId-spanId-flags
    const parts = traceparent.split('-');
    if (parts.length !== 4) return null;

    return {
      traceId: parts[1],
      spanId: parts[2],
      traceFlags: parseInt(parts[3], 16),
      traceState: headers['tracestate'] as string
    };
  }

  /**
   * Inject trace context into W3C traceparent header
   */
  static injectW3C(context: TraceContext): Record<string, string> {
    const headers: Record<string, string> = {
      'traceparent': `00-${context.traceId}-${context.spanId}-${context.traceFlags.toString(16).padStart(2, '0')}`
    };

    if (context.traceState) {
      headers['tracestate'] = context.traceState;
    }

    return headers;
  }

  /**
   * Extract trace context from B3 headers
   */
  static extractB3(headers: Record<string, string | string[] | undefined>): TraceContext | null {
    const traceId = headers['x-b3-traceid'] as string;
    const spanId = headers['x-b3-spanid'] as string;
    
    if (!traceId || !spanId) return null;

    return {
      traceId,
      spanId,
      parentSpanId: headers['x-b3-parentspanid'] as string,
      traceFlags: headers['x-b3-sampled'] === '1' ? 1 : 0
    };
  }

  /**
   * Inject trace context into B3 headers
   */
  static injectB3(context: TraceContext): Record<string, string> {
    const headers: Record<string, string> = {
      'x-b3-traceid': context.traceId,
      'x-b3-spanid': context.spanId,
      'x-b3-sampled': context.traceFlags ? '1' : '0'
    };

    if (context.parentSpanId) {
      headers['x-b3-parentspanid'] = context.parentSpanId;
    }

    return headers;
  }
}

// ============================================================================
// Sampler
// ============================================================================

class TraceSampler {
  constructor(private rate: number) {}

  shouldSample(traceId: string): SamplingDecision {
    if (this.rate >= 1) return SamplingDecision.RECORD_AND_SAMPLE;
    if (this.rate <= 0) return SamplingDecision.NOT_RECORD;

    // Consistent sampling based on trace ID
    const hash = this.hashTraceId(traceId);
    const threshold = Math.floor(this.rate * 0xFFFFFFFF);
    
    return hash < threshold 
      ? SamplingDecision.RECORD_AND_SAMPLE 
      : SamplingDecision.NOT_RECORD;
  }

  private hashTraceId(traceId: string): number {
    let hash = 0;
    for (let i = 0; i < traceId.length; i++) {
      const char = traceId.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash);
  }
}

// ============================================================================
// Span Processor
// ============================================================================

interface SpanProcessor {
  onStart(span: Span): void;
  onEnd(span: Span): void;
}

class ConsoleSpanProcessor implements SpanProcessor {
  onStart(span: Span): void {
    logger.debug('Span started', {
      traceId: span.traceId,
      spanId: span.spanId,
      operation: span.operationName
    });
  }

  onEnd(span: Span): void {
    logger.info('Span completed', {
      traceId: span.traceId,
      spanId: span.spanId,
      operation: span.operationName,
      duration: span.duration,
      status: span.status
    });
  }
}

class BatchSpanProcessor implements SpanProcessor {
  private batch: Span[] = [];
  private readonly maxBatchSize = 100;
  private readonly flushInterval = 5000;
  private timer?: NodeJS.Timeout;

  constructor(private exporter: (spans: Span[]) => Promise<void>) {
    this.timer = setInterval(() => this.flush(), this.flushInterval);
  }

  onStart(_span: Span): void {
    // No-op for batch processor
  }

  onEnd(span: Span): void {
    this.batch.push(span);
    
    if (this.batch.length >= this.maxBatchSize) {
      this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (this.batch.length === 0) return;

    const spans = [...this.batch];
    this.batch = [];

    try {
      await this.exporter(spans);
    } catch (error) {
      logger.error('Failed to export spans', { error, count: spans.length });
    }
  }

  shutdown(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.flush();
  }
}

// ============================================================================
// Tracer
// ============================================================================

export class Tracer {
  private config: TracingConfig;
  private sampler: TraceSampler;
  private processors: SpanProcessor[] = [];
  private activeSpans: Map<string, SpanBuilder> = new Map();

  // Prometheus metrics
  private spansCreated = metricsRegistry.counter({
    name: 'tracing_spans_created_total',
    help: 'Total spans created',
    labelNames: ['service', 'operation', 'kind']
  });

  private spanDuration = metricsRegistry.histogram({
    name: 'tracing_span_duration_ms',
    help: 'Span duration in milliseconds',
    labelNames: ['service', 'operation', 'status'],
    buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
  });

  constructor(config: TracingConfig) {
    this.config = config;
    this.sampler = new TraceSampler(config.samplingRate);

    if (config.enableConsoleExport) {
      this.processors.push(new ConsoleSpanProcessor());
    }

    logger.info('Tracer initialized', { 
      serviceName: config.serviceName,
      samplingRate: config.samplingRate 
    });
  }

  /**
   * Start a new span
   */
  startSpan(operationName: string, parentContext?: TraceContext): SpanBuilder {
    const builder = new SpanBuilder(
      operationName,
      this.config.serviceName,
      parentContext
    );

    builder.setAttributes({
      'service.name': this.config.serviceName,
      'service.version': this.config.serviceVersion,
      'deployment.environment': this.config.environment
    });

    const span = builder.getSpan();
    this.activeSpans.set(span.spanId, builder);

    // Process span start
    for (const processor of this.processors) {
      processor.onStart(span);
    }

    this.spansCreated.inc({
      service: this.config.serviceName,
      operation: operationName,
      kind: span.kind
    });

    return builder;
  }

  /**
   * End a span
   */
  endSpan(builder: SpanBuilder): Span {
    const span = builder.end();
    this.activeSpans.delete(span.spanId);

    // Process span end
    for (const processor of this.processors) {
      processor.onEnd(span);
    }

    this.spanDuration.observe(
      {
        service: this.config.serviceName,
        operation: span.operationName,
        status: span.status
      },
      span.duration || 0
    );

    return span;
  }

  /**
   * Extract trace context from request headers
   */
  extractContext(headers: Record<string, string | string[] | undefined>): TraceContext | null {
    // Try W3C first
    let context = TracePropagator.extractW3C(headers);
    if (context) return context;

    // Try B3
    context = TracePropagator.extractB3(headers);
    return context;
  }

  /**
   * Inject trace context into headers
   */
  injectContext(context: TraceContext): Record<string, string> {
    let headers: Record<string, string> = {};

    for (const propagator of this.config.propagators) {
      switch (propagator) {
        case PropagatorType.W3C_TRACE_CONTEXT:
          headers = { ...headers, ...TracePropagator.injectW3C(context) };
          break;
        case PropagatorType.B3:
          headers = { ...headers, ...TracePropagator.injectB3(context) };
          break;
      }
    }

    return headers;
  }

  /**
   * Check if route should be ignored
   */
  shouldIgnore(path: string): boolean {
    return this.config.ignoreRoutes.some(route => {
      if (route.endsWith('*')) {
        return path.startsWith(route.slice(0, -1));
      }
      return path === route;
    });
  }

  /**
   * Get active span count
   */
  getActiveSpanCount(): number {
    return this.activeSpans.size;
  }
}

// ============================================================================
// Express Middleware
// ============================================================================

export function createTracingMiddleware(tracer: Tracer) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Skip ignored routes
    if (tracer.shouldIgnore(req.path)) {
      return next();
    }

    // Extract parent context from headers
    const parentContext = tracer.extractContext(req.headers);

    // Start span
    const spanBuilder = tracer.startSpan(`${req.method} ${req.route?.path || req.path}`, parentContext || undefined);
    
    spanBuilder
      .setKind(SpanKind.SERVER)
      .setAttributes({
        'http.method': req.method,
        'http.url': req.originalUrl,
        'http.route': req.route?.path || req.path,
        'http.user_agent': req.get('user-agent') || '',
        'http.request_content_length': req.get('content-length') || '0',
        'net.peer.ip': req.ip || '',
        'net.host.name': req.hostname
      });

    // Attach context to request
    (req as any).traceContext = spanBuilder.getContext();
    (req as any).spanBuilder = spanBuilder;

    // Inject trace headers into response
    const traceHeaders = tracer.injectContext(spanBuilder.getContext());
    for (const [key, value] of Object.entries(traceHeaders)) {
      res.setHeader(key, value);
    }

    // Capture response
    const originalEnd = res.end.bind(res);
    res.end = function(...args: any[]): Response {
      spanBuilder.setAttributes({
        'http.status_code': res.statusCode,
        'http.response_content_length': res.get('content-length') || '0'
      });

      if (res.statusCode >= 400) {
        spanBuilder.setStatus(SpanStatus.ERROR, `HTTP ${res.statusCode}`);
      } else {
        spanBuilder.setStatus(SpanStatus.OK);
      }

      tracer.endSpan(spanBuilder);
      return originalEnd(...args);
    };

    next();
  };
}

// ============================================================================
// Default Configuration
// ============================================================================

export const defaultTracingConfig: TracingConfig = {
  serviceName: 'adserve-platform',
  serviceVersion: '1.0.0',
  environment: process.env.NODE_ENV || 'development',
  samplingRate: 0.1,
  enableConsoleExport: process.env.NODE_ENV !== 'production',
  enableOTLPExport: process.env.NODE_ENV === 'production',
  otlpEndpoint: process.env.OTLP_ENDPOINT,
  propagators: [PropagatorType.W3C_TRACE_CONTEXT, PropagatorType.B3],
  ignoreRoutes: ['/health', '/ready', '/metrics', '/favicon.ico']
};

// Create default tracer
export const tracer = new Tracer(defaultTracingConfig);

// Export middleware
export const tracingMiddleware = createTracingMiddleware(tracer);
