/**
 * Google-Level Feature Flags Service
 * 
 * Features:
 * - Progressive rollouts with percentage targeting
 * - User/segment targeting
 * - Kill switches and circuit breakers
 * - Scheduled activations
 * - Flag dependencies
 * - Real-time updates
 * - Audit logging
 * - A/B test integration
 */

import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface FeatureFlag {
  id: string;
  key: string;
  name: string;
  description: string;
  type: FlagType;
  status: FlagStatus;
  defaultValue: FlagValue;
  rules: FlagRule[];
  prerequisites: FlagPrerequisite[];
  schedules: FlagSchedule[];
  targeting: FlagTargeting;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
  tags: string[];
  metadata: Record<string, unknown>;
  version: number;
  archived: boolean;
  variations: FlagVariation[];
}

export type FlagValue = boolean | string | number | object;

export enum FlagType {
  BOOLEAN = 'BOOLEAN',
  STRING = 'STRING',
  NUMBER = 'NUMBER',
  JSON = 'JSON',
  MULTIVARIATE = 'MULTIVARIATE'
}

export enum FlagStatus {
  OFF = 'OFF',
  ON = 'ON',
  CONDITIONAL = 'CONDITIONAL',
  SCHEDULED = 'SCHEDULED',
  KILLED = 'KILLED'
}

export interface FlagVariation {
  id: string;
  name: string;
  value: FlagValue;
  description?: string;
}

export interface FlagRule {
  id: string;
  priority: number;
  name: string;
  conditions: FlagCondition[];
  variationId: string;
  percentageRollout?: number;
  enabled: boolean;
}

export interface FlagCondition {
  attribute: string;
  operator: ConditionOperator;
  values: string[];
  negate: boolean;
}

export enum ConditionOperator {
  EQUALS = 'EQUALS',
  NOT_EQUALS = 'NOT_EQUALS',
  CONTAINS = 'CONTAINS',
  STARTS_WITH = 'STARTS_WITH',
  ENDS_WITH = 'ENDS_WITH',
  IN = 'IN',
  NOT_IN = 'NOT_IN',
  GREATER_THAN = 'GREATER_THAN',
  LESS_THAN = 'LESS_THAN',
  GREATER_THAN_OR_EQUAL = 'GREATER_THAN_OR_EQUAL',
  LESS_THAN_OR_EQUAL = 'LESS_THAN_OR_EQUAL',
  REGEX = 'REGEX',
  SEMVER_GREATER_THAN = 'SEMVER_GREATER_THAN',
  SEMVER_LESS_THAN = 'SEMVER_LESS_THAN'
}

export interface FlagPrerequisite {
  flagKey: string;
  variationId: string;
}

export interface FlagSchedule {
  id: string;
  type: ScheduleType;
  startTime?: Date;
  endTime?: Date;
  variationId: string;
  timezone: string;
}

export enum ScheduleType {
  ENABLE_AT = 'ENABLE_AT',
  DISABLE_AT = 'DISABLE_AT',
  TIME_WINDOW = 'TIME_WINDOW',
  RECURRING = 'RECURRING'
}

export interface FlagTargeting {
  userIds: string[];
  segmentIds: string[];
  percentageRollout: number;
  enabled: boolean;
}

export interface EvaluationContext {
  userId: string;
  sessionId?: string;
  email?: string;
  country?: string;
  platform?: string;
  appVersion?: string;
  deviceType?: string;
  userAgent?: string;
  ip?: string;
  customAttributes?: Record<string, string | number | boolean>;
  segments?: string[];
}

export interface EvaluationResult {
  flagKey: string;
  value: FlagValue;
  variationId?: string;
  reason: EvaluationReason;
  ruleId?: string;
  timestamp: Date;
}

export enum EvaluationReason {
  DEFAULT = 'DEFAULT',
  TARGET_MATCH = 'TARGET_MATCH',
  RULE_MATCH = 'RULE_MATCH',
  PERCENTAGE_ROLLOUT = 'PERCENTAGE_ROLLOUT',
  PREREQUISITE_FAILED = 'PREREQUISITE_FAILED',
  KILLED = 'KILLED',
  SCHEDULED = 'SCHEDULED',
  OFF = 'OFF',
  ERROR = 'ERROR'
}

