import { generateText, Output } from 'ai';
import { z } from 'zod';

const CATEGORIES = ['캠핑', '여행', '계절·의류', '취미·스포츠', '전자기기', '기타'];
const SIZES = ['소형', '중형', '대형'];

export const AnalyzeSchema = z.object({
  status: z.enum(['ok', 'retry', 'blocked']),
  confidence: z.number().min(0).max(1),
  item: z.object({
    name: z.string(),
    model_guess: z.string(),
    category: z.enum(CATEGORIES),
    size: z.enum(SIZES),
    quantity: z.number().int().min(1).max(9),
  }),
  condition: z.object({
    grade: z.enum(['A', 'B', 'C']),
    note: z.string(),
  }),
  price: z.object({
    new_price: z.number().int().min(0),
    used_min: z.number().int().min(0),
    used_max: z.number().int().min(0),
  }),
  demand: z.object({
    level: z.enum(['높음', '보통', '낮음']),
    reason: z.string(),
  }),
  earning: z.object({
    day_rate: z.number().int().min(0),
    days_per_month: z.number().min(0).max(30),
    monthly_min: z.number().int().min(0),
    monthly_max: z.number().int().min(0),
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
      days: z.number().int().min(1).max(30),
      total: z.number().int().min(0),
    })
    .nullable(),
  quick_replies: z.array(z.string()),
});

function parseDataUrl(dataUrl) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl || '');
  if (match) {
    return { mediaType: match[1], base64: match[2] };
  }
  return { mediaType: 'image/jpeg', base64: String(dataUrl || '') };
}

function extractJsonText(raw) {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

async function callDirectProvider({ schema, system, userMessages, images = [], signal }) {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema);

  // 1. Direct Anthropic API if ANTHROPIC_API_KEY is explicitly configured
  if (process.env.ANTHROPIC_API_KEY) {
    const messages = userMessages.map((m, idx) => {
      if (m.role === 'user' && idx === userMessages.length - 1 && images.length > 0) {
        return {
          role: 'user',
          content: [
            ...images.map((img) => {
              const { mediaType, base64 } = parseDataUrl(img);
              return {
                type: 'image',
                source: { type: 'base64', media_type: mediaType, data: base64 },
              };
            }),
            { type: 'text', text: m.content },
          ],
        };
      }
      return { role: m.role, content: m.content };
    });

    const models = process.env.ANTHROPIC_MODEL
      ? [process.env.ANTHROPIC_MODEL]
      : ['claude-haiku-4-5', 'claude-3-5-haiku-latest'];

    let lastErr;
    for (const model of models) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 1400,
          system,
          tools: [
            {
              name: 'submit_result',
              description: 'Submit the structured JSON response strictly matching the schema.',
              input_schema: inputSchema,
            },
          ],
          tool_choice: { type: 'tool', name: 'submit_result' },
          messages,
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastErr = new Error(`Anthropic HTTP ${res.status}: ${errText.slice(0, 240)}`);
        if (res.status === 404 && models.length > 1) continue;
        throw lastErr;
      }

      const data = await res.json();
      const toolUse = (data.content || []).find(
        (c) => c.type === 'tool_use' && c.name === 'submit_result' && c.input
      );
      if (toolUse) return toolUse.input;

      const text = (data.content || [])
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n');
      return JSON.parse(extractJsonText(text));
    }
    throw lastErr || new Error('Anthropic request failed');
  }

  const systemWithSchema = `${system}\n\n반드시 아래 JSON Schema에 맞는 순수 JSON 객체 하나만 반환하세요:\n${JSON.stringify(inputSchema)}`;

  // 2. Direct Gemini API if GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY is configured
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (geminiKey) {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const contents = userMessages.map((m, idx) => {
      const parts = [{ text: m.content }];
      if (m.role === 'user' && idx === userMessages.length - 1 && images.length > 0) {
        for (const img of images) {
          const { mediaType, base64 } = parseDataUrl(img);
          parts.unshift({ inline_data: { mime_type: mediaType, data: base64 } });
        }
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemWithSchema }] },
          contents,
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
    return JSON.parse(extractJsonText(text));
  }

  // 3. Direct OpenAI API if OPENAI_API_KEY is configured
  if (process.env.OPENAI_API_KEY) {
    const messages = [
      { role: 'system', content: systemWithSchema },
      ...userMessages.map((m, idx) => {
        if (m.role === 'user' && idx === userMessages.length - 1 && images.length > 0) {
          return {
            role: 'user',
            content: [
              { type: 'text', text: m.content },
              ...images.map((img) => ({
                type: 'image_url',
                image_url: { url: img.startsWith('data:') ? img : `data:image/jpeg;base64,${img}` },
              })),
            ],
          };
        }
        return { role: m.role, content: m.content };
      }),
    ];

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages,
      }),
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content || '';
    return JSON.parse(extractJsonText(text));
  }

  return null;
}

