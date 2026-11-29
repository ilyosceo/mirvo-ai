import type { MathBoardSpec } from '../types/mathBoard.js';
import type { TokenUsageInfo } from '../types/tutor.js';
import type { MirvikMood, MirvikReaction } from './mirvikTutorEngine.js';
import {
  applyPatienceOutcome,
  createInitialSessionState,
  type InstantReactionKind,
  type MirvikSessionState,
  type TtsEmotionMood,
} from './patienceEngine.js';
import { sanitizeQwenApiKey } from './qwenHtmlGenerator.js';
import { usageFromDashScope, type DashScopeUsageLike } from './tokenUsage.js';
import { normalizeUzbekForOmniVoice } from './uzTtsNormalizer.js';

export interface MirvikMafsTurnRequest {
  apiKey: string;
  mode: 'turn' | 'new_topic';
  studentText?: string;
  audioBase64?: string;
  boardEvent?: {
    action: string;
    isCorrect: boolean;
    currentX: number;
    currentSlope: number;
    deltaX?: number;
  } | null;
  confused?: boolean;
  sessionState?: MirvikSessionState;
  currentBoard?: MathBoardSpec;
  history?: Array<{ role: 'student' | 'mirvik'; text: string }>;
}

export interface MirvikMafsTurnResponse {
  studentTranscriptUz?: string;
  speechDisplay: string;
  speechTts: string;
  ttsMood: TtsEmotionMood;
  instantReaction: InstantReactionKind;
  state: MirvikSessionState;
  mirvik: {
    mood: MirvikMood;
    pointTo: 'right' | 'up' | 'none';
    lookAt: [number, number];
    reaction: MirvikReaction;
  };
  board: MathBoardSpec | null;
  quickReplies: string[];
  modelUsed: string;
  tokenUsage: TokenUsageInfo;
}

const DASHSCOPE_ENDPOINTS = [
  'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
  'https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1',
  'https://dashscope.aliyuncs.com/compatible-mode/v1',
];

function parseJsonSafe(raw: string): Record<string, unknown> {
  const trimmed = (raw || '').trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // continue
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
    } catch {
      // continue
    }
  }
  const s = trimmed.indexOf('{');
  const e = trimmed.lastIndexOf('}');
  if (s >= 0 && e > s) {
    return JSON.parse(trimmed.slice(s, e + 1)) as Record<string, unknown>;
  }
  throw new Error('JSON topilmadi');
}

