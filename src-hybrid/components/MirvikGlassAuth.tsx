import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { ArrowLeft, ArrowUp, Check, Eye, EyeOff, Mail, RotateCcw } from 'lucide-react';
import type { MirvoBundleManifest, ParamMap } from '../mirvo-runtime/protocol';
import { injectMirvoRuntimeSdk } from '../mirvo-runtime/runtimeSdkInline';
import { VisualHostController } from '../mirvo-runtime/VisualHostController';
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
import { MirvikMascot } from './MirvikMascot';

interface MirvikGlassAuthProps {
  onAuthenticated: (user: User, initialTopic?: string) => void;
  pendingVerificationUser?: User | null;
}

type LandingViewMode = 'landing' | 'demo' | 'auth' | 'verify';
type AuthVisualStatus = 'idle' | 'loading' | 'success';
type ActiveActionSource = 'google' | 'email' | 'link' | 'verify' | null;

interface PrebuiltDemoBundle {
  slug: string;
  shortTitle: string;
  topic: string;
  userContext: string;
  title: string;
  manifest: MirvoBundleManifest;
  html: string;
}

const LINKABLE_AUTH_ERROR_CODES = new Set([
  'auth/invalid-credential',
  'auth/wrong-password',
  'auth/user-not-found',
  'auth/email-already-in-use',
]);

const QUICK_LANDING_DEMOS = [
  { slug: 'hosila-integral', label: 'Hosila va integral' },
  { slug: 'arximed-kuchi', label: 'Arximed kuchi' },
  { slug: 'galiley-erkin-tushish', label: 'Galiley: temir vs pat' },
  { slug: 'trigonometriya-sodda', label: 'Trigonometriya' },
] as const;

function computePasswordStrength(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 3) score += 1;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 9 || /[0-9]/.test(pw)) score += 1;
  if (pw.length >= 11 && /[A-Z]/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score += 1;
  return Math.min(4, Math.max(1, score));
}

function isBinaryParam(spec: { min: number; max: number; step: number }): boolean {
  return spec.min === 0 && spec.max === 1 && spec.step === 1;
}

