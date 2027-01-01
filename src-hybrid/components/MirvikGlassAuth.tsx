import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff } from 'lucide-react';
import type { MirvikMood } from '../types/board';
import {
  formatFirebaseAuthErrorUz,
  signInWithEmailMirvo,
  signInWithGoogleMirvo,
} from '../services/firebaseClient';
import { MirvikMascot } from './MirvikMascot';

interface MirvikGlassAuthProps {
  onAuthenticated: (user: User) => void;
}

type LandingViewMode = 'landing' | 'auth';
type AuthVisualStatus = 'idle' | 'loading' | 'success';
type ActiveActionSource = 'google' | 'email' | null;

function computePasswordStrength(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 3) score += 1;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 9 || /[0-9]/.test(pw)) score += 1;
  if (pw.length >= 11 && /[A-Z]/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score += 1;
  return Math.min(4, Math.max(1, score));
}

const ELECTRON_COUNT = 12;

/**
 * Interactive Ohm's Law (`I = U / R`) preview right on the public landing page.
 * Respects `prefers-reduced-motion`, pauses when hidden/offscreen, and uses 100% original Mirvik.
 */
const HeroInteractiveCircuit: React.FC = () => {
  const [voltage, setVoltage] = useState<number>(12);
  const [resistance, setResistance] = useState<number>(6);
  const [hasInteracted, setHasInteracted] = useState<boolean>(false);
  const [reactionNonce, setReactionNonce] = useState<number>(1);
  const [phase, setPhase] = useState<number>(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const currentRef = useRef<number>(2);

  const current = voltage / resistance;
  const power = voltage * current;
  currentRef.current = current;

  const isOverload = current >= 3.6;
  const isWeak = current < 1.0;

  const mirvikState: { mood: MirvikMood; line: string } = useMemo(() => {
    if (isOverload) {
      return {
        mood: 'shocked',
        line: `Voydoood! ${current.toFixed(1)} A — qarshilikni oshir, lampa yonib ketadi!`,
      };
    }
    if (isWeak) {
      return {
        mood: 'sleepy',
        line: 'Tok juda sust — kuchlanishni ko‘tarib ko‘r!',
      };
    }
    if (hasInteracted) {
      return {
        mood: 'eureka',
        line: `Qara: ${voltage} V / ${resistance} Ω = ${current.toFixed(1)} A — elektronlar tezlashdi!`,
      };
    }
    return {
      mood: 'friendly',
      line: 'Slayderni surib ko‘r — kuchlanish oshsa elektronlar tezlashadi.',
    };
  }, [current, hasInteracted, isOverload, isWeak, resistance, voltage]);

  useEffect(() => {
    setReactionNonce((n) => n + 1);
  }, [mirvikState.mood]);

  // Smooth hardware-friendly electron drift paused when reduced-motion or tab hidden
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let rafId = 0;
    let lastTs = performance.now();
    let visible = true;

    const io =
      typeof IntersectionObserver !== 'undefined' && stageRef.current
        ? new IntersectionObserver(
            (entries) => {
              visible = Boolean(entries[0]?.isIntersecting);
            },
            { threshold: 0.1 }
          )
        : null;
    if (io && stageRef.current) io.observe(stageRef.current);

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      if (visible && !document.hidden) {
        const speed = 0.06 + Math.min(4.5, currentRef.current) * 0.085;
        setPhase((p) => (p + dt * speed) % 1);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      io?.disconnect();
    };
  }, []);

  // Rectangular loop path geometry: (86,74) -> (468,74) -> (468,214) -> (86,214) -> close
  // Total perimeter: 382 + 140 + 382 + 140 = 1044
  const getLoopPoint = (tNorm: number): { x: number; y: number } => {
    const d = ((tNorm % 1) + 1) % 1 * 1044;
    if (d <= 382) return { x: 86 + d, y: 74 };
    if (d <= 522) return { x: 468, y: 74 + (d - 382) };
    if (d <= 904) return { x: 468 - (d - 522), y: 214 };
    return { x: 86, y: 214 - (d - 904) };
  };

  const glowIntensity = Math.min(1, power / 55);
  const bulbStroke = isOverload ? '#EA580C' : glowIntensity > 0.28 ? '#F59E0B' : '#94A3B8';
  const bulbFill = isOverload
    ? '#FED7AA'
    : glowIntensity > 0.15
      ? `rgba(254, 240, 138, ${(0.25 + glowIntensity * 0.72).toFixed(2)})`
      : '#F1F5F9';

  return (
    <div
      ref={stageRef}
      className="w-full rounded-[16px] bg-white border border-[#E2E8F0] overflow-hidden"
    >
      {/* Top Minimal Lab Header + Tabular Live Readout */}
      <div className="px-4 sm:px-5 py-3 border-b border-[#F1F5F9] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              isOverload ? 'bg-[#F04E37]' : 'bg-[#2563EB]'
            }`}
          />
          <span className="text-[13px] font-bold text-[#0F172A] truncate">
            Om qonuni · I = U / R
          </span>
        </div>

        <div
          className="flex items-center gap-3 text-[12.5px] font-semibold tabular-nums shrink-0"
          style={{ fontFamily: "'IBM Plex Mono', monospace" }}
        >
          <span className={isOverload ? 'text-[#DC2626]' : 'text-[#2563EB]'}>
            {current.toFixed(1)} A
          </span>
          <span className="text-[#64748B]">{Math.round(power)} W</span>
        </div>
      </div>

      {/* Crisp Interactive SVG Circuit */}
      <div className="px-3 sm:px-5 pt-3 pb-2 bg-[#F8FAFC]/65">
        <svg
          viewBox="0 0 560 264"
          role="img"
          aria-label={`Om qonuni zanjiri: kuchlanish ${voltage} volt, qarshilik ${resistance} om, tok kuchi ${current.toFixed(1)} amper`}
          className="w-full h-auto block select-none"
        >
          <defs>
            <radialGradient id="landingBulbAura" cx="50%" cy="50%" r="50%">
              <stop
                offset="0%"
                stopColor={isOverload ? '#F97316' : '#FACC15'}
                stopOpacity={(0.12 + glowIntensity * 0.56).toFixed(2)}
              />
              <stop offset="100%" stopColor="#FACC15" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="landingBatteryBody" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="100%" stopColor="#1D4ED8" />
            </linearGradient>
          </defs>

          {/* Circuit Wire Path */}
          <rect
            x="86"
            y="74"
            width="382"
            height="140"
            rx="22"
            fill="none"
            stroke="#CBD5E1"
            strokeWidth="5"
          />
          <rect
            x="86"
            y="74"
            width="382"
            height="140"
            rx="22"
            fill="none"
            stroke={isOverload ? '#F04E37' : '#2563EB'}
            strokeOpacity={(0.2 + glowIntensity * 0.65).toFixed(2)}
            strokeWidth="2.4"
          />

          {/* Flowing Electrons */}
          {Array.from({ length: ELECTRON_COUNT }).map((_, i) => {
            const pt = getLoopPoint(phase + i / ELECTRON_COUNT);
            // Hide dot directly under battery or bulb body for visual cleanliness
            const underBattery = pt.x < 112 && pt.y > 100 && pt.y < 188;
            const underBulb = pt.x > 436 && pt.y > 96 && pt.y < 192;
            if (underBattery || underBulb) return null;
            return (
              <circle
                key={i}
                cx={pt.x}
                cy={pt.y}
                r={isOverload ? 4.4 : 3.8}
                fill={isOverload ? '#F04E37' : '#2563EB'}
              />
            );
          })}

          {/* Left: Precision Battery */}
          <g>
            <rect x="75" y="102" width="22" height="8" rx="3" fill="#1E293B" />
            <rect
              x="60"
              y="110"
              width="52"
              height="74"
              rx="11"
              fill="url(#landingBatteryBody)"
            />
            <text
              x="86"
              y="135"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="15"
              fontWeight="800"
            >
              +
            </text>
            <text
              x="86"
              y="156"
              textAnchor="middle"
              fill="#DBEAFE"
              fontSize="12"
              fontWeight="700"
              style={{ fontFamily: "'IBM Plex Mono', monospace" }}
            >
              {voltage}V
            </text>
            <text
              x="86"
              y="175"
              textAnchor="middle"
              fill="#BFDBFE"
              fontSize="14"
              fontWeight="700"
            >
              −
            </text>
          </g>

          {/* Bottom Center: Precision Resistor */}
          <g>
            <rect
              x="218"
              y="196"
              width="118"
              height="36"
              rx="10"
              fill="#FFFFFF"
              stroke="#CBD5E1"
              strokeWidth="1.6"
            />
            <polyline
              points="232,214 242,204 254,224 266,204 278,224 290,204 302,224 312,214 322,214"
              fill="none"
              stroke="#0F172A"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <text
              x="277"
              y="251"
              textAnchor="middle"
              fill="#475569"
              fontSize="12"
              fontWeight="600"
              style={{ fontFamily: "'IBM Plex Mono', monospace" }}
            >
              R = {resistance} Ω
            </text>
          </g>

          {/* Top Center: Compact Label */}
          <g>
            <rect
              x="214"
              y="28"
              width="126"
              height="28"
              rx="14"
              fill="#FFFFFF"
              stroke="#E2E8F0"
              strokeWidth="1.2"
            />
            <text
              x="277"
              y="46"
              textAnchor="middle"
              fill="#334155"
              fontSize="12"
              fontWeight="700"
            >
              Elektronlar oqimi
            </text>
          </g>

          {/* Right: Glowing Light Bulb */}
          <g>
            <circle
              cx="468"
              cy="138"
              r={36 + glowIntensity * 30}
              fill="url(#landingBulbAura)"
            />
            <circle
              cx="468"
              cy="138"
              r="28"
              fill={bulbFill}
              stroke={bulbStroke}
              strokeWidth="2.5"
            />
            <path
              d="M457 148 C457 132, 464 128, 468 136 C472 128, 479 132, 479 148"
              fill="none"
              stroke={isOverload ? '#EA580C' : glowIntensity > 0.2 ? '#D97706' : '#64748B'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <rect x="456" y="165" width="24" height="14" rx="4" fill="#334155" />
            <line x1="459" y1="170" x2="477" y2="170" stroke="#94A3B8" strokeWidth="1.4" />
            <line x1="459" y1="175" x2="477" y2="175" stroke="#94A3B8" strokeWidth="1.4" />
          </g>
        </svg>
      </div>

      {/* Tactile Interactive Controls (44px+ accessible touch targets) */}
      <div className="px-4 sm:px-5 py-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3.5 border-t border-[#F1F5F9]">
        <div>
          <div className="flex items-center justify-between text-[12.5px] font-semibold mb-1.5">
            <label htmlFor="mirvo-demo-voltage" className="text-[#334155]">
              Kuchlanish (U)
            </label>
            <span
              className="text-[#2563EB] tabular-nums"
              style={{ fontFamily: "'IBM Plex Mono', monospace" }}
            >
              {voltage} V
            </span>
          </div>
          <input
            id="mirvo-demo-voltage"
            type="range"
            min={2}
            max={24}
            step={1}
            value={voltage}
            onChange={(e) => {
              setVoltage(Number(e.target.value));
              setHasInteracted(true);
            }}
            className="w-full h-7 accent-[#2563EB] cursor-pointer"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-[12.5px] font-semibold mb-1.5">
            <label htmlFor="mirvo-demo-resistance" className="text-[#334155]">
              Qarshilik (R)
            </label>
            <span
              className="text-[#0F172A] tabular-nums"
              style={{ fontFamily: "'IBM Plex Mono', monospace" }}
            >
              {resistance} Ω
            </span>
          </div>
          <input
            id="mirvo-demo-resistance"
            type="range"
            min={2}
            max={12}
            step={1}
            value={resistance}
            onChange={(e) => {
              setResistance(Number(e.target.value));
              setHasInteracted(true);
            }}
            className="w-full h-7 accent-[#2563EB] cursor-pointer"
          />
        </div>
      </div>

      {/* Dedicated Non-Overlapping Mirvik Reaction Bar (100% Original Mirvik) */}
      <div className="px-4 sm:px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center gap-3">
        <div className="shrink-0">
          <MirvikMascot
            mood={mirvikState.mood}
            reactionNonce={reactionNonce}
            isSpeaking={false}
            mouthLevel={0}
            size={48}
          />
        </div>
        <div className="min-w-0">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
            Mirvik
          </span>
          <p className="text-[13.5px] leading-snug font-semibold text-[#0F172A]">
            {mirvikState.line}
          </p>
        </div>
      </div>
    </div>
  );
};

export const MirvikGlassAuth: React.FC<MirvikGlassAuthProps> = ({ onAuthenticated }) => {
  const [view, setView] = useState<LandingViewMode>('landing');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [focusedField, setFocusedField] = useState<'name' | 'email' | 'password' | null>(null);
  const [status, setStatus] = useState<AuthVisualStatus>('idle');
  const [actionSource, setActionSource] = useState<ActiveActionSource>(null);
  const [errorUz, setErrorUz] = useState<string>('');
  const [reactionNonce, setReactionNonce] = useState<number>(1);

  const pwStrength = useMemo(() => computePasswordStrength(password), [password]);

  const openAuthView = (targetMode: 'signin' | 'signup') => {
    setErrorUz('');
    setMode(targetMode);
    setView('auth');
    setReactionNonce((n) => n + 1);
  };

  const { mood, whisperUz }: { mood: MirvikMood; whisperUz: string } = useMemo(() => {
    if (status === 'success') {
      return { mood: 'celebrate', whisperUz: 'Tayyor! Shaxsiy o‘quv xonang ochildi' };
    }
    if (status === 'loading') {
      return { mood: 'thinking', whisperUz: 'Hisobing ulanmoqda...' };
    }
    if (errorUz) {
      return { mood: 'thinking', whisperUz: errorUz };
    }
    if (focusedField === 'password') {
      if (showPassword) {
        return { mood: 'teasing', whisperUz: 'Parol ko‘rinib turibdi — ehtiyot bo‘l' };
      }
      return { mood: 'sleepy', whisperUz: 'Ko‘zimni yumib turaman, bemalol yoz' };
    }
    if (focusedField === 'email' || focusedField === 'name') {
      return {
        mood: 'friendly',
        whisperUz:
          mode === 'signup'
            ? 'Barcha simulyatsiyalaring shu hisobda saqlanadi'
            : 'Qaytganingdan xursandman — darslaring joyida',
      };
    }
    return {
      mood: 'friendly',
      whisperUz:
        mode === 'signup'
          ? 'Hisob och va istalgan mavzuda simulyatsiya yarat'
          : 'Shaxsiy o‘quv xonangga kir',
    };
  }, [errorUz, focusedField, mode, showPassword, status]);

  const completeWithMorph = (user: User) => {
    setErrorUz('');
    setStatus('success');
    setReactionNonce((n) => n + 1);
    window.setTimeout(() => {
      onAuthenticated(user);
    }, 520);
  };

  const handleGoogleClick = async () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setActionSource('google');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await signInWithGoogleMirvo();
      completeWithMorph(user);
    } catch (err) {
      setStatus('idle');
      setActionSource(null);
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setReactionNonce((n) => n + 1);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status !== 'idle') return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setErrorUz('Email va parolni kirit yoki Google orqali kir.');
      setReactionNonce((n) => n + 1);
      return;
    }
    if (password.length < 6) {
      setErrorUz('Parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
      setReactionNonce((n) => n + 1);
      return;
    }

    setErrorUz('');
    setActionSource('email');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await signInWithEmailMirvo(mode, cleanEmail, password, displayName);
      completeWithMorph(user);
    } catch (err) {
      setStatus('idle');
      setActionSource(null);
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setReactionNonce((n) => n + 1);
    }
  };

  const toggleMode = () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setMode((prev) => (prev === 'signin' ? 'signup' : 'signin'));
    setReactionNonce((n) => n + 1);
  };

  const strengthBarColor =
    pwStrength >= 4
      ? 'bg-[#2563EB]'
      : pwStrength === 3
        ? 'bg-[#3B82F6]'
        : pwStrength === 2
          ? 'bg-[#F59E0B]'
          : 'bg-[#DC2626]';

  const isEmailMorphing = actionSource === 'email' && status !== 'idle';
  const isGoogleMorphing = actionSource === 'google' && status !== 'idle';

  // =========================================================================
  // VIEW 1: DEDICATED PUBLIC LANDING PAGE (ZERO LOGIN / GOOGLE FORM ON SCREEN)
  // =========================================================================
  if (view === 'landing') {
    return (
      <div
        className="w-full min-h-[100dvh] flex flex-col bg-[#F8FAFC] text-[#0F172A] overflow-x-hidden"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        {/* Ultra-Clean Minimal Navbar */}
        <header
          className="w-full border-b border-[#E2E8F0]/80 bg-[#F8FAFC]/90 backdrop-blur-md sticky top-0 z-30"
          style={{ paddingTop: 'max(8px, env(safe-area-inset-top))' }}
        >
          <div className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
            <a
              href="https://mirvo.uz/"
              className="flex items-center gap-2 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded-lg"
            >
              <img src="/icon.svg?v=5" alt="Mirvo" className="w-8 h-8 shrink-0" />
              <span className="text-[20px] font-extrabold tracking-[-0.025em] text-[#0F172A]">
                Mirvo
              </span>
            </a>

            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => openAuthView('signin')}
                className="min-h-[44px] px-3.5 sm:px-4 rounded-full text-[14px] font-bold text-[#334155] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                Kirish
              </button>
              <button
                type="button"
                onClick={() => openAuthView('signup')}
                className="min-h-[44px] px-4 sm:px-5 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[14px] font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                Boshlash
              </button>
            </div>
          </div>
        </header>

        {/* Asymmetric Split Hero: Typography & Single CTA Left | Real Playable Simulation Right */}
        <main className="flex-1 w-full max-w-[1140px] mx-auto px-4 sm:px-8 pt-10 sm:pt-14 lg:pt-20 pb-12 sm:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-[0.88fr_1.12fr] gap-10 lg:gap-14 items-center">
            <section className="text-left">
              <h1
                className="font-extrabold text-[#0F172A] tracking-[-0.03em] leading-[1.06] text-balance"
                style={{ fontSize: 'clamp(2.25rem, 4.3vw, 3.55rem)' }}
              >
                Har bir qonunni qo‘ling bilan ushlab ko‘r.
              </h1>

              <p className="mt-5 text-[16.5px] sm:text-[18px] leading-[1.6] text-[#475569] font-medium max-w-[44ch]">
                Istalgan fizika yoki matematika mavzusini yoz — Mirvo uni jonli simulyatsiyaga
                aylantiradi, Mirvik esa ovoz bilan yoningda tushuntiradi.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => openAuthView('signup')}
                  className="min-h-[50px] px-7 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[15.5px] font-bold inline-flex items-center gap-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                >
                  <span>Bepul boshlash</span>
                  <ArrowRight className="w-[18px] h-[18px] stroke-[2.4]" aria-hidden="true" />
                </button>
              </div>
            </section>

            {/* Real Playable Physics Stage (Interactive without login) */}
            <section aria-label="Interaktiv Om qonuni namuna simulyatsiyasi">
              <HeroInteractiveCircuit />
            </section>
          </div>

          {/* Clean Typographic Strip Separated by Hairlines (Zero Card Soup) */}
          <section
            aria-label="Mirvo imkoniyatlari"
            className="mt-16 sm:mt-24 pt-10 border-t border-[#E2E8F0] grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-10"
          >
            <div>
              <h2 className="text-[16px] font-extrabold text-[#0F172A] tracking-[-0.015em]">
                Istalgan mavzuda jonli sahna
              </h2>
              <p className="mt-2 text-[14.5px] leading-[1.6] text-[#475569]">
                Fizika, matematika, kimyo yoki biologiya — mavzuni kiritishing bilan qo‘l bilan
                boshqariladigan tajriba noldan yaratiladi.
              </p>
            </div>

            <div>
              <h2 className="text-[16px] font-extrabold text-[#0F172A] tracking-[-0.015em]">
                Mirvik bilan jonli ovozli dars
              </h2>
              <p className="mt-2 text-[14.5px] leading-[1.6] text-[#475569]">
                Savolingni o‘zbek tilida ovoz bilan ayt — Mirvik ekrandagi simulyatsiyani
                o‘zgartirib, oddiy tilda tushuntirib beradi.
              </p>
            </div>

            <div>
              <h2 className="text-[16px] font-extrabold text-[#0F172A] tracking-[-0.015em]">
                Barcha darslaring saqlanadi
              </h2>
              <p className="mt-2 text-[14.5px] leading-[1.6] text-[#475569]">
                Yaratgan simulyatsiyalaring shaxsiy xonangda turadi — istalgan vaqtda qaytib
                tajribani davom ettirasan.
              </p>
            </div>
          </section>
        </main>

        {/* Quiet Single-Line Footer (Preserves Google OAuth Verification Links) */}
        <footer className="w-full border-t border-[#E2E8F0]/80 mt-auto">
          <div className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-[13px] text-[#64748B]">
            <span>© 2027 Mirvo · mirvo.uz</span>
            <div className="flex items-center gap-5 font-medium">
              <a href="/privacy.html" className="hover:text-[#0F172A] transition-colors">
                Maxfiylik siyosati
              </a>
              <a href="/terms.html" className="hover:text-[#0F172A] transition-colors">
                Foydalanish shartlari
              </a>
            </div>
          </div>
        </footer>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: DEDICATED DISTRACTION-FREE SIGN-IN / SIGN-UP SCREEN
  // =========================================================================
  return (
    <div
      className="w-full min-h-[100dvh] flex flex-col bg-[#F8FAFC] text-[#0F172A] overflow-x-hidden"
      style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
    >
      {/* Clean Top Bar with Back-to-Landing Control */}
      <header
        className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between"
        style={{ paddingTop: 'max(10px, env(safe-area-inset-top))' }}
      >
        <button
          type="button"
          onClick={() => {
            if (status === 'idle') setView('landing');
          }}
          className="min-h-[44px] px-3 -ml-3 rounded-full inline-flex items-center gap-2 text-[14px] font-bold text-[#475569] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-[18px] h-[18px]" aria-hidden="true" />
          <span>Orqaga</span>
        </button>

        <div className="flex items-center gap-2">
          <img src="/icon.svg?v=5" alt="Mirvo" className="w-7 h-7 shrink-0" />
          <span className="text-[18px] font-extrabold tracking-[-0.025em] text-[#0F172A]">
            Mirvo
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6">
        <div
          className={`w-full max-w-[392px] rounded-[16px] px-6 py-7 sm:px-8 sm:py-8 bg-white border border-[#E2E8F0] transition-transform duration-300 ${
            status === 'success' ? 'scale-[0.985]' : 'scale-100'
          }`}
        >
          {/* Floating Original Mirvik + Crisp Heading */}
          <div className="flex flex-col items-center text-center mb-6">
            <div className="mb-2">
              <MirvikMascot
                mood={mood}
                reactionNonce={reactionNonce}
                isSpeaking={false}
                mouthLevel={0}
                size={84}
              />
            </div>

            <h1 className="text-[22px] sm:text-[24px] font-extrabold tracking-[-0.025em] text-[#0F172A] leading-tight">
              {mode === 'signup' ? 'Hisob yaratish' : 'Mirvo’ga kirish'}
            </h1>
            <p
              className={`mt-1.5 text-[13.5px] leading-snug ${
                errorUz ? 'text-[#DC2626] font-semibold' : 'text-[#64748B] font-medium'
              }`}
            >
              {whisperUz}
            </p>
          </div>

          {/* 1-Click Google Sign-In */}
          <div className="flex justify-center">
            <button
              type="button"
              disabled={status !== 'idle'}
              onClick={handleGoogleClick}
              className={`min-h-[48px] flex items-center justify-center gap-2.5 font-semibold text-[15px] cursor-pointer transition-all duration-300 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                !isGoogleMorphing
                  ? 'w-full rounded-[12px] bg-white hover:bg-[#F8FAFC] text-[#0F172A] border border-[#CBD5E1] hover:border-[#94A3B8]'
                  : status === 'loading'
                    ? 'w-12 rounded-full bg-white border border-[#2563EB]'
                    : 'w-12 rounded-full bg-[#2563EB] text-white'
              }`}
            >
              {!isGoogleMorphing && (
                <>
                  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.05l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.48 0-.72-.06-1.41-.19-2.03H12z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2l-3.41 2.64C4.57 19.73 8.01 22 12 22z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M6.3 13.75A5.98 5.98 0 0 1 5.98 12c0-.61.11-1.2.32-1.75L2.89 7.61A9.98 9.98 0 0 0 2 12c0 1.61.39 3.13 1.08 4.39l3.22-2.64z"
                    />
                    <path
                      fill="#4285F4"
                      d="M12 6.05c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 3.02 14.75 2 12 2 8.01 2 4.57 4.27 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"
                    />
                  </svg>
                  <span>Google orqali davom etish</span>
                </>
              )}
              {isGoogleMorphing && status === 'loading' && (
                <span className="w-5 h-5 rounded-full border-2 border-[#3B82F6]/30 border-t-[#2563EB] animate-spin" />
              )}
              {isGoogleMorphing && status === 'success' && (
                <Check className="w-5 h-5 stroke-[3] text-white" />
              )}
            </button>
          </div>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#E2E8F0]" />
            <span className="text-[12px] font-medium text-[#64748B]">yoki email orqali</span>
            <div className="h-px flex-1 bg-[#E2E8F0]" />
          </div>

          {/* Email/Password Form (Labels Above Inputs per Craft Floor) */}
          <form onSubmit={handleFormSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="mirvo-auth-name"
                  className="block text-[12.5px] font-semibold text-[#334155] mb-1.5"
                >
                  Isming
                </label>
                <input
                  id="mirvo-auth-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  onFocus={() => {
                    setFocusedField('name');
                    setReactionNonce((n) => n + 1);
                  }}
                  onBlur={() => setFocusedField(null)}
                  placeholder="Masalan: Ilyos"
                  autoComplete="name"
                  className="w-full h-11 px-3.5 rounded-[12px] bg-white border border-[#CBD5E1] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none transition-colors"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="mirvo-auth-email"
                className="block text-[12.5px] font-semibold text-[#334155] mb-1.5"
              >
                Email
              </label>
              <input
                id="mirvo-auth-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errorUz) setErrorUz('');
                }}
                onFocus={() => {
                  setFocusedField('email');
                  setReactionNonce((n) => n + 1);
                }}
                onBlur={() => setFocusedField(null)}
                placeholder="ism@misol.uz"
                autoComplete="email"
                className="w-full h-11 px-3.5 rounded-[12px] bg-white border border-[#CBD5E1] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="mirvo-auth-password"
                className="block text-[12.5px] font-semibold text-[#334155] mb-1.5"
              >
                Parol
              </label>
              <div className="relative flex items-center">
                <input
                  id="mirvo-auth-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorUz) setErrorUz('');
                  }}
                  onFocus={() => {
                    setFocusedField('password');
                    setReactionNonce((n) => n + 1);
                  }}
                  onBlur={() => setFocusedField(null)}
                  placeholder="Kamida 6 ta belgi"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  className="w-full h-11 pl-3.5 pr-11 rounded-[12px] bg-white border border-[#CBD5E1] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowPassword((v) => !v);
                    setReactionNonce((n) => n + 1);
                  }}
                  aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                  className="absolute right-0.5 w-10 h-10 rounded-[10px] flex items-center justify-center text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                  ) : (
                    <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                  )}
                </button>
              </div>

              {mode === 'signup' && (
                <div className="grid grid-cols-4 gap-1.5 pt-2">
                  {[0, 1, 2, 3].map((idx) => (
                    <span
                      key={idx}
                      className={`h-1 rounded-full transition-colors duration-200 ${
                        pwStrength > idx ? strengthBarColor : 'bg-[#E2E8F0]'
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="pt-1 flex justify-center">
              <button
                type="submit"
                disabled={status !== 'idle'}
                className={`min-h-[48px] flex items-center justify-center font-bold text-[15px] text-white bg-[#2563EB] hover:bg-[#1D4ED8] cursor-pointer transition-all duration-300 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                  !isEmailMorphing ? 'w-full rounded-[12px]' : 'w-12 rounded-full'
                }`}
              >
                {!isEmailMorphing && (mode === 'signup' ? 'Hisob yaratish' : 'Kirish')}
                {isEmailMorphing && status === 'loading' && (
                  <span className="w-5 h-5 rounded-full border-2 border-white/35 border-t-white animate-spin" />
                )}
                {isEmailMorphing && status === 'success' && (
                  <Check className="w-5 h-5 stroke-[3] text-white" />
                )}
              </button>
            </div>
          </form>

          <div className="mt-5 pt-4 border-t border-[#F1F5F9] flex items-center justify-center gap-1.5 text-[13.5px]">
            <span className="text-[#64748B] font-medium">
              {mode === 'signin' ? 'Hisobing yo‘qmi?' : 'Allaqachon hisobing bormi?'}
            </span>
            <button
              type="button"
              onClick={toggleMode}
              className="min-h-[44px] px-1 inline-flex items-center font-bold text-[#2563EB] hover:text-[#1D4ED8] hover:underline cursor-pointer"
            >
              {mode === 'signin' ? 'Yangi hisob ochish' : 'Kirish'}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
