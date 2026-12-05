import { createSupabaseClient, getSessionId, loadCatalogFromSupabase } from '../lib/supabase.js';

export async function GET(request) {
  try {
    const sessionId = getSessionId(request);
    const catalog = await loadCatalogFromSupabase();
    let storedApplications = [];

    if (sessionId) {
      const sb = createSupabaseClient(sessionId);
      if (sb) {
        const { data, error } = await sb
          .from('storage_applications')
          .select(
            'id, art_key, photo_url, item_name, category, size, quantity, lend, period_months, monthly_income, storage_fee, monthly_net, pickup_date, pickup_slot, status, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(20);
        if (error) {
          console.error('[api/bootstrap] storage_applications error:', error.message);
        } else if (Array.isArray(data)) {
          storedApplications = data;
        }
      }
    }

    return Response.json({
      ok: true,
      supabaseConnected: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY),
      catalog,
      storedApplications,
    });
  } catch (err) {
    console.error('[api/bootstrap] error:', err?.message || err);
    return Response.json({ ok: false, catalog: [], storedApplications: [] }, { status: 200 });
  }
}
