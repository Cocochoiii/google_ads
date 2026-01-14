/**
 * Google-Level Attribution Modeling Service
 * 
 * Multi-Touch Attribution (MTA) System supporting:
 * - Last-Click Attribution
 * - First-Click Attribution
 * - Linear Attribution
 * - Time-Decay Attribution
 * - Position-Based Attribution
 * - Data-Driven Attribution (Shapley Value based)
 * - Markov Chain Attribution
 * - Algorithmic Attribution with ML
 */

import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface Touchpoint {
  id: string;
  userId: string;
  sessionId: string;
  timestamp: Date;
  channel: string;
  source: string;
  medium: string;
  campaign?: string;
  adGroup?: string;
  keyword?: string;
  creative?: string;
  landingPage?: string;
  deviceType: string;
  geoLocation?: GeoLocation;
  metadata: Record<string, unknown>;
}

export interface GeoLocation {
  country: string;
  region?: string;
  city?: string;
  postalCode?: string;
}

export interface Conversion {
  id: string;
  userId: string;
  sessionId: string;
  timestamp: Date;
  type: ConversionType;
  value: number;
  currency: string;
  productIds?: string[];
  orderId?: string;
  metadata: Record<string, unknown>;
}

export enum ConversionType {
  PURCHASE = 'PURCHASE',
  LEAD = 'LEAD',
  SIGN_UP = 'SIGN_UP',
  ADD_TO_CART = 'ADD_TO_CART',
  VIEW_CONTENT = 'VIEW_CONTENT',
  INITIATE_CHECKOUT = 'INITIATE_CHECKOUT',
  SUBSCRIPTION = 'SUBSCRIPTION',
  CUSTOM = 'CUSTOM'
}

export enum AttributionModel {
  LAST_CLICK = 'LAST_CLICK',
  FIRST_CLICK = 'FIRST_CLICK',
  LINEAR = 'LINEAR',
  TIME_DECAY = 'TIME_DECAY',
  POSITION_BASED = 'POSITION_BASED',
  DATA_DRIVEN = 'DATA_DRIVEN',
  MARKOV_CHAIN = 'MARKOV_CHAIN'
}

export interface AttributionResult {
  conversionId: string;
  model: AttributionModel;
  attributedTouchpoints: AttributedTouchpoint[];
  totalValue: number;
  currency: string;
  calculatedAt: Date;
}

export interface AttributedTouchpoint {
  touchpointId: string;
  channel: string;
  source: string;
  medium: string;
  campaign?: string;
  creditPercentage: number;
  creditValue: number;
  position: number;
  daysBeforeConversion: number;
}

export interface ChannelPerformance {
  channel: string;
  conversions: number;
  revenue: number;
  assistedConversions: number;
  assistedRevenue: number;
  firstTouchConversions: number;
  lastTouchConversions: number;
  averagePosition: number;
  averageDaysToConversion: number;
  pathContributionRate: number;
}

export interface ConversionPath {
  userId: string;
  touchpoints: Touchpoint[];
  conversion: Conversion;
  pathLength: number;
  totalDays: number;
}

export interface AttributionConfig {
  lookbackWindowDays: number;
  timeDecayHalfLifeDays: number;
  positionBasedFirstWeight: number;
  positionBasedLastWeight: number;
  minimumTouchpoints: number;
  excludeDirectIfPreceded: boolean;
}

// ============================================================================
// Attribution Algorithms
// ============================================================================

class AttributionAlgorithms {
  /**
   * Last-Click Attribution: 100% credit to last touchpoint
   */
  static lastClick(touchpoints: Touchpoint[], conversionValue: number): AttributedTouchpoint[] {
    if (touchpoints.length === 0) return [];

    const last = touchpoints[touchpoints.length - 1];
    return [{
      touchpointId: last.id,
      channel: last.channel,
      source: last.source,
      medium: last.medium,
      campaign: last.campaign,
      creditPercentage: 100,
      creditValue: conversionValue,
      position: touchpoints.length,
      daysBeforeConversion: 0
    }];
  }

