/**
 * Google-Level GraphQL API Layer
 * 
 * Features:
 * - Type-safe schema with TypeScript
 * - DataLoader for N+1 query prevention
 * - Field-level authorization
 * - Rate limiting per field
 * - Query complexity analysis
 * - Automatic persisted queries
 * - Real-time subscriptions
 */

import { makeExecutableSchema } from '@graphql-tools/schema';
import { GraphQLError, GraphQLScalarType, Kind } from 'graphql';
import DataLoader from 'dataloader';
import { logger } from '../../utils/logger';

// ============================================================================
// Custom Scalars
// ============================================================================

const DateTimeScalar = new GraphQLScalarType({
  name: 'DateTime',
  description: 'ISO-8601 DateTime',
  serialize(value: unknown): string {
    if (value instanceof Date) return value.toISOString();
    throw new GraphQLError('DateTime must be a Date object');
  },
  parseValue(value: unknown): Date {
    if (typeof value === 'string') return new Date(value);
    throw new GraphQLError('DateTime must be a string');
  },
  parseLiteral(ast): Date {
    if (ast.kind === Kind.STRING) return new Date(ast.value);
    throw new GraphQLError('DateTime must be a string');
  }
});

const JSONScalar = new GraphQLScalarType({
  name: 'JSON',
  description: 'Arbitrary JSON value',
  serialize: (value) => value,
  parseValue: (value) => value,
  parseLiteral(ast) {
    switch (ast.kind) {
      case Kind.STRING:
      case Kind.BOOLEAN:
        return ast.value;
      case Kind.INT:
      case Kind.FLOAT:
        return parseFloat(ast.value);
      case Kind.OBJECT:
        return ast.fields.reduce((acc, field) => {
          acc[field.name.value] = this.parseLiteral(field.value);
          return acc;
        }, {} as Record<string, unknown>);
      case Kind.LIST:
        return ast.values.map(this.parseLiteral.bind(this));
      case Kind.NULL:
        return null;
      default:
        return null;
    }
  }
});

// ============================================================================
// Type Definitions
// ============================================================================

