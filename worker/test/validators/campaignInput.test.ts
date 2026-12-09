import { describe, expect, it } from 'vitest';
import { campaignInputSchema } from '../../src/validators/campaignInput';
import { goodCampaign } from '../fixtures/campaigns';

// GHSA-mrhx-c7xc-m3w5: an oversized array of invalid elements must be rejected by its
// length cap before element validation, not by allocating one issue per element.
const oversized = Array<number>(100_000).fill(1);

describe('campaign input array bounds', () => {
  it('accepts the documented keyword lists', () => {
    expect(campaignInputSchema.safeParse(goodCampaign).success).toBe(true);
    const fifty = Array.from({ length: 50 }, (_, index) => `KEYWORD${index}`);
    expect(campaignInputSchema.safeParse({ ...goodCampaign, optInKeywords: fifty }).success).toBe(true);
  });

  it.each(['sampleMessages', 'optInKeywords', 'optOutKeywords', 'helpKeywords'] as const)(
    'rejects an oversized %s with a single length issue', (field) => {
      const result = campaignInputSchema.safeParse({ ...goodCampaign, [field]: oversized });
      expect(result.success).toBe(false);
      expect(result.error?.issues).toHaveLength(1);
      expect(result.error?.issues[0]).toMatchObject({ code: 'too_big', path: [field] });
    },
  );

  it('rejects 51 keywords with a readable message', () => {
    const result = campaignInputSchema.safeParse({ ...goodCampaign, helpKeywords: Array(51).fill('HELP') });
    expect(result.error?.issues.map((issue) => issue.message)).toEqual(['Maximum 50 keywords']);
  });
});
