import type {
  AiCompletionRequest,
  AiGateway,
  AiGatewayResponse,
} from '../../src/services/ai';

export type FakeAiOutcome = AiGatewayResponse | Error;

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

export function aiContentResponse(content: string): AiGatewayResponse {
  return { ok: true, status: 200, body: { choices: [{ message: { content } }] } };
}

export function aiVerdictResponse(verdict: {
  readonly tier: 'RED' | 'YELLOW' | 'GREEN';
  readonly issues: readonly string[];
  readonly suggestions: readonly string[];
  readonly rationale: string;
}): AiGatewayResponse {
  return aiContentResponse(JSON.stringify(verdict));
}

export const aiTimeoutResponse: AiGatewayResponse = { ok: false, status: 408, body: null };
