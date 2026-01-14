/**
 * Google-Level Privacy & Consent Management Service
 * 
 * GDPR, CCPA, and Global Privacy Compliance:
 * - Consent Management Platform (CMP)
 * - Data Subject Access Requests (DSAR)
 * - Right to Erasure (RTBF)
 * - Data Portability
 * - Consent Signal Propagation
 * - Purpose-based consent tracking
 * - Cross-device consent linking
 * - Audit logging for compliance
 */

import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../utils/logger';
import { metricsRegistry } from '../../monitoring/metrics';

// ============================================================================
// Types & Interfaces
// ============================================================================

export enum PrivacyRegulation {
  GDPR = 'GDPR',              // EU General Data Protection Regulation
  CCPA = 'CCPA',              // California Consumer Privacy Act
  CPRA = 'CPRA',              // California Privacy Rights Act
  LGPD = 'LGPD',              // Brazil Lei Geral de Proteção de Dados
  PDPA = 'PDPA',              // Singapore Personal Data Protection Act
  POPIA = 'POPIA',            // South Africa Protection of Personal Information Act
  PIPL = 'PIPL',              // China Personal Information Protection Law
  APPI = 'APPI',              // Japan Act on Protection of Personal Information
  VCDPA = 'VCDPA',            // Virginia Consumer Data Protection Act
  CPA = 'CPA',                // Colorado Privacy Act
  GLOBAL = 'GLOBAL'           // Global default
}

export enum ConsentPurpose {
  ESSENTIAL = 'ESSENTIAL',                     // Strictly necessary
  ANALYTICS = 'ANALYTICS',                     // Analytics and performance
  ADVERTISING = 'ADVERTISING',                 // Advertising and targeting
  PERSONALIZATION = 'PERSONALIZATION',         // Content personalization
  FUNCTIONAL = 'FUNCTIONAL',                   // Functional features
  SOCIAL_MEDIA = 'SOCIAL_MEDIA',              // Social media integration
  THIRD_PARTY = 'THIRD_PARTY',                // Third-party data sharing
  CROSS_DEVICE = 'CROSS_DEVICE',              // Cross-device tracking
  PROFILING = 'PROFILING',                    // User profiling
  REMARKETING = 'REMARKETING',                // Remarketing/retargeting
  DATA_SALE = 'DATA_SALE',                    // Sale of personal data
  SENSITIVE_DATA = 'SENSITIVE_DATA'           // Processing sensitive data
}

export enum ConsentStatus {
  GRANTED = 'GRANTED',
  DENIED = 'DENIED',
  PENDING = 'PENDING',
  WITHDRAWN = 'WITHDRAWN',
  NOT_APPLICABLE = 'NOT_APPLICABLE'
}

export enum LegalBasis {
  CONSENT = 'CONSENT',
  CONTRACT = 'CONTRACT',
  LEGAL_OBLIGATION = 'LEGAL_OBLIGATION',
  VITAL_INTERESTS = 'VITAL_INTERESTS',
  PUBLIC_INTEREST = 'PUBLIC_INTEREST',
  LEGITIMATE_INTERESTS = 'LEGITIMATE_INTERESTS'
}

export enum DSARType {
  ACCESS = 'ACCESS',           // Right to access
  RECTIFICATION = 'RECTIFICATION',  // Right to rectification
  ERASURE = 'ERASURE',         // Right to erasure (RTBF)
  PORTABILITY = 'PORTABILITY', // Data portability
  RESTRICTION = 'RESTRICTION', // Restriction of processing
  OBJECTION = 'OBJECTION',     // Right to object
  AUTOMATED = 'AUTOMATED',     // Automated decision-making
  OPT_OUT_SALE = 'OPT_OUT_SALE' // CCPA opt-out of sale
}

export enum DSARStatus {
  RECEIVED = 'RECEIVED',
  VERIFIED = 'VERIFIED',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  REJECTED = 'REJECTED',
  EXTENDED = 'EXTENDED'
}

export interface ConsentRecord {
  id: string;
  userId: string;
  deviceId?: string;
  purpose: ConsentPurpose;
  status: ConsentStatus;
  legalBasis: LegalBasis;
  regulation: PrivacyRegulation;
  version: number;
  timestamp: Date;
  expiresAt?: Date;
  source: ConsentSource;
  metadata: {
    ipAddress?: string;
    userAgent?: string;
    consentString?: string;
    tcfString?: string;  // TCF 2.0 string for GDPR
    gppString?: string;  // Global Privacy Platform string
    usp?: string;        // US Privacy String for CCPA
  };
}