export async function runMirvikMafsTurn(
  req: MirvikMafsTurnRequest
): Promise<MirvikMafsTurnResponse> {
  const cleanKey = sanitizeQwenApiKey(req.apiKey);
  const prevState = req.sessionState || createInitialSessionState('friend');

  // 1. Apply deterministic Patience Engine state transition first!
  const transition = req.confused
    ? applyPatienceOutcome(prevState, 'confused')
    : req.boardEvent
      ? applyPatienceOutcome(prevState, req.boardEvent.isCorrect ? 'correct' : 'wrong')
      : {
          state: prevState,
          ttsMood: 'friendly' as TtsEmotionMood,
          mirvikMood: 'explaining' as MirvikMood,
          reaction: null as MirvikReaction,
          instantReaction: null as InstantReactionKind,
          scenarioChanged: false,
          autoBraked: false,
        };

  const nextState = transition.state;

  const moodGuidance = transition.autoBraked
    ? `DIQQAT — AVTO-TORMOZ YOQILDI! Ketma-ket xato yoki "Tushunmadim" bo‘ldi. Jahl/chaqishni 0% ga tushir! Calm va mehribon ohangda ("Bo‘ldi, hazilni yig‘ishtirdik, asabiylashma...") yangi "${nextState.currentScenario}" hayotiy misoliga o‘tib tushuntir va board JSON ni yangila.`
    : transition.ttsMood === 'angry'
      ? `O‘quvchi ketma-ket 2-marta xato qildi! Sho‘x-jahldor do‘stona chaqish bilan ("Kalla qani, kalla?! Hozirgina aytdim-ku...") doskadagi aniq joyga ishora ber.`
      : transition.ttsMood === 'celebrate'
        ? `O‘quvchi TO‘G‘RI TOPDI (streak=${nextState.streakCorrect})! Chin dildan maqta ("Yashavor! Ana, kalla ishlab ketdi-ku!") va keyingi qadam yoki yangi qiziq savolga chorla.`
        : req.boardEvent && !req.boardEvent.isCorrect
          ? `O‘quvchi 1-marta adashdi (x=${req.boardEvent.currentX.toFixed(2)}, qiyalik=${req.boardEvent.currentSlope.toFixed(2)}). Yengil hazil bilan ("Hoy bezzukcha, barmog‘ing miyangdan oldin ketdi-ku!") qayerga surish kerakligiga ishora ber.`
          : `Samimiy, jonli o‘zbekona do‘st-ustoz ohangida javob ber.`;

  const systemPrompt = `Sen MIRVIKsan — Mirvo AI platformasining jonli, hazilkash, matematika va fizikani intuitiv hayotiy misollar bilan o‘rgatadigan do‘st-ustozisan (React + Mafs + JSON Engine v3.0).

QAT'IY QOIDALAR:
1. Hech qachon darslik tili ("Matematik analizda...", "Mazkur mavzuda...", "Noto‘g‘ri javob, qaytadan urinib ko‘ring") ishlatma! Jonli og‘zaki o‘zbek tilida, 2–3 ta qisqa gapda gapir.
2. Qo‘pol haqorat taqiqlanadi — faqat shoshqaloqlik/tavakkal bosish ustidan do‘stona kul va darhol yordamchi ishora ber.
3. JORIY KAYFIYAT KO‘RSATMASI:
${moodGuidance}
4. UNIVERSAL 20-QATORLIK MAFS DOSKASI ("board"):
   - Agar foydalanuvchi yangi matematik mavzu/funksiya so‘rasa (mode="${req.mode}") YOKI sharoit o‘zgarsa, "board" ichida to‘liq MathBoardSpec JSON qaytar (mathjs sintaksisida "fn", masalan "0.5 * x^2 - 1", "sin(x)", "2 * x + 1", "exp(-0.5*x)*cos(2*x)").
   - Agar hozirgi doska o‘zgarishi shart bo‘lmasa, "board": null qaytar.

FAQAT YAROQLI JSON QAYTAR:
{
  "studentTranscriptUz": "agar ovoz yuborilgan bo‘lsa o‘quvchi gapi, aks holda bo‘sh satr",
  "speechDisplay": "Ekranda ko‘rinadigan jonli javob ($f'(x) = 0$ kabi formulalar shu yerda bo‘lishi mumkin)",
  "speechTts": "OmniVoice o‘qiydigan 100% SO‘Z BILAN yozilgan matn (300 -> uch yuz, 0 -> nol, f'(x) -> ef shtrix iks, bitta ham raqam yoki simvol qolmasin!)",
  "board": null | {
    "id": "ai-topic-1",
    "engine": "calculus_board",
    "titleUz": "Mavzu nomi",
    "badgeUz": "Jonli Mafs Doska",
    "formulaLatex": "f(x) = ...",
    "xAxisLabel": "x",
    "yAxisLabel": "f(x)",
    "viewBox": { "x": [-3, 4], "y": [-2, 4] },
    "fn": "0.4 * x^2 - 0.8 * x",
    "anchorX": 2.2,
    "anchorDraggable": true,
    "showSecant": false,
    "showTangent": true,
    "showSlopeBadge": true,
    "integralRange": null,
    "riemannRects": 10,
    "challenge": {
      "type": "find_zero_slope",
      "targetX": 1.0,
      "tolerance": 0.25,
      "promptUz": "Nuqtani surib hosila nol bo‘ladigan joyni top!"
    }
  },
  "quickReplies": ["Tushunmadim", "Yana bitta sinov ber!"]
}`;

  const histStr = (req.history || [])
    .slice(-5)
    .map((h) => `${h.role === 'mirvik' ? 'Mirvik' : 'O‘quvchi'}: ${h.text}`)
    .join('\n');

  const contextDesc = req.currentBoard
    ? `Joriy doska: "${req.currentBoard.titleUz}", fn="${req.currentBoard.fn}", anchorX=${req.currentBoard.anchorX}.`
    : '';

  const userTask =
    req.mode === 'new_topic'
      ? `Yangi matematik mavzu/misol so‘rovi: "${req.studentText}". Aynan shu mavzuga mos 20 qatorlik "board" (MathBoardSpec JSON) yarat va Mirvik uslubida 1-qadam hayotiy tushuntirish bilan boshlab ber!`
      : req.boardEvent
        ? `Doska harakati: action=${req.boardEvent.action}, isCorrect=${req.boardEvent.isCorrect}, x=${req.boardEvent.currentX.toFixed(2)}, slope=${req.boardEvent.currentSlope.toFixed(2)}.`
        : req.confused
          ? `O‘quvchi "Tushunmadim" tugmasini bosdi. Yangi "${nextState.currentScenario}" hayotiy misolida tushuntir!`
          : req.audioBase64
            ? `O‘quvchi mikrofonda ovozli xabar yubordi — "studentTranscriptUz" ga yoz va Mirvik bo‘lib javob ber.`
            : `O‘quvchi yozdi: "${req.studentText || ''}"`;

  const fullPrompt = [contextDesc, histStr, userTask].filter(Boolean).join('\n\n');

  const hasAudio = Boolean(req.audioBase64 && req.audioBase64.length > 40);
  const cleanB64 = hasAudio ? req.audioBase64!.replace(/^data:[^,]+,/, '') : '';
  const models = hasAudio
    ? ['qwen3.8-omni-flash']
    : ['qwen3.8-omni-flash', 'qwen3.5-plus', 'qwen-plus'];

  let authenticatedRegion = false;
  let lastErr = 'Qwen API javob bermadi';

  for (const baseUrl of DASHSCOPE_ENDPOINTS) {
    if (authenticatedRegion) break;
    for (const modelName of models) {
      const isOmni = modelName.includes('omni');
      const userContent: unknown = hasAudio
        ? [
            {
              type: 'input_audio',
              input_audio: { data: `data:audio/wav;base64,${cleanB64}`, format: 'wav' },
            },
            { type: 'text', text: fullPrompt },
          ]
        : fullPrompt;

      const body: Record<string, unknown> = {
        model: modelName,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0.4,
        max_tokens: 1000,
        enable_thinking: false,
      };
      if (isOmni) body.modalities = ['text'];
      else body.response_format = { type: 'json_object' };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 24_000);
      try {
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (!resp.ok) {
          const txt = await resp.text().catch(() => '');
          lastErr = `${modelName} HTTP ${resp.status}: ${txt.slice(0, 140)}`;
          if (resp.status === 401) break;
          authenticatedRegion = true;
          continue;
        }

        authenticatedRegion = true;
        const json = (await resp.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string } }>;
          usage?: DashScopeUsageLike;
        };
        const raw = json.choices?.[0]?.message?.content || '';
        const parsed = parseJsonSafe(raw);
        const actualModel = json.model || modelName;
        const tokenUsage = usageFromDashScope(json.usage || null, actualModel);

        const speechDisplay = String(
          parsed.speechDisplay || parsed.speechTts || 'Doskadagi chiziqqa e’tibor ber!'
        ).trim();
        const rawTts = String(parsed.speechTts || speechDisplay).trim();
        const speechTts = normalizeUzbekForOmniVoice(rawTts);

        let validBoard: MathBoardSpec | null = null;
        if (parsed.board && typeof parsed.board === 'object') {
          const b = parsed.board as Record<string, unknown>;
          if (typeof b.fn === 'string' && b.fn.trim()) {
            const vb = (b.viewBox as Record<string, unknown>) || {};
            const vx = Array.isArray(vb.x) ? [Number(vb.x[0]) || -3, Number(vb.x[1]) || 4] : [-3, 4];
            const vy = Array.isArray(vb.y) ? [Number(vb.y[0]) || -2, Number(vb.y[1]) || 4] : [-2, 4];
            validBoard = {
              id: String(b.id || `ai-${Date.now()}`),
              engine: 'calculus_board',
              titleUz: String(b.titleUz || req.studentText || 'Matematik funksiya'),
              badgeUz: String(b.badgeUz || 'AI JSON · 20 qator'),
              formulaLatex: b.formulaLatex ? String(b.formulaLatex) : undefined,
              xAxisLabel: String(b.xAxisLabel || 'x'),
              yAxisLabel: String(b.yAxisLabel || 'f(x)'),
              viewBox: { x: [vx[0], vx[1]], y: [vy[0], vy[1]] },
              fn: String(b.fn),
              fn2: typeof b.fn2 === 'string' && b.fn2.trim() ? b.fn2 : undefined,
              anchorX: Number.isFinite(Number(b.anchorX)) ? Number(b.anchorX) : 1.0,
              movableX: Number.isFinite(Number(b.movableX)) ? Number(b.movableX) : undefined,
              anchorDraggable: b.anchorDraggable !== false,
              showSecant: Boolean(b.showSecant),
              showTangent: b.showTangent !== false,
              showSlopeBadge: b.showSlopeBadge !== false,
              integralRange:
                Array.isArray(b.integralRange) && b.integralRange.length === 2
                  ? [Number(b.integralRange[0]) || 0, Number(b.integralRange[1]) || 2]
                  : null,
              riemannRects: Number(b.riemannRects) || 10,
              challenge:
                b.challenge && typeof b.challenge === 'object'
                  ? {
                      type:
                        ((b.challenge as any).type as any) || 'find_zero_slope',
                      targetX: Number((b.challenge as any).targetX ?? 0),
                      tolerance: Number((b.challenge as any).tolerance ?? 0.25),
                      promptUz: String(
                        (b.challenge as any).promptUz || 'Nuqtani surib tekshirib ko‘r!'
                      ),
                    }
                  : null,
            };
          }
        }

        const quickReplies = Array.isArray(parsed.quickReplies)
          ? parsed.quickReplies.map((q) => String(q)).slice(0, 3)
          : ['Tushunmadim', 'Yana bitta sinov ber!'];

        return {
          studentTranscriptUz: parsed.studentTranscriptUz
            ? String(parsed.studentTranscriptUz).trim()
            : undefined,
          speechDisplay,
          speechTts,
          ttsMood: transition.ttsMood,
          instantReaction: transition.instantReaction,
          state: nextState,
          mirvik: {
            mood: transition.mirvikMood,
            pointTo: 'right',
            lookAt: [0.75, 0.08],
            reaction: transition.reaction,
          },
          board: validBoard,
          quickReplies,
          modelUsed: actualModel,
          tokenUsage,
        };
      } catch (err: unknown) {
        clearTimeout(timer);
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
  }

  throw new Error(lastErr);
}