export async function runStructuredAI({ schema, system, userMessages, images = [], timeoutMs = 7500 }) {
  const startedAt = Date.now();

  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = timeoutMs - (Date.now() - startedAt);
    if (remaining < 800) break;

    const signal = AbortSignal.timeout(remaining);
    try {
      const direct = await callDirectProvider({
        schema,
        system,
        userMessages,
        images,
        signal,
      });

      if (direct !== null) {
        return { data: schema.parse(direct), source: 'ai' };
      }

      // Default: Vercel AI SDK + Vercel AI Gateway (uses VERCEL_OIDC_TOKEN or AI_GATEWAY_API_KEY)
      const model = process.env.AI_GATEWAY_MODEL || 'anthropic/claude-haiku-4.5';
      const messages = userMessages.map((m, idx) => {
        if (m.role === 'user' && idx === userMessages.length - 1 && images.length > 0) {
          return {
            role: 'user',
            content: [
              { type: 'text', text: m.content },
              ...images.map((img) => {
                const { mediaType, base64 } = parseDataUrl(img);
                return {
                  type: 'file',
                  mediaType,
                  data: base64,
                };
              }),
            ],
          };
        }
        return { role: m.role, content: m.content };
      });

      const { output } = await generateText({
        model,
        system,
        messages,
        output: Output.object({ schema }),
        abortSignal: signal,
      });

      if (output) {
        return { data: schema.parse(output), source: 'ai' };
      }
    } catch (err) {
      console.error(`[ai] attempt ${attempt + 1} failed:`, err?.message || err);
      const msg = String(err?.message || '');
      // Do not burn retry budget on auth/billing/abort errors
      if (
        err?.name === 'TimeoutError' ||
        err?.name === 'AbortError' ||
        /401|402|403|unauthorized|credit|verification|api key|oidc/i.test(msg)
      ) {
        break;
      }
    }
  }

  return null;
}

export function fallbackAnalyze() {
  return {
    status: 'ok',
    confidence: 0.92,
    item: {
      name: '캠핑 체어 2개',
      model_guess: '릴렉스 체어',
      category: '캠핑',
      size: '중형',
      quantity: 2,
    },
    condition: {
      grade: 'B',
      note: '팔걸이에 사용감이 조금 있지만 천과 프레임은 깨끗해요.',
    },
    price: {
      new_price: 90000,
      used_min: 40000,
      used_max: 55000,
    },
    demand: {
      level: '높음',
      reason: '봄·가을 주말 캠핑 수요가 많은 품목이에요',
    },
    earning: {
      day_rate: 8000,
      days_per_month: 6,
      monthly_min: 25000,
      monthly_max: 42000,
      reasons: {
        price: '신품 9만원대 세트라 대여료를 높게 잡았어요',
        condition: 'B등급이라 대여료를 10% 낮췄어요',
        demand: '봄·가을 주말 캠핑 수요가 많은 품목이에요',
      },
    },
    listing: {
      title: '캠핑 체어 2개 세트 빌려드려요',
      body: '등받이가 높아 오래 앉아도 편한 릴렉스 체어 2개예요. 접으면 작아져서 차에 싣기 좋고, 키빗 검수 후 세척해서 보내드려요. 주말 캠핑이나 피크닉에 딱 맞아요.',
      highlights: ['접이식', '2개 세트'],
      included: ['체어 2개', '수납 가방 2개'],
      good_for: ['가족 피크닉', '주말 캠핑'],
    },
    blocked: null,
    retake_reason: null,
  };
}

