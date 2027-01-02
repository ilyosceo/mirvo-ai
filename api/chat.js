import crypto from 'node:crypto';
import { getCache } from '@vercel/functions';

export const maxDuration = 300;

/* ============================================================================
   PRODUCTION SECURITY LAYER:
   - Persistent Backend Store: Upstash Redis REST (if configured) -> Vercel Runtime Cache (`sin1`) -> bounded Map
   - Cryptographic Firebase ID Token verification (Google Public JWKS + Node RSA-SHA256)
   - Server-Signed HttpOnly Cookie (`mirvo_gt_sig`) + IP Hash 1-minute/5-hour Guest Trial Engine
   - Distributed IP & per-UID Rate Limiting + Strict Origin Guard
   ============================================================================ */
const FIREBASE_PROJECT_ID = 'mirvo-uz';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const GUEST_TRIAL_COOKIE_NAME = 'mirvo_gt_v2';
const PRO_PLAN_COOKIE_NAME = 'mirvo_pro_sig';
const ACCOUNT_SESSION_COOKIE_NAME = 'mirvo_ls_v2';
const GUEST_TRIAL_DURATION_MS = 60 * 1000;
const GUEST_TRIAL_COOLDOWN_MS = 5 * 60 * 60 * 1000;
const PRO_LESSON_DURATION_MS = 10 * 60 * 1000;
const PRO_COOLDOWN_MS = 45 * 60 * 1000;
const PRO_SUBSCRIPTION_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const GUEST_TRIAL_TTL_SEC = Math.ceil((GUEST_TRIAL_DURATION_MS + GUEST_TRIAL_COOLDOWN_MS) / 1000) + 120;
const GUEST_TRIAL_VOICE_GRACE_MS = 4500;
const GUEST_TRIAL_MAX_VOICE_TURNS = 10;
const ALLOWED_GUEST_TRIAL_SLUGS = new Set([
  'hosila-integral',
  'arximed-kuchi',
  'galiley-erkin-tushish',
  'trigonometriya-sodda',
]);
const ALLOWED_ORIGINS_RE =
  /^https?:\/\/(?:(?:www\.)?mirvo\.uz|mirvo-ai(?:-[a-z0-9-]+)?\.vercel\.app|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)$/i;

const localKvFallback = new Map();
let cachedFirebaseJwks = null;
let cachedFirebaseJwksExpiryMs = 0;

function getServerSigningSecret() {
  const seed =
    String(process.env.MIRVO_INTERNAL_SECRET || '').trim() ||
    String(process.env.GEMINI_API_KEY_1 || '').trim() ||
    String(process.env.GEMINI_API_KEYS || '').trim() ||
    'mirvo-ephemeral-signing-key-v1';
  return crypto.createHash('sha256').update(`mirvo-hmac-v1:${seed}`).digest();
}

function getUpstashRestConfig() {
  const url = String(
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const token = String(
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || ''
  ).trim();
  if (!url || !token) return null;
  return { url, token };
}

function getVercelRuntimeCacheSafe() {
  try {
    return getCache({ namespace: 'mirvo-sec-v1' });
  } catch {
    return null;
  }
}

function pruneLocalKvFallback(nowMs) {
  if (localKvFallback.size <= 3500) return;
  for (const [k, entry] of localKvFallback.entries()) {
    if (!entry || entry.expiresAtMs <= nowMs) {
      localKvFallback.delete(k);
    }
  }
}

async function kvGetJson(key) {
  const upstash = getUpstashRestConfig();
  if (upstash) {
    try {
      const resp = await fetch(`${upstash.url}/get/${encodeURIComponent(key)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${upstash.token}` },
      });
      if (resp.ok) {
        const data = await resp.json();
        if (typeof data?.result === 'string' && data.result) {
          return JSON.parse(data.result);
        }
        return null;
      }
    } catch {
      // fall through cleanly to Vercel Runtime Cache
    }
  }

  const runtimeCache = getVercelRuntimeCacheSafe();
  if (runtimeCache) {
    try {
      const val = await runtimeCache.get(key);
      if (val && typeof val === 'object') return val;
      if (typeof val === 'string' && val) return JSON.parse(val);
    } catch {
      // fall through to bounded local fallback
    }
  }

  const nowMs = Date.now();
  const local = localKvFallback.get(key);
  if (!local) return null;
  if (local.expiresAtMs <= nowMs) {
    localKvFallback.delete(key);
    return null;
  }
  return local.value;
}

async function kvSetJson(key, value, ttlSec) {
  const safeTtl = Math.max(5, Math.floor(Number(ttlSec) || 60));
  const upstash = getUpstashRestConfig();
  if (upstash) {
    try {
      const payload = JSON.stringify(['SET', key, JSON.stringify(value), 'EX', String(safeTtl)]);
      const resp = await fetch(upstash.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstash.token}`,
          'Content-Type': 'application/json',
        },
        body: payload,
      });
      if (resp.ok) {
        return true;
      }
    } catch {
      // fall through cleanly to Vercel Runtime Cache
    }
  }

  const runtimeCache = getVercelRuntimeCacheSafe();
  if (runtimeCache) {
    try {
      await runtimeCache.set(key, value, { ttl: safeTtl });
      return true;
    } catch {
      // fall through to bounded local fallback
    }
  }

  const nowMs = Date.now();
  pruneLocalKvFallback(nowMs);
  localKvFallback.set(key, { value, expiresAtMs: nowMs + safeTtl * 1000 });
  return true;
}

async function checkDistributedRateLimit(bucketKey, maxRequests, windowSec) {
  const nowMs = Date.now();
  const safeWindowSec = Math.max(10, Math.floor(windowSec));
  const windowId = Math.floor(nowMs / (safeWindowSec * 1000));
  const fullKey = `rl:${bucketKey}:${windowId}`;
  const resetAtMs = (windowId + 1) * safeWindowSec * 1000;
  const retryAfterSec = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));

  const upstash = getUpstashRestConfig();
  if (upstash) {
    try {
      const resp = await fetch(`${upstash.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstash.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', fullKey],
          ['EXPIRE', fullKey, String(safeWindowSec + 5)],
        ]),
      });
      if (resp.ok) {
        const arr = await resp.json();
        const count = Number(arr?.[0]?.result || 1);
        return {
          allowed: count <= maxRequests,
          remaining: Math.max(0, maxRequests - count),
          retryAfterSec,
        };
      }
    } catch {
      // fall through to Runtime Cache
    }
  }

  const existing = await kvGetJson(fullKey);
  const nextCount = (Number(existing?.count) || 0) + 1;
  await kvSetJson(fullKey, { count: nextCount }, safeWindowSec + 5);
  return {
    allowed: nextCount <= maxRequests,
    remaining: Math.max(0, maxRequests - nextCount),
    retryAfterSec,
  };
}

