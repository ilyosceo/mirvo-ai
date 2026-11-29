import type { MirvoLessonStep, MirvoPartMeta } from '../data/htmlModelsLibrary.js';
import type { TokenUsageInfo } from '../types/tutor.js';
import { sanitizeQwenApiKey } from './qwenHtmlGenerator.js';
import { usageFromDashScope, type DashScopeUsageLike } from './tokenUsage.js';

export type MirvikBanterLevel = 'soft' | 'friend' | 'hard';

export type MirvikMood =
  | 'idle'
  | 'curious'
  | 'speaking'
  | 'explaining'
  | 'thinking'
  | 'wink'
  | 'celebrate'
  | 'oops';

export type MirvikReaction = 'wave' | 'blink' | 'nudge' | 'aha' | 'cheer' | null;

export interface MirvikPersonaState {
  mood: MirvikMood;
  speaking: boolean;
  intensity: number;
  pointTo: 'none' | 'left' | 'right' | 'up';
  reaction: MirvikReaction;
}

export interface MirvikBoardAction {
  type: 'STEP' | 'FOCUS' | 'HIGHLIGHT' | 'EXPLODE' | 'RESET';
  stepIdx?: number;
  target?: string;
  partId?: string | null;
  amount?: number;
}

export interface MirvikTurnHistoryItem {
  role: 'student' | 'mirvik';
  text: string;
}

export interface MirvikTurnRequest {
  apiKey: string;
  topicTitle: string;
  studentMessage?: string;
  audioBase64?: string;
  audioFormat?: 'wav' | 'mp3' | 'webm';
  intent?: 'chat' | 'confused' | 'part_click' | 'summary' | 'challenge';
  clickedPart?: { id: string; nameUz: string } | null;
  banterLevel?: MirvikBanterLevel;
  errorStreak?: number;
  currentStepIdx?: number;
  steps?: MirvoLessonStep[];
  parts?: MirvoPartMeta[];
  history?: MirvikTurnHistoryItem[];
}

export interface MirvikTurnResponse {
  studentTranscriptUz?: string;
  banterLevel: MirvikBanterLevel;
  speech: string;
  subtitle: string;
  mirvik: MirvikPersonaState;
  board: MirvikBoardAction[];
  userPrompt?: {
    action?: string;
    question?: string;
  } | null;
  isCorrect?: boolean | null;
  modelUsed: string;
  tokenUsage: TokenUsageInfo;
}

const DASHSCOPE_ENDPOINTS = [
  'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
  'https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1',
  'https://dashscope.aliyuncs.com/compatible-mode/v1',
];

const MIRVIK_FAST_MODELS = ['qwen3.8-omni-flash', 'qwen3.5-plus', 'qwen-plus'] as const;

function extractJsonObject(raw: string): Record<string, unknown> {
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
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    return JSON.parse(trimmed.slice(first, last + 1)) as Record<string, unknown>;
  }
  throw new Error('Mirvik JSON javobini o‘qib bo‘lmadi.');
}

/**
 * Compiles mirvik-tutor SKILL.md (v2.0.0) into a crisp runtime prompt for Qwen 3.8 Omni Flash.
 */
