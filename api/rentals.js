import { metric } from '@vercel/functions';
import { createSupabaseClient, getSessionId } from '../lib/supabase.js';

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'error';

  try {
    const sessionId = getSessionId(request);
    if (!sessionId) {
      outcome = 'bad_request';
      return Response.json({ ok: false, error: '유효한 세션 ID가 필요해요.' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    if (
      !body ||
      !Array.isArray(body.item_ids) ||
      body.item_ids.length === 0 ||
      !body.start_date ||
      !body.end_date
    ) {
      outcome = 'bad_request';
      return Response.json({ ok: false, error: '대여 주문 정보가 누락되었어요.' }, { status: 400 });
    }

    const sb = createSupabaseClient(sessionId);
    if (!sb) {
      outcome = 'no_db';
      return Response.json({ ok: true, persisted: false });
    }

    const row = {
      client_session_id: sessionId,
      item_ids: body.item_ids.map((id) => String(id).slice(0, 32)).slice(0, 20),
      start_date: String(body.start_date).slice(0, 10),
      end_date: String(body.end_date).slice(0, 10),
      days: Math.max(1, Math.min(30, Math.round(Number(body.days) || 1))),
      ship_type: body.ship_type === 'quick' ? 'quick' : 'fast',
      ship_addr: String(body.ship_addr || '').slice(0, 240),
      rent_fee: Math.max(0, Math.round(Number(body.rent_fee) || 0)),
      deposit: Math.max(0, Math.round(Number(body.deposit) || 0)),
      ship_fee: Math.max(0, Math.round(Number(body.ship_fee) || 0)),
      service_fee: Math.max(0, Math.round(Number(body.service_fee) || 0)),
      total_amount: Math.max(0, Math.round(Number(body.total_amount) || 0)),
      pay_method: String(body.pay_method || 'kakao').slice(0, 30),
    };

    // 받는·반납 방법 (20261206000001 마이그레이션 컬럼)
    const methods = {
      receive_method: body.receive_method === 'store' ? 'store' : 'parcel',
      return_method: body.return_method === 'store' ? 'store' : 'door',
      store_discount: Math.max(0, Math.round(Number(body.store_discount) || 0)),
    };

    const insert = (r) =>
      sb.from('rental_orders').insert(r).select('id, item_ids, start_date, end_date, total_amount, created_at').single();

    let { data, error } = await insert({ ...row, ...methods });
    // 마이그레이션 적용 전이면 새 컬럼 없이 한 번 더 저장
    if (error && /column|schema cache/i.test(error.message || '')) {
      console.warn('[api/rentals] method columns missing, retrying without them:', error.message);
      ({ data, error } = await insert(row));
    }

    if (error) {
      console.error('[api/rentals] insert error:', error.message);
      outcome = 'db_error';
      return Response.json({ ok: false, error: error.message }, { status: 500 });
    }

    outcome = 'success';
    return Response.json({ ok: true, persisted: true, order: data });
  } catch (err) {
    console.error('[api/rentals] unexpected error:', err?.message || err);
    outcome = 'error';
    return Response.json({ ok: false, error: '주문 저장 중 오류가 발생했어요.' }, { status: 500 });
  } finally {
    metric('rentals.order_created', 1, { outcome });
    metric('rentals.order_duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
}
