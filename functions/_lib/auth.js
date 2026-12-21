import { sbAuthGetUser, sbAuthPassword, getSupabaseEnv } from './supabase.js';

const TOKEN_EXPIRY_SECONDS = 7 * 24 * 60 * 60;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function b64uEncodeBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uEncodeJson(obj) {
  return b64uEncodeBytes(textEncoder.encode(JSON.stringify(obj)));
}

function b64uDecodeBytes(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function getJwtSecret(env = {}) {
  return env.JWT_SECRET || 'yimaru-consulting-secure-jwt-secret-key-2026-prod';
}

async function constantTimeEqual(a, b) {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(String(a))),
    crypto.subtle.digest('SHA-256', textEncoder.encode(String(b)))
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export async function signToken(env, user) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64uEncodeJson({ alg: 'HS256', typ: 'JWT' });
  const payload = b64uEncodeJson({
    id: user.id,
    email: user.email,
    role: user.role || 'admin',
    name: user.name || 'Admin',
    iat: now,
    exp: now + TOKEN_EXPIRY_SECONDS
  });
  const signingInput = `${header}.${payload}`;
  const key = await importHmacKey(getJwtSecret(env));
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(signingInput));
  return `${signingInput}.${b64uEncodeBytes(new Uint8Array(sig))}`;
}

export async function verifyToken(env, token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;

    const [headerB64, payloadB64, sigB64] = parts;
    const key = await importHmacKey(getJwtSecret(env));
    const sigBytes = b64uDecodeBytes(sigB64);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      textEncoder.encode(`${headerB64}.${payloadB64}`)
    );
    if (!valid) return null;

    const payload = JSON.parse(textDecoder.decode(b64uDecodeBytes(payloadB64)));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function authenticateAdmin(env, email, password) {
  if (!email || !password) {
    throw new Error('Email and password are required');
  }

  // 1. Try Supabase Auth first if configured
  if (getSupabaseEnv(env).configured) {
    try {
      const data = await sbAuthPassword(env, email, password);
      if (data?.user) {
        const user = {
          id: data.user.id,
          email: data.user.email,
          role: data.user.role || 'admin',
          name: data.user.user_metadata?.name || data.user.email.split('@')[0]
        };
        return {
          user,
          token: data.access_token || (await signToken(env, user))
        };
      }
    } catch (err) {
      console.warn('[Auth] Supabase auth attempt failed, checking configured admin credentials:', err.message);
    }
  }

  // 2. Fallback to configured Admin credentials (edge-fast constant-time comparison)
  const expectedEmail = (env.ADMIN_EMAIL || 'admin@yimaru.com').trim().toLowerCase();
  const expectedPassword = env.ADMIN_PASSWORD || 'AdminYimaru2026!';

  const emailMatches = email.trim().toLowerCase() === expectedEmail;
  const passwordMatches = await constantTimeEqual(password, expectedPassword);

  if (!emailMatches || !passwordMatches) {
    throw new Error('Invalid email or password');
  }

  const user = {
    id: 'admin-1',
    email: env.ADMIN_EMAIL || 'admin@yimaru.com',
    role: 'super_admin',
    name: 'Yimaru Admin'
  };

  return {
    user,
    token: await signToken(env, user)
  };
}

export async function requireAuth(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token) return null;

  // Check fast local HS256 JWT first
  const decoded = await verifyToken(env, token);
  if (decoded) {
    return decoded;
  }

  // Fallback to Supabase Auth verification
  if (getSupabaseEnv(env).configured) {
    const sbUser = await sbAuthGetUser(env, token);
    if (sbUser?.id) {
      return {
        id: sbUser.id,
        email: sbUser.email,
        role: sbUser.role || 'admin',
        name: sbUser.user_metadata?.name || (sbUser.email ? sbUser.email.split('@')[0] : 'Admin')
      };
    }
  }

  return null;
}