  /**
   * First-Click Attribution: 100% credit to first touchpoint
   */
  static firstClick(touchpoints: Touchpoint[], conversionValue: number, conversionDate: Date): AttributedTouchpoint[] {
    if (touchpoints.length === 0) return [];

    const first = touchpoints[0];
    const daysBeforeConversion = Math.floor(
      (conversionDate.getTime() - first.timestamp.getTime()) / (1000 * 60 * 60 * 24)
    );

    return [{
      touchpointId: first.id,
      channel: first.channel,
      source: first.source,
      medium: first.medium,
      campaign: first.campaign,
      creditPercentage: 100,
      creditValue: conversionValue,
      position: 1,
      daysBeforeConversion
    }];
  }

  /**
   * Linear Attribution: Equal credit to all touchpoints
   */
  static linear(touchpoints: Touchpoint[], conversionValue: number, conversionDate: Date): AttributedTouchpoint[] {
    if (touchpoints.length === 0) return [];

    const creditPerTouchpoint = 100 / touchpoints.length;
    const valuePerTouchpoint = conversionValue / touchpoints.length;

    return touchpoints.map((tp, index) => ({
      touchpointId: tp.id,
      channel: tp.channel,
      source: tp.source,
      medium: tp.medium,
      campaign: tp.campaign,
      creditPercentage: creditPerTouchpoint,
      creditValue: valuePerTouchpoint,
      position: index + 1,
      daysBeforeConversion: Math.floor(
        (conversionDate.getTime() - tp.timestamp.getTime()) / (1000 * 60 * 60 * 24)
      )
    }));
  }

  /**
   * Time-Decay Attribution: More credit to touchpoints closer to conversion
   */
  static timeDecay(
    touchpoints: Touchpoint[],
    conversionValue: number,
    conversionDate: Date,
    halfLifeDays: number = 7
  ): AttributedTouchpoint[] {
    if (touchpoints.length === 0) return [];

    // Calculate decay weights
    const weights = touchpoints.map(tp => {
      const daysBeforeConversion = Math.max(0,
        (conversionDate.getTime() - tp.timestamp.getTime()) / (1000 * 60 * 60 * 24)
      );
      return Math.pow(2, -daysBeforeConversion / halfLifeDays);
    });

    const totalWeight = weights.reduce((sum, w) => sum + w, 0);

    return touchpoints.map((tp, index) => {
      const creditPercentage = (weights[index] / totalWeight) * 100;
      const daysBeforeConversion = Math.floor(
        (conversionDate.getTime() - tp.timestamp.getTime()) / (1000 * 60 * 60 * 24)
      );

      return {
        touchpointId: tp.id,
        channel: tp.channel,
        source: tp.source,
        medium: tp.medium,
        campaign: tp.campaign,
        creditPercentage,
        creditValue: conversionValue * (weights[index] / totalWeight),
        position: index + 1,
        daysBeforeConversion
      };
    });
  }

  /**
   * Position-Based Attribution: Custom weights for first, last, and middle
   */
  static positionBased(
    touchpoints: Touchpoint[],
    conversionValue: number,
    conversionDate: Date,
    firstWeight: number = 40,
    lastWeight: number = 40
  ): AttributedTouchpoint[] {
    if (touchpoints.length === 0) return [];
    if (touchpoints.length === 1) return this.lastClick(touchpoints, conversionValue);

    const middleWeight = 100 - firstWeight - lastWeight;
    const middleCount = touchpoints.length - 2;
    const perMiddleWeight = middleCount > 0 ? middleWeight / middleCount : 0;

    return touchpoints.map((tp, index) => {
      let creditPercentage: number;
      
      if (index === 0) {
        creditPercentage = firstWeight;
      } else if (index === touchpoints.length - 1) {
        creditPercentage = lastWeight;
      } else {
        creditPercentage = perMiddleWeight;
      }

      const daysBeforeConversion = Math.floor(
        (conversionDate.getTime() - tp.timestamp.getTime()) / (1000 * 60 * 60 * 24)
      );

      return {
        touchpointId: tp.id,
        channel: tp.channel,
        source: tp.source,
        medium: tp.medium,
        campaign: tp.campaign,
        creditPercentage,
        creditValue: conversionValue * (creditPercentage / 100),
        position: index + 1,
        daysBeforeConversion
      };
    });
  }