export interface ConsentSource {
  type: 'BANNER' | 'PREFERENCE_CENTER' | 'API' | 'SDK' | 'OFFLINE' | 'IMPORT';
  bannerVersion?: string;
  timestamp: Date;
}

export interface UserConsent {
  userId: string;
  consents: Map<ConsentPurpose, ConsentRecord>;
  linkedDevices: string[];
  jurisdiction: PrivacyRegulation;
  lastUpdated: Date;
  globalOptOut: boolean;
  doNotSell: boolean;  // CCPA specific
  limitUseOfSensitiveData: boolean;  // CPRA specific
}

export interface DSARRequest {
  id: string;
  userId: string;
  type: DSARType;
  status: DSARStatus;
  regulation: PrivacyRegulation;
  submittedAt: Date;
  verifiedAt?: Date;
  completedAt?: Date;
  deadline: Date;
  extendedDeadline?: Date;
  verificationMethod: 'EMAIL' | 'SMS' | 'ID_DOCUMENT' | 'ACCOUNT_LOGIN' | 'OTHER';
  responseData?: DSARResponse;
  auditLog: DSARAuditEntry[];
  metadata: Record<string, unknown>;
}

export interface DSARResponse {
  dataCategories: DataCategory[];
  dataSources: string[];
  thirdPartyRecipients: string[];
  retentionPeriod: string;
  dataExport?: {
    format: 'JSON' | 'CSV' | 'XML';
    url?: string;
    expiresAt?: Date;
  };
}

export interface DataCategory {
  category: string;
  description: string;
  dataPoints: string[];
  purpose: ConsentPurpose[];
  legalBasis: LegalBasis;
  source: string;
  retention: string;
}

export interface DSARAuditEntry {
  timestamp: Date;
  action: string;
  actor: string;
  details: string;
}

export interface PrivacySettings {
  defaultRegulation: PrivacyRegulation;
  consentExpiryDays: number;
  dsarResponseDays: Record<PrivacyRegulation, number>;
  enabledPurposes: ConsentPurpose[];
  requiredPurposes: ConsentPurpose[];
  tcfEnabled: boolean;
  gppEnabled: boolean;
  dataRetentionDays: Record<string, number>;
}

export interface ConsentSignal {
  userId: string;
  purpose: ConsentPurpose;
  status: ConsentStatus;
  timestamp: Date;
}

// ============================================================================
// Privacy Service
// ============================================================================

export class PrivacyService {
  private userConsents: Map<string, UserConsent> = new Map();
  private dsarRequests: Map<string, DSARRequest> = new Map();
  private consentSignalQueue: ConsentSignal[] = [];
  
  private settings: PrivacySettings = {
    defaultRegulation: PrivacyRegulation.GLOBAL,
    consentExpiryDays: 365,
    dsarResponseDays: {
      [PrivacyRegulation.GDPR]: 30,
      [PrivacyRegulation.CCPA]: 45,
      [PrivacyRegulation.CPRA]: 45,
      [PrivacyRegulation.LGPD]: 15,
      [PrivacyRegulation.PDPA]: 30,
      [PrivacyRegulation.POPIA]: 30,
      [PrivacyRegulation.PIPL]: 30,
      [PrivacyRegulation.APPI]: 30,
      [PrivacyRegulation.VCDPA]: 45,
      [PrivacyRegulation.CPA]: 45,
      [PrivacyRegulation.GLOBAL]: 30
    },
    enabledPurposes: Object.values(ConsentPurpose),
    requiredPurposes: [ConsentPurpose.ESSENTIAL],
    tcfEnabled: true,
    gppEnabled: true,
    dataRetentionDays: {
      'user_data': 730,
      'analytics': 365,
      'logs': 90,
      'consent_records': 2555  // 7 years for compliance
    }
  };

  // Prometheus metrics
  private consentEvents = metricsRegistry.counter({
    name: 'privacy_consent_events_total',
    help: 'Total consent events',
    labelNames: ['purpose', 'status', 'regulation']
  });

  private dsarRequestsTotal = metricsRegistry.counter({
    name: 'privacy_dsar_requests_total',
    help: 'Total DSAR requests',
    labelNames: ['type', 'status', 'regulation']
  });

