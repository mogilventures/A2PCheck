import { describe, expect, it } from 'vitest';
import { orchestrateScan } from '../../src/scanners';
import type { AiGateway } from '../../src/services/ai';
import { MODELS } from '../../src/services/ai';
import { createFirecrawlCrawler } from '../../src/services/firecrawl';
import type { FieldResult, ScanResponse } from '../../src/types';
import { campaignInputSchema } from '../../src/validators/campaignInput';
import { goodCampaign } from '../fixtures/campaigns';
import { completion } from '../support/revisionPackCases';

const input = campaignInputSchema.parse(goodCampaign);
const shortenedLink = campaignInputSchema.parse({
  ...goodCampaign,
  sampleMessages: ['ExampleCo: Save today at bit.ly/abc123. Reply STOP to unsubscribe.', 'ExampleCo: Reply HELP for help.'],
});
const config = { RULES_VERSION: 'synthetic' };
const AI_FIELDS = ['campaignDescription', 'sampleMessages', 'messageFlow', 'shaftContent', 'affiliateMarketing'];

const passing: AiGateway = { complete: async () => completion({ tier: 'GREEN', rationale: 'Synthetic.', issues: [], suggestions: [] }) };
const unusable: AiGateway = { complete: async () => completion({ missing: 'required fields' }) };

function failingFor(systemPromptFragment: string, tier: 'GREEN' | 'RED' = 'GREEN'): AiGateway {
  return { complete: async (request) => request.messages[0].content.includes(systemPromptFragment)
    ? { ok: false, status: 502, body: null }
    : completion({ tier, rationale: 'Synthetic.', issues: tier === 'RED' ? ['Synthetic issue'] : [], suggestions: [] }) };
}

function quickScan(gateway: AiGateway, campaign = input, signal?: AbortSignal): Promise<ScanResponse> {
  return orchestrateScan(campaign, config, gateway, true, 'quick', MODELS.standard, { signal });
}

function fieldOf(result: ScanResponse, field: string): FieldResult | undefined {
  return result.fieldResults.find((entry) => entry.field === field);
}

function incompleteFields(result: ScanResponse): string[] {
  return result.fieldResults.filter((entry) => entry.incomplete).map((entry) => entry.field);
}

describe('Checks that did not finish', () => {
  it('marks nothing when every check finishes', async () => {
    expect(incompleteFields(await quickScan(passing))).toEqual([]);
  });

  it('marks cancelled checks and keeps them YELLOW in the verdict', async () => {
    const cancelled = new AbortController();
    cancelled.abort();
    const result = await quickScan(passing, input, cancelled.signal);
    expect(incompleteFields(result).sort()).toEqual([...AI_FIELDS].sort());
    expect(result.fieldResults.filter((entry) => entry.incomplete).every((entry) => entry.tier === 'YELLOW')).toBe(true);
    expect(result.overallTier).toBe('RED');
    expect(result.metadata.partial).toBe(true);
  });

  it('marks inconclusive AI answers even though the scan is not partial', async () => {
    const result = await quickScan(unusable);
    expect(incompleteFields(result).sort()).toEqual([...AI_FIELDS].sort());
    expect(result.metadata.partial).toBeUndefined();
  });

  it('marks only the check that failed and still counts it as a warning', async () => {
    const result = await quickScan(failingFor('Analyze campaign descriptions'));
    expect(incompleteFields(result)).toEqual(['campaignDescription']);
    expect(result.overallTier).toBe('YELLOW');
    expect(result.warnings).toHaveLength(1);
  });

  it('keeps the marker when a deterministic RED replaces an unfinished sample message check', async () => {
    const result = await quickScan(failingFor('Analyze sample messages'), shortenedLink);
    expect(fieldOf(result, 'sampleMessages')).toMatchObject({
      tier: 'RED', incomplete: true, evidence: { source: 'deterministic' },
      issues: [expect.objectContaining({ twilioErrorCode: '30892' })],
    });
  });

  it('does not mark a deterministic RED when the AI check of the same field finished', async () => {
    const result = await quickScan(passing, shortenedLink);
    expect(fieldOf(result, 'sampleMessages')).toMatchObject({ tier: 'RED' });
    expect(fieldOf(result, 'sampleMessages')).not.toHaveProperty('incomplete');
  });

  it('marks policy pages that could not be read in a Full scan', async () => {
    const result = await orchestrateScan(input, config, passing, false, 'full', MODELS.standard, {
      crawler: { scrape: async () => ({ success: false, statusCode: 500, content: '', error: 'synthetic' }) },
    });
    expect(incompleteFields(result).sort()).toEqual(['privacyPolicy', 'termsOfService']);
  });

  it.each([
    ['no markdown', {}],
    ['blank markdown', { markdown: ' \n ' }],
  ])('marks policy pages that came back with %s', async (_label, data) => {
    const crawler = createFirecrawlCrawler('synthetic-key', async () => Response.json({ success: true, data }));
    const result = await orchestrateScan(input, config, passing, false, 'full', MODELS.standard, { crawler });
    expect(incompleteFields(result).sort()).toEqual(['privacyPolicy', 'termsOfService']);
    expect(fieldOf(result, 'privacyPolicy')).toMatchObject({ tier: 'YELLOW', evidence: { source: 'firecrawl' } });
  });

  it.each([
    [404, { tier: 'RED' }, []],
    [403, { tier: 'YELLOW', incomplete: true }, ['privacyPolicy', 'termsOfService']],
    [503, { tier: 'YELLOW', incomplete: true }, ['privacyPolicy', 'termsOfService']],
  ])('does not judge a policy page that returned HTTP %i as if it were the policy', async (statusCode, expected, incomplete) => {
    const pageText = 'Synthetic error page text';
    const requests: string[] = [];
    const systemPrompts: string[] = [];
    const gateway: AiGateway = { complete: async (request) => {
      requests.push(request.messages[1].content);
      systemPrompts.push(request.messages[0].content);
      return passing.complete(request);
    } };
    const crawler = createFirecrawlCrawler('synthetic-key', async () => Response.json({
      success: true, data: { markdown: pageText, metadata: { statusCode } },
    }));
    const result = await orchestrateScan(input, config, gateway, false, 'full', MODELS.standard, { crawler });
    expect(fieldOf(result, 'privacyPolicy')).toMatchObject({ ...expected, evidence: { source: 'firecrawl' } });
    expect(fieldOf(result, 'termsOfService')).toMatchObject({ ...expected, evidence: { source: 'firecrawl' } });
    expect(incompleteFields(result).sort()).toEqual(incomplete);
    expect(requests.some((content) => content.includes(pageText))).toBe(false);
    expect(systemPrompts).toHaveLength(6);
    expect(systemPrompts.some((prompt) => /Analyze (a privacy policy|terms of service)/.test(prompt))).toBe(false);
  });

  it('does not send the marker to revision pack synthesis', async () => {
    const synthesisPayloads: string[] = [];
    const gateway: AiGateway = { complete: async (request) => {
      if (request.max_tokens === 4096) synthesisPayloads.push(request.messages[1].content);
      return failingFor('Analyze campaign descriptions').complete(request);
    } };
    const result = await orchestrateScan(input, config, gateway, false, 'full', MODELS.premium, {
      crawler: { scrape: async () => ({ success: true, statusCode: 200, content: 'Synthetic messaging policy.' }) },
    });
    expect(incompleteFields(result)).toEqual(['campaignDescription']);
    expect(synthesisPayloads).toHaveLength(1);
    expect(synthesisPayloads[0]).toContain('"field":"campaignDescription"');
    expect(synthesisPayloads[0]).not.toContain('incomplete');
  });
});
