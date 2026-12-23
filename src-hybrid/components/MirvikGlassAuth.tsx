import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Eye, EyeOff, UserRound } from 'lucide-react';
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
          ? 'Google yoki email bilan 1 klikda hisob oching'
          : 'Shaxsiy AI ustozingizga 1 klikda kiring',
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
      ? 'bg-[#0D9488]'
      : pwStrength === 3
        ? 'bg-[#14B8A6]'
        : pwStrength === 2
          ? 'bg-[#FF6B5B]'
          : 'bg-[#FF4D3D]';

  const isEmailMorphing = actionSource === 'email' && status !== 'idle';
  const isGoogleMorphing = actionSource === 'google' && status !== 'idle';

  return (
    <div
      className="relative w-full min-h-[100dvh] flex items-center justify-center px-4 sm:px-6 overflow-x-hidden overflow-y-auto select-none"
      style={{
        paddingTop: 'max(20px, env(safe-area-inset-top))',
        paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
        background:
          'radial-gradient(120% 95% at 50% 0%, #FFFFFF 0%, #FAF8F5 56%, #EEF6F3 100%)',
      }}
    >
      {/* 60-30-10 Tactile 3D Clay & Frosted Glass Accents (Emerald-Teal + Subtle Coral) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center">
        <div
          className="mirvo-ambient-orb-a absolute w-[180px] h-[180px] sm:w-[270px] sm:h-[270px] rounded-full -translate-x-[155px] sm:-translate-x-[255px] -translate-y-[105px] opacity-85"
          style={{
            background:
              'radial-gradient(circle at 30% 26%, #FFFFFF 0%, #99F6E4 34%, #0D9488 78%, #0F5149 100%)',
            boxShadow:
              '0 32px 64px rgba(13, 148, 136, 0.2), inset -12px -16px 28px rgba(15, 41, 34, 0.28), inset 10px 10px 22px rgba(255, 255, 255, 0.72)',
          }}
        />
        <div
          className="mirvo-ambient-orb-b absolute w-[128px] h-[128px] sm:w-[175px] sm:h-[175px] rounded-full translate-x-[150px] sm:translate-x-[245px] translate-y-[125px] opacity-75"
          style={{
            background:
              'radial-gradient(circle at 30% 26%, #FFF1F0 0%, #FDA4AF 36%, #FF4D3D 78%, #B91C1C 100%)',
            boxShadow:
              '0 26px 54px rgba(255, 77, 61, 0.18), inset -10px -14px 24px rgba(127, 29, 29, 0.26), inset 8px 8px 18px rgba(255, 255, 255, 0.7)',
          }}
        />
        <div
          className="hidden sm:block absolute w-[168px] h-[168px] rounded-full translate-x-[215px] -translate-y-[195px]"
          style={{
            border: '20px solid rgba(13, 148, 136, 0.14)',
            boxShadow:
              '0 18px 40px rgba(13, 148, 136, 0.08), inset 0 6px 12px rgba(255, 255, 255, 0.85)',
          }}
        />
      </div>

      {/* Refractive Liquid-Glass Card */}
      <div
        className={`relative z-10 w-full max-w-[416px] rounded-[28px] sm:rounded-[34px] px-5 py-6 sm:px-8 sm:py-8 transition-all duration-500 ease-out ${
          status === 'success' ? 'scale-[0.985]' : 'scale-100'
        }`}
        style={{
          background:
            'linear-gradient(155deg, rgba(255, 255, 255, 0.9) 0%, rgba(255, 255, 255, 0.72) 100%)',
          backdropFilter: 'blur(28px) saturate(165%)',
          WebkitBackdropFilter: 'blur(28px) saturate(165%)',
          border: '1.5px solid rgba(255, 255, 255, 0.94)',
          boxShadow:
            '0 28px 72px rgba(15, 41, 34, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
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
            className={`mt-1.5 text-[13.5px] leading-snug px-1 transition-colors duration-200 ${
              errorUz ? 'text-[#DC2626] font-semibold' : 'text-[#4C6B62] font-medium'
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
            className={`h-[50px] flex items-center justify-center gap-2.5 font-semibold text-[15px] cursor-pointer transition-all duration-400 ease-out active:scale-[0.98] disabled:opacity-60 ${
              !isGoogleMorphing
                ? 'w-full rounded-[999px] bg-white hover:bg-[#F8FEFB] text-[#0F2922] border border-[#D5E8E2] shadow-[0_8px_22px_rgba(15,41,34,0.06)]'
                : status === 'loading'
                  ? 'w-12 rounded-full bg-white border border-[#0D9488] shadow-[0_10px_24px_rgba(13,148,136,0.2)]'
                  : 'w-12 rounded-full bg-[#0D9488] text-white shadow-[0_12px_28px_rgba(13,148,136,0.3)]'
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
                className="w-11 h-11 -mr-1.5 rounded-full flex items-center justify-center text-[#4C6B62] hover:bg-[#E6F6F1]/70 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                {showPassword ? <EyeOff className="w-[18px] h-[18px]" /> : <Eye className="w-[18px] h-[18px]" />}
              </button>
            </div>

            {/* 4-Bar Animated Password Strength Meter (Sign-Up mode ONLY) */}
            {mode === 'signup' && (
              <div className="grid grid-cols-4 gap-1.5 px-2 pt-2">
                {[0, 1, 2, 3].map((idx) => (
                  <span
                    key={idx}
                    className={`h-1 rounded-full transition-all duration-300 ${
                      pwStrength > idx ? strengthBarColor : 'bg-[#DCE8E3]'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>

          {/* 10% Tactile 3D Coral-Red Primary Submit CTA */}
          <div className="pt-1.5 flex justify-center">
            <button
              type="submit"
              disabled={status !== 'idle'}
              className={`mirvo-cta-3d h-[50px] flex items-center justify-center font-bold text-[15.5px] text-white cursor-pointer transition-all duration-400 ease-out active:scale-[0.98] disabled:opacity-60 ${
                !isEmailMorphing
                  ? 'w-full rounded-[999px] hover:brightness-105'
                  : 'w-[50px] rounded-full'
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

        {/* Bottom Zero-Friction Links (Guaranteed >=44px Mobile Touch Targets) */}
        <div className="mt-4 pt-2.5 border-t border-[#0F2922]/8 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleMode}
            className="min-h-[44px] px-1 inline-flex items-center text-[13px] font-bold text-[#0D9488] hover:underline cursor-pointer"
          >
            {mode === 'signin' ? 'Yangi hisob ochish' : 'Kirish oynasi'}
          </button>

          <button
            type="button"
            disabled={status !== 'idle'}
            onClick={handleGuestClick}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-full bg-white hover:bg-[#FAF8F5] border border-[#D5E8E2] text-[13px] font-bold text-[#0F2922] shadow-[0_4px_12px_rgba(15,41,34,0.05)] active:scale-95 transition-all cursor-pointer disabled:opacity-50 shrink-0"
          >
            <UserRound className="w-4 h-4 text-[#0D9488] shrink-0" />
            {actionSource === 'guest' && status !== 'idle' ? 'Kirilmoqda...' : 'Mehmon'}
          </button>
        </div>
      </div>
    </div>
  );
};
