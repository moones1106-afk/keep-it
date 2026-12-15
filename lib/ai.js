import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

const CATEGORIES = ['골프', '캠핑', '여행', '계절·의류', '취미·스포츠', '전자기기', '기타'];
const SIZES = ['소형', '중형', '대형'];

export const AI_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
export const AI_TIMEOUT_MS = 30000;

// Structured outputs guarantee types, enums and required keys. Numeric ranges and
// list lengths are not enforced by the API, so the schemas leave them out and the
// API handlers clamp the values instead: a slightly-off number never fails a request.
export const AnalyzeSchema = z.object({
  status: z.enum(['ok', 'retry', 'blocked']),
  confidence: z.number(),
  item: z.object({
    name: z.string(),
    model_guess: z.string(),
    category: z.enum(CATEGORIES),
    size: z.enum(SIZES),
    quantity: z.number(),
    tags: z.array(z.string()),
  }),
  condition: z.object({
    grade: z.enum(['A', 'B', 'C']),
    note: z.string(),
  }),
  price: z.object({
    new_price: z.number(),
    used_min: z.number(),
    used_max: z.number(),
  }),
  demand: z.object({
    level: z.enum(['높음', '보통', '낮음']),
    reason: z.string(),
  }),
  earning: z.object({
    day_rate: z.number(),
    days_per_month: z.number(),
    monthly_min: z.number(),
    monthly_max: z.number(),
    reasons: z.object({
      price: z.string(),
      condition: z.string(),
      demand: z.string(),
    }),
  }),
  listing: z.object({
    title: z.string(),
    body: z.string(),
    highlights: z.array(z.string()),
    included: z.array(z.string()),
    good_for: z.array(z.string()),
  }),
  blocked: z
    .object({
      type: z.enum(['음식물', '위험물', '귀중품']),
      reason: z.string(),
    })
    .nullable(),
  retake_reason: z.string().nullable(),
});

export const ChatSchema = z.object({
  reply: z.string(),
  ask: z.string().nullable(),
  recommendations: z.array(
    z.object({
      id: z.string(),
      reason: z.string(),
    })
  ),
  bundle: z
    .object({
      days: z.number(),
      total: z.number(),
    })
    .nullable(),
  quick_replies: z.array(z.string()),
});

export class AIError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AIError';
    this.code = code;
  }
}

let client = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  if (!client) client = new Anthropic({ maxRetries: 2 });
  return client;
}

function parseDataUrl(dataUrl) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl || '');
  if (match) return { mediaType: match[1], base64: match[2] };
  return { mediaType: 'image/jpeg', base64: String(dataUrl || '') };
}

function toAnthropicMessages(userMessages, images) {
  return userMessages.map((m, idx) => {
    if (m.role === 'user' && idx === userMessages.length - 1 && images.length > 0) {
      return {
        role: 'user',
        content: [
          ...images.map((img) => {
            const { mediaType, base64 } = parseDataUrl(img);
            return { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } };
          }),
          { type: 'text', text: m.content },
        ],
      };
    }
    return { role: m.role, content: m.content };
  });
}

/**
 * One Claude call with a structured (Zod) output. Throws AIError on timeout,
 * refusal, truncation or API failure; the SDK already retries transient errors
 * (429/5xx/connection) inside the same time budget.
 */
export async function runStructuredAI({
  schema,
  system,
  userMessages,
  images = [],
  effort = 'low',
  timeoutMs = AI_TIMEOUT_MS,
}) {
  const anthropic = getClient();
  if (!anthropic) throw new AIError('not_configured', 'ANTHROPIC_API_KEY is not set');

  const startedAt = Date.now();
  try {
    const response = await anthropic.beta.messages.parse(
      {
        model: AI_MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system,
        messages: toAnthropicMessages(userMessages, images),
        output_config: { effort, format: betaZodOutputFormat(schema) },
      },
      { signal: AbortSignal.timeout(timeoutMs) }
    );

    const ms = Date.now() - startedAt;
    console.log(
      '[ai]',
      JSON.stringify({
        model: response.model,
        stop_reason: response.stop_reason,
        input_tokens: response.usage?.input_tokens,
        output_tokens: response.usage?.output_tokens,
        ms,
      })
    );

    if (response.stop_reason === 'refusal') {
      throw new AIError('refusal', `declined (${response.stop_details?.category || 'unknown'})`);
    }
    if (response.stop_reason === 'max_tokens') {
      throw new AIError('max_tokens', 'output was cut off at max_tokens');
    }
    if (!response.parsed_output) {
      throw new AIError('empty', 'no structured output in the response');
    }
    return { data: response.parsed_output, model: response.model, ms };
  } catch (err) {
    if (err instanceof AIError) throw err;
    const ms = Date.now() - startedAt;
    if (
      err instanceof Anthropic.APIUserAbortError ||
      err instanceof Anthropic.APIConnectionTimeoutError ||
      err?.name === 'AbortError' ||
      err?.name === 'TimeoutError'
    ) {
      throw new AIError('timeout', `no answer within ${timeoutMs}ms (${ms}ms)`);
    }
    const status = err?.status ? ` HTTP ${err.status}` : '';
    throw new AIError('api_error', `Claude request failed${status}: ${String(err?.message || err).slice(0, 300)}`);
  }
}
