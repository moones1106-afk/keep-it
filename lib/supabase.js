import { createClient } from '@supabase/supabase-js';
import { DEFAULT_CATALOG } from './catalog.js';

export function getSessionId(request) {
  const raw = request.headers.get('x-client-session-id') || '';
  const cleaned = raw.trim().slice(0, 64);
  return /^[A-Za-z0-9_-]{16,64}$/.test(cleaned) ? cleaned : '';
}

export function createSupabaseClient(sessionId = '') {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: sessionId ? { 'x-client-session-id': sessionId } : {},
    },
  });
}

export async function loadCatalogFromSupabase() {
  const sb = createSupabaseClient();
  if (!sb) return DEFAULT_CATALOG;

  try {
    const { data, error } = await sb
      .from('rental_catalog')
      .select('*')
      .order('sort_order', { ascending: true });
    if (error || !Array.isArray(data) || data.length === 0) {
      if (error) console.error('[supabase] rental_catalog query failed:', error.message);
      return DEFAULT_CATALOG;
    }
    const byId = new Map(data.map((r) => [r.id, r]));
    for (const item of DEFAULT_CATALOG) {
      byId.set(item.id, { ...byId.get(item.id), ...item });
    }
    return Array.from(byId.values()).sort((a, b) => (a.sort_order ?? 999) - (b.sort_order ?? 999));
  } catch (err) {
    console.error('[supabase] rental_catalog unexpected error:', err?.message || err);
    return DEFAULT_CATALOG;
  }
}