export interface FlagAuditLog {
  id: string;
  flagKey: string;
  action: AuditAction;
  previousValue: unknown;
  newValue: unknown;
  userId: string;
  timestamp: Date;
  metadata: Record<string, unknown>;
}

export enum AuditAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  ENABLE = 'ENABLE',
  DISABLE = 'DISABLE',
  KILL = 'KILL',
  ARCHIVE = 'ARCHIVE',
  RESTORE = 'RESTORE',
  RULE_ADD = 'RULE_ADD',
  RULE_UPDATE = 'RULE_UPDATE',
  RULE_DELETE = 'RULE_DELETE'
}

// ============================================================================
// Feature Flag Service
// ============================================================================

export class FeatureFlagService {
  private flags: Map<string, FeatureFlag> = new Map();
  private auditLogs: FlagAuditLog[] = [];
  private evaluationCache: Map<string, { result: EvaluationResult; expires: number }> = new Map();
  private readonly cacheTTL = 60000; // 1 minute

  // Prometheus metrics
  private flagEvaluations = metricsRegistry.counter({
    name: 'feature_flag_evaluations_total',
    help: 'Total feature flag evaluations',
    labelNames: ['flag_key', 'variation', 'reason']
  });

  private flagEvaluationDuration = metricsRegistry.histogram({
    name: 'feature_flag_evaluation_duration_ms',
    help: 'Feature flag evaluation duration in milliseconds',
    labelNames: ['flag_key'],
    buckets: [0.1, 0.5, 1, 2, 5, 10, 25, 50]
  });

  private flagToggleEvents = metricsRegistry.counter({
    name: 'feature_flag_toggle_events_total',
    help: 'Feature flag toggle events',
    labelNames: ['flag_key', 'action', 'user']
  });

  constructor() {
    this.initializeDefaultFlags();
    this.startScheduleChecker();
  }

