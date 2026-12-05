import { metric } from '@vercel/functions';
import { AnalyzeSchema, fallbackAnalyze, runStructuredAI } from '../lib/ai.js';

const SYSTEM_PROMPT = `당신은 중고 물품 감정사이자 공유 대여 가격 분석가입니다.
사용자가 올린 물품 사진을 보고 KEEP IT(키빗) 보관·대여 분석 결과를 JSON으로만 반환하세요.

규칙:
1. 사진에 실제로 보이는 것만 근거로 판단하세요. 브랜드가 불확실하면 model_guess는 일반 명칭(예: "릴렉스 체어", "하드 캐리어")으로 쓰세요.
2. status 판정:
   - 보관 불가 품목이면 status="blocked", blocked={type, reason}을 채우세요.
     불가 유형(type)은 반드시 "음식물"(식품·음료·사료), "위험물"(가스·인화성 물질·단독 배터리), "귀중품"(현금·귀금속·고가 시계) 중 하나입니다.
   - confidence가 0.7 미만이거나, 사진이 흐리거나 여러 물건이 겹쳐 정확히 식별하기 어려우면 status="retry", retake_reason을 한국어로 구체적으로 채우세요.
   - 그 외 정상 분석 가능하면 status="ok", blocked=null, retake_reason=null.
3. category는 반드시 ['캠핑','여행','계절·의류','취미·스포츠','전자기기','기타'] 중 하나, size는 ['소형','중형','대형'] 중 하나만 선택하세요.
4. 가격과 수익:
   - 금액은 원 단위 정수, day_rate는 100원 단위로 반올림하세요.
   - 1일 대여료(day_rate)는 보통 신품가(new_price)의 5~12% 범위에서 상태와 수요를 반영해 산정하세요.
   - 월 대여일수(days_per_month)는 수요 높음 6~10일, 보통 3~6일, 낮음 0~3일로 잡으세요.
   - 의류와 침구는 위생 특성상 대여 수요를 낮게 잡으세요.
   - monthly_min, monthly_max는 (day_rate * days_per_month * 0.7)의 약 ±25% 범위 원 단위 정수로 계산하세요.
5. listing 및 earning.reasons:
   - title과 body는 친근한 존댓말(해요체)로 작성하고 과장 표현은 쓰지 마세요.
   - body는 2~3문장으로 작성하며 "키빗 검수 후 세척"한다는 내용을 자연스럽게 포함하세요.
   - 사용자에게 보이는 listing과 earning.reasons에는 "A등급/B등급/C등급" 같은 등급 판정 문구를 절대 쓰지 마세요(최종 등급은 입고 후 담당자가 확인합니다).`;

function normalizeResult(raw) {
  const out = structuredClone(raw);
  out.earning.day_rate = Math.max(0, Math.round((out.earning.day_rate || 0) / 100) * 100);
  if (out.status === 'ok' && out.confidence < 0.7) {
    out.status = 'retry';
    out.retake_reason =
      out.retake_reason || '사진이 흐리거나 물건이 겹쳐 보여서 정확히 알아보기 어려워요.';
  }
  const expectedMonthly = Math.round(out.earning.day_rate * out.earning.days_per_month * 0.7);
  if (!out.earning.monthly_min || !out.earning.monthly_max) {
    out.earning.monthly_min = Math.round((expectedMonthly * 0.75) / 1000) * 1000;
    out.earning.monthly_max = Math.round((expectedMonthly * 1.25) / 1000) * 1000;
  }
  return out;
}

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'fallback';
  let status = 'ok';

  try {
    const body = await request.json().catch(() => ({}));
    const images = Array.isArray(body.images)
      ? body.images.filter((s) => typeof s === 'string' && s.length > 32).slice(0, 3)
      : [];
    const region = typeof body.region === 'string' && body.region.trim() ? body.region.trim() : '서울 성동구';
    const season = typeof body.season === 'string' && body.season.trim() ? body.season.trim() : '12월';

    if (images.length === 0) {
      outcome = 'bad_request';
      return Response.json({ error: '분석할 사진이 필요해요.' }, { status: 400 });
    }

    const aiRes = await runStructuredAI({
      schema: AnalyzeSchema,
      system: SYSTEM_PROMPT,
      userMessages: [
        {
          role: 'user',
          content: `지역: ${region}\n시기: ${season}\n첨부된 물품 사진(${images.length}장)을 분석해 KEEP IT 보관·대여 감정 결과를 JSON으로 작성해 주세요.`,
        },
      ],
      images,
      timeoutMs: 15000,
    });

    if (aiRes?.data) {
      const normalized = normalizeResult(aiRes.data);
      outcome = 'success';
      status = normalized.status;
      console.log(
        '[api/analyze]',
        JSON.stringify({
          source: 'ai',
          status: normalized.status,
          confidence: normalized.confidence,
          item: normalized.item?.name,
          category: normalized.item?.category,
          imgBytes: images[0]?.length || 0,
          ms: Math.round(performance.now() - startedAt),
        })
      );
      return Response.json({
        status: normalized.status,
        item: normalized.item,
        demand: normalized.demand,
        earning: normalized.earning,
        listing: normalized.listing,
        blocked: normalized.blocked,
        retake_reason: normalized.retake_reason,
        _inspection_draft: {
          ai_grade_draft: normalized.condition?.grade || null,
          ai_condition_note: normalized.condition?.note || null,
          ai_confidence: normalized.confidence ?? null,
          price_estimate: normalized.price || null,
        },
        _meta: { source: 'ai' },
      });
    }

    const fb = fallbackAnalyze();
    outcome = 'fallback';
    status = fb.status;
    console.log(
      '[api/analyze]',
      JSON.stringify({
        source: 'fallback',
        imgBytes: images[0]?.length || 0,
        ms: Math.round(performance.now() - startedAt),
      })
    );
    return Response.json({
      status: fb.status,
      item: fb.item,
      demand: fb.demand,
      earning: fb.earning,
      listing: fb.listing,
      blocked: fb.blocked,
      retake_reason: fb.retake_reason,
      _inspection_draft: {
        ai_grade_draft: fb.condition?.grade || null,
        ai_condition_note: fb.condition?.note || null,
        ai_confidence: fb.confidence ?? null,
        price_estimate: fb.price || null,
      },
      _meta: { source: 'fallback' },
    });
  } catch (err) {
    console.error('[api/analyze] error:', err?.message || err);
    const fb = fallbackAnalyze();
    outcome = 'error_fallback';
    status = fb.status;
    return Response.json({ ...fb, _meta: { source: 'fallback' } });
  } finally {
    metric('ai.analyze', 1, { outcome, status });
    metric('ai.analyze.duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
}
