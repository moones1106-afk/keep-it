import { metric } from '@vercel/functions';
import { AIError, AnalyzeSchema, runStructuredAI } from '../lib/ai.js';

const SYSTEM_PROMPT = `당신은 중고 물품 감정사이자 공유 대여 가격 분석가입니다.
사용자가 올린 물품 사진을 보고 KEEP IT(키빗) 보관·대여 분석 결과를 정해진 형식으로 반환하세요.

규칙:
1. 사진에 실제로 보이는 것만 근거로 판단하세요. 브랜드가 불확실하면 model_guess는 일반 명칭(예: "릴렉스 체어", "하드 캐리어")으로 쓰세요.
2. status 판정:
   - 보관 불가 품목이면 status="blocked", blocked={type, reason}을 채우세요.
     불가 유형(type)은 반드시 "음식물"(식품·음료·사료), "위험물"(가스·인화성 물질·단독 배터리), "귀중품"(현금·귀금속·고가 시계) 중 하나입니다.
   - confidence(0~1)가 0.7 미만이거나, 사진이 흐리거나 여러 물건이 겹쳐 정확히 식별하기 어려우면 status="retry", retake_reason을 한국어로 구체적으로 채우세요.
   - 그 외 정상 분석 가능하면 status="ok", blocked=null, retake_reason=null.
3. category는 ['골프','캠핑','여행','계절·의류','취미·스포츠','전자기기','기타'] 중 하나, quantity는 1~9 사이 정수입니다.
   size는 접거나 포장해 보관할 때 사진 속 물건 전체(수량 포함)를 합친 부피로 아래 기준에 따라 하나만 고르세요.
   - 소형: 가로+세로+높이 합 100cm 이하(신발 상자~우체국 3호 박스, 레이저 거리측정기 등), 한 손으로 들 수 있어요.
   - 중형: 합 160cm 이하(우체국 5호 박스 정도) 또는 골프 캐디백 풀세트(월 12,000원 기본 등급), 혼자 들 수 있어요.
   - 대형: 합 160cm 초과이거나 무게 25kg 이상이라 혼자 옮기기 어려워요 (골프백 제외).
4. 가격과 수익:
   - 금액은 원 단위 정수, day_rate는 100원 단위로 반올림하세요.
   - 1일 대여료(day_rate)는 보통 신품가(new_price)의 5~12% 범위에서 상태와 수요를 반영해 산정하세요.
   - 월 대여일수(days_per_month)는 수요 높음 6~10일, 보통 3~6일, 낮음 0~3일로 잡으세요.
   - 의류와 침구는 위생 특성상 대여 수요를 낮게 잡으세요.
   - monthly_min, monthly_max는 (day_rate * days_per_month * 0.7)의 약 ±25% 범위 원 단위 정수로 계산하세요.
5. listing 및 earning.reasons:
   - title과 body는 친근한 존댓말(해요체)로 작성하고 과장 표현이나 기계적인 상투어는 쓰지 마세요.
   - body는 2~3문장으로 사진에서 확인되는 물건의 특징, 구성품, 추천 사용 상황을 자연스럽게 적으세요.
   - 키빗의 입고·관리 과정을 언급할 때는 반드시 물건 종류에 맞는 표현만 쓰세요:
     · 골프 장비(클럽 풀세트·캐디백·하드케이스): "그립·헤드 검수와 클리닝 후 보내드려요"
     · 전자기기(노트북·카메라·거리측정기·음향기기 등): "입고 시 작동·배터리 점검과 외관 클리닝 후 보내드려요" ('세척'·'세탁' 표현 절대 금지)
     · 계절·의류·침낭 등 패브릭: "전문 세탁·살균 케어 후 보내드려요"
     · 캠핑·여행·취미·기타 장비: "입고 검수와 클리닝 후 보내드려요"
   - 사용자에게 보이는 listing과 earning.reasons에는 "A등급/B등급/C등급" 같은 등급 판정 문구를 절대 쓰지 마세요(최종 등급은 입고 후 담당자가 확인합니다).
6. item.tags는 사진 속 물건에 실제로 해당하는 짧은 한국어 태그 3~5개입니다.
   - 첫 번째는 용도(예: "캠핑", "여행", "육아", "운동"), 나머지는 물건 종류·인원·특징(예: "팝업 텐트", "2~3인", "설치 간편")으로 쓰세요.
   - 태그 하나는 8자 이내로 쓰고, 물건과 관계없는 분류(예: 텐트에 "전자기기", "의류")는 절대 넣지 마세요.`;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(Number(n)) ? Number(n) : lo));