  private consentCheckLatency = metricsRegistry.histogram({
    name: 'privacy_consent_check_latency_ms',
    help: 'Consent check latency',
    labelNames: ['purpose'],
    buckets: [0.1, 0.5, 1, 2, 5, 10]
  });

  constructor() {
    this.initializeSampleData();
    this.startConsentSignalProcessor();
  }

  /**
   * Record user consent
   */
  async recordConsent(params: {
    userId: string;
    deviceId?: string;
    purpose: ConsentPurpose;
    status: ConsentStatus;
    legalBasis?: LegalBasis;
    regulation?: PrivacyRegulation;
    source: ConsentSource;
    metadata?: ConsentRecord['metadata'];
  }): Promise<ConsentRecord> {
    const regulation = params.regulation || this.detectRegulation(params.metadata?.ipAddress);
    
    const record: ConsentRecord = {
      id: uuidv4(),
      userId: params.userId,
      deviceId: params.deviceId,
      purpose: params.purpose,
      status: params.status,
      legalBasis: params.legalBasis || LegalBasis.CONSENT,
      regulation,
      version: 1,
      timestamp: new Date(),
      expiresAt: new Date(Date.now() + this.settings.consentExpiryDays * 24 * 60 * 60 * 1000),
      source: params.source,
      metadata: params.metadata || {}
    };

    // Get or create user consent profile
    let userConsent = this.userConsents.get(params.userId);
    if (!userConsent) {
      userConsent = {
        userId: params.userId,
        consents: new Map(),
        linkedDevices: [],
        jurisdiction: regulation,
        lastUpdated: new Date(),
        globalOptOut: false,
        doNotSell: false,
        limitUseOfSensitiveData: false
      };
      this.userConsents.set(params.userId, userConsent);
    }

    // Update consent
    const existingConsent = userConsent.consents.get(params.purpose);
    if (existingConsent) {
      record.version = existingConsent.version + 1;
    }
    userConsent.consents.set(params.purpose, record);
    userConsent.lastUpdated = new Date();

    // Link device if provided
    if (params.deviceId && !userConsent.linkedDevices.includes(params.deviceId)) {
      userConsent.linkedDevices.push(params.deviceId);
    }

    // Queue consent signal for propagation
    this.consentSignalQueue.push({
      userId: params.userId,
      purpose: params.purpose,
      status: params.status,
      timestamp: new Date()
    });

    // Record metrics
    this.consentEvents.inc({
      purpose: params.purpose,
      status: params.status,
      regulation
    });

    logger.info('Consent recorded', {
      userId: params.userId,
      purpose: params.purpose,
      status: params.status,
      regulation
    });

    return record;
  }

  /**
   * Record bulk consent (from consent banner)
   */
  async recordBulkConsent(params: {
    userId: string;
    deviceId?: string;
    consents: { purpose: ConsentPurpose; status: ConsentStatus }[];
    regulation?: PrivacyRegulation;
    source: ConsentSource;
    tcfString?: string;
    gppString?: string;
    metadata?: Record<string, unknown>;
  }): Promise<ConsentRecord[]> {
    const records: ConsentRecord[] = [];

    for (const consent of params.consents) {
      const record = await this.recordConsent({
        userId: params.userId,
        deviceId: params.deviceId,
        purpose: consent.purpose,
        status: consent.status,
        regulation: params.regulation,
        source: params.source,
        metadata: {
          ...params.metadata,
          tcfString: params.tcfString,
          gppString: params.gppString
        }
      });
      records.push(record);
    }

    return records;
  }

  /**
   * Check if user has consented to a purpose
   */
  async checkConsent(
    userId: string,
    purpose: ConsentPurpose
  ): Promise<{ granted: boolean; record?: ConsentRecord }> {
    const startTime = Date.now();

    try {
      // Essential purposes are always granted
      if (this.settings.requiredPurposes.includes(purpose)) {
        return { granted: true };
      }

      const userConsent = this.userConsents.get(userId);
      if (!userConsent) {
        return { granted: false };
      }

      // Check global opt-out
      if (userConsent.globalOptOut) {
        return { granted: false };
      }

      // Check Do Not Sell for advertising/data sale
      if (userConsent.doNotSell && 
          (purpose === ConsentPurpose.DATA_SALE || 
           purpose === ConsentPurpose.ADVERTISING ||
           purpose === ConsentPurpose.THIRD_PARTY)) {
        return { granted: false };
      }

      const record = userConsent.consents.get(purpose);
      if (!record) {
        return { granted: false };
      }

      // Check expiration
      if (record.expiresAt && record.expiresAt < new Date()) {
        return { granted: false, record };
      }

      // Check status
      const granted = record.status === ConsentStatus.GRANTED;
      return { granted, record };
    } finally {
      this.consentCheckLatency.observe({ purpose }, Date.now() - startTime);
    }
  }