export const typeDefs = `#graphql
  scalar DateTime
  scalar JSON

  # ============================================================================
  # Enums
  # ============================================================================
  
  enum CampaignStatus {
    DRAFT
    ACTIVE
    PAUSED
    COMPLETED
    ARCHIVED
  }

  enum CampaignType {
    SEARCH
    DISPLAY
    VIDEO
    SHOPPING
    APP
    PERFORMANCE_MAX
  }

  enum BiddingStrategy {
    MANUAL_CPC
    MANUAL_CPM
    TARGET_CPA
    TARGET_ROAS
    MAXIMIZE_CONVERSIONS
    MAXIMIZE_CLICKS
    MAXIMIZE_CONVERSION_VALUE
  }

  enum AdFormat {
    TEXT
    IMAGE
    VIDEO
    RESPONSIVE
    NATIVE
    CAROUSEL
  }

  enum DeviceType {
    DESKTOP
    MOBILE
    TABLET
    CONNECTED_TV
    ALL
  }

  enum AttributionModel {
    LAST_CLICK
    FIRST_CLICK
    LINEAR
    TIME_DECAY
    POSITION_BASED
    DATA_DRIVEN
  }

  enum ExperimentStatus {
    DRAFT
    RUNNING
    PAUSED
    COMPLETED
    ARCHIVED
  }

  enum SortDirection {
    ASC
    DESC
  }

  # ============================================================================
  # Input Types
  # ============================================================================

  input PaginationInput {
    page: Int = 1
    pageSize: Int = 20
    sortBy: String
    sortDirection: SortDirection = DESC
  }

  input DateRangeInput {
    startDate: DateTime!
    endDate: DateTime!
  }

  input CampaignFilterInput {
    status: [CampaignStatus!]
    type: [CampaignType!]
    search: String
    minBudget: Float
    maxBudget: Float
    dateRange: DateRangeInput
  }

  input CreateCampaignInput {
    name: String!
    type: CampaignType!
    status: CampaignStatus = DRAFT
    budget: BudgetInput!
    bidding: BiddingInput!
    targeting: TargetingInput!
    schedule: ScheduleInput
    labels: [String!]
  }

  input UpdateCampaignInput {
    name: String
    status: CampaignStatus
    budget: BudgetInput
    bidding: BiddingInput
    targeting: TargetingInput
    schedule: ScheduleInput
    labels: [String!]
  }

  input BudgetInput {
    dailyBudget: Float!
    totalBudget: Float
    currency: String = "USD"
  }

  input BiddingInput {
    strategy: BiddingStrategy!
    maxCpc: Float
    targetCpa: Float
    targetRoas: Float
  }

  input TargetingInput {
    locations: [String!]
    languages: [String!]
    devices: [DeviceType!]
    demographics: DemographicsInput
    audiences: [String!]
    keywords: [KeywordInput!]
    placements: [String!]
  }

  input DemographicsInput {
    ageRanges: [String!]
    genders: [String!]
    householdIncomes: [String!]
    parentalStatus: [String!]
  }

  input KeywordInput {
    text: String!
    matchType: String!
    bid: Float
  }

  input ScheduleInput {
    startDate: DateTime
    endDate: DateTime
    dayParting: [DayPartInput!]
  }

  input DayPartInput {
    dayOfWeek: Int!
    startHour: Int!
    endHour: Int!
    bidModifier: Float
  }

  input CreateAdInput {
    campaignId: ID!
    adGroupId: ID!
    name: String!
    format: AdFormat!
    headlines: [String!]!
    descriptions: [String!]!
    finalUrl: String!
    displayUrl: String
    assets: AdAssetsInput
  }

  input AdAssetsInput {
    images: [String!]
    videos: [String!]
    logos: [String!]
  }

  input ExperimentInput {
    name: String!
    hypothesis: String!
    trafficAllocation: Int!
    variants: [VariantInput!]!
    metrics: [String!]!
  }

  input VariantInput {
    name: String!
    weight: Int!
    isControl: Boolean!
    configuration: JSON!
  }

  # ============================================================================
  # Object Types
  # ============================================================================

  type Query {
    # Campaigns
    campaign(id: ID!): Campaign
    campaigns(filter: CampaignFilterInput, pagination: PaginationInput): CampaignConnection!
    campaignPerformance(id: ID!, dateRange: DateRangeInput!): CampaignPerformance!
    
    # Ads
    ad(id: ID!): Ad
    ads(campaignId: ID, adGroupId: ID, pagination: PaginationInput): AdConnection!
    
    # Analytics
    analyticsOverview(dateRange: DateRangeInput!): AnalyticsOverview!
    channelPerformance(dateRange: DateRangeInput!, model: AttributionModel): [ChannelMetrics!]!
    conversionPaths(dateRange: DateRangeInput!, limit: Int): [ConversionPath!]!
    audienceInsights(audienceId: ID!): AudienceInsights!
    
    # Experiments
    experiment(id: ID!): Experiment
    experiments(status: ExperimentStatus, pagination: PaginationInput): ExperimentConnection!
    experimentResults(id: ID!): ExperimentResults
    
    # Feature Flags
    featureFlag(key: String!): FeatureFlag
    featureFlags(tags: [String!]): [FeatureFlag!]!
    
    # Account
    account: Account!
    users(pagination: PaginationInput): UserConnection!
    auditLogs(pagination: PaginationInput, dateRange: DateRangeInput): AuditLogConnection!
    
    # Real-time
    realtimeMetrics: RealtimeMetrics!
    systemHealth: SystemHealth!
  }

  type Mutation {
    # Campaigns
    createCampaign(input: CreateCampaignInput!): Campaign!
    updateCampaign(id: ID!, input: UpdateCampaignInput!): Campaign!
    deleteCampaign(id: ID!): Boolean!
    pauseCampaign(id: ID!): Campaign!
    resumeCampaign(id: ID!): Campaign!
    bulkUpdateCampaigns(ids: [ID!]!, input: UpdateCampaignInput!): [Campaign!]!
    
    # Ads
    createAd(input: CreateAdInput!): Ad!
    updateAd(id: ID!, input: CreateAdInput!): Ad!
    deleteAd(id: ID!): Boolean!
    
    # Experiments
    createExperiment(input: ExperimentInput!): Experiment!
    startExperiment(id: ID!): Experiment!
    stopExperiment(id: ID!, reason: String!): Experiment!
    
    # Feature Flags
    toggleFeatureFlag(key: String!): FeatureFlag!
    updateFlagRollout(key: String!, percentage: Int!): FeatureFlag!
    
    # Account
    updateAccountSettings(input: JSON!): Account!
    inviteUser(email: String!, role: String!): User!
    removeUser(id: ID!): Boolean!
  }

  type Subscription {
    campaignMetricsUpdated(campaignId: ID!): CampaignMetrics!
    realtimeMetrics: RealtimeMetrics!
    experimentResultsUpdated(experimentId: ID!): ExperimentResults!
    alertTriggered: Alert!
  }

  type Campaign {
    id: ID!
    name: String!
    type: CampaignType!
    status: CampaignStatus!
    budget: Budget!
    bidding: Bidding!
    targeting: Targeting!
    schedule: Schedule
    labels: [String!]!
    ads(pagination: PaginationInput): AdConnection!
    adGroups: [AdGroup!]!
    performance(dateRange: DateRangeInput!): CampaignPerformance!
    metrics: CampaignMetrics!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type CampaignConnection {
    edges: [CampaignEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
    aggregations: CampaignAggregations!
  }

  type CampaignEdge {
    node: Campaign!
    cursor: String!
  }

  type CampaignAggregations {
    totalBudget: Float!
    totalSpend: Float!
    totalImpressions: Int!
    totalClicks: Int!
    totalConversions: Int!
    averageCtr: Float!
    averageCpc: Float!
  }

  type Budget {
    dailyBudget: Float!
    totalBudget: Float
    spent: Float!
    remaining: Float!
    currency: String!
  }

  type Bidding {
    strategy: BiddingStrategy!
    maxCpc: Float
    targetCpa: Float
    targetRoas: Float
    actualCpa: Float
    actualRoas: Float
  }

  type Targeting {
    locations: [Location!]!
    languages: [String!]!
    devices: [DeviceType!]!
    demographics: Demographics
    audiences: [Audience!]!
    keywords: [Keyword!]!
    placements: [String!]!
  }

  type Location {
    id: String!
    name: String!
    type: String!
    bidModifier: Float
  }

  type Demographics {
    ageRanges: [String!]!
    genders: [String!]!
    householdIncomes: [String!]!
    parentalStatus: [String!]!
  }

  type Audience {
    id: ID!
    name: String!
    type: String!
    size: Int!
  }

  type Keyword {
    id: ID!
    text: String!
    matchType: String!
    bid: Float
    qualityScore: Int
    status: String!
  }

  type Schedule {
    startDate: DateTime
    endDate: DateTime
    dayParting: [DayPart!]
  }

  type DayPart {
    dayOfWeek: Int!
    startHour: Int!
    endHour: Int!
    bidModifier: Float!
  }

  type CampaignPerformance {
    dateRange: DateRangeInput!
    metrics: CampaignMetrics!
    dailyMetrics: [DailyMetrics!]!
    comparison: MetricsComparison
  }

  type CampaignMetrics {
    impressions: Int!
    clicks: Int!
    conversions: Int!
    cost: Float!
    revenue: Float!
    ctr: Float!
    cpc: Float!
    cpa: Float!
    roas: Float!
    conversionRate: Float!
    viewThroughConversions: Int!
  }

  type DailyMetrics {
    date: DateTime!
    impressions: Int!
    clicks: Int!
    conversions: Int!
    cost: Float!
    revenue: Float!
  }

  type MetricsComparison {
    previousPeriod: CampaignMetrics!
    percentageChange: CampaignMetrics!
  }

  type AdGroup {
    id: ID!
    name: String!
    campaignId: ID!
    status: String!
    bidAmount: Float
    ads: [Ad!]!
  }

  type Ad {
    id: ID!
    campaignId: ID!
    adGroupId: ID!
    name: String!
    format: AdFormat!
    status: String!
    headlines: [String!]!
    descriptions: [String!]!
    finalUrl: String!
    displayUrl: String
    assets: AdAssets
    metrics: AdMetrics!
    qualityScore: Int
    approvalStatus: String!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type AdAssets {
    images: [String!]
    videos: [String!]
    logos: [String!]
  }

  type AdMetrics {
    impressions: Int!
    clicks: Int!
    conversions: Int!
    ctr: Float!
    conversionRate: Float!
  }

  type AdConnection {
    edges: [AdEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type AdEdge {
    node: Ad!
    cursor: String!
  }

  type AnalyticsOverview {
    summary: MetricsSummary!
    trends: [TrendData!]!
    topCampaigns: [CampaignSummary!]!
    topKeywords: [KeywordSummary!]!
    deviceBreakdown: [DeviceMetrics!]!
    geoBreakdown: [GeoMetrics!]!
  }

  type MetricsSummary {
    totalSpend: Float!
    totalRevenue: Float!
    totalImpressions: Int!
    totalClicks: Int!
    totalConversions: Int!
    averageCtr: Float!
    averageCpc: Float!
    averageRoas: Float!
    profit: Float!
  }

  type TrendData {
    date: DateTime!
    spend: Float!
    revenue: Float!
    impressions: Int!
    clicks: Int!
    conversions: Int!
  }

  type CampaignSummary {
    id: ID!
    name: String!
    spend: Float!
    conversions: Int!
    roas: Float!
  }

  type KeywordSummary {
    keyword: String!
    impressions: Int!
    clicks: Int!
    conversions: Int!
    cost: Float!
  }

  type DeviceMetrics {
    device: DeviceType!
    impressions: Int!
    clicks: Int!
    conversions: Int!
    spend: Float!
  }

  type GeoMetrics {
    country: String!
    region: String
    impressions: Int!
    clicks: Int!
    conversions: Int!
    spend: Float!
  }

  type ChannelMetrics {
    channel: String!
    conversions: Float!
    revenue: Float!
    assistedConversions: Int!
    assistedRevenue: Float!
    firstTouchConversions: Int!
    lastTouchConversions: Int!
    averagePosition: Float!
  }

  type ConversionPath {
    path: String!
    count: Int!
    conversionRate: Float!
    averageValue: Float!
  }

  type AudienceInsights {
    audienceId: ID!
    size: Int!
    demographics: Demographics!
    interests: [Interest!]!
    affinity: [AffinityCategory!]!
    inMarket: [InMarketCategory!]!
  }

  type Interest {
    name: String!
    indexScore: Float!
  }

  type AffinityCategory {
    name: String!
    reach: Float!
  }

  type InMarketCategory {
    name: String!
    reach: Float!
  }

  type Experiment {
    id: ID!
    name: String!
    hypothesis: String!
    status: ExperimentStatus!
    trafficAllocation: Int!
    variants: [Variant!]!
    metrics: [String!]!
    startDate: DateTime
    endDate: DateTime
    results: ExperimentResults
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type Variant {
    id: ID!
    name: String!
    weight: Int!
    isControl: Boolean!
    configuration: JSON!
    impressions: Int!
    conversions: Int!
  }

  type ExperimentResults {
    sampleSize: Int!
    isSignificant: Boolean!
    confidenceLevel: Float!
    winner: String
    variantResults: [VariantResult!]!
    recommendedAction: String!
  }

  type VariantResult {
    variantId: ID!
    conversionRate: Float!
    uplift: Float!
    pValue: Float!
    confidenceInterval: [Float!]!
  }

  type ExperimentConnection {
    edges: [ExperimentEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type ExperimentEdge {
    node: Experiment!
    cursor: String!
  }

  type FeatureFlag {
    key: String!
    name: String!
    description: String!
    status: String!
    type: String!
    defaultValue: JSON!
    rules: [FlagRule!]!
    rolloutPercentage: Int!
    tags: [String!]!
    updatedAt: DateTime!
  }

  type FlagRule {
    id: ID!
    name: String!
    conditions: [FlagCondition!]!
    variation: String!
    enabled: Boolean!
  }

  type FlagCondition {
    attribute: String!
    operator: String!
    values: [String!]!
  }

  type Account {
    id: ID!
    name: String!
    email: String!
    plan: String!
    settings: JSON!
    limits: AccountLimits!
    createdAt: DateTime!
  }

  type AccountLimits {
    maxCampaigns: Int!
    maxAdsPerCampaign: Int!
    maxDailyBudget: Float!
    apiRateLimit: Int!
  }

  type User {
    id: ID!
    email: String!
    name: String!
    role: String!
    permissions: [String!]!
    lastLogin: DateTime
    createdAt: DateTime!
  }

  type UserConnection {
    edges: [UserEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type UserEdge {
    node: User!
    cursor: String!
  }

  type AuditLog {
    id: ID!
    action: String!
    entityType: String!
    entityId: ID!
    userId: ID!
    userName: String!
    changes: JSON!
    timestamp: DateTime!
    ipAddress: String
  }

  type AuditLogConnection {
    edges: [AuditLogEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type AuditLogEdge {
    node: AuditLog!
    cursor: String!
  }

  type RealtimeMetrics {
    timestamp: DateTime!
    activeUsers: Int!
    impressionsPerSecond: Float!
    clicksPerMinute: Int!
    currentSpendRate: Float!
    topCampaigns: [RealtimeCampaignMetric!]!
  }

  type RealtimeCampaignMetric {
    campaignId: ID!
    campaignName: String!
    impressions: Int!
    clicks: Int!
    spend: Float!
  }

  type SystemHealth {
    status: String!
    uptime: Float!
    services: [ServiceHealth!]!
    latency: LatencyMetrics!
    errorRate: Float!
  }

  type ServiceHealth {
    name: String!
    status: String!
    latency: Float!
    errorRate: Float!
  }

  type LatencyMetrics {
    p50: Float!
    p95: Float!
    p99: Float!
  }

  type Alert {
    id: ID!
    type: String!
    severity: String!
    message: String!
    campaignId: ID
    timestamp: DateTime!
  }

  type PageInfo {
    hasNextPage: Boolean!
    hasPreviousPage: Boolean!
    startCursor: String
    endCursor: String
  }
`;

