import express, { type Request, type Response } from 'express';
import { normalizeUzbekForOmniVoice } from '../../lib/uzTtsNormalizer.js';

export const maxDuration = 60;

const app = express();
app.use(express.json({ limit: '6mb' }));

export const DEFAULT_MIRVO_MODAL_URL =
  'https://ilyosbekorolov135--mirvo-ai-backend-fastapi-app.us-east.modal.run';

app.all(['/api/speech/tts', '/speech/tts', '/tts', '/'], async (req: Request, res: Response) => {
  if (req.method === 'GET') {
    res.json({
      ok: true,
      route: '/api/speech/tts',
      service: 'Mirvo Mirvik OmniVoice TTS Proxy',
      modalTarget: DEFAULT_MIRVO_MODAL_URL,
    });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const rawModalUrl = process.env.MODAL_BACKEND_URL?.trim();
  const useDefaultModal =
    !rawModalUrl || rawModalUrl.includes('PASTE_YOUR_MODAL_URL_HERE');
  const modalUrl = (useDefaultModal ? DEFAULT_MIRVO_MODAL_URL : rawModalUrl!).replace(
    /\/+$/,
    ''
  );
  const internalSecret = process.env.MIRVO_INTERNAL_SECRET?.trim() || '';

  const { text, texts, voice, gender, pitch, speed, rate, mood, ttsMood } = req.body || {};
  const rawEffectiveText = text || (Array.isArray(texts) ? texts.join(' ') : '') || '';
  const effectiveText = normalizeUzbekForOmniVoice(String(rawEffectiveText));
  if (!effectiveText.trim()) {
    res.json({ fallback: true, audioBase64: null });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 56_000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, audio/*',
    };
    if (internalSecret) {
      headers['X-Mirvo-Secret'] = internalSecret;
      headers['Authorization'] = `Bearer ${internalSecret}`;
    }

    const payload = {
      text: effectiveText,
      texts: [effectiveText],
      voice: voice || 'mirvik',
      mood: ttsMood || mood || 'friendly',
      gender: gender || 'male',
      pitch: pitch ?? 1.0,
      speed: speed ?? rate ?? 1.0,
    };

    // Target Modal /speak OmniVoice endpoint (also mounted at /tts)
    const targetUrl =
      modalUrl.endsWith('/speak') || modalUrl.endsWith('/tts')
        ? modalUrl
        : `${modalUrl}/speak`;
    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (upstream.ok) {
      const contentType = upstream.headers.get('content-type') || 'application/json';

      // 1. If upstream returns audio bytes
      if (contentType.includes('audio/') || contentType.includes('application/octet-stream')) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (req.headers.accept?.includes('audio/')) {
          res.type(contentType).send(buf);
          return;
        }
        res.json({
          audioBase64: buf.toString('base64'),
          mimeType: contentType.includes('audio/') ? contentType : 'audio/mp3',
        });
        return;
      }

      // 2. If upstream returns JSON
      const json = await upstream.json();
      res.json(json);
      return;
    }

    console.warn(`Modal /tts returned HTTP ${upstream.status}`);
  } catch (err) {
    console.warn('Modal TTS proxy error, falling back:', err);
  } finally {
    clearTimeout(timer);
  }

  // Graceful fallback: return 200 JSON with fallback: true so frontend voiceEngine uses Web Speech API seamlessly
  res.json({
    fallback: true,
    audioBase64: null,
  });
});

export default app;