  /**
   * Check multiple consents at once
   */
  async checkConsents(
    userId: string,
    purposes: ConsentPurpose[]
  ): Promise<Map<ConsentPurpose, boolean>> {
    const results = new Map<ConsentPurpose, boolean>();

    await Promise.all(purposes.map(async purpose => {
      const { granted } = await this.checkConsent(userId, purpose);
      results.set(purpose, granted);
    }));

    return results;
  }

  /**
   * Get all consents for a user
   */
  async getUserConsents(userId: string): Promise<UserConsent | null> {
    return this.userConsents.get(userId) || null;
  }

  /**
   * Submit a DSAR request
   */
  async submitDSAR(params: {
    userId: string;
    type: DSARType;
    regulation?: PrivacyRegulation;
    verificationMethod: DSARRequest['verificationMethod'];
    metadata?: Record<string, unknown>;
  }): Promise<DSARRequest> {
    const regulation = params.regulation || 
      this.userConsents.get(params.userId)?.jurisdiction || 
      PrivacyRegulation.GLOBAL;

    const responseDays = this.settings.dsarResponseDays[regulation];
    const deadline = new Date(Date.now() + responseDays * 24 * 60 * 60 * 1000);

    const request: DSARRequest = {
      id: uuidv4(),
      userId: params.userId,
      type: params.type,
      status: DSARStatus.RECEIVED,
      regulation,
      submittedAt: new Date(),
      deadline,
      verificationMethod: params.verificationMethod,
      auditLog: [{
        timestamp: new Date(),
        action: 'REQUEST_RECEIVED',
        actor: 'system',
        details: `${params.type} request received under ${regulation}`
      }],
      metadata: params.metadata || {}
    };

    this.dsarRequests.set(request.id, request);

    this.dsarRequestsTotal.inc({
      type: params.type,
      status: DSARStatus.RECEIVED,
      regulation
    });

    logger.info('DSAR request submitted', {
      requestId: request.id,
      userId: params.userId,
      type: params.type,
      regulation,
      deadline
    });

    return request;
  }

  /**
   * Verify DSAR request
   */
  async verifyDSAR(requestId: string, verified: boolean): Promise<DSARRequest | null> {
    const request = this.dsarRequests.get(requestId);
    if (!request) {
      return null;
    }

    request.verifiedAt = new Date();
    request.status = verified ? DSARStatus.VERIFIED : DSARStatus.REJECTED;
    request.auditLog.push({
      timestamp: new Date(),
      action: verified ? 'REQUEST_VERIFIED' : 'VERIFICATION_FAILED',
      actor: 'system',
      details: `Identity ${verified ? 'verified' : 'verification failed'}`
    });

    if (verified) {
      request.status = DSARStatus.IN_PROGRESS;
      // Start processing based on request type
      this.processDSAR(request);
    }

    this.dsarRequestsTotal.inc({
      type: request.type,
      status: request.status,
      regulation: request.regulation
    });

    return request;
  }

  /**
   * Process DSAR request
   */
  private async processDSAR(request: DSARRequest): Promise<void> {
    logger.info('Processing DSAR request', { requestId: request.id, type: request.type });

    switch (request.type) {
      case DSARType.ACCESS:
        await this.processAccessRequest(request);
        break;
      case DSARType.ERASURE:
        await this.processErasureRequest(request);
        break;
      case DSARType.PORTABILITY:
        await this.processPortabilityRequest(request);
        break;
      case DSARType.OPT_OUT_SALE:
        await this.processOptOutSale(request);
        break;
      case DSARType.RECTIFICATION:
        request.auditLog.push({
          timestamp: new Date(),
          action: 'AWAITING_DATA',
          actor: 'system',
          details: 'Waiting for user to provide correction data'
        });
        break;
      case DSARType.RESTRICTION:
        await this.processRestrictionRequest(request);
        break;
      default:
        request.auditLog.push({
          timestamp: new Date(),
          action: 'MANUAL_REVIEW_REQUIRED',
          actor: 'system',
          details: 'Request type requires manual processing'
        });
    }
  }

