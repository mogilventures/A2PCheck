import type { RevisionPack } from './services/revisionPack';

export type ScanTier = 'RED' | 'YELLOW' | 'GREEN';

export interface ScanRequest {
  useCaseType: string;
  campaignDescription: string;
  sampleMessages: string[];
  messageFlow: string;
  businessName?: string;
  privacyPolicyUrl?: string;
  websiteUrl?: string;
  termsOfServiceUrl?: string;
  optInKeywords?: string[];
  optOutKeywords?: string[];
  helpKeywords?: string[];
  optInMessage?: string;
  optOutMessage?: string;
  helpMessage?: string;
  embeddedLinks?: boolean;
  embeddedPhoneNumbers?: boolean;
  ageGatedContent?: boolean;
  directLending?: boolean;
  numberPool?: boolean;
}

export interface FieldIssue {
  severity: 'critical' | 'warning' | 'info';
  message: string;
  twilioErrorCode?: string | null;
}

export interface FixSuggestion {
  issue: string;
  fix: string;
  example?: string;
}

export interface FieldResult {
  field: string;
  displayName: string;
  tier: ScanTier;
  rationale: string;
  issues: FieldIssue[];
  suggestions: FixSuggestion[];
  evidence: {
    source: 'deterministic' | 'ai' | 'firecrawl' | 'ai+firecrawl';
  };
}

export interface CriticalIssue {
  severity: 'critical';
  message: string;
  twilioErrorCode: string | null;
}

export interface Warning {
  severity: 'warning';
  message: string;
}

export interface ScanMetadata {
  scanDurationMs: number;
  fieldsAnalyzed: number;
  aiModel: string;
  urlsCrawled: string[];
  quickScan?: boolean;
  partial?: boolean;
}

export interface ScanResponse {
  scanId: string;
  timestamp: string;
  rulesVersion: string;
  overallTier: ScanTier;
  overallSummary: string;
  criticalIssues: CriticalIssue[];
  warnings: Warning[];
  fieldResults: FieldResult[];
  metadata: ScanMetadata;
  /** Only Full scans carry pack status; exact replacements always require human review. */
  revisionPack?: RevisionPack;
}

export interface ErrorDetail {
  field?: string;
  issue: string;
}

export interface ErrorResponse {
  error: {
    code: 'VALIDATION_ERROR' | 'RATE_LIMITED' | 'INTERNAL_ERROR' | 'TIMEOUT';
    message: string;
    details?: ErrorDetail[];
    retryAfterSeconds?: number;
    traceId: string;
  };
}

export interface Env {
  CF_AIG_TOKEN: string;
  AI_GATEWAY_URL: string;
  RATE_LIMIT: KVNamespace;
  FIRECRAWL_API_KEY: string;
  /**
   * Comma-separated browser origins allowed by CORS (`*` echoes any origin).
   * Unset or empty disables CORS (fails closed) instead of crashing; see #1.
   */
  ALLOWED_ORIGINS?: string;
  RULES_VERSION: string;
  /**
   * Optional shared secret that gates the `X-AI-Tier: premium` upgrade.
   * Callers must send `Authorization: Bearer <PREMIUM_API_KEY>` together
   * with `X-AI-Tier: premium`; otherwise the request silently falls back
   * to the standard model. Leaving this unset disables the premium tier
   * for every caller, which is the safe default for OSS deployments.
   */
  PREMIUM_API_KEY?: string;
}

export interface CallerContext {
  ip: string;
}
