import express, { type Request, type Response } from 'express';
import {
  runMirvikMafsTurn,
  type MirvikMafsTurnRequest,
} from '../../lib/mirvikMafsOrchestrator.js';

export const maxDuration = 60;

const app = express();
app.use(express.json({ limit: '10mb' }));

app.post(
  ['/api/tutor/mirvik-mafs', '/tutor/mirvik-mafs', '/mirvik-mafs', '/'],
  async (req: Request, res: Response) => {
    const qwenApiKey =
      process.env.QWEN_API_KEY?.trim() || process.env.DASHSCOPE_API_KEY?.trim();
    if (!qwenApiKey) {
      res.status(503).json({ error: 'QWEN_API_KEY sozlanmagan.' });
      return;
    }

    const body = (req.body || {}) as Partial<MirvikMafsTurnRequest>;
    try {
      const out = await runMirvikMafsTurn({
        apiKey: qwenApiKey,
        mode: body.mode === 'new_topic' ? 'new_topic' : 'turn',
        studentText: body.studentText,
        audioBase64: body.audioBase64,
        boardEvent: body.boardEvent,
        confused: body.confused,
        sessionState: body.sessionState,
        currentBoard: body.currentBoard,
        history: body.history,
      });
      res.json(out);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Mirvik Mafs xatosi.',
      });
    }
  }
);

export default app;