  /**
   * Process Access Request (Right to Access)
   */
  private async processAccessRequest(request: DSARRequest): Promise<void> {
    const userConsent = this.userConsents.get(request.userId);

    // Simulate data collection from various sources
    const dataCategories: DataCategory[] = [
      {
        category: 'Profile Information',
        description: 'Basic user profile data',
        dataPoints: ['name', 'email', 'phone', 'address'],
        purpose: [ConsentPurpose.ESSENTIAL],
        legalBasis: LegalBasis.CONTRACT,
        source: 'User Registration',
        retention: '2 years after account closure'
      },
      {
        category: 'Advertising Data',
        description: 'Data used for advertising purposes',
        dataPoints: ['ad_preferences', 'interest_categories', 'device_ids'],
        purpose: [ConsentPurpose.ADVERTISING, ConsentPurpose.PERSONALIZATION],
        legalBasis: LegalBasis.CONSENT,
        source: 'User Activity',
        retention: '1 year'
      },
      {
        category: 'Analytics Data',
        description: 'Website and app usage data',
        dataPoints: ['page_views', 'session_duration', 'click_events'],
        purpose: [ConsentPurpose.ANALYTICS],
        legalBasis: LegalBasis.LEGITIMATE_INTERESTS,
        source: 'Website/App',
        retention: '1 year'
      },
      {
        category: 'Consent Records',
        description: 'History of consent choices',
        dataPoints: ['consent_choices', 'consent_timestamps', 'consent_sources'],
        purpose: [ConsentPurpose.ESSENTIAL],
        legalBasis: LegalBasis.LEGAL_OBLIGATION,
        source: 'Consent Management',
        retention: '7 years'
      }
    ];

    request.responseData = {
      dataCategories,
      dataSources: ['User Registration', 'Website Activity', 'Mobile App', 'Third-Party Partners'],
      thirdPartyRecipients: ['Analytics Provider', 'Ad Network', 'Email Service Provider'],
      retentionPeriod: 'Varies by data category - see details above',
      dataExport: {
        format: 'JSON',
        url: `/api/v1/privacy/dsar/${request.id}/export`,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      }
    };

    request.status = DSARStatus.COMPLETED;
    request.completedAt = new Date();
    request.auditLog.push({
      timestamp: new Date(),
      action: 'ACCESS_REQUEST_COMPLETED',
      actor: 'system',
      details: `Compiled data export with ${dataCategories.length} categories`
    });

    logger.info('Access request completed', { requestId: request.id, userId: request.userId });
  }

  /**
   * Process Erasure Request (Right to Be Forgotten)
   */
  private async processErasureRequest(request: DSARRequest): Promise<void> {
    const userId = request.userId;

    // Simulate data deletion from various systems
    const deletionTasks = [
      { system: 'User Database', status: 'completed' },
      { system: 'Analytics Platform', status: 'completed' },
      { system: 'Ad Targeting System', status: 'completed' },
      { system: 'Email Marketing', status: 'completed' },
      { system: 'Backup Systems', status: 'scheduled' },
      { system: 'Third-Party Partners', status: 'notified' }
    ];

    // Note: Consent records are retained for compliance
    request.auditLog.push({
      timestamp: new Date(),
      action: 'ERASURE_INITIATED',
      actor: 'system',
      details: `Data deletion initiated across ${deletionTasks.length} systems`
    });

    // Simulate async deletion
    for (const task of deletionTasks) {
      request.auditLog.push({
        timestamp: new Date(),
        action: 'SYSTEM_DELETION',
        actor: 'system',
        details: `${task.system}: ${task.status}`
      });
    }

    // Mark user as erased (keep minimal record for compliance)
    const userConsent = this.userConsents.get(userId);
    if (userConsent) {
      userConsent.globalOptOut = true;
      userConsent.lastUpdated = new Date();
    }

    request.status = DSARStatus.COMPLETED;
    request.completedAt = new Date();
    request.auditLog.push({
      timestamp: new Date(),
      action: 'ERASURE_COMPLETED',
      actor: 'system',
      details: 'User data erased. Minimal record retained for compliance.'
    });

    logger.info('Erasure request completed', { requestId: request.id, userId });
  }

