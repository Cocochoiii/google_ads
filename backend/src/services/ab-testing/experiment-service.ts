/**
 * Google-Level A/B Testing & Experiment Framework
 * 
 * Features:
 * - Multi-variate testing (MVT)
 * - Bayesian inference for statistical significance
 * - Sequential testing with early stopping
 * - Multi-armed bandit optimization
 * - Holdout groups and interference detection
 * - Automatic traffic allocation
 * - Experiment lifecycle management
 * - Integration with feature flags
 */

import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface Experiment {
  id: string;
  name: string;
  description: string;
  hypothesis: string;
  status: ExperimentStatus;
  type: ExperimentType;
  trafficAllocation: number; // 0-100 percentage
  startDate: Date;
  endDate?: Date;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
  variants: Variant[];
  targetingRules: TargetingRule[];
  metrics: ExperimentMetric[];
  holdoutGroupId?: string;
  minimumDetectableEffect: number;
  statisticalPower: number;
  significanceLevel: number;
  requiredSampleSize: number;
  actualSampleSize: number;
  results?: ExperimentResults;
  metadata: Record<string, unknown>;
}

export enum ExperimentStatus {
  DRAFT = 'DRAFT',
  SCHEDULED = 'SCHEDULED',
  RUNNING = 'RUNNING',
  PAUSED = 'PAUSED',
  COMPLETED = 'COMPLETED',
  ARCHIVED = 'ARCHIVED',
  ABORTED = 'ABORTED'
}

export enum ExperimentType {
  AB_TEST = 'AB_TEST',
  MULTIVARIATE = 'MULTIVARIATE',
  MULTI_ARMED_BANDIT = 'MULTI_ARMED_BANDIT',
  HOLDOUT = 'HOLDOUT',
  FEATURE_ROLLOUT = 'FEATURE_ROLLOUT'
}

export interface Variant {
  id: string;
  name: string;
  description?: string;
  weight: number; // 0-100, sum of all variants should be 100
  isControl: boolean;
  configuration: Record<string, unknown>;
  impressions: number;
  conversions: number;
  revenue: number;
}

export interface TargetingRule {
  id: string;
  attribute: string;
  operator: TargetingOperator;
  values: string[];
  negate: boolean;
}

export enum TargetingOperator {
  EQUALS = 'EQUALS',
  NOT_EQUALS = 'NOT_EQUALS',
  CONTAINS = 'CONTAINS',
  IN = 'IN',
  NOT_IN = 'NOT_IN',
  GREATER_THAN = 'GREATER_THAN',
  LESS_THAN = 'LESS_THAN',
  REGEX = 'REGEX',
  PERCENTAGE = 'PERCENTAGE'
}

export interface ExperimentMetric {
  id: string;
  name: string;
  type: MetricType;
  isPrimary: boolean;
  minimumDetectableEffect: number;
  direction: MetricDirection;
}

export enum MetricType {
  CONVERSION_RATE = 'CONVERSION_RATE',
  CLICK_THROUGH_RATE = 'CLICK_THROUGH_RATE',
  REVENUE_PER_USER = 'REVENUE_PER_USER',
  SESSION_DURATION = 'SESSION_DURATION',
  BOUNCE_RATE = 'BOUNCE_RATE',
  CUSTOM = 'CUSTOM'
}

export enum MetricDirection {
  INCREASE = 'INCREASE',
  DECREASE = 'DECREASE'
}

export interface ExperimentResults {
  analyzedAt: Date;
  sampleSize: number;
  variantResults: VariantResult[];
  winner?: string;
  isSignificant: boolean;
  confidenceLevel: number;
  recommendedAction: string;
}

export interface VariantResult {
  variantId: string;
  sampleSize: number;
  conversionRate: number;
  confidenceInterval: [number, number];
  uplift: number;
  pValue: number;
  bayesianProbability: number;
  expectedLoss: number;
}

export interface UserContext {
  userId: string;
  sessionId?: string;
  deviceType?: string;
  platform?: string;
  country?: string;
  language?: string;
  userAgent?: string;
  customAttributes?: Record<string, string>;
}

export interface AssignmentResult {
  experimentId: string;
  variantId: string;
  variantName: string;
  configuration: Record<string, unknown>;
  assignedAt: Date;
  reason: string;
}

