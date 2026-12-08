/**
 * Unit tests for the AI scanners with an injected fake AI gateway (issue #5).
 *
 * The fixture-replay suite (aiFixtureReplay.test.ts) pins real recorded
 * prompts and responses for one happy and one deficient case per scanner.
 * This suite covers the logic around the model call that replay does not:
 * verdict-to-result mapping, transport failure, deadline timeout, malformed
 * responses, retry recovery, model routing, and the policy pages' pre-AI
 * branches. No test reaches a real AI provider.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL, MODELS } from '../../src/services/ai';
import type { AiGateway } from '../../src/services/ai';
import type { FirecrawlResult } from '../../src/services/firecrawl';
import type { FieldResult, ScanRequest } from '../../src/types';
import { scanAffiliateMarketing } from '../../src/scanners/affiliateMarketing';
import { scanConsistency } from '../../src/scanners/consistency';
import { scanDescription } from '../../src/scanners/description';
import { scanOptIn } from '../../src/scanners/optIn';
import { scanPrivacyPolicy } from '../../src/scanners/privacyPolicy';
import { scanSampleMessages } from '../../src/scanners/sampleMessages';
import { scanShaft } from '../../src/scanners/shaft';
import { scanTermsOfService } from '../../src/scanners/termsOfService';
import {
  FakeAiGateway,
  aiContentResponse,
  aiTimeoutResponse,
  aiVerdictResponse,
} from '../support/fakeAiGateway';

const campaign: ScanRequest = {
  useCaseType: 'MARKETING',
  campaignDescription:
    'SyntheticCo sends weekly offers to shoppers who opt in on its checkout form.',
  sampleMessages: [
    'SyntheticCo: Save 10% this week. Reply STOP to unsubscribe.',
    'SyntheticCo: Your requested offer is ready. Reply HELP for help.',
  ],
  messageFlow: 'Shoppers tick an unchecked consent box at https://synthetic.example/checkout.',
  businessName: 'SyntheticCo',
  websiteUrl: 'https://synthetic.example',
  privacyPolicyUrl: 'https://synthetic.example/privacy',
  termsOfServiceUrl: 'https://synthetic.example/terms',
  optInKeywords: ['START'],
  optInMessage: 'SyntheticCo: You are subscribed. Reply STOP to opt out.',
  optOutKeywords: ['STOP'],
};

const privacyCrawl: FirecrawlResult = {
  success: true,
  statusCode: 200,
  content: 'SyntheticCo privacy policy text covering SMS consent records.',
};

const termsCrawl: FirecrawlResult = {
  success: true,
  statusCode: 200,
  content: 'SyntheticCo SMS terms text covering frequency, rates and STOP.',
};

type AiScanner = {
  readonly name: string;
  readonly field: string;
  readonly displayName: string;
  readonly evidence: FieldResult['evidence']['source'];
  /** Twilio code attached to RED issues; undefined when the scanner attaches none. */
  readonly redTwilioCode?: string;
  readonly suggestionIssue: string;
  /** Distinctive input text the scanner must forward to the model. */
  readonly promptIncludes: readonly string[];
  readonly run: (gateway: AiGateway, model?: string) => Promise<FieldResult>;
};