  /**
   * Process Portability Request
   */
  private async processPortabilityRequest(request: DSARRequest): Promise<void> {
    request.responseData = {
      dataCategories: [
        {
          category: 'Portable User Data',
          description: 'User-provided data in machine-readable format',
          dataPoints: ['profile', 'preferences', 'content', 'interactions'],
          purpose: [ConsentPurpose.ESSENTIAL],
          legalBasis: LegalBasis.CONTRACT,
          source: 'User Input',
          retention: 'N/A - Export'
        }
      ],
      dataSources: ['User Account'],
      thirdPartyRecipients: [],
      retentionPeriod: 'Export available for 7 days',
      dataExport: {
        format: 'JSON',
        url: `/api/v1/privacy/dsar/${request.id}/export`,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      }
    };

    request.status = DSARStatus.COMPLETED;
    request.completedAt = new Date();
    request.auditLog.push({
      timestamp: new Date(),
      action: 'PORTABILITY_EXPORT_READY',
      actor: 'system',
      details: 'Data export prepared in machine-readable format'
    });

    logger.info('Portability request completed', { requestId: request.id });
  }

  /**
   * Process Do Not Sell opt-out (CCPA/CPRA)
   */
  private async processOptOutSale(request: DSARRequest): Promise<void> {
    const userConsent = this.userConsents.get(request.userId);
    
    if (userConsent) {
      userConsent.doNotSell = true;
      userConsent.lastUpdated = new Date();
      
      // Update relevant consent purposes
      await this.recordConsent({
        userId: request.userId,
        purpose: ConsentPurpose.DATA_SALE,
        status: ConsentStatus.DENIED,
        legalBasis: LegalBasis.CONSENT,
        regulation: PrivacyRegulation.CCPA,
        source: { type: 'API', timestamp: new Date() }
      });

      await this.recordConsent({
        userId: request.userId,
        purpose: ConsentPurpose.THIRD_PARTY,
        status: ConsentStatus.DENIED,
        legalBasis: LegalBasis.CONSENT,
        regulation: PrivacyRegulation.CCPA,
        source: { type: 'API', timestamp: new Date() }
      });
    }

    request.status = DSARStatus.COMPLETED;
    request.completedAt = new Date();
    request.auditLog.push({
      timestamp: new Date(),
      action: 'OPT_OUT_PROCESSED',
      actor: 'system',
      details: 'Do Not Sell/Share preference recorded and propagated'
    });

    logger.info('Do Not Sell request processed', { requestId: request.id, userId: request.userId });
  }

  /**
   * Process Restriction Request
   */
  private async processRestrictionRequest(request: DSARRequest): Promise<void> {
    const userConsent = this.userConsents.get(request.userId);
    
    if (userConsent) {
      // Restrict all non-essential processing
      for (const purpose of Object.values(ConsentPurpose)) {
        if (!this.settings.requiredPurposes.includes(purpose)) {
          await this.recordConsent({
            userId: request.userId,
            purpose,
            status: ConsentStatus.DENIED,
            legalBasis: LegalBasis.CONSENT,
            regulation: request.regulation,
            source: { type: 'API', timestamp: new Date() }
          });
        }
      }
    }

    request.status = DSARStatus.COMPLETED;
    request.completedAt = new Date();
    request.auditLog.push({
      timestamp: new Date(),
      action: 'RESTRICTION_APPLIED',
      actor: 'system',
      details: 'Processing restricted to essential purposes only'
    });

    logger.info('Restriction request completed', { requestId: request.id });
  }

  /**
   * Get DSAR request status
   */
  getDSAR(requestId: string): DSARRequest | null {
    return this.dsarRequests.get(requestId) || null;
  }

  /**
   * List DSAR requests for a user
   */
  listUserDSARs(userId: string): DSARRequest[] {
    return Array.from(this.dsarRequests.values())
      .filter(r => r.userId === userId)
      .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
  }