  /**
   * Data-Driven Attribution using Shapley Values
   * Based on game theory - measures marginal contribution of each channel
   */
  static dataDriven(
    touchpoints: Touchpoint[],
    conversionValue: number,
    conversionDate: Date,
    channelConversionRates: Map<string, number>
  ): AttributedTouchpoint[] {
    if (touchpoints.length === 0) return [];

    // Get unique channels in path
    const channels = [...new Set(touchpoints.map(tp => tp.channel))];
    
    // Calculate Shapley values for each channel
    const shapleyValues = new Map<string, number>();
    
    for (const channel of channels) {
      let shapleyValue = 0;
      const otherChannels = channels.filter(c => c !== channel);
      
      // Calculate marginal contribution across all possible coalitions
      const coalitions = this.generateCoalitions(otherChannels);
      
      for (const coalition of coalitions) {
        const coalitionWithChannel = [...coalition, channel];
        
        // Get conversion probability with and without channel
        const probWith = this.getCoalitionConversionRate(coalitionWithChannel, channelConversionRates);
        const probWithout = this.getCoalitionConversionRate(coalition, channelConversionRates);
        
        // Calculate marginal contribution
        const marginalContribution = probWith - probWithout;
        
        // Calculate Shapley weight
        const weight = this.factorial(coalition.length) * this.factorial(channels.length - coalition.length - 1) /
                      this.factorial(channels.length);
        
        shapleyValue += weight * marginalContribution;
      }
      
      shapleyValues.set(channel, Math.max(0, shapleyValue));
    }

    // Normalize Shapley values
    const totalShapley = Array.from(shapleyValues.values()).reduce((sum, v) => sum + v, 0);
    
    // Distribute credit based on Shapley values
    const channelCredits = new Map<string, number>();
    for (const [channel, value] of shapleyValues) {
      channelCredits.set(channel, totalShapley > 0 ? (value / totalShapley) * 100 : 100 / channels.length);
    }

    // Distribute within-channel credit by position (time-weighted)
    return touchpoints.map((tp, index) => {
      const channelCredit = channelCredits.get(tp.channel) || 0;
      const sameChannelTouchpoints = touchpoints.filter(t => t.channel === tp.channel);
      const positionInChannel = sameChannelTouchpoints.findIndex(t => t.id === tp.id) + 1;
      
      // Time-weighted within channel
      const daysBeforeConversion = Math.max(0.5,
        (conversionDate.getTime() - tp.timestamp.getTime()) / (1000 * 60 * 60 * 24)
      );
      const timeWeight = 1 / daysBeforeConversion;
      const totalTimeWeight = sameChannelTouchpoints.reduce((sum, t) => {
        const days = Math.max(0.5, (conversionDate.getTime() - t.timestamp.getTime()) / (1000 * 60 * 60 * 24));
        return sum + (1 / days);
      }, 0);
      
      const creditPercentage = channelCredit * (timeWeight / totalTimeWeight);

      return {
        touchpointId: tp.id,
        channel: tp.channel,
        source: tp.source,
        medium: tp.medium,
        campaign: tp.campaign,
        creditPercentage,
        creditValue: conversionValue * (creditPercentage / 100),
        position: index + 1,
        daysBeforeConversion: Math.floor(daysBeforeConversion)
      };
    });
  }

