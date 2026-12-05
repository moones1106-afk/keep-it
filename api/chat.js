import { metric } from '@vercel/functions';
import { ChatSchema, fallbackChat, runStructuredAI } from '../lib/ai.js';
import { getCatalogMap, toCatalogPromptSummary } from '../lib/catalog.js';
import { loadCatalogFromSupabase } from '../lib/supabase.js';

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'fallback';

  try {
    const body = await request.json().catch(() => ({}));
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 1000) }))
      .filter((m) => m.content.length > 0)
      .slice(-12);

    if (messages.length === 0) {
      outcome = 'bad_request';
      return Response.json({ error: '메시지를 입력해 주세요.' }, { status: 400 });
    }

    const catalog = await loadCatalogFromSupabase();
    const catalogMap = getCatalogMap(catalog);
    const catalogSummary = toCatalogPromptSummary(catalog);
    const assistantTurns = messages.filter((m) => m.role === 'assistant').length;

    const systemPrompt = `당신은 KEEP IT(키빗)의 친근한 AI 대여 상담사입니다.
사용자의 상황(어디로, 누구와, 며칠, 예산 등)에 맞춰 아래 대여 가능 목록(catalog) 안에서만 물건을 추천하세요.

대여 가능 목록(catalog):
${JSON.stringify(catalogSummary)}

규칙:
1. 말투는 짧고 친근한 존댓말(해요체)로 reply는 최대 2문장 이내로 작성하세요.
2. 되묻기(ask) 제한:
   ${
     assistantTurns >= 1
       ? '- 이미 한 번 이상 대화를 나눴으므로 절대로 다시 되묻지 말고(ask=null), 바로 추천(recommendations)하거나 목록에 없으면 안내하세요.'
       : '- 인원/장소/기간 중 추천에 꼭 필요한 정보가 빠졌을 때만 최대 1번 ask에 질문을 넣고 recommendations는 빈 배열([])로 두세요. 충분한 정보가 있으면 바로 추천하세요.'
   }
3. recommendations의 id는 반드시 위 catalog에 존재하는 id만 사용하세요. 각 항목의 reason은 짧은 한국어 한 줄(20자 내외)로 쓰세요.
4. 목록에 어울리는 물건이 전혀 없다면 reply로 "원하시는 물품이 아직 보관함에 없어요. 대여 요청을 남겨주시면 입고 알림을 보내드릴게요!"라고 안내하고 recommendations는 빈 배열, bundle은 null로 두세요.
5. 추천이 1개 이상이면 bundle={ days: 예상 대여일수(1~30 정수), total: 0 }으로 설정하세요(총액은 서버가 재계산합니다).
6. quick_replies는 사용자가 다음으로 누를 만한 짧은 한국어 버튼 2~4개를 배열로 제공하세요.`;

    const aiRes = await runStructuredAI({
      schema: ChatSchema,
      system: systemPrompt,
      userMessages: messages,
      timeoutMs: 7500,
    });

    let result;
    let source = 'fallback';
    if (aiRes?.data) {
      result = aiRes.data;
      source = 'ai';
      outcome = 'success';
    } else {
      result = fallbackChat(messages, catalog);
      source = 'fallback';
      outcome = 'fallback';
    }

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
      const perDay = validRecs.reduce((sum, r) => sum + catalogMap.get(r.id).day_rate, 0);
      bundle = { days, total: perDay * days };
    }

    const quickReplies = (result.quick_replies || [])
      .filter((q) => typeof q === 'string' && q.trim().length > 0)
      .slice(0, 4);

    return Response.json({
      reply: result.reply,
      ask: validRecs.length > 0 ? null : result.ask || null,
      recommendations: validRecs,
      bundle,
      quick_replies:
        quickReplies.length >= 2
          ? quickReplies
          : ['더 저렴하게', '쿨러도 필요해요', '여행 캐리어 볼래요'],
      _meta: { source },
    });
  } catch (err) {
    console.error('[api/chat] error:', err?.message || err);
    outcome = 'error_fallback';
    const catalog = await loadCatalogFromSupabase();
    return Response.json({ ...fallbackChat([], catalog), _meta: { source: 'fallback' } });
  } finally {
    metric('ai.chat', 1, { outcome });
    metric('ai.chat.duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
}