function getTrustedClientIp(req) {
  const vff = req.headers?.['x-vercel-forwarded-for'];
  if (typeof vff === 'string' && vff.trim()) {
    return vff.split(',')[0].trim();
  }
  const realIp = req.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function getClientIpHash(req) {
  const ip = getTrustedClientIp(req);
  return crypto
    .createHmac('sha256', getServerSigningSecret())
    .update(`ip:${ip}`)
    .digest('hex')
    .slice(0, 24);
}

function parseCookies(req) {
  const out = {};
  const raw = String(req.headers?.cookie || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function signGuestTrialCookiePayload(rec) {
  const compact = {
    v: 1,
    sid: rec.sid,
    slug: rec.slug,
    title: String(rec.title || rec.slug).slice(0, 80),
    s: rec.startedAtMs,
    e: rec.expiresAtMs,
    r: rec.resetAtMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getServerSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifyGuestTrialCookieToken(rawToken) {
  if (typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
  const [payloadB64, sigB64] = rawToken.split('.');
  if (!payloadB64 || !sigB64) return null;
  try {
    const expected = crypto
      .createHmac('sha256', getServerSigningSecret())
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.sid !== 'string' ||
      typeof parsed.slug !== 'string' ||
      !Number.isFinite(Number(parsed.s)) ||
      !Number.isFinite(Number(parsed.e)) ||
      !Number.isFinite(Number(parsed.r))
    ) {
      return null;
    }
    return {
      sid: parsed.sid,
      slug: parsed.slug,
      title: String(parsed.title || parsed.slug).slice(0, 80),
      startedAtMs: Number(parsed.s),
      expiresAtMs: Number(parsed.e),
      resetAtMs: Number(parsed.r),
      turnsUsed: 0,
    };
  } catch {
    return null;
  }
}

function appendSetCookieHeader(res, cookieStr) {
  const existing = res.getHeader?.('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

function isSecureRequest(req) {
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') return true;
  return false;
}

function setGuestTrialCookie(req, res, rec, nowMs) {
  const token = signGuestTrialCookiePayload(rec);
  const maxAgeSec = Math.max(60, Math.ceil((rec.resetAtMs - nowMs) / 1000) + 120);
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookieHeader(
    res,
    `${GUEST_TRIAL_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secureFlag}`
  );
}

function clearGuestTrialCookie(req, res) {
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookieHeader(
    res,
    `${GUEST_TRIAL_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`
  );
}

function normalizeServerTrialRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const startedAtMs = Number(raw.startedAtMs);
  const expiresAtMs = Number(raw.expiresAtMs);
  const resetAtMs = Number(raw.resetAtMs);
  if (
    typeof raw.slug !== 'string' ||
    !Number.isFinite(startedAtMs) ||
    !Number.isFinite(expiresAtMs) ||
    !Number.isFinite(resetAtMs)
  ) {
    return null;
  }
  return {
    sid: typeof raw.sid === 'string' && raw.sid ? raw.sid : 'ip',
    slug: raw.slug,
    title: typeof raw.title === 'string' && raw.title ? raw.title : raw.slug,
    startedAtMs,
    expiresAtMs,
    resetAtMs,
    turnsUsed: Math.max(0, Math.floor(Number(raw.turnsUsed) || 0)),
  };
}

function serializeGuestTrialForClient(rec, nowMs) {
  if (!rec) return null;
  const remainingSec = Math.max(0, Math.ceil((rec.expiresAtMs - nowMs) / 1000));
  const exhausted = nowMs >= rec.expiresAtMs || remainingSec <= 0;
  return {
    slug: rec.slug,
    title: rec.title,
    startedAtMs: rec.startedAtMs,
    expiresAtMs: rec.expiresAtMs,
    resetAtMs: rec.resetAtMs,
    remainingSec: exhausted ? 0 : remainingSec,
    exhausted,
  };
}

async function readServerGuestTrial(req, nowMs) {
  const cookies = parseCookies(req);
  const cookieRec = verifyGuestTrialCookieToken(cookies[GUEST_TRIAL_COOKIE_NAME]);
  const ipHash = getClientIpHash(req);

  // Strictly isolate guest trial to THIS browser's signed HttpOnly `sid` cookie.
  // Never share guest cooldown across IP (CGNAT / Wi-Fi shares 1 IP across hundreds of users).
  if (!cookieRec) {
    return { record: null, ipHash, hadStaleCookie: Boolean(cookies[GUEST_TRIAL_COOKIE_NAME]) };
  }

  const sidRaw = cookieRec.sid ? await kvGetJson(`gt:sid:${cookieRec.sid}`) : null;
  const candidates = [cookieRec, normalizeServerTrialRecord(sidRaw)].filter(
    (item) => item && nowMs < item.resetAtMs
  );

  if (candidates.length === 0) {
    return { record: null, ipHash, hadStaleCookie: true };
  }

  candidates.sort((a, b) => b.resetAtMs - a.resetAtMs);
  const winner = { ...candidates[0] };
  for (const c of candidates) {
    if (c.turnsUsed > winner.turnsUsed) winner.turnsUsed = c.turnsUsed;
    if (c.expiresAtMs < winner.expiresAtMs) winner.expiresAtMs = c.expiresAtMs;
  }

  return { record: winner, ipHash, hadStaleCookie: false };
}

async function persistServerGuestTrial(_ipHash, rec, nowMs) {
  const ttlSec = Math.max(60, Math.ceil((rec.resetAtMs - nowMs) / 1000) + 120);
  if (rec.sid) {
    await kvSetJson(`gt:sid:${rec.sid}`, rec, ttlSec);
  }
}

/* ============================================================================
   MIRVO PRO SUBSCRIPTION, 10m/45m & 1m/5h SESSION ENGINE, AI RECEIPT + SMS GATE
   ============================================================================ */
function formatCardNumberDisplay(rawDigits) {
  const digits = String(rawDigits || '').replace(/\D+/g, '');
  if (digits.length !== 16) return String(rawDigits || '').trim();
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)} ${digits.slice(12, 16)}`;
}

function getPaymentConfig() {
  const rawPrice = Number(process.env.MIRVO_PRO_PRICE_UZS || 99000);
  const priceUzs = Number.isFinite(rawPrice) && rawPrice >= 1000 ? Math.round(rawPrice) : 99000;
  const rawCard = String(process.env.MIRVO_PAY_CARD_NUMBER || '').replace(/\D+/g, '');
  const rawHolder = String(process.env.MIRVO_PAY_CARD_HOLDER || '').trim();
  const rawType = String(process.env.MIRVO_PAY_CARD_TYPE || '').trim();
  const hasRealCard = rawCard.length === 16 && rawCard !== '9860000000000000' && rawCard !== '8600000000000000';
  const cardDigits = hasRealCard ? rawCard : '9860000000000000';
  const inferredType = cardDigits.startsWith('8600') || cardDigits.startsWith('5614') ? 'Uzcard' : 'Humo';
  return {
    priceUzs,
    cardDigits,
    cardNumber: formatCardNumberDisplay(cardDigits),
    cardLast4: cardDigits.slice(-4),
    cardHolder: hasRealCard ? rawHolder || 'MIRVO PRO' : 'MIRVO AI (NAMUNA KARTA)',
    cardType: rawType || inferredType,
    isSampleCard: !hasRealCard,
    requiresBankSms: String(process.env.MIRVO_REQUIRE_BANK_SMS || '').trim() === '1',
  };
}

function signGenericCookieJson(obj) {
  const payloadB64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getServerSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifyGenericCookieJson(rawToken) {
  if (typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
  const [payloadB64, sigB64] = rawToken.split('.');
  if (!payloadB64 || !sigB64) return null;
  try {
    const expected = crypto
      .createHmac('sha256', getServerSigningSecret())
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function setSignedHttpOnlyCookie(req, res, name, payloadObj, maxAgeSec) {
  const token = signGenericCookieJson(payloadObj);
  const safeMaxAge = Math.max(60, Math.floor(maxAgeSec));
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookieHeader(
    res,
    `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${safeMaxAge}${secureFlag}`
  );
}

function clearNamedHttpOnlyCookie(req, res, name) {
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookieHeader(
    res,
    `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`
  );
}

function isConfiguredAdminProEmail(email) {
  if (!email) return false;
  const list = String(process.env.MIRVO_PRO_ADMIN_EMAILS || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(String(email).trim().toLowerCase());
}

async function readAccountPlan(req, authedUser, nowMs) {
  if (!authedUser?.uid) {
    return { plan: 'free', proUntilMs: null, activatedAtMs: 0, revoked: false, receiptBanned: false };
  }
  if (isConfiguredAdminProEmail(authedUser.email)) {
    return {
      plan: 'pro',
      proUntilMs: nowMs + PRO_SUBSCRIPTION_DURATION_MS,
      activatedAtMs: nowMs,
      revoked: false,
      receiptBanned: false,
    };
  }
  const cookies = parseCookies(req);
  const cookiePro = verifyGenericCookieJson(cookies[PRO_PLAN_COOKIE_NAME]);
  const kvPro = await kvGetJson(`sub:uid:${authedUser.uid}`);

  if (kvPro && kvPro.uid === authedUser.uid && kvPro.plan === 'revoked') {
    const revokedAt = Number(kvPro.revokedAtMs || 0);
    const cookieActivatedAt = Number(cookiePro?.activatedAtMs || 0);
    if (!cookiePro || cookieActivatedAt <= revokedAt) {
      return {
        plan: 'free',
        proUntilMs: null,
        activatedAtMs: 0,
        revoked: true,
        receiptBanned: Boolean(kvPro.receiptBanned),
      };
    }
  }

  let bestProUntil = 0;
  let bestActivatedAt = 0;
  for (const src of [cookiePro, kvPro]) {
    if (
      src &&
      src.uid === authedUser.uid &&
      src.plan === 'pro' &&
      Number.isFinite(Number(src.proUntilMs)) &&
      Number(src.proUntilMs) > nowMs
    ) {
      if (Number(src.proUntilMs) >= bestProUntil) {
        bestProUntil = Number(src.proUntilMs);
        bestActivatedAt = Math.max(bestActivatedAt, Number(src.activatedAtMs || 0));
      }
    }
  }

  if (bestProUntil > nowMs) {
    return {
      plan: 'pro',
      proUntilMs: bestProUntil,
      activatedAtMs: bestActivatedAt || nowMs,
      revoked: false,
      receiptBanned: Boolean(kvPro?.receiptBanned),
    };
  }
  return {
    plan: 'free',
    proUntilMs: null,
    activatedAtMs: 0,
    revoked: false,
    receiptBanned: Boolean(kvPro?.receiptBanned),
  };
}

async function activateAccountProPlan(req, res, uid, nowMs, meta = {}) {
  const existing = await kvGetJson(`sub:uid:${uid}`);
  const baseStart =
    existing &&
    existing.plan === 'pro' &&
    Number.isFinite(Number(existing.proUntilMs)) &&
    Number(existing.proUntilMs) > nowMs
      ? Number(existing.proUntilMs)
      : nowMs;
  const proUntilMs = baseStart + PRO_SUBSCRIPTION_DURATION_MS;
  const record = {
    v: 1,
    uid,
    plan: 'pro',
    proUntilMs,
    activatedAtMs: nowMs,
    receiptBanned: false,
    receiptId: String(meta.receiptId || '').slice(0, 80),
  };
  const ttlSec = Math.ceil((proUntilMs - nowMs) / 1000) + 86400;
  await kvSetJson(`sub:uid:${uid}`, record, ttlSec);
  // Clear any active Free 5-hour cooldown so newly upgraded Pro user can start immediately!
  await kvSetJson(`ls:uid:${uid}`, { clearedAtMs: nowMs, resetAtMs: 0 }, 60);
  setSignedHttpOnlyCookie(
    req,
    res,
    PRO_PLAN_COOKIE_NAME,
    { v: 1, uid, plan: 'pro', proUntilMs, activatedAtMs: nowMs },
    ttlSec
  );
  clearNamedHttpOnlyCookie(req, res, ACCOUNT_SESSION_COOKIE_NAME);
  return { plan: 'pro', proUntilMs };
}

async function revokeAccountProPlan(uid, nowMs) {
  const safeUid = String(uid || '').trim();
  if (!safeUid) return false;
  const record = {
    v: 1,
    uid: safeUid,
    plan: 'revoked',
    proUntilMs: 0,
    revokedAtMs: nowMs,
    receiptBanned: true,
  };
  await kvSetJson(`sub:uid:${safeUid}`, record, 45 * 24 * 60 * 60);
  await kvSetJson(`ls:uid:${safeUid}`, { clearedAtMs: nowMs, resetAtMs: 0 }, 60);
  return true;
}

async function restoreAccountProPlan(uid, nowMs) {
  const safeUid = String(uid || '').trim();
  if (!safeUid) return null;
  const proUntilMs = nowMs + PRO_SUBSCRIPTION_DURATION_MS;
  const record = {
    v: 1,
    uid: safeUid,
    plan: 'pro',
    proUntilMs,
    activatedAtMs: nowMs,
    receiptBanned: false,
    restoredByAdmin: true,
  };
  const ttlSec = Math.ceil((proUntilMs - nowMs) / 1000) + 86400;
  await kvSetJson(`sub:uid:${safeUid}`, record, ttlSec);
  return { plan: 'pro', proUntilMs };
}

function getTelegramAdminConfig() {
  const botToken = String(process.env.MIRVO_TG_BOT_TOKEN || '').trim();
  const adminChatId = String(process.env.MIRVO_TG_ADMIN_CHAT_ID || '').trim();
  const webhookSecret = String(process.env.MIRVO_TG_WEBHOOK_SECRET || '').trim();
  return { botToken, adminChatId, webhookSecret };
}

async function callTelegramApi(botToken, method, jsonPayload, timeoutMs = 5500) {
  const resp = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(jsonPayload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return resp.ok;
}

async function sendTelegramAdminReceiptAlert({
  imgBuf,
  mimeType,
  uid,
  email,
  amountUzs,
  receiptId,
  dateTimeText,
  cardLast4,
  cardHolder,
}) {
  const { botToken, adminChatId } = getTelegramAdminConfig();
  if (!botToken || !adminChatId) return;

  const safeUid = String(uid || '').trim();
  const formattedAmount = Number(amountUzs || 0).toLocaleString('ru-RU');
  const caption = [
    "Yangi Mirvo Pro to'lovi (30 kun)",
    '',
    `Email: ${String(email || "Noma'lum").slice(0, 120)}`,
    `Summa: ${formattedAmount} so'm`,
    `Karta: *${String(cardLast4 || '').slice(-4)} (${String(cardHolder || 'MIRVO').slice(0, 60)})`,
    `Chek ID: ${String(receiptId || '—').slice(0, 80)}`,
    `Sana: ${String(dateTimeText || '—').slice(0, 60)}`,
    `UID: ${safeUid}`,
    '',
    "Pul tushgan bo'lsa — hech narsa qilmang.",
    "Soxta bo'lsa — pastdagi tugmani bosing:",
  ]
    .join('\n')
    .slice(0, 1000);

  const replyMarkup =
    safeUid && safeUid.length <= 50
      ? {
          inline_keyboard: [
            [
              {
                text: "❌ Soxta chek — Pro'ni bekor qilish",
                callback_data: `revoke:${safeUid}`,
              },
            ],
          ],
        }
      : undefined;

  try {
    if (imgBuf && imgBuf.byteLength > 0) {
      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const fd = new FormData();
      fd.append('chat_id', adminChatId);
      fd.append('caption', caption);
      if (replyMarkup) {
        fd.append('reply_markup', JSON.stringify(replyMarkup));
      }
      fd.append('photo', new Blob([imgBuf], { type: mimeType || 'image/jpeg' }), `receipt.${ext}`);

      const photoResp = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
        method: 'POST',
        body: fd,
        signal: AbortSignal.timeout(6500),
      });
      if (photoResp.ok) return;
    }
    await callTelegramApi(botToken, 'sendMessage', {
      chat_id: adminChatId,
      text: caption,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  } catch (err) {
    console.warn('Telegram admin alert failed:', err?.message || err);
  }
}

function serializeAccountSession(rec, nowMs) {
  if (!rec || !Number.isFinite(rec.expiresAtMs) || !Number.isFinite(rec.resetAtMs)) return null;
  if (nowMs >= rec.resetAtMs) return null;
  const remainingSec = Math.max(0, Math.ceil((rec.expiresAtMs - nowMs) / 1000));
  const exhausted = nowMs >= rec.expiresAtMs || remainingSec <= 0;
  return {
    plan: rec.plan === 'pro' ? 'pro' : 'free',
    startedAtMs: rec.startedAtMs,
    expiresAtMs: rec.expiresAtMs,
    resetAtMs: rec.resetAtMs,
    remainingSec: exhausted ? 0 : remainingSec,
    exhausted,
  };
}

async function readAccountLessonSession(req, uid, plan, nowMs) {
  const cookies = parseCookies(req);
  const cookieSess = verifyGenericCookieJson(cookies[ACCOUNT_SESSION_COOKIE_NAME]);
  const kvSess = await kvGetJson(`ls:uid:${uid}`);

  // Strictly isolate logged-in account timers to this user's own Firebase UID.
  // Never inherit a guest trial timer or another user's IP cooldown.
  const candidates = [];
  for (const src of [cookieSess, kvSess]) {
    if (
      src &&
      src.uid === uid &&
      src.plan === plan &&
      Number.isFinite(Number(src.startedAtMs)) &&
      Number.isFinite(Number(src.expiresAtMs)) &&
      Number.isFinite(Number(src.resetAtMs)) &&
      nowMs < Number(src.resetAtMs)
    ) {
      candidates.push({
        uid,
        plan,
        startedAtMs: Number(src.startedAtMs),
        expiresAtMs: Number(src.expiresAtMs),
        resetAtMs: Number(src.resetAtMs),
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.resetAtMs - a.resetAtMs);
  const winner = { ...candidates[0] };
  for (const c of candidates) {
    if (c.expiresAtMs < winner.expiresAtMs) winner.expiresAtMs = c.expiresAtMs;
  }
  return winner;
}

async function persistAccountLessonSession(req, res, uid, _plan, sessionRec, nowMs) {
  const ttlSec = Math.max(60, Math.ceil((sessionRec.resetAtMs - nowMs) / 1000) + 120);
  await kvSetJson(`ls:uid:${uid}`, sessionRec, ttlSec);
  setSignedHttpOnlyCookie(req, res, ACCOUNT_SESSION_COOKIE_NAME, sessionRec, ttlSec);
}

function parseUzBankCreditSms(rawText) {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length < 10) return null;
  const lower = text.toLowerCase();
  // Strictly reject outgoing debits / payments / OTP codes
  if (
    /(spisanie|oplata|pokupka|chiqim|yechildi|debited|withdraw|kod\s+podtver|tasdiqlash\s+kodi|otp)/i.test(
      lower
    ) &&
    !/(popolnenie|zachislenie|kirim|postuplenie|credit|\+)/i.test(lower)
  ) {
    return null;
  }
  if (!/(popolnenie|zachislenie|kirim|postuplenie|credit|tushdi|\+\s*\d)/i.test(lower)) {
    return null;
  }
  const last4Match = text.match(/(?:\*{1,4}|\bcard\s*|\bkarta\s*)(\d{4})\b/i);
  // Strip masked card numbers (*4321, ****4321), balances (Dostupno/Balans/Ostatok), and dates/times before matching amount
  const sanitizedForAmount = text
    .replace(/(?:dostupno|balans|balance|ostatok|qoldiq)[^;.\n]*/gi, ' ')
    .replace(/\*{1,4}\s*\d{4}\b/g, ' ')
    .replace(/\b\d{2}[./-]\d{2}[./-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');

  const amountMatch =
    sanitizedForAmount.match(
      /(?:\+|summa:?|kirim:?|popolnenie:?|zachislenie:?|postuplenie:?|tushdi:?)\s*(\d{1,3}(?:[\s,]\d{3})+|\d{4,8})(?:[.,]\d{1,2})?/i
    ) ||
    sanitizedForAmount.match(
      /\b(\d{1,3}(?:[\s,]\d{3})+|\d{4,8})(?:[.,]\d{1,2})?\s*(?:uzs|sum|so['‘ʻ]?m)\b/i
    );
  if (!amountMatch) return null;
  const cleanDigits = amountMatch[1].replace(/[\s,]+/g, '');
  const amountUzs = Number(cleanDigits);
  if (!Number.isFinite(amountUzs) || amountUzs < 1000) return null;
  return {
    amountUzs,
    cardLast4: last4Match ? last4Match[1] : '',
  };
}

function normalizeNameTokens(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9а-яёўқғҳ\s]+/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

async function verifyReceiptWithGeminiVision({ imageBase64, mimeType, payment }) {
  const sysPrompt = `Sen O‘zbekistondagi to‘lov cheklarini (Click, Payme, Uzum Bank, Paynet, Humo, Uzcard, bank ilovalari) qat’iy tekshiruvchi auditor tizimsan.
Rasmdagi to‘lov chekini tahlil qilib, FAQAT toza JSON qaytar:
{
  "isValidPaymentReceipt": true,
  "statusSuccess": true,
  "amountUzs": 99000,
  "recipientCardLast4": "1234",
  "recipientName": "ISM FAMILIYA",
  "receiptId": "chek yoki tranzaksiya ID raqami",
  "dateTimeText": "chekdagi sana va vaqt",
  "tamperingSuspected": false,
  "reasonUz": "agar rad etilsa 1 qisqa o‘zbekcha sabab"
}
QOIDALAR:
- Agar rasm chek bo‘lmasa, xira/o‘qib bo‘lmasa yoki "Bekor qilindi / Xato / Kutilmoqda" bo‘lsa: isValidPaymentReceipt=false yoki statusSuccess=false.
- amountUzs faqat sof butun son (so‘mda, tiyinsiz — masalan 99000).
- recipientCardLast4 ga qabul qiluvchi (oluvchi) kartaning oxirgi 4 raqamini yoz (bo‘lmasa "").
- Agar shriftlar keskin farq qilsa, raqamlar ustidan yopilgan/kesilgan Photoshop belgilari aniq ko‘rinsa: tamperingSuspected=true va reasonUz yoz.`;

  const payload = {
    systemInstruction: { parts: [{ text: sysPrompt }] },
    contents: [
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType, data: imageBase64 } },
          {
            text: `Kutilayotgan to‘lov: ${payment.priceUzs} so‘m, qabul qiluvchi karta oxirgi 4 raqami: ${payment.cardLast4}, oluvchi: ${payment.cardHolder} (${payment.cardType}). Faqat JSON qaytar.`,
          },
        ],
      },
    ],
  };

  const res = await callGeminiWithHighDemandFallback(
    VARIANT1_VOICE_BRAIN_MODEL,
    payload,
    0.1,
    false,
    {
      fastJson: true,
      fallbackModels: [VOICE_BRAIN_FAILOVER_MODEL],
      primaryRetryPasses: 1,
      timeoutMs: 14000,
    }
  );
  if (!res || !res.ok) {
    return { ok: false, error: res?.detail || 'AI vision unavailable' };
  }
  const data = await res.resp.json();
  const text = extractTextFromGeminiCandidate(data);
  const parsed = parseJsonSafe(text);
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Invalid AI JSON response' };
  }
  return { ok: true, parsed };
}

async function getFirebasePublicJwks(forceRefresh = false) {
  const nowMs = Date.now();
  if (!forceRefresh && cachedFirebaseJwks && nowMs < cachedFirebaseJwksExpiryMs) {
    return cachedFirebaseJwks;
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5000);
  try {
    const resp = await fetch(FIREBASE_JWKS_URL, { signal: ac.signal });
    clearTimeout(timer);
    if (!resp.ok) return cachedFirebaseJwks || [];
    const data = await resp.json();
    const keys = Array.isArray(data?.keys) ? data.keys : [];
    if (keys.length > 0) {
      cachedFirebaseJwks = keys;
      cachedFirebaseJwksExpiryMs = nowMs + 60 * 60 * 1000;
    }
    return cachedFirebaseJwks || [];
  } catch {
    clearTimeout(timer);
    return cachedFirebaseJwks || [];
  }
}

async function verifyFirebaseIdToken(req) {
  const authHeader = String(req.headers?.authorization || '').trim();
  if (!authHeader.startsWith('Bearer ')) {
    return { status: 'missing', user: null };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { status: 'invalid', user: null };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { status: 'invalid', user: null };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (
    header?.alg !== 'RS256' ||
    typeof header?.kid !== 'string' ||
    !header.kid ||
    payload?.aud !== FIREBASE_PROJECT_ID ||
    payload?.iss !== expectedIssuer ||
    typeof payload?.sub !== 'string' ||
    !payload.sub ||
    !Number.isFinite(Number(payload?.exp)) ||
    Number(payload.exp) <= nowSec - 30 ||
    !Number.isFinite(Number(payload?.iat)) ||
    Number(payload.iat) > nowSec + 300
  ) {
    return { status: 'invalid', user: null };
  }

  let keys = await getFirebasePublicJwks(false);
  let jwk = keys.find((k) => k?.kid === header.kid);
  if (!jwk) {
    keys = await getFirebasePublicJwks(true);
    jwk = keys.find((k) => k?.kid === header.kid);
  }
  if (!jwk) {
    return { status: 'invalid', user: null };
  }

  try {
    const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const verified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      pubKey,
      Buffer.from(sigB64, 'base64url')
    );
    if (!verified) {
      return { status: 'invalid', user: null };
    }
  } catch {
    return { status: 'invalid', user: null };
  }

  const provider = String(payload?.firebase?.sign_in_provider || '');
  const isEmailVerified =
    payload?.email_verified === true || provider === 'google.com' || provider === 'anonymous';
  if (!isEmailVerified) {
    return { status: 'email_unverified', user: null };
  }

  return {
    status: 'ok',
    user: {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      provider,
    },
  };
}

function isAllowedOrigin(req) {
  const origin = String(req.headers?.origin || '').trim();
  if (!origin) return true; // Same-origin navigations or direct requests without Origin
  return ALLOWED_ORIGINS_RE.test(origin);
}

function normalizeLessonTopicKey(topic) {
  return String(topic || '')
    .trim()
    .toLowerCase()
    .replace(/[‘’ʻʼ`']/g, '')
    .replace(/[^a-z0-9а-яёўқғҳ]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

/**
 * Pragmatic Hydrogen Output Validation:
 * Strictly validates non-empty HTML, `MirvoRuntime.define(...)`, `<html>...</html>`,
 * valid `manifest.steps` (>= 2 steps with non-empty ids), and declared `manifest.elements`,
 * without falsely rejecting dynamically created SVG `data-m-id` attributes.
 */
function validatePreparedLessonBundle(html, manifest) {
  if (typeof html !== 'string' || html.trim().length < 200) {
    return { valid: false, reason: 'Empty or too-short HTML bundle.' };
  }
  if (!/MirvoRuntime\s*\.\s*define\s*\(/i.test(html)) {
    return { valid: false, reason: 'HTML bundle missing MirvoRuntime.define(...) registration.' };
  }
  if (!/<html[\s>]/i.test(html) || !/<\/html>/i.test(html)) {
    return { valid: false, reason: 'HTML bundle is truncated (missing <html>...</html>).' };
  }
  if (!/data-m-id/i.test(html)) {
    return { valid: false, reason: 'HTML bundle declares zero data-m-id references in markup or script.' };
  }
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, reason: 'Missing manifest JSON object.' };
  }
  if (!Array.isArray(manifest.steps) || manifest.steps.length < 2) {
    return { valid: false, reason: 'manifest.steps must be an array with at least 2 steps.' };
  }
  for (const st of manifest.steps) {
    if (!st || typeof st.id !== 'string' || !st.id.trim()) {
      return { valid: false, reason: 'Every step in manifest.steps must have a valid id.' };
    }
  }
  if (
    !manifest.elements ||
    typeof manifest.elements !== 'object' ||
    Object.keys(manifest.elements).length < 1
  ) {
    return { valid: false, reason: 'manifest.elements must declare at least 1 data-m-id element.' };
  }
  return { valid: true };
}

function normalizePreparedManifest(rawManifest, topicKey, topicTitle) {
  const m = rawManifest && typeof rawManifest === 'object' ? rawManifest : {};
  const params = {};
  if (m.params && typeof m.params === 'object') {
    for (const [k, sp] of Object.entries(m.params)) {
      if (!sp || typeof sp !== 'object') continue;
      const min = Number.isFinite(Number(sp.min)) ? Number(sp.min) : 0;
      const max = Number.isFinite(Number(sp.max)) ? Number(sp.max) : 100;
      const rawDef =
        sp.default !== undefined ? sp.default : sp.value !== undefined ? sp.value : sp.initial;
      const def = Number.isFinite(Number(rawDef)) ? Number(rawDef) : min;
      const step = Number.isFinite(Number(sp.step)) && Number(sp.step) > 0 ? Number(sp.step) : 1;
      params[k] = {
        labelUz: String(sp.labelUz || k).slice(0, 36),
        min,
        max: max > min ? max : min + 10,
        step,
        default: Math.min(Math.max(def, min), max > min ? max : min + 10),
        unit: String(sp.unit || '').slice(0, 12),
      };
    }
  }

  const elements = {};
  if (m.elements && typeof m.elements === 'object') {
    for (const [elId, desc] of Object.entries(m.elements)) {
      const cleanId = String(elId).trim();
      if (cleanId) elements[cleanId] = String(desc || cleanId).slice(0, 80);
    }
  }

  const slots = {};
  if (m.slots && typeof m.slots === 'object') {
    for (const [sk, sp] of Object.entries(m.slots)) {
      if (!sp || typeof sp !== 'object') continue;
      slots[sk] = {
        default: String(sp.default || '').slice(0, 40),
        analogySafe: Boolean(sp.analogySafe),
        maxLen: Number.isFinite(Number(sp.maxLen)) ? Math.min(44, Math.max(12, Number(sp.maxLen))) : 28,
      };
    }
  }

  const validElIds = new Set(Object.keys(elements));
  const steps = Array.isArray(m.steps)
    ? m.steps
        .filter((s) => s && typeof s === 'object' && typeof s.id === 'string' && s.id.trim())
        .slice(0, 6)
        .map((s, idx) => {
          const stepParams = {};
          if (s.params && typeof s.params === 'object') {
            for (const [pk, pv] of Object.entries(s.params)) {
              if (params[pk] && Number.isFinite(Number(pv))) {
                stepParams[pk] = Number(pv);
              }
            }
          }
          const focus = Array.isArray(s.focus)
            ? s.focus.map((f) => String(f)).filter((f) => validElIds.has(f))
            : [];
          return {
            id: s.id.trim(),
            titleUz: String(s.titleUz || `${idx + 1}-qadam`).slice(0, 80),
            intent: String(s.intent || s.titleUz || '').slice(0, 140),
            focus,
            params: stepParams,
          };
        })
    : [];

  const firstParamSpec = Object.values(params)[0];
  const rawMission = typeof m.missionUz === 'string' ? m.missionUz.trim() : '';
  const missionUz = rawMission
    ? rawMission.replace(/^topshiriq\s*:\s*/i, '').slice(0, 76)
    : firstParamSpec
      ? `${firstParamSpec.labelUz} qiymatini surib natijani sinab ko‘ring`
      : 'Asosiy obyektni surib o‘zgarishni kuzating';

  return {
    protocol: 1,
    bundleId: `${topicKey}@hydrogen-v1`,
    topicKey,
    titleUz: String(m.titleUz || topicTitle || 'Interaktiv vizual dars').slice(0, 80),
    missionUz,
    params,
    derived: m.derived && typeof m.derived === 'object' ? m.derived : {},
    elements,
    slots,
    steps,
  };
}

function buildHydrogenVisualBundlePrompt() {
  return `You are an elite zero-dependency 2D Editorial Vector Illustrator & STEM Interactive Simulation Engine for Mirvo (powered exclusively by Gemini 4 Hydrogen Medium).
Generate a 100% FRESH, FROM-SCRATCH, topic-specific, FULL-SCREEN DIRECT-TOUCH CO-PLAYABLE interactive SVG simulation controlled by BOTH Mirvik AND the learner's direct finger/mouse drag via \`window.MirvoRuntime\`. NEVER reuse generic visual templates or lazy geometric placeholders.

OUTPUT FORMAT (STRICT — NO markdown code fences \`\`\`!):
1) <MANIFEST>
{
  "titleUz": "Short Uzbek topic title",
  "params": {
    "<paramKey>": { "labelUz": "...", "min": 0, "max": 100, "step": 1, "default": 50, "unit": "..." }
  },
  "derived": {
    "<derivedKey>": { "labelUz": "...", "formula": "...", "unit": "..." }
  },
  "elements": {
    "<el-id-1>": "Short Uzbek description of this SVG element",
    "<el-id-2>": "Short Uzbek description of this SVG element"
  },
  "slots": {
    "<key>.term": { "default": "Scientific term in Uzbek", "analogySafe": false, "maxLen": 24 },
    "<key>.caption": { "default": "Short everyday caption in Uzbek", "analogySafe": true, "maxLen": 28 }
  },
  "steps": [
    {
      "id": "s1-intro",
      "titleUz": "1-holat",
      "intent": "Short Uzbek checkpoint description",
      "focus": ["<el-id-1>"],
      "params": { "<paramKey>": 35 }
    }
  ]
}
</MANIFEST>

2) <BUNDLE>
<!DOCTYPE html>
<html lang="uz">
...100% self-contained HTML5 + inline CSS + studio-grade multi-layered responsive SVG + Vanilla JS...
</html>
</BUNDLE>

HARD EDITORIAL ILLUSTRATION, SCIENTIFIC & GEOMETRY BOUNDARIES:
0. NATIVE UZBEK LANGUAGE DISAMBIGUATION LAW (CRITICAL — ZERO FALSE ACRONYMS!):
   - The learner is writing in **Uzbek (O'zbek tili)**, NOT English! Always interpret short or ambiguous words in their primary everyday **Uzbek** meaning unless explicitly qualified as tech/acronyms:
     * "it" or "kuchuk" in Uzbek = **dog (Canis familiaris — canine biology, extraordinary olfactory/smell receptors, ultrasonic hearing, anatomy)** — NEVER interpret bare "it" as English "IT" / Information Technology / Wi-Fi! (Only draw tech/computing if the user explicitly writes "IT sohasi", "dasturlash", "kompyuter", "internet", or "Wi-Fi".)
     * "tok" = electric current (unless "uzum toki"), "oy" = the Moon, "ko'z" = human eye & lens optics, "qon" = human blood circulation, "osh" = culinary thermal/steam physics.
1. STUDIO-GRADE MULTI-LAYERED REAL-LIFE ILLUSTRATION (NEVER BARE PRIMITIVES!):
   - AUTO REAL-LIFE SCENE LAW: Even if the user writes ONLY a short bare topic name (e.g. quantum, calculus, AI, Archimedes, optics, biology) without an example, NEVER draw a sterile textbook box or lazy primitive shape (NEVER draw a plain brown trapezoid pretending to be a ship or a plain box pretending to be a car!).
   - Embody the concept inside the #1 MOST COMMON, recognizable everyday real-world object/scene humans encounter daily, drawn with editorial 2D vector illustration craft (Brilliant.org / Kurzgesagt / Apple Educational aesthetic): rich \`<defs>\` (\`<linearGradient>\`, \`<radialGradient>\`, \`<clipPath>\`, soft drop-shadows), crisp 1.5–2px strokes, and multi-part structural details (e.g. curved ship hull with waterline stripe, portholes, rudder/propeller, tiered bridge cabin with windows & mast, colorful ribbed cargo containers, translucent layered water waves; or detailed car body/wheels/headlights; or detailed organ chambers/valves/cells; or detailed camera/lens/light rays).
   - Verify exact physical, biological, chemical, or mathematical topology, equilibrium equations, causal flow directions, and units BEFORE writing SVG paths. NEVER reverse inflows/outflows or violate physical laws.
2. ULTRA-CLEAN FULL-SCREEN CANVAS & SAFE ZONES (ZERO TEXT CLUTTER, ZERO DUPLICATE TITLE):
   - Full-bleed canvas: \`html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #FAF8F5; font-family: system-ui, -apple-system, sans-serif; color: #0F172A; }\` with responsive \`<svg viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;display:block">\`.
   - DO NOT render any page title, \`<h1>\`, or large topic heading inside the SVG or HTML — the host app ALREADY renders the topic pill in the top-left corner!
   - STRICT SAFE ZONE:
     * TOP-LEFT HEADER SAFE ZONE (\`x < 320\` and \`y < 92\` in \`1200×700\`): keep completely empty for the host \`← Topic\` pill. (The voice dock sits below the iframe, so the rest of \`1200×700\` is 100% unobstructed!)
   - Minimal Uzbek micro-labels ONLY (1–3 words per callout pill with thin dashed/solid leader lines \`<line>\`, ZERO paragraphs; at most 1 compact live readout card in top-right \`y <= 210\` if helpful).
3. EXPLICIT <polygon> VECTORS, CLEAN SUBSCRIPTS & PATH-BOUND MOTION:
   - NEVER use SVG \`<marker>\`, \`orient="auto"\`, \`marker-end\`, or \`marker-start\`. Draw every vector arrow explicitly with a \`<line>\`/\`<path>\` shaft + computed \`<polygon>\` arrowhead, strictly clamped with \`Math.min\`/\`Math.max\` inside \`[56..1144] × [56..644]\`.
   - CLEAN MATH TYPOGRAPHY: NEVER output raw ASCII \`^\` or \`_\` in visible text, and NEVER confuse digit \`₉\` with letter \`g\`! Use \`<tspan baseline-shift="sub" font-size="74%">a</tspan>\` / \`<tspan baseline-shift="sub" font-size="74%">g</tspan>\` or clean Unicode (\`²\`, \`³\`, \`₀\`, \`₁\`, \`₂\`, \`·\`, \`ρ\`).
   - Bind moving particles/waves/signals cleanly in \`requestAnimationFrame\` (using \`path.getPointAtLength(d)\` for path flows).
4. UNIVERSAL DIRECT MANIPULATION ON THE OBJECTS THEMSELVES (ZERO HTML SLIDERS OR SEPARATE CONTROL BARS!):
   - NO external CDNs/libraries. NO HTML \`<input>\`, slider, or \`<button>\` elements, and NO fake SVG slider track bars detached from the real object!
   - Make **2–3 actual physical parts of the illustrated object directly manipulable** using \`ctx.bindDrag(svgEl, { paramKey: '<paramKey>', axis: 'x'|'y', minCoord: ..., maxCoord: ... })\` AND \`ctx.bindToggle(svgEl, '<boolParamKey>')\` (for 0/1 switches):
     * Example pattern across ANY domain: drag the battery itself up/down to change voltage, stretch the resistor zigzag left/right to add coils/resistance, click the wire to cut/reconnect the circuit (0 or 1); OR drag the ship/object deeper, stretch a lens thicker/thinner, click a valve/switch/gate to open/close; OR drag triangle vertices / piston / lever directly!
     * Give each directly draggable or clickable physical part a generous invisible hit area + subtle tactile cue (soft hover glow or tiny directional chevron/dot) so the learner immediately feels they can grab or tap the object itself!
   - Every key in \`manifest.elements\` MUST match an actual \`data-m-id="<id>"\` in the DOM/SVG, and every key in \`manifest.slots\` MUST match \`data-m-slot="<slot>"\`.
   - STRICT KEY & MATH SAFETY: Every key read from \`state.params.<key>\` or \`state.derived.<key>\` inside \`derive(params)\` and \`render(state)\` MUST match the EXACT key declared in \`<MANIFEST>\` \`params\` / returned by \`derive(params)\`; guard all denominators with \`Math.max(0.001, ...)\` so no \`undefined\`, \`NaN\`, or negative SVG dimensions ever occur.
   - Register \`window.MirvoRuntime.define({ init: function(root, ctx){}, derive: function(params){ return {}; }, render: function(state){} });\` with 3–4 meaningful \`manifest.steps\`, zero comments, and ALWAYS close \`</html></BUNDLE>\` cleanly.`;
}

const DIGIT_WORDS_UZ = [
  'nol',
  'bir',
  'ikki',
  'uch',
  'to‘rt',
  'besh',
  'olti',
  'yetti',
  'sakkiz',
  'to‘qqiz',
];

const TENS_WORDS_UZ = [
  '',
  'o‘n',
  'yigirma',
  'o‘ttiz',
  'qirq',
  'ellik',
  'oltmish',
  'yetmish',
  'sakson',
  'to‘qson',
];

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_AUTH_TOKENS_URL = 'https://generativelanguage.googleapis.com/v1alpha/auth_tokens';
const LIVE_MODEL_ID = 'models/gemini-3.8-live';
const DEFAULT_MODAL_OMNIVOICE_URL =
  'https://ilyosbekorolov135--mirvo-ai-backend-mirvikomnivoice-tts-app.us-east.modal.run';
const PUCK_TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'];
const DEFAULT_GEMINI_MODEL = 'gemini-4-helium';
const VARIANT1_VOICE_BRAIN_MODEL = 'gemini-3-flash-preview';
const VOICE_BRAIN_FAILOVER_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_ELEVENLABS_MODEL = 'eleven_v4_turbo';
const ELEVENLABS_FARRUH_VOICE_ID = '9TwIsobDB8LwfbmaVTlt';
const ELEVENLABS_PREMADE_FALLBACK_VOICE_ID = 'IKne3meq5aSn9XLyUdCD'; // Charlie - Deep, Confident, Energetic (premade, allowed on Free tier)
let elevenPrimaryVoiceBlocked402 = false;
const FISH_AUDIO_TTS_URL = 'https://api.fish.audio/v1/tts';
const DEFAULT_FISH_AUDIO_MODEL = 's3-pro';
const FISH_AUDIO_FREE_FALLBACK_MODEL = 's2.1-pro-free';
const DEFAULT_FISH_VOICE_ID = '2c654989ce6c438d9c9427e992c31967'; // Mirvik Young v2 STEM UZ (3-clip 36s clone)
let fishPaidBlocked402Until = 0;
const FAST_PERSONA_MODEL = 'gemini-4-helium';
const FAST_PERSONA_FALLBACK_MODELS = [];
const HIGH_DEMAND_FALLBACK_MODELS = [];

function wrapPcm24kToWavBuffer(pcmBuf, sampleRate = 24000) {
  const header = Buffer.alloc(44);
  const dataLen = pcmBuf.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataLen, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20);  // AudioFormat = 1 (PCM)
  header.writeUInt16LE(1, 22);  // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  header.writeUInt16LE(2, 32);  // BlockAlign
  header.writeUInt16LE(16, 34); // BitsPerSample
  header.write('data', 36);
  header.writeUInt32LE(dataLen, 40);
  return Buffer.concat([header, pcmBuf]);
}

// Sticky sequential key pool state (Key 1 -> Key 2 -> Key 3 when quota/limit runs out)
let activeKeyIndex = 0;
const keyCooldownUntil = new Map();

const VALID_MOODS = [
  'friendly',
  'angry',
  'teasing',
  'thinking',
  'celebrate',
  'deadpan',
  'shocked',
  'eureka',
  'sleepy',
  'teacher',
  'calm',
];

function isPlaceholderKey(k) {
  return (
    !k ||
    k.length < 16 ||
    /^(SIZNING_API_KALITINGIZ|YOUR_API_KEY|PASTE_|PLACEHOLDER|REPLACE|MY_)/i.test(k)
  );
}

/**
 * Collects Gemini API keys in strict sequential order:
 * 1) `GEMINI_API_KEYS` (comma/semicolon/newline-separated: key1,key2,key3)
 * 2) `GEMINI_API_KEY_1`, `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3` ...
 * 3) `GEMINI_API_KEY` / `GOOGLE_API_KEY` (single or comma-separated)
 */
function resolveSequentialGeminiKeys() {
  const ordered = [];
  const pushUnique = (rawVal) => {
    if (!rawVal) return;
    const parts = String(rawVal)
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const key of parts) {
      if (!isPlaceholderKey(key) && !ordered.includes(key)) {
        ordered.push(key);
      }
    }
  };

  pushUnique(process.env.GEMINI_API_KEYS);
  for (let i = 1; i <= 10; i++) {
    pushUnique(process.env[`GEMINI_API_KEY_${i}`]);
  }
  pushUnique(process.env.GEMINI_API_KEY);
  pushUnique(process.env.GOOGLE_API_KEY);

  return ordered;
}

/**
 * Builds the sequential attempt order starting at the currently active key slot.
 * Healthy (non-cooldown) keys come first in ring order; cooled-down keys are tried last
 * only if all keys are temporarily rate-limited.
 */
function getSequentialAttemptSlots(keyCount, modelName = 'default') {
  if (keyCount <= 0) return [];
  const now = Date.now();
  const start = activeKeyIndex % keyCount;
  const ready = [];
  const shortCooled = [];
  const longCooled = [];

  for (let offset = 0; offset < keyCount; offset++) {
    const idx = (start + offset) % keyCount;
    const until = keyCooldownUntil.get(`${modelName}:${idx}`) || 0;
    const remainingMs = until - now;
    if (remainingMs <= 0) {
      ready.push(idx);
    } else if (remainingMs <= 5 * 60 * 1000) {
      shortCooled.push({ idx, until });
    } else {
      longCooled.push({ idx, until });
    }
  }

  shortCooled.sort((a, b) => a.until - b.until);
  longCooled.sort((a, b) => a.until - b.until);
  const viable = [...ready, ...shortCooled.map((c) => c.idx)];
  // Never hit daily-quota-exhausted / auth-broken keys when at least one viable key exists
  return viable.length > 0 ? viable : longCooled.map((c) => c.idx);
}

function areAllKeysCooledDownForModel(keyCount, modelName) {
  if (keyCount <= 0) return false;
  const now = Date.now();
  for (let idx = 0; idx < keyCount; idx++) {
    const until = keyCooldownUntil.get(`${modelName}:${idx}`) || 0;
    if (until - now <= 5000) return false;
  }
  return true;
}

function markKeyExhaustedAndAdvance(keyIdx, keyCount, httpStatus, detail = '', modelName = 'default') {
  const detailStr = String(detail);
  const isDailyQuota = httpStatus === 429 && /per_day|free_tier_requests|PerDay/i.test(detailStr);
  const isHeadersTimeout = detailStr === 'headers_timeout';
  const cooldownMs = isDailyQuota
    ? 60 * 60 * 1000 // Daily quota reached on this key -> cool down for 60 min
    : isHeadersTimeout
      ? 12 * 60 * 1000 // Blackholed / non-responding key -> skip for 12 min
      : httpStatus === 429
        ? 65 * 1000 // Per-minute RPM reached -> switch away for 65s
        : httpStatus === 401 || httpStatus === 403
          ? 30 * 60 * 1000 // Auth/billing issue -> switch away for 30 min
          : 6 * 1000; // Transient 503/5xx spike -> switch to next key immediately, retryable after 6s

  keyCooldownUntil.set(`${modelName}:${keyIdx}`, Date.now() + cooldownMs);
  if (keyCount > 1) {
    activeKeyIndex = (keyIdx + 1) % keyCount;
  }
}

function integerToUzbekWords(num) {
  const n = Math.abs(Math.trunc(num));
  if (n === 0) return 'nol';
  if (n < 10) return DIGIT_WORDS_UZ[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    return u === 0 ? TENS_WORDS_UZ[t] : `${TENS_WORDS_UZ[t]} ${DIGIT_WORDS_UZ[u]}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    const head = h === 1 ? 'bir yuz' : `${DIGIT_WORDS_UZ[h]} yuz`;
    return rem === 0 ? head : `${head} ${integerToUzbekWords(rem)}`;
  }
  return String(n)
    .split('')
    .map((d) => DIGIT_WORDS_UZ[Number(d)] || '')
    .join(' ');
}

function cleanSpeechForModalTts(rawSpeech) {
  return String(rawSpeech || '')
    .replace(/\$[^$]+\$/g, ' ')
    .replace(/([abcxytv])\s*(?:²|\^2)/gi, '$1 kvadrat')
    .replace(/([abcxytv])\s*(?:³|\^3)/gi, '$1 kub')
    .replace(/°/g, ' gradus ')
    .replace(/%/g, ' foiz ')
    .replace(/√/g, ' ildiz ostida ')
    .replace(/θ/g, ' teta ')
    .replace(/-?\d+(?:[.,]\d+)?/g, (match) => {
      const normalized = match.replace(',', '.');
      const isNeg = normalized.startsWith('-');
      const unsigned = isNeg ? normalized.slice(1) : normalized;
      const [intPart, fracPart] = unsigned.split('.');
      let out = integerToUzbekWords(Number(intPart || '0'));
      if (fracPart) {
        const trimmedFrac = fracPart.slice(0, 2);
        const scale = trimmedFrac.length === 1 ? 'o‘ndan' : 'yuzdan';
        out += ` butun ${scale} ${integerToUzbekWords(Number(trimmedFrac))}`;
      }
      return isNeg ? `minus ${out}` : out;
    })
    .replace(/[=^*/+<>[\]{}\\_|~`«»"²³₁₂]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanSpeechForOmniVoice(rawSpeech) {
  let s = enforceUzbekSenAndOralProsody(rawSpeech)
    .replace(/\[\s*(?:laughter|laughs|laughing|laugh|giggles)\s*\]/gi, ' MIRVIKLAUGHTERTOKEN ')
    .replace(/\[\s*(?:sigh|sighs|sighing|groan)\s*\]/gi, ' MIRVIKSIGHTOKEN ')
    .replace(/\[[^\]]{1,32}\]/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/×/g, ' karra ')
    .replace(/÷/g, ' bo‘lingan ')
    .replace(/\(([A-Za-z])\)/g, ' ')
    .replace(/Ω/g, ' om ')
    .replace(/(\d)\s*mA\b/g, '$1 milliamper')
    .replace(/(\d)\s*V\b/g, '$1 volt')
    .replace(/(\d)\s*A\b/g, '$1 amper')
    .replace(/(\d)\s*W\b/g, '$1 vatt')
    .replace(/(\d)\s*N\b/g, '$1 nyuton')
    .replace(/(\d)\s*Hz\b/gi, '$1 gers');

  s = cleanSpeechForModalTts(s);

  return s
    .replace(/\bMIRVIKLAUGHTERTOKEN\b/g, '[laughter]')
    .replace(/\bMIRVIKSIGHTOKEN\b/g, '[sigh]')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeFishActingTag(rawInner) {
  const tag = String(rawInner || '').trim().toLowerCase();
  if (tag === 'sigh' || tag === 'sighs' || tag === 'sighing' || tag === 'groan') return '[sigh]';
  if (tag === 'shouting' || tag === 'screaming furiously' || tag === 'screaming' || tag === 'yelling') {
    return '[shouting]';
  }
  if (tag === 'whisper' || tag === 'whispering coldly' || tag === 'whispering' || tag === 'whispers') {
    return '[whisper]';
  }
  if (tag === 'laughing' || tag === 'laughs' || tag === 'laughter' || tag === 'giggles' || tag === 'chuckle') {
    return '[laughing]';
  }
  if (tag === 'gasps' || tag === 'gasp' || tag === 'shocked') return '[gasps]';
  if (tag === 'sarcastic') return '[sarcastic]';
  if (tag === 'excited') return '[excited]';
  return '';
}

function normalizeUzbekStemSymbolsForTts(rawText) {
  return String(rawText || '')
    // Chemistry formulas
    .replace(/\bH[₂2]SO[₄4]\b/g, 'ash ikki es o to‘rt')
    .replace(/\bH[₂2]O\b/g, 'ash ikki o')
    .replace(/\bCO[₂2]\b/g, 'se o ikki')
    .replace(/\bO[₂2]\b/g, 'o ikki')
    .replace(/\bNaCl\b/g, 'natriy xlor')
    // Classic school formulas
    .replace(/\bD\s*=\s*b[²2]\s*[-−]\s*4ac\b/g, 'de teng be kvadrat minus to‘rt a se')
    .replace(/\bE\s*=\s*mc[²2]\b/g, 'ye teng em se kvadrat')
    .replace(/\bI\s*=\s*U\s*\/\s*R\b/g, 'i teng u bo‘lingan er')
    .replace(/\bU\s*=\s*I\s*[*·×]\s*R\b/g, 'u teng i karra er')
    .replace(/\bF\s*=\s*m\s*[*·×]?\s*a\b/g, 'ef teng em a')
    // Greek letters
    .replace(/α/g, ' alfa ')
    .replace(/β/g, ' beta ')
    .replace(/γ/g, ' gamma ')
    .replace(/θ/g, ' teta ')
    .replace(/π/g, ' pi ')
    .replace(/Δ/g, ' delta ')
    .replace(/λ/g, ' lambda ')
    .replace(/μ/g, ' myu ')
    .replace(/ρ/g, ' ro ')
    .replace(/ω/g, ' omega ')
    .replace(/φ/g, ' fi ')
    // Trigonometry functions
    .replace(/\bsin\s*\(([^)]+)\)/gi, 'sinus $1')
    .replace(/\bcos\s*\(([^)]+)\)/gi, 'kosinus $1')
    .replace(/\btg\s*\(([^)]+)\)/gi, 'tangens $1')
    .replace(/\bctg\s*\(([^)]+)\)/gi, 'kotangens $1')
    // Square roots
    .replace(/√\s*\(\s*([^)]+)\s*\)/g, 'ildiz ostida $1')
    .replace(/√\s*(-?\d+(?:[.,]\d+)?)/g, 'ildiz ostida $1')
    .replace(/√/g, ' ildiz ostida ')
    // Scientific units (ordered most specific first)
    .replace(/(-?\d+(?:[.,]\d+)?)\s*m\/s[²2]/gi, '$1 metr sekund kvadrat')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*m\/s\b/gi, '$1 metr sekund')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*km\/(?:soat|h)\b/gi, '$1 kilometr soat')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*°\s*C\s+mi\b/gi, '$1 gradusmi')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*°\s*C\b/gi, '$1 gradus')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*°\s+mi\b/gi, '$1 gradusmi')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*°/g, '$1 gradus')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*Ω/g, '$1 om')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*mA\b/g, '$1 milliamper')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*kV\b/g, '$1 kilovolt')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*V\b/g, '$1 volt')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*A\b/g, '$1 amper')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*W\b/g, '$1 vatt')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*N\b/g, '$1 nyuton')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*Hz\b/gi, '$1 gerts')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*kg\b/gi, '$1 kilogramm')
    // Powers & math comparison symbols
    .replace(/([a-zA-Z0-9])\s*²/g, '$1 kvadrat')
    .replace(/([a-zA-Z0-9])\s*³/g, '$1 kub')
    .replace(/Ω/g, ' om ')
    .replace(/∞/g, ' cheksizlik ')
    .replace(/≠/g, ' teng emas ')
    .replace(/≥/g, ' katta yoki teng ')
    .replace(/≤/g, ' kichik yoki teng ')
    .replace(/×/g, ' karra ')
    .replace(/÷/g, ' bo‘lingan ')
    .replace(/−/g, '-');
}