const aiScanners: readonly AiScanner[] = [
  {
    name: 'scanDescription',
    field: 'campaignDescription',
    displayName: 'Campaign Description',
    evidence: 'ai',
    redTwilioCode: '30886',
    suggestionIssue: 'Campaign description quality',
    promptIncludes: [campaign.campaignDescription, 'Business name: SyntheticCo'],
    run: (gateway, model = DEFAULT_MODEL) => scanDescription(campaign, gateway, model),
  },
  {
    name: 'scanSampleMessages',
    field: 'sampleMessages',
    displayName: 'Sample Messages',
    evidence: 'ai',
    redTwilioCode: '30893',
    suggestionIssue: 'Sample message quality',
    promptIncludes: [`1. "${campaign.sampleMessages[0]}"`, `2. "${campaign.sampleMessages[1]}"`],
    run: (gateway, model = DEFAULT_MODEL) => scanSampleMessages(campaign, gateway, model),
  },
  {
    name: 'scanOptIn',
    field: 'messageFlow',
    displayName: 'Opt-In / Consent Flow',
    evidence: 'ai',
    suggestionIssue: 'Opt-in compliance',
    promptIncludes: [campaign.messageFlow, 'Opt-in keywords: START', 'Website URL: https://synthetic.example'],
    run: (gateway, model = DEFAULT_MODEL) => scanOptIn(campaign, gateway, model),
  },
  {
    name: 'scanShaft',
    field: 'shaftContent',
    displayName: 'SHAFT Content Check',
    evidence: 'ai',
    redTwilioCode: '30883',
    suggestionIssue: 'SHAFT content',
    promptIncludes: [campaign.campaignDescription, `1. "${campaign.sampleMessages[0]}"`],
    run: (gateway, model = DEFAULT_MODEL) => scanShaft(campaign, gateway, model),
  },
  {
    name: 'scanAffiliateMarketing',
    field: 'affiliateMarketing',
    displayName: 'Affiliate Marketing Check',
    evidence: 'ai',
    suggestionIssue: 'Affiliate marketing',
    promptIncludes: [campaign.campaignDescription, campaign.messageFlow],
    run: (gateway, model = DEFAULT_MODEL) => scanAffiliateMarketing(campaign, gateway, model),
  },
  {
    name: 'scanConsistency',
    field: 'consistency',
    displayName: 'Cross-Field Consistency',
    evidence: 'ai',
    suggestionIssue: 'Cross-field consistency',
    promptIncludes: [campaign.campaignDescription, 'Opt-out keywords: STOP'],
    run: (gateway, model = DEFAULT_MODEL) => scanConsistency(campaign, gateway, model),
  },
  {
    name: 'scanPrivacyPolicy',
    field: 'privacyPolicy',
    displayName: 'Privacy Policy',
    evidence: 'ai+firecrawl',
    suggestionIssue: 'Privacy policy compliance',
    promptIncludes: [privacyCrawl.content, 'https://synthetic.example/privacy'],
    run: (gateway, model = DEFAULT_MODEL) => scanPrivacyPolicy(campaign, gateway, privacyCrawl, model),
  },
  {
    name: 'scanTermsOfService',
    field: 'termsOfService',
    displayName: 'Terms of Service',
    evidence: 'ai+firecrawl',
    suggestionIssue: 'Terms of service compliance',
    promptIncludes: [termsCrawl.content, 'https://synthetic.example/terms'],
    run: (gateway, model = DEFAULT_MODEL) => scanTermsOfService(campaign, gateway, termsCrawl, model),
  },
];

/** The inconclusive result every AI scanner returns when no valid verdict arrives. */
function expectInconclusiveFallback(result: FieldResult, scanner: AiScanner): void {
  expect(result.field).toBe(scanner.field);
  expect(result.displayName).toBe(scanner.displayName);
  expect(result.tier).toBe('YELLOW');
  expect(result.issues).toHaveLength(1);
  expect(result.issues[0]).toMatchObject({ severity: 'warning' });
  expect(result.issues[0]?.message).toMatch(/inconclusive/i);
  expect(result.suggestions).toEqual([]);
  expect(result.evidence.source).toBe(scanner.evidence);
}

