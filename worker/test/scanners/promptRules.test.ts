import { describe, expect, it } from 'vitest';
import { scanOptIn } from '../../src/scanners/optIn';
import { scanPrivacyPolicy } from '../../src/scanners/privacyPolicy';
import { DEFAULT_MODEL } from '../../src/services/ai';
import { goodCampaign } from '../fixtures/campaigns';
import { FakeAiGateway, aiVerdictResponse } from '../support/fakeAiGateway';

describe('scanner prompt and missing-policy rules', () => {
  it('allows properly disclosed keyword text-to-join (30978) and checks bundled consent (30913) in scanOptIn prompt', async () => {
    const gateway = new FakeAiGateway([
      aiVerdictResponse({ tier: 'GREEN', issues: [], suggestions: [], rationale: 'ok' }),
    ]);

    await scanOptIn(goodCampaign, gateway, DEFAULT_MODEL);

    const systemPrompt = gateway.requests[0]?.messages[0]?.content ?? '';
    expect(systemPrompt).not.toMatch(/cannot happen via SMS itself/i);
    expect(systemPrompt).toMatch(/30978/);
    expect(systemPrompt).toMatch(/30913/);
    expect(systemPrompt).toMatch(/separate marketing consent/i);
  });

  it('checks Twilio 30932 SMS no-sharing statement in scanPrivacyPolicy prompt', async () => {
    const gateway = new FakeAiGateway([
      aiVerdictResponse({ tier: 'GREEN', issues: [], suggestions: [], rationale: 'ok' }),
    ]);

    await scanPrivacyPolicy(
      goodCampaign,
      gateway,
      { success: true, statusCode: 200, content: 'Synthetic privacy policy text.' },
      DEFAULT_MODEL,
    );

    const systemPrompt = gateway.requests[0]?.messages[0]?.content ?? '';
    expect(systemPrompt).toMatch(/30932/);
    expect(systemPrompt).toMatch(/third parties or affiliates for marketing or promotional purposes/i);
  });

  it('cites Twilio 30933 instead of calling a privacy policy URL not strictly required, while keeping YELLOW', async () => {
    const gateway = new FakeAiGateway([]);
    const { privacyPolicyUrl: _omitted, ...withoutPrivacy } = goodCampaign;

    const result = await scanPrivacyPolicy(withoutPrivacy, gateway, undefined, DEFAULT_MODEL);

    expect(gateway.requests).toHaveLength(0);
    expect(result.tier).toBe('YELLOW');
    expect(result.rationale).not.toMatch(/not strictly required/i);
    expect(result.rationale).toMatch(/30933/);
    expect(result.issues[0]?.message).toBe('No privacy policy URL provided');
  });
});
