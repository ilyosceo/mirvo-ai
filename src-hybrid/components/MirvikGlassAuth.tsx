import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Eye, EyeOff, Sparkles, UserRound } from 'lucide-react';
import type { MirvikMood } from '../types/board';
import {
  formatFirebaseAuthErrorUz,
  signInGuestMirvo,
  signInWithEmailMirvo,
  signInWithGoogleMirvo,
} from '../services/firebaseClient';
import { MirvikMascot } from './MirvikMascot';

interface MirvikGlassAuthProps {
  onAuthenticated: (user: User) => void;
}

type AuthVisualStatus = 'idle' | 'loading' | 'success';

function computePasswordStrength(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 3) score += 1;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 9 || /[0-9]/.test(pw)) score += 1;
  if (pw.length >= 11 && /[A-Z]/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score += 1;
  return Math.min(4, Math.max(1, score));
}

export const MirvikGlassAuth: React.FC<MirvikGlassAuthProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [focusedField, setFocusedField] = useState<'name' | 'email' | 'password' | null>(null);
  const [status, setStatus] = useState<AuthVisualStatus>('idle');
  const [errorUz, setErrorUz] = useState<string>('');
  const [reactionNonce, setReactionNonce] = useState<number>(1);

  const pwStrength = useMemo(() => computePasswordStrength(password), [password]);

  const { mood, whisperUz }: { mood: MirvikMood; whisperUz: string } = useMemo(() => {
    if (status === 'success') {
      return { mood: 'celebrate', whisperUz: 'Marhamat, shaxsiy xonangiz tayyor!' };
    }
    if (status === 'loading') {
      return { mood: 'thinking', whisperUz: 'Shaxsiy xotirangiz ulanmoqda...' };
    }
    if (errorUz) {
      return { mood: 'shocked', whisperUz: errorUz };
    }
    if (focusedField === 'password') {
      if (showPassword) {
        return { mood: 'teasing', whisperUz: 'Voy, parol ko‘rinib qoldi-ku!' };
      }
      return { mood: 'sleepy', whisperUz: 'Ko‘zimni yumib turaman, bemalol yozing' };
    }
    if (focusedField === 'email' || focusedField === 'name') {
      return {
        mood: 'teacher',
        whisperUz:
          mode === 'signup'
            ? 'Sizni eslab qolaman va har bir darsingizni saqlayman'
            : 'Qaytganingizdan xursandman — darslaringiz o‘z joyida',
      };
    }
    return {
      mood: 'friendly',
      whisperUz:
        mode === 'signup'
          ? 'Yangi shaxsiy hisob — Mirvik sizni tanib oladi'
          : 'Shaxsiy AI ustozingizga kiring',
    };
  }, [errorUz, focusedField, mode, showPassword, status]);

  const completeWithMorph = (user: User) => {
    setErrorUz('');
    setStatus('success');
    setReactionNonce((n) => n + 1);
    window.setTimeout(() => {
      onAuthenticated(user);
    }, 620);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status !== 'idle') return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setErrorUz('Email va parolni kiriting.');
      setReactionNonce((n) => n + 1);
      return;
    }
    if (password.length < 6) {
      setErrorUz('Parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
      setReactionNonce((n) => n + 1);
      return;
    }

    setErrorUz('');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await signInWithEmailMirvo(mode, cleanEmail, password, displayName);
      completeWithMorph(user);
    } catch (err) {
      setStatus('idle');
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setReactionNonce((n) => n + 1);
    }
  };

  const handleGoogleClick = async () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await signInWithGoogleMirvo();
      completeWithMorph(user);
    } catch (err) {
      setStatus('idle');
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setReactionNonce((n) => n + 1);
    }
  };

  const handleGuestClick = async () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await signInGuestMirvo();
      completeWithMorph(user);
    } catch (err) {
      setStatus('idle');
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
      ? 'bg-[#10B981]'
      : pwStrength === 3
        ? 'bg-[#0F766E]'
        : pwStrength === 2
          ? 'bg-[#F59E0B]'
          : 'bg-[#E0562B]';

  return (
    <div
      className="relative w-full min-h-[100dvh] flex items-center justify-center px-4 py-8 overflow-hidden select-none"
      style={{
        background:
          'radial-gradient(120% 100% at 50% 0%, #FDF2EE 0%, #F7EAE4 48%, #EFE4DC 100%)',
      }}
    >
      {/* Tactile 3D Glossy Spheres Behind Frosted Glass (Glassy V2 Depth Layer) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center">
        <div
          className="mirvo-ambient-orb-a absolute w-[220px] h-[220px] sm:w-[290px] sm:h-[290px] rounded-full -translate-x-[155px] sm:-translate-x-[235px] -translate-y-[85px]"
          style={{
            background:
              'radial-gradient(circle at 32% 28%, #FFE5DC 0%, #EA8D79 44%, #A8382B 88%, #6D1D18 100%)',
            boxShadow:
              '0 32px 64px rgba(126, 34, 28, 0.22), inset -12px -16px 28px rgba(74, 15, 13, 0.35), inset 10px 10px 22px rgba(255, 255, 255, 0.55)',
          }}
        />
        <div
          className="mirvo-ambient-orb-b absolute w-[150px] h-[150px] sm:w-[195px] sm:h-[195px] rounded-full translate-x-[150px] sm:translate-x-[230px] translate-y-[105px]"
          style={{
            background:
              'radial-gradient(circle at 30% 28%, #FFF1EB 0%, #E79A88 46%, #9E342A 92%)',
            boxShadow:
              '0 26px 54px rgba(126, 34, 28, 0.18), inset -10px -14px 24px rgba(74, 15, 13, 0.3), inset 8px 8px 18px rgba(255, 255, 255, 0.5)',
          }}
        />
        <div
          className="absolute w-[84px] h-[84px] rounded-full translate-x-[135px] sm:translate-x-[195px] -translate-y-[185px] opacity-85"
          style={{
            background:
              'radial-gradient(circle at 34% 30%, #FFFFFF 0%, #F3C6BA 52%, #C2594A 100%)',
            boxShadow: '0 16px 34px rgba(126, 34, 28, 0.14)',
          }}
        />
      </div>

      {/* Refractive Liquid-Glass Card */}
      <div
        className={`relative z-10 w-full max-w-[404px] rounded-[34px] px-6 py-7 sm:px-8 sm:py-8 transition-all duration-500 ease-out ${
          status === 'success' ? 'scale-[0.985]' : 'scale-100'
        }`}
        style={{
          background:
            'linear-gradient(155deg, rgba(255, 255, 255, 0.72) 0%, rgba(255, 248, 245, 0.46) 100%)',
          backdropFilter: 'blur(28px) saturate(165%)',
          WebkitBackdropFilter: 'blur(28px) saturate(165%)',
          border: '1px solid rgba(255, 255, 255, 0.78)',
          boxShadow:
            '0 28px 70px rgba(92, 28, 24, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.92), inset 0 -1px 0 rgba(255, 255, 255, 0.35)',
        }}
      >
        {/* Top Interactive Mirvik Crown */}
        <div className="flex flex-col items-center text-center mb-6">
          <div
            className="relative w-[96px] h-[96px] rounded-[28px] flex items-center justify-center mb-3.5 transition-transform duration-300"
            style={{
              background:
                'linear-gradient(145deg, rgba(255,255,255,0.88) 0%, rgba(255,241,236,0.58) 100%)',
              border: '1px solid rgba(255,255,255,0.9)',
              boxShadow: '0 12px 28px rgba(126, 34, 28, 0.1)',
            }}
          >
            <MirvikMascot
              mood={mood}
              reactionNonce={reactionNonce}
              isSpeaking={false}
              mouthLevel={0}
              size={78}
            />
          </div>

          <h1 className="text-[24px] sm:text-[26px] font-bold tracking-tight text-[#2A1215] leading-tight">
            {mode === 'signup' ? 'Mirvo’ga qo‘shiling' : 'Xush kelibsiz'}
          </h1>
          <p
            className={`mt-1.5 text-[13px] leading-snug px-2 transition-colors duration-200 ${
              errorUz ? 'text-[#B91C1C] font-semibold' : 'text-[#6E4F4D] font-medium'
            }`}
          >
            {whisperUz}
          </p>
        </div>

        {/* Liquid-Glass Form */}
        <form onSubmit={handleFormSubmit} className="space-y-3">
          {mode === 'signup' && (
            <div
              className="rounded-[20px] px-4 py-2.5 transition-all duration-200"
              style={{
                background: 'rgba(255, 255, 255, 0.68)',
                border:
                  focusedField === 'name'
                    ? '1.5px solid rgba(136, 29, 36, 0.55)'
                    : '1.5px solid rgba(255, 255, 255, 0.82)',
                boxShadow: 'inset 0 1px 2px rgba(92, 28, 24, 0.04)',
              }}
            >
              <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#8C6B68]">
                Ismingiz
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
                className="w-full bg-transparent text-[16px] font-medium text-[#2A1215] placeholder:text-[#B49A97] focus:outline-none leading-snug"
              />
            </div>
          )}

          {/* Email Pill */}
          <div
            className="rounded-[20px] px-4 py-2.5 transition-all duration-200"
            style={{
              background: 'rgba(255, 255, 255, 0.68)',
              border:
                focusedField === 'email'
                  ? '1.5px solid rgba(136, 29, 36, 0.55)'
                  : '1.5px solid rgba(255, 255, 255, 0.82)',
              boxShadow: 'inset 0 1px 2px rgba(92, 28, 24, 0.04)',
            }}
          >
            <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#8C6B68]">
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
              className="w-full bg-transparent text-[16px] font-medium text-[#2A1215] placeholder:text-[#B49A97] focus:outline-none leading-snug"
            />
          </div>

          {/* Password Pill + Eye Toggle */}
          <div>
            <div
              className="rounded-[20px] px-4 py-2.5 flex items-center gap-2 transition-all duration-200"
              style={{
                background: 'rgba(255, 255, 255, 0.68)',
                border:
                  focusedField === 'password'
                    ? '1.5px solid rgba(136, 29, 36, 0.55)'
                    : '1.5px solid rgba(255, 255, 255, 0.82)',
                boxShadow: 'inset 0 1px 2px rgba(92, 28, 24, 0.04)',
              }}
            >
              <div className="flex-1 min-w-0">
                <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#8C6B68]">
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
                  className="w-full bg-transparent text-[16px] font-medium text-[#2A1215] placeholder:text-[#B49A97] focus:outline-none leading-snug"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowPassword((v) => !v);
                  setReactionNonce((n) => n + 1);
                }}
                aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[#7E5D5A] hover:bg-white/60 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {/* 4-Bar Animated Password Strength Meter (Glassy V1 Signature Detail) */}
            <div className="grid grid-cols-4 gap-1.5 px-2 pt-2">
              {[0, 1, 2, 3].map((idx) => (
                <span
                  key={idx}
                  className={`h-1 rounded-full transition-all duration-300 ${
                    pwStrength > idx ? strengthBarColor : 'bg-white/55'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Morphing Submit Button: Full Pill -> Circular Spinner -> Emerald Checkmark */}
          <div className="pt-2 flex justify-center">
            <button
              type="submit"
              disabled={status !== 'idle'}
              className={`h-12 flex items-center justify-center font-semibold text-[15px] text-white cursor-pointer transition-all duration-400 ease-out active:scale-[0.98] ${
                status === 'idle'
                  ? 'w-full rounded-[999px] shadow-[0_12px_28px_rgba(126,27,36,0.28)] hover:brightness-105'
                  : status === 'loading'
                    ? 'w-12 rounded-full shadow-[0_10px_24px_rgba(126,27,36,0.26)]'
                    : 'w-12 rounded-full shadow-[0_12px_28px_rgba(16,185,129,0.34)]'
              }`}
              style={{
                background:
                  status === 'success'
                    ? 'linear-gradient(135deg, #10B981 0%, #059669 100%)'
                    : 'linear-gradient(135deg, #8E1C28 0%, #6E131E 100%)',
              }}
            >
              {status === 'idle' && (mode === 'signup' ? 'Hisob yaratish' : 'Kirish')}
              {status === 'loading' && (
                <span className="w-5 h-5 rounded-full border-2 border-white/35 border-t-white animate-spin" />
              )}
              {status === 'success' && <Check className="w-5 h-5 stroke-[3] text-white" />}
            </button>
          </div>
        </form>

        {/* Divider */}
        <div className="my-4 flex items-center gap-3">
          <div className="h-px flex-1 bg-white/60" />
          <span className="text-[11.5px] font-medium text-[#7C5C59]">yoki 1-klik orqali</span>
          <div className="h-px flex-1 bg-white/60" />
        </div>

        {/* Quick Action Glass Pills: Google + Guest + Mode Switch */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={status !== 'idle'}
            onClick={handleGoogleClick}
            className="h-11 rounded-[999px] bg-white/75 hover:bg-white/95 border border-white/90 shadow-[0_6px_16px_rgba(92,28,24,0.06)] flex items-center justify-center gap-2 text-[13.5px] font-semibold text-[#2A1215] active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
            Google
          </button>

          <button
            type="button"
            disabled={status !== 'idle'}
            onClick={handleGuestClick}
            className="h-11 rounded-[999px] bg-white/60 hover:bg-white/85 border border-white/85 shadow-[0_6px_16px_rgba(92,28,24,0.05)] flex items-center justify-center gap-1.5 text-[13.5px] font-semibold text-[#4A2E2C] active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            <UserRound className="w-4 h-4 text-[#8E1C28]" />
            Mehmon
          </button>
        </div>

        {/* Mode Toggle Footer */}
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={toggleMode}
            className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#6E131E] hover:underline cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {mode === 'signin'
              ? 'Hisobingiz yo‘qmi? Yangi hisob ochish'
              : 'Hisobingiz bormi? Kirish oynasiga o‘tish'}
          </button>
        </div>
      </div>
    </div>
  );
};