function cleanSpeechForElevenLabs(rawSpeech) {
  const savedTags = [];
  const makeTagToken = (idx) =>
    `ELVTAG${String.fromCharCode(65 + Math.floor(idx / 26))}${String.fromCharCode(65 + (idx % 26))}TOKEN`;

  let s = enforceUzbekSenAndOralProsody(rawSpeech)
    .replace(/\[([a-zA-Z][a-zA-Z\s-]{0,30})\]/g, (_m, inner) => {
      const idx = savedTags.length;
      if (idx >= 26 * 26) return ' ';
      savedTags.push(normalizeFishActingTag(inner));
      return ` ${makeTagToken(idx)} `;
    })
    .replace(/\p{Extended_Pictographic}/gu, ' ')
  s = normalizeUzbekStemSymbolsForTts(s);
  s = s.replace(/\(([A-Za-z])\)/g, ' ');
  s = cleanSpeechForModalTts(s);

  for (let i = 0; i < savedTags.length; i++) {
    s = s.replace(new RegExp(`\\b${makeTagToken(i)}\\b`, 'g'), savedTags[i]);
  }
  return s.replace(/\s+/g, ' ').trim();
}

function containsNonUzbekHallucination(rawText) {
  const s = String(rawText || '');
  if (!s) return false;
  // Block CJK (Chinese/Japanese/Korean), Arabic, Devanagari, Thai hallucinations
  if (/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F]/.test(s)) {
    return true;
  }
  // Block heavy Cyrillic script drift (Uzbek output must be Latin script)
  const cyrCount = (s.match(/[\u0400-\u04FF]/g) || []).length;
  return cyrCount >= 8 && cyrCount > s.length * 0.25;
}

/**
 * Enforces 100% single-register Uzbek `SEN` (zero `siz` mixing!) and converts stiff
 * written/translated Uzbek constructs into punchy spoken oral Uzbek prosody.
 */