describe.each(aiScanners)('$name with an injected fake AI gateway', (scanner) => {
  it('maps a RED verdict to critical issues, its Twilio code and fix suggestions', async () => {
    const gateway = new FakeAiGateway([
      aiVerdictResponse({
        tier: 'RED',
        issues: ['first synthetic problem', 'second synthetic problem'],
        suggestions: ['synthetic fix'],
        rationale: 'synthetic RED rationale',
      }),
    ]);

    const result = await scanner.run(gateway);

    expect(gateway.requests).toHaveLength(1);
    expect(result).toMatchObject({
      field: scanner.field,
      displayName: scanner.displayName,
      tier: 'RED',
      rationale: 'synthetic RED rationale',
      evidence: { source: scanner.evidence },
      suggestions: [{ issue: scanner.suggestionIssue, fix: 'synthetic fix' }],
    });
    expect(result.issues.map((issue) => issue.message)).toEqual([
      'first synthetic problem',
      'second synthetic problem',
    ]);
    for (const issue of result.issues) {
      expect(issue.severity).toBe('critical');
      expect(issue.twilioErrorCode).toBe(scanner.redTwilioCode);
    }
  });

  it('maps a YELLOW verdict to warnings without a Twilio code', async () => {
    const gateway = new FakeAiGateway([
      aiVerdictResponse({
        tier: 'YELLOW',
        issues: ['borderline synthetic problem'],
        suggestions: [],
        rationale: 'synthetic YELLOW rationale',
      }),
    ]);

    const result = await scanner.run(gateway);

    expect(result.tier).toBe('YELLOW');
    expect(result.rationale).toBe('synthetic YELLOW rationale');
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({ severity: 'warning', message: 'borderline synthetic problem' });
    expect(result.issues[0]?.twilioErrorCode ?? null).toBeNull();
    expect(result.suggestions).toEqual([]);
  });

  it('maps a GREEN verdict with no findings to a clean result', async () => {
    const gateway = new FakeAiGateway([
      aiVerdictResponse({ tier: 'GREEN', issues: [], suggestions: [], rationale: 'synthetic GREEN rationale' }),
    ]);

    const result = await scanner.run(gateway);

    expect(result).toMatchObject({
      field: scanner.field,
      tier: 'GREEN',
      rationale: 'synthetic GREEN rationale',
      issues: [],
      suggestions: [],
      evidence: { source: scanner.evidence },
    });
  });

  it('sends a system rule prompt and the campaign input to the selected model', async () => {
    const gateway = new FakeAiGateway([
      aiVerdictResponse({ tier: 'GREEN', issues: [], suggestions: [], rationale: 'ok' }),
    ]);

    await scanner.run(gateway);

    const request = gateway.requests[0];
    expect(request?.model).toBe(DEFAULT_MODEL);
    expect(request?.messages.map((message) => message.role)).toEqual(['system', 'user']);
    expect(request?.messages[0]?.content).toMatch(/Respond with ONLY valid JSON/);
    for (const fragment of scanner.promptIncludes) {
      expect(request?.messages[1]?.content).toContain(fragment);
    }
  });

  it('routes the premium model through its schema-constrained request', async () => {
    const gateway = new FakeAiGateway([
      aiVerdictResponse({ tier: 'GREEN', issues: [], suggestions: [], rationale: 'ok' }),
    ]);

    const result = await scanner.run(gateway, MODELS.premium);

    expect(result.tier).toBe('GREEN');
    expect(gateway.requests[0]?.model).toBe(MODELS.premium);
    expect(gateway.requests[0]?.response_format.type).toBe('json_schema');
  });

  it('falls back to an inconclusive YELLOW after the gateway fails on every attempt', async () => {
    const gateway = new FakeAiGateway([
      new Error('synthetic gateway outage'),
      { ok: false, status: 502, body: null },
    ]);

    const result = await scanner.run(gateway);

    expect(gateway.requests).toHaveLength(2);
    expectInconclusiveFallback(result, scanner);
  });

  it('falls back to an inconclusive YELLOW when the scan deadline times out the AI call', async () => {
    const gateway = new FakeAiGateway([aiTimeoutResponse, aiTimeoutResponse]);

    const result = await scanner.run(gateway);

    expect(gateway.requests).toHaveLength(2);
    expectInconclusiveFallback(result, scanner);
  });

  it.each([
    ['non-JSON content', aiContentResponse('Sure! The campaign looks GREEN to me.')],
    ['an out-of-schema tier', aiContentResponse('{"tier":"BLUE","issues":[],"suggestions":[],"rationale":"x"}')],
    ['missing required fields', aiContentResponse('{"tier":"GREEN"}')],
    ['a provider envelope without choices', { ok: true, status: 200, body: { choices: [] } }],
  ] as const)('falls back to an inconclusive YELLOW on %s', async (_label, malformed) => {
    const gateway = new FakeAiGateway([malformed, malformed]);

    const result = await scanner.run(gateway);

    expect(gateway.requests).toHaveLength(2);
    expectInconclusiveFallback(result, scanner);
  });

  it('recovers when the retry returns a valid verdict after a malformed one', async () => {
    const gateway = new FakeAiGateway([
      aiContentResponse('not json'),
      aiVerdictResponse({ tier: 'RED', issues: ['retry finding'], suggestions: [], rationale: 'retry verdict' }),
    ]);

    const result = await scanner.run(gateway);

    expect(gateway.requests).toHaveLength(2);
    expect(result.tier).toBe('RED');
    expect(result.rationale).toBe('retry verdict');
    expect(result.issues.map((issue) => issue.message)).toEqual(['retry finding']);
  });
});

