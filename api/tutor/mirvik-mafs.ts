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
    const body = (req.body || {}) as Partial<MirvikMafsTurnRequest>;
    try {
      const out = await runMirvikMafsTurn({
        apiKey: body.apiKey,
        baseUrl: body.baseUrl,
        model: body.model,
        studentText: body.studentText,
        audioBase64: body.audioBase64,
        boardEvent: body.boardEvent,
        confused: body.confused,
        sessionState: body.sessionState,
        currentBoard: body.currentBoard,
        liveTelemetry: body.liveTelemetry,
        messagesHistory: body.messagesHistory,
      });
      res.json(out);
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'LLM API bilan bog‘lanishda xatolik yuz berdi.',
      });
    }
  }
);

export default app;