  /**
   * Get privacy compliance dashboard data
   */
  getComplianceDashboard(): {
    totalUsers: number;
    consentsByStatus: Record<ConsentStatus, number>;
    consentsByPurpose: Record<ConsentPurpose, number>;
    dsarsByType: Record<DSARType, number>;
    dsarsByStatus: Record<DSARStatus, number>;
    averageResponseTime: number;
    pendingDSARs: number;
    overdueDSARs: number;
  } {
    const consentsByStatus = {} as Record<ConsentStatus, number>;
    const consentsByPurpose = {} as Record<ConsentPurpose, number>;
    const dsarsByType = {} as Record<DSARType, number>;
    const dsarsByStatus = {} as Record<DSARStatus, number>;
    
    let totalResponseTime = 0;
    let completedDSARs = 0;
    let pendingDSARs = 0;
    let overdueDSARs = 0;
    const now = new Date();

    // Aggregate consent data
    for (const userConsent of this.userConsents.values()) {
      for (const [purpose, record] of userConsent.consents) {
        consentsByStatus[record.status] = (consentsByStatus[record.status] || 0) + 1;
        consentsByPurpose[purpose] = (consentsByPurpose[purpose] || 0) + 1;
      }
    }

    // Aggregate DSAR data
    for (const dsar of this.dsarRequests.values()) {
      dsarsByType[dsar.type] = (dsarsByType[dsar.type] || 0) + 1;
      dsarsByStatus[dsar.status] = (dsarsByStatus[dsar.status] || 0) + 1;

      if (dsar.status === DSARStatus.COMPLETED && dsar.completedAt) {
        totalResponseTime += dsar.completedAt.getTime() - dsar.submittedAt.getTime();
        completedDSARs++;
      }

      if (dsar.status !== DSARStatus.COMPLETED && dsar.status !== DSARStatus.REJECTED) {
        pendingDSARs++;
        if (dsar.deadline < now && !dsar.extendedDeadline) {
          overdueDSARs++;
        } else if (dsar.extendedDeadline && dsar.extendedDeadline < now) {
          overdueDSARs++;
        }
      }
    }

    return {
      totalUsers: this.userConsents.size,
      consentsByStatus,
      consentsByPurpose,
      dsarsByType,
      dsarsByStatus,
      averageResponseTime: completedDSARs > 0 
        ? Math.round(totalResponseTime / completedDSARs / (24 * 60 * 60 * 1000)) 
        : 0,
      pendingDSARs,
      overdueDSARs
    };
  }

  /**
   * Generate TCF 2.0 consent string
   */
  generateTCFString(userId: string): string | null {
    const userConsent = this.userConsents.get(userId);
    if (!userConsent) return null;

    // Simplified TCF string generation (in production, use official TCF library)
    const tcfData = {
      version: 2,
      created: Math.floor(userConsent.lastUpdated.getTime() / 100),
      lastUpdated: Math.floor(userConsent.lastUpdated.getTime() / 100),
      cmpId: 1,
      cmpVersion: 1,
      consentScreen: 1,
      consentLanguage: 'EN',
      vendorListVersion: 100,
      purposeConsents: Array.from(userConsent.consents.entries())
        .filter(([_, r]) => r.status === ConsentStatus.GRANTED)
        .map(([p, _]) => p)
    };

    // In production, properly encode to TCF 2.0 format
    return Buffer.from(JSON.stringify(tcfData)).toString('base64');
  }

  /**
   * Generate US Privacy String (CCPA)
   */
  generateUSPString(userId: string): string {
    const userConsent = this.userConsents.get(userId);
    
    // USP String format: 1YNN
    // Position 1: Version (always 1)
    // Position 2: Notice Given (Y/N/-)
    // Position 3: Opt-Out Sale (Y/N/-)
    // Position 4: LSPA Coverage (Y/N/-)
    
    if (!userConsent) return '1---';

    const noticeGiven = 'Y';
    const optOutSale = userConsent.doNotSell ? 'Y' : 'N';
    const lspaCovered = 'N';

    return `1${noticeGiven}${optOutSale}${lspaCovered}`;
  }

  // ============================================================================
  // Private Methods
  // ============================================================================

  private detectRegulation(ipAddress?: string): PrivacyRegulation {
    // In production, use IP geolocation service
    // This is a simplified example
    if (!ipAddress) return PrivacyRegulation.GLOBAL;

    // Mock geolocation based on IP pattern
    if (ipAddress.startsWith('10.')) return PrivacyRegulation.CCPA; // Mock California
    if (ipAddress.startsWith('172.')) return PrivacyRegulation.GDPR; // Mock EU
    
    return PrivacyRegulation.GLOBAL;
  }