  /**
   * Create a new feature flag
   */
  async createFlag(params: {
    key: string;
    name: string;
    description: string;
    type: FlagType;
    defaultValue: FlagValue;
    variations?: Omit<FlagVariation, 'id'>[];
    tags?: string[];
    createdBy: string;
    targeting?: Partial<FlagTargeting>;
    metadata?: Record<string, unknown>;
  }): Promise<FeatureFlag> {
    if (this.flags.has(params.key)) {
      throw new Error(`Flag with key "${params.key}" already exists`);
    }

    const variations: FlagVariation[] = params.variations?.map(v => ({
      ...v,
      id: uuidv4()
    })) || [
      { id: uuidv4(), name: 'off', value: false },
      { id: uuidv4(), name: 'on', value: true }
    ];

    const flag: FeatureFlag = {
      id: uuidv4(),
      key: params.key,
      name: params.name,
      description: params.description,
      type: params.type,
      status: FlagStatus.OFF,
      defaultValue: params.defaultValue,
      rules: [],
      prerequisites: [],
      schedules: [],
      targeting: {
        userIds: [],
        segmentIds: [],
        percentageRollout: 0,
        enabled: false,
        ...params.targeting
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: params.createdBy,
      tags: params.tags || [],
      metadata: params.metadata || {},
      version: 1,
      archived: false,
      variations
    };

    this.flags.set(params.key, flag);
    this.logAudit(params.key, AuditAction.CREATE, null, flag, params.createdBy);

    logger.info('Feature flag created', { flagKey: params.key, type: params.type });
    return flag;
  }

  /**
   * Evaluate a feature flag for a given context
   */
  async evaluate(
    flagKey: string,
    context: EvaluationContext,
    defaultValue?: FlagValue
  ): Promise<EvaluationResult> {
    const startTime = Date.now();
    
    try {
      // Check cache
      const cacheKey = this.getCacheKey(flagKey, context);
      const cached = this.evaluationCache.get(cacheKey);
      if (cached && cached.expires > Date.now()) {
        return cached.result;
      }

      const flag = this.flags.get(flagKey);
      if (!flag || flag.archived) {
        return this.createResult(flagKey, defaultValue ?? false, undefined, EvaluationReason.ERROR);
      }

      let result: EvaluationResult;

      // Check kill switch
      if (flag.status === FlagStatus.KILLED) {
        result = this.createResult(flagKey, flag.defaultValue, undefined, EvaluationReason.KILLED);
      }
      // Check if flag is off
      else if (flag.status === FlagStatus.OFF) {
        result = this.createResult(flagKey, flag.defaultValue, undefined, EvaluationReason.OFF);
      }
      // Check prerequisites
      else if (!await this.checkPrerequisites(flag, context)) {
        result = this.createResult(flagKey, flag.defaultValue, undefined, EvaluationReason.PREREQUISITE_FAILED);
      }
      // Check scheduled status
      else if (flag.status === FlagStatus.SCHEDULED) {
        const scheduledVariation = this.getScheduledVariation(flag);
        if (scheduledVariation) {
          result = this.createResult(flagKey, scheduledVariation.value, scheduledVariation.id, EvaluationReason.SCHEDULED);
        } else {
          result = this.createResult(flagKey, flag.defaultValue, undefined, EvaluationReason.DEFAULT);
        }
      }
      // Check targeting (specific users)
      else if (flag.targeting.enabled && flag.targeting.userIds.includes(context.userId)) {
        const onVariation = flag.variations.find(v => v.value === true) || flag.variations[1];
        result = this.createResult(flagKey, onVariation?.value ?? true, onVariation?.id, EvaluationReason.TARGET_MATCH);
      }
      // Check segment targeting
      else if (flag.targeting.enabled && this.matchesSegments(context, flag.targeting.segmentIds)) {
        const onVariation = flag.variations.find(v => v.value === true) || flag.variations[1];
        result = this.createResult(flagKey, onVariation?.value ?? true, onVariation?.id, EvaluationReason.TARGET_MATCH);
      }
      // Evaluate rules
      else {
        result = await this.evaluateRules(flag, context);
      }

      // Cache result
      this.evaluationCache.set(cacheKey, { result, expires: Date.now() + this.cacheTTL });

      // Record metrics
      this.flagEvaluations.inc({
        flag_key: flagKey,
        variation: result.variationId || 'default',
        reason: result.reason
      });

      return result;
    } finally {
      this.flagEvaluationDuration.observe(
        { flag_key: flagKey },
        Date.now() - startTime
      );
    }
  }

  /**
   * Batch evaluate multiple flags
   */
  async evaluateAll(
    context: EvaluationContext,
    flagKeys?: string[]
  ): Promise<Map<string, EvaluationResult>> {
    const results = new Map<string, EvaluationResult>();
    const keys = flagKeys || Array.from(this.flags.keys());

    await Promise.all(keys.map(async key => {
      const result = await this.evaluate(key, context);
      results.set(key, result);
    }));

    return results;
  }

  /**
   * Toggle flag status
   */
  async toggleFlag(flagKey: string, userId: string): Promise<FeatureFlag> {
    const flag = this.flags.get(flagKey);
    if (!flag) {
      throw new Error(`Flag "${flagKey}" not found`);
    }

    const previousStatus = flag.status;
    flag.status = flag.status === FlagStatus.ON ? FlagStatus.OFF : FlagStatus.ON;
    flag.updatedAt = new Date();
    flag.version++;

    this.invalidateCache(flagKey);
    this.logAudit(flagKey, flag.status === FlagStatus.ON ? AuditAction.ENABLE : AuditAction.DISABLE, previousStatus, flag.status, userId);
    this.flagToggleEvents.inc({ flag_key: flagKey, action: flag.status, user: userId });

    logger.info('Feature flag toggled', { flagKey, newStatus: flag.status });
    return flag;
  }

  /**
   * Update flag rules
   */
  async updateRules(
    flagKey: string,
    rules: Omit<FlagRule, 'id'>[],
    userId: string
  ): Promise<FeatureFlag> {
    const flag = this.flags.get(flagKey);
    if (!flag) {
      throw new Error(`Flag "${flagKey}" not found`);
    }

    const previousRules = flag.rules;
    flag.rules = rules.map(r => ({ ...r, id: uuidv4() }));
    flag.updatedAt = new Date();
    flag.version++;

    this.invalidateCache(flagKey);
    this.logAudit(flagKey, AuditAction.RULE_UPDATE, previousRules, flag.rules, userId);

    logger.info('Feature flag rules updated', { flagKey, ruleCount: rules.length });
    return flag;
  }

  /**
   * Update percentage rollout
   */
  async updateRollout(
    flagKey: string,
    percentage: number,
    userId: string
  ): Promise<FeatureFlag> {
    const flag = this.flags.get(flagKey);
    if (!flag) {
      throw new Error(`Flag "${flagKey}" not found`);
    }

    if (percentage < 0 || percentage > 100) {
      throw new Error('Percentage must be between 0 and 100');
    }

    const previousPercentage = flag.targeting.percentageRollout;
    flag.targeting.percentageRollout = percentage;
    flag.targeting.enabled = true;
    flag.status = FlagStatus.CONDITIONAL;
    flag.updatedAt = new Date();
    flag.version++;

    this.invalidateCache(flagKey);
    this.logAudit(flagKey, AuditAction.UPDATE, { percentage: previousPercentage }, { percentage }, userId);

    logger.info('Feature flag rollout updated', { flagKey, percentage });
    return flag;
  }

  /**
   * Kill switch - immediately disable a flag
   */
  async killFlag(flagKey: string, userId: string, reason: string): Promise<FeatureFlag> {
    const flag = this.flags.get(flagKey);
    if (!flag) {
      throw new Error(`Flag "${flagKey}" not found`);
    }

    const previousStatus = flag.status;
    flag.status = FlagStatus.KILLED;
    flag.metadata.killReason = reason;
    flag.metadata.killedAt = new Date();
    flag.metadata.killedBy = userId;
    flag.updatedAt = new Date();
    flag.version++;

    this.invalidateCache(flagKey);
    this.logAudit(flagKey, AuditAction.KILL, previousStatus, flag.status, userId);
    this.flagToggleEvents.inc({ flag_key: flagKey, action: 'kill', user: userId });

    logger.warn('Feature flag killed', { flagKey, reason, userId });
    return flag;
  }

  /**
   * Add targeting users
   */
  async addTargetUsers(
    flagKey: string,
    userIds: string[],
    userId: string
  ): Promise<FeatureFlag> {
    const flag = this.flags.get(flagKey);
    if (!flag) {
      throw new Error(`Flag "${flagKey}" not found`);
    }

    const newUsers = userIds.filter(id => !flag.targeting.userIds.includes(id));
    flag.targeting.userIds.push(...newUsers);
    flag.targeting.enabled = true;
    flag.updatedAt = new Date();
    flag.version++;

    this.invalidateCache(flagKey);
    this.logAudit(flagKey, AuditAction.UPDATE, null, { addedUsers: newUsers }, userId);

    return flag;
  }

  /**
   * Schedule flag activation
   */
  async scheduleFlag(
    flagKey: string,
    schedule: Omit<FlagSchedule, 'id'>,
    userId: string
  ): Promise<FeatureFlag> {
    const flag = this.flags.get(flagKey);
    if (!flag) {
      throw new Error(`Flag "${flagKey}" not found`);
    }

    flag.schedules.push({ ...schedule, id: uuidv4() });
    flag.status = FlagStatus.SCHEDULED;
    flag.updatedAt = new Date();
    flag.version++;

    this.invalidateCache(flagKey);
    this.logAudit(flagKey, AuditAction.UPDATE, null, { schedule }, userId);

    logger.info('Feature flag scheduled', { flagKey, schedule });
    return flag;
  }

  /**
   * Get flag by key
   */
  getFlag(flagKey: string): FeatureFlag | undefined {
    return this.flags.get(flagKey);
  }

  /**
   * List all flags
   */
  listFlags(filters?: {
    status?: FlagStatus;
    tags?: string[];
    archived?: boolean;
  }): FeatureFlag[] {
    let flags = Array.from(this.flags.values());

    if (filters?.status) {
      flags = flags.filter(f => f.status === filters.status);
    }
    if (filters?.tags && filters.tags.length > 0) {
      flags = flags.filter(f => filters.tags!.some(t => f.tags.includes(t)));
    }
    if (filters?.archived !== undefined) {
      flags = flags.filter(f => f.archived === filters.archived);
    }

    return flags.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  /**
   * Get audit logs for a flag
   */
  getAuditLogs(flagKey: string, limit = 100): FlagAuditLog[] {
    return this.auditLogs
      .filter(log => log.flagKey === flagKey)
      .slice(-limit)
      .reverse();
  }

  /**
   * Get feature flags summary
   */
  getSummary(): {
    total: number;
    byStatus: Record<FlagStatus, number>;
    byType: Record<FlagType, number>;
    activeRollouts: number;
    recentChanges: number;
  } {
    const byStatus = {} as Record<FlagStatus, number>;
    const byType = {} as Record<FlagType, number>;
    let activeRollouts = 0;
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    let recentChanges = 0;

    for (const flag of this.flags.values()) {
      if (flag.archived) continue;
      byStatus[flag.status] = (byStatus[flag.status] || 0) + 1;
      byType[flag.type] = (byType[flag.type] || 0) + 1;
      if (flag.targeting.percentageRollout > 0 && flag.targeting.percentageRollout < 100) {
        activeRollouts++;
      }
      if (flag.updatedAt.getTime() > dayAgo) {
        recentChanges++;
      }
    }

    return {
      total: this.flags.size,
      byStatus,
      byType,
      activeRollouts,
      recentChanges
    };
  }

  // ============================================================================
  // Private Methods
  // ============================================================================

  private async evaluateRules(
    flag: FeatureFlag,
    context: EvaluationContext
  ): Promise<EvaluationResult> {
    // Sort rules by priority
    const sortedRules = [...flag.rules].sort((a, b) => a.priority - b.priority);

    for (const rule of sortedRules) {
      if (!rule.enabled) continue;

      // Check all conditions
      const allConditionsMatch = rule.conditions.every(condition =>
        this.evaluateCondition(condition, context)
      );

      if (allConditionsMatch) {
        // Check percentage rollout within rule
        if (rule.percentageRollout !== undefined) {
          if (!this.isInPercentage(context.userId, flag.key + rule.id, rule.percentageRollout)) {
            continue;
          }
        }

        const variation = flag.variations.find(v => v.id === rule.variationId);
        return this.createResult(
          flag.key,
          variation?.value ?? flag.defaultValue,
          rule.variationId,
          EvaluationReason.RULE_MATCH,
          rule.id
        );
      }
    }

    // Check global percentage rollout
    if (flag.targeting.enabled && flag.targeting.percentageRollout > 0) {
      if (this.isInPercentage(context.userId, flag.key, flag.targeting.percentageRollout)) {
        const onVariation = flag.variations.find(v => v.value === true) || flag.variations[1];
        return this.createResult(
          flag.key,
          onVariation?.value ?? true,
          onVariation?.id,
          EvaluationReason.PERCENTAGE_ROLLOUT
        );
      }
    }

    // Return default
    const defaultVariation = flag.variations.find(v => v.value === flag.defaultValue);
    return this.createResult(flag.key, flag.defaultValue, defaultVariation?.id, EvaluationReason.DEFAULT);
  }

  private evaluateCondition(condition: FlagCondition, context: EvaluationContext): boolean {
    let value: string | number | boolean | undefined;

    // Get attribute value from context
    switch (condition.attribute) {
      case 'userId':
        value = context.userId;
        break;
      case 'email':
        value = context.email;
        break;
      case 'country':
        value = context.country;
        break;
      case 'platform':
        value = context.platform;
        break;
      case 'appVersion':
        value = context.appVersion;
        break;
      case 'deviceType':
        value = context.deviceType;
        break;
      default:
        value = context.customAttributes?.[condition.attribute];
    }

    let result = false;
    const stringValue = String(value ?? '');

    switch (condition.operator) {
      case ConditionOperator.EQUALS:
        result = stringValue === condition.values[0];
        break;
      case ConditionOperator.NOT_EQUALS:
        result = stringValue !== condition.values[0];
        break;
      case ConditionOperator.CONTAINS:
        result = stringValue.includes(condition.values[0]);
        break;
      case ConditionOperator.STARTS_WITH:
        result = stringValue.startsWith(condition.values[0]);
        break;
      case ConditionOperator.ENDS_WITH:
        result = stringValue.endsWith(condition.values[0]);
        break;
      case ConditionOperator.IN:
        result = condition.values.includes(stringValue);
        break;
      case ConditionOperator.NOT_IN:
        result = !condition.values.includes(stringValue);
        break;
      case ConditionOperator.GREATER_THAN:
        result = Number(value) > Number(condition.values[0]);
        break;
      case ConditionOperator.LESS_THAN:
        result = Number(value) < Number(condition.values[0]);
        break;
      case ConditionOperator.GREATER_THAN_OR_EQUAL:
        result = Number(value) >= Number(condition.values[0]);
        break;
      case ConditionOperator.LESS_THAN_OR_EQUAL:
        result = Number(value) <= Number(condition.values[0]);
        break;
      case ConditionOperator.REGEX:
        result = new RegExp(condition.values[0]).test(stringValue);
        break;
      case ConditionOperator.SEMVER_GREATER_THAN:
        result = this.compareSemver(stringValue, condition.values[0]) > 0;
        break;
      case ConditionOperator.SEMVER_LESS_THAN:
        result = this.compareSemver(stringValue, condition.values[0]) < 0;
        break;
    }

    return condition.negate ? !result : result;
  }

  private async checkPrerequisites(flag: FeatureFlag, context: EvaluationContext): Promise<boolean> {
    for (const prereq of flag.prerequisites) {
      const result = await this.evaluate(prereq.flagKey, context);
      if (result.variationId !== prereq.variationId) {
        return false;
      }
    }
    return true;
  }

  private matchesSegments(context: EvaluationContext, segmentIds: string[]): boolean {
    if (!context.segments) return false;
    return segmentIds.some(id => context.segments!.includes(id));
  }

  private getScheduledVariation(flag: FeatureFlag): FlagVariation | undefined {
    const now = new Date();

    for (const schedule of flag.schedules) {
      if (schedule.type === ScheduleType.ENABLE_AT && schedule.startTime && schedule.startTime <= now) {
        return flag.variations.find(v => v.id === schedule.variationId);
      }
      if (schedule.type === ScheduleType.TIME_WINDOW) {
        if (schedule.startTime && schedule.endTime && schedule.startTime <= now && now <= schedule.endTime) {
          return flag.variations.find(v => v.id === schedule.variationId);
        }
      }
    }

    return undefined;
  }

  private isInPercentage(userId: string, salt: string, percentage: number): boolean {
    const hash = this.hashString(userId + salt);
    return (hash % 100) < percentage;
  }

  private hashString(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash);
  }

  private compareSemver(v1: string, v2: string): number {
    const parts1 = v1.split('.').map(Number);
    const parts2 = v2.split('.').map(Number);

    for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
      const p1 = parts1[i] || 0;
      const p2 = parts2[i] || 0;
      if (p1 > p2) return 1;
      if (p1 < p2) return -1;
    }
    return 0;
  }