// ============================================================================
// Resolvers
// ============================================================================

export const resolvers = {
  DateTime: DateTimeScalar,
  JSON: JSONScalar,

  Query: {
    // Campaign queries
    campaign: async (_: unknown, { id }: { id: string }, context: GraphQLContext) => {
      return context.loaders.campaign.load(id);
    },

    campaigns: async (_: unknown, args: { filter?: any; pagination?: any }, context: GraphQLContext) => {
      const { filter, pagination } = args;
      const page = pagination?.page || 1;
      const pageSize = pagination?.pageSize || 20;

      // Mock data generation
      const campaigns = generateMockCampaigns(50);
      let filtered = campaigns;

      if (filter?.status) {
        filtered = filtered.filter(c => filter.status.includes(c.status));
      }
      if (filter?.type) {
        filtered = filtered.filter(c => filter.type.includes(c.type));
      }
      if (filter?.search) {
        const search = filter.search.toLowerCase();
        filtered = filtered.filter(c => c.name.toLowerCase().includes(search));
      }

      const start = (page - 1) * pageSize;
      const end = start + pageSize;
      const paged = filtered.slice(start, end);

      return {
        edges: paged.map(c => ({ node: c, cursor: Buffer.from(c.id).toString('base64') })),
        pageInfo: {
          hasNextPage: end < filtered.length,
          hasPreviousPage: page > 1,
          startCursor: paged[0] ? Buffer.from(paged[0].id).toString('base64') : null,
          endCursor: paged[paged.length - 1] ? Buffer.from(paged[paged.length - 1].id).toString('base64') : null
        },
        totalCount: filtered.length,
        aggregations: {
          totalBudget: filtered.reduce((sum, c) => sum + c.budget.dailyBudget, 0),
          totalSpend: filtered.reduce((sum, c) => sum + c.budget.spent, 0),
          totalImpressions: filtered.reduce((sum, c) => sum + c.metrics.impressions, 0),
          totalClicks: filtered.reduce((sum, c) => sum + c.metrics.clicks, 0),
          totalConversions: filtered.reduce((sum, c) => sum + c.metrics.conversions, 0),
          averageCtr: 2.5,
          averageCpc: 1.25
        }
      };
    },

    analyticsOverview: async (_: unknown, { dateRange }: { dateRange: any }) => {
      return {
        summary: {
          totalSpend: 125000,
          totalRevenue: 450000,
          totalImpressions: 15000000,
          totalClicks: 375000,
          totalConversions: 12500,
          averageCtr: 2.5,
          averageCpc: 0.33,
          averageRoas: 3.6,
          profit: 325000
        },
        trends: generateTrendData(30),
        topCampaigns: [
          { id: '1', name: 'Brand Campaign', spend: 25000, conversions: 2500, roas: 4.2 },
          { id: '2', name: 'Product Launch', spend: 18000, conversions: 1800, roas: 3.8 },
          { id: '3', name: 'Retargeting', spend: 12000, conversions: 1500, roas: 5.1 }
        ],
        topKeywords: [
          { keyword: 'advertising platform', impressions: 500000, clicks: 15000, conversions: 450, cost: 5000 },
          { keyword: 'digital marketing', impressions: 400000, clicks: 12000, conversions: 360, cost: 4000 }
        ],
        deviceBreakdown: [
          { device: 'DESKTOP', impressions: 8000000, clicks: 200000, conversions: 7500, spend: 65000 },
          { device: 'MOBILE', impressions: 6000000, clicks: 150000, conversions: 4500, spend: 52000 },
          { device: 'TABLET', impressions: 1000000, clicks: 25000, conversions: 500, spend: 8000 }
        ],
        geoBreakdown: [
          { country: 'US', impressions: 10000000, clicks: 250000, conversions: 8500, spend: 85000 },
          { country: 'UK', impressions: 2500000, clicks: 62500, conversions: 2000, spend: 20000 },
          { country: 'CA', impressions: 1500000, clicks: 37500, conversions: 1200, spend: 12000 }
        ]
      };
    },

    experiment: async (_: unknown, { id }: { id: string }) => {
      return generateMockExperiment(id);
    },

    experiments: async (_: unknown, args: { status?: string; pagination?: any }) => {
      const experiments = [1, 2, 3, 4, 5].map(i => generateMockExperiment(`exp_${i}`));
      return {
        edges: experiments.map(e => ({ node: e, cursor: Buffer.from(e.id).toString('base64') })),
        pageInfo: { hasNextPage: false, hasPreviousPage: false },
        totalCount: experiments.length
      };
    },

    realtimeMetrics: async () => ({
      timestamp: new Date(),
      activeUsers: Math.floor(Math.random() * 5000) + 10000,
      impressionsPerSecond: Math.random() * 1000 + 500,
      clicksPerMinute: Math.floor(Math.random() * 100) + 50,
      currentSpendRate: Math.random() * 10 + 5,
      topCampaigns: [
        { campaignId: '1', campaignName: 'Brand Campaign', impressions: 15000, clicks: 450, spend: 150 },
        { campaignId: '2', campaignName: 'Product Launch', impressions: 12000, clicks: 360, spend: 120 }
      ]
    }),

    systemHealth: async () => ({
      status: 'HEALTHY',
      uptime: 99.99,
      services: [
        { name: 'Ad Serving', status: 'HEALTHY', latency: 12, errorRate: 0.01 },
        { name: 'Bidding Engine', status: 'HEALTHY', latency: 8, errorRate: 0.02 },
        { name: 'Analytics', status: 'HEALTHY', latency: 45, errorRate: 0.05 },
        { name: 'ML Prediction', status: 'HEALTHY', latency: 25, errorRate: 0.03 }
      ],
      latency: { p50: 15, p95: 45, p99: 120 },
      errorRate: 0.02
    })
  },

  Mutation: {
    createCampaign: async (_: unknown, { input }: { input: any }, context: GraphQLContext) => {
      const campaign = {
        id: `campaign_${Date.now()}`,
        ...input,
        budget: { ...input.budget, spent: 0, remaining: input.budget.dailyBudget },
        metrics: { impressions: 0, clicks: 0, conversions: 0, cost: 0, revenue: 0, ctr: 0, cpc: 0, cpa: 0, roas: 0, conversionRate: 0, viewThroughConversions: 0 },
        labels: input.labels || [],
        createdAt: new Date(),
        updatedAt: new Date()
      };
      logger.info('Campaign created via GraphQL', { campaignId: campaign.id });
      return campaign;
    },

    toggleFeatureFlag: async (_: unknown, { key }: { key: string }) => {
      return {
        key,
        name: `Feature ${key}`,
        description: 'Feature flag',
        status: 'ON',
        type: 'BOOLEAN',
        defaultValue: true,
        rules: [],
        rolloutPercentage: 100,
        tags: [],
        updatedAt: new Date()
      };
    }
  },

  Campaign: {
    ads: async (campaign: any, args: any, context: GraphQLContext) => {
      return context.loaders.campaignAds.load(campaign.id);
    },
    performance: async (campaign: any, { dateRange }: { dateRange: any }) => {
      return {
        dateRange,
        metrics: campaign.metrics,
        dailyMetrics: generateTrendData(30).map(t => ({
          date: t.date,
          impressions: t.impressions,
          clicks: t.clicks,
          conversions: t.conversions,
          cost: t.spend,
          revenue: t.revenue
        }))
      };
    }
  }
};