export function buildMirvikSystemPrompt(params: {
  topicTitle: string;
  banterLevel: MirvikBanterLevel;
  errorStreak: number;
  currentStepIdx: number;
  steps: MirvoLessonStep[];
  parts: MirvoPartMeta[];
  intent: NonNullable<MirvikTurnRequest['intent']>;
}): string {
  const { topicTitle, banterLevel, errorStreak, currentStepIdx, steps, parts, intent } = params;

  const partsText =
    parts.length > 0
      ? parts.map((p) => `- "${p.id}": ${p.nameUz}`).join('\n')
      : '- "full": Umumiy ko‘rinish';

  const stepsText =
    steps.length > 0
      ? steps
          .map(
            (s, idx) =>
              `${idx}-qadam (${idx === currentStepIdx ? 'HOZIRGI QADAM' : 'qadam'}, focus="${s.focusPart}"): ${s.titleUz} — ${s.textUz}`
          )
          .join('\n')
      : 'Alohida qadamlar yo‘q.';

  const banterRule =
    errorStreak >= 2 || intent === 'confused'
      ? `DIQQAT — 2-XATO / TUSHUNMADIM QALQONI YOQILGAN (errorStreak=${errorStreak}, intent=${intent}):
Hazil va chaqishni HOZIROQ 0% ga tushir! O‘quvchini chimchilama. Issiq, mehribon do‘st ohangida ("To‘xta, hechqisi yo‘q, kel boshqa tomondan eng oddiy hayotiy misolda ko‘ramiz!") darhol 180° boshqa kundalik hayotiy analogiya bilan tushuntir (masalan: Toshkent-Samarqand radari, telefon Fast Charge, baklajkaga suv quyish, velosiped nasosi, hovlidagi suv shlangi yoki choynak bug‘i).`
      : banterLevel === 'soft'
        ? `BANTER REJIMI: "soft" (Muloyim do‘st). Iliq, yengil erkalovchi ohang ("polvon", "do‘stim", "shoshqaloq", "ixtirochi"). Keskin chaqish ishlatma.`
        : banterLevel === 'hard'
          ? `BANTER REJIMI: "hard" (DTM / Sprint treneri). Qisqa, chaqqon, g‘ayratlantiruvchi murabbiy ohangi ("Diqqatni yig‘!", "DTM yaqin, sudralma!", "Ana, kalla yondi!").`
          : `BANTER REJIMI: "friend" (Yaqin o‘zbekona oshna). Samimiy, sho‘x do‘st ohangi: o‘rinli joyda (har 3-4 gapda bir marta, ketma-ket takrorlamasdan!) "dangasaxon", "shoshqaloq", "bilimdon", "ana, kalla ishlab ketdi-ku!" kabi jonli iboralar ishlat va darhol orqasidan doskadagi detalga aniq yo‘l ko‘rsat.`;

  return `Sen MIRVIKsan — Mirvo AI platformasining bosh qahramoni, o‘quvchining matematika, fizika va muhandislikni suvdek biladigan, hozirjavob, samimiy sho‘x do‘st-ustozisan (mirvik-tutor SKILL v2.0).

JORIY DARS MAVZUSI: "${topicTitle}"
DOSKADAGI INTERAKTIV QISMLAR (data-part IDlari):
${partsText}

DARS QADAMLARI:
${stepsText}

${banterRule}

QAT'IY QONUNLAR (BUZISH MUMKIN EMAS):
1. Quruq darslik qoliplari ("Mazkur mavzuda...", "Matematik analizda...", "Noto‘g‘ri javob, qaytadan urinib ko‘ring") QAT'IYAN TAQIQLANADI! Jonli og‘zaki o‘zbek tilida (Lotin alifbosida) gapir.
2. "speech" VA "subtitle" AJRATMASI:
   - "speech": To‘g‘ridan-to‘g‘ri OmniVoice (Mirvik ovoz kloni) sintezatoriga ketadi! 2–4 ta qisqa, jonli nafasli gap (20–45 so‘z). "speech" ichida BITTA HAM matematik simvol (=, +, -, *, /, ^, ->, %, Δ, f'(x)), qisqartma yoki yulduzcha YOZMA — hammasini sof o‘zbekcha so‘z bilan yoz ("ef shtrix iks", "delta iks nolga yaqinlashganda", "ikki barobar ortadi").
   - "subtitle": Ekrandagi subtitr oynasi uchun ixcham matn — bu yerda aniq formulalarni (P · V = const, f'(x) = 0) yozish mumkin.
3. Harakatni chimchila, shaxsni hech qachon kamsitma! Qo‘pol yoki uyatli so‘z mutlaqo taqiqlanadi. Oxirgi gaplarda ishlatilgan laqabni takrorlama.
4. Agar audio kelgan bo‘lsa, avval o‘quvchining ovozli gapini aniq o‘zbekcha matnga o‘girib "studentTranscriptUz" maydoniga yoz va savoliga javob ber.
5. Javobingga mos ravishda doskani boshqar ("board" massivida): mavjud qism haqida gapirsang {"type": "HIGHLIGHT", "partId": "<id>"} va {"type": "FOCUS", "target": "<id>"} yubor; umumiy ko‘rinish kerak bo‘lsa {"type": "FOCUS", "target": "full"} va {"type": "HIGHLIGHT", "partId": null} yubor.

FAQAT YAROQLI JSON QAYTAR (markdownsiz):
{
  "studentTranscriptUz": "agar ovoz yuborilgan bo‘lsa o‘quvchining gapi, aks holda bo‘sh satr",
  "speech": "OmniVoice Mirvik ovozi o‘qiydigan 100% simvolsiz jonli o‘zbekcha gaplar",
  "subtitle": "Ekranda ko‘rinadigan qisqa aniq subtitr (formula bo‘lsa shu yerda)",
  "isCorrect": null,
  "mirvik": {
    "mood": "idle" | "curious" | "speaking" | "explaining" | "thinking" | "wink" | "celebrate" | "oops",
    "speaking": true,
    "intensity": 0.85,
    "pointTo": "none" | "left" | "right" | "up",
    "reaction": "wave" | "blink" | "nudge" | "aha" | "cheer" | null
  },
  "board": [
    { "type": "HIGHLIGHT", "partId": "<mavjud part id yoki null>" },
    { "type": "FOCUS", "target": "<mavjud part id yoki full>" }
  ],
  "userPrompt": {
    "action": "ixtiyoriy harakat kodi",
    "question": "o‘quvchini o‘ylantiradigan 1 ta qisqa intuitiv savol (yoki bo‘sh)"
  }
}`;
}

