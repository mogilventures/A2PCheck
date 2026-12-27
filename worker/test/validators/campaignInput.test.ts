import { describe, expect, it } from 'vitest';
import { campaignInputSchema } from '../../src/validators/campaignInput';
import { goodCampaign } from '../fixtures/campaigns';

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

const linkFields = ['privacyPolicyUrl', 'websiteUrl', 'termsOfServiceUrl'] as const;

describe('campaign input links', () => {
  it.each(linkFields)('refuses a %s with a username or password, without repeating it', (field) => {
    for (const link of [
      'https://synthetic-user:synthetic-pass@example.com/policy',
      'https://synthetic-user@example.com/policy',
      'https://:synthetic-pass@example.com/policy',
      'http:synthetic-user:synthetic-pass@example.com',
    ]) {
      const result = campaignInputSchema.safeParse({ ...goodCampaign, [field]: link });
      expect(result.error?.issues).toMatchObject([{ path: [field], message: 'URL must not contain a username or password' }]);
      expect(JSON.stringify(result.error?.issues)).not.toContain('synthetic-');
    }
  });

  it.each(linkFields)('accepts a %s with an @ outside the login part', (field) => {
    for (const link of ['https://example.com/@brand/policy', 'https://example.com/policy?contact=help@example.com']) {
      expect(campaignInputSchema.safeParse({ ...goodCampaign, [field]: link }).success).toBe(true);
    }
  });

  it('reports a link that is not a URL as invalid only', () => {
    const result = campaignInputSchema.safeParse({ ...goodCampaign, websiteUrl: 'not a link' });
    expect(result.error?.issues.map((issue) => issue.message)).not.toContain('URL must not contain a username or password');
  });
});