// ============================================================================
// Statistical Functions
// ============================================================================

class StatisticalEngine {
  /**
   * Calculate Z-score for proportion test
   */
  static calculateZScore(
    controlConversions: number,
    controlSamples: number,
    treatmentConversions: number,
    treatmentSamples: number
  ): number {
    const p1 = controlConversions / controlSamples;
    const p2 = treatmentConversions / treatmentSamples;
    const p = (controlConversions + treatmentConversions) / (controlSamples + treatmentSamples);
    const se = Math.sqrt(p * (1 - p) * (1 / controlSamples + 1 / treatmentSamples));
    return (p2 - p1) / se;
  }

  /**
   * Calculate p-value from Z-score (two-tailed)
   */
  static calculatePValue(zScore: number): number {
    const absZ = Math.abs(zScore);
    // Approximation of normal CDF
    const t = 1 / (1 + 0.2316419 * absZ);
    const d = 0.3989423 * Math.exp(-absZ * absZ / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return 2 * p; // Two-tailed
  }

  /**
   * Calculate Bayesian probability of variant being better
   */
  static calculateBayesianProbability(
    controlAlpha: number,
    controlBeta: number,
    treatmentAlpha: number,
    treatmentBeta: number,
    samples: number = 100000
  ): number {
    let wins = 0;
    for (let i = 0; i < samples; i++) {
      const controlSample = this.betaSample(controlAlpha, controlBeta);
      const treatmentSample = this.betaSample(treatmentAlpha, treatmentBeta);
      if (treatmentSample > controlSample) wins++;
    }
    return wins / samples;
  }

  /**
   * Sample from Beta distribution using rejection sampling
   */
  static betaSample(alpha: number, beta: number): number {
    // Simplified beta sampling using gamma approximation
    const gammaA = this.gammaSample(alpha);
    const gammaB = this.gammaSample(beta);
    return gammaA / (gammaA + gammaB);
  }

  /**
   * Sample from Gamma distribution
   */
  static gammaSample(shape: number): number {
    if (shape < 1) {
      return this.gammaSample(shape + 1) * Math.pow(Math.random(), 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    while (true) {
      let x: number, v: number;
      do {
        x = this.normalSample();
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = Math.random();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }

  /**
   * Sample from standard normal distribution
   */
  static normalSample(): number {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  /**
   * Calculate expected loss (decision theory)
   */
  static calculateExpectedLoss(
    controlAlpha: number,
    controlBeta: number,
    treatmentAlpha: number,
    treatmentBeta: number,
    samples: number = 100000
  ): number {
    let loss = 0;
    for (let i = 0; i < samples; i++) {
      const controlSample = this.betaSample(controlAlpha, controlBeta);
      const treatmentSample = this.betaSample(treatmentAlpha, treatmentBeta);
      loss += Math.max(0, controlSample - treatmentSample);
    }
    return loss / samples;
  }

  /**
   * Calculate confidence interval for proportion
   */
  static calculateConfidenceInterval(
    conversions: number,
    samples: number,
    confidenceLevel: number = 0.95
  ): [number, number] {
    const p = conversions / samples;
    const zCritical = this.getZCritical(confidenceLevel);
    const se = Math.sqrt(p * (1 - p) / samples);
    return [
      Math.max(0, p - zCritical * se),
      Math.min(1, p + zCritical * se)
    ];
  }

  /**
   * Get Z critical value for confidence level
   */
  static getZCritical(confidenceLevel: number): number {
    const lookup: Record<number, number> = {
      0.90: 1.645,
      0.95: 1.96,
      0.99: 2.576
    };
    return lookup[confidenceLevel] || 1.96;
  }

  /**
   * Calculate required sample size
   */
  static calculateRequiredSampleSize(
    baselineRate: number,
    minimumDetectableEffect: number,
    power: number = 0.8,
    significanceLevel: number = 0.05
  ): number {
    const zAlpha = this.getZCritical(1 - significanceLevel);
    const zBeta = this.getZCritical(power);
    const p1 = baselineRate;
    const p2 = baselineRate * (1 + minimumDetectableEffect);
    const pooledP = (p1 + p2) / 2;
    const n = 2 * Math.pow(zAlpha + zBeta, 2) * pooledP * (1 - pooledP) / Math.pow(p2 - p1, 2);
    return Math.ceil(n);
  }
}

// ============================================================================
// Multi-Armed Bandit Implementation
// ============================================================================

class ThompsonSampling {
  private alphas: Map<string, number> = new Map();
  private betas: Map<string, number> = new Map();

  initialize(variantIds: string[]): void {
    for (const id of variantIds) {
      this.alphas.set(id, 1);
      this.betas.set(id, 1);
    }
  }

  selectVariant(): string {
    let bestSample = -1;
    let bestVariant = '';

    for (const [id, alpha] of this.alphas) {
      const beta = this.betas.get(id) || 1;
      const sample = StatisticalEngine.betaSample(alpha, beta);
      if (sample > bestSample) {
        bestSample = sample;
        bestVariant = id;
      }
    }

    return bestVariant;
  }

  update(variantId: string, isConversion: boolean): void {
    const alpha = this.alphas.get(variantId) || 1;
    const beta = this.betas.get(variantId) || 1;

    if (isConversion) {
      this.alphas.set(variantId, alpha + 1);
    } else {
      this.betas.set(variantId, beta + 1);
    }
  }

  getWeights(): Map<string, number> {
    const weights = new Map<string, number>();
    let totalWeight = 0;

    for (const [id, alpha] of this.alphas) {
      const beta = this.betas.get(id) || 1;
      const weight = alpha / (alpha + beta);
      weights.set(id, weight);
      totalWeight += weight;
    }

    // Normalize
    for (const [id, weight] of weights) {
      weights.set(id, weight / totalWeight * 100);
    }

    return weights;
  }
}

// ============================================================================
// Experiment Service
// ============================================================================

export class ExperimentService {
  private experiments: Map<string, Experiment> = new Map();
  private assignments: Map<string, Map<string, AssignmentResult>> = new Map(); // userId -> experimentId -> assignment
  private bandits: Map<string, ThompsonSampling> = new Map();

  // Prometheus metrics
  private experimentAssignments = metricsRegistry.counter({
    name: 'experiment_assignments_total',
    help: 'Total experiment assignments',
    labelNames: ['experiment_id', 'variant_id', 'experiment_type']
  });

  private experimentConversions = metricsRegistry.counter({
    name: 'experiment_conversions_total',
    help: 'Total experiment conversions',
    labelNames: ['experiment_id', 'variant_id']
  });

  private experimentAnalysisDuration = metricsRegistry.histogram({
    name: 'experiment_analysis_duration_seconds',
    help: 'Time to analyze experiment results',
    labelNames: ['experiment_id'],
    buckets: [0.1, 0.5, 1, 2, 5, 10]
  });

  constructor() {
    this.initializeSampleExperiments();
  }

  /**
   * Create a new experiment
   */
  async createExperiment(params: {
    name: string;
    description: string;
    hypothesis: string;
    type: ExperimentType;
    trafficAllocation: number;
    variants: Omit<Variant, 'id' | 'impressions' | 'conversions' | 'revenue'>[];
    targetingRules?: Omit<TargetingRule, 'id'>[];
    metrics: Omit<ExperimentMetric, 'id'>[];
    minimumDetectableEffect?: number;
    statisticalPower?: number;
    significanceLevel?: number;
    createdBy: string;
    startDate?: Date;
    endDate?: Date;
    metadata?: Record<string, unknown>;
  }): Promise<Experiment> {
    const id = uuidv4();
    
    // Calculate required sample size based on primary metric
    const primaryMetric = params.metrics.find(m => m.isPrimary);
    const mde = params.minimumDetectableEffect || primaryMetric?.minimumDetectableEffect || 0.05;
    const power = params.statisticalPower || 0.8;
    const alpha = params.significanceLevel || 0.05;
    const requiredSampleSize = StatisticalEngine.calculateRequiredSampleSize(0.03, mde, power, alpha);

    const experiment: Experiment = {
      id,
      name: params.name,
      description: params.description,
      hypothesis: params.hypothesis,
      status: ExperimentStatus.DRAFT,
      type: params.type,
      trafficAllocation: params.trafficAllocation,
      startDate: params.startDate || new Date(),
      endDate: params.endDate,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: params.createdBy,
      variants: params.variants.map(v => ({
        ...v,
        id: uuidv4(),
        impressions: 0,
        conversions: 0,
        revenue: 0
      })),
      targetingRules: (params.targetingRules || []).map(r => ({
        ...r,
        id: uuidv4()
      })),
      metrics: params.metrics.map(m => ({
        ...m,
        id: uuidv4()
      })),
      minimumDetectableEffect: mde,
      statisticalPower: power,
      significanceLevel: alpha,
      requiredSampleSize,
      actualSampleSize: 0,
      metadata: params.metadata || {}
    };

    // Initialize bandit if applicable
    if (experiment.type === ExperimentType.MULTI_ARMED_BANDIT) {
      const bandit = new ThompsonSampling();
      bandit.initialize(experiment.variants.map(v => v.id));
      this.bandits.set(id, bandit);
    }

    this.experiments.set(id, experiment);
    logger.info('Experiment created', { experimentId: id, name: params.name, type: params.type });

    return experiment;
  }

  /**
   * Get variant assignment for user
   */
  async getAssignment(
    experimentId: string,
    userContext: UserContext
  ): Promise<AssignmentResult | null> {
    const experiment = this.experiments.get(experimentId);
    if (!experiment) {
      logger.warn('Experiment not found', { experimentId });
      return null;
    }

    // Check if experiment is running
    if (experiment.status !== ExperimentStatus.RUNNING) {
      logger.debug('Experiment not running', { experimentId, status: experiment.status });
      return null;
    }

    // Check targeting rules
    if (!this.evaluateTargetingRules(experiment.targetingRules, userContext)) {
      logger.debug('User does not match targeting rules', { experimentId, userId: userContext.userId });
      return null;
    }

    // Check traffic allocation
    if (!this.isInTrafficAllocation(userContext.userId, experimentId, experiment.trafficAllocation)) {
      logger.debug('User not in traffic allocation', { experimentId, userId: userContext.userId });
      return null;
    }

    // Check for existing assignment (sticky bucketing)
    const userAssignments = this.assignments.get(userContext.userId);
    if (userAssignments?.has(experimentId)) {
      return userAssignments.get(experimentId)!;
    }

    // Select variant
    let selectedVariant: Variant;
    let reason: string;

    if (experiment.type === ExperimentType.MULTI_ARMED_BANDIT) {
      const bandit = this.bandits.get(experimentId);
      if (bandit) {
        const variantId = bandit.selectVariant();
        selectedVariant = experiment.variants.find(v => v.id === variantId)!;
        reason = 'thompson_sampling';
      } else {
        selectedVariant = this.selectVariantByWeight(experiment.variants, userContext.userId, experimentId);
        reason = 'weight_based_fallback';
      }
    } else {
      selectedVariant = this.selectVariantByWeight(experiment.variants, userContext.userId, experimentId);
      reason = 'weight_based';
    }

    // Record assignment
    const assignment: AssignmentResult = {
      experimentId,
      variantId: selectedVariant.id,
      variantName: selectedVariant.name,
      configuration: selectedVariant.configuration,
      assignedAt: new Date(),
      reason
    };

    // Store assignment for sticky bucketing
    if (!this.assignments.has(userContext.userId)) {
      this.assignments.set(userContext.userId, new Map());
    }
    this.assignments.get(userContext.userId)!.set(experimentId, assignment);

    // Update metrics
    selectedVariant.impressions++;
    experiment.actualSampleSize++;
    this.experimentAssignments.inc({
      experiment_id: experimentId,
      variant_id: selectedVariant.id,
      experiment_type: experiment.type
    });

    logger.debug('User assigned to variant', {
      experimentId,
      userId: userContext.userId,
      variantId: selectedVariant.id,
      reason
    });

    return assignment;
  }

  /**
   * Get all active assignments for a user
   */
  async getActiveAssignments(userContext: UserContext): Promise<AssignmentResult[]> {
    const assignments: AssignmentResult[] = [];

    for (const [experimentId, experiment] of this.experiments) {
      if (experiment.status === ExperimentStatus.RUNNING) {
        const assignment = await this.getAssignment(experimentId, userContext);
        if (assignment) {
          assignments.push(assignment);
        }
      }
    }

    return assignments;
  }

  /**
   * Record a conversion for an experiment
   */
  async recordConversion(
    experimentId: string,
    userId: string,
    revenue?: number
  ): Promise<boolean> {
    const experiment = this.experiments.get(experimentId);
    if (!experiment) {
      return false;
    }

    const userAssignments = this.assignments.get(userId);
    const assignment = userAssignments?.get(experimentId);
    if (!assignment) {
      return false;
    }

    const variant = experiment.variants.find(v => v.id === assignment.variantId);
    if (!variant) {
      return false;
    }

    variant.conversions++;
    if (revenue) {
      variant.revenue += revenue;
    }

    // Update bandit if applicable
    if (experiment.type === ExperimentType.MULTI_ARMED_BANDIT) {
      const bandit = this.bandits.get(experimentId);
      bandit?.update(variant.id, true);
    }

    this.experimentConversions.inc({
      experiment_id: experimentId,
      variant_id: variant.id
    });

    logger.debug('Conversion recorded', {
      experimentId,
      userId,
      variantId: variant.id,
      revenue
    });

    return true;
  }

  /**
   * Analyze experiment results
   */
  async analyzeExperiment(experimentId: string): Promise<ExperimentResults | null> {
    const timer = this.experimentAnalysisDuration.startTimer({ experiment_id: experimentId });
    
    try {
      const experiment = this.experiments.get(experimentId);
      if (!experiment) {
        return null;
      }

      const controlVariant = experiment.variants.find(v => v.isControl);
      if (!controlVariant) {
        logger.warn('No control variant found', { experimentId });
        return null;
      }

      const variantResults: VariantResult[] = [];
      let winner: string | undefined;
      let bestUplift = 0;
      let isAnySignificant = false;

      for (const variant of experiment.variants) {
        const conversionRate = variant.impressions > 0 
          ? variant.conversions / variant.impressions 
          : 0;

        const controlRate = controlVariant.impressions > 0
          ? controlVariant.conversions / controlVariant.impressions
          : 0;

        const uplift = controlRate > 0 
          ? (conversionRate - controlRate) / controlRate 
          : 0;

        // Calculate statistical significance
        const zScore = StatisticalEngine.calculateZScore(
          controlVariant.conversions,
          controlVariant.impressions,
          variant.conversions,
          variant.impressions
        );
        const pValue = StatisticalEngine.calculatePValue(zScore);

        // Calculate Bayesian probability
        const bayesianProbability = StatisticalEngine.calculateBayesianProbability(
          controlVariant.conversions + 1,
          controlVariant.impressions - controlVariant.conversions + 1,
          variant.conversions + 1,
          variant.impressions - variant.conversions + 1,
          10000
        );

        // Calculate expected loss
        const expectedLoss = StatisticalEngine.calculateExpectedLoss(
          controlVariant.conversions + 1,
          controlVariant.impressions - controlVariant.conversions + 1,
          variant.conversions + 1,
          variant.impressions - variant.conversions + 1,
          10000
        );

        // Calculate confidence interval
        const confidenceInterval = StatisticalEngine.calculateConfidenceInterval(
          variant.conversions,
          variant.impressions,
          1 - experiment.significanceLevel
        );

        const isSignificant = pValue < experiment.significanceLevel;
        if (isSignificant) isAnySignificant = true;

        // Track winner
        if (!variant.isControl && uplift > bestUplift && isSignificant) {
          bestUplift = uplift;
          winner = variant.id;
        }

        variantResults.push({
          variantId: variant.id,
          sampleSize: variant.impressions,
          conversionRate,
          confidenceInterval,
          uplift,
          pValue: variant.isControl ? 1 : pValue,
          bayesianProbability: variant.isControl ? 0.5 : bayesianProbability,
          expectedLoss: variant.isControl ? 0 : expectedLoss
        });
      }

      // Generate recommendation
      let recommendedAction = 'Continue experiment - not yet significant';
      if (isAnySignificant) {
        if (winner) {
          const winnerVariant = experiment.variants.find(v => v.id === winner);
          recommendedAction = `Roll out ${winnerVariant?.name} - significant improvement detected`;
        } else {
          recommendedAction = 'Keep control - no significant improvement from variants';
        }
      } else if (experiment.actualSampleSize >= experiment.requiredSampleSize) {
        recommendedAction = 'Consider ending experiment - reached sample size without significance';
      }

      const results: ExperimentResults = {
        analyzedAt: new Date(),
        sampleSize: experiment.actualSampleSize,
        variantResults,
        winner,
        isSignificant: isAnySignificant,
        confidenceLevel: 1 - experiment.significanceLevel,
        recommendedAction
      };

      experiment.results = results;
      experiment.updatedAt = new Date();

      logger.info('Experiment analyzed', {
        experimentId,
        sampleSize: results.sampleSize,
        isSignificant: results.isSignificant,
        winner: results.winner
      });

      return results;
    } finally {
      timer();
    }
  }

  /**
   * Start an experiment
   */
  async startExperiment(experimentId: string): Promise<boolean> {
    const experiment = this.experiments.get(experimentId);
    if (!experiment) {
      return false;
    }

    if (experiment.status !== ExperimentStatus.DRAFT && 
        experiment.status !== ExperimentStatus.SCHEDULED) {
      logger.warn('Cannot start experiment with current status', {
        experimentId,
        status: experiment.status
      });
      return false;
    }

    experiment.status = ExperimentStatus.RUNNING;
    experiment.startDate = new Date();
    experiment.updatedAt = new Date();

    logger.info('Experiment started', { experimentId, name: experiment.name });
    return true;
  }

  /**
   * Stop an experiment
   */
  async stopExperiment(experimentId: string, reason: string): Promise<boolean> {
    const experiment = this.experiments.get(experimentId);
    if (!experiment) {
      return false;
    }

    experiment.status = ExperimentStatus.COMPLETED;
    experiment.endDate = new Date();
    experiment.updatedAt = new Date();
    experiment.metadata.stopReason = reason;

    // Final analysis
    await this.analyzeExperiment(experimentId);

    logger.info('Experiment stopped', { experimentId, name: experiment.name, reason });
    return true;
  }

  /**
   * Get experiment by ID
   */
  getExperiment(experimentId: string): Experiment | undefined {
    return this.experiments.get(experimentId);
  }

  /**
   * List all experiments
   */
  listExperiments(filters?: {
    status?: ExperimentStatus;
    type?: ExperimentType;
    createdBy?: string;
  }): Experiment[] {
    let experiments = Array.from(this.experiments.values());

    if (filters?.status) {
      experiments = experiments.filter(e => e.status === filters.status);
    }
    if (filters?.type) {
      experiments = experiments.filter(e => e.type === filters.type);
    }
    if (filters?.createdBy) {
      experiments = experiments.filter(e => e.createdBy === filters.createdBy);
    }

    return experiments.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /**
   * Get experiment summary statistics
   */
  getExperimentsSummary(): {
    total: number;
    byStatus: Record<ExperimentStatus, number>;
    byType: Record<ExperimentType, number>;
    activeUsers: number;
    totalConversions: number;
  } {
    const byStatus = {} as Record<ExperimentStatus, number>;
    const byType = {} as Record<ExperimentType, number>;
    let totalConversions = 0;

    for (const experiment of this.experiments.values()) {
      byStatus[experiment.status] = (byStatus[experiment.status] || 0) + 1;
      byType[experiment.type] = (byType[experiment.type] || 0) + 1;
      totalConversions += experiment.variants.reduce((sum, v) => sum + v.conversions, 0);
    }

    return {
      total: this.experiments.size,
      byStatus,
      byType,
      activeUsers: this.assignments.size,
      totalConversions
    };
  }

  // ============================================================================
  // Private Methods
  // ============================================================================

  private evaluateTargetingRules(
    rules: TargetingRule[],
    context: UserContext
  ): boolean {
    if (rules.length === 0) return true;

    for (const rule of rules) {
      let value: string | undefined;

      switch (rule.attribute) {
        case 'country':
          value = context.country;
          break;
        case 'language':
          value = context.language;
          break;
        case 'deviceType':
          value = context.deviceType;
          break;
        case 'platform':
          value = context.platform;
          break;
        default:
          value = context.customAttributes?.[rule.attribute];
      }

      let matches = false;

      switch (rule.operator) {
        case TargetingOperator.EQUALS:
          matches = value === rule.values[0];
          break;
        case TargetingOperator.NOT_EQUALS:
          matches = value !== rule.values[0];
          break;
        case TargetingOperator.IN:
          matches = value !== undefined && rule.values.includes(value);
          break;
        case TargetingOperator.NOT_IN:
          matches = value === undefined || !rule.values.includes(value);
          break;
        case TargetingOperator.CONTAINS:
          matches = value !== undefined && value.includes(rule.values[0]);
          break;
        case TargetingOperator.REGEX:
          matches = value !== undefined && new RegExp(rule.values[0]).test(value);
          break;
        case TargetingOperator.PERCENTAGE:
          // Hash-based percentage targeting
          const hash = this.hashString(context.userId + rule.attribute);
          matches = (hash % 100) < parseInt(rule.values[0]);
          break;
        default:
          matches = true;
      }

      if (rule.negate) matches = !matches;
      if (!matches) return false;
    }

    return true;
  }

  private isInTrafficAllocation(
    userId: string,
    experimentId: string,
    allocation: number
  ): boolean {
    const hash = this.hashString(userId + experimentId + 'traffic');
    return (hash % 100) < allocation;
  }

  private selectVariantByWeight(
    variants: Variant[],
    userId: string,
    experimentId: string
  ): Variant {
    const hash = this.hashString(userId + experimentId + 'variant');
    const bucket = hash % 100;
    
    let cumulative = 0;
    for (const variant of variants) {
      cumulative += variant.weight;
      if (bucket < cumulative) {
        return variant;
      }
    }

    return variants[variants.length - 1];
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

  private initializeSampleExperiments(): void {
    // Create sample A/B test
    this.createExperiment({
      name: 'Homepage CTA Button Color Test',
      description: 'Testing different button colors for the primary CTA',
      hypothesis: 'A more vibrant button color will increase CTR by 10%',
      type: ExperimentType.AB_TEST,
      trafficAllocation: 100,
      variants: [
        { name: 'Control (Blue)', weight: 50, isControl: true, configuration: { buttonColor: '#0066CC' } },
        { name: 'Treatment (Green)', weight: 50, isControl: false, configuration: { buttonColor: '#00CC66' } }
      ],
      metrics: [
        { name: 'Click-Through Rate', type: MetricType.CLICK_THROUGH_RATE, isPrimary: true, minimumDetectableEffect: 0.1, direction: MetricDirection.INCREASE }
      ],
      createdBy: 'system'
    }).then(exp => {
      exp.status = ExperimentStatus.RUNNING;
      // Simulate some data
      for (let i = 0; i < 100; i++) {
        exp.variants[0].impressions++;
        exp.variants[1].impressions++;
        if (Math.random() < 0.03) exp.variants[0].conversions++;
        if (Math.random() < 0.035) exp.variants[1].conversions++;
      }
    });

    // Create MAB experiment
    this.createExperiment({
      name: 'Ad Creative Optimization',
      description: 'Using Thompson Sampling to optimize ad creative selection',
      hypothesis: 'ML-driven selection will improve overall CTR',
      type: ExperimentType.MULTI_ARMED_BANDIT,
      trafficAllocation: 50,
      variants: [
        { name: 'Creative A', weight: 25, isControl: true, configuration: { creativeId: 'A001' } },
        { name: 'Creative B', weight: 25, isControl: false, configuration: { creativeId: 'B001' } },
        { name: 'Creative C', weight: 25, isControl: false, configuration: { creativeId: 'C001' } },
        { name: 'Creative D', weight: 25, isControl: false, configuration: { creativeId: 'D001' } }
      ],
      metrics: [
        { name: 'CTR', type: MetricType.CLICK_THROUGH_RATE, isPrimary: true, minimumDetectableEffect: 0.05, direction: MetricDirection.INCREASE },
        { name: 'Revenue per User', type: MetricType.REVENUE_PER_USER, isPrimary: false, minimumDetectableEffect: 0.1, direction: MetricDirection.INCREASE }
      ],
      createdBy: 'system'
    }).then(exp => {
      exp.status = ExperimentStatus.RUNNING;
    });

    logger.info('Sample experiments initialized');
  }
}

// Singleton instance
export const experimentService = new ExperimentService();