  /**
   * Markov Chain Attribution
   * Models customer journey as state transitions
   */
  static markovChain(
    paths: ConversionPath[],
    targetPath: ConversionPath
  ): AttributedTouchpoint[] {
    const touchpoints = targetPath.touchpoints;
    const conversionValue = targetPath.conversion.value;
    const conversionDate = targetPath.conversion.timestamp;

    if (touchpoints.length === 0) return [];

    // Build transition matrix from all paths
    const transitions = new Map<string, Map<string, number>>();
    const channelCounts = new Map<string, number>();

    for (const path of paths) {
      let prevState = 'START';
      for (const tp of path.touchpoints) {
        if (!transitions.has(prevState)) {
          transitions.set(prevState, new Map());
        }
        const stateTransitions = transitions.get(prevState)!;
        stateTransitions.set(tp.channel, (stateTransitions.get(tp.channel) || 0) + 1);
        channelCounts.set(prevState, (channelCounts.get(prevState) || 0) + 1);
        prevState = tp.channel;
      }
      // Transition to conversion
      if (!transitions.has(prevState)) {
        transitions.set(prevState, new Map());
      }
      transitions.get(prevState)!.set('CONVERSION', (transitions.get(prevState)!.get('CONVERSION') || 0) + 1);
      channelCounts.set(prevState, (channelCounts.get(prevState) || 0) + 1);
    }

    // Calculate removal effect for each channel
    const channels = [...new Set(touchpoints.map(tp => tp.channel))];
    const removalEffects = new Map<string, number>();

    const baseConversionRate = this.calculateConversionRate(transitions, channelCounts, channels);

    for (const channel of channels) {
      // Calculate conversion rate without this channel
      const channelsWithout = channels.filter(c => c !== channel);
      const rateWithout = this.calculateConversionRate(transitions, channelCounts, channelsWithout);
      
      // Removal effect is the difference
      const removalEffect = Math.max(0, baseConversionRate - rateWithout);
      removalEffects.set(channel, removalEffect);
    }

    // Normalize removal effects
    const totalEffect = Array.from(removalEffects.values()).reduce((sum, e) => sum + e, 0);
    
    return touchpoints.map((tp, index) => {
      const channelEffect = removalEffects.get(tp.channel) || 0;
      const sameChannelCount = touchpoints.filter(t => t.channel === tp.channel).length;
      const creditPercentage = totalEffect > 0 
        ? (channelEffect / totalEffect / sameChannelCount) * 100 
        : 100 / touchpoints.length;

      const daysBeforeConversion = Math.floor(
        (conversionDate.getTime() - tp.timestamp.getTime()) / (1000 * 60 * 60 * 24)
      );

      return {
        touchpointId: tp.id,
        channel: tp.channel,
        source: tp.source,
        medium: tp.medium,
        campaign: tp.campaign,
        creditPercentage,
        creditValue: conversionValue * (creditPercentage / 100),
        position: index + 1,
        daysBeforeConversion
      };
    });
  }

  // Helper methods
  private static generateCoalitions(channels: string[]): string[][] {
    const result: string[][] = [[]];
    for (const channel of channels) {
      const newSubsets = result.map(subset => [...subset, channel]);
      result.push(...newSubsets);
    }
    return result;
  }

  private static getCoalitionConversionRate(
    coalition: string[],
    channelRates: Map<string, number>
  ): number {
    if (coalition.length === 0) return 0;
    
    // Simplified: multiplicative model
    let combinedRate = 1;
    for (const channel of coalition) {
      const rate = channelRates.get(channel) || 0.01;
      combinedRate *= (1 - rate);
    }
    return 1 - combinedRate;
  }

  private static factorial(n: number): number {
    if (n <= 1) return 1;
    return n * this.factorial(n - 1);
  }

  private static calculateConversionRate(
    transitions: Map<string, Map<string, number>>,
    channelCounts: Map<string, number>,
    channels: string[]
  ): number {
    // Simplified Markov chain steady-state calculation
    let conversionProb = 0;
    for (const channel of channels) {
      const stateTransitions = transitions.get(channel);
      if (stateTransitions) {
        const toConversion = stateTransitions.get('CONVERSION') || 0;
        const total = channelCounts.get(channel) || 1;
        conversionProb += toConversion / total;
      }
    }
    return conversionProb / Math.max(1, channels.length);
  }
}

