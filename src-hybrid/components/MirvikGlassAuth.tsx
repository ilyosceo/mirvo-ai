import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Mail } from 'lucide-react';
import type { MirvikMood } from '../types/board';
import {
  formatFirebaseAuthErrorUz,
  isMirvoEmailVerified,
  linkPasswordToGoogleAccountMirvo,
  refreshMirvoEmailVerification,
  sendEmailVerificationMirvo,
  sendPasswordResetMirvo,
  signInWithEmailMirvo,
  signInWithGoogleMirvo,
  signOutMirvo,
} from '../services/firebaseClient';
import { HeroGravityLab } from './HeroGravityLab';
import { MirvikMascot } from './MirvikMascot';

interface MirvikGlassAuthProps {
  onAuthenticated: (user: User) => void;
  pendingVerificationUser?: User | null;
}

type LandingViewMode = 'landing' | 'auth' | 'verify';
type AuthVisualStatus = 'idle' | 'loading' | 'success';
type ActiveActionSource = 'google' | 'email' | 'link' | 'verify' | null;

const LINKABLE_AUTH_ERROR_CODES = new Set([
  'auth/invalid-credential',
  'auth/wrong-password',
  'auth/user-not-found',
  'auth/email-already-in-use',
]);

function computePasswordStrength(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 3) score += 1;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 9 || /[0-9]/.test(pw)) score += 1;
  if (pw.length >= 11 && /[A-Z]/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score += 1;
  return Math.min(4, Math.max(1, score));
}

