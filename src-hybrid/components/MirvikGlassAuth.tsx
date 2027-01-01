import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { BookOpen, Check, Eye, EyeOff, Mic, Sliders } from 'lucide-react';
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

const FEATURES = [
  {
    icon: Sliders,
    title: 'Jonli interaktiv simulyatsiyalar',
    desc: 'Fizika, matematika va tabiiy fan mavzularini qo‘l bilan surib, real vaqtda tajriba qil.',
  },
  {
    icon: Mic,
    title: 'Mirvik — jonli ovozli AI ustoz',
    desc: 'Savolingni ovoz bilan ayt — Mirvik ekrandagi simulyatsiyani boshqarib tushuntiradi.',
  },
  {
    icon: BookOpen,
    title: 'Shaxsiy o‘quv xonasi',
    desc: 'Yaratilgan barcha simulyatsiyalaring hisobingda saqlanadi va istalgan payt davom ettirasan.',
  },
] as const;

export const MirvikGlassAuth: React.FC<MirvikGlassAuthProps> = ({ onAuthenticated }) => {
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
          ? 'Google yoki email bilan 1 klikda hisob och'
          : 'Google yoki email bilan shaxsiy xonangga kir',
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

  return (
    <div
      className="mirvo-paper-grid relative w-full min-h-[100dvh] flex flex-col overflow-x-hidden overflow-y-auto select-none"
      style={{
        paddingBottom: 'max(20px, env(safe-area-inset-bottom))',
      }}
    >
      {/* Clean Minimal Brand Header */}
      <header
        className="w-full border-b border-[#0F172A]/[0.06] bg-[#F8FAFC]/80 backdrop-blur-md"
        style={{
          paddingTop: 'max(10px, env(safe-area-inset-top))',
        }}
      >
        <div className="w-full max-w-[1120px] mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
          <a href="https://mirvo.uz/" className="flex items-center gap-2 shrink-0">
            <img src="/icon.svg?v=5" alt="Mirvo" className="w-8 h-8 shrink-0" />
            <span className="text-[20px] font-extrabold tracking-tight text-[#0F172A]">Mirvo</span>
          </a>

          <nav aria-label="Huquqiy sahifalar" className="flex items-center gap-4 text-[13px] font-semibold text-[#64748B]">
            <a href="/privacy.html" className="hover:text-[#2563EB] transition-colors">
              Privacy Policy
            </a>
            <a href="/terms.html" className="hidden sm:inline hover:text-[#2563EB] transition-colors">
              Terms
            </a>
          </nav>
        </div>
      </header>

      {/* Public Landing + Sign-In 2-Column Layout */}
      <main className="flex-1 w-full max-w-[1120px] mx-auto px-4 sm:px-8 py-6 sm:py-10 lg:py-14 flex flex-col lg:grid lg:grid-cols-[1.12fr_0.88fr] items-center gap-8 lg:gap-12">
        {/* Left Column: Public Product Purpose & Features (visible without login) */}
        <section className="w-full max-w-[560px] lg:max-w-none text-center lg:text-left">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] text-[12px] font-bold text-[#2563EB] mb-4">
            <span>Interaktiv AI ta’lim platformasi · mirvo.uz</span>
          </div>

          <h1 className="text-[28px] sm:text-[38px] lg:text-[42px] font-extrabold tracking-[-0.03em] text-[#0F172A] leading-[1.14]">
            Fizika va matematikani jonli simulyatsiya bilan o‘rgan
          </h1>

          <p className="mt-3.5 text-[15px] sm:text-[16.5px] leading-[1.58] text-[#475569] font-medium">
            <strong>Mirvo</strong> — istalgan mavzuni bir zumda interaktiv 2D simulyatsiyaga
            aylantirib, jonli AI ustoz <strong>Mirvik</strong> bilan o‘zbek tilida tushuntiradigan
            bepul ta’lim platformasi.
          </p>

          <p className="mt-2 text-[13.5px] leading-[1.55] text-[#64748B]">
            Mirvo (mirvo.uz) is an interactive STEM learning platform that generates real-time
            physics and mathematics simulations paired with an AI voice tutor (Mirvik). Sign in to
            save and resume your personal interactive lessons.
          </p>

          {/* 3 Clean Feature Highlights */}
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-3 text-left">
            {FEATURES.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="flex items-start gap-3.5 p-3.5 rounded-[18px] bg-white/90 border border-[#E2E8F0] shadow-[0_4px_14px_rgba(15,23,42,0.03)]"
              >
                <div className="w-9 h-9 rounded-[11px] bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0 mt-0.5">
                  <Icon className="w-[18px] h-[18px] stroke-[2.1]" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[14px] font-extrabold text-[#0F172A] leading-snug">
                    {title}
                  </h2>
                  <p className="mt-0.5 text-[12.5px] leading-[1.45] text-[#64748B] font-medium">
                    {desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Right Column: Clean Electric STEM Sign-In Card */}
        <section aria-label="Hisobga kirish" className="w-full flex justify-center lg:justify-end">
          <div
            className={`relative z-10 w-full max-w-[404px] rounded-[28px] px-5 py-6 sm:px-8 sm:py-7 transition-all duration-400 ease-out bg-white ${
              status === 'success' ? 'scale-[0.985]' : 'scale-100'
            }`}
            style={{
              border: '1px solid #E2E8F0',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04)',
            }}
          >
            {/* Floating Original Mirvik + Crisp Title */}
            <div className="flex flex-col items-center text-center mb-5">
              <div className="mb-1.5 flex items-center justify-center">
                <div className="sm:hidden">
                  <MirvikMascot
                    mood={mood}
                    reactionNonce={reactionNonce}
                    isSpeaking={false}
                    mouthLevel={0}
                    size={80}
                  />
                </div>
                <div className="hidden sm:block">
                  <MirvikMascot
                    mood={mood}
                    reactionNonce={reactionNonce}
                    isSpeaking={false}
                    mouthLevel={0}
                    size={92}
                  />
                </div>
              </div>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] mb-2">
                <img src="/icon.svg?v=5" alt="" className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px] font-bold tracking-wide text-[#2563EB]">mirvo.uz</span>
              </div>

              <h2 className="text-[21px] sm:text-[23px] font-extrabold tracking-tight text-[#0F172A] leading-tight">
                {mode === 'signup' ? 'Mirvo’ga qo‘shil' : 'Xush kelibsan'}
              </h2>
              <p
                className={`mt-1.5 text-[13px] leading-snug px-1 transition-colors duration-200 ${
                  errorUz ? 'text-[#DC2626] font-semibold' : 'text-[#64748B] font-medium'
                }`}
              >
                {whisperUz}
              </p>
            </div>

            {/* #1 PRIMARY HERO CTA: 1-Click Google Sign-In */}
            <div className="flex justify-center">
              <button
                type="button"
                disabled={status !== 'idle'}
                onClick={handleGoogleClick}
                className={`h-[48px] flex items-center justify-center gap-2.5 font-semibold text-[15px] cursor-pointer transition-all duration-300 ease-out active:scale-[0.985] disabled:opacity-60 ${
                  !isGoogleMorphing
                    ? 'w-full rounded-[14px] bg-white hover:bg-[#F8FAFC] text-[#0F172A] border border-[#CBD5E1] hover:border-[#94A3B8] shadow-[0_1px_2px_rgba(15,23,42,0.05)]'
                    : status === 'loading'
                      ? 'w-12 rounded-full bg-white border border-[#2563EB] shadow-[0_8px_20px_rgba(37,99,235,0.18)]'
                      : 'w-12 rounded-full bg-[#2563EB] text-white shadow-[0_10px_24px_rgba(37,99,235,0.28)]'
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

            {/* Clean Divider */}
            <div className="my-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-[#E2E8F0]" />
              <span className="text-[12px] font-medium text-[#94A3B8]">yoki email orqali</span>
              <div className="h-px flex-1 bg-[#E2E8F0]" />
            </div>

            {/* Email/Password Form */}
            <form onSubmit={handleFormSubmit} className="space-y-3">
              {mode === 'signup' && (
                <div
                  className={`rounded-[14px] px-3.5 py-2 transition-all duration-200 ${
                    focusedField === 'name'
                      ? 'bg-white ring-2 ring-[#2563EB]/15 border border-[#2563EB]'
                      : 'bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#CBD5E1]'
                  }`}
                >
                  <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Isming
                  </label>
                  <input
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
                    className="w-full bg-transparent text-[15.5px] font-medium text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none leading-snug"
                  />
                </div>
              )}

              {/* Email Field */}
              <div
                className={`rounded-[14px] px-3.5 py-2 transition-all duration-200 ${
                  focusedField === 'email'
                    ? 'bg-white ring-2 ring-[#2563EB]/15 border border-[#2563EB]'
                    : 'bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#CBD5E1]'
                }`}
              >
                <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Email
                </label>
                <input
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
                  className="w-full bg-transparent text-[15.5px] font-medium text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none leading-snug"
                />
              </div>

              {/* Password Field + Eye Toggle */}
              <div>
                <div
                  className={`rounded-[14px] px-3.5 py-2 flex items-center gap-2 transition-all duration-200 ${
                    focusedField === 'password'
                      ? 'bg-white ring-2 ring-[#2563EB]/15 border border-[#2563EB]'
                      : 'bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#CBD5E1]'
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                      Parol
                    </label>
                    <input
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
                      placeholder="••••••••"
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      className="w-full bg-transparent text-[15.5px] font-medium text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none leading-snug"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowPassword((v) => !v);
                      setReactionNonce((n) => n + 1);
                    }}
                    aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                    className="w-10 h-10 -mr-1 rounded-xl flex items-center justify-center text-[#64748B] hover:text-[#0F172A] hover:bg-[#EFF6FF] active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    {showPassword ? (
                      <EyeOff className="w-[18px] h-[18px]" />
                    ) : (
                      <Eye className="w-[18px] h-[18px]" />
                    )}
                  </button>
                </div>

                {/* 4-Bar Animated Password Strength Meter (Sign-Up mode ONLY) */}
                {mode === 'signup' && (
                  <div className="grid grid-cols-4 gap-1.5 px-1 pt-2">
                    {[0, 1, 2, 3].map((idx) => (
                      <span
                        key={idx}
                        className={`h-1 rounded-full transition-all duration-300 ${
                          pwStrength > idx ? strengthBarColor : 'bg-[#E2E8F0]'
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Brand Electric Cobalt Primary Submit CTA */}
              <div className="pt-1 flex justify-center">
                <button
                  type="submit"
                  disabled={status !== 'idle'}
                  className={`h-[48px] flex items-center justify-center font-bold text-[15px] text-white bg-[#2563EB] hover:bg-[#1D4ED8] shadow-[0_8px_20px_rgba(37,99,235,0.24)] cursor-pointer transition-all duration-300 ease-out active:scale-[0.985] disabled:opacity-60 ${
                    !isEmailMorphing ? 'w-full rounded-[14px]' : 'w-[48px] rounded-full'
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

            {/* Clean Centered Mode Switcher */}
            <div className="mt-4 pt-3 border-t border-[#F1F5F9] flex items-center justify-center gap-1.5 text-[13.5px]">
              <span className="text-[#64748B] font-medium">
                {mode === 'signin' ? 'Hisobing yo‘qmi?' : 'Allaqachon hisobing bormi?'}
              </span>
              <button
                type="button"
                onClick={toggleMode}
                className="min-h-[36px] px-1 inline-flex items-center font-bold text-[#2563EB] hover:text-[#1D4ED8] hover:underline cursor-pointer"
              >
                {mode === 'signin' ? 'Yangi hisob ochish' : 'Kirish'}
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Public Compliance Footer (Google OAuth Branding Verification) */}
      <footer className="w-full border-t border-[#0F172A]/[0.06] mt-auto">
        <div className="w-full max-w-[1120px] mx-auto px-4 sm:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[12.5px] text-[#64748B]">
          <span>© 2027 Mirvo (mirvo.uz) — Interaktiv AI ta’lim platformasi</span>
          <div className="flex items-center gap-4 font-semibold">
            <a href="/privacy.html" className="hover:text-[#2563EB] transition-colors">
              Maxfiylik siyosati (Privacy Policy)
            </a>
            <a href="/terms.html" className="hover:text-[#2563EB] transition-colors">
              Shartlar (Terms)
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