// ============================================================================
// Attribution Service
// ============================================================================

export class AttributionService {
  private touchpoints: Map<string, Touchpoint[]> = new Map(); // userId -> touchpoints
  private conversions: Map<string, Conversion[]> = new Map(); // userId -> conversions
  private conversionPaths: ConversionPath[] = [];
  private channelConversionRates: Map<string, number> = new Map();
  
  private config: AttributionConfig = {
    lookbackWindowDays: 30,
    timeDecayHalfLifeDays: 7,
    positionBasedFirstWeight: 40,
    positionBasedLastWeight: 40,
    minimumTouchpoints: 1,
    excludeDirectIfPreceded: true
  };

  // Prometheus metrics
  private attributionCalculations = metricsRegistry.counter({
    name: 'attribution_calculations_total',
    help: 'Total attribution calculations',
    labelNames: ['model']
  });

  private attributionLatency = metricsRegistry.histogram({
    name: 'attribution_calculation_latency_ms',
    help: 'Attribution calculation latency',
    labelNames: ['model'],
    buckets: [1, 5, 10, 25, 50, 100, 250, 500]
  });

  constructor() {
    this.initializeSampleData();
  }

  /**
   * Record a touchpoint
   */
  async recordTouchpoint(touchpoint: Omit<Touchpoint, 'id'>): Promise<Touchpoint> {
    const tp: Touchpoint = {
      ...touchpoint,
      id: uuidv4()
    };

    if (!this.touchpoints.has(tp.userId)) {
      this.touchpoints.set(tp.userId, []);
    }
    this.touchpoints.get(tp.userId)!.push(tp);

    // Update channel conversion rates
    this.updateChannelStats(tp.channel);

    logger.debug('Touchpoint recorded', { touchpointId: tp.id, userId: tp.userId, channel: tp.channel });
    return tp;
  }

  /**
   * Record a conversion
   */
  async recordConversion(conversion: Omit<Conversion, 'id'>): Promise<Conversion> {
    const conv: Conversion = {
      ...conversion,
      id: uuidv4()
    };

    if (!this.conversions.has(conv.userId)) {
      this.conversions.set(conv.userId, []);
    }
    this.conversions.get(conv.userId)!.push(conv);

    // Build conversion path
    const touchpoints = this.getTouchpointsInWindow(conv.userId, conv.timestamp);
    if (touchpoints.length >= this.config.minimumTouchpoints) {
      this.conversionPaths.push({
        userId: conv.userId,
        touchpoints,
        conversion: conv,
        pathLength: touchpoints.length,
        totalDays: touchpoints.length > 0
          ? Math.floor((conv.timestamp.getTime() - touchpoints[0].timestamp.getTime()) / (1000 * 60 * 60 * 24))
          : 0
      });
    }

    // Update channel conversion rates
    for (const tp of touchpoints) {
      const currentRate = this.channelConversionRates.get(tp.channel) || 0;
      this.channelConversionRates.set(tp.channel, currentRate + 0.01);
    }

    logger.info('Conversion recorded', { conversionId: conv.id, userId: conv.userId, value: conv.value });
    return conv;
  }

