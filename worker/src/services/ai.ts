import * as z from 'zod';

export interface AiMessage {
  readonly role: 'system' | 'user';
  readonly content: string;
}

const providerRestrictions = {
  allow_fallbacks: false,
  require_parameters: true,
  data_collection: 'deny',
} as const;

const modelPolicies = [
  { model: 'openai/gpt-4o-mini', temperature: 0.1,
    provider: { ...providerRestrictions, only: ['openai'] } },
  { model: 'anthropic/claude-sonnet-4-6', temperature: 0.1,
    provider: { ...providerRestrictions, only: ['anthropic'] } },
  { model: 'z-ai/glm-5.3-flash', temperature: 0.1, reasoning_effort: 'low',
    provider: { ...providerRestrictions, only: ['cloudflare'] } },
  { model: 'anthropic/claude-opus-4.8', reasoning_effort: 'low',
    provider: { ...providerRestrictions, only: ['anthropic'] } },
] as const;

export type AiModel = (typeof modelPolicies)[number]['model'];

export type AiCompletionRequest = (typeof modelPolicies)[number] & {
  readonly messages: readonly AiMessage[];
  readonly max_tokens: 1024 | 4096;
  readonly response_format: { readonly type: 'json_object' } | {
    readonly type: 'json_schema';
    readonly json_schema: {
      readonly name: 'scan_result';
      readonly strict: true;
      readonly schema: Record<string, unknown>;
    };
  };
};

export function toProviderJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(schema, { target: 'draft-07', reused: 'inline', io: 'output' });
  return jsonSchema;
}

export function createAiCompletionRequest(
  messages: readonly AiMessage[],
  model: string,
  schema: z.ZodType = aiResultSchema,
  options: { readonly maxTokens?: 1024 | 4096 } = {},
): AiCompletionRequest | null {
  const policy = modelPolicies.find((candidate) => candidate.model === model);
  if (policy === undefined) return null;
  if (policy.model === 'anthropic/claude-sonnet-4-6' || policy.model === 'anthropic/claude-opus-4.8') {
    return { ...policy, messages, max_tokens: options.maxTokens ?? 1024,
      response_format: { type: 'json_schema', json_schema: { name: 'scan_result', strict: true, schema: toProviderJsonSchema(schema) } },
    };
  }
  return { ...policy, messages, max_tokens: options.maxTokens ?? 1024, response_format: { type: 'json_object' } };
}

export interface AiGatewayResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly body: unknown;
}

export interface AiGateway {
  complete(request: AiCompletionRequest, options?: { readonly signal?: AbortSignal }): Promise<AiGatewayResponse>;
}

export interface OpenRouterAiGatewayConfig {
  readonly url: string;
  readonly token: string;
}

export const MODELS = {
  standard: 'openai/gpt-4o-mini',
  premium: 'anthropic/claude-sonnet-4-6',
} as const satisfies Record<'standard' | 'premium', AiModel>;

export type AiTier = keyof typeof MODELS;

export const DEFAULT_MODEL = MODELS.standard;

const aiGatewayEnvelopeSchema = z.object({
  choices: z.array(
    z.object({
      message: z.object({
        content: z.string(),
      }),
      finish_reason: z.literal('stop').optional(),
    })
  ).min(1),
});

export function resolveModel(tier: string | null | undefined): AiModel {
  return tier === 'premium' ? MODELS.premium : MODELS.standard;
}

export function createOpenRouterAiGateway(
  config: OpenRouterAiGatewayConfig,
  options: { readonly signal?: AbortSignal } = {},
): AiGateway {
  return {
    async complete(request: AiCompletionRequest, callOptions = {}): Promise<AiGatewayResponse> {
      const signals = [options.signal, callOptions.signal].filter((signal): signal is AbortSignal => signal !== undefined);
      const signal = signals.length ? AbortSignal.any(signals) : undefined;
      if (signal?.aborted) return { ok: false, status: 408, body: null };
      const response = await fetch(config.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-aig-authorization': `Bearer ${config.token}`,
          'cf-aig-collect-log': 'false',
          'cf-aig-skip-cache': 'true',
        },
        body: JSON.stringify(request),
        signal,
      });

      if (!response.ok) {
        return { ok: false, status: response.status, body: null };
      }

      const body: unknown = await response.json();
      return { ok: true, status: response.status, body };
    },
  };
}

export async function runAiAnalysis<T>(
  gateway: AiGateway,
  messages: readonly AiMessage[],
  schema: z.ZodType<T>,
  model: string = DEFAULT_MODEL,
  retries = 1,
  options: { readonly signal?: AbortSignal; readonly maxTokens?: 1024 | 4096 } = {},
): Promise<T | null> {
  const request = createAiCompletionRequest(messages, model, schema, options);
  if (request === null) return null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (options.signal?.aborted) return null;
      const response = await gateway.complete(request, options);
      if (options.signal?.aborted) return null;
      if (!response.ok) continue;

      const envelope = aiGatewayEnvelopeSchema.safeParse(response.body);
      if (!envelope.success) continue;

      const content = envelope.data.choices[0]?.message.content;
      if (content === undefined) continue;

      const decoded: unknown = JSON.parse(content.trim());
      const validated = schema.safeParse(decoded);
      if (validated.success) {
        return validated.data;
      }
    } catch {
    }
  }

  return null;
}

export const aiResultSchema = z.object({
  tier: z.enum(['RED', 'YELLOW', 'GREEN']),
  issues: z.array(z.string()),
  suggestions: z.array(z.string()),
  rationale: z.string(),
});

export type AiResult = z.infer<typeof aiResultSchema>;
