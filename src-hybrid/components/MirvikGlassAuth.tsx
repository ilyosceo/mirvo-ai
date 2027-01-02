import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Mail,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import type { MirvoBundleManifest } from '../mirvo-runtime/protocol';
import { injectMirvoRuntimeSdk } from '../mirvo-runtime/runtimeSdkInline';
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

export interface PrebuiltDemoBundle {
  slug: string;
  topic: string;
  userContext: string;
  title: string;
  manifest: MirvoBundleManifest;
  html: string;
}

export interface GuestTrialStatusProp {
  slug: string;
  title: string;
  remainingSec: number;
  exhausted: boolean;
  startedAtMs?: number;
  expiresAtMs?: number;
  resetAtMs?: number;
}

function formatTrialCooldownHms(msLeft: number): string {
  const totalSec = Math.max(0, Math.ceil(msLeft / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface MirvikGlassAuthProps {
  onAuthenticated: (user: User, initialTopic?: string) => void;
  pendingVerificationUser?: User | null;
  guestTrialStatus?: GuestTrialStatusProp | null;
  serverClockOffsetMs?: number;
  initialView?: 'landing' | 'auth';
  initialNoticeUz?: string;
  initialCarriedTopic?: string;
  onClearInitialAuth?: () => void;
  onStartGuestTrial?: (demo: PrebuiltDemoBundle) => void;
  onOpenProModal?: (reasonUz?: string) => void;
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

const QUICK_LANDING_DEMOS = [
  { slug: 'hosila-integral', fallbackTitle: 'Hosila va integral farqi' },
  { slug: 'arximed-kuchi', fallbackTitle: 'Arximed kuchi' },
  { slug: 'galiley-erkin-tushish', fallbackTitle: 'Galiley erkin tushish tajribasi' },
  { slug: 'trigonometriya-sodda', fallbackTitle: 'Trigonometriya: narvon va burchak' },
] as const;

function buildDemoThumbSrcDoc(rawHtml: string, manifest: MirvoBundleManifest): string {
  const withSdk = injectMirvoRuntimeSdk(rawHtml, manifest);
  const freezeShim = `<script id="mirvo-thumb-freeze">(function(){var n=0,r=window.requestAnimationFrame;window.requestAnimationFrame=function(cb){if(++n<=4&&r){return r(cb);}return 0;};window.setInterval=function(){return 0;};})();</script><style id="mirvo-thumb-style">html,body{background:#FAF8F5!important;overflow:hidden!important;pointer-events:none!important;margin:0!important;padding:0!important;width:1200px!important;height:700px!important;}</style>`;
  if (/<head[^>]*>/i.test(withSdk)) {
    return withSdk.replace(/<head[^>]*>/i, (m) => `${m}\n${freezeShim}`);
  }
  return `${freezeShim}\n${withSdk}`;
}

const DemoPreviewThumbnail: React.FC<{
  html?: string;
  manifest?: MirvoBundleManifest;
  title: string;
}> = React.memo(({ html, manifest, title }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<number>(0.18);
  const [loaded, setLoaded] = useState<boolean>(false);

  const thumbSrcDoc = useMemo(() => {
    if (!html || !manifest || html.trim().length < 120) return '';
    try {
      return buildDemoThumbSrcDoc(html, manifest);
    } catch {
      return '';
    }
  }, [html, manifest]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const syncScale = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(w / 1200);
    };
    syncScale();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncScale);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', syncScale);
    return () => window.removeEventListener('resize', syncScale);
  }, []);

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className="relative w-full aspect-[12/7] rounded-[13px] bg-[#FAF8F5] border border-[#ECE8E0] overflow-hidden mb-3 shrink-0"
    >
      {(!thumbSrcDoc || !loaded) && (
        <div className="absolute inset-0 bg-gradient-to-br from-[#FAF8F5] to-[#F1EFEA] animate-pulse" />
      )}
      {thumbSrcDoc && (
        <iframe
          title={`${title} ko‘rinishi`}
          sandbox="allow-scripts"
          loading="lazy"
          tabIndex={-1}
          srcDoc={thumbSrcDoc}
          onLoad={() => setLoaded(true)}
          className={`absolute top-0 left-0 border-0 pointer-events-none select-none transition-opacity duration-300 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            width: '1200px',
            height: '700px',
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        />
      )}
    </div>
  );
});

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
  guestTrialStatus = null,
  serverClockOffsetMs = 0,
  initialView = 'landing',
  initialNoticeUz = '',
  initialCarriedTopic = '',
  onClearInitialAuth,
  onStartGuestTrial,
  onOpenProModal,
}) => {
  const [view, setView] = useState<LandingViewMode>(
    pendingVerificationUser ? 'verify' : initialView === 'auth' ? 'auth' : 'landing'
  );
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [landingTopic, setLandingTopic] = useState<string>('');
  const [landingExpanded, setLandingExpanded] = useState<boolean>(false);
  const landingTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [pendingTopic, setPendingTopic] = useState<string>(initialCarriedTopic);
  const [trialNoticeUz, setTrialNoticeUz] = useState<string>(initialNoticeUz);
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
  const [demoBundles, setDemoBundles] = useState<Record<string, PrebuiltDemoBundle>>({});
  const [loadingCardSlug, setLoadingCardSlug] = useState<string | null>(null);
  const [cooldownNowMs, setCooldownNowMs] = useState<number>(() => Date.now());

  const pwStrength = useMemo(() => computePasswordStrength(password), [password]);

  useEffect(() => {
    const el = landingTextareaRef.current;
    if (!el || view !== 'landing') return;
    if (!landingTopic) {
      el.style.height = '';
      if (landingExpanded) setLandingExpanded(false);
      return;
    }
    el.style.height = 'auto';
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
    const maxHeight = landingExpanded
      ? Math.min(typeof window !== 'undefined' ? Math.round(window.innerHeight * 0.42) : 340, 360)
      : isMobile
        ? 148
        : 184;
    const minHeight = landingExpanded ? (isMobile ? 200 : 250) : 56;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, minHeight), maxHeight)}px`;
  }, [landingExpanded, landingTopic, view]);

  useEffect(() => {
    if (!guestTrialStatus?.exhausted || !guestTrialStatus.resetAtMs) return;
    const id = window.setInterval(() => setCooldownNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [guestTrialStatus?.exhausted, guestTrialStatus?.resetAtMs]);

  // Sync external navigation into Auth screen (e.g. right after 1-minute trial expires!)
  useEffect(() => {
    if (pendingVerificationUser && !isMirvoEmailVerified(pendingVerificationUser)) return;
    if (initialView === 'auth') {
      setView('auth');
      if (initialNoticeUz) setTrialNoticeUz(initialNoticeUz);
      if (initialCarriedTopic) setPendingTopic(initialCarriedTopic);
      setReactionNonce((n) => n + 1);
    }
  }, [initialCarriedTopic, initialNoticeUz, initialView, pendingVerificationUser]);

  // Preload all 4 Helium 4 Medium bundles lazily for instant live 1st-frame thumbnails & gesture-safe 0s launch
  useEffect(() => {
    let alive = true;
    void Promise.allSettled(
      QUICK_LANDING_DEMOS.map(async (item) => {
        const resp = await fetch(`/demos/${item.slug}.json`);
        if (!resp.ok) return null;
        return (await resp.json()) as PrebuiltDemoBundle;
      })
    ).then((results) => {
      if (!alive) return;
      const map: Record<string, PrebuiltDemoBundle> = {};
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value?.slug && r.value?.html && r.value?.manifest) {
          map[r.value.slug] = r.value;
        }
      }
      if (Object.keys(map).length > 0) {
        setDemoBundles(map);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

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

  const openAuthView = (targetMode: 'signin' | 'signup', carriedTopic?: string, notice?: string) => {
    const cleanTopic = carriedTopic !== undefined ? carriedTopic.trim() : pendingTopic;
    if (carriedTopic !== undefined) {
      setPendingTopic(cleanTopic);
    }
    setTrialNoticeUz(notice ?? '');
    setErrorUz('');
    setResetNoticeUz('');
    setVerifyNoticeUz('');
    setCanOfferGoogleLink(false);
    setMode(targetMode);
    setView('auth');
    setReactionNonce((n) => n + 1);
  };

  const handleCardClick = async (slug: string, fallbackTitle: string) => {
    if (loadingCardSlug) return;

    const effectiveNowMs = Date.now() + serverClockOffsetMs;

    // Enforce 1-demo × 1-minute trial strictly before even fetching (resets automatically after server 5 hours)
    if (guestTrialStatus) {
      const isResetDue =
        Boolean(guestTrialStatus.exhausted) &&
        Boolean(guestTrialStatus.resetAtMs) &&
        effectiveNowMs >= (guestTrialStatus.resetAtMs || 0);

      if (!isResetDue) {
        if (guestTrialStatus.exhausted || guestTrialStatus.remainingSec <= 0) {
          if (onOpenProModal) {
            onOpenProModal(
              '1 daqiqalik sinov tugadi — 5 soat kutmasdan davom etish va o‘z mavzungizni yozish uchun Mirvo Pro’ga o‘ting.'
            );
          } else {
            openAuthView(
              'signup',
              fallbackTitle,
              '1 daqiqalik sinov tugadi — Mirvo Pro bilan kutmasdan davom etish uchun hisobga kiring.'
            );
          }
          return;
        }
        if (guestTrialStatus.slug !== slug) {
          openAuthView(
            'signup',
            fallbackTitle,
            `1 daqiqalik sinov faqat 1 ta dars («${guestTrialStatus.title}») uchun beriladi — qolgan darslar uchun hisobga kir.`
          );
          return;
        }
      }
    }

    const preloaded = demoBundles[slug];
    if (preloaded && onStartGuestTrial) {
      onStartGuestTrial(preloaded);
      return;
    }

    setLoadingCardSlug(slug);
    try {
      const resp = await fetch(`/demos/${slug}.json`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const bundle = (await resp.json()) as PrebuiltDemoBundle;
      setDemoBundles((prev) => ({ ...prev, [slug]: bundle }));
      if (onStartGuestTrial) {
        onStartGuestTrial(bundle);
      } else {
        openAuthView('signup', bundle.title || fallbackTitle);
      }
    } catch {
      openAuthView('signup', fallbackTitle);
    } finally {
      setLoadingCardSlug(null);
    }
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
    if (trialNoticeUz) {
      return { mood: 'eureka', whisperUz: trialNoticeUz };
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
  }, [
    actionSource,
    errorUz,
    focusedField,
    mode,
    pendingTopic,
    resetNoticeUz,
    showPassword,
    status,
    trialNoticeUz,
  ]);

  const completeWithMorph = (user: User) => {
    setErrorUz('');
    setResetNoticeUz('');
    setTrialNoticeUz('');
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
  // VIEW 1: SERENE WARM-CREAM AI PROMPT LANDING + 4 LIVE 1-MINUTE TRIAL CARDS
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
          style={{ paddingTop: 'max(4px, env(safe-area-inset-top))' }}
        >
          <div className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-13 sm:h-14 flex items-center justify-between gap-3">
            <a
              href="https://mirvo.uz/"
              className="flex items-center gap-2 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded-lg"
            >
              <img src="/icon.svg?v=5" alt="Mirvo" className="w-7 h-7 shrink-0" />
              <span className="text-[19px] sm:text-[20px] font-extrabold tracking-[-0.025em] text-[#18181B]">
                Mirvo
              </span>
            </a>

            <div className="flex items-center gap-2 shrink-0">
              {onOpenProModal && (
                <button
                  type="button"
                  onClick={() => onOpenProModal('')}
                  className="h-9 sm:h-10 px-3.5 sm:px-4 rounded-full bg-white hover:bg-[#F5F2EC] text-[#18181B] border border-[#DDD8CE] text-[13px] sm:text-[13.5px] font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                >
                  Pro
                </button>
              )}

              <button
                type="button"
                onClick={() => openAuthView('signin', '')}
                className="h-9 sm:h-10 px-4 sm:px-5 rounded-full bg-[#1E3A8A] hover:bg-[#172554] text-white text-[13.5px] sm:text-[14px] font-bold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                Boshlash
              </button>
            </div>
          </div>
        </header>

        {/* Compact 1-Screen Editorial Stage — All 4 Cards Fit Above the Fold on Desktop & Mobile */}
        <main className="flex-1 w-full max-w-[1040px] mx-auto px-4 sm:px-8 flex flex-col items-center justify-start sm:justify-center pt-3 sm:pt-5 pb-6 sm:pb-8">
          <div className="mirvo-idle-breathe mb-1.5 sm:mb-2">
            <div className="sm:hidden">
              <MirvikMascot
                mood={landingTopic.trim() ? 'eureka' : 'friendly'}
                reactionNonce={reactionNonce}
                isSpeaking={false}
                mouthLevel={0}
                size={72}
              />
            </div>
            <div className="hidden sm:block">
              <MirvikMascot
                mood={landingTopic.trim() ? 'eureka' : 'friendly'}
                reactionNonce={reactionNonce}
                isSpeaking={false}
                mouthLevel={0}
                size={88}
              />
            </div>
          </div>

          <h1
            className="text-center font-extrabold text-[#18181B] tracking-[-0.03em] leading-[1.12] text-balance"
            style={{ fontSize: 'clamp(1.45rem, 2.9vw, 2.2rem)' }}
          >
            Bugun nimani jonli tushunamiz?
          </h1>

          {/* Pure, Uncluttered Full-Width Prompt Composer */}
          <form onSubmit={handleLandingSubmit} className="mt-3.5 sm:mt-4 w-full max-w-[660px]">
            {(() => {
              const showExpandToggle =
                landingExpanded || landingTopic.length > 130 || landingTopic.includes('\n');
              return (
                <div className="relative w-full rounded-[22px] bg-white border border-[#E7E3DB] focus-within:border-[#2563EB]/55 focus-within:ring-4 focus-within:ring-[#2563EB]/[0.07] flex flex-col transition-all">
                  {showExpandToggle && (
                    <button
                      type="button"
                      onClick={() => {
                        setLandingExpanded((v) => !v);
                        landingTextareaRef.current?.focus();
                      }}
                      aria-label={landingExpanded ? 'Oynani kichraytirish' : 'Oynani kengaytirish'}
                      title={landingExpanded ? 'Kichraytirish' : 'Kengaytirish'}
                      className="absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-full text-[#71717A] hover:text-[#18181B] hover:bg-[#F5F2EC] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      {landingExpanded ? (
                        <Minimize2 className="w-4 h-4 stroke-[2.1]" />
                      ) : (
                        <Maximize2 className="w-4 h-4 stroke-[2.1]" />
                      )}
                    </button>
                  )}

                  <label htmlFor="mirvo-landing-topic" className="sr-only">
                    Mavzuni yozing
                  </label>
                  <textarea
                    ref={landingTextareaRef}
                    id="mirvo-landing-topic"
                    rows={1}
                    maxLength={2000}
                    value={landingTopic}
                    onChange={(e) => setLandingTopic(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleLandingSubmit();
                      }
                    }}
                    placeholder="Istalgan mavzuni yozing..."
                    className={`mirvo-composer-scroll w-full min-h-[48px] pt-3.5 pb-1.5 pl-4 sm:pl-5 bg-transparent text-[15px] sm:text-[15.5px] leading-[1.5] text-[#18181B] placeholder:text-[#9CA3AF] font-normal resize-none break-words focus:outline-none ${
                      landingTopic ? 'overflow-y-auto' : 'overflow-hidden'
                    } ${showExpandToggle ? 'pr-12' : 'pr-4 sm:pr-5'}`}
                  />

                  <div className="px-3.5 sm:px-4 pb-2.5 pt-1 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex items-center gap-2.5 text-[11.5px] font-medium text-[#71717A]">
                      {landingTopic.length > 120 && (
                        <>
                          <span className="hidden sm:inline">Shift + Enter — yangi qator</span>
                          <span className="tabular-nums font-semibold">
                            {landingTopic.length} / 2000
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {landingTopic.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setLandingTopic('');
                            setLandingExpanded(false);
                            landingTextareaRef.current?.focus();
                          }}
                          aria-label="Matnni tozalash"
                          title="Tozalash"
                          className="w-8 h-8 rounded-full text-[#71717A] hover:text-[#18181B] hover:bg-[#F5F2EC] flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <X className="w-4 h-4 stroke-[2.2]" />
                        </button>
                      )}

                      <button
                        type="submit"
                        aria-label="Mavzuni boshlash"
                        className="w-9 h-9 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white flex items-center justify-center active:scale-95 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                      >
                        <ArrowUp className="w-[17px] h-[17px] stroke-[2.5]" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </form>

          {/* 4 Live 1st-Frame Visual Preview Cards — 100% Above the Fold on Desktop & Mobile */}
          <section
            aria-label="Tayyor jonli simulyatsiya namunalari"
            className="mt-5 sm:mt-6 w-full"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
              {QUICK_LANDING_DEMOS.map((item) => {
                const bundle = demoBundles[item.slug];
                const title = bundle?.title || item.fallbackTitle;
                const isCardBusy = loadingCardSlug === item.slug;

                let ctaLabel = 'Sinab ko‘rish';
                if (isCardBusy) {
                  ctaLabel = 'Ochilmoqda...';
                } else if (guestTrialStatus) {
                  if (guestTrialStatus.exhausted || guestTrialStatus.remainingSec <= 0) {
                    ctaLabel = 'Boshlash';
                  } else if (guestTrialStatus.slug === item.slug) {
                    ctaLabel = `Davom etish (${guestTrialStatus.remainingSec}s)`;
                  } else {
                    ctaLabel = 'Boshlash';
                  }
                }

                return (
                  <button
                    key={item.slug}
                    type="button"
                    disabled={Boolean(loadingCardSlug)}
                    onClick={() => void handleCardClick(item.slug, title)}
                    className="group text-left p-2 sm:p-2.5 rounded-[16px] bg-white border border-[#ECE8E0] hover:border-[#2563EB]/45 active:scale-[0.985] transition-all cursor-pointer disabled:opacity-60 flex flex-col justify-between"
                  >
                    <div className="w-full">
                      <DemoPreviewThumbnail
                        html={bundle?.html}
                        manifest={bundle?.manifest}
                        title={title}
                      />
                      <h2 className="px-0.5 text-[13px] sm:text-[14px] font-bold text-[#18181B] leading-[1.28] line-clamp-2 break-words">
                        {title}
                      </h2>
                    </div>

                    <div className="mt-2 px-0.5 pb-0.5 inline-flex items-center gap-1 text-[11.5px] sm:text-[12px] font-semibold text-[#2563EB]">
                      <span>{ctaLabel}</span>
                      <ArrowRight
                        className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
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
  // VIEW 2: EMAIL VERIFICATION GATE (EMAIL + PASSWORD SIGN-UPS ONLY)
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
  // VIEW 3: DEDICATED DISTRACTION-FREE SIGN-IN / SIGN-UP SCREEN (1-SCREEN FIT)
  // =========================================================================
  return (
    <div
      className="w-full min-h-[100dvh] flex flex-col bg-[#FAF8F5] text-[#18181B] overflow-x-hidden"
      style={{ paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}
    >
      <header
        className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-13 sm:h-15 flex items-center justify-between shrink-0"
        style={{ paddingTop: 'max(6px, env(safe-area-inset-top))' }}
      >
        <button
          type="button"
          onClick={() => {
            if (status === 'idle') {
              onClearInitialAuth?.();
              setTrialNoticeUz('');
              setView('landing');
            }
          }}
          className="min-h-[40px] px-3 -ml-3 rounded-full inline-flex items-center gap-2 text-[14px] font-bold text-[#52525B] hover:text-[#18181B] hover:bg-[#EFECE6]/75 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-[18px] h-[18px]" aria-hidden="true" />
          <span>Orqaga</span>
        </button>

        <div className="flex items-center gap-2.5">
          {onOpenProModal && (
            <button
              type="button"
              onClick={() =>
                onOpenProModal(
                  guestTrialStatus?.exhausted
                    ? '1 daqiqalik sinov tugadi — 5 soat kutmasdan davom etish va o‘z mavzungizni yozish uchun Mirvo Pro’ga o‘ting.'
                    : ''
                )
              }
              className="h-9 px-3.5 rounded-full bg-white hover:bg-[#F5F2EC] text-[#18181B] border border-[#DDD8CE] text-[13px] font-semibold transition-colors cursor-pointer"
            >
              Pro
            </button>
          )}
          <div className="flex items-center gap-2">
            <img src="/icon.svg?v=5" alt="Mirvo" className="w-7 h-7 shrink-0" />
            <span className="text-[18px] font-extrabold tracking-[-0.025em] text-[#18181B]">
              Mirvo
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-5 sm:px-6 py-1.5 sm:py-3">
        <div
          className={`w-full max-w-[420px] sm:rounded-[24px] px-0 py-1.5 sm:px-8 sm:py-5 sm:bg-white sm:border sm:border-[#E7E3DB] sm:shadow-[0_14px_38px_-16px_rgba(24,24,27,0.09)] transition-transform duration-300 ${
            status === 'success' ? 'scale-[0.985]' : 'scale-100'
          }`}
        >
          {/* Compact Centered Mirvik + Heading (Guaranteed single-screen fit on Laptop & Mobile) */}
          <div className="flex flex-col items-center text-center mb-3">
            {guestTrialStatus?.exhausted &&
              guestTrialStatus.resetAtMs &&
              guestTrialStatus.resetAtMs > cooldownNowMs + serverClockOffsetMs && (
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] mb-2">
                  <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-pulse shrink-0" />
                  <span className="text-[11.5px] font-bold text-[#1E3A8A]">
                    Keyingi bepul sinov:{' '}
                    <span
                      className="tabular-nums font-extrabold text-[#2563EB]"
                      style={{ fontFamily: "'IBM Plex Mono', monospace" }}
                    >
                      {formatTrialCooldownHms(
                        guestTrialStatus.resetAtMs - (cooldownNowMs + serverClockOffsetMs)
                      )}
                    </span>
                  </span>
                </div>
              )}
            <div className="mb-1">
              <MirvikMascot
                mood={mood}
                reactionNonce={reactionNonce}
                isSpeaking={false}
                mouthLevel={0}
                size={60}
              />
            </div>

            <h1 className="text-[21px] sm:text-[22px] font-extrabold tracking-[-0.025em] text-[#18181B] leading-tight">
              {mode === 'signup' ? 'Hisob yaratish' : 'Mirvo’ga kirish'}
            </h1>
            <p
              className={`mt-1 text-[13.5px] leading-snug max-w-[330px] ${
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
              className={`min-h-[46px] flex items-center justify-center gap-2.5 font-semibold text-[15px] cursor-pointer transition-all duration-300 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                !isGoogleMorphing
                  ? 'w-full rounded-[12px] bg-white hover:bg-[#F5F2EC]/70 text-[#18181B] border border-[#DDD8CE] hover:border-[#A1A1AA] shadow-[0_1px_2px_rgba(24,24,27,0.03)]'
                  : status === 'loading'
                    ? 'w-11 rounded-full bg-white border border-[#2563EB]'
                    : 'w-11 rounded-full bg-[#2563EB] text-white'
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

          <div className="my-3 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#E7E3DB]" />
            <span className="text-[12px] font-medium text-[#71717A]">yoki email orqali</span>
            <div className="h-px flex-1 bg-[#E7E3DB]" />
          </div>

          {/* Email/Password Form */}
          <form onSubmit={handleFormSubmit} className="space-y-2.5">
            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="mirvo-auth-name"
                  className="block text-[12.5px] font-semibold text-[#3F3F46] mb-1"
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
                  className="mirvo-auth-input w-full h-11 px-3.5 rounded-[12px] bg-white border border-[#DDD8CE] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none transition-colors"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="mirvo-auth-email"
                className="block text-[12.5px] font-semibold text-[#3F3F46] mb-1"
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
                className="mirvo-auth-input w-full h-11 px-3.5 rounded-[12px] bg-white border border-[#DDD8CE] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none transition-colors"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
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
                  className="mirvo-auth-input w-full h-11 pl-3.5 pr-11 rounded-[12px] bg-white border border-[#DDD8CE] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 text-[15px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none transition-colors"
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
                className={`min-h-[46px] flex items-center justify-center font-bold text-[15px] text-white bg-[#2563EB] hover:bg-[#1D4ED8] cursor-pointer transition-all duration-300 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                  !isEmailMorphing ? 'w-full rounded-[12px]' : 'w-11 rounded-full'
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
                    className={`min-h-[44px] flex items-center justify-center gap-2 font-bold text-[13.5px] cursor-pointer transition-all duration-300 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                      !isLinkMorphing
                        ? 'w-full px-3.5 rounded-[12px] border border-[#2563EB]/35 bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8]'
                        : status === 'loading'
                          ? 'w-11 rounded-full bg-[#EFF6FF] border border-[#2563EB]'
                          : 'w-11 rounded-full bg-[#2563EB] text-white'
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

          <div className="mt-3 pt-2.5 border-t border-[#ECE8E0] flex items-center justify-center gap-1.5 text-[13.5px]">
            <span className="text-[#71717A] font-medium">
              {mode === 'signin' ? 'Hisobing yo‘qmi?' : 'Allaqachon hisobing bormi?'}
            </span>
            <button
              type="button"
              onClick={toggleMode}
              className="min-h-[38px] px-1 inline-flex items-center font-bold text-[#2563EB] hover:text-[#1D4ED8] hover:underline cursor-pointer"
            >
              {mode === 'signin' ? 'Yangi hisob ochish' : 'Kirish'}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
