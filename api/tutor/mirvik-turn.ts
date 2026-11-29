import express, { type Request, type Response } from 'express';
import { runMirvikTurn, type MirvikTurnRequest } from '../../lib/mirvikTutorEngine.js';

export const maxDuration = 60;

const app = express();
app.use(express.json({ limit: '10mb' }));

app.post(
  ['/api/tutor/mirvik-turn', '/tutor/mirvik-turn', '/mirvik-turn', '/'],
  async (req: Request, res: Response) => {
    const qwenApiKey =
      process.env.QWEN_API_KEY?.trim() || process.env.DASHSCOPE_API_KEY?.trim();
    if (!qwenApiKey) {
      res.status(503).json({
        error: 'QWEN_API_KEY sozlanmagan.',
      });
      return;
    }

    const body = (req.body || {}) as Partial<MirvikTurnRequest>;
    const topicTitle = String(body.topicTitle || 'Interaktiv dars').trim();

    try {
      const result = await runMirvikTurn({
        apiKey: qwenApiKey,
        topicTitle,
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
        error: err instanceof Error ? err.message : 'Mirvik bilan bog‘lanishda xatolik.',
      });
    }
  }
);

export default app;
