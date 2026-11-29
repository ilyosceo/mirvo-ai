import type { MirvikBanterLevel, MirvikMood, MirvikReaction } from './mirvikTutorEngine.js';

export type HosilaScenarioId = 'radar' | 'fast_charge' | 'baklajka' | 'reels';
export type TtsEmotionMood = 'friendly' | 'angry' | 'celebrate' | 'calm';
export type InstantReactionKind = 'hit' | 'miss_soft' | 'miss_angry' | 'think' | 'nudge' | null;

export interface MirvikSessionState {
  patience: number; // 0..100
  consecutiveFails: number;
  streakCorrect: number;
  idleSeconds: number;
  currentScenario: HosilaScenarioId;
  banterLevel: MirvikBanterLevel;
}

export const SCENARIO_ORDER: readonly HosilaScenarioId[] = [
  'radar',
  'fast_charge',
  'baklajka',
  'reels',
] as const;

export function createInitialSessionState(
  banterLevel: MirvikBanterLevel = 'friend'
): MirvikSessionState {
  return {
    patience: 80,
    consecutiveFails: 0,
    streakCorrect: 0,
    idleSeconds: 0,
    currentScenario: 'radar',
    banterLevel,
  };
}

export function nextHosilaScenario(current: HosilaScenarioId): HosilaScenarioId {
  const idx = SCENARIO_ORDER.indexOf(current);
  return SCENARIO_ORDER[(idx + 1) % SCENARIO_ORDER.length];
}

export interface PatienceTransition {
  state: MirvikSessionState;
  ttsMood: TtsEmotionMood;
  mirvikMood: MirvikMood;
  reaction: MirvikReaction;
  instantReaction: InstantReactionKind;
  scenarioChanged: boolean;
  autoBraked: boolean;
}

/**
 * Deterministic Patience Engine (Section 2 of SKILL.md):
 * - 1st fail -> friendly / wink (nudge), patience -20
 * - 2nd fail -> angry / oops (nudge), patience -30 (in 'soft' mode stays friendly)
 * - 3rd fail OR 'confused' -> MANDATORY AUTO-BRAKE: calm / thinking, patience=75, fails=0, rotates scenario!
 * - Correct -> celebrate + aha/cheer, patience +25
 * - 15s idle -> nudge
 */
export function applyPatienceOutcome(
  prev: MirvikSessionState,
  event: 'correct' | 'wrong' | 'confused' | 'idle_timeout'
): PatienceTransition {
  if (event === 'correct') {
    const streakCorrect = prev.streakCorrect + 1;
    const patience = streakCorrect >= 3 ? 100 : Math.min(100, prev.patience + 25);
    return {
      state: {
        ...prev,
        patience,
        consecutiveFails: 0,
        streakCorrect,
        idleSeconds: 0,
      },
      ttsMood: 'celebrate',
      mirvikMood: 'celebrate',
      reaction: streakCorrect >= 3 ? 'cheer' : 'aha',
      instantReaction: 'hit',
      scenarioChanged: false,
      autoBraked: false,
    };
  }

  if (event === 'confused') {
    const nextScen = nextHosilaScenario(prev.currentScenario);
    return {
      state: {
        ...prev,
        patience: 75,
        consecutiveFails: 0,
        streakCorrect: 0,
        idleSeconds: 0,
        currentScenario: nextScen,
      },
      ttsMood: 'calm',
      mirvikMood: 'thinking',
      reaction: null,
      instantReaction: 'think',
      scenarioChanged: true,
      autoBraked: true,
    };
  }

  if (event === 'idle_timeout') {
    return {
      state: {
        ...prev,
        idleSeconds: 15,
        patience: Math.max(25, prev.patience - 10),
      },
      ttsMood: prev.banterLevel === 'soft' ? 'friendly' : 'angry',
      mirvikMood: 'curious',
      reaction: 'nudge',
      instantReaction: 'nudge',
      scenarioChanged: false,
      autoBraked: false,
    };
  }

  // event === 'wrong'
  const nextFails = prev.consecutiveFails + 1;

  // MANDATORY AUTO-BRAKE on 3rd consecutive fail!
  if (nextFails >= 3) {
    const nextScen = nextHosilaScenario(prev.currentScenario);
    return {
      state: {
        ...prev,
        patience: 75,
        consecutiveFails: 0,
        streakCorrect: 0,
        idleSeconds: 0,
        currentScenario: nextScen,
      },
      ttsMood: 'calm',
      mirvikMood: 'thinking',
      reaction: null,
      instantReaction: 'think',
      scenarioChanged: true,
      autoBraked: true,
    };
  }

  if (nextFails === 2) {
    const isSoft = prev.banterLevel === 'soft';
    return {
      state: {
        ...prev,
        patience: Math.max(15, prev.patience - 30),
        consecutiveFails: 2,
        streakCorrect: 0,
        idleSeconds: 0,
      },
      ttsMood: isSoft ? 'friendly' : 'angry',
      mirvikMood: 'oops',
      reaction: 'nudge',
      instantReaction: isSoft ? 'miss_soft' : 'miss_angry',
      scenarioChanged: false,
      autoBraked: false,
    };
  }

  // 1st fail
  return {
    state: {
      ...prev,
      patience: Math.max(30, prev.patience - 20),
      consecutiveFails: 1,
      streakCorrect: 0,
      idleSeconds: 0,
    },
    ttsMood: 'friendly',
    mirvikMood: 'wink',
    reaction: 'nudge',
    instantReaction: 'miss_soft',
    scenarioChanged: false,
    autoBraked: false,
  };
}