  private createResult(
    flagKey: string,
    value: FlagValue,
    variationId: string | undefined,
    reason: EvaluationReason,
    ruleId?: string
  ): EvaluationResult {
    return {
      flagKey,
      value,
      variationId,
      reason,
      ruleId,
      timestamp: new Date()
    };
  }

  private getCacheKey(flagKey: string, context: EvaluationContext): string {
    return `${flagKey}:${context.userId}`;
  }

  private invalidateCache(flagKey: string): void {
    for (const key of this.evaluationCache.keys()) {
      if (key.startsWith(flagKey + ':')) {
        this.evaluationCache.delete(key);
      }
    }
  }

  private logAudit(
    flagKey: string,
    action: AuditAction,
    previousValue: unknown,
    newValue: unknown,
    userId: string
  ): void {
    this.auditLogs.push({
      id: uuidv4(),
      flagKey,
      action,
      previousValue,
      newValue,
      userId,
      timestamp: new Date(),
      metadata: {}
    });

    // Keep only last 10000 logs
    if (this.auditLogs.length > 10000) {
      this.auditLogs = this.auditLogs.slice(-10000);
    }
  }

  private startScheduleChecker(): void {
    // Check schedules every minute
    setInterval(() => {
      this.checkSchedules();
    }, 60000);
  }