  /**
   * Calculate attribution for a conversion
   */
  async calculateAttribution(
    conversionId: string,
    model: AttributionModel
  ): Promise<AttributionResult | null> {
    const startTime = Date.now();

    try {
      // Find conversion
      let conversion: Conversion | undefined;
      let userId: string | undefined;

      for (const [uid, convs] of this.conversions) {
        conversion = convs.find(c => c.id === conversionId);
        if (conversion) {
          userId = uid;
          break;
        }
      }

      if (!conversion || !userId) {
        logger.warn('Conversion not found', { conversionId });
        return null;
      }

      // Get touchpoints in lookback window
      let touchpoints = this.getTouchpointsInWindow(userId, conversion.timestamp);

      // Exclude direct if preceded (optional)
      if (this.config.excludeDirectIfPreceded && touchpoints.length > 1) {
        const lastTouchpoint = touchpoints[touchpoints.length - 1];
        if (lastTouchpoint.channel === 'direct' || lastTouchpoint.source === 'direct') {
          touchpoints = touchpoints.slice(0, -1);
        }
      }

      // Calculate attribution based on model
      let attributedTouchpoints: AttributedTouchpoint[];

      switch (model) {
        case AttributionModel.LAST_CLICK:
          attributedTouchpoints = AttributionAlgorithms.lastClick(touchpoints, conversion.value);
          break;

        case AttributionModel.FIRST_CLICK:
          attributedTouchpoints = AttributionAlgorithms.firstClick(touchpoints, conversion.value, conversion.timestamp);
          break;

        case AttributionModel.LINEAR:
          attributedTouchpoints = AttributionAlgorithms.linear(touchpoints, conversion.value, conversion.timestamp);
          break;

        case AttributionModel.TIME_DECAY:
          attributedTouchpoints = AttributionAlgorithms.timeDecay(
            touchpoints,
            conversion.value,
            conversion.timestamp,
            this.config.timeDecayHalfLifeDays
          );
          break;

        case AttributionModel.POSITION_BASED:
          attributedTouchpoints = AttributionAlgorithms.positionBased(
            touchpoints,
            conversion.value,
            conversion.timestamp,
            this.config.positionBasedFirstWeight,
            this.config.positionBasedLastWeight
          );
          break;

        case AttributionModel.DATA_DRIVEN:
          attributedTouchpoints = AttributionAlgorithms.dataDriven(
            touchpoints,
            conversion.value,
            conversion.timestamp,
            this.channelConversionRates
          );
          break;

        case AttributionModel.MARKOV_CHAIN:
          const path: ConversionPath = {
            userId,
            touchpoints,
            conversion,
            pathLength: touchpoints.length,
            totalDays: touchpoints.length > 0
              ? Math.floor((conversion.timestamp.getTime() - touchpoints[0].timestamp.getTime()) / (1000 * 60 * 60 * 24))
              : 0
          };
          attributedTouchpoints = AttributionAlgorithms.markovChain(this.conversionPaths, path);
          break;

        default:
          attributedTouchpoints = AttributionAlgorithms.lastClick(touchpoints, conversion.value);
      }

      const result: AttributionResult = {
        conversionId,
        model,
        attributedTouchpoints,
        totalValue: conversion.value,
        currency: conversion.currency,
        calculatedAt: new Date()
      };

      this.attributionCalculations.inc({ model });
      
      logger.debug('Attribution calculated', {
        conversionId,
        model,
        touchpointCount: attributedTouchpoints.length
      });

      return result;
    } finally {
      this.attributionLatency.observe({ model }, Date.now() - startTime);
    }
  }

  /**
   * Compare attribution across all models
   */
  async compareModels(conversionId: string): Promise<Map<AttributionModel, AttributionResult>> {
    const results = new Map<AttributionModel, AttributionResult>();

    for (const model of Object.values(AttributionModel)) {
      const result = await this.calculateAttribution(conversionId, model);
      if (result) {
        results.set(model, result);
      }
    }

    return results;
  }