export const MirvikGlassAuth: React.FC<MirvikGlassAuthProps> = ({
  onAuthenticated,
  pendingVerificationUser = null,
}) => {
  const [view, setView] = useState<LandingViewMode>(pendingVerificationUser ? 'verify' : 'landing');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState<string>('');
  const [email, setEmail] = useState<string>(pendingVerificationUser?.email || '');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [focusedField, setFocusedField] = useState<'name' | 'email' | 'password' | null>(null);
  const [status, setStatus] = useState<AuthVisualStatus>('idle');
  const [actionSource, setActionSource] = useState<ActiveActionSource>(null);
  const [errorUz, setErrorUz] = useState<string>('');
  const [resetNoticeUz, setResetNoticeUz] = useState<string>('');
  const [resetSending, setResetSending] = useState<boolean>(false);
  const [canOfferGoogleLink, setCanOfferGoogleLink] = useState<boolean>(false);
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string>(
    pendingVerificationUser?.email || ''
  );
  const [verifyNoticeUz, setVerifyNoticeUz] = useState<string>('');
  const [resendSending, setResendSending] = useState<boolean>(false);
  const [resendCooldownSec, setResendCooldownSec] = useState<number>(0);
  const [reactionNonce, setReactionNonce] = useState<number>(1);

  const pwStrength = useMemo(() => computePasswordStrength(password), [password]);

  useEffect(() => {
    if (status === 'idle' && pendingVerificationUser && !isMirvoEmailVerified(pendingVerificationUser)) {
      setPendingVerifyEmail(pendingVerificationUser.email || '');
      setView('verify');
    }
  }, [pendingVerificationUser, status]);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const id = window.setInterval(() => {
      setResendCooldownSec((sec) => (sec <= 1 ? 0 : sec - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendCooldownSec]);

  useEffect(() => {
    if (view !== 'verify' || status !== 'idle') return;
    let active = true;
    const trySilentVerify = async () => {
      try {
        const refreshed = await refreshMirvoEmailVerification();
        if (active && refreshed && isMirvoEmailVerified(refreshed)) {
          setActionSource('verify');
          setErrorUz('');
          setVerifyNoticeUz('');
          setStatus('success');
          setReactionNonce((n) => n + 1);
          window.setTimeout(() => {
            onAuthenticated(refreshed);
          }, 520);
        }
      } catch {
        // Ignore silent background checks when offline or unverified
      }
    };
    const onFocus = () => {
      void trySilentVerify();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void trySilentVerify();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [onAuthenticated, status, view]);

  const openAuthView = (targetMode: 'signin' | 'signup') => {
    setErrorUz('');
    setResetNoticeUz('');
    setVerifyNoticeUz('');
    setCanOfferGoogleLink(false);
    setMode(targetMode);
    setView('auth');
    setReactionNonce((n) => n + 1);
  };

  const { mood, whisperUz }: { mood: MirvikMood; whisperUz: string } = useMemo(() => {
    if (status === 'success') {
      return {
        mood: 'celebrate',
        whisperUz:
          actionSource === 'link'
            ? 'Parol ulandi! Endi email+parol bilan ham kiraverasan'
            : 'Tayyor! Shaxsiy o‘quv xonang ochildi',
      };
    }
    if (status === 'loading') {
      return {
        mood: 'thinking',
        whisperUz:
          actionSource === 'link' ? 'Google orqali parol ulanmoqda...' : 'Hisobing ulanmoqda...',
      };
    }
    if (errorUz) {
      return { mood: 'thinking', whisperUz: errorUz };
    }
    if (resetNoticeUz) {
      return { mood: 'friendly', whisperUz: resetNoticeUz };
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
  }, [actionSource, errorUz, focusedField, mode, resetNoticeUz, showPassword, status]);

  const completeWithMorph = (user: User) => {
    setErrorUz('');
    setResetNoticeUz('');
    setCanOfferGoogleLink(false);
    setStatus('success');
    setReactionNonce((n) => n + 1);
    window.setTimeout(() => {
      onAuthenticated(user);
    }, 520);
  };

  const handleGoogleClick = async () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setResetNoticeUz('');
    setCanOfferGoogleLink(false);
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
      setResetNoticeUz('');
      setCanOfferGoogleLink(false);
      setReactionNonce((n) => n + 1);
      return;
    }
    if (password.length < 6) {
      setErrorUz('Parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
      setResetNoticeUz('');
      setCanOfferGoogleLink(false);
      setReactionNonce((n) => n + 1);
      return;
    }

    setErrorUz('');
    setResetNoticeUz('');
    setCanOfferGoogleLink(false);
    setActionSource('email');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await signInWithEmailMirvo(mode, cleanEmail, password, displayName);
      if (!isMirvoEmailVerified(user)) {
        setStatus('idle');
        setActionSource(null);
        setErrorUz('');
        setResetNoticeUz('');
        setVerifyNoticeUz('');
        setCanOfferGoogleLink(false);
        setPendingVerifyEmail(user.email || cleanEmail);
        setResendCooldownSec(mode === 'signup' ? 60 : 0);
        setView('verify');
        setReactionNonce((n) => n + 1);
        return;
      }
      completeWithMorph(user);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      setStatus('idle');
      setActionSource(null);
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setCanOfferGoogleLink(
        LINKABLE_AUTH_ERROR_CODES.has(code) && cleanEmail.includes('@') && password.length >= 6
      );
      setReactionNonce((n) => n + 1);
    }
  };

  const handleLinkPasswordToGoogle = async () => {
    if (status !== 'idle') return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorUz('Avval email manzilingni kirit.');
      setReactionNonce((n) => n + 1);
      return;
    }
    if (password.length < 6) {
      setErrorUz('Ulash uchun parol kamida 6 ta belgidan iborat bo‘lishi kerak.');
      setReactionNonce((n) => n + 1);
      return;
    }

    setErrorUz('');
    setResetNoticeUz('');
    setActionSource('link');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const user = await linkPasswordToGoogleAccountMirvo(password, cleanEmail);
      completeWithMorph(user);
    } catch (err) {
      setStatus('idle');
      setActionSource(null);
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setCanOfferGoogleLink(true);
      setReactionNonce((n) => n + 1);
    }
  };

  const handlePasswordReset = async () => {
    if (status !== 'idle' || resetSending) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorUz('Avval email manzilingni kirit, keyin "Parolni unutdingmi?" ni bos.');
      setResetNoticeUz('');
      setReactionNonce((n) => n + 1);
      return;
    }

    setErrorUz('');
    setResetNoticeUz('');
    setResetSending(true);
    try {
      await sendPasswordResetMirvo(cleanEmail);
      setResetNoticeUz(
        'Parolni tiklash havolasi emailingga yuborildi (Spam papkasini ham tekshir).'
      );
      setReactionNonce((n) => n + 1);
    } catch (err) {
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setReactionNonce((n) => n + 1);
    } finally {
      setResetSending(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setVerifyNoticeUz('');
    setActionSource('verify');
    setStatus('loading');
    setReactionNonce((n) => n + 1);
    try {
      const refreshed = await refreshMirvoEmailVerification();
      if (refreshed && isMirvoEmailVerified(refreshed)) {
        completeWithMorph(refreshed);
        return;
      }
      setStatus('idle');
      setActionSource(null);
      setErrorUz('Hali tasdiqlanmagan. Pochtandagi havolani bosib, yana urinib ko‘r.');
      setReactionNonce((n) => n + 1);
    } catch (err) {
      setStatus('idle');
      setActionSource(null);
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setReactionNonce((n) => n + 1);
    }
  };

  const handleResendVerification = async () => {
    if (status !== 'idle' || resendSending || resendCooldownSec > 0) return;
    setErrorUz('');
    setVerifyNoticeUz('');
    setResendSending(true);
    try {
      await sendEmailVerificationMirvo(pendingVerificationUser);
      setVerifyNoticeUz('Yangi tasdiqlash havolasi yuborildi (Spam papkasini ham tekshir).');
      setResendCooldownSec(60);
      setReactionNonce((n) => n + 1);
    } catch (err) {
      setErrorUz(formatFirebaseAuthErrorUz(err));
      setReactionNonce((n) => n + 1);
    } finally {
      setResendSending(false);
    }
  };

  const handleSwitchAccountFromVerify = async () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setVerifyNoticeUz('');
    setResetNoticeUz('');
    setCanOfferGoogleLink(false);
    await signOutMirvo().catch(() => {});
    setPendingVerifyEmail('');
    setPassword('');
    setMode('signin');
    setView('auth');
    setReactionNonce((n) => n + 1);
  };

  const toggleMode = () => {
    if (status !== 'idle') return;
    setErrorUz('');
    setResetNoticeUz('');
    setVerifyNoticeUz('');
    setCanOfferGoogleLink(false);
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
  const isLinkMorphing = actionSource === 'link' && status !== 'idle';
  const isVerifyMorphing = actionSource === 'verify' && status !== 'idle';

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

            {/* Real Playable 60-120 FPS Galileo Gravity Lab (Interactive without login) */}
            <section aria-label="Galiley erkin tushish tajribasi">
              <HeroGravityLab />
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
  // VIEW 2: EMAIL VERIFICATION GATE (EMAIL + PASSWORD SIGN-UPS ONLY)
  // =========================================================================
  if (view === 'verify') {
    const verifyMood: MirvikMood =
      status === 'success' ? 'celebrate' : status === 'loading' || errorUz ? 'thinking' : 'friendly';
    const targetEmailLabel = pendingVerifyEmail || email.trim() || 'emailing';

    return (
      <div
        className="w-full min-h-[100dvh] flex flex-col bg-[#F8FAFC] text-[#0F172A] overflow-x-hidden"
        style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
      >
        <header
          className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between"
          style={{ paddingTop: 'max(10px, env(safe-area-inset-top))' }}
        >
          <button
            type="button"
            onClick={() => void handleSwitchAccountFromVerify()}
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
            className={`w-full max-w-[408px] rounded-[16px] px-6 py-7 sm:px-8 sm:py-8 bg-white border border-[#E2E8F0] transition-transform duration-300 ${
              status === 'success' ? 'scale-[0.985]' : 'scale-100'
            }`}
          >
            <div className="flex flex-col items-center text-center mb-6">
              <div className="mb-2">
                <MirvikMascot
                  mood={verifyMood}
                  reactionNonce={reactionNonce}
                  isSpeaking={false}
                  mouthLevel={0}
                  size={84}
                />
              </div>

              <h1 className="text-[22px] sm:text-[24px] font-extrabold tracking-[-0.025em] text-[#0F172A] leading-tight">
                Emailingni tasdiqla
              </h1>

              <p className="mt-2 text-[14px] leading-relaxed text-[#475569] font-medium">
                Tasdiqlash havolasi{' '}
                <span className="font-bold text-[#0F172A] break-all">{targetEmailLabel}</span>{' '}
                manziliga yuborildi. Pochtani (va Spam papkasini) ochib havolani bos.
              </p>

              {errorUz && (
                <p className="mt-3 text-[13.5px] leading-snug text-[#DC2626] font-semibold">
                  {errorUz}
                </p>
              )}

              {!errorUz && verifyNoticeUz && (
                <p className="mt-3 text-[13.5px] leading-snug text-[#059669] font-semibold">
                  {verifyNoticeUz}
                </p>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={status !== 'idle'}
                  onClick={() => void handleCheckEmailVerified()}
                  className={`min-h-[48px] flex items-center justify-center font-bold text-[15px] text-white bg-[#2563EB] hover:bg-[#1D4ED8] cursor-pointer transition-all duration-300 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                    !isVerifyMorphing ? 'w-full rounded-[12px]' : 'w-12 rounded-full'
                  }`}
                >
                  {!isVerifyMorphing && 'Tasdiqladim, kirish'}
                  {isVerifyMorphing && status === 'loading' && (
                    <span className="w-5 h-5 rounded-full border-2 border-white/35 border-t-white animate-spin" />
                  )}
                  {isVerifyMorphing && status === 'success' && (
                    <Check className="w-5 h-5 stroke-[3] text-white" />
                  )}
                </button>
              </div>

              <button
                type="button"
                disabled={status !== 'idle' || resendSending || resendCooldownSec > 0}
                onClick={() => void handleResendVerification()}
                className="min-h-[46px] w-full rounded-[12px] bg-white hover:bg-[#F8FAFC] text-[#0F172A] border border-[#CBD5E1] hover:border-[#94A3B8] text-[14px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <Mail className="w-4 h-4 text-[#475569]" aria-hidden="true" />
                <span>
                  {resendSending
                    ? 'Yuborilmoqda...'
                    : resendCooldownSec > 0
                      ? `Qayta yuborish (${resendCooldownSec}s)`
                      : 'Xatni qayta yuborish'}
                </span>
              </button>
            </div>

            <div className="mt-5 pt-4 border-t border-[#F1F5F9] flex items-center justify-center">
              <button
                type="button"
                disabled={status !== 'idle'}
                onClick={() => void handleSwitchAccountFromVerify()}
                className="min-h-[44px] px-2 inline-flex items-center text-[13.5px] font-bold text-[#2563EB] hover:text-[#1D4ED8] hover:underline cursor-pointer disabled:opacity-50"
              >
                Boshqa email bilan kirish
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // =========================================================================
  // VIEW 3: DEDICATED DISTRACTION-FREE SIGN-IN / SIGN-UP SCREEN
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
                errorUz
                  ? 'text-[#DC2626] font-semibold'
                  : resetNoticeUz
                    ? 'text-[#059669] font-semibold'
                    : 'text-[#64748B] font-medium'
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
                  if (resetNoticeUz) setResetNoticeUz('');
                  if (canOfferGoogleLink) setCanOfferGoogleLink(false);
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
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="mirvo-auth-password"
                  className="block text-[12.5px] font-semibold text-[#334155]"
                >
                  Parol
                </label>
                {mode === 'signin' && (
                  <button
                    type="button"
                    disabled={status !== 'idle' || resetSending}
                    onClick={handlePasswordReset}
                    className="py-1 -my-1 px-1 -mr-1 text-[12.5px] font-semibold text-[#2563EB] hover:text-[#1D4ED8] hover:underline disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {resetSending ? 'Yuborilmoqda...' : 'Parolni unutdingmi?'}
                  </button>
                )}
              </div>
              <div className="relative flex items-center">
                <input
                  id="mirvo-auth-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorUz) setErrorUz('');
                    if (resetNoticeUz) setResetNoticeUz('');
                    if (canOfferGoogleLink) setCanOfferGoogleLink(false);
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

            {canOfferGoogleLink && (
              <div className="pt-1 space-y-1.5">
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={status !== 'idle'}
                    onClick={handleLinkPasswordToGoogle}
                    className={`min-h-[46px] flex items-center justify-center gap-2 font-bold text-[13.5px] cursor-pointer transition-all duration-300 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                      !isLinkMorphing
                        ? 'w-full px-3.5 rounded-[12px] border border-[#2563EB]/35 bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8]'
                        : status === 'loading'
                          ? 'w-12 rounded-full bg-[#EFF6FF] border border-[#2563EB]'
                          : 'w-12 rounded-full bg-[#2563EB] text-white'
                    }`}
                  >
                    {!isLinkMorphing && (
                      <>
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
                        <span>Shu parolni Google hisobimga ulash</span>
                      </>
                    )}
                    {isLinkMorphing && status === 'loading' && (
                      <span className="w-5 h-5 rounded-full border-2 border-[#3B82F6]/30 border-t-[#2563EB] animate-spin" />
                    )}
                    {isLinkMorphing && status === 'success' && (
                      <Check className="w-5 h-5 stroke-[3] text-white" />
                    )}
                  </button>
                </div>
                <p className="text-[11.5px] leading-snug text-[#64748B] text-center">
                  1 marta Google orqali tasdiqlaysan — keyin ham Google, ham shu parol bilan
                  kiraverasan.
                </p>
              </div>
            )}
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