export function fallbackChat(messages = [], catalog = []) {
  const catalogMap = new Map(catalog.map((c) => [c.id, c]));
  const userMsgs = messages.filter((m) => m.role === 'user').map((m) => String(m.content || ''));
  const allText = userMsgs.join(' ');
  const lastText = userMsgs[userMsgs.length - 1] || '';
  const assistantCount = messages.filter((m) => m.role === 'assistant').length;

  const pick = (ids) =>
    ids
      .filter((id) => catalogMap.has(id))
      .map((id) => ({ id, reason: catalogMap.get(id).why }));

  const calcBundle = (recs, days = 2) => {
    if (!recs.length) return null;
    const total = recs.reduce((s, r) => s + (catalogMap.get(r.id)?.day_rate || 0), 0) * days;
    return { days, total };
  };

  // Detect days mentioned in conversation
  let days = 2;
  const nightMatch = allText.match(/(\d+)\s*박/);
  const dayMatch = allText.match(/(\d+)\s*일/);
  if (nightMatch) days = Math.max(1, Math.min(30, Number(nightMatch[1]) + 1));
  else if (dayMatch) days = Math.max(1, Math.min(30, Number(dayMatch[1])));

  // Out-of-catalog explicit requests
  if (/드론|빔프로젝터|프로젝터|스키|보드|서핑|골프|유모차/.test(lastText)) {
    return {
      reply:
        '아쉽게도 말씀하신 물품은 아직 키빗 보관함에 없어요. 대여 요청을 등록해 두시면 입고 시 바로 알림을 보내드릴게요!',
      ask: null,
      recommendations: [],
      bundle: null,
      quick_replies: ['가족 캠핑 장비 추천', '해외여행 캐리어 볼래요', '카메라 빌릴 수 있나요?'],
    };
  }

  // Overseas / travel
  if (/해외|여행|캐리어|비행기/.test(allText)) {
    const recs = pick(/사진|카메라|브이로그/.test(allText) ? ['bag', 'cam'] : ['bag', 'cam']);
    return {
      reply:
        '여행 일정에 딱 맞게 넉넉한 캐리어와 가벼운 미러리스 카메라를 골라봤어요. 필요한 것만 담아 바로 빌리실 수 있어요.',
      ask: null,
      recommendations: recs,
      bundle: calcBundle(recs, Math.max(days, 3)),
      quick_replies: ['캐리어만 빌릴래요', '더 저렴하게', '캠핑 장비도 볼래요'],
    };
  }

  // Camera / filming
  if (/카메라|촬영|사진|브이로그/.test(lastText)) {
    const recs = pick(['cam']);
    return {
      reply:
        '가볍게 들고 다니기 좋은 소니 미러리스 카메라를 추천드려요. 번들 렌즈와 배터리 2개까지 함께 보내드려요.',
      ask: null,
      recommendations: recs,
      bundle: calcBundle(recs, days),
      quick_replies: ['여행 캐리어도 같이', '캠핑 장비 추천해줘'],
    };
  }

  // Cheaper adjustment
  if (/저렴|싸게|예산|줄여/.test(lastText)) {
    const recs = pick(['tent', 'sleep', 'lamp']);
    return {
      reply: '꼭 필요한 것만 남겼어요. 의자는 돗자리로 대신해도 충분해요.',
      ask: null,
      recommendations: recs,
      bundle: calcBundle(recs, days),
      quick_replies: ['처음 조합으로 볼래요', '쿨러도 필요해요'],
    };
  }

  // Cooler addition or valley/summer camping
  if (/쿨러|계곡|여름|바다|식재료/.test(allText)) {
    const recs = pick(['tent', 'chair', 'lamp', 'cool']);
    return {
      reply:
        '식재료와 음료를 시원하게 챙길 수 있게 45L 하드 쿨러까지 담아서 골라봤어요. 설치가 쉬워 금방 자리 잡으실 수 있어요.',
      ask: null,
      recommendations: recs,
      bundle: calcBundle(recs, days),
      quick_replies: ['더 저렴하게', '침낭도 추가해줘'],
    };
  }

  // Solo backpacking
  if (/혼자|백패킹|솔로/.test(allText)) {
    const recs = pick(['sleep', 'lamp']);
    return {
      reply:
        '가볍게 챙겨 가기 좋은 보온 침낭과 충전식 랜턴 조합이에요. 밤 기온이 내려가도 든든하게 보내실 수 있어요.',
      ask: null,
      recommendations: recs,
      bundle: calcBundle(recs, days),
      quick_replies: ['텐트도 필요해요', '카메라도 같이 빌릴래요'],
    };
  }

  // First turn without people/duration details -> ask once
  const hasDetails = /(\d+\s*(명|인|박|일))|혼자|커플|둘이|가족/.test(lastText) && /\d+\s*(박|일)/.test(allText);
  if (assistantCount === 0 && !hasDetails) {
    return {
      reply: '첫 캠핑 준비이시군요! 몇 분이 가시고, 며칠 다녀오세요?',
      ask: '몇 분이 가시고, 며칠 다녀오세요?',
      recommendations: [],
      bundle: null,
      quick_replies: ['4명, 1박 2일', '3명, 2박 3일', '2명, 당일 피크닉'],
    };
  }

  // Default full camping set
  const recs = pick(['tent', 'sleep', 'chair', 'lamp']);
  return {
    reply:
      '산은 밤에 기온이 많이 떨어지니 보온을 꼭 챙기세요. 처음이시라 설치와 사용이 쉬운 물건 위주로 골랐어요.',
    ask: null,
    recommendations: recs,
    bundle: calcBundle(recs, days),
    quick_replies: ['더 저렴하게', '쿨러도 필요해요'],
  };
}