export async function runMirvikTurn(req: MirvikTurnRequest): Promise<MirvikTurnResponse> {
  const cleanKey = sanitizeQwenApiKey(req.apiKey);
  const banterLevel: MirvikBanterLevel = req.banterLevel || 'friend';
  const errorStreak = Math.max(0, Number(req.errorStreak) || 0);
  const currentStepIdx = Math.max(0, Number(req.currentStepIdx) || 0);
  const steps = Array.isArray(req.steps) ? req.steps : [];
  const parts = Array.isArray(req.parts) ? req.parts : [];
  const intent = req.intent || 'chat';

  const systemPrompt = buildMirvikSystemPrompt({
    topicTitle: req.topicTitle,
    banterLevel,
    errorStreak,
    currentStepIdx,
    steps,
    parts,
    intent,
  });

  const historyLines = (req.history || [])
    .slice(-6)
    .map((h) => `${h.role === 'mirvik' ? 'Mirvik' : 'O‘quvchi'}: ${h.text}`)
    .join('\n');

  let taskPrompt = '';
  if (intent === 'confused') {
    taskPrompt = `O‘quvchi "Tushunmadim!" tugmasini bosdi (${currentStepIdx + 1}-qadamda). Oldingi gapni qaytarmasdan, darhol boshqa hayotiy misol bilan sodda qilib ochib ber va doskadagi kerakli qismga FOCUS qil.`;
  } else if (intent === 'part_click' && req.clickedPart) {
    taskPrompt = `O‘quvchi doskadagi "${req.clickedPart.nameUz}" (id: "${req.clickedPart.id}") qismini barmog‘i bilan bosdi! Aynan shu detal nima ish qilishini hayotiy qiyos bilan 2–3 ta jonli gapda tushuntir va board'da "${req.clickedPart.id}" ga FOCUS + HIGHLIGHT ber.`;
  } else if (intent === 'summary') {
    taskPrompt = `Darsning eng muhim ma’nosini 3 ta jonli gapda xulosalab ber va oxirida o‘quvchini sinash uchun 1 ta qiziq mantiqiy tuzoq-savol tashla!`;
  } else if (intent === 'challenge') {
    taskPrompt = `Bahs yoki detektiv rejimida o‘quvchiga ushbu qurilma/mavzu ustidan 1 ta qiziq topishmoq yoki jo‘rttaga chalg‘ituvchi savol tashla ("Qani top-chi...").`;
  } else if (req.audioBase64) {
    taskPrompt = `O‘quvchi mikrofonda ovozli xabar yubordi. Avval uning gapini "studentTranscriptUz" ga yoz, so‘ng Mirvik sifatida javob qaytar va doskani mos qismga yo‘naltir.`;
  } else {
    taskPrompt = `O‘quvchi yozdi: "${(req.studentMessage || '').trim()}"`;
  }

  const fullUserText = historyLines
    ? `Oldingi qisqa suhbat:\n${historyLines}\n\nJoriy vazifa:\n${taskPrompt}`
    : taskPrompt;

  const hasAudio = Boolean(req.audioBase64 && req.audioBase64.trim().length > 40);
  const cleanAudioB64 = hasAudio
    ? req.audioBase64!.trim().replace(/^data:[^,]+,/, '')
    : '';
  const audioFmt = req.audioFormat || 'wav';

  const nodeEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const customBase = nodeEnv?.DASHSCOPE_BASE_URL?.trim();
  const baseUrls = customBase
    ? [customBase.replace(/\/+$/, ''), ...DASHSCOPE_ENDPOINTS]
    : DASHSCOPE_ENDPOINTS;

  const modelsToTry = hasAudio
    ? ['qwen3.8-omni-flash']
    : [...MIRVIK_FAST_MODELS];

  let lastErr = 'Mirvik bilan bog‘lanib bo‘lmadi.';
  let authenticatedRegion = false;

  for (const baseUrl of baseUrls) {
    if (authenticatedRegion) break;

    for (const modelName of modelsToTry) {
      const isOmni = modelName.toLowerCase().includes('omni');
      const userContent: unknown = hasAudio
        ? [
            {
              type: 'input_audio',
              input_audio: {
                data: `data:audio/${audioFmt};base64,${cleanAudioB64}`,
                format: audioFmt,
              },
            },
            { type: 'text', text: fullUserText },
          ]
        : fullUserText;

      const body: Record<string, unknown> = {
        model: modelName,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0.45,
        max_tokens: 900,
        enable_thinking: false,
      };
      if (isOmni) {
        body.modalities = ['text'];
      } else {
        body.response_format = { type: 'json_object' };
      }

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
          const errTxt = await resp.text().catch(() => '');
          lastErr = `${modelName} HTTP ${resp.status}: ${errTxt.slice(0, 160)}`;
          if (resp.status === 401) {
            break; // try next regional endpoint
          }
          authenticatedRegion = true;
          continue;
        }

        authenticatedRegion = true;
        const json = (await resp.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string } }>;
          usage?: DashScopeUsageLike;
        };
        const rawContent = json.choices?.[0]?.message?.content || '';
        const parsed = extractJsonObject(rawContent);
        const actualModel = json.model || modelName;
        const tokenUsage = usageFromDashScope(json.usage || null, actualModel);

        const validPartIds = new Set(parts.map((p) => p.id));
        const rawBoard = Array.isArray(parsed.board) ? parsed.board : [];
        const board: MirvikBoardAction[] = rawBoard
          .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
          .map((b): MirvikBoardAction | null => {
            const t = String(b.type || '').toUpperCase();
            if (t === 'STEP' || t === 'SET_STEP') {
              const idx = Number(b.stepIdx ?? b.index ?? 0);
              return {
                type: 'STEP',
                stepIdx: Math.max(0, Math.min(Math.max(0, steps.length - 1), idx)),
              };
            }
            if (t === 'FOCUS') {
              const target = String(b.target ?? b.partId ?? 'full');
              return {
                type: 'FOCUS',
                target: target === 'full' || validPartIds.has(target) ? target : 'full',
              };
            }
            if (t === 'HIGHLIGHT') {
              const pid = b.partId ? String(b.partId) : null;
              return {
                type: 'HIGHLIGHT',
                partId: pid && validPartIds.has(pid) ? pid : null,
              };
            }
            if (t === 'EXPLODE') {
              return { type: 'EXPLODE', amount: Number(b.amount) > 0.3 ? 1 : 0 };
            }
            if (t === 'RESET') {
              return { type: 'RESET' };
            }
            return null;
          })
          .filter((x): x is MirvikBoardAction => x !== null);

        const rawMirvik = (parsed.mirvik || {}) as Record<string, unknown>;
        const validMoods = new Set<MirvikMood>([
          'idle',
          'curious',
          'speaking',
          'explaining',
          'thinking',
          'wink',
          'celebrate',
          'oops',
        ]);
        const moodCandidate = String(rawMirvik.mood || 'explaining') as MirvikMood;
        const mood: MirvikMood = validMoods.has(moodCandidate) ? moodCandidate : 'explaining';

        const speech = String(parsed.speech || parsed.subtitle || '').trim();
        const subtitle = String(parsed.subtitle || speech).trim();

        const rawPrompt = parsed.userPrompt as Record<string, unknown> | undefined;
        const questionStr = rawPrompt?.question ? String(rawPrompt.question).trim() : '';

        return {
          studentTranscriptUz: parsed.studentTranscriptUz
            ? String(parsed.studentTranscriptUz).trim()
            : undefined,
          banterLevel,
          speech:
            speech ||
            'Kel, doskadagi jarayonning ma’nosini birgalikda sinchiklab ko‘rib chiqamiz!',
          subtitle:
            subtitle ||
            'Kel, doskadagi jarayonning ma’nosini birgalikda ko‘rib chiqamiz!',
          mirvik: {
            mood,
            speaking: true,
            intensity: Math.max(0.3, Math.min(1, Number(rawMirvik.intensity) || 0.85)),
            pointTo:
              rawMirvik.pointTo === 'left' ||
              rawMirvik.pointTo === 'right' ||
              rawMirvik.pointTo === 'up'
                ? rawMirvik.pointTo
                : 'none',
            reaction:
              rawMirvik.reaction === 'wave' ||
              rawMirvik.reaction === 'blink' ||
              rawMirvik.reaction === 'nudge' ||
              rawMirvik.reaction === 'aha' ||
              rawMirvik.reaction === 'cheer'
                ? rawMirvik.reaction
                : null,
          },
          board,
          userPrompt: questionStr
            ? {
                action: rawPrompt?.action ? String(rawPrompt.action) : undefined,
                question: questionStr,
              }
            : null,
          isCorrect: typeof parsed.isCorrect === 'boolean' ? parsed.isCorrect : null,
          modelUsed: actualModel,
          tokenUsage,
        };
      } catch (err: unknown) {
        clearTimeout(timer);
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
  }

  throw new Error(`Mirvik javob bera olmadi: ${lastErr}`);
}
