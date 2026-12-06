import crypto from 'node:crypto';
import { metric } from '@vercel/functions';
import { createSupabaseClient, getSessionId } from '../lib/supabase.js';

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'error';
  let lendFlag = 'true';

  try {
    const sessionId = getSessionId(request);
    if (!sessionId) {
      outcome = 'bad_request';
      return Response.json({ ok: false, error: '유효한 세션 ID가 필요해요.' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    if (!body || !body.item_name || !body.pickup_date || !body.pickup_addr || !body.pickup_addr_detail) {
      outcome = 'bad_request';
      return Response.json({ ok: false, error: '필수 신청 정보가 누락되었어요.' }, { status: 400 });
    }

    lendFlag = String(Boolean(body.lend));
    const sb = createSupabaseClient(sessionId);
    if (!sb) {
      outcome = 'no_db';
      return Response.json({ ok: true, persisted: false });
    }

    let photoUrl = null;
    if (typeof body.photo === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(body.photo)) {
      const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(body.photo);
      if (match) {
        const mimeType = match[1];
        const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
        const filePath = `${sessionId}/${crypto.randomUUID()}.${ext}`;
        const buffer = Buffer.from(match[2], 'base64');

        if (buffer.byteLength <= 4 * 1024 * 1024) {
          const { error: uploadErr } = await sb.storage
            .from('item-photos')
            .upload(filePath, buffer, { contentType: mimeType, upsert: false });
          if (uploadErr) {
            console.error('[api/storage] photo upload failed:', uploadErr.message);
          } else {
            const { data: pub } = sb.storage.from('item-photos').getPublicUrl(filePath);
            photoUrl = pub?.publicUrl || null;
          }
        }
      }
    }

    const row = {
      client_session_id: sessionId,
      art_key: String(body.art_key || 'chair').slice(0, 20),
      photo_url: photoUrl,
      item_name: String(body.item_name).slice(0, 120),
      category: String(body.category || '기타').slice(0, 30),
      size: ['소형', '중형', '대형'].includes(body.size) ? body.size : '중형',
      quantity: Math.max(1, Math.min(99, Math.round(Number(body.quantity) || 1))),
      lend: Boolean(body.lend),
      period_months: [1, 3, 6, 12].includes(Number(body.period_months)) ? Number(body.period_months) : 3,
      day_rate: Math.max(0, Math.round(Number(body.day_rate) || 0)),
      days_per_month: Number.isFinite(Number(body.days_per_month))
        ? Math.max(0, Math.min(30, Number(body.days_per_month)))
        : 0,
      monthly_income: Math.round(Number(body.monthly_income) || 0),
      storage_fee: Math.round(Number(body.storage_fee) || 12000),
      monthly_net: Math.round(Number(body.monthly_net) || 0),
      listing_title: body.listing_title ? String(body.listing_title).slice(0, 160) : null,
      listing_body: body.listing_body ? String(body.listing_body).slice(0, 1000) : null,
      ai_analysis: body.ai_analysis && typeof body.ai_analysis === 'object' ? body.ai_analysis : null,
      inspection_status: '검수 대기',
      ai_grade_draft:
        body.ai_analysis?._inspection_draft?.ai_grade_draft ||
        body.ai_analysis?.condition?.grade ||
        null,
      ai_confidence:
        typeof body.ai_analysis?._inspection_draft?.ai_confidence === 'number'
          ? body.ai_analysis._inspection_draft.ai_confidence
          : typeof body.ai_analysis?.confidence === 'number'
            ? body.ai_analysis.confidence
            : null,
      confirmed_grade: null,
      pickup_date: String(body.pickup_date).slice(0, 10),
      pickup_slot: String(body.pickup_slot || '오전').slice(0, 20),
      pickup_addr: String(body.pickup_addr).slice(0, 200),
      pickup_addr_detail: String(body.pickup_addr_detail).slice(0, 200),
      pickup_memo: body.pickup_memo ? String(body.pickup_memo).slice(0, 200) : null,
      pay_method: String(body.pay_method || 'card').slice(0, 30),
      status: '수거 예정',
    };

    // 가격·플랜 정보 (20261206000001 마이그레이션 컬럼)
    const int = (v) => Math.max(0, Math.round(Number(v) || 0));
    const pricing = {
      plan: ['safe', 'basic', 'profit'].includes(body.plan) ? body.plan : null,
      protection: ['basic', 'plus'].includes(body.protection) ? body.protection : null,
      protection_fee: int(body.protection_fee),
      est_value_min: body.est_value_min ? int(body.est_value_min) : null,
      est_value_max: body.est_value_max ? int(body.est_value_max) : null,
      demand_level: ['높음', '보통', '낮음'].includes(body.demand_level) ? body.demand_level : null,
      rent_3d_owner: int(body.rent_3d_owner),
      per_rental_income: int(body.per_rental_income),
      pickup_method: body.pickup_method === 'self' ? 'self' : 'visit',
      pickup_fee: int(body.pickup_fee),
      new_price: body.new_price ? int(body.new_price) : null,
    };

    const insert = (r) =>
      sb.from('storage_applications').insert(r).select('id, photo_url, item_name, pickup_date, status, created_at').single();

    let { data, error } = await insert({ ...row, ...pricing });
    // 마이그레이션 적용 전이면 새 컬럼 없이 한 번 더 저장
    if (error && /column|schema cache/i.test(error.message || '')) {
      console.warn('[api/storage] pricing columns missing, retrying without them:', error.message);
      ({ data, error } = await insert(row));
    }

    if (error) {
      console.error('[api/storage] insert error:', error.message);
      outcome = 'db_error';
      return Response.json({ ok: false, error: error.message }, { status: 500 });
    }

    outcome = 'success';
    return Response.json({ ok: true, persisted: true, application: data });
  } catch (err) {
    console.error('[api/storage] unexpected error:', err?.message || err);
    outcome = 'error';
    return Response.json({ ok: false, error: '저장 중 오류가 발생했어요.' }, { status: 500 });
  } finally {
    metric('storage.application_created', 1, { outcome, lend: lendFlag });
    metric('storage.application_duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
}