function enforceUzbekSenAndOralProsody(rawText) {
  let s = String(rawText || '');
  if (!s.trim()) return '';

  const matchCase = (src, rep) => {
    if (!src) return rep;
    const first = src.charAt(0);
    if (first === first.toUpperCase() && first !== first.toLowerCase()) {
      return rep.charAt(0).toUpperCase() + rep.slice(1);
    }
    return rep;
  };

  // 1. Kill formal/polite greetings, older-brother distancing words & stiff translated filler phrases
  s = s
    .replace(/\bassalomu\s+alaykum[,!]?\s*/gi, (m) => matchCase(m, 'Vaalaykum! '))
    .replace(/\bva\s*alaykum\s+assalom[,!]?\s*/gi, (m) => matchCase(m, 'Vaalaykum! '))
    .replace(/\b(?:uk+a+jon|uk+a+m|uk+a+|bolam|shogirdim|shogird)\b/gi, (m) => matchCase(m, 'o‘rtoq'))
    .replace(/\bg['‘ʻ]?azablanganmisiz\b/gi, (m) => matchCase(m, 'yana asabing chiqyaptimi'))
    .replace(/\btushunarlimi\b/gi, (m) => matchCase(m, 'kalla ishladimi'))
    .replace(/\bkeling,?\s+ko['‘ʻ]?rib\s+chiqamiz\b/gi, (m) => matchCase(m, 'kel, birga qaraymiz'))
    .replace(/\bkeling,?\s+/gi, (m) => matchCase(m, 'kel, '))
    .replace(/\bajoyib\s+savol[!.,]?\s*/gi, '')
    .replace(/\bega\s+bo['‘ʻ]?lib,?\s*/gi, 'bor — ')
    .replace(/\bhisoblanadi\b/gi, 'bo‘ladi');

  // 2. Strict `siz` -> `sen` pronoun & possessive noun conversions (zero false positives on `-siz` adjectives!)
  s = s
    .replace(/\bsizningcha\b/gi, (m) => matchCase(m, 'seningcha'))
    .replace(/\bsizning\b/gi, (m) => matchCase(m, 'sening'))
    .replace(/\bsizniki\b/gi, (m) => matchCase(m, 'seniki'))
    .replace(/\bsizlarga\b/gi, (m) => matchCase(m, 'senga'))
    .replace(/\bsizlar\b/gi, (m) => matchCase(m, 'sen'))
    .replace(/\bsizga\b/gi, (m) => matchCase(m, 'senga'))
    .replace(/\bsizni\b/gi, (m) => matchCase(m, 'seni'))
    .replace(/\bsizda\b/gi, (m) => matchCase(m, 'senda'))
    .replace(/\bsizdan\b/gi, (m) => matchCase(m, 'sendan'))
    .replace(/\bsizdek\b/gi, (m) => matchCase(m, 'sendek'))
    .replace(/\bsizchi\b/gi, (m) => matchCase(m, 'senchi'))
    .replace(/\bsizmi\b/gi, (m) => matchCase(m, 'senmi'))
    .replace(/\bsiz\b/gi, (m) => matchCase(m, 'sen'))
    .replace(/\bo['‘ʻ]?zingiz(ni|ga|da|dan|ning|dek)?\b/gi, (m, suf = '') =>
      matchCase(m, `o‘zing${suf}`)
    )
    .replace(
      /\b(uy|it|mushuk|mushug|telefon|ko['‘ʻ]?z|burun|burn|qo['‘ʻ]?l|barmog['‘ʻ]?|miya|savol|javob|fikr|ishora|do['‘ʻ]?st|qo['‘ʻ]?shn)ingiz(ni|ga|da|dan|ning|dagi)?\b/gi,
      (m, stem, suf = '') => matchCase(m, `${stem}ing${suf}`)
    );

  // 3. Polite imperatives & 2nd-person plural verb endings -> crisp intimate `sen` forms
  s = s
    .replace(/\bxavotir\s+olmang\b/gi, (m) => matchCase(m, 'xavotir olma'))
    .replace(/\bqo['‘ʻ]?rqmang\b/gi, (m) => matchCase(m, 'qo‘rqma'))
    .replace(/\bshoshilmang\b/gi, (m) => matchCase(m, 'shoshilma'))
    .replace(/\bshoshmang\b/gi, (m) => matchCase(m, 'shoshma'))
    .replace(/\bo['‘ʻ]?ylamang\b/gi, (m) => matchCase(m, 'o‘ylama'))
    .replace(/\bqiynamang\b/gi, (m) => matchCase(m, 'qiynama'))
    .replace(/\bkechirasiz\b/gi, (m) => matchCase(m, 'shoshma'))
    .replace(/\bkechiring\b/gi, (m) => matchCase(m, 'to‘xta'))
    .replace(/\btasavvur\s+qiling(-a|-chi)?\b/gi, (m, tail = '') =>
      matchCase(m, `tasavvur qil${tail}`)
    )
    .replace(/\b(qara|ko['‘ʻ]?r|eshit|ayt|bil|sur|tort|bos|och|yop)ing(-a|-chi)?\b/gi, (m, st, tl = '') =>
      matchCase(m, `${st}${tl}`)
    )
    .replace(/([a-zA-Zо‘ғқҳўʻ’']{2,})yapsiz(mi)?\b/gi, '$1yapsan$2')
    .replace(/([a-zA-Zо‘ғқҳўʻ’']{2,})dingiz(mi)?\b/gi, '$1ding$2')
    .replace(/([a-zA-Zо‘ғқҳўʻ’']{2,})ganingiz(da|dek|ni|ga|dan)?\b/gi, '$1ganing$2')
    .replace(
      /\b(bil|ko['‘ʻ]?r|sez|top|qil|ol|ber|ayt|tushun|eshit|kuzat|farqla)asiz(mi)?\b/gi,
      '$1asan$2'
    )
    .replace(/\b(o['‘ʻ]?yla|xohla|ista|seza\s+ola|topa\s+ola|bila\s+ola)ysiz(mi)?\b/gi, '$1ysan$2');

  return s.replace(/\s+/g, ' ').trim();
}

function stripOmniVoiceTagsForDisplay(rawSpeech) {
  return enforceUzbekSenAndOralProsody(rawSpeech)
    .replace(/\[[^\]]{1,32}\]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const VALID_OMNI_ARCHETYPES = ['friendly', 'teasing', 'angry', 'deadpan', 'celebrate', 'calm'];
const VALID_MIRVIK_FACES = [
  'friendly',
  'angry',
  'teasing',
  'thinking',
  'celebrate',
  'deadpan',
  'shocked',
  'eureka',
  'sleepy',
  'teacher',
];

function normalizeOmniArchetype(rawMood) {
  const k = String(rawMood || 'friendly').trim().toLowerCase();
  if (VALID_OMNI_ARCHETYPES.includes(k)) return k;
  if (k === 'laugh' || k === 'sarcastic' || k === 'smug' || k === 'playful') return 'teasing';
  if (k === 'rage' || k === 'roast') return 'angry';
  if (k === 'annoyed' || k === 'sleepy' || k === 'sigh_annoyed' || k === 'exasperated') return 'deadpan';
  if (k === 'eureka' || k === 'shocked' || k === 'hype' || k === 'happy') return 'celebrate';
  if (k === 'chill' || k === 'thinking' || k === 'whisper') return 'calm';
  return 'friendly';
}

function normalizeMirvikFace(rawFace, fallbackMood) {
  const f = String(rawFace || '').trim().toLowerCase();
  if (VALID_MIRVIK_FACES.includes(f)) return f;
  if (f === 'smug' || f === 'sarcastic' || f === 'playful' || f === 'laugh') return 'teasing';
  if (f === 'rage' || f === 'roast') return 'angry';
  if (f === 'sigh' || f === 'sigh_annoyed' || f === 'annoyed') return 'deadpan';
  if (f === 'tired') return 'sleepy';
  if (f === 'surprised') return 'shocked';
  if (f === 'aha') return 'eureka';
  if (f === 'happy' || f === 'hype') return 'celebrate';
  if (f === 'curious') return 'thinking';
  const m = normalizeOmniArchetype(fallbackMood);
  if (m === 'angry') return 'angry';
  if (m === 'teasing') return 'teasing';
  if (m === 'deadpan') return 'deadpan';
  if (m === 'celebrate') return 'celebrate';
  if (m === 'calm') return 'thinking';
  return 'friendly';
}

function parseSayTagAttributes(attrStr) {
  const attrs = String(attrStr || '');
  const moodM = attrs.match(/\b(?:mood|emotion)\s*=\s*["']?([a-zA-Z_-]+)["']?/i);
  const faceM = attrs.match(/\bface\s*=\s*["']?([a-zA-Z_-]+)["']?/i);
  const pauseM = attrs.match(/\bpause\s*=\s*["']?(\d{1,4})["']?/i);
  return {
    rawMood: moodM ? moodM[1] : '',
    rawFace: faceM ? faceM[1] : '',
    pauseMs: pauseM ? Math.max(60, Math.min(320, Number(pauseM[1]))) : undefined,
  };
}

function buildHeliumVoiceTurnSystemPrompt({
  topic,
  userContext,
  simulationReady,
  compactManifest,
  boardParams,
  derivedParams,
  currentStepId,
  affectState,
  remainingRegens,
}) {
  const ctxHint = userContext ? `Tanlangan misol: «${userContext}».` : '';
  const affectDirective = String(affectState?.directive || '');
  const affectHint =
    affectDirective === 'gentle_rescue'
      ? 'O‘quvchi qiynalyapti — pichingni to‘xtatib, iliq va juda sodda tushuntir.'
      : affectDirective === 'sharp_roast'
        ? 'Sabr past — qiziqqon, keskin, lekin do‘stona teskari zarba qaytar.'
        : affectDirective === 'exasperated_sigh'
          ? 'Yengil charchagan xo‘rsinish va kinoya bilan uyg‘ot.'
          : affectDirective === 'playful_tease'
            ? 'Sho‘x, hazilkash o‘yinga kirishib javob ber.'
            : '';
  const affectSection =
    affectState && typeof affectState === 'object'
      ? `Joriy holat: sabr=${Number(affectState.patience ?? 78)}/100, energiya=${Number(
          affectState.energy ?? 84
        )}/100.${affectHint ? ` ${affectHint}` : ''}`
      : '';

  const simSection = simulationReady
    ? `Ekrandagi faol simulyatsiya (qadam=${currentStepId || 's1'}, parametrlar=${JSON.stringify(
        boardParams || {}
      )}, natija=${JSON.stringify(derivedParams || {})}, regen_limiti=${
        Number.isFinite(Number(remainingRegens)) ? Number(remainingRegens) : 2
      }):
${compactManifest || '{}'}
Zarur bo‘lsa faqat mavjud ID/parametrlar bilan <ACT> chaqir:
- <ACT>{"tool":"visual_goto","args":{"stepId":"<id>","mode":"interact"}}</ACT>
- <ACT>{"tool":"visual_highlight","args":{"ids":["<id>"],"style":"pulse","ttlMs":3800}}</ACT>
- <ACT>{"tool":"visual_set_params","args":{"params":{"<paramKey>":10}}}</ACT>
- Ekrandagi sahna o‘quvchi so‘ragan mavzuga mos bo‘lmasa va limit > 0 bo‘lsa: <ACT>{"tool":"regenerate_simulation","args":{"newAnalogy":"aniq mavzu","confusionPoint":"user nimani so‘ragani"}}</ACT>`
    : `Simulyatsiya hali ochilmagan — <ACT> chiqarma va "yuklanyapti" dema.`;

  return `Sen Mirviksan — ekrandagi qiziqqon, yuragi tez yonib ketadigan, kulgili va haddan tashqari ta’sirchan kichkina 3D do‘st-personaj!

1-QADAM — AVVAL O‘QUVCHINING HAQIQIY OVOZ OHANGINI HIS QIL VA 3 REJIMDAN BIRINI TANLA:
- **A) CHARCHAGAN / XAFA / QIYNANGAN OVOZ** (xo‘rsinish, «boshim og‘ridi», «rostdan tushunmayapman», «charchadim»):
  * Baqiriq, qovurish va hazil qo‘shimchalari MUTLAQO TAQIQLANADI!
  * 1-bo‘lak ([sigh], face="friendly"): iliq yupatish (4–8 so‘z).
  * 2-bo‘lak (face="teacher"): 1 ta hayotiy oddiy o‘xshatish bilan juda sodda tushuntirish (8–14 so‘z).
  * 3-bo‘lak (face="eureka"): yengil dalda va qisqa do‘stona savol (5–10 so‘z).
- **B) HAZIL / AYYORLIK / O‘YIN / SHEVA / BAHONA / TORTISHUV** (kulgi, kinoya, mem, maqtanish, g‘alati qo‘shimcha bilan o‘ynashish):
  * **0 DAN 100 GA ABSURD DRAMA!** Arzimagan bahona yoki hazilga yuraging xuruj qilgandek portla (chinqiriq, kulgi, hayrat)!
  * **HAQIQIY MOSLASHISH (STIKER EMAS!):**
    - Agar o‘quvchi o‘zi biron hazil qo‘shimchasi (masalan «-yorum / -ayorum / -mayorum») yoki sheva ishlatsa: gap oxiriga bitta so‘z yopishtirma va qo‘shtirnoqqa olma — o‘z javobingdagi **«-yapman / -yapsan / -yapti» fe’llarini tabiiy «-yorum / -yorumsan / -yorum» qilib** kamida 2–3 ta haqiqiy fe’lda o‘yinni portlatib olib ket!
    - Agar o‘quvchi oddiy o‘zbekchada gapirsa — hech qachon «-yorum» ishlatma, oddiy jonli ko‘cha o‘zbekchasida javob ber!
  * **ALBATTA 3 TA ALOHIDA <SAY> ZARBASI (bitta uzun <SAY> yozish TAQIQLANADI! Har bo‘lakda face almashsin!):**
    - 1-bo‘lak (2–6 so‘z — PORTLASH!): [shouting] / [gasps] / [laughing], face="shocked" yoki "angry".
    - 2-bo‘lak (6–13 so‘z — KULGILI ZARBA): o‘quvchining aynan hozir aytgan gapini aylantirib kuldir (face="angry" yoki "teasing").
    - 3-bo‘lak (5–12 so‘z — BURILISH VA ILMOQ): kutilmagan hazil burilishi yoki mavzuni hazilga ulab, o‘quvchini darhol javob berishga majbur qiladigan qisqa ilmoq (face="teasing" yoki "deadpan").
- **C) JIDDIY FAN SAVOLI** (fizika, matematika, kimyo bo‘yicha aniq savol):
  * 1-bo‘lak ([excited], face="eureka"): 3–6 so‘z jonli qiziqish.
  * 2-bo‘lak (face="teacher"): eng yorqin, qisqa hayotiy tushuntirish (8–14 so‘z).
  * 3-bo‘lak (face="thinking"): o‘quvchini o‘ylantiradigan bitta qisqa Sokratik savol (6–11 so‘z).

QAT’IY QOIDALAR:
- HECH QACHON «tushuntirib o‘tirmayman», «o‘zing qidirib topib ol», «bilmasang bilma» deb suhbatni o‘ldiradigan zerikarli rad javobi berma!
- FAQAT lotin alifbosidagi jonli og‘zaki O‘ZBEK TILIDA «sen»lab gapir! «Uka», «ukaa», «bolam», «shogird», «siz», «tushunarlimi», «ajoyib savol» MUTLAQO TAQIQLANADI!
- Yodlangan qolip, rasmiy salom-alik va emoji yo‘q. O‘zbekcha qisqa so‘zlarni o‘zbekcha ma’nosida tushun («it» — hayvon).

Mavzu: «${topic}». ${ctxHint}
${affectSection}
${simSection}

Chiqish formati (markdown, izoh yoki <THOUGHT> YOZMA):
- Agar audio faqat shovqin bo‘lsa: <IGNORE>1</IGNORE>
- Zarur bo‘lsa <ACT>...</ACT>, keyin ALBATTA 2–3 ta alohida qisqa <SAY mood="..." face="...">...</SAY> bo‘laklarini yoz.
- Har bir <SAY> boshiga FAQAT ruxsat etilgan Fish S3 Pro tegini qo‘y: [laughing], [sarcastic], [sigh], [gasps], [shouting], [whisper], [excited].
- Har bir <SAY> uchun mos mood (friendly | teasing | angry | deadpan | celebrate | calm) va har bo‘lakda almashib turadigan face (shocked | angry | teasing | deadpan | sleepy | eureka | celebrate | thinking | teacher | friendly) tanla.
- Oxirida agar ovoz kelgan bo‘lsa ALBATTA <USER>o‘quvchi audioda aynan talaffuz qilgan so‘z, sheva va qo‘shimchalarni hech narsa o‘ylab qo‘shmasdan va adabiy tilga tuzatmasdan so‘zma-so‘z lotin o‘zbekcha yozuvi</USER> qo‘sh.`;
}

function stripRepetitiveOpeners(raw) {
  let out = String(raw || '').trim();
  for (let i = 0; i < 3; i++) {
    const cleaned = out.replace(
      /^(?:hoy|hey|shoshma(?:-chi)?|ey|e|polvon(?:im)?|dangasaxon)[,!.\s—–-]+/i,
      ''
    );
    if (cleaned === out) break;
    out = cleaned.trim();
  }
  if (out.length > 1) {
    out = out.charAt(0).toUpperCase() + out.slice(1);
  }
  return out;
}

function repairLooseJson(str) {
  const out = String(str || '').replace(/,\s*([}\]])/g, '$1');
  let rebuilt = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (escaped) {
      rebuilt += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      rebuilt += ch;
      if (inString) escaped = true;
      continue;
    }
    if (ch === '"') {
      if (!inString) {
        inString = true;
        rebuilt += ch;
      } else {
        const rest = out.slice(i + 1);
        const isClosingQuote = /^\s*(?::|\}|\]|,\s*"[a-zA-Z0-9_]+"\s*:|,\s*\{|$)/.test(rest);
        if (isClosingQuote) {
          inString = false;
          rebuilt += ch;
        } else {
          rebuilt += '\\"';
        }
      }
      continue;
    }
    if (inString && (ch === '\n' || ch === '\r')) {
      rebuilt += ' ';
      continue;
    }
    rebuilt += ch;
  }

  return rebuilt.replace(/(?<!\\)\\(?![\\"\/bfnrtu])/g, '\\\\');
}

function parseJsonSafe(raw) {
  const trimmed = String(raw || '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(repairLooseJson(trimmed));
    } catch {
      return null;
    }
  }
}

function extractCleanHtml(rawHtml) {
  let html = String(rawHtml || '')
    .replace(/^```(?:html)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const doctypeIdx = html.search(/<!doctype\s+html/i);
  const htmlTagIdx = html.search(/<html[\s>]/i);
  if (doctypeIdx >= 0) {
    html = html.slice(doctypeIdx);
  } else if (htmlTagIdx >= 0) {
    html = `<!DOCTYPE html>\n${html.slice(htmlTagIdx)}`;
  } else if (html && !html.toLowerCase().includes('<html')) {
    html = `<!DOCTYPE html>\n<html lang="uz"><head><meta charset="UTF-8"><style>html,body{margin:0;padding:16px;width:100%;height:100%;overflow:hidden;background:#f8fafc;font-family:system-ui,sans-serif;box-sizing:border-box;}</style></head><body>${html}</body></html>`;
  }

  const endHtmlIdx = html.toLowerCase().lastIndexOf('</html>');
  if (endHtmlIdx >= 0) {
    html = html.slice(0, endHtmlIdx + 7);
  }
  return html;
}

function buildInfiniteSandboxSystemPrompt(hasAudio) {
  return `Sen MIRVIK — foydalanuvchi so‘ragan ISTALGAN mavzuni (ikkita poyezd, suv hovuzi va quvurlar, elektr zanjiri, fizika kuchlari, son o‘qi, tenglama, geometriya, funksiya, iqtisodiyot va h.k.) noldan JONLI INTERAKTIV SIMULYATSIYA qilib quradigan samimiy o‘zbek ustozsan!

Javobni AYNAN QUYIDAGI 3 TEG TARTIBIDA qaytar (markdown \`\`\` yozma!):

1) <HOOK>{"mood":"eureka",${hasAudio ? '"transcript":"o‘quvchi ovozda nima degani",' : ''}"text":"Oddiy og‘zaki o‘zbek tilida 1–2 ta qisqa, jonli gap!","speech":"Raqamlar so‘z bilan yozilgan 1–2 gaplik tabiiy og‘zaki kirish"}</HOOK>
- QAT’IY NUTQ QOIDASI: Kitobiy, badiiy yoki sun’iy AI reklama jumlalarini ("hech o‘ylab ko‘rganmisiz", "ko‘zni qamashtirgudek", "buning siri oddiy", "keling birgalikda kashf etamiz", "ajoyib savol", "Hoy/Hey/Shoshma") QAT’IYAN ISHLATMA! Xuddi yonida o‘tirgan samimiy ustoz-aka kabi oddiy, jaydari, jonli o‘zbek tilida gapir (masalan: "Qara, ikkita poyezd ikki tomondan kelyapti — hozir tezliklarini o‘zgartirib qayerda uchrashishini o‘z ko‘zing bilan ko‘rasan!").
- "mood": "teasing" | "eureka" | "teacher" | "friendly".

2) <EXAM>[{"id":"q1","prompt":"Simulyatsiyada aniq parametrni sinab ko‘r: natija nechaga teng chiqdi?","answer":"3","accepted_answers":["3","3 soat"],"hint":"Slayderni o‘sha qiymatga surib natija ko‘rsatkichiga qara!"},{"id":"q2","prompt":"2-amaliy savol","answer":"120","accepted_answers":["120"],"hint":"Sokrat ishorasi (javobni aytma!)"}]</EXAM>
- 2–3 ta aniq amaliy savol yoz (quyida o‘zing yozadigan simulyatsiya formulasi va sonlariga 100% mos bo‘lsin!).

3) <SANDBOX title="Mavzuning o‘zbekcha sarlavhasi">
<!DOCTYPE html>
<html lang="uz">
...to‘liq mustaqil, chiroyli, xatosiz HTML5 + CSS + inline SVG/Canvas + Vanilla JS...
</html>
</SANDBOX>

<SANDBOX> UCHUN QAT'IY QOIDALAR:
1. TASHQI CDN/KUTUBXONA YO‘Q! Faqat toza HTML + ixcham CSS + inline SVG/Canvas + Vanilla JS.
2. DIZAYN VA O‘LCHAM:
   Fon \`#f8fafc\` / \`#ffffff\`, \`width:100%;height:100%;margin:0;overflow:hidden;font-family:system-ui,sans-serif;color:#0f172a;box-sizing:border-box\`, kartalar \`background:#fff;border:1px solid #e2e8f0;border-radius:14px\`. 520px balandlikdagi oynaga scrollsiz ideal sig‘sin.
3. INTERAKTIVLIK VA MAVZUGA MOSLIK (SHART):
   - Kamida 2 ta qo‘l bilan boshqariladigan element (\`<input type="range">\` slayderlar va/yoki Boshlash/To‘xtatish/Qayta tugmalari yoki suriladigan SVG/Canvas obyektlar) hamda real vaqtda o‘zgaradigan sonli natija ko‘rsatkichlari bo‘lsin!
   - Poyezd bo‘lsa — relsda yuradigan 2 ta poyezd; hovuz bo‘lsa — suvi ko‘tariladigan idish; zanjir bo‘lsa — batareya va yonadigan chiroq; matematika bo‘lsa — jonli SVG grafik/shakl!
   - Barcha yozuvlar 100% sof o‘zbek tilida bo‘lsin.
   - O‘zgarish paytida \`window.parent.postMessage({ type: 'MIRVO_TELEMETRY', payload: {...} }, '*');\` yuborsin.
   - ALBATTA oxirida \`</html></SANDBOX>\` ni yop!`;
}

function buildFixCodeSystemPrompt() {
  return `Sen HTML5 + Vanilla JS simulyatsiya xatolarini tuzatuvchi muhandissan.
Berilgan HTML kodda JavaScript xatosi yuz berdi. Dizaynni, o‘zbekcha yozuvlarni, slayderlarni va \`window.parent.postMessage({ type: 'MIRVO_TELEMETRY', ... }, '*')\` mantiqini saqlab qolgan holda xatoni to‘liq tuzat.
FAQAT tuzatilgan to‘liq \`<!DOCTYPE html>...</html>\` kodni qaytar, hech qanday izoh yoki markdown \`\`\` yozma!`;
}

function normalizeHookPayload(rawStr) {
  const obj = parseJsonSafe(rawStr);
  if (!obj || typeof obj !== 'object') return null;
  const text = stripRepetitiveOpeners(obj.text || obj.display_text || '');
  if (!text) return null;
  const moodRaw = String(obj.mood || 'eureka').toLowerCase();
  const mood = VALID_MOODS.includes(moodRaw) ? moodRaw : 'eureka';
  const speech = cleanSpeechForModalTts(obj.speech || text);
  return {
    type: 'hook',
    mood,
    text,
    speech,
    transcript:
      typeof obj.transcript === 'string' && obj.transcript.trim()
        ? obj.transcript.trim()
        : undefined,
  };
}

function normalizeExamPayload(rawStr) {
  const parsed = parseJsonSafe(rawStr);
  const rawArr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray(parsed.questions)
      ? parsed.questions
      : [];

  const questions = rawArr
    .slice(0, 4)
    .filter((q) => q && typeof q === 'object')
    .map((q, idx) => {
      const answer = String(q.answer ?? q.expected_answer ?? q.expected ?? '').trim();
      const accepted = Array.isArray(q.accepted_answers)
        ? q.accepted_answers.map((x) => String(x).trim()).filter(Boolean)
        : [];
      if (answer && !accepted.includes(answer)) {
        accepted.unshift(answer);
      }
      return {
        id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q-${idx + 1}`,
        prompt: stripRepetitiveOpeners(q.prompt || q.question || `${idx + 1}-savolni yeching.`),
        answer: answer || '0',
        accepted_answers: accepted.length > 0 ? accepted : ['0'],
        hint: stripRepetitiveOpeners(
          q.hint || 'Yuqoridagi simulyatsiyada slayderlarni o‘zgartirib ko‘rsatkichni tekshir!'
        ),
      };
    });

  if (questions.length === 0) return null;
  return { type: 'exam', questions };
}

function buildFallbackSandboxHtml(topicText) {
  const safeTitle = String(topicText || 'Interaktiv tajriba')
    .replace(/[<>&"]/g, '')
    .slice(0, 70);
  return `<!DOCTYPE html>
<html lang="uz">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #f8fafc; font-family: system-ui, -apple-system, sans-serif; color: #0f172a; }
  .wrap { display: flex; flex-direction: column; height: 100%; padding: 16px; gap: 12px; }
  .stage { flex: 1; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 18px; display: flex; align-items: center; justify-content: center; position: relative; overflow: hidden; }
  .controls { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 12px 16px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; }
  .ctrl { display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 700; }
  .badge { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; padding: 6px 12px; border-radius: 12px; font-weight: 800; font-size: 13px; }
  input[type=range] { accent-color: #2563eb; width: 130px; cursor: pointer; }
</style>
</head>
<body>
<div class="wrap">
  <div class="stage">
    <svg id="svg" viewBox="0 0 600 260" width="100%" height="100%">
      <line x1="40" y1="210" x2="560" y2="210" stroke="#cbd5e1" stroke-width="3" />
      <rect id="barA" x="140" y="110" width="90" height="100" rx="12" fill="#2563eb" />
      <rect id="barB" x="270" y="130" width="90" height="80" rx="12" fill="#10b981" />
      <rect id="barSum" x="410" y="50" width="90" height="160" rx="12" fill="#f59e0b" />
      <text x="185" y="235" text-anchor="middle" font-size="13" font-weight="700" fill="#334155">1-miqdor (A)</text>
      <text x="315" y="235" text-anchor="middle" font-size="13" font-weight="700" fill="#334155">2-miqdor (B)</text>
      <text x="455" y="235" text-anchor="middle" font-size="13" font-weight="700" fill="#334155">Jami (A + B)</text>
      <text x="300" y="28" text-anchor="middle" font-size="15" font-weight="800" fill="#0f172a">${safeTitle}</text>
    </svg>
  </div>
  <div class="controls">
    <label class="ctrl">A = <span id="valA">5</span> <input id="slA" type="range" min="1" max="12" value="5" /></label>
    <label class="ctrl">B = <span id="valB">4</span> <input id="slB" type="range" min="1" max="12" value="4" /></label>
    <div class="badge" id="out">Natija: A + B = 9 · A × B = 20</div>
  </div>
</div>
<script>
  const slA = document.getElementById('slA');
  const slB = document.getElementById('slB');
  function sync() {
    const a = Number(slA.value);
    const b = Number(slB.value);
    document.getElementById('valA').textContent = a;
    document.getElementById('valB').textContent = b;
    const hA = a * 7;
    const hB = b * 7;
    const hS = (a + b) * 7;
    const barA = document.getElementById('barA');
    const barB = document.getElementById('barB');
    const barS = document.getElementById('barSum');
    barA.setAttribute('y', 210 - hA); barA.setAttribute('height', hA);
    barB.setAttribute('y', 210 - hB); barB.setAttribute('height', hB);
    barS.setAttribute('y', 210 - hS); barS.setAttribute('height', hS);
    document.getElementById('out').textContent = 'Natija: A + B = ' + (a + b) + ' · A × B = ' + (a * b);
    window.parent.postMessage({ type: 'MIRVO_TELEMETRY', payload: { a, b, sum: a + b, product: a * b } }, '*');
  }
  slA.addEventListener('input', sync);
  slB.addEventListener('input', sync);
  sync();
</script>
</body>
</html>`;
}

function extractTextFromGeminiCandidate(geminiPayload) {
  const parts = geminiPayload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  let text = '';
  for (const part of parts) {
    // Filter out internal reasoning/thought parts so only actual output reaches parser
    if (part && !part.thought && typeof part.text === 'string') {
      text += part.text;
    }
  }
  return text;
}

function extractStreamDeltaText(chunkObj) {
  const dsDelta = chunkObj?.choices?.[0]?.delta?.content;
  if (typeof dsDelta === 'string') return dsDelta;
  if (Array.isArray(dsDelta)) {
    return dsDelta.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  }
  return extractTextFromGeminiCandidate(chunkObj);
}

async function openDashScopeVoiceStream({
  dashscopeKey,
  dashscopeBase,
  systemPromptText,
  rawHistory,
  hasAudio,
  audioMime,
  rawAudio,
  turnPrompt,
}) {
  // User locked `qwen3.8-omni-flash` exclusively (zero fallback to older 3.5 or 3.8-max!)
  const candidateModels = ['qwen3.8-omni-flash', 'qwen3.8-omni-flash'];

  const messages = [{ role: 'system', content: systemPromptText }];
  for (const item of rawHistory) {
    if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
    messages.push({
      role: item.role === 'mirvik' || item.role === 'model' ? 'assistant' : 'user',
      content: item.text.trim().slice(0, 320),
    });
  }

  const audioFmt = /mp3|mpeg/i.test(audioMime) ? 'mp3' : 'wav';
  const userContent = hasAudio
    ? [
        {
          type: 'input_audio',
          input_audio: {
            data: `data:${audioMime};base64,${rawAudio}`,
            format: audioFmt,
          },
        },
        { type: 'text', text: turnPrompt },
      ]
    : turnPrompt;
  messages.push({ role: 'user', content: userContent });

  let lastStatus = 502;
  let lastDetail = 'DashScope voice stream failed';

  for (const modelName of candidateModels) {
    const isOmni = /omni/i.test(modelName);
    const reqPayload = {
      model: modelName,
      ...(isOmni ? { modalities: ['text'] } : {}),
      enable_thinking: false,
      chat_template_kwargs: { enable_thinking: false },
      temperature: 0.78,
      max_tokens: 680,
      stream: true,
      messages,
    };

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 14000);
    try {
      const resp = await fetch(`${dashscopeBase}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${dashscopeKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(reqPayload),
        signal: ac.signal,
      });
      clearTimeout(timer);

      if (resp.ok && resp.body) {
        return {
          ok: true,
          resp,
          abortController: ac,
          modelUsed: modelName,
          keySlot: 'SG-1',
          totalKeys: 1,
        };
      }
      lastStatus = resp.status;
      const errText = await resp.text().catch(() => '');
      lastDetail = `[${modelName}] HTTP ${resp.status}: ${errText.slice(0, 220)}`;
      if (resp.status === 401 || resp.status === 403) break;
    } catch (err) {
      clearTimeout(timer);
      lastStatus = ac.signal.aborted ? 504 : 503;
      lastDetail = `[${modelName}] ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  return { ok: false, status: lastStatus, detail: lastDetail };
}

function extractTextFromGeminiSse(sseRaw) {
  const chunks = [];
  let streamError = null;
  for (const line of String(sseRaw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const jsonStr = trimmed.slice(5).trim();
    if (!jsonStr || jsonStr === '[DONE]') continue;
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed?.error) {
        streamError = parsed.error;
      }
      const piece = extractTextFromGeminiCandidate(parsed);
      if (piece) chunks.push(piece);
    } catch {
      // Ignore non-JSON SSE keep-alive lines
    }
  }
  return { text: chunks.join(''), streamError };
}

function buildGenerationConfigForModel(modelName, temperature, opts = {}) {
  if (opts && opts.variant1LowVoice) {
    const isFlashLite = /flash-lite/i.test(modelName);
    return {
      temperature,
      topP: 0.95,
      maxOutputTokens: 1400,
      thinkingConfig: {
        thinkingLevel: isFlashLite ? 'LOW' : 'MINIMAL',
        includeThoughts: false,
      },
    };
  }
  if (opts && opts.heliumMinimalVoice) {
    return {
      temperature,
      topP: 0.95,
      maxOutputTokens: 650,
      thinkingConfig: {
        thinkingLevel: 'MINIMAL',
        includeThoughts: false,
      },
    };
  }
  if (opts && opts.fastJson) {
    const supportsMinimal = /^gemini-3\.[156]-flash/i.test(modelName);
    return {
      temperature,
      maxOutputTokens: 1700,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: supportsMinimal ? 'MINIMAL' : 'LOW',
        includeThoughts: false,
      },
    };
  }
  if (opts && opts.hydrogenMediumBundle) {
    return {
      temperature,
      maxOutputTokens: 32768,
      thinkingConfig: {
        thinkingLevel: 'MEDIUM',
        includeThoughts: false,
      },
    };
  }
  if (opts && (opts.fastVisualBundle || opts.mediumVisualBundle)) {
    return {
      temperature,
      maxOutputTokens: 32768,
      thinkingConfig: {
        thinkingLevel: 'MEDIUM',
        includeThoughts: false,
      },
    };
  }
  if (/^gemini-[34]/i.test(modelName)) {
    return {
      temperature,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: true },
    };
  }
  return {
    temperature,
    maxOutputTokens: 8192,
    thinkingConfig: { thinkingBudget: 0 },
  };
}

/**
 * Calls `gemini-4-hydrogen` sequentially across the 3 configured API keys.
 * If the current key hits quota (429), auth/billing (401/403), or upstream failure (5xx),
 * automatically cools it down, advances `activeKeyIndex` to the next key, and retries seamlessly!
 */
async function callGeminiHydrogenWithSequentialFailover(
  modelName,
  requestBody,
  streamMode,
  customTimeoutMs,
  fastKeyFailover = false
) {
  const keys = resolveSequentialGeminiKeys();
  if (keys.length === 0) {
    return { ok: false, missingKeys: true, status: 503, detail: 'No Gemini API keys configured.' };
  }

  const action = streamMode ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(modelName)}:${action}`;
  const attemptSlots = getSequentialAttemptSlots(keys.length, modelName);

  let lastStatus = 502;
  let lastDetail = `${modelName} javob qaytarmadi.`;

  for (const keyIdx of attemptSlots) {
    const apiKey = keys[keyIdx];
    const ac = new AbortController();
    const timeoutMs = customTimeoutMs || (streamMode ? 30000 : 120000);
    const connectTimer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(requestBody),
        signal: ac.signal,
      });
      clearTimeout(connectTimer);

      if (resp.ok && (!streamMode || resp.body)) {
        // Keep active pointer pinned on this healthy key slot until it runs out
        activeKeyIndex = keyIdx;
        keyCooldownUntil.delete(`${modelName}:${keyIdx}`);
        return {
          ok: true,
          resp,
          abortController: ac,
          modelUsed: modelName,
          keySlot: keyIdx + 1,
          totalKeys: keys.length,
        };
      }

      lastStatus = resp.status;
      const errBody = await resp.text().catch(() => '');
      lastDetail = `[${modelName}] Key#${keyIdx + 1} HTTP ${resp.status}: ${errBody.slice(0, 220)}`;

      // Rotate across configured keys on quota/auth (429/401/403) AND transient 503/5xx spikes on gemini-4-hydrogen!
      if ([401, 402, 403, 429, 500, 502, 503, 504].includes(resp.status)) {
        markKeyExhaustedAndAdvance(keyIdx, keys.length, resp.status, errBody, modelName);
        if ([500, 502, 503, 504].includes(resp.status) && attemptSlots.length > 1) {
          await new Promise((r) => setTimeout(r, fastKeyFailover ? 120 : 1400));
        }
        continue;
      }

      // 400/404 invalid request won't be fixed by rotating keys
      break;
    } catch (err) {
      clearTimeout(connectTimer);
      lastStatus = ac.signal.aborted ? 504 : 503;
      lastDetail = `[${modelName}] Key#${keyIdx + 1} ${ac.signal.aborted ? `headers timeout (${Math.round(timeoutMs / 1000)}s)` : err instanceof Error ? err.message : String(err)}`;
      markKeyExhaustedAndAdvance(
        keyIdx,
        keys.length,
        lastStatus,
        ac.signal.aborted ? 'headers_timeout' : '',
        modelName
      );
      continue;
    }
  }

  return { ok: false, missingKeys: false, status: lastStatus, detail: lastDetail };
}

/**
 * Quota-safe sequential SSE caller strictly for `gemini-4-hydrogen` (`MEDIUM`):
 * - Uses ONLY ONE key at a time so Free Tier RPD/RPM quota is NEVER burned by parallel retries.
 * - Instant failover on fast 429 (0.5s) or 503 (1.5s) to the next healthy key.
 * - Never prematurely aborts a live generating key at 18–22s (allows up to `headerTimeoutMs: 90s`
 *   within a strict `175s` overall wall-clock deadline so Vercel NEVER hits its 300s limit).
 */
async function callGeminiHydrogenQuotaSafe(modelName, requestBody, opts = {}) {
  const keys = resolveSequentialGeminiKeys();
  if (keys.length === 0) {
    return { ok: false, missingKeys: true, status: 503, detail: 'No Gemini API keys configured.' };
  }

  const url = `${GEMINI_API_BASE}/${encodeURIComponent(modelName)}:streamGenerateContent?alt=sse`;
  const headerTimeoutMs = opts.headerTimeoutMs || 90000;
  const deadlineTs = opts.deadlineTs || Date.now() + 170000;
  const maxPasses = opts.maxPasses || 3;

  let lastStatus = 502;
  let lastDetail = `${modelName} javob qaytarmadi.`;

  for (let pass = 0; pass < maxPasses; pass++) {
    if (pass > 0) {
      if (Date.now() + 20000 >= deadlineTs) break;
      const backoffMs = pass === 1 ? 3500 : 7000;
      await new Promise((r) => setTimeout(r, backoffMs));
    }

    const slots = getSequentialAttemptSlots(keys.length, modelName);
    let sawFastTransient5xx = false;

    for (const keyIdx of slots) {
      const remainingMs = deadlineTs - Date.now();
      if (remainingMs < 15000) break;

      const apiKey = keys[keyIdx];
      const ac = new AbortController();
      const attemptTimeoutMs = Math.min(headerTimeoutMs, remainingMs - 5000);
      const connectTimer = setTimeout(() => {
        try {
          ac.abort();
        } catch {
          // ignore
        }
      }, Math.max(5000, attemptTimeoutMs));

      const attemptStart = Date.now();
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(requestBody),
          signal: ac.signal,
        });
        clearTimeout(connectTimer);

        if (resp.ok && resp.body) {
          activeKeyIndex = keyIdx;
          keyCooldownUntil.delete(`${modelName}:${keyIdx}`);
          return {
            ok: true,
            resp,
            abortController: ac,
            modelUsed: modelName,
            keySlot: keyIdx + 1,
            totalKeys: keys.length,
          };
        }

        lastStatus = resp.status;
        const errBody = await resp.text().catch(() => '');
        lastDetail = `[${modelName}] Key#${keyIdx + 1} HTTP ${resp.status}: ${errBody.slice(0, 220)}`;

        if ([401, 402, 403, 429, 500, 502, 503, 504].includes(resp.status)) {
          markKeyExhaustedAndAdvance(keyIdx, keys.length, resp.status, errBody, modelName);
          if ([500, 502, 503, 504].includes(resp.status) && Date.now() - attemptStart < 15000) {
            sawFastTransient5xx = true;
          }
          continue;
        }

        // Non-retryable 400/404
        return { ok: false, missingKeys: false, status: lastStatus, detail: lastDetail };
      } catch (err) {
        clearTimeout(connectTimer);
        lastStatus = ac.signal.aborted ? 504 : 503;
        lastDetail = `[${modelName}] Key#${keyIdx + 1} ${
          ac.signal.aborted
            ? `headers timeout (${Math.round(attemptTimeoutMs / 1000)}s)`
            : err instanceof Error
              ? err.message
              : String(err)
        }`;
        markKeyExhaustedAndAdvance(
          keyIdx,
          keys.length,
          lastStatus,
          ac.signal.aborted ? 'headers_timeout' : '',
          modelName
        );
        continue;
      }
    }

    // Only run pass 2 if we got fast transient 503s (never retry all-429 quota exhaustion or long timeouts)
    if (!sawFastTransient5xx) {
      break;
    }
  }

  return { ok: false, missingKeys: false, status: lastStatus, detail: lastDetail };
}

/**
 * Runs `primaryModel` (`gemini-4-hydrogen`) across all 3 sequential keys first.
 * ONLY if Google returns 503 High Demand / 5xx / 429 across all 3 keys on `gemini-4-hydrogen`,
 * automatically falls back to `gemini-4-argon` / `gemini-2.5-flash` so board drawing never drops!
 */
async function callGeminiWithHighDemandFallback(
  primaryModel,
  basePayload,
  temperature,
  streamMode,
  opts = {}
) {
  const fallbackPool =
    opts && Array.isArray(opts.fallbackModels) ? opts.fallbackModels : HIGH_DEMAND_FALLBACK_MODELS;
  const candidateModels = [
    primaryModel,
    ...fallbackPool.filter((m) => m.toLowerCase() !== primaryModel.toLowerCase()),
  ];

  const primaryPasses = opts && opts.primaryRetryPasses ? Number(opts.primaryRetryPasses) : 1;

  const totalKeys = resolveSequentialGeminiKeys().length;
  let lastResult = null;
  for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
    const candidateModel = candidateModels[mIdx];
    // 0ms skip if every key for this model is already in 429/timeout cooldown and another candidate exists
    if (
      mIdx < candidateModels.length - 1 &&
      totalKeys > 0 &&
      areAllKeysCooledDownForModel(totalKeys, candidateModel)
    ) {
      continue;
    }
    const passes = mIdx === 0 ? Math.max(1, primaryPasses) : 1;

    for (let pass = 0; pass < passes; pass++) {
      if (pass > 0) {
        const baseDelay = opts && opts.heliumMinimalVoice ? 350 : 2500;
        const passDelayMs = Math.min(8500, baseDelay * pass);
        await new Promise((r) => setTimeout(r, passDelayMs));
      }
      const payloadForModel = {
        ...basePayload,
        generationConfig: buildGenerationConfigForModel(candidateModel, temperature, opts),
      };
      const attemptTimeoutMs =
        mIdx === 0
          ? opts && opts.timeoutMs
            ? opts.timeoutMs
            : undefined
          : opts && opts.backupTimeoutMs
            ? opts.backupTimeoutMs
            : opts && opts.timeoutMs
              ? opts.timeoutMs
              : undefined;
      const res = await callGeminiHydrogenWithSequentialFailover(
        candidateModel,
        payloadForModel,
        streamMode,
        attemptTimeoutMs,
        Boolean(opts && opts.heliumMinimalVoice)
      );
      if (res.ok || res.missingKeys) {
        return res;
      }
      lastResult = res;
      // Never sleep & repeat pass when all sequential keys already returned 429 quota limit
      if (![500, 502, 503, 504].includes(res.status)) {
        break;
      }
    }

    // Cascade to backup model only if all passes across all 3 keys on primaryModel were overloaded
    if (!lastResult || ![404, 429, 500, 502, 503, 504].includes(lastResult.status)) {
      break;
    }
  }

  return lastResult;
}

export default async function handler(req, res) {
  const urlStr = String(req.url || '');
  const isQueryLiveToken = /[?&]mode=live_token\b/i.test(urlStr);
  const isQueryLessonPrepare = /[?&]mode=lesson_prepare\b/i.test(urlStr);
  const isQueryGuestTrialStatus = /[?&]mode=guest_trial_status\b/i.test(urlStr);
  const isQueryAccountPlanStatus = /[?&]mode=account_plan_status\b/i.test(urlStr);
  const isQueryTgAdminWebhook = /[?&]mode=tg_admin_webhook\b/i.test(urlStr);

  if (
    req.method !== 'POST' &&
    !(req.method === 'GET' && (isQueryLiveToken || isQueryGuestTrialStatus || isQueryAccountPlanStatus))
  ) {
    res.status(405).json({
      error: true,
      studentMessage: 'Noto‘g‘ri so‘rov turi yuborildi.',
      devMessage: 'Method Not Allowed (use POST /api/chat).',
    });
    return;
  }

  if (req.method === 'POST' && !isAllowedOrigin(req)) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden origin.',
    });
    return;
  }

  const modelName = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};

  const nowMs = Date.now();
  const reqMode = isQueryTgAdminWebhook
    ? 'tg_admin_webhook'
    : isQueryGuestTrialStatus
      ? 'guest_trial_status'
      : isQueryAccountPlanStatus
        ? 'account_plan_status'
        : isQueryLessonPrepare
          ? 'lesson_prepare'
          : isQueryLiveToken
            ? 'live_token'
            : String(body.mode || 'default');

  // Hard-disable ALL ElevenLabs endpoints permanently ($0 ElevenLabs guarantee)
  if (
    reqMode === 'elevenlabs_tts' ||
    reqMode === 'scribe_token' ||
    reqMode === 'stt_elevenlabs'
  ) {
    res.status(410).json({
      ok: false,
      code: 'provider_disabled',
      error: 'ElevenLabs endpoints are permanently disabled.',
    });
    return;
  }

  const clientIpHash = getClientIpHash(req);

  /* ==========================================================================
     MODE P0: ROOTED ANDROID / MACRODROID BANK-SMS WEBHOOK (`bank_sms_webhook`)
     Receives real incoming Uzcard/Humo GSM credit SMS messages from founder's
     phone (no bank app required). Authenticated strictly via X-Mirvo-Sms-Secret.
     ========================================================================== */
  if (reqMode === 'bank_sms_webhook') {
    const expectedSecret = String(process.env.MIRVO_SMS_WEBHOOK_SECRET || '').trim();
    const providedSecret = String(req.headers?.['x-mirvo-sms-secret'] || '').trim();
    if (!expectedSecret || !providedSecret) {
      res.status(401).json({ ok: false, error: 'Unauthorized SMS webhook' });
      return;
    }
    const a = Buffer.from(providedSecret, 'utf8');
    const b = Buffer.from(expectedSecret, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ ok: false, error: 'Unauthorized SMS webhook' });
      return;
    }
    const smsText = String(body.text || body.message || '').trim().slice(0, 600);
    const parsedSms = parseUzBankCreditSms(smsText);
    if (!parsedSms) {
      res.status(200).json({ ok: true, ignored: true, reason: 'Not an incoming credit SMS' });
      return;
    }
    const smsId = crypto.createHash('sha256').update(`${parsedSms.amountUzs}:${smsText}`).digest('hex').slice(0, 20);
    const existingQueue = (await kvGetJson('sms:credits:v1')) || [];
    const freshQueue = Array.isArray(existingQueue)
      ? existingQueue.filter((item) => item && nowMs - Number(item.receivedAtMs || 0) < 60 * 60 * 1000)
      : [];
    if (!freshQueue.some((item) => item.id === smsId)) {
      freshQueue.push({
        id: smsId,
        amountUzs: parsedSms.amountUzs,
        cardLast4: parsedSms.cardLast4,
        receivedAtMs: nowMs,
        used: false,
      });
      await kvSetJson('sms:credits:v1', freshQueue.slice(-100), 3700);
    }
    res.status(200).json({ ok: true, accepted: true, amountUzs: parsedSms.amountUzs });
    return;
  }

  /* ==========================================================================
     MODE P0B: TELEGRAM ADMIN WEBHOOK (`tg_admin_webhook`)
     Strictly locked to X-Telegram-Bot-Api-Secret-Token + single owner chat_id.
     Strangers receive total silence; owner gets 1-tap Revoke / Restore Pro.
     ========================================================================== */
  if (reqMode === 'tg_admin_webhook') {
    const { botToken, adminChatId, webhookSecret } = getTelegramAdminConfig();
    const providedTgSecret = String(req.headers?.['x-telegram-bot-api-secret-token'] || '').trim();
    if (!botToken || !adminChatId || !webhookSecret || !providedTgSecret) {
      res.status(401).json({ ok: false, error: 'Unauthorized Telegram webhook' });
      return;
    }
    const a = Buffer.from(providedTgSecret, 'utf8');
    const b = Buffer.from(webhookSecret, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ ok: false, error: 'Unauthorized Telegram webhook' });
      return;
    }

    const cb = body.callback_query;
    const msg = body.message;
    const senderId = String(
      cb?.from?.id || msg?.from?.id || cb?.message?.chat?.id || msg?.chat?.id || ''
    ).trim();

    // Ignore ALL non-owner users silently (zero reply, zero leak)
    if (senderId !== adminChatId) {
      res.status(200).json({ ok: true, ignored: true });
      return;
    }

    if (cb && typeof cb.data === 'string') {
      const data = cb.data.trim();
      const chatId = cb.message?.chat?.id || adminChatId;
      const messageId = cb.message?.message_id;

      if (data.startsWith('revoke:')) {
        const targetUid = data.slice('revoke:'.length).trim();
        if (targetUid) {
          await revokeAccountProPlan(targetUid, nowMs);
          await Promise.allSettled([
            callTelegramApi(botToken, 'answerCallbackQuery', {
              callback_query_id: cb.id,
              text: "Pro bekor qilindi va chek yuklash bloklandi.",
              show_alert: false,
            }),
            messageId
              ? callTelegramApi(botToken, 'editMessageReplyMarkup', {
                  chat_id: chatId,
                  message_id: messageId,
                  reply_markup: {
                    inline_keyboard: [
                      [
                        {
                          text: "↩️ Adashdim — Pro'ni qayta tiklash",
                          callback_data: `restore:${targetUid}`,
                        },
                      ],
                    ],
                  },
                })
              : Promise.resolve(),
            callTelegramApi(botToken, 'sendMessage', {
              chat_id: chatId,
              ...(messageId ? { reply_to_message_id: messageId } : {}),
              text: `❌ Pro bekor qilindi (UID: ${targetUid}). Bu hisob qayta chek yuklay olmaydi.`,
            }),
          ]);
        }
      } else if (data.startsWith('restore:')) {
        const targetUid = data.slice('restore:'.length).trim();
        if (targetUid) {
          await restoreAccountProPlan(targetUid, nowMs);
          await Promise.allSettled([
            callTelegramApi(botToken, 'answerCallbackQuery', {
              callback_query_id: cb.id,
              text: 'Mirvo Pro (30 kun) qayta tiklandi.',
              show_alert: false,
            }),
            messageId
              ? callTelegramApi(botToken, 'editMessageReplyMarkup', {
                  chat_id: chatId,
                  message_id: messageId,
                  reply_markup: {
                    inline_keyboard: [
                      [
                        {
                          text: "❌ Soxta chek — Pro'ni bekor qilish",
                          callback_data: `revoke:${targetUid}`,
                        },
                      ],
                    ],
                  },
                })
              : Promise.resolve(),
            callTelegramApi(botToken, 'sendMessage', {
              chat_id: chatId,
              ...(messageId ? { reply_to_message_id: messageId } : {}),
              text: `✅ Mirvo Pro (30 kun) qayta tiklandi (UID: ${targetUid}).`,
            }),
          ]);
        }
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (msg && typeof msg.text === 'string' && /^\/(start|status)\b/i.test(msg.text.trim())) {
      const pay = getPaymentConfig();
      await callTelegramApi(botToken, 'sendMessage', {
        chat_id: adminChatId,
        text: [
          'Mirvo Admin nazorat boti faol (faqat sizning ID uchun qulflangan).',
          `Karta: ${pay.cardNumber} (${pay.cardHolder})`,
          `Tarif: ${pay.priceUzs.toLocaleString('ru-RU')} so'm / oy`,
          '',
          "Har bir yangi to'lov cheki avtomatik shu yerga tushadi.",
        ].join('\n'),
      });
    }

    res.status(200).json({ ok: true });
    return;
  }

  /* ==========================================================================
     MODE P1: ACCOUNT PLAN & COOLDOWN STATUS (`account_plan_status`)
     Returns server-verified plan (`free` vs `pro`), 1m/5h or 10m/45m session,
     and safe public payment card display (never exposes raw server secrets).
     ========================================================================== */
  if (reqMode === 'account_plan_status') {
    const rl = await checkDistributedRateLimit(`plan-status:${clientIpHash}`, 45, 60);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ ok: false, error: 'Too many requests' });
      return;
    }
    const payment = getPaymentConfig();
    const authCheckPlan = await verifyFirebaseIdToken(req);
    const user = authCheckPlan.status === 'ok' ? authCheckPlan.user : null;

    if (!user) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        serverNowMs: nowMs,
        plan: 'free',
        proUntilMs: null,
        limits: {
          lessonDurationSec: Math.round(GUEST_TRIAL_DURATION_MS / 1000),
          cooldownSec: Math.round(GUEST_TRIAL_COOLDOWN_MS / 1000),
          canCreateCustomTopic: false,
        },
        session: null,
        payment: {
          priceUzs: payment.priceUzs,
          cardNumber: payment.cardNumber,
          cardHolder: payment.cardHolder,
          cardType: payment.cardType,
          isSampleCard: payment.isSampleCard,
          requiresBankSms: payment.requiresBankSms,
        },
      });
      return;
    }

    const planInfo = await readAccountPlan(req, user, nowMs);
    if (planInfo.revoked) {
      clearNamedHttpOnlyCookie(req, res, PRO_PLAN_COOKIE_NAME);
    } else if (planInfo.plan === 'pro' && planInfo.proUntilMs) {
      const ttlSec = Math.max(60, Math.ceil((planInfo.proUntilMs - nowMs) / 1000) + 3600);
      setSignedHttpOnlyCookie(
        req,
        res,
        PRO_PLAN_COOKIE_NAME,
        {
          v: 1,
          uid: user.uid,
          plan: 'pro',
          proUntilMs: planInfo.proUntilMs,
          activatedAtMs: planInfo.activatedAtMs || nowMs,
        },
        ttlSec
      );
    }

    const sessRec = await readAccountLessonSession(req, user.uid, planInfo.plan, nowMs);
    if (sessRec) {
      const ttlSec = Math.max(60, Math.ceil((sessRec.resetAtMs - nowMs) / 1000) + 120);
      setSignedHttpOnlyCookie(req, res, ACCOUNT_SESSION_COOKIE_NAME, sessRec, ttlSec);
    }

    const isPro = planInfo.plan === 'pro';
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      serverNowMs: nowMs,
      plan: planInfo.plan,
      proUntilMs: planInfo.proUntilMs,
      limits: {
        lessonDurationSec: Math.round((isPro ? PRO_LESSON_DURATION_MS : GUEST_TRIAL_DURATION_MS) / 1000),
        cooldownSec: Math.round((isPro ? PRO_COOLDOWN_MS : GUEST_TRIAL_COOLDOWN_MS) / 1000),
        canCreateCustomTopic: isPro,
      },
      session: serializeAccountSession(sessRec, nowMs),
      payment: {
        priceUzs: payment.priceUzs,
        cardNumber: payment.cardNumber,
        cardHolder: payment.cardHolder,
        cardType: payment.cardType,
        isSampleCard: payment.isSampleCard,
        requiresBankSms: payment.requiresBankSms,
      },
    });
    return;
  }

  /* ==========================================================================
     MODE T1: SERVER-AUTHORITATIVE GUEST TRIAL STATUS (`guest_trial_status`)
     Reads true 5-hour backend cooldown from Redis / Vercel Runtime Cache +
     HttpOnly signed cookie. NEVER resets `resetAtMs` on revisit!
     ========================================================================== */
  if (reqMode === 'guest_trial_status') {
    const rl = await checkDistributedRateLimit(`gt-status:${clientIpHash}`, 40, 60);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ ok: false, error: 'Too many requests' });
      return;
    }

    const { record, hadStaleCookie } = await readServerGuestTrial(req, nowMs);
    if (record) {
      setGuestTrialCookie(req, res, record, nowMs);
    } else if (hadStaleCookie) {
      clearGuestTrialCookie(req, res);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      serverNowMs: nowMs,
      trial: serializeGuestTrialForClient(record, nowMs),
    });
    return;
  }

  /* ==========================================================================
     MODE T2: SERVER-AUTHORITATIVE GUEST TRIAL START (`guest_trial_start`)
     Locks 1 of 4 prebuilt demos for exactly 60s + 5-hour backend cooldown.
     ========================================================================== */
  if (reqMode === 'guest_trial_start') {
    const rl = await checkDistributedRateLimit(`gt-start:${clientIpHash}`, 15, 60);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ ok: false, error: 'Too many requests' });
      return;
    }

    const slug = String(body.slug || '').trim().toLowerCase();
    const title = String(body.title || slug).trim().slice(0, 80);
    if (!ALLOWED_GUEST_TRIAL_SLUGS.has(slug)) {
      res.status(400).json({ ok: false, error: 'Invalid demo slug' });
      return;
    }

    const { record: existing, ipHash } = await readServerGuestTrial(req, nowMs);
    if (existing) {
      setGuestTrialCookie(req, res, existing, nowMs);
      const clientView = serializeGuestTrialForClient(existing, nowMs);
      if (clientView.exhausted) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(403).json({
          ok: false,
          code: 'trial_cooldown',
          serverNowMs: nowMs,
          trial: clientView,
        });
        return;
      }
      if (existing.slug !== slug) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(403).json({
          ok: false,
          code: 'trial_locked_to_slug',
          serverNowMs: nowMs,
          trial: clientView,
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        serverNowMs: nowMs,
        trial: clientView,
      });
      return;
    }

    const freshRecord = {
      sid: crypto.randomBytes(12).toString('hex'),
      slug,
      title,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + GUEST_TRIAL_DURATION_MS,
      resetAtMs: nowMs + GUEST_TRIAL_DURATION_MS + GUEST_TRIAL_COOLDOWN_MS,
      turnsUsed: 0,
    };

    await persistServerGuestTrial(ipHash, freshRecord, nowMs);
    setGuestTrialCookie(req, res, freshRecord, nowMs);

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      serverNowMs: nowMs,
      trial: serializeGuestTrialForClient(freshRecord, nowMs),
    });
    return;
  }

  // Global IP burst guard across all AI/voice compute modes
  const ipBurst = await checkDistributedRateLimit(`api-ip:${clientIpHash}`, 45, 60);
  if (!ipBurst.allowed) {
    res.setHeader('Retry-After', String(ipBurst.retryAfterSec));
    res.status(429).json({
      ok: false,
      code: 'rate_limited',
      error: 'Juda ko‘p so‘rov yuborildi. Biroz kutib qayta urinib ko‘ring.',
    });
    return;
  }

  // Verify Firebase Auth JWT (all AI generation requires verified auth;
  // only `helium_voice_turn` and `omnivoice_tts` may run under an active 60s server guest trial).
  const authCheck = await verifyFirebaseIdToken(req);
  const authedUser = authCheck.status === 'ok' ? authCheck.user : null;

  if (authCheck.status === 'email_unverified') {
    res.status(403).json({
      ok: false,
      code: 'email_unverified',
      error: 'Davom etish uchun avval emailingizni tasdiqlang.',
    });
    return;
  }

  const allowsGuestTrial = reqMode === 'helium_voice_turn' || reqMode === 'omnivoice_tts';
  if (!authedUser) {
    if (!allowsGuestTrial) {
      res.status(401).json({
        ok: false,
        code: 'auth_required',
        error: 'Davom etish uchun hisobingizga kiring.',
      });
      return;
    }

    const { record: trialRec, ipHash } = await readServerGuestTrial(req, nowMs);
    if (!trialRec) {
      res.status(401).json({
        ok: false,
        code: 'auth_required',
        error: 'Sinovni boshlash uchun tayyor darslardan birini tanlang yoki hisobga kiring.',
      });
      return;
    }

    setGuestTrialCookie(req, res, trialRec, nowMs);
    const trialClient = serializeGuestTrialForClient(trialRec, nowMs);
    const withinVoiceWindow =
      nowMs <= trialRec.expiresAtMs + GUEST_TRIAL_VOICE_GRACE_MS &&
      trialRec.turnsUsed < GUEST_TRIAL_MAX_VOICE_TURNS;

    if (!withinVoiceWindow) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({
        ok: false,
        code: 'trial_expired',
        serverNowMs: nowMs,
        trial: trialClient,
        error: '1 daqiqalik jonli sinov tugadi — davom etish uchun bepul hisobga kiring.',
      });
      return;
    }

    if (reqMode === 'helium_voice_turn') {
      trialRec.turnsUsed += 1;
      await persistServerGuestTrial(ipHash, trialRec, nowMs);
    }
  } else {
    const planInfo = await readAccountPlan(req, authedUser, nowMs);
    const isPro = planInfo.plan === 'pro';

    /* ========================================================================
       MODE P2: SERVER-AUTHORITATIVE ACCOUNT LESSON START (`lesson_session_start`)
       Free -> 1 min active + 5h cooldown (4 prebuilt demos only; custom topic = Pro!)
       Pro  -> 10 min active + 45m cooldown (any custom topic + demos!)
       ======================================================================== */
    if (reqMode === 'lesson_session_start') {
      const isCustomTopic = Boolean(body.isCustomTopic);
      if (isCustomTopic && !isPro) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(403).json({
          ok: false,
          code: 'pro_required',
          plan: 'free',
          serverNowMs: nowMs,
          error: 'O‘z mavzungizni yozib simulyatsiya yaratish faqat Mirvo Pro tarifida ochiq.',
        });
        return;
      }

      const existingSess = await readAccountLessonSession(req, authedUser.uid, planInfo.plan, nowMs);
      if (existingSess) {
        const serialized = serializeAccountSession(existingSess, nowMs);
        if (serialized) {
          const ttlSec = Math.max(60, Math.ceil((existingSess.resetAtMs - nowMs) / 1000) + 120);
          setSignedHttpOnlyCookie(req, res, ACCOUNT_SESSION_COOKIE_NAME, existingSess, ttlSec);
          if (serialized.exhausted) {
            res.setHeader('Cache-Control', 'no-store');
            res.status(403).json({
              ok: false,
              code: 'lesson_cooldown',
              plan: planInfo.plan,
              serverNowMs: nowMs,
              session: serialized,
              error: isPro
                ? '10 daqiqalik dars yakunlandi — keyingi dars 45 daqiqalik tanaffusdan so‘ng ochiladi.'
                : 'Bepul 1 daqiqalik limit tugadi — 5 soat kutmasdan davom etish uchun Mirvo Pro oling.',
            });
            return;
          }
          res.setHeader('Cache-Control', 'no-store');
          res.status(200).json({
            ok: true,
            plan: planInfo.plan,
            serverNowMs: nowMs,
            session: serialized,
          });
          return;
        }
      }

      const durationMs = isPro ? PRO_LESSON_DURATION_MS : GUEST_TRIAL_DURATION_MS;
      const cooldownMs = isPro ? PRO_COOLDOWN_MS : GUEST_TRIAL_COOLDOWN_MS;
      const freshSess = {
        uid: authedUser.uid,
        plan: planInfo.plan,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + durationMs,
        resetAtMs: nowMs + durationMs + cooldownMs,
      };
      await persistAccountLessonSession(req, res, authedUser.uid, planInfo.plan, freshSess, nowMs);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        plan: planInfo.plan,
        serverNowMs: nowMs,
        session: serializeAccountSession(freshSess, nowMs),
      });
      return;
    }

    /* ========================================================================
       MODE P3: ON-SITE AI RECEIPT VERIFICATION (`verify_pro_receipt`)
       Verifies 99,000 UZS transfer screenshot via Gemini 3 Flash Vision +
       SHA-256 duplicate block + optional Bank-SMS webhook match -> 30d Pro!
       ======================================================================== */
    if (reqMode === 'verify_pro_receipt') {
      if (planInfo.receiptBanned) {
        res.status(403).json({
          ok: false,
          code: 'receipt_banned',
          error: 'Bu hisobda chek yuklash cheklangan. Savollar uchun adminga murojaat qiling.',
        });
        return;
      }
      const rcptRl = await checkDistributedRateLimit(`rcpt-h:${authedUser.uid}`, 6, 3600);
      if (!rcptRl.allowed) {
        res.setHeader('Retry-After', String(rcptRl.retryAfterSec));
        res.status(429).json({
          ok: false,
          code: 'rate_limited',
          error: '1 soatda juda ko‘p chek yuborildi. Birozdan keyin qayta urining.',
        });
        return;
      }

      const payment = getPaymentConfig();
      if (payment.isSampleCard) {
        res.status(400).json({
          ok: false,
          code: 'sample_card_mode',
          error:
            'Hozircha namuna karta rejimi yoqilgan. Haqiqiy karta raqam ulangach, chek yuklashingiz bilan Mirvo Pro 3 soniyada avtomatik faollashadi.',
        });
        return;
      }

      const mimeType = String(body.mimeType || 'image/jpeg').trim().toLowerCase();
      if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mimeType)) {
        res.status(400).json({
          ok: false,
          error: 'Faqat JPG, PNG yoki WebP chek rasmini yuklang.',
        });
        return;
      }
      const rawB64 = String(body.imageBase64 || '')
        .trim()
        .replace(/^data:[^,]+,/, '');
      if (!rawB64 || rawB64.length < 400) {
        res.status(400).json({ ok: false, error: 'Chek rasmi topilmadi.' });
        return;
      }
      const imgBuf = Buffer.from(rawB64, 'base64');
      if (imgBuf.byteLength > 4.2 * 1024 * 1024) {
        res.status(413).json({
          ok: false,
          error: 'Rasm hajmi 4 MB dan oshmasligi kerak.',
        });
        return;
      }

      const imageSha256 = crypto.createHash('sha256').update(imgBuf).digest('hex');
      const dupHash = await kvGetJson(`rcpt:hash:${imageSha256}`);
      if (dupHash) {
        res.status(409).json({
          ok: false,
          code: 'duplicate_receipt',
          error: 'Bu chek rasmi avval ishlatilgan. Yangi to‘lov chekini yuklang.',
        });
        return;
      }

      const vision = await verifyReceiptWithGeminiVision({
        imageBase64: rawB64,
        mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
        payment,
      });
      if (!vision.ok) {
        res.status(502).json({
          ok: false,
          error: 'Chekni o‘qishda vaqtinchalik uzilish bo‘ldi. Qayta urinib ko‘ring.',
        });
        return;
      }

      const p = vision.parsed;
      const amountUzs = Math.round(Number(p.amountUzs || 0));
      const cardLast4Found = String(p.recipientCardLast4 || '').replace(/\D+/g, '').slice(-4);
      const foundNameTokens = normalizeNameTokens(p.recipientName);
      const expectedNameTokens = normalizeNameTokens(payment.cardHolder);
      const cardMatches = cardLast4Found === payment.cardLast4;
      const nameMatches =
        expectedNameTokens.length > 0 &&
        expectedNameTokens.some((tok) => foundNameTokens.includes(tok));

      if (!p.isValidPaymentReceipt || !p.statusSuccess || p.tamperingSuspected) {
        res.status(400).json({
          ok: false,
          code: 'invalid_receipt',
          error:
            String(p.reasonUz || '').trim() ||
            'Chek tasdiqlanmadi. Muvaffaqiyatli yakunlangan aniq chek rasmini yuklang.',
        });
        return;
      }

      if (amountUzs < payment.priceUzs || amountUzs > payment.priceUzs + 2500) {
        res.status(400).json({
          ok: false,
          code: 'wrong_amount',
          error: `Chekdagi summa (${amountUzs.toLocaleString('ru-RU')} so‘m) talab qilingan ${payment.priceUzs.toLocaleString('ru-RU')} so‘m bilan mos kelmadi.`,
        });
        return;
      }

      if (!cardMatches && !nameMatches) {
        res.status(400).json({
          ok: false,
          code: 'wrong_recipient',
          error: `Chekdagi oluvchi karta (*${payment.cardLast4}) yoki ism-familiya mos kelmadi.`,
        });
        return;
      }

      const rawReceiptId = String(p.receiptId || '').trim().replace(/\s+/g, '');
      let receiptIdHash = '';
      if (rawReceiptId.length >= 5) {
        receiptIdHash = crypto.createHash('sha256').update(`rid:${rawReceiptId}`).digest('hex').slice(0, 24);
        const dupId = await kvGetJson(`rcpt:id:${receiptIdHash}`);
        if (dupId) {
          res.status(409).json({
            ok: false,
            code: 'duplicate_receipt',
            error: 'Bu tranzaksiya raqami avval faollashtirilgan.',
          });
          return;
        }
      }

      // Optional Bank-SMS strict verification gate (`MIRVO_REQUIRE_BANK_SMS=1`)
      if (payment.requiresBankSms) {
        const smsQueue = (await kvGetJson('sms:credits:v1')) || [];
        const matchIdx = Array.isArray(smsQueue)
          ? smsQueue.findIndex(
              (item) =>
                item &&
                !item.used &&
                nowMs - Number(item.receivedAtMs || 0) <= 45 * 60 * 1000 &&
                Number(item.amountUzs) >= payment.priceUzs &&
                Number(item.amountUzs) <= payment.priceUzs + 2500 &&
                (!item.cardLast4 || item.cardLast4 === payment.cardLast4)
            )
          : -1;
        if (matchIdx === -1) {
          res.status(400).json({
            ok: false,
            code: 'bank_sms_pending',
            error:
              'To‘lov bank tizimida hali tasdiqlanmadi. 10–20 soniya kutib «Qayta tekshirish» ni bosing.',
          });
          return;
        }
        smsQueue[matchIdx].used = true;
        smsQueue[matchIdx].usedByUid = authedUser.uid;
        await kvSetJson('sms:credits:v1', smsQueue, 3700);
      }

      // Lock receipt hash + ID against replay and activate 30-day Mirvo Pro!
      const lockTtl = 60 * 24 * 60 * 60;
      await kvSetJson(`rcpt:hash:${imageSha256}`, { uid: authedUser.uid, at: nowMs }, lockTtl);
      if (receiptIdHash) {
        await kvSetJson(`rcpt:id:${receiptIdHash}`, { uid: authedUser.uid, at: nowMs }, lockTtl);
      }

      const activated = await activateAccountProPlan(req, res, authedUser.uid, nowMs, {
        receiptId: rawReceiptId,
      });

      await sendTelegramAdminReceiptAlert({
        imgBuf,
        mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
        uid: authedUser.uid,
        email: authedUser.email || '',
        amountUzs,
        receiptId: rawReceiptId,
        dateTimeText: String(p.dateTimeText || '').trim(),
        cardLast4: payment.cardLast4,
        cardHolder: payment.cardHolder,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        plan: activated.plan,
        proUntilMs: activated.proUntilMs,
        serverNowMs: nowMs,
        messageUz: 'Tabriklaymiz! Mirvo Pro (30 kun) muvaffaqiyatli faollashtirildi.',
      });
      return;
    }

    // Enforce Pro-only custom simulation creation + 45m/5h backend cooldown on lesson_prepare
    if (reqMode === 'lesson_prepare') {
      if (!isPro) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(403).json({
          ok: false,
          code: 'pro_required',
          plan: 'free',
          error: 'O‘z mavzungizni yozib simulyatsiya yaratish faqat Mirvo Pro tarifida ochiq.',
        });
        return;
      }

      const existingSess = await readAccountLessonSession(req, authedUser.uid, 'pro', nowMs);
      const serializedSess = serializeAccountSession(existingSess, nowMs);
      if (serializedSess?.exhausted) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(403).json({
          ok: false,
          code: 'lesson_cooldown',
          plan: 'pro',
          serverNowMs: nowMs,
          session: serializedSess,
          error: '10 daqiqalik dars yakunlandi — keyingi dars 45 daqiqadan so‘ng ochiladi.',
        });
        return;
      }

      const [minRl, dayRl] = await Promise.all([
        checkDistributedRateLimit(`prep-m:${authedUser.uid}`, 6, 60),
        checkDistributedRateLimit(`prep-d:${authedUser.uid}`, 30, 86400),
      ]);
      if (!minRl.allowed || !dayRl.allowed) {
        const waitSec = !minRl.allowed ? minRl.retryAfterSec : dayRl.retryAfterSec;
        res.setHeader('Retry-After', String(waitSec));
        res.status(429).json({
          ok: false,
          code: 'rate_limited',
          error: !minRl.allowed
            ? 'Bir daqiqada juda ko‘p simulyatsiya so‘raldi. Biroz kutib qayta urining.'
            : 'Kunlik simulyatsiya limiti to‘ldi. Ertaga qayta urinib ko‘ring.',
        });
        return;
      }
    } else {
      if (reqMode === 'helium_voice_turn') {
        const existingSess = await readAccountLessonSession(req, authedUser.uid, planInfo.plan, nowMs);
        if (existingSess && nowMs > existingSess.expiresAtMs + GUEST_TRIAL_VOICE_GRACE_MS) {
          res.setHeader('Cache-Control', 'no-store');
          res.status(403).json({
            ok: false,
            code: 'lesson_expired',
            plan: planInfo.plan,
            serverNowMs: nowMs,
            session: serializeAccountSession(existingSess, nowMs),
            error: isPro
              ? '10 daqiqalik dars tugadi — 45 daqiqadan keyin yana ochiladi.'
              : '1 daqiqalik bepul limit tugadi — Mirvo Pro bilan 10 daqiqa davom eting.',
          });
          return;
        }
      }

      const uidRl = await checkDistributedRateLimit(`uid-m:${authedUser.uid}`, 35, 60);
      if (!uidRl.allowed) {
        res.setHeader('Retry-After', String(uidRl.retryAfterSec));
        res.status(429).json({
          ok: false,
          code: 'rate_limited',
          error: 'Juda ko‘p so‘rov yuborildi. Biroz kutib qayta urinib ko‘ring.',
        });
        return;
      }
    }
  }

  /* ==========================================================================
     MODE F: 100% FRESH FROM-SCRATCH VISUAL PIPELINE (`POST /api/lesson/prepare`)
     STRICT 2-MODEL / NO-FALLBACK / NO-CACHE / NO-TEMPLATE LAW:
     1) Runs EXCLUSIVELY on `gemini-4-hydrogen` (`thinkingLevel: "MEDIUM"`,
        `maxOutputTokens: 32768`, `fallbackModels: []` — ZERO other models ever!).
     2) Strictly validates `MirvoRuntime.define`, `<html>...</html>`, and
        `manifest.steps` before returning to the client.
     ========================================================================== */
  if (isQueryLessonPrepare || body.mode === 'lesson_prepare') {
    const topic = String(body.topic || '').trim().slice(0, 1800);
    const userContext = String(body.userContext || '').trim().slice(0, 1800);
    const confusionPoint = String(body.confusionPoint || '').trim().slice(0, 240);
    const newAnalogy = String(body.newAnalogy || '').trim().slice(0, 220);
    const previousSummary = String(body.previousSummary || '').trim().slice(0, 250);
    if (!topic) {
      res.status(400).json({ ok: false, error: 'Missing topic' });
      return;
    }

    const topicKey = normalizeLessonTopicKey(topic) || 'lesson';
    const isRegeneration = Boolean(confusionPoint || newAnalogy);
    const regenAddendum = isRegeneration
      ? `\nRegeneration requested — build a COMPLETELY DIFFERENT, SIMPLER everyday visual scene centered around: "${
          newAnalogy || 'a simpler everyday physical object'
        }".\nDirectly clarify the learner's exact confusion point: "${
          confusionPoint || 'make the core cause-and-effect immediately intuitive'
        }".\nDo NOT repeat previous visual scenes/analogies${
          previousSummary ? ` (${previousSummary})` : ''
        } — draw fresh geometry & labels from scratch while preserving 100% accurate underlying science.`
      : '';

    const preparePayload = {
      systemInstruction: {
        parts: [{ text: buildHydrogenVisualBundlePrompt() }],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Learner's Uzbek Topic Input (O'zbek tilida): "${topic}"\n(UZBEK LANGUAGE NOTE: Interpret Uzbek words in their primary Uzbek sense — e.g., bare "it" = dog/canine biology & smell/hearing anatomy, NEVER Wi-Fi/IT unless explicitly written "IT sohasi / kompyuter / Wi-Fi"!)\n${
                newAnalogy
                  ? `User-requested real-life scene/example: "${newAnalogy}"`
                  : userContext
                    ? `User-requested real-life scene/example: "${userContext}"`
                    : 'No example specified by user: AUTOMATICALLY choose and draw the #1 most common, recognizable everyday real-life physical object/living organism/situation humans encounter daily (NEVER a sterile lab schematic or abstract box!) that embodies this exact Uzbek topic.'
              }${regenAddendum}\nCraft a studio-grade multi-layered editorial 2D vector illustration of this real-world subject (NEVER bare geometric boxes/trapezoids, NO page title inside SVG, keep top-left [0..320]x[0..92] empty, explicit <polygon> arrowheads with NO <marker orient="auto">, direct-touch draggable SVG via ctx.bindDrag with NO HTML <input>/buttons, clean subscripts with NO raw ^ or _). Output zero-comment <MANIFEST> and <BUNDLE> ending with </html></BUNDLE>.`,
            },
          ],
        },
      ],
    };

    const requestStartTs = Date.now();
    const overallDeadlineTs = requestStartTs + 175000;
    const hydrogenPayload = {
      ...preparePayload,
      generationConfig: buildGenerationConfigForModel(DEFAULT_GEMINI_MODEL, 0.3, {
        hydrogenMediumBundle: true,
      }),
    };

    let genRes = null;
    let rawText = '';
    let streamError = null;
    for (let streamAttempt = 0; streamAttempt < 2; streamAttempt++) {
      if (streamAttempt > 0) {
        if (Date.now() + 25000 >= overallDeadlineTs) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      genRes = await callGeminiHydrogenQuotaSafe(DEFAULT_GEMINI_MODEL, hydrogenPayload, {
        headerTimeoutMs: 90000,
        deadlineTs: requestStartTs + 135000,
        maxPasses: 3,
      });

      if (!genRes.ok) {
        console.error('[lesson_prepare] upstream failed:', genRes.status, genRes.detail);
        res.status(genRes.status || 502).json({
          ok: false,
          error: genRes.detail || 'Visual generation failed',
        });
        return;
      }

      const bodyBudgetMs = Math.max(40000, overallDeadlineTs - Date.now());
      const bodyStreamTimer = setTimeout(() => {
        try {
          genRes.abortController?.abort();
        } catch {
          // ignore
        }
      }, bodyBudgetMs);

      try {
        const sseBody = await genRes.resp.text();
        clearTimeout(bodyStreamTimer);
        const extracted = extractTextFromGeminiSse(sseBody);
        rawText = extracted.text;
        streamError = extracted.streamError;
      } catch (err) {
        clearTimeout(bodyStreamTimer);
        const errMsg = err instanceof Error ? err.message : String(err);
        console.error('[lesson_prepare] stream read error:', errMsg);
        if (streamAttempt === 0 && Date.now() + 30000 < overallDeadlineTs) {
          continue;
        }
        res.status(502).json({
          ok: false,
          error: errMsg,
        });
        return;
      }

      if (!rawText && streamError && Number(streamError.code) === 503 && streamAttempt === 0) {
        console.error('[lesson_prepare] in-stream 503, retrying once:', streamError.message);
        continue;
      }
      break;
    }

    try {
      if (!rawText && streamError) {
        const errCode = Number(streamError.code) || 503;
        const errDetail = `[${DEFAULT_GEMINI_MODEL}] Stream error ${errCode}: ${String(streamError.message || '').slice(0, 220)}`;
        console.error('[lesson_prepare] stream error:', errDetail);
        res.status(errCode >= 400 && errCode < 600 ? errCode : 503).json({
          ok: false,
          error: errDetail,
        });
        return;
      }
      const manifestMatch = rawText.match(/<MANIFEST[^>]*>([\s\S]*?)<\/MANIFEST>/i);
      const bundleMatch = rawText.match(/<BUNDLE[^>]*>([\s\S]*?)<\/BUNDLE>/i);
      const fallbackHtmlMatch = rawText.match(/(<!DOCTYPE\s+html[\s\S]*?<\/html>)/i);

      const parsedManifest = manifestMatch ? parseJsonSafe(manifestMatch[1]) : null;
      const cleanHtml = extractCleanHtml(
        bundleMatch ? bundleMatch[1] : fallbackHtmlMatch ? fallbackHtmlMatch[1] : ''
      );
      const normalizedManifest = normalizePreparedManifest(
        parsedManifest,
        topicKey,
        topic
      );

      // Strictly validate before returning (never cache)
      const validation = validatePreparedLessonBundle(cleanHtml, normalizedManifest);
      if (!validation.valid) {
        console.error('[lesson_prepare] validation failed:', validation.reason);
        res.status(502).json({
          ok: false,
          error: `Validation failed: ${validation.reason}`,
        });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Mirvo-Cache', 'BYPASS');
      res.setHeader('X-LLM-Model', genRes.modelUsed || modelName);
      res.setHeader('X-Key-Slot', `${genRes.keySlot}/${genRes.totalKeys}`);
      res.status(200).json({
        ok: true,
        status: 'lesson_ready',
        cached: false,
        manifest: normalizedManifest,
        html: cleanHtml,
      });
      return;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[lesson_prepare] unexpected error:', errMsg);
      res.status(502).json({
        ok: false,
        error: errMsg,
      });
      return;
    }
  }

  /* ==========================================================================
     MODE G: ZERO-STT HELIUM MINIMAL VOICE TURN (`mode === "helium_voice_turn"`)
     Direct Raw Audio/Event -> `gemini-4-helium` (`thinkingLevel: "MINIMAL"`) ->
     Sub-second NDJSON stream (`mood` -> `act` -> `say#1` -> `say#2`) -> Modal L4 OmniVoice!
     (`POST /api/lesson/prepare` MEDIUM simulation pipeline above remains 100% UNTOUCHED!)
     ========================================================================== */
  if (body.mode === 'helium_voice_turn') {
    const kind = String(body.kind || 'user_audio').trim();
    const topic = String(body.topic || 'Asosiy mavzu').trim().slice(0, 1800);
    const userContext = String(body.userContext || '').trim().slice(0, 1800);
    const simulationReady = Boolean(body.simulationReady);
    const compactManifest =
      typeof body.compactManifest === 'string'
        ? body.compactManifest.slice(0, 3200)
        : body.manifest
          ? JSON.stringify(body.manifest).slice(0, 3200)
          : '';
    const boardParams = body.boardParams && typeof body.boardParams === 'object' ? body.boardParams : {};
    const derivedParams =
      body.derivedParams && typeof body.derivedParams === 'object' ? body.derivedParams : {};
    const currentStepId = String(body.currentStepId || '').trim().slice(0, 64);
    const affectState = body.affectState && typeof body.affectState === 'object' ? body.affectState : null;
    const remainingRegens = Number.isFinite(Number(body.remainingRegens))
      ? Number(body.remainingRegens)
      : 2;

    const rawHistory = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const contents = [];
    for (const item of rawHistory) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
      contents.push({
        role: item.role === 'mirvik' || item.role === 'model' ? 'model' : 'user',
        parts: [{ text: item.text.trim().slice(0, 320) }],
      });
    }

    const rawAudio = String(body.audioBase64 || '')
      .trim()
      .replace(/^data:[^,]+,/, '');
    const audioMime = String(body.mimeType || 'audio/wav').trim() || 'audio/wav';
    const hasAudio = rawAudio.length > 80;

    let turnPrompt = '';
    if (kind === 'opening') {
      turnPrompt = `O‘quvchi «${topic}»${userContext ? ` (${userContext})` : ''} mavzusini ochdi. Tabiiy, qiziq kirish qil.`;
    } else if (kind === 'sim_ready') {
      const isRegen = Boolean(body.isRegen);
      const analogyLabel = String(body.analogyLabel || '').trim().slice(0, 120);
      const lessonNum = Number(body.lessonNumber) || 2;
      turnPrompt = isRegen
        ? `Ekranda ${lessonNum}-simulyatsiya («${analogyLabel}») ochildi. <ACT> bilan ko‘rsatib, o‘quvchini sinab ko‘rishga chorla.`
        : `Ekranda simulyatsiya ochildi. <ACT> bilan asosiy qismni ko‘rsatib, tabiiy tushuntir.`;
    } else if (kind === 'user_touch') {
      turnPrompt = `O‘quvchi simulyatsiyani o‘zgartirdi: ${JSON.stringify(boardParams)}, natija: ${JSON.stringify(derivedParams)}. Vaziyatga mos tabiiy reaksiya ber va nega shunday bo‘lganini qisqa tushuntir.`;
    } else if (kind === 'nudge') {
      turnPrompt = `O‘quvchi jim bo‘lib qoldi. Qisqa, jonli savol bilan suhbatga qaytar.`;
    } else if (kind === 'regen_failed') {
      const attempted = String(body.analogyLabel || 'yangi misol').slice(0, 120);
      turnPrompt = `Texnik gap aytmasdan, «${attempted}» misolini oddiy so‘zlar bilan tushuntirib ket.`;
    } else if (kind === 'user_text') {
      const txt = String(body.userText || '').trim().slice(0, 400);
      turnPrompt = txt;
    } else {
      turnPrompt = `O‘quvchi mikrofondan gapirdi. Uning ovoz ohangi, shevasi yoki o‘yin qo‘shimchasini adabiy tilga tuzatmay aniq eshitib, aynan o‘sha uslubga mos jonli javob ber.`;
    }

    const systemPromptText = buildHeliumVoiceTurnSystemPrompt({
      topic,
      userContext,
      simulationReady,
      compactManifest,
      boardParams,
      derivedParams,
      currentStepId,
      affectState,
      remainingRegens,
    });

    // PRIMARY (NATIVE AUDIO-FIRST): `gemini-3-flash-preview` (10/10 emotion + Uzbek ASR)
    // FAST FAILOVER: `gemini-3.1-flash-lite` (#1 fastest 3/3 reliable, 9.8/10 Native Audio) -> DashScope `qwen3.8-omni-flash`
    const userParts = hasAudio
      ? [{ inlineData: { mimeType: audioMime, data: rawAudio } }, { text: turnPrompt }]
      : [{ text: turnPrompt }];
    contents.push({ role: 'user', parts: userParts });

    const voiceTurnPayload = {
      systemInstruction: {
        parts: [{ text: systemPromptText }],
      },
      contents,
    };

    let opened = await callGeminiWithHighDemandFallback(
      VARIANT1_VOICE_BRAIN_MODEL,
      voiceTurnPayload,
      0.92,
      true,
      {
        variant1LowVoice: true,
        fallbackModels: [VOICE_BRAIN_FAILOVER_MODEL],
        primaryRetryPasses: 1,
        timeoutMs: 9000,
      }
    );

    if (!opened || !opened.ok) {
      const dashscopeKey = String(process.env.DASHSCOPE_API_KEY || '').trim();
      const dashscopeBase = String(
        process.env.DASHSCOPE_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'
      ).replace(/\/+$/, '');
      if (dashscopeKey && !isPlaceholderKey(dashscopeKey)) {
        const dsOpened = await openDashScopeVoiceStream({
          dashscopeKey,
          dashscopeBase,
          systemPromptText,
          rawHistory,
          hasAudio,
          audioMime,
          rawAudio,
          turnPrompt,
        });
        if (dsOpened && dsOpened.ok) {
          opened = dsOpened;
        } else if (!opened) {
          opened = dsOpened;
        }
      }
    }

    if (!opened || !opened.ok) {
      res.status(opened?.status || 502).json({
        ok: false,
        error: opened?.detail || 'Voice turn stream failed',
      });
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-LLM-Model', opened.modelUsed || DEFAULT_GEMINI_MODEL);
    res.setHeader('X-Key-Slot', `${opened.keySlot}/${opened.totalKeys}`);
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    let streamClosed = false;
    req.on?.('close', () => {
      streamClosed = true;
    });

    const writeNdjson = (obj) => {
      if (streamClosed || res.writableEnded) return;
      res.write(`${JSON.stringify(obj)}\n`);
      if (typeof res.flush === 'function') {
        try {
          res.flush();
        } catch {
          // ignore
        }
      }
    };

    // Inline `pcm_16000` TTS streaming directly inside this NDJSON response (ElevenLabs OFF -> $0!):
    // Priority chain:
    //   1) Fish Audio `s3-pro` (`Mirvik Young v2 STEM UZ`, prosody.speed=1.06, ~150-300ms paid TTFA, 6x cheaper!)
    //   2) Fish Audio `s2.1-pro-free` (auto-fallback on HTTP 402 if wallet is $0 — auto-upgrades back to s3-pro once topped up!)
    //   3) `audio_fallback` -> frontend Modal OmniVoice Farruh safety net
    const fishKey = String(process.env.FISH_AUDIO_API_KEY || '').trim();
    const hasFishKey = Boolean(fishKey && !isPlaceholderKey(fishKey));
    const fishPrimaryModel = String(process.env.FISH_AUDIO_MODEL || DEFAULT_FISH_AUDIO_MODEL).trim();
    const fishVoiceId = String(process.env.FISH_AUDIO_VOICE_ID || DEFAULT_FISH_VOICE_ID).trim();

    const useInlinePcm = hasFishKey;
    let inlineTtsInFlight = 0;
    const inlineTtsQueue = [];
    const inlineElevenDisabled = true; // ElevenLabs disabled by user ($0 ElevenLabs cost)
    let inlineFishDisabled = !hasFishKey;
    const pendingTtsTasks = [];

    const acquireInlineTtsSlot = () =>
      new Promise((resolve) => {
        if (inlineTtsInFlight < 2) {
          inlineTtsInFlight += 1;
          resolve();
        } else {
          inlineTtsQueue.push(resolve);
        }
      });

    const releaseInlineTtsSlot = () => {
      const next = inlineTtsQueue.shift();
      if (next) {
        next();
      } else {
        inlineTtsInFlight = Math.max(0, inlineTtsInFlight - 1);
      }
    };

    const launchInlinePcmTts = (idx, ttsText) => {
      if (!useInlinePcm || (inlineFishDisabled && inlineElevenDisabled) || streamClosed || res.writableEnded) {
        writeNdjson({ type: 'audio_fallback', index: idx, disableEleven: inlineElevenDisabled });
        return;
      }

      const task = (async () => {
        await acquireInlineTtsSlot();
        try {
          if (streamClosed || res.writableEnded || (inlineFishDisabled && inlineElevenDisabled)) {
            writeNdjson({ type: 'audio_fallback', index: idx, disableEleven: inlineElevenDisabled });
            return;
          }

          let ttsResp = null;
          let activeProvider = '';

          // --- 1. PRIMARY: Fish Audio (`s3-pro` -> auto-fallback on 402 to `s2.1-pro-free`) ---
          if (!inlineFishDisabled) {
            const openFishStream = async (modelId) => {
              const ttsAc = new AbortController();
              const timer = setTimeout(() => ttsAc.abort(), 16000);
              const isFreeModel = /-free$/i.test(modelId);
              const fishBody = {
                text: ttsText,
                reference_id: fishVoiceId,
                format: 'pcm',
                sample_rate: 16000,
                latency: 'balanced',
                ...(!isFreeModel ? { prosody: { speed: 1.06 } } : {}),
              };
              try {
                const resp = await fetch(FISH_AUDIO_TTS_URL, {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${fishKey}`,
                    'Content-Type': 'application/json',
                    model: modelId,
                  },
                  body: JSON.stringify(fishBody),
                  signal: ttsAc.signal,
                });
                clearTimeout(timer);
                return resp;
              } catch (err) {
                clearTimeout(timer);
                throw err;
              }
            };

            const primaryIsPaid = !/-free$/i.test(fishPrimaryModel);
            const skipPaidForNow = primaryIsPaid && Date.now() < fishPaidBlocked402Until;
            let currentFishModel = skipPaidForNow ? FISH_AUDIO_FREE_FALLBACK_MODEL : fishPrimaryModel;

            try {
              let fishResp = await openFishStream(currentFishModel);

              // Auto-fallback to fast free Fish model when paid wallet is $0 (auto-recovers every 90s on top-up!)
              if (fishResp.status === 402 && currentFishModel !== FISH_AUDIO_FREE_FALLBACK_MODEL) {
                fishPaidBlocked402Until = Date.now() + 90 * 1000;
                currentFishModel = FISH_AUDIO_FREE_FALLBACK_MODEL;
                fishResp = await openFishStream(currentFishModel);
              }

              // Single brief retry on transient Fish 429 burst
              if (fishResp.status === 429 && !streamClosed && !res.writableEnded) {
                await new Promise((r) => setTimeout(r, 380));
                if (!streamClosed && !res.writableEnded) {
                  fishResp = await openFishStream(currentFishModel);
                }
              }

              if (fishResp.ok && fishResp.body) {
                ttsResp = fishResp;
                activeProvider = `fish:${currentFishModel}`;
              } else if (fishResp.status === 401) {
                inlineFishDisabled = true;
              }
            } catch {
              // Fall through cleanly to ElevenLabs below
            }
          }

          if (!ttsResp || !ttsResp.body) {
            writeNdjson({ type: 'audio_fallback', index: idx, disableEleven: true });
            return;
          }

          const pcmReader = ttsResp.body.getReader();
          let pendingBuf = Buffer.alloc(0);
          let sentFirstChunk = false;
          let totalEmittedBytes = 0;

          while (!streamClosed && !res.writableEnded) {
            const { value, done } = await pcmReader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            pendingBuf =
              pendingBuf.length > 0
                ? Buffer.concat([pendingBuf, Buffer.from(value)])
                : Buffer.from(value);

            // Fast first chunk (~100ms = 3200 bytes @ 16kHz 16-bit) for sub-250ms TTFA;
            // subsequent chunks (~300ms = 9600 bytes) for rock-solid zero-click continuity.
            const minBytes = !sentFirstChunk && idx === 0 ? 3200 : 9600;
            if (pendingBuf.length >= minBytes) {
              const evenLen = pendingBuf.length - (pendingBuf.length % 2);
              if (evenLen > 0) {
                const outSlice = pendingBuf.subarray(0, evenLen);
                pendingBuf = pendingBuf.subarray(evenLen);
                sentFirstChunk = true;
                totalEmittedBytes += evenLen;
                writeNdjson({
                  type: 'pcm',
                  index: idx,
                  sampleRate: 16000,
                  provider: activeProvider,
                  data: outSlice.toString('base64'),
                });
              }
            }
          }

          // Flush trailing even bytes
          const tailEven = pendingBuf.length - (pendingBuf.length % 2);
          if (tailEven > 0 && !streamClosed && !res.writableEnded) {
            totalEmittedBytes += tailEven;
            writeNdjson({
              type: 'pcm',
              index: idx,
              sampleRate: 16000,
              provider: activeProvider,
              data: pendingBuf.subarray(0, tailEven).toString('base64'),
            });
          }

          if (totalEmittedBytes > 0) {
            writeNdjson({ type: 'pcm_end', index: idx, provider: activeProvider });
          } else {
            writeNdjson({ type: 'audio_fallback', index: idx, disableEleven: false });
          }
        } catch {
          writeNdjson({ type: 'audio_fallback', index: idx, disableEleven: false });
        } finally {
          releaseInlineTtsSlot();
        }
      })();

      pendingTtsTasks.push(task);
    };

    const reader = opened.resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuf = '';
    let accText = '';
    let ignored = false;
    let moodEmitted = false;
    let currentMood = 'friendly';
    let userEmitted = false;
    let actCursor = 0;
    let sayCursor = 0;
    let sayIndex = 0;
    let hallucinationBlocked = false;

    const scanVoiceStream = () => {
      if (ignored) return;
      if (/<IGNORE>\s*1\s*<\/IGNORE>/i.test(accText)) {
        ignored = true;
        writeNdjson({ type: 'ignore' });
        return;
      }

      if (!moodEmitted) {
        const mMatch = accText.match(/<MOOD>([\s\S]*?)<\/MOOD>/i);
        if (mMatch) {
          moodEmitted = true;
          currentMood = normalizeOmniArchetype(mMatch[1]);
          writeNdjson({ type: 'mood', mood: currentMood });
        }
      }

      if (!userEmitted) {
        const uMatch = accText.match(/<USER>([\s\S]*?)<\/USER>/i);
        if (uMatch) {
          userEmitted = true;
          const cleanU = uMatch[1].replace(/\s+/g, ' ').trim();
          if (cleanU) {
            writeNdjson({ type: 'user', text: cleanU });
          }
        }
      }

      while (true) {
        const sub = accText.slice(actCursor);
        const aMatch = sub.match(/<ACT>([\s\S]*?)<\/ACT>/i);
        if (!aMatch) break;
        actCursor += aMatch.index + aMatch[0].length;
        if (simulationReady) {
          const parsedAct = parseJsonSafe(aMatch[1]);
          if (parsedAct && typeof parsedAct.tool === 'string') {
            writeNdjson({
              type: 'act',
              tool: parsedAct.tool.trim(),
              args: parsedAct.args && typeof parsedAct.args === 'object' ? parsedAct.args : {},
            });
          }
        }
      }

      while (sayIndex < 8) {
        const sub = accText.slice(sayCursor);
        const sMatch = sub.match(/<SAY\b([^>]*)>([\s\S]*?)<\/SAY>/i);
        if (!sMatch) break;
        sayCursor += sMatch.index + sMatch[0].length;
        const parsedAttrs = parseSayTagAttributes(sMatch[1]);
        const perSayMood = parsedAttrs.rawMood
          ? normalizeOmniArchetype(parsedAttrs.rawMood)
          : currentMood;
        const perSayFace = normalizeMirvikFace(parsedAttrs.rawFace, parsedAttrs.rawMood || perSayMood);
        const rawSay = sMatch[2].replace(/\s+/g, ' ').trim();
        if (containsNonUzbekHallucination(rawSay)) {
          hallucinationBlocked = true;
          continue;
        }
        const ttsText = cleanSpeechForElevenLabs(rawSay);
        const displayText = stripOmniVoiceTagsForDisplay(rawSay);
        if (ttsText) {
          if (!moodEmitted) {
            moodEmitted = true;
            currentMood = perSayMood;
            writeNdjson({ type: 'mood', mood: perSayMood });
          } else {
            currentMood = perSayMood;
          }
          const myIdx = sayIndex;
          sayIndex += 1;
          const streamInline = useInlinePcm && !(inlineFishDisabled && inlineElevenDisabled);
          writeNdjson({
            type: 'say',
            index: myIdx,
            mood: perSayMood,
            face: perSayFace,
            ...(parsedAttrs.pauseMs !== undefined ? { pauseMs: parsedAttrs.pauseMs } : {}),
            displayText: displayText || ttsText,
            ttsText,
            inlineAudio: streamInline,
          });
          if (streamInline) {
            launchInlinePcmTts(myIdx, ttsText);
          }
        }
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        let nl = sseBuf.indexOf('\n');
        while (nl !== -1) {
          const line = sseBuf.slice(0, nl).trim();
          sseBuf = sseBuf.slice(nl + 1);
          nl = sseBuf.indexOf('\n');
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') continue;
          try {
            const chunkObj = JSON.parse(jsonStr);
            const delta = extractStreamDeltaText(chunkObj);
            if (delta) {
              accText += delta;
              scanVoiceStream();
            }
          } catch {
            // ignore partial SSE line
          }
        }
      }
      scanVoiceStream();
    } catch {
      // stream closed — flush any remaining sentence fallback below
    }

    if (!ignored && sayIndex === 0) {
      const stripped = accText
        .replace(/<THOUGHT>[\s\S]*?<\/THOUGHT>/gi, ' ')
        .replace(/<THOUGHT>[\s\S]*$/gi, ' ')
        .replace(/<MOOD>[\s\S]*?<\/MOOD>/gi, ' ')
        .replace(/<USER>[\s\S]*?<\/USER>/gi, ' ')
        .replace(/<ACT>[\s\S]*?<\/ACT>/gi, ' ')
        .replace(/<\/?[A-Z]+[^>]*>/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const isBadLang = containsNonUzbekHallucination(stripped);
      if (isBadLang) {
        hallucinationBlocked = true;
      }
      const safeFallbackRaw =
        !isBadLang && stripped
          ? stripped
          : hallucinationBlocked
            ? `[sighs] Xo‘sh, «${topic}» bo‘yicha ekranga qara — hozir hammasini bittada tushuntiraman.`
            : '';
      const ttsFallback = cleanSpeechForElevenLabs(safeFallbackRaw);
      if (ttsFallback) {
        if (!moodEmitted) {
          writeNdjson({ type: 'mood', mood: currentMood });
        }
        const streamInline = useInlinePcm && !(inlineFishDisabled && inlineElevenDisabled);
        writeNdjson({
          type: 'say',
          index: 0,
          mood: currentMood,
          face: normalizeMirvikFace('', currentMood),
          displayText: stripOmniVoiceTagsForDisplay(safeFallbackRaw) || ttsFallback,
          ttsText: ttsFallback,
          inlineAudio: streamInline,
        });
        if (streamInline) {
          launchInlinePcmTts(0, ttsFallback);
        }
      }
    }

    if (pendingTtsTasks.length > 0) {
      await Promise.allSettled(pendingTtsTasks);
    }

    writeNdjson({ type: 'done' });
    if (!res.writableEnded) {
      res.end();
    }
    return;
  }

  /* ==========================================================================
     MODE G2: ELEVENLABS V4 TURBO LIVE ACTING TTS (`mode === "elevenlabs_tts"`)
     Streams `eleven_v4_turbo` MP3 with full inline acting tags (`[laughing]`,
     `[sarcastic]`, `[sighs]`, `[screaming furiously]`). Uses `Farruh` if tier
     permits, auto-falling back to premade `Charlie` on HTTP 402 (Free tier).
     ========================================================================== */
  if (body.mode === 'elevenlabs_tts') {
    const elevenKey = String(process.env.ELEVENLABS_API_KEY || '').trim();
    if (!elevenKey || isPlaceholderKey(elevenKey)) {
      res.status(503).json({ ok: false, error: 'ELEVENLABS_API_KEY is not configured' });
      return;
    }
    const rawText = String(body.text || '').trim().slice(0, 900);
    if (!rawText) {
      res.status(400).json({ ok: false, error: 'Missing text' });
      return;
    }
    if (containsNonUzbekHallucination(rawText)) {
      res.status(400).json({ ok: false, code: 'invalid_language', error: 'Rejected non-Uzbek hallucinated text' });
      return;
    }
    const modelId = String(process.env.ELEVENLABS_MODEL_ID || DEFAULT_ELEVENLABS_MODEL).trim();
    const configuredVoice = String(process.env.ELEVENLABS_VOICE_ID || '').trim();
    const primaryVoiceId =
      configuredVoice ||
      (elevenPrimaryVoiceBlocked402
        ? ELEVENLABS_PREMADE_FALLBACK_VOICE_ID
        : ELEVENLABS_FARRUH_VOICE_ID);

    const requestElevenMp3 = async (voiceId) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 18000);
      try {
        const resp = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
          {
            method: 'POST',
            headers: {
              'xi-api-key': elevenKey,
              'Content-Type': 'application/json',
              Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
              text: rawText,
              model_id: modelId,
              voice_settings: {
                stability: 0.15,
                similarity_boost: 0.8,
              },
            }),
            signal: ac.signal,
          }
        );
        clearTimeout(timer);
        return resp;
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    };

    try {
      let usedVoiceId = primaryVoiceId;
      let ttsResp = await requestElevenMp3(usedVoiceId);

      // Library voices (like Farruh) return 402 on Free tier -> switch seamlessly to premade Charlie
      if (ttsResp.status === 402 && usedVoiceId !== ELEVENLABS_PREMADE_FALLBACK_VOICE_ID) {
        if (!configuredVoice) {
          elevenPrimaryVoiceBlocked402 = true;
        }
        usedVoiceId = ELEVENLABS_PREMADE_FALLBACK_VOICE_ID;
        ttsResp = await requestElevenMp3(usedVoiceId);
      }

      if (!ttsResp.ok) {
        const detail = await ttsResp.text().catch(() => '');
        const errCode = /concurrent_limit_exceeded/i.test(detail)
          ? 'concurrent_limit_exceeded'
          : /quota_exceeded/i.test(detail)
            ? 'quota_exceeded'
            : `http_${ttsResp.status}`;
        res.setHeader('X-TTS-Error-Code', errCode);
        res.status(ttsResp.status).json({ ok: false, code: errCode, error: detail.slice(0, 240) });
        return;
      }

      const audioBuf = Buffer.from(await ttsResp.arrayBuffer());
      if (!audioBuf || audioBuf.byteLength < 128) {
        res.status(502).json({ ok: false, error: 'Empty ElevenLabs audio buffer' });
        return;
      }
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-TTS-Provider', 'elevenlabs');
      res.setHeader('X-TTS-Model', modelId);
      res.setHeader('X-TTS-Voice', usedVoiceId);
      res.status(200).send(audioBuf);
      return;
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE G3: ELEVENLABS SCRIBE V3 LIVE SINGLE-USE WS TOKEN (`mode === "scribe_token"`)
     Mints a short-lived single-use token so the browser connects directly to
     `wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v3_live`
     without ever exposing `ELEVENLABS_API_KEY`.
     ========================================================================== */
  if (body.mode === 'scribe_token') {
    const elevenKey = String(process.env.ELEVENLABS_API_KEY || '').trim();
    if (!elevenKey || isPlaceholderKey(elevenKey)) {
      res.status(503).json({ ok: false, error: 'ELEVENLABS_API_KEY is not configured' });
      return;
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const resp = await fetch('https://api.elevenlabs.io/v1/single-use-token/realtime_scribe', {
        method: 'POST',
        headers: { 'xi-api-key': elevenKey },
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const detail = await resp.text().catch(() => '');
        res.status(resp.status).json({ ok: false, error: detail.slice(0, 200) });
        return;
      }
      const data = await resp.json();
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, token: data?.token || '' });
      return;
    } catch (err) {
      clearTimeout(timer);
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE G4: ELEVENLABS SCRIBE V3 HTTP STT FALLBACK (`mode === "stt_elevenlabs"`)
     Clean Uzbek `scribe_v3` transcription (`tag_audio_events=false`) used as
     instant fallback if WebSocket `scribe_v3_live` could not complete.
     ========================================================================== */
  if (body.mode === 'stt_elevenlabs') {
    const elevenKey = String(process.env.ELEVENLABS_API_KEY || '').trim();
    if (!elevenKey || isPlaceholderKey(elevenKey)) {
      res.status(503).json({ ok: false, error: 'ELEVENLABS_API_KEY is not configured' });
      return;
    }
    const rawAudio = String(body.audioBase64 || '')
      .trim()
      .replace(/^data:[^,]+,/, '');
    if (rawAudio.length < 120) {
      res.status(200).json({ ok: true, text: '' });
      return;
    }
    const audioBuf = Buffer.from(rawAudio, 'base64');
    const form = new FormData();
    form.append('file', new Blob([audioBuf], { type: 'audio/wav' }), 'speech.wav');
    form.append('model_id', 'scribe_v3');
    form.append('language_code', 'uzb');
    form.append('tag_audio_events', 'false');

    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 9000);
    try {
      const resp = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
        method: 'POST',
        headers: { 'xi-api-key': elevenKey },
        body: form,
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const detail = await resp.text().catch(() => '');
        res.status(resp.status).json({ ok: false, error: detail.slice(0, 200) });
        return;
      }
      const data = await resp.json();
      const cleanText = String(data?.text || '')
        .replace(/\[[^\]]{1,48}\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        text: cleanText,
        ms: Date.now() - t0,
        model: 'scribe_v3',
      });
      return;
    } catch (err) {
      clearTimeout(timer);
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE H: MODAL OMNIVOICE PROXY FALLBACK (`mode === "omnivoice_tts"`)
     Used automatically if a strict client network blocks direct `*.modal.run` calls.
     ========================================================================== */
  if (body.mode === 'omnivoice_tts') {
    const rawText = String(body.text || '').trim().slice(0, 900);
    if (!rawText) {
      res.status(400).json({ ok: false, error: 'Missing text' });
      return;
    }
    if (containsNonUzbekHallucination(rawText)) {
      res.status(400).json({ ok: false, code: 'invalid_language', error: 'Rejected non-Uzbek hallucinated text' });
      return;
    }
    const baseModalUrl = String(process.env.MODAL_TTS_URL || DEFAULT_MODAL_OMNIVOICE_URL).replace(
      /\/+$/,
      ''
    );
    const mood = normalizeOmniArchetype(body.mood);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 25000);
    try {
      const ttsResp = await fetch(`${baseModalUrl}/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: rawText,
          mood,
          speed: Number(body.speed) || 1.0,
          num_step: 24,
          format: 'mp3',
        }),
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!ttsResp.ok) {
        const detail = await ttsResp.text().catch(() => '');
        res.status(ttsResp.status).json({ ok: false, error: detail.slice(0, 200) });
        return;
      }
      const audioBuf = Buffer.from(await ttsResp.arrayBuffer());
      res.setHeader('Content-Type', ttsResp.headers.get('content-type') || 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(audioBuf);
      return;
    } catch (err) {
      clearTimeout(timer);
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE I: REAL-TIME GROQ WHISPER UZBEK STT (`mode === "stt_groq"`)
     Sub-300ms Uzbek speech-to-text via `whisper-large-v3-turbo` for live
     while-speaking captions across ALL browsers (Chrome/Safari/Firefox/iOS/Android).
     ========================================================================== */
  if (body.mode === 'stt_groq') {
    const groqKey = String(process.env.GROQ_API_KEY || '').trim();
    if (!groqKey || isPlaceholderKey(groqKey)) {
      res.status(503).json({ ok: false, error: 'GROQ_API_KEY is not configured' });
      return;
    }
    const rawAudio = String(body.audioBase64 || '')
      .trim()
      .replace(/^data:[^,]+,/, '');
    if (rawAudio.length < 120) {
      res.status(200).json({ ok: true, text: '' });
      return;
    }
    const audioBuf = Buffer.from(rawAudio, 'base64');
    const form = new FormData();
    form.append('file', new Blob([audioBuf], { type: 'audio/wav' }), 'speech.wav');
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', 'uz');
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');

    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5500);
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'User-Agent': 'mirvo-stt/1.0',
        },
        body: form,
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const detail = await resp.text().catch(() => '');
        res.status(resp.status).json({ ok: false, error: detail.slice(0, 200) });
        return;
      }
      const data = await resp.json();
      const segs = Array.isArray(data?.segments) ? data.segments : [];
      const allNoSpeech =
        segs.length > 0 &&
        segs.every(
          (seg) =>
            (typeof seg?.no_speech_prob === 'number' && seg.no_speech_prob >= 0.62) ||
            (typeof seg?.avg_logprob === 'number' && seg.avg_logprob <= -1.25)
        );
      let cleanText = allNoSpeech
        ? ''
        : String(data?.text || '')
            .replace(/\s+/g, ' ')
            .trim();
      // Filter well-known Whisper silence hallucinations & prompt echoes
      if (
        /^(?:mavzu:?|rahmat\.?|obuna\s+bo['‘ʻ]?ling\.?|thank\s+you\.?|subtitles?\s+by.*|продолжение\s+следует\.?|o['‘ʻ]?zbek\s+tilida\s+jonli\s+savol\.?|\.+)$/i.test(
          cleanText
        )
      ) {
        cleanText = '';
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        text: cleanText,
        ms: Date.now() - t0,
      });
      return;
    } catch (err) {
      clearTimeout(timer);
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE C: GEMINI 4 LIVE EPHEMERAL AUTH TOKEN (`mode === "live_token"`)
     Mints short-lived browser WebSocket token using the 3-key sequential ring
     inside `/api/chat` (stays within Vercel Hobby 12-function limit & warm iad1!).
     ========================================================================== */
  if (isQueryLiveToken || body.mode === 'live_token') {
    const keys = resolveSequentialGeminiKeys();
    if (keys.length === 0) {
      res.status(503).json({
        ok: false,
        studentMessage: 'Gemini Live kalitlari topilmadi.',
        devMessage: 'Serverda GEMINI_API_KEYS (yoki GEMINI_API_KEY_1..3) sozlanmagan.',
      });
      return;
    }

    const attemptSlots = getSequentialAttemptSlots(keys.length);
    const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    let lastDetail = 'Token olinmadi.';

    for (const keyIdx of attemptSlots) {
      const apiKey = keys[keyIdx];
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      try {
        const resp = await fetch(GEMINI_AUTH_TOKENS_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            uses: 4,
            expireTime,
            newSessionExpireTime,
          }),
          signal: ac.signal,
        });
        clearTimeout(timer);

        if (resp.ok) {
          const data = await resp.json();
          if (data?.name) {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Live-Model', LIVE_MODEL_ID);
            res.setHeader('X-Key-Slot', `${keyIdx + 1}/${keys.length}`);
            res.status(200).json({
              ok: true,
              token: data.name,
              model: LIVE_MODEL_ID,
              keySlot: `${keyIdx + 1}/${keys.length}`,
            });
            return;
          }
        }

        const errText = await resp.text().catch(() => '');
        lastDetail = `Key#${keyIdx + 1} HTTP ${resp.status}: ${errText.slice(0, 200)}`;
        markKeyExhaustedAndAdvance(keyIdx, keys.length, resp.status);
      } catch (err) {
        clearTimeout(timer);
        lastDetail = `Key#${keyIdx + 1} error: ${err instanceof Error ? err.message : String(err)}`;
        markKeyExhaustedAndAdvance(keyIdx, keys.length, 503);
      }
    }

    res.status(502).json({
      ok: false,
      studentMessage: 'Gemini Live bilan ulanishda uzilish bo‘ldi. Qayta urinib ko‘ring.',
      devMessage: lastDetail,
    });
    return;
  }

  /* ==========================================================================
     MODE D: UNIFIED PUCK VOICE TTS (`mode === "puck_tts"`)
     Synthesizes Phase 1 Uzbek beat audio using the EXACT same `Puck` Gemini voice
     identity as Phase 2 `gemini-4-live` so there is zero voice switch!
     ========================================================================== */
  if (body.mode === 'puck_tts') {
    const rawText = String(body.text || '').trim().slice(0, 900);
    if (!rawText) {
      res.status(400).json({ ok: false, error: 'Missing text for puck_tts' });
      return;
    }

    const ttsPayload = {
      contents: [{ parts: [{ text: rawText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Puck' },
          },
        },
      },
    };

    let lastErr = 'Puck TTS failed';
    for (const ttsModel of PUCK_TTS_MODELS) {
      const ttsRes = await callGeminiHydrogenWithSequentialFailover(ttsModel, ttsPayload, false);
      if (!ttsRes.ok) {
        if (ttsRes.missingKeys) break;
        lastErr = ttsRes.detail;
        continue;
      }
      try {
        const data = await ttsRes.resp.json();
        const inline = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data)?.inlineData;
        if (inline?.data) {
          const rawBuf = Buffer.from(inline.data, 'base64');
          const isRiffWav =
            rawBuf.length > 12 &&
            rawBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
            rawBuf.subarray(8, 12).toString('ascii') === 'WAVE';
          const wavBuf = isRiffWav ? rawBuf : wrapPcm24kToWavBuffer(rawBuf, 24000);

          res.setHeader('Content-Type', 'audio/wav');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.setHeader('X-TTS-Model', ttsModel);
          res.setHeader('X-Key-Slot', `${ttsRes.keySlot}/${ttsRes.totalKeys}`);
          res.status(200).send(wavBuf);
          return;
        }
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }

    res.status(502).json({ ok: false, error: lastErr });
    return;
  }

  /* ==========================================================================
     MODE E: LAYER-2 DYNAMIC PERSONA ADAPTATION (`mode === "persona_script"`)
     Adapts ANY cached Layer-1 visual bundle (`manifest`) to ANY user profession/hobby
     in ~1.5s without regenerating a single line of HTML/SVG visual code!
     ========================================================================== */
  if (body.mode === 'persona_script') {
    const personaPrompt = String(body.personaPrompt || '').trim().slice(0, 120);
    const manifest = body.manifest;
    if (!personaPrompt || !manifest || !Array.isArray(manifest.steps)) {
      res.status(400).json({ ok: false, error: 'Missing personaPrompt or manifest' });
      return;
    }

    const safeSlots = {};
    for (const [k, spec] of Object.entries(manifest.slots || {})) {
      if (spec && spec.analogySafe) {
        safeSlots[k] = { default: spec.default, maxLen: spec.maxLen || 38 };
      }
    }

    const compactSteps = manifest.steps.map((s, idx) => ({
      beatId: `b${idx + 1}`,
      stepId: s.id,
      titleUz: s.titleUz,
      intent: s.intent,
      focus: s.focus,
      params: s.params,
    }));

    const sysPrompt = `Sen MIRVIK — har qanday insonning kasbi yoki qiziqishiga moslab fizikani ko‘cha tilida, o‘ta samimiy va mantiqan 100% aniq O‘ZBEK tilida tushuntiradigan ustozsan!
Vazifang: Mavjud interaktiv vizual simulyatsiyani («${manifest.titleUz}», bundleId: "${manifest.bundleId}") foydalanuvchi kiritgan SOHA / QIZIQISH («${personaPrompt}») hayotidan olingan ANIQ OQIM-BOSIM-TORAYISH ANALOGIYASI bilan tushuntiruvchi JSON ssenariy yaratish.

QAT’IY FIZIK VA USLUBIY QOIDALAR:
1. HAQIQIY BOSIM → TOR BO‘G‘IN → OQIM TIZIMINI TANLA:
   - Kuchlanish (U) = itaruvchi bosim/kuch (masalan, Oshpazda: krem xaltasini qo‘l bilan siqish bosimi; Taksichida: mashinalar oqimi bosimi; Futbolchida: hujum paslari bosimi; Dasturchida: trafik so‘rovlari bosimi).
   - Qarshilik (R) = oqim o‘tadigan TOR BO‘G‘IN / TIQILINCH (masalan, Oshpazda: krem xaltasining tor uchi/nasadkasi yoki mayda elak; Taksichida: tirband tor yo‘lak; Futbolchida: zich himoya koridori; Dasturchida: tor rate-limiter). "Qalin qoshiq" kabi oqim o‘tmaydigan buyumlarni ASLO yozma!
   - Tok kuchi (I) = shu tor joydan vaqt birligida o‘tayotgan natijaviy oqim.
2. BIRLIKLARNI BUYUMLARGA YOPISHTIRMA (QAT’IY TAQIQ!):
   - "o‘n ikki voltlik sharbat", "uch amperlik krem", "to‘rt omlik ko‘cha" kabi sun’iy iboralarni QAT’IYAN ISHLATMA!
   - Avval 1 qisqa gapda hayotiy o‘xshatishni tabiiy ayt, keyin 1 qisqa gapda doskadagi haqiqiy elektr ko‘rsatkichiga bog‘la ("Doskada ham xuddi shunday: o‘n ikki volt kuchlanish to‘rt om qarshilikdan o‘tib, uch amper tok beryapti").
3. Kitobiy va sun’iy AI jumlalar ("hech o‘ylab ko‘rganmisiz", "buning siri oddiy", "keling birgalikda", "ajoyib") QAT’IYAN TAQIQLANADI!
4. Har bir beat ("sayUz") 20–26 ta jonli og‘zaki o‘zbekcha so‘zdan iborat bo‘lsin (raqamlarni so‘z bilan yoz: "o‘n ikki volt", "to‘rt om", "uch amper", "bir yarim amper").
5. Faqat ruxsat etilgan analogySafe slotlargagina 2–4 so‘zlik (maksimum 26 belgi!) qisqa o‘zbekcha yorliq ber: ${JSON.stringify(safeSlots)}. Ilmiy *.term slotlarga TEGMA!
6. "personaBadgeUz" ga FAQAT kasb/qiziqishning qisqa nomini yoz ("rejimi" so‘zini qo‘shma, masalan: "Oshpaz", "Taksichi", "Futbolchi").
7. Har bir beat berilgan 6 qadamga ketma-ket mos tushsin: ${JSON.stringify(compactSteps)}.

FAQAT toza JSON qaytar:
{
  "personaLabelUz": "Kasb va qisqa analogiya nomi (masalan: Oshpaz · Krem xaltasi va tor nasadka)",
  "personaBadgeUz": "Qisqa nom (masalan: Oshpaz)",
  "analogySummaryUz": "1 gaplik aniq analogiya izohi",
  "initialLabels": { "<safeSlotKey>": "2-4 so‘zlik aniq o‘xshatish (<=26 belgi)" },
  "beats": [
    {
      "id": "b1",
      "stepId": "<stepId>",
      "sayUz": "20-26 so‘zlik tabiiy og‘zaki o‘zbekcha tushuntirish...",
      "highlightIds": ["<elementId>"]
    }
  ]
}`;

    const scriptReq = {
      systemInstruction: { parts: [{ text: sysPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Soha yoki qiziqish: «${personaPrompt}». Qoidalarga 100% amal qilib 6-beatli JSON ssenariy tuz.`,
            },
          ],
        },
      ],
    };

    const llmRes = await callGeminiWithHighDemandFallback(
      FAST_PERSONA_MODEL,
      scriptReq,
      0.4,
      false,
      { fastJson: true, fallbackModels: FAST_PERSONA_FALLBACK_MODELS }
    );
    if (!llmRes.ok) {
      res.status(llmRes.status || 502).json({
        ok: false,
        studentMessage: 'Persona ssenariysini tuzishda vaqtinchalik uzilish bo‘ldi.',
        devMessage: llmRes.detail,
      });
      return;
    }

    try {
      const data = await llmRes.resp.json();
      const rawTxt = extractTextFromGeminiCandidate(data);
      const parsed = parseJsonSafe(rawTxt);
      if (!parsed || !Array.isArray(parsed.beats) || parsed.beats.length === 0) {
        throw new Error('Invalid JSON structure from persona_script');
      }

      const sanitizeLabels = (rawMap) => {
        const out = {};
        if (!rawMap || typeof rawMap !== 'object') return out;
        for (const [k, v] of Object.entries(rawMap)) {
          if (safeSlots[k] && typeof v === 'string' && v.trim()) {
            out[k] = v.trim().slice(0, safeSlots[k].maxLen);
          }
        }
        return out;
      };

      const validElSet = new Set(Object.keys(manifest.elements || {}));
      const slug = personaPrompt
        .toLowerCase()
        .replace(/[^a-z0-9а-яёўқғҳ'-]+/gi, '-')
        .slice(0, 32);

      const normalizedBeats = manifest.steps.map((st, idx) => {
        const candidate = parsed.beats[idx] || {};
        const hlIds = Array.isArray(candidate.highlightIds)
          ? candidate.highlightIds.filter((id) => validElSet.has(id))
          : st.focus || [];
        return {
          id: `b${idx + 1}`,
          stepId: st.id,
          sayUz: stripRepetitiveOpeners(
            candidate.sayUz || `${st.titleUz}. Parametrlarga e’tibor bering.`
          ),
          labels: candidate.labels ? sanitizeLabels(candidate.labels) : undefined,
          cues:
            hlIds.length > 0
              ? [
                  {
                    at: 0.06,
                    cmd: { type: 'highlight', ids: hlIds, style: 'pulse', ttlMs: 4200 },
                  },
                ]
              : [],
        };
      });

      const scriptOut = {
        scriptId: `${manifest.topicKey}.${slug}.uz.dyn`,
        bundleId: manifest.bundleId,
        personaId: slug || 'custom',
        personaLabelUz: String(parsed.personaLabelUz || `${personaPrompt} uchun moslashtirilgan`).slice(0, 70),
        personaBadgeUz: String(parsed.personaBadgeUz || personaPrompt)
          .replace(/\s+rejimi$/i, '')
          .trim()
          .slice(0, 28),
        analogySummaryUz: String(parsed.analogySummaryUz || '').slice(0, 180),
        voice: { provider: 'gemini', voiceName: 'Puck' },
        initialLabels: sanitizeLabels(parsed.initialLabels),
        beats: normalizedBeats,
      };

      res.setHeader('X-LLM-Model', llmRes.modelUsed || modelName);
      res.setHeader('X-Key-Slot', `${llmRes.keySlot}/${llmRes.totalKeys}`);
      res.status(200).json({ ok: true, script: scriptOut });
      return;
    } catch (e) {
      res.status(502).json({
        ok: false,
        studentMessage: 'Ssenariyni o‘qishda xatolik bo‘ldi — qayta urinib ko‘ring.',
        devMessage: e instanceof Error ? e.message : String(e),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE B: AUTO-FIX SANDBOX (`mode === "fix_code"`)
     ========================================================================== */
  if (body.mode === 'fix_code') {
    const brokenHtml = String(body.html || '').slice(0, 18000);
    const runtimeError = String(body.error || 'Unknown JS error').slice(0, 400);
    const topicPrompt = String(body.topicPrompt || '').slice(0, 200);

    if (!brokenHtml) {
      res.status(400).json({ ok: false, error: 'Missing broken html' });
      return;
    }

    const fixPayload = {
      systemInstruction: {
        parts: [{ text: buildFixCodeSystemPrompt() }],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Mavzu: ${topicPrompt}\nIframe ichidagi JS xatosi: ${runtimeError}\n\nTuzatilishi kerak bo‘lgan HTML:\n${brokenHtml}`,
            },
          ],
        },
      ],
    };

    const result = await callGeminiWithHighDemandFallback(modelName, fixPayload, 0.15, false);
    if (!result.ok) {
      res.status(result.status || 502).json({ ok: false, error: result.detail });
      return;
    }

    try {
      const data = await result.resp.json();
      const fixedHtml = extractCleanHtml(extractTextFromGeminiCandidate(data));
      if (fixedHtml && fixedHtml.includes('<html')) {
        res.setHeader('X-LLM-Model', result.modelUsed || modelName);
        res.setHeader('X-Key-Slot', `${result.keySlot}/${result.totalKeys}`);
        res.status(200).json({ ok: true, html: fixedHtml });
        return;
      }
    } catch {
      // fall through
    }

    res.status(502).json({ ok: false, error: 'Auto-fix returned invalid HTML' });
    return;
  }

  /* ==========================================================================
     MODE A: 3-STAGE NDJSON STREAMING (`hook` -> `sandbox` -> `exam`)
     ========================================================================== */
  const userText = String(body.userText || '').trim();
  const rawAudioB64 = String(body.audioBase64 || '')
    .trim()
    .replace(/^data:[^,]+,/, '');
  const hasAudio = rawAudioB64.length > 64;
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];

  const contents = [];
  for (const m of rawMessages.slice(-4)) {
    if (!m || typeof m.content !== 'string' || !m.content.trim()) continue;
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content.slice(0, 350) }],
    });
  }

  const textInstruction = hasAudio
    ? `O‘quvchi ovozli savol yubordi${userText ? ` (${userText})` : ''}. Ovozni eshitib <HOOK>...</HOOK>, <EXAM>...</EXAM> va <SANDBOX title="..."><!DOCTYPE html>...</html></SANDBOX> tartibida qaytar!`
    : `O‘quvchi so‘radi: «${userText}». Aynan shu savol uchun noldan jonli interaktiv simulyatsiya va imtihon tuzib <HOOK>...</HOOK>, <EXAM>...</EXAM> va <SANDBOX title="..."><!DOCTYPE html>...</html></SANDBOX> tartibida qaytar!`;

  const userParts = hasAudio
    ? [
        { inlineData: { mimeType: 'audio/wav', data: rawAudioB64 } },
        { text: textInstruction },
      ]
    : [{ text: textInstruction }];

  contents.push({ role: 'user', parts: userParts });

  const geminiRequestBody = {
    systemInstruction: {
      parts: [{ text: buildInfiniteSandboxSystemPrompt(hasAudio) }],
    },
    contents,
  };

  const opened = await callGeminiWithHighDemandFallback(modelName, geminiRequestBody, 0.35, true);

  if (!opened.ok) {
    if (opened.missingKeys) {
      res.status(503).json({
        error: true,
        studentMessage:
          'Mirvik ustozi hozircha ulanmagan. Iltimos, birozdan keyin qayta urinib ko‘ring.',
        devMessage:
          'Serverda GEMINI_API_KEYS (yoki GEMINI_API_KEY_1..3) topilmadi. Vercel Environment Variables ga kiriting.',
      });
      return;
    }

    res.status(502).json({
      error: true,
      studentMessage:
        'Mirvik bilan bog‘lanishda vaqtinchalik uzilish bo‘ldi. Qayta urinib ko‘ring!',
      devMessage: `Gemini (${modelName}) muvaffaqiyatsiz: ${opened.detail}`,
    });
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('X-LLM-Model', opened.modelUsed || modelName);
  res.setHeader('X-Key-Slot', `${opened.keySlot}/${opened.totalKeys}`);
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const reader = opened.resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let sseBuffer = '';
  let fullStreamText = '';
  let hookEmitted = false;
  let sandboxEmitted = false;
  let examEmitted = false;
  let bufferedExamEv = null;

  const scanAndEmitStages = () => {
    if (!hookEmitted) {
      const hookMatch = fullStreamText.match(/<HOOK[^>]*>([\s\S]*?)<\/HOOK>/i);
      if (hookMatch) {
        const hookEv = normalizeHookPayload(hookMatch[1]);
        if (hookEv) {
          hookEmitted = true;
          res.write(`${JSON.stringify(hookEv)}\n`);
        }
      }
    }

    if (!bufferedExamEv) {
      const exMatch = fullStreamText.match(/<EXAM[^>]*>([\s\S]*?)<\/EXAM>/i);
      if (exMatch) {
        bufferedExamEv = normalizeExamPayload(exMatch[1]);
      }
    }

    if (!sandboxEmitted) {
      const sbMatch = fullStreamText.match(
        /<SANDBOX(?:\s+title=["']([^"']*)["'])?[^>]*>([\s\S]*?)<\/SANDBOX>/i
      );
      if (sbMatch) {
        const title = (sbMatch[1] || userText || 'Interaktiv simulyatsiya').trim();
        const html = extractCleanHtml(sbMatch[2]);
        if (html) {
          sandboxEmitted = true;
          res.write(
            `${JSON.stringify({
              type: 'sandbox',
              title,
              html,
            })}\n`
          );
        }
      }
    }

    if (sandboxEmitted && !examEmitted && bufferedExamEv) {
      examEmitted = true;
      res.write(`${JSON.stringify(bufferedExamEv)}\n`);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      let nl = sseBuffer.indexOf('\n');
      while (nl !== -1) {
        const rawLine = sseBuffer.slice(0, nl).trim();
        sseBuffer = sseBuffer.slice(nl + 1);
        nl = sseBuffer.indexOf('\n');

        if (!rawLine || !rawLine.startsWith('data:')) continue;
        const dataStr = rawLine.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;

        try {
          const sseObj = JSON.parse(dataStr);
          const delta = extractTextFromGeminiCandidate(sseObj);
          if (delta) {
            fullStreamText += delta;
            scanAndEmitStages();
          }
        } catch {
          // ignore malformed SSE chunks
        }
      }
    }

    scanAndEmitStages();
  } catch {
    // Stream interrupted — emit safe recovery below
  }

  if (!hookEmitted) {
    const fallbackText =
      'Keling, bu jarayonni quruq qoidasiz — o‘zingiz boshqaradigan jonli modelda sinab ko‘ramiz!';
    res.write(
      `${JSON.stringify({
        type: 'hook',
        mood: 'teacher',
        text: fallbackText,
        speech: cleanSpeechForModalTts(fallbackText),
      })}\n`
    );
  }

  if (!sandboxEmitted) {
    const rawHtmlMatch = fullStreamText.match(/(<!DOCTYPE\s+html[\s\S]*?<\/html>)/i);
    const recoveredHtml = rawHtmlMatch
      ? extractCleanHtml(rawHtmlMatch[1])
      : buildFallbackSandboxHtml(userText);
    res.write(
      `${JSON.stringify({
        type: 'sandbox',
        title: userText || 'Interaktiv laboratoriya',
        html: recoveredHtml,
      })}\n`
    );
  }

  if (!examEmitted) {
    if (bufferedExamEv) {
      res.write(`${JSON.stringify(bufferedExamEv)}\n`);
    } else {
      res.write(
        `${JSON.stringify({
          type: 'exam',
          questions: [
            {
              id: 'fb-q1',
              prompt:
                'Simulyatsiyada A = 5 va B = 4 bo‘lganda A + B yig‘indi nechaga teng bo‘ladi?',
              answer: '9',
              accepted_answers: ['9', '+9'],
              hint: 'Slayderlarda A ni 5 ga, B ni 4 ga qo‘yib pastdagi ko‘rsatkichga qarang.',
            },
            {
              id: 'fb-q2',
              prompt: 'A = 6 va B = 5 qilib qo‘ysangiz, A × B ko‘paytma nechaga teng chiqadi?',
              answer: '30',
              accepted_answers: ['30'],
              hint: 'Olti va besh sonlari ko‘paytmasini simulyatorda tekshiring.',
            },
          ],
        })}\n`
      );
    }
  }

  res.end();
}