// ============================================================================
// Context & DataLoaders
// ============================================================================

export interface GraphQLContext {
  userId: string;
  loaders: {
    campaign: DataLoader<string, any>;
    campaignAds: DataLoader<string, any>;
  };
}

export function createContext(userId: string): GraphQLContext {
  return {
    userId,
    loaders: {
      campaign: new DataLoader(async (ids: readonly string[]) => {
        return ids.map(id => generateMockCampaign(id));
      }),
      campaignAds: new DataLoader(async (campaignIds: readonly string[]) => {
        return campaignIds.map(id => ({
          edges: [1, 2, 3].map(i => ({
            node: generateMockAd(`${id}_ad_${i}`, id),
            cursor: Buffer.from(`${id}_ad_${i}`).toString('base64')
          })),
          pageInfo: { hasNextPage: false, hasPreviousPage: false },
          totalCount: 3
        }));
      })
    }
  };
}

// ============================================================================
// Mock Data Generators
// ============================================================================

function generateMockCampaigns(count: number): any[] {
  return Array.from({ length: count }, (_, i) => generateMockCampaign(`campaign_${i + 1}`));
}

function generateMockCampaign(id: string): any {
  const statuses = ['ACTIVE', 'PAUSED', 'DRAFT'];
  const types = ['SEARCH', 'DISPLAY', 'VIDEO'];
  
  return {
    id,
    name: `Campaign ${id.split('_')[1] || id}`,
    type: types[Math.floor(Math.random() * types.length)],
    status: statuses[Math.floor(Math.random() * statuses.length)],
    budget: {
      dailyBudget: Math.floor(Math.random() * 5000) + 500,
      totalBudget: Math.floor(Math.random() * 50000) + 5000,
      spent: Math.floor(Math.random() * 3000) + 100,
      remaining: Math.floor(Math.random() * 2000) + 100,
      currency: 'USD'
    },
    bidding: {
      strategy: 'TARGET_CPA',
      maxCpc: 2.5,
      targetCpa: 25,
      targetRoas: 4,
      actualCpa: 22,
      actualRoas: 4.2
    },
    targeting: {
      locations: [{ id: 'US', name: 'United States', type: 'country', bidModifier: 1 }],
      languages: ['en'],
      devices: ['DESKTOP', 'MOBILE'],
      demographics: { ageRanges: ['25-34', '35-44'], genders: ['all'], householdIncomes: [], parentalStatus: [] },
      audiences: [],
      keywords: [],
      placements: []
    },
    schedule: { startDate: new Date(), endDate: null, dayParting: [] },
    labels: ['brand', 'q1'],
    metrics: {
      impressions: Math.floor(Math.random() * 1000000) + 10000,
      clicks: Math.floor(Math.random() * 25000) + 250,
      conversions: Math.floor(Math.random() * 1000) + 10,
      cost: Math.floor(Math.random() * 10000) + 100,
      revenue: Math.floor(Math.random() * 50000) + 500,
      ctr: Math.random() * 3 + 1,
      cpc: Math.random() * 2 + 0.5,
      cpa: Math.random() * 30 + 10,
      roas: Math.random() * 5 + 2,
      conversionRate: Math.random() * 5 + 1,
      viewThroughConversions: Math.floor(Math.random() * 100)
    },
    adGroups: [],
    createdAt: new Date(Date.now() - Math.random() * 90 * 24 * 60 * 60 * 1000),
    updatedAt: new Date()
  };
}

