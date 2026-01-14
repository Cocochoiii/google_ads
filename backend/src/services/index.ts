/**
 * Enterprise Services Index
 * 
 * Central export point for all Google-level services
 */

// A/B Testing & Experimentation
export { 
  ExperimentService, 
  experimentService,
  ExperimentType,
  ExperimentStatus,
  AttributionModel
} from './ab-testing/experiment-service';
export type { 
  Experiment, 
  Variant, 
  ExperimentResults,
  UserContext as ExperimentUserContext 
} from './ab-testing/experiment-service';

// Feature Flags
export { 
  FeatureFlagService, 
  featureFlagService,
  FlagType,
  FlagStatus
} from './feature-flags/feature-flag-service';
export type { 
  FeatureFlag, 
  EvaluationContext,
  EvaluationResult 
} from './feature-flags/feature-flag-service';

// Privacy & Compliance
export { 
  PrivacyService, 
  privacyService,
  PrivacyRegulation,
  ConsentPurpose,
  ConsentStatus,
  DSARType
} from './privacy/privacy-service';
export type { 
  ConsentRecord,
  UserConsent,
  DSARRequest 
} from './privacy/privacy-service';