  /**
   * Get channel performance metrics
   */
  async getChannelPerformance(
    model: AttributionModel = AttributionModel.DATA_DRIVEN,
    dateRange?: { start: Date; end: Date }
  ): Promise<ChannelPerformance[]> {
    const channelMetrics = new Map<string, {
      conversions: number;
      revenue: number;
      assistedConversions: number;
      assistedRevenue: number;
      firstTouchConversions: number;
      lastTouchConversions: number;
      totalPosition: number;
      totalDays: number;
      pathCount: number;
    }>();

    // Filter paths by date range
    let paths = this.conversionPaths;
    if (dateRange) {
      paths = paths.filter(p => 
        p.conversion.timestamp >= dateRange.start && 
        p.conversion.timestamp <= dateRange.end
      );
    }

    for (const path of paths) {
      const result = await this.calculateAttribution(path.conversion.id, model);
      if (!result) continue;

      for (const attr of result.attributedTouchpoints) {
        if (!channelMetrics.has(attr.channel)) {
          channelMetrics.set(attr.channel, {
            conversions: 0,
            revenue: 0,
            assistedConversions: 0,
            assistedRevenue: 0,
            firstTouchConversions: 0,
            lastTouchConversions: 0,
            totalPosition: 0,
            totalDays: 0,
            pathCount: 0
          });
        }

        const metrics = channelMetrics.get(attr.channel)!;
        metrics.conversions += attr.creditPercentage / 100;
        metrics.revenue += attr.creditValue;
        metrics.totalPosition += attr.position;
        metrics.totalDays += attr.daysBeforeConversion;
        metrics.pathCount++;

        if (attr.position === 1) {
          metrics.firstTouchConversions++;
        }
        if (attr.position === result.attributedTouchpoints.length) {
          metrics.lastTouchConversions++;
        }
        if (attr.creditPercentage < 100 && attr.creditPercentage > 0) {
          metrics.assistedConversions++;
          metrics.assistedRevenue += attr.creditValue;
        }
      }
    }

    // Calculate final metrics
    const performance: ChannelPerformance[] = [];
    const totalPaths = paths.length;

    for (const [channel, metrics] of channelMetrics) {
      performance.push({
        channel,
        conversions: Math.round(metrics.conversions * 100) / 100,
        revenue: Math.round(metrics.revenue * 100) / 100,
        assistedConversions: metrics.assistedConversions,
        assistedRevenue: Math.round(metrics.assistedRevenue * 100) / 100,
        firstTouchConversions: metrics.firstTouchConversions,
        lastTouchConversions: metrics.lastTouchConversions,
        averagePosition: metrics.pathCount > 0 
          ? Math.round((metrics.totalPosition / metrics.pathCount) * 100) / 100 
          : 0,
        averageDaysToConversion: metrics.pathCount > 0
          ? Math.round((metrics.totalDays / metrics.pathCount) * 100) / 100
          : 0,
        pathContributionRate: totalPaths > 0
          ? Math.round((metrics.pathCount / totalPaths) * 10000) / 100
          : 0
      });
    }

    return performance.sort((a, b) => b.revenue - a.revenue);
  }

  /**
   * Get conversion path analysis
   */
  async getPathAnalysis(): Promise<{
    averagePathLength: number;
    averageDaysToConversion: number;
    topPaths: { path: string; count: number; conversionRate: number }[];
    channelFrequency: { channel: string; frequency: number }[];
  }> {
    if (this.conversionPaths.length === 0) {
      return {
        averagePathLength: 0,
        averageDaysToConversion: 0,
        topPaths: [],
        channelFrequency: []
      };
    }

    // Calculate averages
    const totalLength = this.conversionPaths.reduce((sum, p) => sum + p.pathLength, 0);
    const totalDays = this.conversionPaths.reduce((sum, p) => sum + p.totalDays, 0);

    // Count path patterns
    const pathCounts = new Map<string, number>();
    const channelCounts = new Map<string, number>();

    for (const path of this.conversionPaths) {
      // Path pattern
      const pattern = path.touchpoints.map(tp => tp.channel).join(' > ');
      pathCounts.set(pattern, (pathCounts.get(pattern) || 0) + 1);

      // Channel frequency
      for (const tp of path.touchpoints) {
        channelCounts.set(tp.channel, (channelCounts.get(tp.channel) || 0) + 1);
      }
    }

    // Top paths
    const topPaths = Array.from(pathCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([path, count]) => ({
        path,
        count,
        conversionRate: count / this.conversionPaths.length * 100
      }));

    // Channel frequency
    const totalChannelCount = Array.from(channelCounts.values()).reduce((a, b) => a + b, 0);
    const channelFrequency = Array.from(channelCounts.entries())
      .map(([channel, count]) => ({
        channel,
        frequency: Math.round((count / totalChannelCount) * 10000) / 100
      }))
      .sort((a, b) => b.frequency - a.frequency);

    return {
      averagePathLength: Math.round((totalLength / this.conversionPaths.length) * 100) / 100,
      averageDaysToConversion: Math.round((totalDays / this.conversionPaths.length) * 100) / 100,
      topPaths,
      channelFrequency
    };
  }

