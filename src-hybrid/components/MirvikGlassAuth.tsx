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
type ActiveActionSource = 'google' | 'email' | 'guest' | null;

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
  const [actionSource, setActionSource] = useState<ActiveActionSource>(null);
  const [errorUz, setErrorUz] = useState<string>('');
  const [reactionNonce, setReactionNonce] = useState<number>(1);

  const pwStrength = useMemo(() => computePasswordStrength(password), [password]);

  const { mood, whisperUz }: { mood: MirvikMood; whisperUz: string } = useMemo(() => {
    if (status === 'success') {
      return { mood: 'celebrate', whisperUz: 'Marhamat, shaxsiy o‘quv xonangiz tayyor!' };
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
            ? 'Sizni eslab qolaman va har bir simulyatsiyangizni saqlayman'
            : 'Qaytganingizdan xursandman — darslaringiz o‘z joyida',
      };
    }
    return {
      mood: 'friendly',
      whisperUz:
        mode === 'signup'
          ? '1-klikda Google yoki email bilan shaxsiy hisob oching'
          : 'Google yoki email orqali shaxsiy AI ustozingizga kiring',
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
      setErrorUz('Email va parolni kiriting (yoki tepadagi Google tugmasini bosing).');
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

  const handleGuestClick = async () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setActionSource('guest');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await signInGuestMirvo();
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
      ? 'bg-[#10B981]'
      : pwStrength === 3
        ? 'bg-[#0D9488]'
        : pwStrength === 2
          ? 'bg-[#F59E0B]'
          : 'bg-[#F97316]';

  const isEmailMorphing = actionSource === 'email' && status !== 'idle';
  const isGoogleMorphing = actionSource === 'google' && status !== 'idle';

  return (
    <div
      className="relative w-full min-h-[100dvh] flex items-center justify-center px-3.5 sm:px-4 overflow-x-hidden overflow-y-auto select-none"
      style={{
        paddingTop: 'max(20px, env(safe-area-inset-top))',
        paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
        background:
          'radial-gradient(120% 100% at 50% 0%, #F4FBF7 0%, #EAF6F0 50%, #E2F1EA 100%)',
      }}
    >
      {/* EdTech Cognitive Harmony 3D Spheres: Emerald-Jade (Growth/Focus) + Warm Sunlight Amber (Curiosity) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center">
        <div
          className="mirvo-ambient-orb-a absolute w-[225px] h-[225px] sm:w-[295px] sm:h-[295px] rounded-full -translate-x-[155px] sm:-translate-x-[240px] -translate-y-[90px]"
          style={{
            background:
              'radial-gradient(circle at 32% 28%, #D1FAE5 0%, #34D399 44%, #0D9488 86%, #065F46 100%)',
            boxShadow:
              '0 32px 64px rgba(6, 95, 70, 0.2), inset -12px -16px 28px rgba(6, 78, 59, 0.32), inset 10px 10px 22px rgba(255, 255, 255, 0.65)',
          }}
        />
        <div
          className="mirvo-ambient-orb-b absolute w-[155px] h-[155px] sm:w-[205px] sm:h-[205px] rounded-full translate-x-[150px] sm:translate-x-[235px] translate-y-[110px]"
          style={{
            background:
              'radial-gradient(circle at 30% 28%, #FEF3C7 0%, #FCD34D 45%, #F59E0B 88%, #B45309 100%)',
            boxShadow:
              '0 26px 54px rgba(180, 83, 9, 0.17), inset -10px -14px 24px rgba(146, 64, 14, 0.26), inset 8px 8px 18px rgba(255, 255, 255, 0.65)',
          }}
        />
        <div
          className="absolute w-[84px] h-[84px] rounded-full translate-x-[135px] sm:translate-x-[200px] -translate-y-[190px] opacity-90"
          style={{
            background:
              'radial-gradient(circle at 34% 30%, #FFFFFF 0%, #A7F3D0 52%, #10B981 100%)',
            boxShadow: '0 16px 34px rgba(16, 185, 129, 0.16)',
          }}
        />
      </div>

      {/* Refractive Liquid-Glass Card */}
      <div
        className={`relative z-10 w-full max-w-[412px] rounded-[28px] sm:rounded-[34px] px-5 py-5 sm:px-8 sm:py-8 transition-all duration-500 ease-out ${
          status === 'success' ? 'scale-[0.985]' : 'scale-100'
        }`}
        style={{
          background:
            'linear-gradient(155deg, rgba(255, 255, 255, 0.78) 0%, rgba(244, 251, 247, 0.54) 100%)',
          backdropFilter: 'blur(28px) saturate(165%)',
          WebkitBackdropFilter: 'blur(28px) saturate(165%)',
          border: '1px solid rgba(255, 255, 255, 0.86)',
          boxShadow:
            '0 28px 70px rgba(6, 78, 59, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 -1px 0 rgba(255, 255, 255, 0.4)',
        }}
      >
        {/* Top Interactive 3D Mirvik */}
        <div className="flex flex-col items-center text-center mb-3.5 sm:mb-4">
          <div
            className="relative w-[92px] h-[92px] sm:w-[112px] sm:h-[112px] rounded-[26px] sm:rounded-[30px] flex items-center justify-center mb-2.5 sm:mb-3 transition-transform duration-300"
            style={{
              background:
                'linear-gradient(145deg, rgba(255,255,255,0.92) 0%, rgba(236,253,245,0.65) 100%)',
              border: '1px solid rgba(255,255,255,0.95)',
              boxShadow: '0 12px 28px rgba(13, 148, 136, 0.11)',
            }}
          >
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
                size={98}
              />
            </div>
          </div>

          <h1 className="text-[22px] sm:text-[26px] font-bold tracking-tight text-[#0F2922] leading-tight">
            {mode === 'signup' ? 'Mirvo’ga qo‘shiling' : 'Xush kelibsiz'}
          </h1>
          <p
            className={`mt-1.5 text-[13px] leading-snug px-2 transition-colors duration-200 ${
              errorUz ? 'text-[#C2410C] font-semibold' : 'text-[#47675E] font-medium'
            }`}
          >
            {whisperUz}
          </p>
        </div>

        {/* #1 PRIMARY HERO CTA: 1-Click Google Sign-In with Morphing Feedback */}
        <div className="flex justify-center">
          <button
            type="button"
            disabled={status !== 'idle'}
            onClick={handleGoogleClick}
            className={`h-12 flex items-center justify-center gap-2.5 font-semibold text-[15px] cursor-pointer transition-all duration-400 ease-out active:scale-[0.98] disabled:opacity-60 ${
              !isGoogleMorphing
                ? 'w-full rounded-[999px] bg-white hover:bg-[#F8FEFB] text-[#0F2922] border border-[#D1EADF] shadow-[0_10px_24px_rgba(13,148,136,0.12)]'
                : status === 'loading'
                  ? 'w-12 rounded-full bg-white border border-[#10B981] shadow-[0_10px_24px_rgba(16,185,129,0.22)]'
                  : 'w-12 rounded-full bg-[#10B981] text-white shadow-[0_12px_28px_rgba(16,185,129,0.34)]'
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
              <span className="w-5 h-5 rounded-full border-2 border-[#10B981]/30 border-t-[#0D9488] animate-spin" />
            )}
            {isGoogleMorphing && status === 'success' && (
              <Check className="w-5 h-5 stroke-[3] text-white" />
            )}
          </button>
        </div>

        {/* Clean Divider */}
        <div className="my-3.5 flex items-center gap-3">
          <div className="h-px flex-1 bg-[#0F2922]/10" />
          <span className="text-[11.5px] font-medium text-[#5C7D73]">yoki email orqali</span>
          <div className="h-px flex-1 bg-[#0F2922]/10" />
        </div>

        {/* Liquid-Glass Email/Password Form */}
        <form onSubmit={handleFormSubmit} className="space-y-2.5">
          {mode === 'signup' && (
            <div
              className="rounded-[20px] px-4 py-2 transition-all duration-200"
              style={{
                background: 'rgba(255, 255, 255, 0.74)',
                border:
                  focusedField === 'name'
                    ? '1.5px solid rgba(13, 148, 136, 0.65)'
                    : '1.5px solid rgba(255, 255, 255, 0.88)',
                boxShadow: 'inset 0 1px 2px rgba(6, 78, 59, 0.04)',
              }}
            >
              <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#5F8278]">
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
                className="w-full bg-transparent text-[16px] font-medium text-[#0F2922] placeholder:text-[#96B2AA] focus:outline-none leading-snug"
              />
            </div>
          )}

          {/* Email Pill */}
          <div
            className="rounded-[20px] px-4 py-2 transition-all duration-200"
            style={{
              background: 'rgba(255, 255, 255, 0.74)',
              border:
                focusedField === 'email'
                  ? '1.5px solid rgba(13, 148, 136, 0.65)'
                  : '1.5px solid rgba(255, 255, 255, 0.88)',
              boxShadow: 'inset 0 1px 2px rgba(6, 78, 59, 0.04)',
            }}
          >
            <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#5F8278]">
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
              className="w-full bg-transparent text-[16px] font-medium text-[#0F2922] placeholder:text-[#96B2AA] focus:outline-none leading-snug"
            />
          </div>

          {/* Password Pill + Eye Toggle */}
          <div>
            <div
              className="rounded-[20px] px-4 py-2 flex items-center gap-2 transition-all duration-200"
              style={{
                background: 'rgba(255, 255, 255, 0.74)',
                border:
                  focusedField === 'password'
                    ? '1.5px solid rgba(13, 148, 136, 0.65)'
                    : '1.5px solid rgba(255, 255, 255, 0.88)',
                boxShadow: 'inset 0 1px 2px rgba(6, 78, 59, 0.04)',
              }}
            >
              <div className="flex-1 min-w-0">
                <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#5F8278]">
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
                  className="w-full bg-transparent text-[16px] font-medium text-[#0F2922] placeholder:text-[#96B2AA] focus:outline-none leading-snug"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowPassword((v) => !v);
                  setReactionNonce((n) => n + 1);
                }}
                aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[#4F746A] hover:bg-white/70 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {/* 4-Bar Animated Password Strength Meter */}
            <div className="grid grid-cols-4 gap-1.5 px-2 pt-2">
              {[0, 1, 2, 3].map((idx) => (
                <span
                  key={idx}
                  className={`h-1 rounded-full transition-all duration-300 ${
                    pwStrength > idx ? strengthBarColor : 'bg-white/65'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Morphing Emerald-Jade Submit Button */}
          <div className="pt-1.5 flex justify-center">
            <button
              type="submit"
              disabled={status !== 'idle'}
              className={`h-11.5 py-3 flex items-center justify-center font-semibold text-[15px] text-white cursor-pointer transition-all duration-400 ease-out active:scale-[0.98] disabled:opacity-60 ${
                !isEmailMorphing
                  ? 'w-full rounded-[999px] shadow-[0_12px_28px_rgba(13,148,136,0.28)] hover:brightness-105'
                  : 'w-12 h-12 rounded-full shadow-[0_12px_28px_rgba(16,185,129,0.34)]'
              }`}
              style={{
                background: 'linear-gradient(135deg, #10B981 0%, #0D9488 100%)',
              }}
            >
              {!isEmailMorphing && (mode === 'signup' ? 'Hisob yaratish' : 'Email bilan kirish')}
              {isEmailMorphing && status === 'loading' && (
                <span className="w-5 h-5 rounded-full border-2 border-white/35 border-t-white animate-spin" />
              )}
              {isEmailMorphing && status === 'success' && (
                <Check className="w-5 h-5 stroke-[3] text-white" />
              )}
            </button>
          </div>
        </form>

        {/* Bottom Zero-Friction Links: Mode Switch + Instant Guest Tryout (44px mobile touch height) */}
        <div className="mt-3.5 sm:mt-4 pt-2.5 border-t border-[#0F2922]/8 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleMode}
            className="min-h-[42px] inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0F766E] hover:underline cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
            {mode === 'signin' ? 'Yangi hisob ochish' : 'Kirish oynasi'}
          </button>

          <button
            type="button"
            disabled={status !== 'idle'}
            onClick={handleGuestClick}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/70 hover:bg-white/95 border border-white/90 text-[12px] font-semibold text-[#33544B] active:scale-95 transition-all cursor-pointer disabled:opacity-50 shrink-0"
          >
            <UserRound className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
            {actionSource === 'guest' && status !== 'idle' ? 'Kirilmoqda...' : 'Mehmon'}
          </button>
        </div>
      </div>
    </div>
  );
};
