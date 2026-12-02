export const maxDuration = 60;

const DEFAULT_GPU_DIRECT_MODAL_URL =
  'https://ilyosbekorolov135--mirvo-ai-backend-mirvikomnivoice-tts-app.us-east.modal.run';

export default async function handler(req, res) {
  const rawModalUrl = (
    process.env.MODAL_TTS_URL ||
    process.env.MODAL_BACKEND_URL ||
    DEFAULT_GPU_DIRECT_MODAL_URL
  )
    .trim()
    .replace(/\/+$/, '');

  // Support GET /api/speak?warmup=1 for Intent Pre-warm
  if (req.method === 'GET') {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    if (urlObj.searchParams.get('warmup') === '1') {
      const warmupUrl = rawModalUrl.replace(/\/(speak|tts)$/, '') + '/warmup';
      try {
        const r = await fetch(warmupUrl, { method: 'GET' });
        res.status(200).json({ ok: r.ok, warm: true });
      } catch {
        res.status(200).json({ ok: false, warm: false });
      }
      return;
    }
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  if (!rawModalUrl || /PASTE_YOUR_MODAL_URL/i.test(rawModalUrl)) {
    res.status(204).end();
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};

  // Lightweight GPU pre-warm ping
  if (body.warmup === true) {
    const warmupUrl = rawModalUrl.replace(/\/(speak|tts)$/, '') + '/warmup';
    try {
      const r = await fetch(warmupUrl, { method: 'GET' });
      res.status(200).json({ ok: r.ok, warm: true });
    } catch {
      res.status(200).json({ ok: false, warm: false });
    }
    return;
  }

  const text = String(body.text || '').trim();
  const mood = String(body.mood || 'friendly').trim().toLowerCase();
  const num_step = Math.max(8, Math.min(32, Number(body.num_step) || 12));

  if (!text) {
    res.status(204).end();
    return;
  }

  const speakEndpoint = rawModalUrl.endsWith('/speak')
    ? rawModalUrl
    : `${rawModalUrl}/speak`;

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'audio/mpeg, audio/wav, application/json',
  };

  const internalSecret = (process.env.MIRVO_INTERNAL_SECRET || '').trim();
  if (internalSecret) {
    headers['X-Mirvo-Secret'] = internalSecret;
    headers['Authorization'] = `Bearer ${internalSecret}`;
  }

  try {
    const upstream = await fetch(speakEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text, mood, num_step, format: 'mp3' }),
    });

    if (!upstream.ok) {
      res.status(204).end();
      return;
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();

    if (contentType.includes('application/json')) {
      const json = await upstream.json();
      const b64 = json?.audioBase64 || json?.audio_base64 || '';
      if (!b64) {
        res.status(204).end();
        return;
      }
      const mime = json?.mimeType || 'audio/mpeg';
      const audioBuffer = Buffer.from(b64, 'base64');
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(200).send(audioBuffer);
      return;
    }

    const arrayBuf = await upstream.arrayBuffer();
    const audioBuffer = Buffer.from(arrayBuf);
    if (!audioBuffer.length) {
      res.status(204).end();
      return;
    }

    res.setHeader('Content-Type', contentType || 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(audioBuffer);
  } catch {
    res.status(204).end();
  }
}