type PolicyScanner = {
  readonly name: string;
  readonly field: string;
  readonly urlKey: 'privacyPolicyUrl' | 'termsOfServiceUrl';
  readonly run: (input: ScanRequest, gateway: AiGateway, crawl: FirecrawlResult | undefined) => Promise<FieldResult>;
};

const policyScanners: readonly PolicyScanner[] = [
  {
    name: 'scanPrivacyPolicy',
    field: 'privacyPolicy',
    urlKey: 'privacyPolicyUrl',
    run: (input, gateway, crawl) => scanPrivacyPolicy(input, gateway, crawl, DEFAULT_MODEL),
  },
  {
    name: 'scanTermsOfService',
    field: 'termsOfService',
    urlKey: 'termsOfServiceUrl',
    run: (input, gateway, crawl) => scanTermsOfService(input, gateway, crawl, DEFAULT_MODEL),
  },
];

describe.each(policyScanners)('$name before the AI call', (scanner) => {
  it('returns YELLOW without calling the AI when no URL is provided', async () => {
    const gateway = new FakeAiGateway([]);
    const { [scanner.urlKey]: _omitted, ...withoutUrl } = campaign;

    const result = await scanner.run(withoutUrl, gateway, undefined);

    expect(gateway.requests).toHaveLength(0);
    expect(result).toMatchObject({ field: scanner.field, tier: 'YELLOW', evidence: { source: 'firecrawl' } });
  });

  it('returns RED without calling the AI when the page is a 404', async () => {
    const gateway = new FakeAiGateway([]);

    const result = await scanner.run(campaign, gateway, {
      success: false,
      statusCode: 404,
      content: '',
      error: 'Not Found',
    });

    expect(gateway.requests).toHaveLength(0);
    expect(result).toMatchObject({ field: scanner.field, tier: 'RED', evidence: { source: 'firecrawl' } });
    expect(result.issues[0]).toMatchObject({ severity: 'critical' });
  });

  it.each([
    ['a failed crawl', { success: false, statusCode: 500, content: '', error: 'synthetic crawl failure' }],
    ['no crawl result', undefined],
  ] as const)('returns YELLOW without calling the AI after %s', async (_label, crawl) => {
    const gateway = new FakeAiGateway([]);

    const result = await scanner.run(campaign, gateway, crawl);

    expect(gateway.requests).toHaveLength(0);
    expect(result).toMatchObject({ field: scanner.field, tier: 'YELLOW', evidence: { source: 'firecrawl' } });
    expect(result.issues[0]).toMatchObject({ severity: 'warning' });
  });
});