export const MirvikGlassAuth: React.FC<MirvikGlassAuthProps> = ({
  onAuthenticated,
  pendingVerificationUser = null,
}) => {
  const [view, setView] = useState<LandingViewMode>(pendingVerificationUser ? 'verify' : 'landing');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [landingTopic, setLandingTopic] = useState<string>('');
  const [pendingTopic, setPendingTopic] = useState<string>('');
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

  // Instant 0-second Helium 4 Medium Demo Viewer State
  const [activeDemo, setActiveDemo] = useState<PrebuiltDemoBundle | null>(null);
  const [demoSrcDoc, setDemoSrcDoc] = useState<string>('');
  const [demoLoadingSlug, setDemoLoadingSlug] = useState<string | null>(null);
  const [demoStepId, setDemoStepId] = useState<string>('');
  const [demoParams, setDemoParams] = useState<ParamMap>({});
  const demoIframeRef = useRef<HTMLIFrameElement | null>(null);
  const demoControllerRef = useRef<VisualHostController | null>(null);
  const demoCacheRef = useRef<Map<string, PrebuiltDemoBundle>>(new Map());

  const pwStrength = useMemo(() => computePasswordStrength(password), [password]);

  const disposeDemoController = useCallback(() => {
    if (demoControllerRef.current) {
      demoControllerRef.current.destroy();
      demoControllerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => disposeDemoController();
  }, [disposeDemoController]);

  useEffect(() => {
    if (
      status === 'idle' &&
      pendingVerificationUser &&
      !isMirvoEmailVerified(pendingVerificationUser)
    ) {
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
            onAuthenticated(refreshed, pendingTopic || undefined);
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
  }, [onAuthenticated, pendingTopic, status, view]);

  const openAuthView = (targetMode: 'signin' | 'signup', carriedTopic?: string) => {
    disposeDemoController();
    const cleanTopic = carriedTopic !== undefined ? carriedTopic.trim() : pendingTopic;
    if (carriedTopic !== undefined) {
      setPendingTopic(cleanTopic);
    }
    setErrorUz('');
    setResetNoticeUz('');
    setVerifyNoticeUz('');
    setCanOfferGoogleLink(false);
    setMode(targetMode);
    setView('auth');
    setReactionNonce((n) => n + 1);
  };

  const openPrebuiltDemo = async (slug: string, fallbackLabel: string) => {
    if (demoLoadingSlug) return;
    setDemoLoadingSlug(slug);
    try {
      let bundle = demoCacheRef.current.get(slug);
      if (!bundle) {
        const resp = await fetch(`/demos/${slug}.json`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        bundle = (await resp.json()) as PrebuiltDemoBundle;
        demoCacheRef.current.set(slug, bundle);
      }

      disposeDemoController();
      const firstStep = bundle.manifest.steps?.[0];
      const initialParams: ParamMap = {};
      for (const [k, spec] of Object.entries(bundle.manifest.params || {})) {
        initialParams[k] = spec.default;
      }
      if (firstStep?.params) {
        Object.assign(initialParams, firstStep.params);
      }

      setActiveDemo(bundle);
      setDemoStepId(firstStep?.id || '');
      setDemoParams(initialParams);
      setDemoSrcDoc(injectMirvoRuntimeSdk(bundle.html, bundle.manifest));
      setView('demo');
    } catch {
      openAuthView('signup', fallbackLabel);
    } finally {
      setDemoLoadingSlug(null);
    }
  };

  const handleDemoIframeLoad = useCallback(() => {
    const iframe = demoIframeRef.current;
    if (!iframe) return;
    disposeDemoController();

    const ctrl = new VisualHostController();
    demoControllerRef.current = ctrl;

    ctrl.onEvent((ev) => {
      if (ev.type === 'paramChanged') {
        setDemoParams({ ...ev.params });
      } else if (ev.type === 'stepEntered') {
        setDemoStepId(ev.stepId);
        setDemoParams({ ...ev.state.params });
      } else if (ev.type === 'ready') {
        setDemoStepId(ev.state.stepId);
        setDemoParams({ ...ev.state.params });
      }
    });

    void ctrl
      .connectToIframe(iframe)
      .then(async (initialState) => {
        if (demoControllerRef.current !== ctrl) return;
        setDemoStepId(initialState.stepId);
        setDemoParams({ ...initialState.params });
        await ctrl.setMode('interact');
      })
      .catch(() => {
        // Keep the rendered Helium SVG visible even if handshake takes longer
      });
  }, [disposeDemoController]);

  const handleDemoParamChange = (key: string, value: number) => {
    setDemoParams((prev) => ({ ...prev, [key]: value }));
    void demoControllerRef.current?.setParams({ [key]: value }, 'snap');
  };

  const handleDemoStepClick = (stepId: string, stepParams?: ParamMap) => {
    setDemoStepId(stepId);
    if (stepParams) {
      setDemoParams((prev) => ({ ...prev, ...stepParams }));
    }
    void demoControllerRef.current?.goto(stepId, { transition: 'animate' });
  };

  const handleDemoReset = () => {
    if (!activeDemo) return;
    const firstStep = activeDemo.manifest.steps?.[0];
    const defaults: ParamMap = {};
    for (const [k, spec] of Object.entries(activeDemo.manifest.params || {})) {
      defaults[k] = spec.default;
    }
    if (firstStep?.params) {
      Object.assign(defaults, firstStep.params);
    }
    setDemoStepId(firstStep?.id || '');
    setDemoParams(defaults);
    void demoControllerRef.current?.reset();
  };

  const handleLandingSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = landingTopic.trim();
    openAuthView('signup', clean);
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
    if (pendingTopic) {
      return {
        mood: 'eureka',
        whisperUz: `«${pendingTopic.slice(0, 42)}» mavzusini Mirvik bilan boshlash uchun kir`,
      };
    }
    return {
      mood: 'friendly',
      whisperUz:
        mode === 'signup'
          ? 'Hisob och va istalgan mavzuda simulyatsiya yarat'
          : 'Shaxsiy o‘quv xonangga kir',
    };
  }, [actionSource, errorUz, focusedField, mode, pendingTopic, resetNoticeUz, showPassword, status]);

  const completeWithMorph = (user: User) => {
    setErrorUz('');
    setResetNoticeUz('');
    setCanOfferGoogleLink(false);
    setStatus('success');
    setReactionNonce((n) => n + 1);
    window.setTimeout(() => {
      onAuthenticated(user, pendingTopic || undefined);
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
  // VIEW 1: SERENE WARM-CREAM AI PROMPT LANDING PAGE (DESKTOP & MOBILE)
  // Single "Boshlash" button on right, 4 instant Helium 4 Medium demo pills below.
  // =========================================================================
  if (view === 'landing') {
    return (
      <div
        className="w-full min-h-[100dvh] flex flex-col bg-[#FAF8F5] text-[#18181B] overflow-x-hidden"
        style={{ paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}
      >
        {/* Minimal Serene Top Bar (Single "Boshlash" button only) */}
        <header
          className="w-full border-b border-[#ECE8E0] bg-[#FAF8F5]/90 backdrop-blur-md sticky top-0 z-30"
          style={{ paddingTop: 'max(6px, env(safe-area-inset-top))' }}
        >
          <div className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
            <a
              href="https://mirvo.uz/"
              className="flex items-center gap-2 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded-lg"
            >
              <img src="/icon.svg?v=5" alt="Mirvo" className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
              <span className="text-[19px] sm:text-[20px] font-extrabold tracking-[-0.025em] text-[#18181B]">
                Mirvo
              </span>
            </a>

            <button
              type="button"
              onClick={() => openAuthView('signin', '')}
              className="min-h-[40px] sm:min-h-[42px] px-4 sm:px-5 rounded-full bg-[#1E3A8A] hover:bg-[#172554] text-white text-[14px] font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              Boshlash
            </button>
          </div>
        </header>

        {/* Centered Calm Editorial Stage */}
        <main className="flex-1 w-full max-w-[740px] mx-auto px-4 sm:px-6 flex flex-col items-center justify-center py-8 sm:py-12">
          <div className="mirvo-idle-breathe mb-3 sm:mb-4">
            <div className="sm:hidden">
              <MirvikMascot
                mood={landingTopic.trim() ? 'eureka' : 'friendly'}
                reactionNonce={reactionNonce}
                isSpeaking={false}
                mouthLevel={0}
                size={96}
              />
            </div>
            <div className="hidden sm:block">
              <MirvikMascot
                mood={landingTopic.trim() ? 'eureka' : 'friendly'}
                reactionNonce={reactionNonce}
                isSpeaking={false}
                mouthLevel={0}
                size={112}
              />
            </div>
          </div>

          <h1
            className="text-center font-extrabold text-[#18181B] tracking-[-0.03em] leading-[1.12] text-balance"
            style={{ fontSize: 'clamp(1.75rem, 3.6vw, 2.75rem)' }}
          >
            Bugun nimani jonli tushunamiz?
          </h1>

          {/* Tactile Pure-White Prompt Composer */}
          <form onSubmit={handleLandingSubmit} className="mt-6 sm:mt-7 w-full max-w-[620px]">
            <div className="w-full rounded-[22px] sm:rounded-[24px] bg-white border border-[#E7E3DB] focus-within:border-[#2563EB]/55 focus-within:ring-4 focus-within:ring-[#2563EB]/[0.08] shadow-[0_12px_32px_-12px_rgba(24,24,27,0.09),0_2px_6px_rgba(24,24,27,0.03)] px-4 sm:px-5 pt-4 pb-3 flex flex-col justify-between min-h-[124px] sm:min-h-[132px] transition-all">
              <label htmlFor="mirvo-landing-topic" className="sr-only">
                Mavzuni yozing
              </label>
              <textarea
                id="mirvo-landing-topic"
                rows={2}
                value={landingTopic}
                onChange={(e) => setLandingTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleLandingSubmit();
                  }
                }}
                placeholder="Mavzuni yozing — masalan, hosila va integral yoki Arximed kuchi..."
                className="w-full bg-transparent text-[15.5px] sm:text-[16px] leading-[1.55] text-[#18181B] placeholder:text-[#9CA3AF] font-normal resize-none focus:outline-none"
              />

              <div className="pt-2 flex items-center justify-end">
                <button
                  type="submit"
                  aria-label="Mavzuni boshlash"
                  className="w-10 h-10 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white flex items-center justify-center shadow-[0_4px_12px_rgba(37,99,235,0.34)] active:scale-95 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                >
                  <ArrowUp className="w-[18px] h-[18px] stroke-[2.5]" aria-hidden="true" />
                </button>
              </div>
            </div>
          </form>

          {/* 4 Instant Pre-Built Helium 4 Medium Simulation Pills */}
          <div
            aria-label="Tayyor jonli simulyatsiyalar"
            className="mt-4 sm:mt-5 w-full max-w-[368px] sm:max-w-none flex flex-wrap items-center justify-center gap-2 sm:gap-2.5"
          >
            {QUICK_LANDING_DEMOS.map((item) => {
              const isBusy = demoLoadingSlug === item.slug;
              return (
                <button
                  key={item.slug}
                  type="button"
                  disabled={Boolean(demoLoadingSlug)}
                  onClick={() => void openPrebuiltDemo(item.slug, item.label)}
                  className="min-h-[40px] sm:min-h-[38px] px-4 rounded-full bg-white/90 hover:bg-white border border-[#E6E2DA] hover:border-[#BFDBFE] text-[13px] sm:text-[13.5px] font-medium text-[#3F3F46] hover:text-[#1D4ED8] shadow-[0_1px_2px_rgba(24,24,27,0.03)] transition-all cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                >
                  {isBusy ? 'Ochilmoqda...' : item.label}
                </button>
              );
            })}
          </div>
        </main>

        {/* Quiet Grounded Footer */}
        <footer className="w-full border-t border-[#ECE8E0] mt-auto">
          <div className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[12.5px] text-[#71717A] text-center sm:text-left">
            <span>
              Mirvo — fizika va matematika uchun jonli AI simulyatsiyalar · © 2027 mirvo.uz
            </span>
            <div className="flex items-center gap-5 font-medium shrink-0">
              <a href="/privacy.html" className="hover:text-[#18181B] transition-colors">
                Maxfiylik siyosati
              </a>
              <a href="/terms.html" className="hover:text-[#18181B] transition-colors">
                Foydalanish shartlari
              </a>
            </div>
          </div>
        </footer>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: INSTANT 0-SECOND HELIUM 4 MEDIUM INTERACTIVE DEMO STAGE (DESKTOP & MOBILE)
  // =========================================================================
  if (view === 'demo' && activeDemo) {
    const paramEntries = Object.entries(activeDemo.manifest.params || {});
    const steps = activeDemo.manifest.steps || [];

    return (
      <div
        className="w-full h-[100dvh] max-h-[100dvh] flex flex-col bg-[#FAF8F5] text-[#18181B] overflow-hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {/* Clean Demo Top Bar: Back + Title | Reset + Single Boshlash CTA */}
        <header
          className="shrink-0 w-full border-b border-[#ECE8E0] bg-[#FAF8F5]/95 backdrop-blur-md z-30"
          style={{ paddingTop: 'max(6px, env(safe-area-inset-top))' }}
        >
          <div className="w-full max-w-[1280px] mx-auto px-3 sm:px-6 h-13 sm:h-15 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  disposeDemoController();
                  setView('landing');
                }}
                aria-label="Orqaga"
                className="min-h-[40px] min-w-[40px] px-2.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[13.5px] font-bold text-[#3F3F46] hover:text-[#18181B] hover:bg-[#EFECE6]/80 transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-[18px] h-[18px]" aria-hidden="true" />
                <span className="hidden sm:inline">Orqaga</span>
              </button>

              <h1 className="text-[14.5px] sm:text-[16px] font-extrabold text-[#18181B] tracking-[-0.02em] truncate">
                {activeDemo.title}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDemoReset}
                aria-label="Qayta boshlash"
                title="Qayta boshlash"
                className="w-9 h-9 rounded-full bg-white border border-[#E6E2DA] hover:border-[#CBD5E1] text-[#52525B] hover:text-[#18181B] flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => openAuthView('signup', activeDemo.topic)}
                className="min-h-[38px] sm:min-h-[40px] px-4 sm:px-5 rounded-full bg-[#1E3A8A] hover:bg-[#172554] text-white text-[13.5px] font-bold transition-colors cursor-pointer"
              >
                Boshlash
              </button>
            </div>
          </div>
        </header>

        {/* Full-Bleed Responsive Helium 4 Medium Interactive Canvas */}
        <section className="flex-1 min-h-0 w-full relative bg-[#FAF8F5] overflow-hidden">
          <iframe
            key={activeDemo.slug}
            ref={demoIframeRef}
            title={activeDemo.title}
            sandbox="allow-scripts"
            srcDoc={demoSrcDoc}
            onLoad={handleDemoIframeLoad}
            className="w-full h-full border-0 block bg-[#FAF8F5]"
          />
        </section>

        {/* Desktop & Mobile Adaptive Interactive Controls Dock (2-Way Synced with Helium Runtime) */}
        <footer className="shrink-0 w-full border-t border-[#ECE8E0] bg-white/95 backdrop-blur-md">
          <div className="w-full max-w-[1160px] mx-auto px-3 sm:px-6 py-2.5 sm:py-3 space-y-2.5">
            {/* Step Switcher Pills (Scrollable single strip on Mobile, centered on Desktop) */}
            {steps.length > 0 && (
              <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center sm:justify-center gap-1.5 sm:gap-2 overflow-x-auto mirvo-no-scrollbar">
                {steps.map((st) => {
                  const active = demoStepId === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => handleDemoStepClick(st.id, st.params)}
                      className={`min-h-[34px] px-3 rounded-full text-[12px] sm:text-[12.5px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-[#FAF8F5] text-[#3F3F46] border border-[#E7E3DB] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
                      }`}
                    >
                      {st.titleUz}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 2-Way Live Parameter Sliders & Toggles (Thumb-Friendly on Mobile, Neat Row on Desktop) */}
            {paramEntries.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-4 items-center">
                {paramEntries.map(([key, spec]) => {
                  const rawVal = demoParams[key] ?? spec.default;
                  if (isBinaryParam(spec)) {
                    const isOn = Number(rawVal) >= 0.5;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-[12px] bg-[#FAF8F5] border border-[#ECE8E0]"
                      >
                        <span className="text-[12.5px] font-bold text-[#3F3F46] truncate">
                          {spec.labelUz}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isOn}
                          onClick={() => handleDemoParamChange(key, isOn ? 0 : 1)}
                          className={`min-h-[32px] px-3 rounded-full text-[12px] font-bold transition-colors cursor-pointer shrink-0 ${
                            isOn
                              ? 'bg-[#2563EB] text-white'
                              : 'bg-white text-[#52525B] border border-[#DDD8CE]'
                          }`}
                        >
                          {isOn ? 'Yoqilgan' : 'O‘chiq'}
                        </button>
                      </div>
                    );
                  }

                  const displayVal = Number.isInteger(spec.step)
                    ? String(Math.round(Number(rawVal)))
                    : Number(rawVal).toFixed(1);

                  return (
                    <div
                      key={key}
                      className="px-3 py-1.5 rounded-[12px] bg-[#FAF8F5] border border-[#ECE8E0]"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label
                          htmlFor={`demo-param-${key}`}
                          className="text-[12px] font-bold text-[#3F3F46] truncate"
                        >
                          {spec.labelUz}
                        </label>
                        <span
                          className="text-[12px] font-bold text-[#2563EB] tabular-nums shrink-0"
                          style={{ fontFamily: "'IBM Plex Mono', monospace" }}
                        >
                          {displayVal}
                          {spec.unit ? ` ${spec.unit}` : ''}
                        </span>
                      </div>
                      <input
                        id={`demo-param-${key}`}
                        type="range"
                        min={spec.min}
                        max={spec.max}
                        step={spec.step}
                        value={Number(rawVal)}
                        onChange={(e) => handleDemoParamChange(key, Number(e.target.value))}
                        className="w-full h-2 accent-[#2563EB] cursor-pointer"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </footer>
      </div>
    );
  }

  // =========================================================================
  // VIEW 3: EMAIL VERIFICATION GATE (EMAIL + PASSWORD SIGN-UPS ONLY)
  // =========================================================================
  if (view === 'verify') {
    const verifyMood: MirvikMood =
      status === 'success' ? 'celebrate' : status === 'loading' || errorUz ? 'thinking' : 'friendly';
    const targetEmailLabel = pendingVerifyEmail || email.trim() || 'emailing';

    return (
      <div
        className="w-full min-h-[100dvh] flex flex-col bg-[#FAF8F5] text-[#18181B] overflow-x-hidden"
        style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
      >
        <header
          className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between"
          style={{ paddingTop: 'max(8px, env(safe-area-inset-top))' }}
        >
          <button
            type="button"
            onClick={() => void handleSwitchAccountFromVerify()}
            className="min-h-[44px] px-3 -ml-3 rounded-full inline-flex items-center gap-2 text-[14px] font-bold text-[#52525B] hover:text-[#18181B] hover:bg-[#EFECE6]/75 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-[18px] h-[18px]" aria-hidden="true" />
            <span>Orqaga</span>
          </button>

          <div className="flex items-center gap-2">
            <img src="/icon.svg?v=5" alt="Mirvo" className="w-7 h-7 shrink-0" />
            <span className="text-[18px] font-extrabold tracking-[-0.025em] text-[#18181B]">
              Mirvo
            </span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6">
          <div
            className={`w-full max-w-[408px] rounded-[20px] px-6 py-7 sm:px-8 sm:py-8 bg-white border border-[#E7E3DB] shadow-[0_12px_32px_-14px_rgba(24,24,27,0.08)] transition-transform duration-300 ${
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

              <h1 className="text-[22px] sm:text-[24px] font-extrabold tracking-[-0.025em] text-[#18181B] leading-tight">
                Emailingni tasdiqla
              </h1>

              <p className="mt-2 text-[14px] leading-relaxed text-[#52525B] font-medium">
                Tasdiqlash havolasi{' '}
                <span className="font-bold text-[#18181B] break-all">{targetEmailLabel}</span>{' '}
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
                className="min-h-[46px] w-full rounded-[12px] bg-white hover:bg-[#FAF8F5] text-[#18181B] border border-[#DDD8CE] hover:border-[#A1A1AA] text-[14px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <Mail className="w-4 h-4 text-[#52525B]" aria-hidden="true" />
                <span>
                  {resendSending
                    ? 'Yuborilmoqda...'
                    : resendCooldownSec > 0
                      ? `Qayta yuborish (${resendCooldownSec}s)`
                      : 'Xatni qayta yuborish'}
                </span>
              </button>
            </div>

            <div className="mt-5 pt-4 border-t border-[#F1EFEA] flex items-center justify-center">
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
  // VIEW 4: DEDICATED DISTRACTION-FREE SIGN-IN / SIGN-UP SCREEN
  // =========================================================================
  return (
    <div
      className="w-full min-h-[100dvh] flex flex-col bg-[#FAF8F5] text-[#18181B] overflow-x-hidden"
      style={{ paddingBottom: 'max(20px, env(safe-area-inset-bottom))' }}
    >
      <header
        className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between"
        style={{ paddingTop: 'max(8px, env(safe-area-inset-top))' }}
      >
        <button
          type="button"
          onClick={() => {
            if (status === 'idle') setView('landing');
          }}
          className="min-h-[44px] px-3 -ml-3 rounded-full inline-flex items-center gap-2 text-[14px] font-bold text-[#52525B] hover:text-[#18181B] hover:bg-[#EFECE6]/75 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-[18px] h-[18px]" aria-hidden="true" />
          <span>Orqaga</span>
        </button>

        <div className="flex items-center gap-2">
          <img src="/icon.svg?v=5" alt="Mirvo" className="w-7 h-7 shrink-0" />
          <span className="text-[18px] font-extrabold tracking-[-0.025em] text-[#18181B]">
            Mirvo
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-6">
        <div
          className={`w-full max-w-[392px] rounded-[20px] px-6 py-7 sm:px-8 sm:py-8 bg-white border border-[#E7E3DB] shadow-[0_12px_32px_-14px_rgba(24,24,27,0.08)] transition-transform duration-300 ${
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

            <h1 className="text-[22px] sm:text-[24px] font-extrabold tracking-[-0.025em] text-[#18181B] leading-tight">
              {mode === 'signup' ? 'Hisob yaratish' : 'Mirvo’ga kirish'}
            </h1>
            <p
              className={`mt-1.5 text-[13.5px] leading-snug ${
                errorUz
                  ? 'text-[#DC2626] font-semibold'
                  : resetNoticeUz
                    ? 'text-[#059669] font-semibold'
                    : 'text-[#71717A] font-medium'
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
                  ? 'w-full rounded-[12px] bg-white hover:bg-[#FAF8F5] text-[#18181B] border border-[#DDD8CE] hover:border-[#A1A1AA]'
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
            <div className="h-px flex-1 bg-[#ECE8E0]" />
            <span className="text-[12px] font-medium text-[#71717A]">yoki email orqali</span>
            <div className="h-px flex-1 bg-[#ECE8E0]" />
          </div>

          {/* Email/Password Form */}
          <form onSubmit={handleFormSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="mirvo-auth-name"
                  className="block text-[12.5px] font-semibold text-[#3F3F46] mb-1.5"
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
                  className="w-full h-11 px-3.5 rounded-[12px] bg-white border border-[#DDD8CE] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none transition-colors"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="mirvo-auth-email"
                className="block text-[12.5px] font-semibold text-[#3F3F46] mb-1.5"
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
                className="w-full h-11 px-3.5 rounded-[12px] bg-white border border-[#DDD8CE] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none transition-colors"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="mirvo-auth-password"
                  className="block text-[12.5px] font-semibold text-[#3F3F46]"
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
                  className="w-full h-11 pl-3.5 pr-11 rounded-[12px] bg-white border border-[#DDD8CE] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowPassword((v) => !v);
                    setReactionNonce((n) => n + 1);
                  }}
                  aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                  className="absolute right-0.5 w-10 h-10 rounded-[10px] flex items-center justify-center text-[#71717A] hover:text-[#18181B] hover:bg-[#F5F2EC] cursor-pointer transition-colors"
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
                        pwStrength > idx ? strengthBarColor : 'bg-[#ECE8E0]'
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
                <p className="text-[11.5px] leading-snug text-[#71717A] text-center">
                  1 marta Google orqali tasdiqlaysan — keyin ham Google, ham shu parol bilan
                  kiraverasan.
                </p>
              </div>
            )}
          </form>

          <div className="mt-5 pt-4 border-t border-[#F1EFEA] flex items-center justify-center gap-1.5 text-[13.5px]">
            <span className="text-[#71717A] font-medium">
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
