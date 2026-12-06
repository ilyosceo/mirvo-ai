export const maxDuration = 30;

const GEMINI_AUTH_TOKENS_URL = 'https://generativelanguage.googleapis.com/v1alpha/auth_tokens';
const LIVE_MODEL_ID = 'models/gemini-4-live';

let activeKeyIndex = 0;
const keyCooldownUntil = new Map();

function isPlaceholderKey(k) {
  return (
    !k ||
    k.length < 16 ||
    /^(SIZNING_API_KALITINGIZ|YOUR_API_KEY|PASTE_|PLACEHOLDER|REPLACE|MY_)/i.test(k)
  );
}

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

function getSequentialAttemptSlots(keyCount) {
  if (keyCount <= 0) return [];
  const now = Date.now();
  const start = activeKeyIndex % keyCount;
  const ready = [];
  const cooled = [];

  for (let offset = 0; offset < keyCount; offset++) {
    const idx = (start + offset) % keyCount;
    const until = keyCooldownUntil.get(idx) || 0;
    if (until <= now) {
      ready.push(idx);
    } else {
      cooled.push({ idx, until });
    }
  }

  cooled.sort((a, b) => a.until - b.until);
  return [...ready, ...cooled.map((c) => c.idx)];
}

function markKeyExhaustedAndAdvance(keyIdx, keyCount, httpStatus) {
  const cooldownMs =
    httpStatus === 429
      ? 10 * 60 * 1000
      : httpStatus === 401 || httpStatus === 403
        ? 30 * 60 * 1000
        : 30 * 1000;
  keyCooldownUntil.set(keyIdx, Date.now() + cooldownMs);
  if (keyCount > 1) {
    activeKeyIndex = (keyIdx + 1) % keyCount;
  }
}

/**
 * Mints a short-lived Ephemeral Auth Token (`auth_tokens/...`) for `models/gemini-4-live`
 * using the 3-key sequential failover chain (`Key 1 -> Key 2 -> Key 3`).
 * Browser connects directly over WebSocket (`BidiGenerateContentConstrained`) without ever seeing raw API keys!
 */
export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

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
          activeKeyIndex = keyIdx;
          keyCooldownUntil.delete(keyIdx);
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
}