const won = (n) => Math.max(0, Math.round(Number(n) || 0));

function normalizeResult(raw) {
  const out = structuredClone(raw);
  out.confidence = clamp(out.confidence, 0, 1);
  out.item.quantity = Math.round(clamp(out.item.quantity, 1, 9));
  out.item.tags = (out.item.tags || [])
    .map((t) => String(t).trim().replace(/^#/, ''))
    .filter((t, i, a) => t && t.length <= 10 && a.indexOf(t) === i)
    .slice(0, 5);
  for (const k of ['new_price', 'used_min', 'used_max']) out.price[k] = won(out.price[k]);
  out.earning.day_rate = Math.round(won(out.earning.day_rate) / 100) * 100;
  out.earning.days_per_month = clamp(out.earning.days_per_month, 0, 30);
  out.earning.monthly_min = won(out.earning.monthly_min);
  out.earning.monthly_max = won(out.earning.monthly_max);
  if (out.status === 'ok' && out.confidence < 0.7) {
    out.status = 'retry';
    out.retake_reason =
      out.retake_reason || '사진이 흐리거나 물건이 겹쳐 보여서 정확히 알아보기 어려워요.';
  }
  const expectedMonthly = Math.round(out.earning.day_rate * out.earning.days_per_month * 0.7);
  if (
    !out.earning.monthly_min ||
    !out.earning.monthly_max ||
    out.earning.monthly_min > out.earning.monthly_max
  ) {
    out.earning.monthly_min = Math.round((expectedMonthly * 0.75) / 1000) * 1000;
    out.earning.monthly_max = Math.round((expectedMonthly * 1.25) / 1000) * 1000;
  }
  return out;
}

const FAIL_MESSAGE = {
  timeout: '30초 안에 분석을 끝내지 못했어요. 다시 시도해 주세요.',
  refusal: '이 사진은 분석할 수 없어요. 다른 사진으로 다시 시도해 주세요.',
  not_configured: 'AI 분석이 아직 준비되지 않았어요. 잠시 후 다시 시도해 주세요.',
};

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'error';
  let status = 'none';

  try {
    const body = await request.json().catch(() => ({}));
    const images = Array.isArray(body.images)
      ? body.images.filter((s) => typeof s === 'string' && s.length > 32).slice(0, 3)
      : [];
    const region = typeof body.region === 'string' && body.region.trim() ? body.region.trim() : '서울 성동구';
    const season = typeof body.season === 'string' && body.season.trim() ? body.season.trim() : '12월';

    if (images.length === 0) {
      outcome = 'bad_request';
      return Response.json({ error: '분석할 사진이 필요해요.', retryable: false }, { status: 400 });
    }

    const aiRes = await runStructuredAI({
      schema: AnalyzeSchema,
      system: SYSTEM_PROMPT,
      userMessages: [
        {
          role: 'user',
          content: `지역: ${region}\n시기: ${season}\n첨부된 물품 사진(${images.length}장)을 분석해 KEEP IT 보관·대여 감정 결과를 작성해 주세요.`,
        },
      ],
      images,
      effort: 'low',
    });

    const normalized = normalizeResult(aiRes.data);
    outcome = 'success';
    status = normalized.status;
    console.log(
      '[api/analyze]',
      JSON.stringify({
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
      _meta: { source: 'ai', model: aiRes.model, ms: aiRes.ms },
    });
  } catch (err) {
    const code = err instanceof AIError ? err.code : 'error';
    outcome = code;
    console.error('[api/analyze] failed:', code, err?.message || err);
    return Response.json(
      { error: FAIL_MESSAGE[code] || '분석 중 문제가 생겼어요. 다시 시도해 주세요.', code, retryable: true },
      { status: code === 'timeout' ? 504 : 503 }
    );
  } finally {
    metric('ai.analyze', 1, { outcome, status });
    metric('ai.analyze.duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
}
