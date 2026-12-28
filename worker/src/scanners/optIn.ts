import type { ScanRequest, FieldResult } from '../types';
import { runAiAnalysis, aiResultSchema } from '../services/ai';
import type { AiGateway, AiResult } from '../services/ai';

export async function scanOptIn(
  input: ScanRequest,
  gateway: AiGateway,
  model: string
): Promise<FieldResult> {
  const result = await runAiAnalysis<AiResult>(
    gateway,
    [
      {
        role: 'system',
        content: `You are an A2P 10DLC campaign compliance expert. Analyze opt-in/consent flow for compliance.

RULES (from Twilio/TCR guidelines):
- Opt-in must be EXPLICIT — users must affirmatively consent to receive messages
- Consent checkboxes on forms MUST be optional (not a condition of purchase) and unchecked by default; pre-checked or required boxes are not acceptable, and optional boxes are compliant
- Valid opt-in methods: website form, paper form, IVR/phone menu, verbal script (non-marketing), point-of-sale, or keyword text-to-join when properly disclosed
- Keyword text-to-join (Twilio 30978) is valid when the message flow names the keyword, phone number, where people see the call-to-action with disclosure, and a public link or hosted screenshot; a keyword opt-in missing the CTA location or a public link/screenshot of the sign-up instructions (e.g., "People text YES to subscribe") is RED
- Separate marketing consent (Twilio 30913): a single checkbox or statement bundling BOTH promotional/marketing texts AND non-marketing texts (such as "reminders and offers"), or a non-marketing campaign whose consent asks users to agree to offers/promotions, is RED. Two separate independent unchecked checkboxes (one for non-marketing, one for marketing), a standalone marketing-only opt-in for a MARKETING campaign, or negative wording like "we never send promotions" is NOT bundled
- The message flow must clearly describe HOW users opt in, what messages they will receive, frequency (concrete like "one text per week" or "message frequency varies"), and how consent is recorded/verifiable
- Check the entire disclosure and confirmation message before reporting omissions. Never claim a detail is missing when it is explicitly supplied inside quoted disclosure text.
- Judge the described initial consent method. Configured management or re-subscription keywords (such as START) do not make a website-form opt-in a keyword opt-in and do not require keyword instructions.

Respond with ONLY valid JSON:
{"tier": "RED|YELLOW|GREEN", "issues": ["..."], "suggestions": ["..."], "rationale": "..."}

- RED: Opt-in is not explicit, not described, uses pre-checked/implied consent, bundles marketing and non-marketing consent (Twilio 30913), or uses undocumented SMS keyword opt-in without CTA location/disclosure/proof (Twilio 30978)
- YELLOW: Valid opt-in method described, but genuinely missing a required element listed in RULES above
- GREEN: Flow clearly states a valid explicit consent method (such as an optional unchecked checkbox or properly disclosed text-to-join), message type, frequency, opt-out/HELP, and consent recording. Return GREEN with an empty issues array when all of these are present`,
      },
      {
        role: 'user',
        content: `Campaign use case: ${input.useCaseType}
Message flow / opt-in description: "${input.messageFlow}"
${input.optInKeywords?.length ? `Opt-in keywords: ${input.optInKeywords.join(', ')}` : 'No opt-in keywords provided'}
${input.optInMessage ? `Opt-in message: "${input.optInMessage}"` : 'No opt-in confirmation message provided'}
${input.websiteUrl ? `Website URL: ${input.websiteUrl}` : 'No website URL provided'}`,
      },
    ],
    aiResultSchema,
    model
  );

  if (!result) {
    return {
      field: 'messageFlow',
      displayName: 'Opt-In / Consent Flow',
      tier: 'YELLOW',
      incomplete: true,
      rationale: 'Analysis inconclusive — could not evaluate opt-in compliance.',
      issues: [{ severity: 'warning', message: 'AI analysis was inconclusive' }],
      suggestions: [],
      evidence: { source: 'ai' },
    };
  }

  return {
    field: 'messageFlow',
    displayName: 'Opt-In / Consent Flow',
    tier: result.tier,
    rationale: result.rationale,
    issues: result.issues.map((msg) => ({
      severity: result.tier === 'RED' ? 'critical' : 'warning',
      message: msg,
    })),
    suggestions: result.suggestions.map((fix) => ({
      issue: 'Opt-in compliance',
      fix,
    })),
    evidence: { source: 'ai' },
  };
}
