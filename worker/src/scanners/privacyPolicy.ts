import type { ScanRequest, FieldResult } from '../types';
import { runAiAnalysis, aiResultSchema } from '../services/ai';
import type { AiGateway, AiResult } from '../services/ai';
import type { FirecrawlResult } from '../services/firecrawl';

export function scanPrivacyPolicyQuick(): FieldResult {
  return {
    field: 'privacyPolicy',
    displayName: 'Privacy Policy',
    tier: 'YELLOW',
    notChecked: true,
    rationale: 'Quick scan does not verify external pages. Submit a full scan to analyze your privacy policy.',
    issues: [{ severity: 'info', message: 'Privacy policy not analyzed in quick scan mode' }],
    suggestions: [],
    evidence: { source: 'firecrawl' },
  };
}

export async function scanPrivacyPolicy(
  input: ScanRequest,
  gateway: AiGateway,
  crawlResult: FirecrawlResult | undefined,
  model: string
): Promise<FieldResult> {
  if (!input.privacyPolicyUrl) {
    return {
      field: 'privacyPolicy',
      displayName: 'Privacy Policy',
      tier: 'YELLOW',
      rationale: 'No privacy policy URL provided. Twilio requires a public privacy policy URL on A2P 10DLC campaigns (error 30933).',
      issues: [{ severity: 'warning', message: 'No privacy policy URL provided' }],
      suggestions: [
        {
          issue: 'Missing privacy policy URL',
          fix: 'Add a privacy policy URL that describes how you collect and use messaging data.',
        },
      ],
      evidence: { source: 'firecrawl' },
    };
  }

  if (!crawlResult || !crawlResult.success) {
    const statusCode = crawlResult?.statusCode ?? 0;
    if (statusCode === 404) {
      return {
        field: 'privacyPolicy',
        displayName: 'Privacy Policy',
        tier: 'RED',
        rationale: `Privacy policy URL (${input.privacyPolicyUrl}) returned a 404 error. The page does not exist.`,
        issues: [{ severity: 'critical', message: 'Privacy policy URL returns 404' }],
        suggestions: [
          { issue: 'Broken privacy policy URL', fix: 'Provide a working URL to your privacy policy page.' },
        ],
        evidence: { source: 'firecrawl' },
      };
    }

    return {
      field: 'privacyPolicy',
      displayName: 'Privacy Policy',
      tier: 'YELLOW',
      incomplete: true,
      rationale: `Could not fetch privacy policy from ${input.privacyPolicyUrl}: ${crawlResult?.error ?? 'unknown error'}`,
      issues: [{ severity: 'warning', message: 'Could not verify privacy policy URL' }],
      suggestions: [
        { issue: 'Could not access privacy policy', fix: 'Ensure your privacy policy URL is publicly accessible.' },
      ],
      evidence: { source: 'firecrawl' },
    };
  }

  const result = await runAiAnalysis<AiResult>(
    gateway,
    [
      {
        role: 'system',
        content: `You are an A2P 10DLC campaign compliance expert. Analyze a privacy policy page for SMS/messaging compliance.

RULES:
- RED (takes precedence over all YELLOW/omission/generic-policy rules below): a policy that explicitly states mobile numbers, phone numbers, or SMS/text-message consent may be shared with or sold to third parties or affiliates for marketing or promotional purposes (Twilio error 30932) is ALWAYS RED, even if it is short or omits other messaging details
- Privacy policy must mention SMS, text messaging, or mobile messaging data collection
- Must explicitly state that mobile numbers and text-message consent are NOT shared with third parties or affiliates for marketing or promotional purposes (Twilio error 30932). A policy that omits this no-sharing statement (without explicitly permitting marketing sharing) cannot be GREEN — return YELLOW
- Should describe how messaging-related data (phone numbers, message content, opt-in records) is handled and retained
- A generic privacy policy that does not mention messaging at all AND does not permit sharing mobile data for marketing = YELLOW, even when it is short. Omissions alone are YELLOW, not RED.
- Do not infer that the page is missing or the content is truncated from its character count. HTTP/crawl failures are checked separately.
- GREEN: explicitly covers SMS/messaging data AND states that mobile numbers and text-message consent are not shared with third parties or affiliates for marketing or promotional purposes

Respond with ONLY valid JSON:
{"tier": "RED|YELLOW|GREEN", "issues": ["..."], "suggestions": ["..."], "rationale": "..."}`,
      },
      {
        role: 'user',
        content: `Privacy policy URL: ${input.privacyPolicyUrl}
Business name: ${input.businessName || 'not provided'}

Retrieved privacy policy content (${crawlResult.content.length} characters):
${crawlResult.content}`,
      },
    ],
    aiResultSchema,
    model
  );

  if (!result) {
    return {
      field: 'privacyPolicy',
      displayName: 'Privacy Policy',
      tier: 'YELLOW',
      incomplete: true,
      rationale: 'Could not analyze privacy policy content. AI analysis was inconclusive.',
      issues: [{ severity: 'warning', message: 'AI analysis of privacy policy was inconclusive' }],
      suggestions: [],
      evidence: { source: 'ai+firecrawl' },
    };
  }

  return {
    field: 'privacyPolicy',
    displayName: 'Privacy Policy',
    tier: result.tier,
    rationale: result.rationale,
    issues: result.issues.map((msg) => ({
      severity: result.tier === 'RED' ? 'critical' : 'warning',
      message: msg,
    })),
    suggestions: result.suggestions.map((fix) => ({
      issue: 'Privacy policy compliance',
      fix,
    })),
    evidence: { source: 'ai+firecrawl' },
  };
}