  private startConsentSignalProcessor(): void {
    // Process consent signals every 5 seconds
    setInterval(() => {
      while (this.consentSignalQueue.length > 0) {
        const signal = this.consentSignalQueue.shift()!;
        this.propagateConsentSignal(signal);
      }
    }, 5000);
  }

  private propagateConsentSignal(signal: ConsentSignal): void {
    // In production, this would:
    // 1. Update downstream systems
    // 2. Send to CDPs
    // 3. Update ad networks
    // 4. Sync with DMPs
    logger.debug('Consent signal propagated', {
      userId: signal.userId,
      purpose: signal.purpose,
      status: signal.status
    });
  }

  private initializeSampleData(): void {
    // Create sample user consents
    for (let i = 0; i < 50; i++) {
      const userId = `user_${i}`;
      const regulation = i % 3 === 0 ? PrivacyRegulation.GDPR : 
                        i % 3 === 1 ? PrivacyRegulation.CCPA : 
                        PrivacyRegulation.GLOBAL;

      this.userConsents.set(userId, {
        userId,
        consents: new Map([
          [ConsentPurpose.ESSENTIAL, this.createSampleConsent(userId, ConsentPurpose.ESSENTIAL, ConsentStatus.GRANTED, regulation)],
          [ConsentPurpose.ANALYTICS, this.createSampleConsent(userId, ConsentPurpose.ANALYTICS, Math.random() > 0.3 ? ConsentStatus.GRANTED : ConsentStatus.DENIED, regulation)],
          [ConsentPurpose.ADVERTISING, this.createSampleConsent(userId, ConsentPurpose.ADVERTISING, Math.random() > 0.5 ? ConsentStatus.GRANTED : ConsentStatus.DENIED, regulation)],
          [ConsentPurpose.PERSONALIZATION, this.createSampleConsent(userId, ConsentPurpose.PERSONALIZATION, Math.random() > 0.4 ? ConsentStatus.GRANTED : ConsentStatus.DENIED, regulation)]
        ]),
        linkedDevices: [`device_${i}_1`, `device_${i}_2`],
        jurisdiction: regulation,
        lastUpdated: new Date(Date.now() - Math.random() * 30 * 24 * 60 * 60 * 1000),
        globalOptOut: false,
        doNotSell: regulation === PrivacyRegulation.CCPA && Math.random() > 0.7,
        limitUseOfSensitiveData: false
      });
    }

    // Create sample DSAR requests
    const dsarTypes = Object.values(DSARType);
    for (let i = 0; i < 10; i++) {
      const userId = `user_${i}`;
      const type = dsarTypes[i % dsarTypes.length];
      const daysAgo = Math.floor(Math.random() * 60);

      const request: DSARRequest = {
        id: uuidv4(),
        userId,
        type,
        status: i < 7 ? DSARStatus.COMPLETED : DSARStatus.IN_PROGRESS,
        regulation: i % 2 === 0 ? PrivacyRegulation.GDPR : PrivacyRegulation.CCPA,
        submittedAt: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000),
        verifiedAt: new Date(Date.now() - (daysAgo - 1) * 24 * 60 * 60 * 1000),
        completedAt: i < 7 ? new Date(Date.now() - (daysAgo - 10) * 24 * 60 * 60 * 1000) : undefined,
        deadline: new Date(Date.now() - (daysAgo - 30) * 24 * 60 * 60 * 1000),
        verificationMethod: 'EMAIL',
        auditLog: [{
          timestamp: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000),
          action: 'REQUEST_RECEIVED',
          actor: 'system',
          details: 'Request received and logged'
        }],
        metadata: {}
      };

      this.dsarRequests.set(request.id, request);
    }

    logger.info('Sample privacy data initialized', {
      users: this.userConsents.size,
      dsarRequests: this.dsarRequests.size
    });
  }

  private createSampleConsent(
    userId: string,
    purpose: ConsentPurpose,
    status: ConsentStatus,
    regulation: PrivacyRegulation
  ): ConsentRecord {
    return {
      id: uuidv4(),
      userId,
      purpose,
      status,
      legalBasis: LegalBasis.CONSENT,
      regulation,
      version: 1,
      timestamp: new Date(Date.now() - Math.random() * 90 * 24 * 60 * 60 * 1000),
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      source: { type: 'BANNER', bannerVersion: '2.0', timestamp: new Date() },
      metadata: {}
    };
  }
}

// Singleton instance
export const privacyService = new PrivacyService();
