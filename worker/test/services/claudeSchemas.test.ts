import { describe, expect, it } from 'vitest';
import { aiResultSchema, createAiCompletionRequest, MODELS } from '../../src/services/ai';
import type { AiCompletionRequest } from '../../src/services/ai';
import { createRevisionPack } from '../../src/services/revisionPack';
import { completion, revisionCampaign, revisionFinding } from '../support/revisionPackCases';

const string = { type: 'string' } as const;
const bounded = (minLength: number, maxLength: number) => ({ type: 'string', minLength, maxLength });

const fieldScanSchema = {
  type: 'object',
  properties: {
    tier: { type: 'string', enum: ['RED', 'YELLOW', 'GREEN'] },
    issues: { type: 'array', items: string },
    suggestions: { type: 'array', items: string },
    rationale: string,
  },
  required: ['tier', 'issues', 'suggestions', 'rationale'],
  additionalProperties: false,
};

const revisionDraftSchema = {
  type: 'object',
  properties: {
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: bounded(1, 64),
          instruction: bounded(1, 1200),
          kind: { type: 'string', enum: ['review', 'provide_information'] },
        },
        required: ['field', 'instruction', 'kind'],
        additionalProperties: false,
      },
      maxItems: 11,
    },
    replacements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string', enum: ['campaignDescription', 'sampleMessages', 'messageFlow'] },
          sourceIds: {
            type: 'array',
            items: { type: 'array', items: bounded(1, 64), minItems: 1, maxItems: 6 },
            minItems: 1,
            maxItems: 5,
          },
        },
        required: ['field', 'sourceIds'],
        additionalProperties: false,
      },
      maxItems: 3,
    },
  },
  required: ['actions', 'replacements'],
  additionalProperties: false,
};

const schemaOf = (request: AiCompletionRequest | null | undefined) =>
  request?.response_format.type === 'json_schema' ? request.response_format.json_schema.schema : undefined;

describe('Claude constrained-output schemas', () => {
  it.each([MODELS.premium, 'anthropic/claude-opus-4.8'])('sends the field-scan result schema unchanged to %s', (model) => {
    expect(schemaOf(createAiCompletionRequest([], model, aiResultSchema))).toEqual(fieldScanSchema);
  });

  it('sends the revision-pack draft schema unchanged', async () => {
    const requests: AiCompletionRequest[] = [];
    await createRevisionPack(revisionCampaign, [revisionFinding('messageFlow', 'YELLOW')], {
      complete: async (request) => { requests.push(request); return completion({ actions: [], replacements: [] }); },
    }, { signal: new AbortController().signal });
    expect(requests).toHaveLength(1);
    expect(schemaOf(requests[0])).toEqual(revisionDraftSchema);
  });
});