  private checkSchedules(): void {
    const now = new Date();

    for (const flag of this.flags.values()) {
      if (flag.status !== FlagStatus.SCHEDULED) continue;

      for (const schedule of flag.schedules) {
        if (schedule.type === ScheduleType.ENABLE_AT && schedule.startTime && schedule.startTime <= now) {
          flag.status = FlagStatus.ON;
          flag.updatedAt = now;
          this.invalidateCache(flag.key);
          logger.info('Scheduled flag enabled', { flagKey: flag.key });
        }

        if (schedule.type === ScheduleType.DISABLE_AT && schedule.endTime && schedule.endTime <= now) {
          flag.status = FlagStatus.OFF;
          flag.updatedAt = now;
          this.invalidateCache(flag.key);
          logger.info('Scheduled flag disabled', { flagKey: flag.key });
        }
      }
    }
  }

  private initializeDefaultFlags(): void {
    // Real-time Bidding Flag
    this.createFlag({
      key: 'enable_rtb',
      name: 'Enable Real-Time Bidding',
      description: 'Enable real-time bidding auction system',
      type: FlagType.BOOLEAN,
      defaultValue: false,
      createdBy: 'system',
      tags: ['core', 'auction'],
      targeting: { userIds: [], segmentIds: [], percentageRollout: 100, enabled: true }
    }).then(flag => {
      flag.status = FlagStatus.ON;
    });

    // ML CTR Prediction Flag
    this.createFlag({
      key: 'enable_ml_ctr',
      name: 'Enable ML CTR Prediction',
      description: 'Use machine learning for CTR prediction',
      type: FlagType.BOOLEAN,
      defaultValue: false,
      createdBy: 'system',
      tags: ['ml', 'core']
    }).then(flag => {
      flag.status = FlagStatus.ON;
    });

    // Advanced Analytics Flag
    this.createFlag({
      key: 'enable_advanced_analytics',
      name: 'Enable Advanced Analytics',
      description: 'Enable advanced analytics features including attribution modeling',
      type: FlagType.BOOLEAN,
      defaultValue: false,
      createdBy: 'system',
      tags: ['analytics', 'premium']
    });

    // New Dashboard UI Flag
    this.createFlag({
      key: 'new_dashboard_ui',
      name: 'New Dashboard UI',
      description: 'Progressive rollout of new dashboard UI',
      type: FlagType.BOOLEAN,
      defaultValue: false,
      createdBy: 'system',
      tags: ['ui', 'rollout'],
      targeting: { userIds: [], segmentIds: [], percentageRollout: 25, enabled: true }
    }).then(flag => {
      flag.status = FlagStatus.CONDITIONAL;
    });

    // Fraud Detection Level
    this.createFlag({
      key: 'fraud_detection_level',
      name: 'Fraud Detection Level',
      description: 'Configure fraud detection sensitivity',
      type: FlagType.STRING,
      defaultValue: 'medium',
      variations: [
        { name: 'Low', value: 'low', description: 'Basic fraud detection' },
        { name: 'Medium', value: 'medium', description: 'Standard fraud detection' },
        { name: 'High', value: 'high', description: 'Aggressive fraud detection' }
      ],
      createdBy: 'system',
      tags: ['fraud', 'security']
    }).then(flag => {
      flag.status = FlagStatus.ON;
    });

    logger.info('Default feature flags initialized');
  }
}

// Singleton instance
export const featureFlagService = new FeatureFlagService();
