import type {
  AiCompletionRequest,
  AiGateway,
  AiGatewayResponse,
} from '../../src/services/ai';

/** One scripted gateway outcome: a provider response, or a thrown transport error. */
export type FakeAiOutcome = AiGatewayResponse | Error;

/**
 * Injected fake for scanner unit tests. It records every request and replays
 * scripted outcomes in order, so no test reaches a real AI provider.
 */
export class FakeAiGateway implements AiGateway {
  readonly requests: AiCompletionRequest[] = [];

  constructor(private readonly outcomes: FakeAiOutcome[]) {}

  async complete(request: AiCompletionRequest): Promise<AiGatewayResponse> {
    this.requests.push(request);
    const outcome = this.outcomes.shift();
    if (outcome === undefined) {
      throw new Error('FakeAiGateway: no scripted outcome remains');
    }
    if (outcome instanceof Error) {
      throw outcome;
    }
    return outcome;
  }
}

/** A successful provider envelope whose message content is the given raw string. */
export function aiContentResponse(content: string): AiGatewayResponse {
  return { ok: true, status: 200, body: { choices: [{ message: { content } }] } };
}

/** A successful provider envelope carrying a scanner verdict as JSON content. */
export function aiVerdictResponse(verdict: {
  readonly tier: 'RED' | 'YELLOW' | 'GREEN';
  readonly issues: readonly string[];
  readonly suggestions: readonly string[];
  readonly rationale: string;
}): AiGatewayResponse {
  return aiContentResponse(JSON.stringify(verdict));
}

/** What the orchestrator's deadline-bound gateway returns once the scan times out. */
export const aiTimeoutResponse: AiGatewayResponse = { ok: false, status: 408, body: null };
