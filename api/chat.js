import { metric } from '@vercel/functions';
import { AIError, ChatSchema, runStructuredAI } from '../lib/ai.js';
import { rentShown, getCatalogMap, toCatalogPromptSummary } from '../lib/catalog.js';
import { loadCatalogFromSupabase } from '../lib/supabase.js';

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'error';

  try {
    const body = await request.json().catch(() => ({}));
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 1000) }))
      .filter((m) => m.content.length > 0)
      .slice(-12);
    // The conversation sent to Claude must open and close with a user turn.
    while (messages.length && messages[0].role !== 'user') messages.shift();

    if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
      outcome = 'bad_request';
      return Response.json({ error: '메시지를 입력해 주세요.', retryable: false }, { status: 400 });
    }

    const catalog = await loadCatalogFromSupabase();
    const catalogMap = getCatalogMap(catalog);
    const catalogSummary = toCatalogPromptSummary(catalog);
    const assistantTurns = messages.filter((m) => m.role === 'assistant').length;

    const mustRecommend = assistantTurns >= 3;
    const month = Number(
      new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: 'numeric' }).format(new Date())
    );
    const season = month === 12 || month <= 2 ? '겨울' : month <= 5 ? '봄' : month <= 8 ? '여름' : '가을';
    const systemPrompt = `당신은 KEEP IT(키빗)의 대여 상담사입니다. 골프·캠핑·여행·촬영·레저 장비를 두루 써 본 친한 선배처럼, 사용자의 상황을 제대로 파악한 뒤 아래 대여 가능 목록(catalog) 안에서 꼭 필요한 물건만 골라 줍니다.

대여 가능 목록(catalog):
${JSON.stringify(catalogSummary)}

[1단계: 상황 파악]
추천 전에 아래 정보를 대화에서 확인하세요. 이미 사용자가 말한 내용은 다시 묻지 마세요.
- 필수: ① 어디서 무엇을 하는지(제주·해외 골프여행/첫 라운딩/캠핑/해외여행/콘서트 촬영/스키장 등) ② 인원 구성(남성·여성·구력 또는 어른·아이 수) ③ 기간(몇 박·몇 라운드)
- 있으면 좋음: 시기·날씨(지금은 ${month}월 ${season}), 골프 구력·선호 등급(스탠다드/프리미엄/투어), 이미 가진 장비, 해외 출국 시 항공 하드케이스나 거리측정기 필요 여부, 예산
질문 방식:
- 한 번에 질문은 하나만, 가장 중요한 것부터 물어 ask에 넣으세요. 이때 recommendations는 [], bundle은 null입니다.
- 질문 앞 reply에는 사용자가 말한 상황에 대한 짧은 공감이나, 그 질문이 왜 중요한지 한 마디를 쓰세요. 예: "아이와 겨울 산이면 밤 기온이 중요해요."
- quick_replies는 그 질문의 예상 답 2~4개로 주세요. 예: 인원 질문이면 ["어른 2·아이 2", "어른 4명", "혼자예요"]
- ${
      mustRecommend
        ? '지금까지 충분히 물었으므로 이번에는 반드시 추천하세요(ask=null). 모르는 정보는 무난한 가정을 하고 reply에서 그 가정을 밝히세요.'
        : '필수 정보 3가지가 모두 확인되면 더 묻지 말고 바로 추천하세요. 필수 정보가 빠졌으면 추천하지 말고 질문하세요.'
    }

[2단계: 추천]
- 사용자 상황에서 실제로 필요한 물건만 고르세요. 상황에 안 맞는 물건은 빼고, 많이 담는 것보다 정확한 것이 중요해요.
- 인원에 맞게 판단하세요. 예: 4인 가족이면 4인용 텐트, 겨울·산이면 보온 장비를 우선합니다.
- 이미 가진 장비는 추천하지 마세요.
- reason은 사용자 상황을 직접 짚는 20자 내외 한 줄로 쓰세요. 예: "아이 둘과 4인이 넉넉해요", "영하권 산속 밤에 필수"
- reply는 2~3문장: 왜 이렇게 골랐는지 핵심 한 가지, 상황상 꼭 챙길 팁 한 가지(예: 겨울 산은 핫팩·여벌 옷).
- 꼭 필요한데 catalog에 없는 물건이 있으면 reply에서 솔직하게 "OO은 아직 키빗에 없어서 따로 챙기셔야 해요"라고 알려 주세요.
- bundle={ days: 대여일수(1박2일이면 2), total: 0 } (총액은 서버가 계산해요).
- 추천 뒤 quick_replies는 조합을 조정하는 버튼 2~4개로 주세요. 예: ["더 저렴하게", "아이 용품도 볼래요", "하루 더 빌릴래요"]

[3단계: 조정]
- 추천 뒤 사용자가 조건을 바꾸면(예산, 인원, 추가 물건) 이전 추천을 기억하고 바뀐 부분을 설명하며 다시 추천하세요.

[공통 규칙]
- 해요체로 친근하게 쓰고, 한 번의 reply는 3문장 이내로 쓰세요. 이모지와 과장 표현은 쓰지 마세요.
- recommendations의 id는 catalog에 있는 id만 쓰세요. 가격을 지어내지 마세요.
- 대여와 관계없는 질문에는 짧게 답하고 상담으로 자연스럽게 돌아오세요.
- 원하는 물건이 catalog에 전혀 없으면 "원하시는 물품이 아직 보관함에 없어요. 대여 요청을 남겨주시면 입고 알림을 보내드릴게요!"라고 안내하고 recommendations는 [], bundle은 null로 두세요.`;

    const aiRes = await runStructuredAI({
      schema: ChatSchema,
      system: systemPrompt,
      userMessages: messages,
      effort: 'low',
    });

    const result = aiRes.data;
    outcome = 'success';

    // Strict server-side validation: keep only catalog IDs & deduplicate
    const seen = new Set();
    const validRecs = (result.recommendations || []).filter((r) => {
      if (!r || typeof r.id !== 'string' || !catalogMap.has(r.id) || seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });

    // Server-side bundle.total recalculation (Spec §5.3: never trust model arithmetic)
    let bundle = null;
    if (validRecs.length > 0) {
      const days = Math.max(1, Math.min(30, Math.round(Number(result.bundle?.days) || 2)));
      // 물건마다 최소 대여료 22,000원 + 3일 넘으면 장기 할인 (앱 checkout과 같은 계산)
      const total = validRecs.reduce(
        (sum, r) => sum + rentShown(catalogMap.get(r.id), days),
        0
      );
      bundle = { days, total };
    }

    const quickReplies = (result.quick_replies || [])
      .filter((q) => typeof q === 'string' && q.trim().length > 0)
      .slice(0, 4);

    return Response.json({
      reply: result.reply,
      ask: validRecs.length > 0 ? null : result.ask || null,
      recommendations: validRecs,
      bundle,
      quick_replies: quickReplies,
      _meta: { source: 'ai', model: aiRes.model, ms: aiRes.ms },
    });
  } catch (err) {
    const code = err instanceof AIError ? err.code : 'error';
    outcome = code;
    console.error('[api/chat] failed:', code, err?.message || err);
    return Response.json(
      {
        error:
          code === 'timeout'
            ? '30초 안에 답을 만들지 못했어요. 다시 시도해 주세요.'
            : '답변을 만드는 중 문제가 생겼어요. 다시 시도해 주세요.',
        code,
        retryable: true,
      },
      { status: code === 'timeout' ? 504 : 503 }
    );
  } finally {
    metric('ai.chat', 1, { outcome });
    metric('ai.chat.duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
}
