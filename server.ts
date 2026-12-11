import fs from 'fs';
import path from 'path';
import express from 'express';

// Load .env and .env.local into process.env for local `tsx server.ts` runs
for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.resolve(process.cwd(), envFile);
  if (fs.existsSync(fullPath)) {
    const content = fs.readFileSync(fullPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}
import { GoogleGenAI } from '@google/genai';
import { createTutorResolveRouter } from './tutor/resolve.js';
import { generateQwenOmni3DLesson } from './lib/qwenOmni3DDirector.js';
import { streamQwenHtmlLesson } from './lib/qwenHtmlGenerator.js';
import { adaptMirvoSceneWithQwen } from './lib/qwenSceneAdapter.js';
import { runMirvikTurn, type MirvikTurnRequest } from './lib/mirvikTutorEngine.js';
import mirvikMafsApp from './api/tutor/mirvik-mafs.js';
import ttsProxyApp from './api/speech/tts.js';
import chatProxyHandler from './api/chat.js';
import speakProxyHandler from './api/speak.js';
import {
  applyRateLimitHeaders,
  checkIpRateLimit,
  sendRateLimitError,
} from './server/rateLimit.js';
import {
  getCachedExplainVideoResult,
  handleExplainVideoRequest,
  type ExplainVideoRequestBody,
} from './server/videoLessonService.js';
import {
  generateUz3DLesson,
  getCachedUz3DLesson,
  type GenerateUz3DLessonRequest,
} from './server/uz3dLessonService.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

function isUsableGeminiKey(raw?: string): raw is string {
  if (!raw) return false;
  const k = raw.trim();
  if (k.length < 20) return false;
  return !/^(MY_|YOUR_|TEST_|DEMO_|PLACEHOLDER|REPLACE|CHANGEME|GEMINI_API_KEY)/i.test(k);
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  return isUsableGeminiKey(apiKey)
    ? new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      })
    : null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  const { router: tutorRouter } = createTutorResolveRouter({
    dataDir: process.cwd(),
    getGeminiClient,
  });

  app.post('/api/tutor/html-lesson', async (req, res) => {
    const qwenApiKey =
      process.env.QWEN_API_KEY?.trim() || process.env.DASHSCOPE_API_KEY?.trim();
    const { query = '', stepCount = 5, continueFrom = '', pass = 1 } = req.body || {};
    const trimmed = String(query || '').trim();
    if (!trimmed) {
      res.status(400).json({ error: 'Mavzu nomi kiritilishi shart.' });
      return;
    }
    if (!qwenApiKey) {
      res.status(503).json({ error: 'QWEN_API_KEY sozlanmagan.' });
      return;
    }
    await streamQwenHtmlLesson({
      apiKey: qwenApiKey,
      query: trimmed,
      stepCount: Math.max(4, Math.min(6, Number(stepCount) || 5)),
      continueFrom: String(continueFrom || ''),
      pass: Math.max(1, Math.min(12, Number(pass) || 1)),
      res,
      maxRunMs: 180_000,
    });
  });

  app.post('/api/tutor/html-scene-adapt', async (req, res) => {
    const qwenApiKey =
      process.env.QWEN_API_KEY?.trim() || process.env.DASHSCOPE_API_KEY?.trim();
    const { query = '', modelId = '', stepCount = 5 } = req.body || {};
    const trimmedQuery = String(query || '').trim();
    const trimmedModelId = String(modelId || '').trim();
    if (!trimmedQuery || !trimmedModelId) {
      res.status(400).json({ error: 'query va modelId kiritilishi shart.' });
      return;
    }
    if (!qwenApiKey) {
      res.status(503).json({ error: 'QWEN_API_KEY sozlanmagan.' });
      return;
    }
    try {
      const result = await adaptMirvoSceneWithQwen({
        apiKey: qwenApiKey,
        query: trimmedQuery,
        modelId: trimmedModelId,
        stepCount: Math.max(4, Math.min(6, Number(stepCount) || 5)),
        originUrl: `http://127.0.0.1:${PORT}`,
      });
      res.json(result);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Scene adapt xatosi.',
      });
    }
  });

  app.post('/api/tutor/resolve', async (req, res, next) => {
    const qwenApiKey =
      process.env.QWEN_API_KEY?.trim() || process.env.DASHSCOPE_API_KEY?.trim();
    if (!qwenApiKey) {
      next();
      return;
    }
    const { query = '', stepCount, stepsCount, imageBase64, imageMimeType } = req.body || {};
    const trimmed = String(query || '').trim();
    if (!trimmed && !imageBase64) {
      next();
      return;
    }
    const started = Date.now();
    const safeCount = Math.max(4, Math.min(12, Number(stepsCount || stepCount || 4)));
    const result = await generateQwenOmni3DLesson({
      apiKey: qwenApiKey,
      query: trimmed || 'Rasm asosida 3D texnik tahlil',
      stepCount: safeCount,
      imageBase64,
      imageMimeType,
    });
    if (result) {
      res.json({
        lesson: result.lesson,
        stage: 'qwen-omni',
        model: result.modelUsed,
        latency_ms: Date.now() - started,
        token_usage: result.tokenUsage,
      });
      return;
    }
    next();
  });

  app.use(tutorRouter);

  app.get('/api/generate-lesson', (req, res) => {
    const videoId = String(req.query.video_id || '').trim();
    if (!videoId) {
      res.status(400).json({ error: 'video_id parametri talab qilinadi.' });
      return;
    }
    const hit = getCachedUz3DLesson(videoId);
    if (!hit) {
      res.status(404).json({ cached: false });
      return;
    }
    res.json(hit);
  });

  app.post('/api/generate-lesson', async (req, res) => {
    try {
      const body = (req.body || {}) as GenerateUz3DLessonRequest;
      const hasContent = Boolean(
        body.subtitles?.trim() ||
          body.audio_base64?.trim() ||
          body.image_base64?.trim() ||
          body.topic?.trim() ||
          body.video_id?.trim()
      );
      if (!hasContent) {
        res.status(400).json({
          error: 'Subtitr matni, audio, rasm yoki mavzu nomi yuborilishi shart.',
        });
        return;
      }

      const videoId = body.video_id?.trim();
      if (videoId) {
        const hit = getCachedUz3DLesson(videoId);
        if (hit) {
          res.json(hit);
          return;
        }
      }

      const limitStatus = checkIpRateLimit(req, { bucket: 'ai-lessons' });
      if (!limitStatus.allowed) {
        sendRateLimitError(res, limitStatus);
        return;
      }
      applyRateLimitHeaders(res, limitStatus);

      const lesson = await generateUz3DLesson(body);
      res.json(lesson);
    } catch (err) {
      console.error('Error in /api/generate-lesson:', err);
      res.status(500).json({ error: 'Uz3D darsini yaratishda xatolik yuz berdi.' });
    }
  });

  app.post('/api/explain-video', async (req, res) => {
    try {
      const body = (req.body || {}) as ExplainVideoRequestBody;
      const hasFrames = Array.isArray(body.frames) && body.frames.length > 0;
      const hasAudio = Boolean(body.audioBase64?.trim());
      const hasTopicOrUrl = Boolean(
        body.topic?.trim() || body.youtubeUrl?.trim() || body.notes?.trim()
      );
      if (!hasFrames && !hasAudio && !hasTopicOrUrl) {
        res.status(400).json({
          error: 'Video kadrlar, audio, YouTube havolasi yoki mavzu nomi yuborilishi kerak.',
        });
        return;
      }

      const cached = getCachedExplainVideoResult(body);
      if (cached) {
        res.json(cached);
        return;
      }

      const limitStatus = checkIpRateLimit(req, { bucket: 'ai-lessons' });
      if (!limitStatus.allowed) {
        sendRateLimitError(res, limitStatus);
        return;
      }
      applyRateLimitHeaders(res, limitStatus);

      const result = await handleExplainVideoRequest(body);
      res.json(result);
    } catch (err) {
      console.error('Error in /api/explain-video:', err);
      res.status(500).json({ error: "Videodan dars yaratishda xatolik yuz berdi." });
    }
  });

  app.post('/api/tutor/mirvik-turn', async (req, res) => {
    const qwenApiKey =
      process.env.QWEN_API_KEY?.trim() || process.env.DASHSCOPE_API_KEY?.trim();
    if (!qwenApiKey) {
      res.status(503).json({ error: 'QWEN_API_KEY sozlanmagan.' });
      return;
    }
    const body = (req.body || {}) as Partial<MirvikTurnRequest>;
    try {
      const result = await runMirvikTurn({
        apiKey: qwenApiKey,
        topicTitle: String(body.topicTitle || 'Interaktiv dars').trim(),
        studentMessage: body.studentMessage,
        audioBase64: body.audioBase64,
        audioFormat: body.audioFormat,
        intent: body.intent,
        clickedPart: body.clickedPart,
        banterLevel: body.banterLevel,
        errorStreak: body.errorStreak,
        currentStepIdx: body.currentStepIdx,
        steps: body.steps,
        parts: body.parts,
        history: body.history,
      });
      res.json(result);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Mirvik xatosi.',
      });
    }
  });

  app.post('/api/chat', (req, res) => {
    void chatProxyHandler(req, res);
  });
  app.post('/api/lesson/prepare', (req, res) => {
    req.body = { ...(req.body || {}), mode: 'lesson_prepare' };
    void chatProxyHandler(req, res);
  });
  app.all('/api/live-token', (req, res) => {
    req.body = { ...(req.body || {}), mode: 'live_token' };
    void chatProxyHandler(req, res);
  });
  app.post('/api/speak', (req, res) => {
    void speakProxyHandler(req, res);
  });
  app.use('/api/tutor/mirvik-mafs', mirvikMafsApp);
  app.use('/api/speech/tts', ttsProxyApp);
  app.use('/api/tts', ttsProxyApp);
  app.use('/api/speak', ttsProxyApp);
  app.use('/speak', ttsProxyApp);

  // Proxy RCSB PDB files for 3Dmol.js molecule viewer
  app.get('/api/chem/pdb/:id', async (req, res) => {
    const rawId = String(req.params.id || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(rawId)) {
      res.status(400).json({ error: "Noto'g'ri PDB identifikatori." });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const upstream = await fetch(`https://files.rcsb.org/download/${rawId}.pdb`, {
        signal: controller.signal,
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `PDB (${rawId}) topilmadi.` });
        return;
      }
      const text = await upstream.text();
      res.type('text/plain').send(text);
    } catch {
      res.status(502).json({ error: "PDB serveridan ma'lumot olib bo'lmadi." });
    } finally {
      clearTimeout(timer);
    }
  });

  // Proxy PubChem 3D SDF structures for 3Dmol.js molecule viewer
  app.get('/api/chem/pubchem/:id', async (req, res) => {
    const compound = String(req.params.id || '').trim();
    if (!compound) {
      res.status(400).json({ error: 'Molekula nomi kiritilmadi.' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      let upstream = await fetch(
        `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(
          compound
        )}/SDF?record_type=3d`,
        { signal: controller.signal }
      );
      if (upstream.status === 404) {
        upstream = await fetch(
          `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(
            compound
          )}/SDF`,
          { signal: controller.signal }
        );
      }
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `PubChem (${compound}) topilmadi.` });
        return;
      }
      const sdf = await upstream.text();
      res.type('text/plain').send(sdf);
    } catch {
      res.status(502).json({ error: "PubChem serveridan ma'lumot olib bo'lmadi." });
    } finally {
      clearTimeout(timer);
    }
  });

  // Fetch PubChem Canonical/Connectivity SMILES & Formula for 2D IUPAC skeletal drawing (smiles-drawer)
  app.get('/api/chem/pubchem-smiles/:id', async (req, res) => {
    const compound = String(req.params.id || '').trim();
    if (!compound) {
      res.status(400).json({ error: 'Molekula nomi kiritilmadi.' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const upstream = await fetch(
        `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(
          compound
        )}/property/CanonicalSMILES,ConnectivitySMILES,IsomericSMILES,MolecularFormula/JSON`,
        { signal: controller.signal }
      );
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `PubChem SMILES (${compound}) topilmadi.` });
        return;
      }
      const data = (await upstream.json()) as {
        PropertyTable?: {
          Properties?: Array<{
            CanonicalSMILES?: string;
            ConnectivitySMILES?: string;
            IsomericSMILES?: string;
            MolecularFormula?: string;
          }>;
        };
      };
      const prop = data.PropertyTable?.Properties?.[0];
      const smiles =
        prop?.CanonicalSMILES || prop?.ConnectivitySMILES || prop?.IsomericSMILES || '';
      res.json({
        smiles,
        formula: prop?.MolecularFormula || '',
      });
    } catch {
      res.status(502).json({ error: "PubChem SMILES ma'lumotini olib bo'lmadi." });
    } finally {
      clearTimeout(timer);
    }
  });

  // TTS endpoint — client falls back smoothly to native Web Speech API when fallback is true
  app.post('/api/speech/tts', (_req, res) => {
    res.json({
      fallback: true,
      missingKey: !process.env.GEMINI_API_KEY?.trim(),
    });
  });

  // Audio transcription fallback endpoint using Gemini when browser Web Speech STT is unavailable
  app.post('/api/speech/transcribe', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: "Gemini API kaliti sozlanmagan (GEMINI_API_KEY).",
      });
      return;
    }
    const { audioBase64, mimeType } = req.body as {
      audioBase64?: string;
      mimeType?: string;
    };
    if (!audioBase64) {
      res.status(400).json({ error: "Audio ma'lumot topilmadi." });
      return;
    }
    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType || 'audio/webm',
                data: audioBase64,
              },
            },
            {
              text: "Transcribe this Uzbek educational question accurately into plain Uzbek text. Output ONLY the transcribed text.",
            },
          ],
        },
      });
      res.json({ text: (resp.text ?? '').trim() });
    } catch {
      res.status(500).json({ error: "Ovozni matnga o'girishda xatolik yuz berdi." });
    }
  });

  // Guarantee /api/* never falls through to Vite/static SPA index.html (<!doctype html>)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API manzili topilmadi.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        console.error('Unhandled API error:', err);
        if (!res.headersSent) {
          res.status(500).json({
            error:
              err instanceof Error && err.message
                ? err.message
                : 'Server xatoligi yuz berdi.',
          });
        }
        return;
      }
      next(err);
    }
  );

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`Mirvo AI server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Mirvo AI server:', err);
  process.exit(1);
});
