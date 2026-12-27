import { describe, expect, it } from 'vitest';
import { orchestrateScan } from '../../src/scanners';
import type { AiGateway } from '../../src/services/ai';
import { MODELS } from '../../src/services/ai';
import type { ScanTier } from '../../src/types';
import { campaignInputSchema } from '../../src/validators/campaignInput';
import { goodCampaign } from '../fixtures/campaigns';
import { completion } from '../support/revisionPackCases';

const input = campaignInputSchema.parse(goodCampaign);
const UNCHECKED_NOTE = 'Not checked in this scan: Privacy Policy, Terms of Service.';

function gatewayReturning(tiers: ScanTier[]): AiGateway {
  const remaining = [...tiers];
  return { complete: async () => {
    const tier = remaining.shift() ?? 'GREEN';
    return completion({ tier, rationale: 'Synthetic.', issues: tier === 'GREEN' ? [] : ['Synthetic issue'], suggestions: [] });
  } };
}

function quickScan(tiers: ScanTier[] = []) {
  return orchestrateScan(input, { RULES_VERSION: 'synthetic' }, gatewayReturning(tiers), true, 'quick', MODELS.standard);
}

describe('Quick scan verdict', () => {
  it('is GREEN when every checked field passes, and names what was not checked', async () => {
    const result = await quickScan();
    expect(result.overallTier).toBe('GREEN');
    expect(result.warnings).toEqual([]);
    expect(result.overallSummary).toContain(UNCHECKED_NOTE);
  });

  it('keeps unchecked fields in the report, marked as not checked', async () => {
    const result = await quickScan();
    expect(result.fieldResults).toHaveLength(10);
    expect(result.fieldResults.filter((field) => field.notChecked).map((field) => field.field))
      .toEqual(['privacyPolicy', 'termsOfService']);
  });

  it('is YELLOW with one real warning, counting only that warning', async () => {
    const result = await quickScan(['YELLOW']);
    expect(result.overallTier).toBe('YELLOW');
    expect(result.warnings).toHaveLength(1);
    expect(result.overallSummary).toMatch(/^1 warning\(s\) found\./);
    expect(result.overallSummary).toContain(UNCHECKED_NOTE);
  });

  it('is still RED with three real warnings or one critical finding', async () => {
    expect((await quickScan(['YELLOW', 'YELLOW', 'YELLOW'])).overallTier).toBe('RED');
    expect((await quickScan(['RED'])).overallTier).toBe('RED');
  });

  it.each([['campaignDescription', 0], ['sampleMessages', 1]])(
    'is not GREEN when the AI passes %s but still lists an issue', async (field, call) => {
      let calls = 0;
      const gateway: AiGateway = { complete: async () => completion({
        tier: 'GREEN', rationale: 'Synthetic.', issues: calls++ === call ? ['Check the consent text.'] : [], suggestions: [],
      }) };
      const result = await orchestrateScan(input, { RULES_VERSION: 'synthetic' }, gateway, true, 'quick', MODELS.standard);
      expect(result.overallTier).toBe('YELLOW');
      expect(result.fieldResults).toContainEqual(expect.objectContaining({ field, tier: 'YELLOW' }));
      expect(result.warnings).toHaveLength(1);
    });

  it.each(['https://example.com/spring-sale', 'www.example.com/spring-sale', 'example.com/spring-sale'])(
    'is YELLOW when the sample link %s is not declared', async (link) => {
      const undeclared = campaignInputSchema.parse({
        ...goodCampaign, embeddedLinks: false,
        sampleMessages: [`ExampleCo: Shop now at ${link}. Reply STOP to unsubscribe.`, 'ExampleCo: Reply HELP for help.'],
      });
      const result = await orchestrateScan(undeclared, { RULES_VERSION: 'synthetic' }, gatewayReturning([]), true, 'quick', MODELS.standard);
      expect(result.overallTier).toBe('YELLOW');
      expect(result.warnings).toHaveLength(1);
    });

  it('still counts missing policy URLs as warnings in a Full scan', async () => {
    const withoutPolicies = campaignInputSchema.parse({ ...goodCampaign, privacyPolicyUrl: undefined, termsOfServiceUrl: undefined });
    const result = await orchestrateScan(withoutPolicies, { RULES_VERSION: 'synthetic' }, gatewayReturning([]), false, 'full', MODELS.standard);
    expect(result.overallTier).toBe('YELLOW');
    expect(result.warnings).toHaveLength(2);
    expect(result.fieldResults.some((field) => field.notChecked)).toBe(false);
    expect(result.overallSummary).not.toContain('Not checked in this scan');
  });
});