  /**
   * Update configuration
   */
  updateConfig(config: Partial<AttributionConfig>): void {
    this.config = { ...this.config, ...config };
    logger.info('Attribution config updated', { config: this.config });
  }

  /**
   * Get configuration
   */
  getConfig(): AttributionConfig {
    return { ...this.config };
  }

  // ============================================================================
  // Private Methods
  // ============================================================================

  private getTouchpointsInWindow(userId: string, conversionDate: Date): Touchpoint[] {
    const userTouchpoints = this.touchpoints.get(userId) || [];
    const windowStart = new Date(conversionDate.getTime() - this.config.lookbackWindowDays * 24 * 60 * 60 * 1000);

    return userTouchpoints
      .filter(tp => tp.timestamp >= windowStart && tp.timestamp <= conversionDate)
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  }

  private updateChannelStats(channel: string): void {
    // Initialize or increment channel touchpoint count
    if (!this.channelConversionRates.has(channel)) {
      this.channelConversionRates.set(channel, 0.01); // Base rate
    }
  }

  private initializeSampleData(): void {
    // Sample channels and their base conversion rates
    const channels = ['organic_search', 'paid_search', 'display', 'social', 'email', 'direct', 'referral'];
    const baseRates = [0.03, 0.04, 0.01, 0.02, 0.05, 0.04, 0.025];

    channels.forEach((channel, i) => {
      this.channelConversionRates.set(channel, baseRates[i]);
    });

    // Generate sample paths
    const now = new Date();
    for (let i = 0; i < 100; i++) {
      const userId = `user_${i}`;
      const pathLength = Math.floor(Math.random() * 5) + 1;
      const touchpoints: Touchpoint[] = [];

      for (let j = 0; j < pathLength; j++) {
        const channel = channels[Math.floor(Math.random() * channels.length)];
        const daysAgo = Math.floor(Math.random() * 28) + 1;
        
        touchpoints.push({
          id: uuidv4(),
          userId,
          sessionId: `session_${i}_${j}`,
          timestamp: new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000),
          channel,
          source: channel.split('_')[0],
          medium: channel.includes('paid') ? 'cpc' : 'organic',
          deviceType: Math.random() > 0.5 ? 'desktop' : 'mobile',
          metadata: {}
        });
      }

      touchpoints.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
      this.touchpoints.set(userId, touchpoints);

      // 30% conversion rate for sample data
      if (Math.random() < 0.3) {
        const conversion: Conversion = {
          id: uuidv4(),
          userId,
          sessionId: touchpoints[touchpoints.length - 1].sessionId,
          timestamp: new Date(now.getTime() - Math.floor(Math.random() * 3) * 24 * 60 * 60 * 1000),
          type: ConversionType.PURCHASE,
          value: Math.floor(Math.random() * 500) + 50,
          currency: 'USD',
          metadata: {}
        };

        this.conversions.set(userId, [conversion]);
        this.conversionPaths.push({
          userId,
          touchpoints,
          conversion,
          pathLength: touchpoints.length,
          totalDays: Math.floor((conversion.timestamp.getTime() - touchpoints[0].timestamp.getTime()) / (1000 * 60 * 60 * 24))
        });
      }
    }

    logger.info('Sample attribution data initialized', {
      touchpointUsers: this.touchpoints.size,
      conversions: this.conversionPaths.length
    });
  }
}

// Singleton instance
export const attributionService = new AttributionService();