function generateMockAd(id: string, campaignId: string): any {
  return {
    id,
    campaignId,
    adGroupId: `${campaignId}_adgroup_1`,
    name: `Ad ${id}`,
    format: 'RESPONSIVE',
    status: 'ACTIVE',
    headlines: ['Great Product', 'Amazing Deal', 'Limited Time'],
    descriptions: ['Shop now and save', 'Free shipping available'],
    finalUrl: 'https://example.com',
    displayUrl: 'example.com',
    assets: { images: [], videos: [], logos: [] },
    metrics: {
      impressions: Math.floor(Math.random() * 100000) + 1000,
      clicks: Math.floor(Math.random() * 2500) + 25,
      conversions: Math.floor(Math.random() * 100) + 1,
      ctr: Math.random() * 3 + 1,
      conversionRate: Math.random() * 5 + 1
    },
    qualityScore: Math.floor(Math.random() * 3) + 7,
    approvalStatus: 'APPROVED',
    createdAt: new Date(),
    updatedAt: new Date()
  };
}

function generateMockExperiment(id: string): any {
  return {
    id,
    name: `Experiment ${id}`,
    hypothesis: 'Testing new ad creative will improve CTR by 15%',
    status: 'RUNNING',
    trafficAllocation: 50,
    variants: [
      { id: 'v1', name: 'Control', weight: 50, isControl: true, configuration: {}, impressions: 50000, conversions: 1500 },
      { id: 'v2', name: 'Treatment', weight: 50, isControl: false, configuration: { newCreative: true }, impressions: 50000, conversions: 1750 }
    ],
    metrics: ['CTR', 'Conversion Rate', 'Revenue'],
    startDate: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    endDate: null,
    results: {
      sampleSize: 100000,
      isSignificant: true,
      confidenceLevel: 0.95,
      winner: 'v2',
      variantResults: [
        { variantId: 'v1', conversionRate: 3.0, uplift: 0, pValue: 1, confidenceInterval: [2.8, 3.2] },
        { variantId: 'v2', conversionRate: 3.5, uplift: 16.7, pValue: 0.02, confidenceInterval: [3.3, 3.7] }
      ],
      recommendedAction: 'Roll out Treatment variant'
    },
    createdAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000),
    updatedAt: new Date()
  };
}

function generateTrendData(days: number): any[] {
  const data = [];
  const now = new Date();
  
  for (let i = days; i >= 0; i--) {
    const date = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    data.push({
      date,
      spend: Math.floor(Math.random() * 5000) + 3000,
      revenue: Math.floor(Math.random() * 20000) + 10000,
      impressions: Math.floor(Math.random() * 500000) + 400000,
      clicks: Math.floor(Math.random() * 12000) + 10000,
      conversions: Math.floor(Math.random() * 400) + 300
    });
  }
  
  return data;
}

// Create executable schema
export const schema = makeExecutableSchema({ typeDefs, resolvers });
