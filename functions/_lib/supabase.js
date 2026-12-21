/**
 * Lightweight, edge-compatible Supabase REST + Auth client using Web fetch().
 */

export function getSupabaseEnv(env = {}) {
  const url = (
    env.SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    ''
  ).trim().replace(/\/+$/, '');

  const anonKey = (
    env.SUPABASE_ANON_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const serviceKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();

  const key = serviceKey || anonKey;

  return {
    url,
    anonKey,
    serviceKey,
    key,
    hasUrl: Boolean(url),
    hasAnonKey: Boolean(anonKey),
    hasServiceKey: Boolean(serviceKey),
    configured: Boolean(url && key)
  };
}

export async function sbRequest(env, path, { method = 'GET', body, headers = {}, useAnon = false } = {}) {
  const cfg = getSupabaseEnv(env);
  if (!cfg.configured) {
    throw new Error('Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Cloudflare Pages environment variables.');
  }

  const authKey = useAnon && cfg.anonKey ? cfg.anonKey : cfg.key;
  const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: authKey,
      Authorization: `Bearer ${authKey}`,
      'Content-Type': 'application/json',
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const msg =
      (data && typeof data === 'object' && (data.message || data.error_description || data.error || data.hint)) ||
      text ||
      `Supabase HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function sbAuthPassword(env, email, password) {
  const cfg = getSupabaseEnv(env);
  if (!cfg.configured) return null;

  const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: cfg.key,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, password })
  });

  if (!res.ok) return null;
  return res.json().catch(() => null);
}

export async function sbAuthGetUser(env, token) {
  const cfg = getSupabaseEnv(env);
  if (!cfg.configured || !token) return null;

  const res = await fetch(`${cfg.url}/auth/v1/user`, {
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${token}`
    }
  });

  if (!res.ok) return null;
  return res.json().catch(() => null);
}
