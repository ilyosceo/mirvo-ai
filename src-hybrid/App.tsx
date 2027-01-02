import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Atom,
  Calculator,
  Check,
  ChevronDown,
  Compass,
  Copy,
  Cpu,
  Droplets,
  History,
  Leaf,
  LogOut,
  Maximize2,
  Mic,
  Minimize2,
  RefreshCw,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import {
  createMirvoRuntimeRouter,
  createSessionContext,
  type MirvoRuntimeRouter,
} from '../src/connectors';
import type { MirvoBundleManifest } from './mirvo-runtime/protocol';
import { injectMirvoRuntimeSdk } from './mirvo-runtime/runtimeSdkInline';
import { VisualHostController } from './mirvo-runtime/VisualHostController';
import {
  fetchRecentMirvoLessons,
  formatFirebaseAuthErrorUz,
  isMirvoEmailVerified,
  mirvoAuth,
  saveMirvoLessonToFirestore,
  signInWithGoogleMirvo,
  signOutMirvo,
  subscribeMirvoAuth,
  syncMirvoUserProfile,
  type MirvoUserProfile,
  type SavedMirvoLesson,
} from './services/firebaseClient';
import {
  geminiLiveController,
  type LiveCaptionState,
  type RegenerateSimulationAckStatus,
  type RegenerateSimulationRequest,
} from './services/geminiLiveService';
import type { MirvikMood } from './types/board';
import { MirvikGlassAuth } from './components/MirvikGlassAuth';
import { MirvikMascot } from './components/MirvikMascot';

type MirvoStageState = 'ENTRY' | 'LIVE_BRIDGE' | 'LIVE_SIM';

interface MirvoPaymentDisplayConfig {
  priceUzs: number;
  cardNumber: string;
  cardHolder: string;
  cardType: string;
  isSampleCard: boolean;
  requiresBankSms?: boolean;
}

interface AccountLessonSession {
  plan: 'free' | 'pro';
  startedAtMs: number;
  expiresAtMs: number;
  resetAtMs: number;
  remainingSec: number;
  exhausted: boolean;
}

function formatPriceUzs(amount: number): string {
  return `${Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
}

function readFileAsBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve({
        base64: commaIdx >= 0 ? result.slice(commaIdx + 1) : result,
        mimeType: file.type || 'image/jpeg',
      });
    };
    reader.onerror = () => reject(new Error('Rasmni o‘qib bo‘lmadi'));
    reader.readAsDataURL(file);
  });
}

const QuietProCheckoutModal: React.FC<{
  open: boolean;
  onClose: () => void;
  isAuthenticated: boolean;
  plan: 'free' | 'pro';
  proUntilMs: number | null;
  payment: MirvoPaymentDisplayConfig | null;
  reasonUz?: string;
  onRequireAuthForPro?: () => void;
  onProActivated: (proUntilMs: number, serverNowMs?: number) => void;
}> = ({
  open,
  onClose,
  isAuthenticated,
  plan,
  proUntilMs,
  payment,
  reasonUz = '',
  onRequireAuthForPro,
  onProActivated,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [copiedCard, setCopiedCard] = useState<boolean>(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorUz, setErrorUz] = useState<string>('');
  const [successUz, setSuccessUz] = useState<string>('');

  useEffect(() => {
    if (!open) {
      setErrorUz('');
      setSuccessUz('');
      setSubmitting(false);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open, submitting]);

  if (!open) return null;

  const cfg: MirvoPaymentDisplayConfig = payment || {
    priceUzs: 99000,
    cardNumber: '9860 0000 0000 0000',
    cardHolder: 'MIRVO AI (NAMUNA KARTA)',
    cardType: 'Humo',
    isSampleCard: true,
  };

  const remainingProDays =
    plan === 'pro' && proUntilMs ? Math.max(1, Math.ceil((proUntilMs - Date.now()) / 86400000)) : 0;

  const handleCopyCard = async () => {
    try {
      await navigator.clipboard.writeText(cfg.cardNumber.replace(/\s+/g, ''));
      setCopiedCard(true);
      window.setTimeout(() => setCopiedCard(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePickFile = (file: File | null | undefined) => {
    if (!file) return;
    setErrorUz('');
    setSuccessUz('');
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
      setErrorUz('Faqat JPG, PNG yoki WebP rasm yuklang.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setErrorUz('Rasm hajmi 4 MB dan oshmasin.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleSubmitReceipt = async () => {
    if (!selectedFile || submitting) return;
    setErrorUz('');
    setSuccessUz('');
    setSubmitting(true);
    try {
      const idToken = await mirvoAuth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        setErrorUz('Avval hisobingizga kiring.');
        setSubmitting(false);
        return;
      }
      const { base64, mimeType } = await readFileAsBase64(selectedFile);
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          mode: 'verify_pro_receipt',
          imageBase64: base64,
          mimeType,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        proUntilMs?: number;
        serverNowMs?: number;
        messageUz?: string;
        error?: string;
      };
      if (!resp.ok || !data?.ok) {
        setErrorUz(data?.error || 'Chek tasdiqlanmadi. Qayta urinib ko‘ring.');
        setSubmitting(false);
        return;
      }
      setSuccessUz(data.messageUz || 'Mirvo Pro faollashtirildi.');
      if (data.proUntilMs) {
        onProActivated(data.proUntilMs, data.serverNowMs);
      }
      window.setTimeout(onClose, 1300);
    } catch {
      setErrorUz('Internet aloqasini tekshiring.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mirvo Pro"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#18181B]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="mirvo-composer-scroll w-full sm:max-w-[428px] max-h-[92dvh] overflow-y-auto rounded-t-[20px] sm:rounded-[20px] bg-white border border-[#E7E3DB] text-[#18181B]">
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-4 border-b border-[#F1EFEA]">
          <div>
            <h2 className="text-[19px] font-extrabold tracking-[-0.025em] text-[#18181B]">
              Mirvo Pro
            </h2>
            <p className="mt-0.5 text-[14px] font-semibold text-[#52525B] tabular-nums">
              {formatPriceUzs(cfg.priceUzs)} / oy
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Yopish"
            className="w-8 h-8 -mr-1 rounded-full hover:bg-[#F5F2EC] text-[#71717A] hover:text-[#18181B] flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        <div
          className="px-6 pt-4 pb-6 space-y-5"
          style={{ paddingBottom: 'max(22px, env(safe-area-inset-bottom))' }}
        >
          {reasonUz && plan !== 'pro' && (
            <p className="text-[13.5px] leading-relaxed text-[#3F3F46] font-medium">
              {reasonUz}
            </p>
          )}

          <ul className="space-y-2 text-[13.5px] text-[#3F3F46]">
            <li className="flex items-start gap-2.5">
              <Check className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5 stroke-[2.4]" />
              <span>Istalgan o‘z mavzungizda jonli simulyatsiya yaratish</span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5 stroke-[2.4]" />
              <span>Har 45 daqiqada 10 daqiqalik to‘liq jonli dars</span>
            </li>
          </ul>

          {plan === 'pro' ? (
            <div className="pt-2 border-t border-[#F1EFEA] text-[13.5px] text-[#3F3F46]">
              Obuna faol — yana <strong className="text-[#18181B]">{remainingProDays} kun</strong>{' '}
              qoldi.
            </div>
          ) : (
            <div className="pt-4 border-t border-[#F1EFEA] space-y-4">
              {/* Quiet, clean bank transfer details */}
              <div className="rounded-[14px] bg-[#FAF8F5] border border-[#ECE8E0] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-medium text-[#71717A]">
                      {cfg.cardType} karta raqami{cfg.isSampleCard ? ' · namuna' : ''}
                    </div>
                    <div
                      className="mt-0.5 text-[16px] font-bold tracking-[0.03em] text-[#18181B] tabular-nums select-all"
                      style={{ fontFamily: "'IBM Plex Mono', monospace" }}
                    >
                      {cfg.cardNumber}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyCard()}
                    className="h-8 px-3 rounded-full bg-white hover:bg-[#F5F2EC] border border-[#DDD8CE] text-[12px] font-semibold text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
                  >
                    {copiedCard ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#059669]" />
                        <span>Nusxalandi</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#71717A]" />
                        <span>Nusxalash</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="pt-2.5 border-t border-[#ECE8E0] flex items-center justify-between gap-3 text-[13px]">
                  <span className="text-[#71717A]">Oluvchi</span>
                  <span className="font-semibold text-[#18181B] text-right">{cfg.cardHolder}</span>
                </div>
                <div className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="text-[#71717A]">Summa</span>
                  <span className="font-bold text-[#18181B] tabular-nums">
                    {formatPriceUzs(cfg.priceUzs)}
                  </span>
                </div>
              </div>

              {/* Quiet receipt upload (or seamless Sign-In -> Auto-Return to Receipt Upload for visitors) */}
              {!isAuthenticated ? (
                <div className="space-y-3">
                  <p className="text-[13px] leading-relaxed text-[#52525B]">
                    To‘lov qilib chekni yuklash uchun avval hisobingizga kiring — kirishingiz bilan
                    shu oyna avtomatik ochiladi.
                  </p>
                  <button
                    type="button"
                    onClick={() => onRequireAuthForPro?.()}
                    className="w-full h-12 rounded-[12px] bg-[#1E3A8A] hover:bg-[#172554] text-white text-[14.5px] font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <span>Kirish va chek yuklash</span>
                    <ArrowRight className="w-4 h-4 stroke-[2.3]" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => handlePickFile(e.target.files?.[0])}
                  />

                  {!selectedFile ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full h-12 rounded-[12px] bg-[#FAF8F5] hover:bg-[#F3EFE8] border border-[#DDD8CE] text-[14px] font-semibold text-[#18181B] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      To‘lov cheki rasmini yuklash
                    </button>
                  ) : (
                    <div className="rounded-[12px] bg-[#FAF8F5] border border-[#ECE8E0] p-2.5 flex items-center gap-3">
                      {previewUrl && (
                        <img
                          src={previewUrl}
                          alt="Chek"
                          className="w-11 h-12 rounded-[8px] object-cover border border-[#E7E3DB] bg-white shrink-0"
                        />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-semibold text-[#18181B] truncate">
                          {selectedFile.name}
                        </p>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => fileInputRef.current?.click()}
                          className="text-[12px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                        >
                          Boshqa rasm tanlash
                        </button>
                      </div>
                    </div>
                  )}

                  {errorUz && (
                    <p className="text-[13px] font-medium text-[#DC2626] leading-snug">{errorUz}</p>
                  )}
                  {successUz && (
                    <p className="text-[13px] font-semibold text-[#059669] leading-snug">
                      {successUz}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={!selectedFile || submitting}
                    onClick={() => void handleSubmitReceipt()}
                    className="w-full h-12 rounded-[12px] bg-[#1E3A8A] hover:bg-[#172554] disabled:bg-[#E4E4E7] disabled:text-[#A1A1AA] text-white text-[14.5px] font-bold flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors"
                  >
                    {submitting ? (
                      <>
                        <span className="w-4 h-4 rounded-full border-2 border-white/35 border-t-white animate-spin" />
                        <span>Tekshirilmoqda...</span>
                      </>
                    ) : (
                      <span>Tasdiqlash</span>
                    )}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface SessionSimulationItem {
  id: string;
  title: string;
  analogy: string;
  html: string;
  srcDoc: string;
  manifest: MirvoBundleManifest;
  ready: boolean;
  isRegen: boolean;
  isSaved?: boolean;
}

const IFRAME_READY_TIMEOUT_MS = 5000;
const REGEN_IFRAME_READY_TIMEOUT_MS = 5000;
const MAX_REGENERATIONS_PER_SESSION = 2;
const PREPARE_RETRY_DELAYS_MS = [2500, 6000] as const;
const GUEST_TRIAL_DURATION_SEC = 60;
const GUEST_TRIAL_COOLDOWN_MS = 5 * 60 * 60 * 1000;
const GUEST_TRIAL_STORAGE_KEY = 'mirvo_guest_trial_v1';
const GUEST_TRIAL_COOKIE_KEY = 'mirvo_gt_v1';

interface GuestTrialRecord {
  slug: string;
  title: string;
  remainingSec: number;
  exhausted: boolean;
  startedAtMs?: number;
  expiresAtMs?: number;
  resetAtMs?: number;
}

function formatCooldownHms(msLeft: number): string {
  const totalSec = Math.max(0, Math.ceil(msLeft / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function clearGuestTrialRecord(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.removeItem(GUEST_TRIAL_STORAGE_KEY);
  } catch {
    // ignore
  }
  try {
    document.cookie = `${GUEST_TRIAL_COOKIE_KEY}=; path=/; max-age=0; SameSite=Lax`;
  } catch {
    // ignore
  }
}

function parseGuestTrialObject(parsed: Partial<GuestTrialRecord>): GuestTrialRecord | null {
  if (!parsed || typeof parsed.slug !== 'string') return null;
  const startedAtMs =
    typeof parsed.startedAtMs === 'number' && Number.isFinite(parsed.startedAtMs)
      ? parsed.startedAtMs
      : undefined;
  const expiresAtMs =
    typeof parsed.expiresAtMs === 'number' && Number.isFinite(parsed.expiresAtMs)
      ? parsed.expiresAtMs
      : undefined;
  const resetAtMs =
    typeof parsed.resetAtMs === 'number' && Number.isFinite(parsed.resetAtMs)
      ? parsed.resetAtMs
      : undefined;
  const remainingSec = Math.max(
    0,
    Math.min(GUEST_TRIAL_DURATION_SEC, Math.floor(Number(parsed.remainingSec ?? 0)))
  );
  const exhausted = Boolean(parsed.exhausted) || remainingSec <= 0;
  return {
    slug: parsed.slug,
    title: typeof parsed.title === 'string' ? parsed.title : parsed.slug,
    remainingSec,
    exhausted,
    startedAtMs,
    expiresAtMs,
    resetAtMs,
  };
}

function readGuestTrialRecord(nowMs = Date.now()): GuestTrialRecord | null {
  if (typeof window === 'undefined') return null;
  let fromLs: GuestTrialRecord | null = null;
  let fromCookie: GuestTrialRecord | null = null;

  try {
    const raw = window.localStorage?.getItem(GUEST_TRIAL_STORAGE_KEY);
    if (raw) {
      fromLs = parseGuestTrialObject(JSON.parse(raw) as Partial<GuestTrialRecord>);
    }
  } catch {
    // ignore storage restrictions
  }

  try {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${GUEST_TRIAL_COOKIE_KEY}=([^;]+)`));
    if (m && m[1]) {
      fromCookie = parseGuestTrialObject(
        JSON.parse(decodeURIComponent(m[1])) as Partial<GuestTrialRecord>
      );
    }
  } catch {
    // ignore cookie errors
  }

  let resolved: GuestTrialRecord | null = null;
  if (fromLs && fromCookie) {
    const minRem = Math.min(fromLs.remainingSec, fromCookie.remainingSec);
    const maxReset = Math.max(fromLs.resetAtMs || 0, fromCookie.resetAtMs || 0) || undefined;
    const minExpires =
      fromLs.expiresAtMs && fromCookie.expiresAtMs
        ? Math.min(fromLs.expiresAtMs, fromCookie.expiresAtMs)
        : fromLs.expiresAtMs || fromCookie.expiresAtMs;
    resolved = {
      slug: fromLs.slug || fromCookie.slug,
      title: fromLs.title || fromCookie.title,
      remainingSec: minRem,
      exhausted: fromLs.exhausted || fromCookie.exhausted || minRem <= 0,
      startedAtMs: fromLs.startedAtMs || fromCookie.startedAtMs,
      expiresAtMs: minExpires,
      resetAtMs: maxReset,
    };
  } else {
    resolved = fromLs || fromCookie;
  }

  if (!resolved) return null;

  // Discard stale legacy records lacking an authoritative server resetAtMs instead of stamping a fresh +5h!
  if (!resolved.resetAtMs) {
    clearGuestTrialRecord();
    return null;
  }

  // Genuine 5-hour cooldown reset: once 5 hours have elapsed, grant a fresh 1-minute trial!
  if (nowMs >= resolved.resetAtMs) {
    clearGuestTrialRecord();
    return null;
  }

  if (resolved.expiresAtMs) {
    const liveRem = Math.max(0, Math.ceil((resolved.expiresAtMs - nowMs) / 1000));
    const isNowExhausted = nowMs >= resolved.expiresAtMs || liveRem <= 0;
    return {
      ...resolved,
      remainingSec: isNowExhausted ? 0 : liveRem,
      exhausted: isNowExhausted,
    };
  }

  return resolved;
}

function writeGuestTrialRecord(rec: GuestTrialRecord): void {
  if (typeof window === 'undefined') return;
  const remainingSec = Math.max(0, Math.min(GUEST_TRIAL_DURATION_SEC, Math.floor(rec.remainingSec)));
  const exhausted = Boolean(rec.exhausted) || remainingSec <= 0;
  const clean: GuestTrialRecord = {
    slug: rec.slug,
    title: rec.title,
    remainingSec: exhausted ? 0 : remainingSec,
    exhausted,
    ...(typeof rec.startedAtMs === 'number' && Number.isFinite(rec.startedAtMs)
      ? { startedAtMs: rec.startedAtMs }
      : {}),
    ...(typeof rec.expiresAtMs === 'number' && Number.isFinite(rec.expiresAtMs)
      ? { expiresAtMs: rec.expiresAtMs }
      : {}),
    ...(typeof rec.resetAtMs === 'number' && Number.isFinite(rec.resetAtMs)
      ? { resetAtMs: rec.resetAtMs }
      : {}),
  };
  const json = JSON.stringify(clean);
  try {
    window.localStorage?.setItem(GUEST_TRIAL_STORAGE_KEY, json);
  } catch {
    // ignore
  }
  try {
    document.cookie = `${GUEST_TRIAL_COOKIE_KEY}=${encodeURIComponent(json)}; path=/; max-age=21600; SameSite=Lax`;
  } catch {
    // ignore
  }
}

const STARTER_TOPICS = [
  {
    id: 'starter-calc',
    demoSlug: 'hosila-integral',
    title: 'Hosila va integral farqi',
    prompt: 'Hosila va integral farqi',
  },
  {
    id: 'starter-archimedes',
    demoSlug: 'arximed-kuchi',
    title: 'Arximed kuchi',
    prompt: 'Arximed kuchi',
  },
  {
    id: 'starter-galileo',
    demoSlug: 'galiley-erkin-tushish',
    title: 'Galiley erkin tushish tajribasi',
    prompt: 'Galiley erkin tushish tajribasi',
  },
  {
    id: 'starter-trig',
    demoSlug: 'trigonometriya-sodda',
    title: 'Trigonometriya: narvon va burchak',
    prompt: 'Trigonometriya aslida juda sodda',
  },
] as const;

function formatCleanLearnerName(rawName: string, isAnonymous: boolean): string {
  const cleaned = String(rawName || '')
    .trim()
    .split(/\s+/)[0]
    .replace(/[._-]+/g, ' ')
    .trim()
    .split(/\s+/)[0]
    .replace(/\d+$/g, '')
    .trim();
  if (!cleaned) {
    return isAnonymous ? 'Mehmon' : 'Do‘stim';
  }
  // If raw email handle was concatenated like "ilyosbekorolov", keep it neat & readable
  const capped = cleaned.length > 12 ? cleaned.slice(0, 12) : cleaned;
  return capped.charAt(0).toUpperCase() + capped.slice(1);
}

function renderTopicCategoryIcon(title: string): React.ReactNode {
  const t = String(title || '').toLowerCase();
  const cls = 'w-[18px] h-[18px] text-[#2563EB] stroke-[2.1]';
  if (/(yarimo['‘ʻ]?tkazgich|kremniy|protsessor|mikrosxema|kompyuter|dastur)/i.test(t)) {
    return <Cpu className={cls} />;
  }
  if (/(havo|shamol|bosim|gaz|atmosfera|tovush|to['‘ʻ]?lqin)/i.test(t)) {
    return <Wind className={cls} />;
  }
  if (/(suv|sut|suyuqlik|arximed|gidro|okean|yomg['‘ʻ]?ir|\bqon(?:i|da|ga|ni)?\b)/i.test(t)) {
    return <Droplets className={cls} />;
  }
  if (/(om\b|elektr|tok|zanjir|kuchlanish|qarshilik|magnit|batareya)/i.test(t)) {
    return <Zap className={cls} />;
  }
  if (/(o['‘ʻ]?simlik|fotosintez|biologiya|hujayra|it\b|hayvon|tabiat|barg)/i.test(t)) {
    return <Leaf className={cls} />;
  }
  if (/(kvadrat|tenglama|diskriminant|hosila|integral|matematika|trigonometr|geometriya|uchburchak|logarifm|funksiya)/i.test(t)) {
    return <Calculator className={cls} />;
  }
  if (/(atom|kimyo|molekula|kvant|fizika|nyuton|gravitatsiya|inersiya|termodinamika|galiley)/i.test(t)) {
    return <Atom className={cls} />;
  }
  return <Compass className={cls} />;
}

const MirvoBrandMark: React.FC<{ size?: number }> = ({ size = 32 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className="shrink-0 select-none"
  >
    <defs>
      <linearGradient id="mirvoHdrCobalt" x1="4" y1="12" x2="60" y2="52" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#3B82F6" />
        <stop offset="50%" stopColor="#2563EB" />
        <stop offset="100%" stopColor="#1D4ED8" />
      </linearGradient>
    </defs>
    <path
      d="M21.24 12.96 H29.10 L11.30 51.04 H3.43 Z"
      fill="url(#mirvoHdrCobalt)"
      stroke="url(#mirvoHdrCobalt)"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path
      d="M23.44 33.66 L27.45 25.65 L31.86 33.38 L42.63 13.09 L60.57 51.04 H52.70 L42.63 31.03 L32.00 50.91 Z"
      fill="url(#mirvoHdrCobalt)"
      stroke="url(#mirvoHdrCobalt)"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  </svg>
);

function buildStaticThumbSrcDoc(rawHtml: string, manifest: MirvoBundleManifest): string {
  const withSdk = injectMirvoRuntimeSdk(rawHtml, manifest);
  const freezeShim = `<script id="mirvo-thumb-freeze">(function(){var n=0,r=window.requestAnimationFrame;window.requestAnimationFrame=function(cb){if(++n<=4&&r){return r(cb);}return 0;};window.setInterval=function(){return 0;};})();</script><style id="mirvo-thumb-style">html,body{background:#F8FAFC!important;overflow:hidden!important;pointer-events:none!important;margin:0!important;padding:0!important;width:1200px!important;height:700px!important;}</style>`;
  if (/<head[^>]*>/i.test(withSdk)) {
    return withSdk.replace(/<head[^>]*>/i, (m) => `${m}\n${freezeShim}`);
  }
  return `${freezeShim}\n${withSdk}`;
}

const SavedSimulationThumbnail: React.FC<{
  html: string;
  manifest: MirvoBundleManifest;
  title: string;
}> = React.memo(({ html, manifest, title }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<number>(0.16);
  const [loaded, setLoaded] = useState<boolean>(false);

  const hasValidHtml = Boolean(html && html.trim().length >= 120);
  const thumbSrcDoc = useMemo(() => {
    if (!hasValidHtml) return '';
    try {
      return buildStaticThumbSrcDoc(html, manifest);
    } catch {
      return '';
    }
  }, [hasValidHtml, html, manifest]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const syncScale = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setScale(w / 1200);
      }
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
      className="relative w-full aspect-[12/7] rounded-[12px] bg-[#F8FAFC] border border-[#E2E8F0]/90 overflow-hidden mb-3 shrink-0"
    >
      {(!thumbSrcDoc || !loaded) && (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#F8FAFC] to-[#EFF6FF]">
          <div className="w-9 h-9 rounded-[11px] bg-white/90 border border-[#E2E8F0] flex items-center justify-center shadow-xs">
            {renderTopicCategoryIcon(title)}
          </div>
        </div>
      )}
      {thumbSrcDoc && (
        <iframe
          title={`${title} preview`}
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

const EMPTY_CAPTION_STATE: LiveCaptionState = {
  speaker: 'idle',
  phase: 'idle',
  fullText: '',
  revealedChars: 0,
  isStreaming: false,
};

function dedupeRecentLessonsByTopic(items: SavedMirvoLesson[]): SavedMirvoLesson[] {
  const seen = new Set<string>();
  const out: SavedMirvoLesson[] = [];
  for (const item of items) {
    const key = String(item?.topic || '')
      .trim()
      .toLowerCase()
      .replace(/[‘’ʻʼ'`]/g, '')
      .replace(/\s+/g, ' ');
    const dedupeKey = key || item.id;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(item);
    if (out.length >= 4) break;
  }
  return out;
}

function inferMoodFromTutorText(text: string): MirvikMood | null {
  const lower = text.toLowerCase();
  if (/asabimni|baqirma|bezbet|kasofat|nima balo|o['‘ʻ]?ynama/i.test(lower)) {
    return 'angry';
  }
  if (/tentak|kallavaram|uyalmaysanmi|hazillash|miyangni|eeee+y|jinni bo/i.test(lower)) {
    return 'teasing';
  }
  if (/anaaa+|daho|topding|qoyil|barakalla|yashang|bingo|to['‘ʻ]?g['‘ʻ]?ri top/i.test(lower)) {
    return 'celebrate';
  }
  if (/ana ko['‘ʻ]?rdingmi|mana qara|ochildi|yondi|e['‘ʻ]?tibor ber/i.test(lower)) {
    return 'eureka';
  }
  if (/\?\s*$/.test(text.trim())) {
    return 'thinking';
  }
  return null;
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

const MAX_TOPIC_INPUT_CHARS = 2000;

function deriveShortTopicLabel(rawInput: string): string {
  const flat = String(rawInput || '').replace(/\s+/g, ' ').trim();
  if (flat.length <= 48) return flat;
  const firstClause = flat.split(/(?:[.!?]\s+|\n)/)[0]?.trim() || flat;
  const candidate = firstClause.length <= 52 ? firstClause : flat;
  if (candidate.length <= 52) return candidate;
  const words = candidate.split(' ');
  let acc = '';
  for (const w of words) {
    const next = acc ? `${acc} ${w}` : w;
    if (next.length > 44) break;
    acc = next;
  }
  return (acc || candidate.slice(0, 44)).replace(/[,;:\-–—]+$/, '').trim() + '…';
}

/**
 * Splits a natural user input into `{ topic, displayLabel, userContext, fullPrompt }`:
 * - Short single-line inputs keep explicit `Topic — analogy` separation.
 * - Long paragraphs/essays (> 90 chars or multi-sentence) are NEVER chopped at the first comma:
 *   the full text flows intact to AI, while the header shows a crisp readable label.
 */
function parseTopicAndContext(rawInput: string): {
  topic: string;
  displayLabel: string;
  userContext: string;
  fullPrompt: string;
} {
  const clean = rawInput.replace(/\r\n/g, '\n').trim().slice(0, MAX_TOPIC_INPUT_CHARS);
  const isLongOrMultiSentence =
    clean.length > 90 || clean.includes('\n') || /[.!?]\s+\S/.test(clean);

  if (!isLongOrMultiSentence) {
    const sepMatch = clean.match(/^(.+?)\s*(?:—|--|\||:|,|bilan|misolida)\s+(.+)$/i);
    if (sepMatch && sepMatch[1].trim().length >= 3 && sepMatch[2].trim().length >= 3) {
      const t = sepMatch[1].trim();
      const c = sepMatch[2].trim();
      return {
        topic: t,
        displayLabel: deriveShortTopicLabel(t),
        userContext: c,
        fullPrompt: clean,
      };
    }
    return {
      topic: clean,
      displayLabel: deriveShortTopicLabel(clean),
      userContext: '',
      fullPrompt: clean,
    };
  }

  return {
    topic: deriveShortTopicLabel(clean),
    displayLabel: deriveShortTopicLabel(clean),
    userContext: clean.replace(/\s+/g, ' ').trim(),
    fullPrompt: clean,
  };
}

/**
 * Mirvo Pure 2-Model Full-Screen Flow (`models/gemini-4-live` + `gemini-4-hydrogen` MEDIUM):
 * 1. `ENTRY`: Liquid-glass welcome & single natural topic launcher.
 * 2. `LIVE_BRIDGE`: Text-free `100vw × 100dvh` `#FAF8F5` open stage with top-left `← Topic`
 *    and centered audio-reactive 3D Mirvik conversing live while `gemini-4-hydrogen` MEDIUM builds.
 * 3. `LIVE_SIM`: Silent iframe pre-mount -> ready ack -> zero-cutoff `[SIMULATION_READY]` ->
 *    520ms GPU glide of Mirvik to compact bottom-right corner as full-bleed interactive SVG reveals.
 */
export const App: React.FC = () => {
  const [stage, setStage] = useState<MirvoStageState>('ENTRY');
  const [inputValue, setInputValue] = useState<string>('');
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [isMicMuted, setIsMicMuted] = useState<boolean>(true);
  const [liveCaption, setLiveCaption] = useState<LiveCaptionState>(EMPTY_CAPTION_STATE);
  const [mirvikMood, setMirvikMood] = useState<MirvikMood>('friendly');
  const [reactionNonce, setReactionNonce] = useState<number>(1);
  const [simulations, setSimulations] = useState<SessionSimulationItem[]>([]);
  const [activeSimIndex, setActiveSimIndex] = useState<number>(0);
  const [regenTargetAnalogy, setRegenTargetAnalogy] = useState<string | null>(null);
  const [activeTopic, setActiveTopic] = useState<string>('');
  const [activeFullPrompt, setActiveFullPrompt] = useState<string>('');
  const [topicPopoverOpen, setTopicPopoverOpen] = useState<boolean>(false);
  const [activeUserContext, setActiveUserContext] = useState<string>('');
  const [simBuildFailed, setSimBuildFailed] = useState<boolean>(false);
  const [composerExpanded, setComposerExpanded] = useState<boolean>(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authGateOpen, setAuthGateOpen] = useState<boolean>(false);
  const [isGuestTrial, setIsGuestTrial] = useState<boolean>(false);
  const [guestTrialRecord, setGuestTrialRecord] = useState<GuestTrialRecord | null>(() =>
    readGuestTrialRecord()
  );
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);
  const serverClockOffsetRef = useRef<number>(0);
  const [cooldownNowMs, setCooldownNowMs] = useState<number>(() => Date.now());
  const [authInitialView, setAuthInitialView] = useState<'landing' | 'auth'>('landing');
  const [authInitialNotice, setAuthInitialNotice] = useState<string>('');
  const [authCarriedTopic, setAuthCarriedTopic] = useState<string>('');
  const [userProfile, setUserProfile] = useState<MirvoUserProfile | null>(null);
  const [recentLessons, setRecentLessons] = useState<SavedMirvoLesson[]>([]);
  const [starterDemoPreviews, setStarterDemoPreviews] = useState<
    Record<string, { title: string; html: string; manifest: MirvoBundleManifest }>
  >({});
  const [googleLinkNotice, setGoogleLinkNotice] = useState<string>('');
  const [googleLinking, setGoogleLinking] = useState<boolean>(false);
  const [accountPlan, setAccountPlan] = useState<'free' | 'pro'>('free');
  const [proUntilMs, setProUntilMs] = useState<number | null>(null);
  const [accountSession, setAccountSession] = useState<AccountLessonSession | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<MirvoPaymentDisplayConfig | null>(null);
  const [proModalOpen, setProModalOpen] = useState<boolean>(false);
  const [proModalReasonUz, setProModalReasonUz] = useState<string>('');
  const [cooldownBannerUz, setCooldownBannerUz] = useState<string>('');
  const pendingProCheckoutRef = useRef<boolean>(false);
  const authInitializedRef = useRef<boolean>(false);

  const iframeElsRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const controllersMapRef = useRef<Map<string, VisualHostController>>(new Map());
  const initializedSimIdsRef = useRef<Set<string>>(new Set());
  const readyTimersMapRef = useRef<Map<string, number>>(new Map());
  const simulationsRef = useRef<SessionSimulationItem[]>([]);
  const activeSimIdRef = useRef<string | null>(null);
  const activeTopicRef = useRef<string>('');

  const hostControllerRef = useRef<VisualHostController | null>(null);
  const runtimeRouterRef = useRef<MirvoRuntimeRouter | null>(null);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const regenAbortRef = useRef<AbortController | null>(null);
  const regenInFlightRef = useRef<boolean>(false);
  const regenCountRef = useRef<number>(0);
  const userTouchTimerRef = useRef<number | null>(null);
  const activeRunIdRef = useRef<number>(0);
  const prewarmTriggeredRef = useRef<boolean>(false);
  const lastTypingWarmupRef = useRef<number>(0);
  const activeHoldPointerIdRef = useRef<number | null>(null);
  const spaceHoldActiveRef = useRef<boolean>(false);

  // Pro active lesson = 10:00 (600s) + 45m backend cooldown; Free = 01:00 (60s) + 5h backend cooldown
  const PRO_LESSON_DURATION_SEC = 10 * 60;
  const LESSON_DURATION_SEC = PRO_LESSON_DURATION_SEC;
  const [lessonSecondsLeft, setLessonSecondsLeft] = useState<number>(PRO_LESSON_DURATION_SEC);
  const [lessonExpired, setLessonExpired] = useState<boolean>(false);
  const lessonDeadlineRef = useRef<number>(0);

  const syncAccountPlanFromServer = useCallback(async () => {
    try {
      const idToken = await mirvoAuth.currentUser?.getIdToken().catch(() => null);
      const resp = await fetch('/api/chat?mode=account_plan_status', {
        method: 'GET',
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        ok?: boolean;
        serverNowMs?: number;
        plan?: 'free' | 'pro';
        proUntilMs?: number | null;
        session?: AccountLessonSession | null;
        payment?: MirvoPaymentDisplayConfig | null;
      };
      if (!data?.ok) return;
      if (typeof data.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
        const nextOffset = data.serverNowMs - Date.now();
        serverClockOffsetRef.current = nextOffset;
        setServerClockOffsetMs(nextOffset);
        setCooldownNowMs(Date.now());
      }
      setAccountPlan(data.plan === 'pro' ? 'pro' : 'free');
      setProUntilMs(typeof data.proUntilMs === 'number' ? data.proUntilMs : null);
      setAccountSession(data.session ?? null);
      if (data.payment) setPaymentConfig(data.payment);
    } catch {
      // Keep current state when offline; re-syncs automatically on focus
    }
  }, []);

  const applyServerTrialSnapshot = useCallback(
    (trial: GuestTrialRecord | null, serverNowMs?: number) => {
      let nextOffset = serverClockOffsetRef.current;
      if (typeof serverNowMs === 'number' && Number.isFinite(serverNowMs)) {
        nextOffset = serverNowMs - Date.now();
        serverClockOffsetRef.current = nextOffset;
        setServerClockOffsetMs(nextOffset);
      }
      const effectiveNow = Date.now() + nextOffset;
      setCooldownNowMs(Date.now());
      if (!trial || (trial.resetAtMs && effectiveNow >= trial.resetAtMs)) {
        clearGuestTrialRecord();
        setGuestTrialRecord(null);
        return null;
      }
      writeGuestTrialRecord(trial);
      setGuestTrialRecord(trial);
      return trial;
    },
    []
  );

  const syncGuestTrialFromServer = useCallback(async () => {
    try {
      const resp = await fetch('/api/chat?mode=guest_trial_status', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        ok?: boolean;
        serverNowMs?: number;
        trial?: GuestTrialRecord | null;
      };
      if (data?.ok) {
        applyServerTrialSnapshot(data.trial ?? null, data.serverNowMs);
      }
    } catch {
      // Keep local mirror when offline; next foreground check re-syncs with server
    }
  }, [applyServerTrialSnapshot]);

  simulationsRef.current = simulations;
  activeTopicRef.current = activeTopic;

  const sessionContext = useMemo(() => createSessionContext(), []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || stage !== 'ENTRY') return;
    if (!inputValue) {
      el.style.height = '';
      if (composerExpanded) setComposerExpanded(false);
      return;
    }
    el.style.height = 'auto';
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
    const maxHeight = composerExpanded
      ? Math.min(typeof window !== 'undefined' ? Math.round(window.innerHeight * 0.44) : 340, 380)
      : isMobile
        ? 148
        : 184;
    const minHeight = composerExpanded ? (isMobile ? 210 : 260) : 52;
    const nextHeight = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = `${nextHeight}px`;
  }, [composerExpanded, inputValue, stage]);

  const clearAllReadyTimers = useCallback(() => {
    readyTimersMapRef.current.forEach((timerId) => {
      window.clearTimeout(timerId);
    });
    readyTimersMapRef.current.clear();
  }, []);

  const clearSingleReadyTimer = useCallback((simId: string) => {
    const timerId = readyTimersMapRef.current.get(simId);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      readyTimersMapRef.current.delete(simId);
    }
  }, []);

  const destroyAllControllers = useCallback(() => {
    controllersMapRef.current.forEach((ctrl) => {
      ctrl.destroy();
    });
    controllersMapRef.current.clear();
    initializedSimIdsRef.current.clear();
    iframeElsRef.current.clear();
    hostControllerRef.current = null;
    activeSimIdRef.current = null;
  }, []);

  const clearUserTouchTimer = useCallback(() => {
    if (userTouchTimerRef.current !== null) {
      window.clearTimeout(userTouchTimerRef.current);
      userTouchTimerRef.current = null;
    }
  }, []);

  const teardownActiveSession = useCallback(() => {
    activeRunIdRef.current += 1;
    clearAllReadyTimers();
    clearUserTouchTimer();
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
      prepareAbortRef.current = null;
    }
    if (regenAbortRef.current) {
      regenAbortRef.current.abort();
      regenAbortRef.current = null;
    }
    regenInFlightRef.current = false;
    regenCountRef.current = 0;
    geminiLiveController.setSimulationPreparing(false);
    geminiLiveController.disconnect();
    if (runtimeRouterRef.current) {
      runtimeRouterRef.current.detachVisualTarget();
      runtimeRouterRef.current = null;
    }
    destroyAllControllers();
    setSimulations([]);
    setActiveSimIndex(0);
    setRegenTargetAnalogy(null);
    setIsSpeaking(false);
    setAudioLevel(0);
    setMicLevel(0);
    setIsMicMuted(true);
    setLiveCaption(EMPTY_CAPTION_STATE);
    setMirvikMood('friendly');
    setActiveTopic('');
    setActiveUserContext('');
    setSimBuildFailed(false);
    prewarmTriggeredRef.current = false;
    lastTypingWarmupRef.current = 0;
    lessonDeadlineRef.current = 0;
    setLessonSecondsLeft(LESSON_DURATION_SEC);
    setLessonExpired(false);
    setIsGuestTrial(false);
    setStage('ENTRY');
  }, [LESSON_DURATION_SEC, clearAllReadyTimers, clearUserTouchTimer, destroyAllControllers]);

  // Subscribe to Firebase Auth & hydrate personalized Firestore profile + saved lessons
  useEffect(() => {
    const unsubAuth = subscribeMirvoAuth((nextUser) => {
      const isVerifiedSession = Boolean(
        nextUser && (nextUser.isAnonymous || isMirvoEmailVerified(nextUser))
      );

      if (!authInitializedRef.current) {
        authInitializedRef.current = true;
        setAuthUser(nextUser);
        setAuthGateOpen(!isVerifiedSession);
        setAuthReady(true);
      } else {
        setAuthUser(nextUser);
        if (!isVerifiedSession) {
          setAuthGateOpen(true);
        }
      }

      if (nextUser && isVerifiedSession) {
        setIsGuestTrial(false);
        setAuthInitialView('landing');
        setAuthInitialNotice('');
        if (pendingProCheckoutRef.current) {
          pendingProCheckoutRef.current = false;
          setProModalReasonUz('');
          setProModalOpen(true);
        }
        void syncMirvoUserProfile(nextUser).then((prof) => {
          if (prof) setUserProfile(prof);
        });
        void fetchRecentMirvoLessons(nextUser, 12).then((items) => {
          setRecentLessons(dedupeRecentLessonsByTopic(items));
        });
      } else {
        setUserProfile(null);
        setRecentLessons([]);
      }
    });

    return () => unsubAuth();
  }, []);

  // Hydrate true backend 5-hour guest trial state on load, returning to ENTRY, and tab focus
  useEffect(() => {
    if (authUser && !authGateOpen) return;
    if (stage !== 'ENTRY') return;
    void syncGuestTrialFromServer();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void syncGuestTrialFromServer();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [authGateOpen, authUser, stage, syncGuestTrialFromServer]);

  // Hydrate server-verified payment card config & Free/Pro plan on ENTRY (both visitors & signed-in users)
  useEffect(() => {
    if (stage !== 'ENTRY') return;
    void syncAccountPlanFromServer();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void syncAccountPlanFromServer();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [authGateOpen, authUser, stage, syncAccountPlanFromServer]);

  // Live 1s ticker for authenticated account cooldown (Free 5h or Pro 45m)
  useEffect(() => {
    if (!accountSession?.exhausted || !accountSession.resetAtMs) return;
    const resetTarget = accountSession.resetAtMs;
    const id = window.setInterval(() => {
      const now = Date.now();
      setCooldownNowMs(now);
      if (now + serverClockOffsetRef.current >= resetTarget) {
        setAccountSession(null);
        setCooldownBannerUz('');
        void syncAccountPlanFromServer();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [accountSession?.exhausted, accountSession?.resetAtMs, syncAccountPlanFromServer]);

  // Live 1s ticker while 5-hour guest trial cooldown is active; auto-unlocks once true server 5 hours pass
  useEffect(() => {
    if (!guestTrialRecord?.exhausted || !guestTrialRecord.resetAtMs) return;
    const resetTarget = guestTrialRecord.resetAtMs;
    const id = window.setInterval(() => {
      const now = Date.now();
      setCooldownNowMs(now);
      if (now + serverClockOffsetRef.current >= resetTarget) {
        clearGuestTrialRecord();
        setGuestTrialRecord(null);
        void syncGuestTrialFromServer();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [guestTrialRecord?.exhausted, guestTrialRecord?.resetAtMs, syncGuestTrialFromServer]);

  // Preload 1st-frame visual previews for the 4 flagship starter simulations
  useEffect(() => {
    let alive = true;
    void Promise.allSettled(
      STARTER_TOPICS.map(async (st) => {
        const resp = await fetch(`/demos/${st.demoSlug}.json`);
        if (!resp.ok) return null;
        return (await resp.json()) as {
          slug: string;
          title: string;
          html: string;
          manifest: MirvoBundleManifest;
        };
      })
    ).then((results) => {
      if (!alive) return;
      const map: Record<string, { title: string; html: string; manifest: MirvoBundleManifest }> =
        {};
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value?.slug && r.value?.html && r.value?.manifest) {
          map[r.value.slug] = {
            title: r.value.title,
            html: r.value.html,
            manifest: r.value.manifest,
          };
        }
      }
      if (Object.keys(map).length > 0) setStarterDemoPreviews(map);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Strict active lesson / 1-minute guest trial countdown (zero background Modal GPU warmup!)
  useEffect(() => {
    if (stage === 'ENTRY' || lessonExpired) return;
    if (lessonDeadlineRef.current <= 0) {
      lessonDeadlineRef.current = Date.now() + LESSON_DURATION_SEC * 1000;
    }

    const tickTimer = () => {
      const rem = Math.max(0, Math.ceil((lessonDeadlineRef.current - Date.now()) / 1000));
      setLessonSecondsLeft(rem);

      if (isGuestTrial) {
        const effectiveNow = Date.now() + serverClockOffsetRef.current;
        const currentRec = readGuestTrialRecord(effectiveNow);
        if (currentRec) {
          const isNowExhausted = rem <= 0;
          const updated: GuestTrialRecord = {
            ...currentRec,
            remainingSec: isNowExhausted ? 0 : rem,
            exhausted: isNowExhausted,
          };
          writeGuestTrialRecord(updated);
          setGuestTrialRecord(updated);
          if (isNowExhausted) {
            setCooldownNowMs(Date.now());
          }
        }
      }

      if (rem <= 0) {
        window.clearInterval(countdownId);
        clearUserTouchTimer();
        activeHoldPointerIdRef.current = null;
        spaceHoldActiveRef.current = false;
        if (prepareAbortRef.current) {
          prepareAbortRef.current.abort();
          prepareAbortRef.current = null;
        }
        if (regenAbortRef.current) {
          regenAbortRef.current.abort();
          regenAbortRef.current = null;
        }
        geminiLiveController.setSimulationPreparing(false);
        geminiLiveController.disconnect();
        setIsMicMuted(true);
        setIsSpeaking(false);
        setAudioLevel(0);
        setMicLevel(0);
        setLessonExpired(true);
        if (isGuestTrial) {
          void syncGuestTrialFromServer();
        } else {
          void syncAccountPlanFromServer();
        }
      }
    };

    const countdownId = window.setInterval(tickTimer, 1000);
    tickTimer();

    return () => {
      window.clearInterval(countdownId);
    };
  }, [
    LESSON_DURATION_SEC,
    clearUserTouchTimer,
    isGuestTrial,
    lessonExpired,
    stage,
    syncAccountPlanFromServer,
    syncGuestTrialFromServer,
  ]);

  // Subscribe to 60fps AnalyserNode speaking energy, live mic level & mood cues from Gemini 4 Live
  useEffect(() => {
    const unsub = geminiLiveController.subscribe({
      onSpeakingChange: (speaking, level) => {
        setIsSpeaking(speaking);
        setAudioLevel(level);
      },
      onMicLevelChange: (level) => {
        setMicLevel(level);
      },
      onMicStateChange: (muted) => {
        setIsMicMuted(muted);
      },
      onCaptionChange: (nextCaption) => {
        setLiveCaption(nextCaption);
      },
      onStateChange: (nextState) => {
        if (nextState === 'disconnected') {
          setIsSpeaking(false);
          setAudioLevel(0);
          setMicLevel(0);
          setLiveCaption(EMPTY_CAPTION_STATE);
        }
      },
      onMirvikMoodChange: (nextMood) => {
        setMirvikMood(nextMood);
        setReactionNonce((n) => n + 1);
      },
      onMirvikTranscript: (text) => {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        const inferred = inferMoodFromTutorText(clean);
        if (inferred) {
          setMirvikMood((prev) => (prev === inferred ? prev : inferred));
        }
      },
    });
    return () => {
      unsub();
      teardownActiveSession();
    };
  }, [teardownActiveSession]);

  /**
   * Silent iframe pre-mount handshake for both Simulation 1 (3s timeout) and In-Window Regenerations (5s timeout):
   * - Never unmounts Simulation 1 during regeneration;
   * - On failure/timeout of regeneration, cleanly dismisses frosted veil, preserves Simulation 1,
   *   and notifies Mirvik via `notifyRegenerationFailed()`.
   */
  const handleSimIframeLoad = useCallback(
    (sim: SessionSimulationItem) => {
      if (initializedSimIdsRef.current.has(sim.id)) return;
      const runId = activeRunIdRef.current;
      const iframe = iframeElsRef.current.get(sim.id);
      const router = runtimeRouterRef.current;
      if (!iframe || !router) return;

      initializedSimIdsRef.current.add(sim.id);
      clearSingleReadyTimer(sim.id);

      const controller = new VisualHostController();
      controllersMapRef.current.set(sim.id, controller);
      let settled = false;

      const handleMountFailure = () => {
        if (settled) return;
        settled = true;
        clearSingleReadyTimer(sim.id);

        if (activeRunIdRef.current !== runId) {
          controller.destroy();
          controllersMapRef.current.delete(sim.id);
          initializedSimIdsRef.current.delete(sim.id);
          iframeElsRef.current.delete(sim.id);
          return;
        }

        // For saved simulations that already contain rendered HTML, NEVER delete the iframe
        // or strand the user on LIVE_BRIDGE — reveal the simulation directly instead.
        if (sim.isSaved) {
          activeSimIdRef.current = sim.id;
          hostControllerRef.current = controller;
          router.attachVisualTarget(sim.manifest, controller);
          setSimulations((prev) => {
            const next = prev.map((item) => (item.id === sim.id ? { ...item, ready: true } : item));
            const idxInAll = next.findIndex((item) => item.id === sim.id);
            if (idxInAll >= 0) setActiveSimIndex(idxInAll);
            return next;
          });
          if (sim.analogy) {
            sessionContext.recordAnalogyUsed(sim.analogy);
          }
          geminiLiveController.injectSimulationReady(sim.manifest);
          setSimBuildFailed(false);
          setStage('LIVE_SIM');
          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
          return;
        }

        controller.destroy();
        controllersMapRef.current.delete(sim.id);
        initializedSimIdsRef.current.delete(sim.id);
        iframeElsRef.current.delete(sim.id);

        setSimulations((prev) => prev.filter((item) => item.id !== sim.id));

        if (sim.isRegen) {
          regenInFlightRef.current = false;
          setRegenTargetAnalogy(null);
          geminiLiveController.notifyRegenerationFailed(sim.analogy);
        } else {
          setSimBuildFailed(true);
          geminiLiveController.setSimulationPreparing(false);
        }
      };

      const unsubErr = controller.onEvent((ev) => {
        if (ev.type === 'error' && !settled && !sim.isSaved) {
          unsubErr();
          handleMountFailure();
        }
      });

      const timeoutMs = sim.isRegen
        ? REGEN_IFRAME_READY_TIMEOUT_MS
        : sim.isSaved
          ? 2200
          : IFRAME_READY_TIMEOUT_MS;
      const timerId = window.setTimeout(() => {
        unsubErr();
        handleMountFailure();
      }, timeoutMs);
      readyTimersMapRef.current.set(sim.id, timerId);

      void controller
        .connectToIframe(iframe)
        .then(async () => {
          if (settled || activeRunIdRef.current !== runId) {
            unsubErr();
            return;
          }
          settled = true;
          clearSingleReadyTimer(sim.id);
          unsubErr();

          await controller.setMode('interact');
          if (activeRunIdRef.current !== runId) return;

          controller.onEvent((ev) => {
            if (activeRunIdRef.current !== runId || activeSimIdRef.current !== sim.id) return;
            if (ev.type === 'stepEntered' && ev.stepId) {
              geminiLiveController.setCurrentStepId(ev.stepId);
            } else if (ev.type === 'paramChanged' && ev.by === 'user') {
              clearUserTouchTimer();
              const nextParams = { ...ev.params };
              const nextDerived = { ...ev.derived };
              userTouchTimerRef.current = window.setTimeout(() => {
                userTouchTimerRef.current = null;
                if (activeRunIdRef.current !== runId || activeSimIdRef.current !== sim.id) return;
                setMirvikMood('celebrate');
                setReactionNonce((n) => n + 1);
                geminiLiveController.notifyUserTouchAction(nextParams, nextDerived);
              }, 420);
            }
          });

          activeSimIdRef.current = sim.id;
          hostControllerRef.current = controller;
          router.attachVisualTarget(sim.manifest, controller);

          let resolvedOrderNumber = 1;
          setSimulations((prev) => {
            const next = prev.map((item) => (item.id === sim.id ? { ...item, ready: true } : item));
            const readyList = next.filter((item) => item.ready);
            const idxInAll = next.findIndex((item) => item.id === sim.id);
            resolvedOrderNumber = Math.max(
              1,
              readyList.findIndex((item) => item.id === sim.id) + 1
            );
            if (idxInAll >= 0) {
              setActiveSimIndex(idxInAll);
            }
            return next;
          });

          const latestStepId =
            controller.getLatestState()?.stepId || sim.manifest.steps?.[0]?.id || null;
          geminiLiveController.setCurrentStepId(latestStepId);

          if (sim.isRegen) {
            regenCountRef.current += 1;
            regenInFlightRef.current = false;
            setRegenTargetAnalogy(null);
            sessionContext.recordAnalogyUsed(sim.analogy);
            geminiLiveController.injectNewSimulationReady(
              sim.manifest,
              sim.analogy,
              resolvedOrderNumber
            );
          } else {
            if (sim.analogy) {
              sessionContext.recordAnalogyUsed(sim.analogy);
            }
            geminiLiveController.injectSimulationReady(sim.manifest);
            setStage('LIVE_SIM');
          }

          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
        })
        .catch(() => {
          unsubErr();
          handleMountFailure();
        });
    },
    [clearSingleReadyTimer, clearUserTouchTimer, sessionContext]
  );

  const handleSwitchSimulation = useCallback((targetIdx: number) => {
    const targetSim = simulationsRef.current[targetIdx];
    if (!targetSim || !targetSim.ready || activeSimIdRef.current === targetSim.id) return;

    const targetController = controllersMapRef.current.get(targetSim.id);
    const router = runtimeRouterRef.current;
    if (!targetController || !router) return;

    activeSimIdRef.current = targetSim.id;
    hostControllerRef.current = targetController;
    setActiveSimIndex(targetIdx);
    router.attachVisualTarget(targetSim.manifest, targetController);

    const latestStepId =
      targetController.getLatestState()?.stepId || targetSim.manifest.steps?.[0]?.id || null;
    geminiLiveController.setCurrentStepId(latestStepId);

    const readyOrder =
      simulationsRef.current.filter((s) => s.ready).findIndex((s) => s.id === targetSim.id) + 1;
    const labelUz = targetIdx === 0 ? 'Asosiy dars' : targetSim.analogy || targetSim.title;
    geminiLiveController.notifySwitchedSimulation(
      targetSim.manifest,
      labelUz,
      Math.max(1, readyOrder)
    );
    setMirvikMood('teacher');
    setReactionNonce((n) => n + 1);
  }, []);

  // Pure Hold-to-Talk: press & hold Red Mic button (or Space key on PC) to record; release -> Mirvik speaks immediately!
  const handleMicHoldStart = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (lessonExpired) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (activeHoldPointerIdRef.current !== null) return;
      activeHoldPointerIdRef.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if browser does not support capture on this pointer
      }
      const nextMuted = geminiLiveController.startManualRecording();
      setIsMicMuted(nextMuted);
    },
    [lessonExpired]
  );

  const handleMicHoldEnd = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (activeHoldPointerIdRef.current !== e.pointerId) return;
    activeHoldPointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const nextMuted = geminiLiveController.finishManualRecordingAndSend();
    setIsMicMuted(nextMuted);
  }, []);

  // Optional PC keyboard Hold-to-Talk (`Space` key held -> record, released -> Mirvik replies!)
  useEffect(() => {
    if (stage === 'ENTRY' || lessonExpired) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      e.preventDefault();
      if (spaceHoldActiveRef.current) return;
      spaceHoldActiveRef.current = true;
      const nextMuted = geminiLiveController.startManualRecording();
      setIsMicMuted(nextMuted);
    };

    const releaseSpaceHold = () => {
      if (!spaceHoldActiveRef.current) return;
      spaceHoldActiveRef.current = false;
      const nextMuted = geminiLiveController.finishManualRecordingAndSend();
      setIsMicMuted(nextMuted);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      e.preventDefault();
      releaseSpaceHold();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseSpaceHold);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseSpaceHold);
      spaceHoldActiveRef.current = false;
    };
  }, [lessonExpired, stage]);

  const handleInputChange = useCallback((val: string) => {
    setInputValue(val);
  }, []);

  const launchSimulationPrepare = useCallback((runId: number, topic: string, userContext: string) => {
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
    }
    const ac = new AbortController();
    prepareAbortRef.current = ac;
    setSimBuildFailed(false);
    geminiLiveController.setSimulationPreparing(true);

    void (async () => {
      for (let attempt = 0; attempt <= PREPARE_RETRY_DELAYS_MS.length; attempt++) {
        if (ac.signal.aborted || activeRunIdRef.current !== runId) return;
        try {
          const idToken = await mirvoAuth.currentUser?.getIdToken().catch(() => null);
          const resp = await fetch('/api/lesson/prepare', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
            },
            credentials: 'same-origin',
            body: JSON.stringify({ topic, userContext }),
            signal: ac.signal,
          });
          if (!resp.ok) {
            if (
              (resp.status === 500 || resp.status === 502 || resp.status === 503) &&
              attempt < PREPARE_RETRY_DELAYS_MS.length &&
              !ac.signal.aborted &&
              activeRunIdRef.current === runId
            ) {
              const okWait = await waitWithAbort(PREPARE_RETRY_DELAYS_MS[attempt], ac.signal);
              if (okWait) continue;
              return;
            }
            if (activeRunIdRef.current === runId) {
              setSimBuildFailed(true);
              geminiLiveController.setSimulationPreparing(false);
            }
            return;
          }
          const data = (await resp.json()) as {
            ok?: boolean;
            status?: string;
            manifest?: MirvoBundleManifest;
            html?: string;
          };
          if (
            activeRunIdRef.current !== runId ||
            !data.ok ||
            data.status !== 'lesson_ready' ||
            !data.manifest ||
            !data.html
          ) {
            if (activeRunIdRef.current === runId) {
              setSimBuildFailed(true);
              geminiLiveController.setSimulationPreparing(false);
            }
            return;
          }

          const srcDoc = injectMirvoRuntimeSdk(data.html, data.manifest);
          const resolvedTitle = String(data.manifest.titleUz || '').trim();
          if (resolvedTitle) {
            setActiveTopic(resolvedTitle);
          }
          const firstSim: SessionSimulationItem = {
            id: `sim-${runId}-${Date.now()}`,
            title: resolvedTitle || topic,
            analogy: userContext || resolvedTitle || 'Asosiy dars',
            html: data.html,
            srcDoc,
            manifest: data.manifest,
            ready: false,
            isRegen: false,
          };
          setSimulations([firstSim]);
          setActiveSimIndex(0);

          const currentUser = mirvoAuth.currentUser;
          if (currentUser) {
            void saveMirvoLessonToFirestore(currentUser, {
              topic,
              userContext,
              manifest: data.manifest,
              html: data.html,
            }).then((saved) => {
              if (saved) {
                setRecentLessons((prev) =>
                  dedupeRecentLessonsByTopic([saved, ...prev.filter((item) => item.id !== saved.id)])
                );
                setUserProfile((prev) => (prev ? { ...prev, lastTopic: topic } : prev));
              }
            });
          }
          return;
        } catch (err) {
          if (isAbortError(err, ac.signal) || activeRunIdRef.current !== runId) {
            return;
          }
          if (attempt < PREPARE_RETRY_DELAYS_MS.length) {
            const okWait = await waitWithAbort(PREPARE_RETRY_DELAYS_MS[attempt], ac.signal);
            if (okWait) continue;
            return;
          }
          if (activeRunIdRef.current === runId) {
            setSimBuildFailed(true);
            geminiLiveController.setSimulationPreparing(false);
          }
          return;
        }
      }
    })();
  }, []);

  /**
   * Voice-triggered mid-lesson simulation regeneration (`regenerate_simulation` tool handler):
   * - Single-flight lock (`regenInFlightRef`) + max 2 regenerations per session (`regenCountRef`);
   * - Keeps current simulation mounted right inside the same full-screen window underneath a calm frosted veil;
   * - Validates and silently pre-mounts in hidden iframe (5s timeout fallback) before 300ms crossfade.
   */
  const handleVoiceRegenerateSimulation = useCallback(
    ({ newAnalogy, confusionPoint }: RegenerateSimulationRequest): {
      status: RegenerateSimulationAckStatus;
      remainingRegens?: number;
    } => {
      if (regenInFlightRef.current) {
        return { status: 'already_generating' };
      }
      if (regenCountRef.current >= MAX_REGENERATIONS_PER_SESSION) {
        return { status: 'limit_reached', remainingRegens: 0 };
      }

      const topic = activeTopicRef.current.trim();
      if (!topic) {
        return { status: 'not_ready_yet' };
      }

      const runId = activeRunIdRef.current;
      const cleanAnalogy = newAnalogy.trim().slice(0, 140) || 'Yangi sodda misol';
      const cleanConfusion = confusionPoint.trim().slice(0, 220);

      // Safeguard #2: compact previousSummary strictly capped <= 240 chars
      const previousSummary = simulationsRef.current
        .filter((s) => s.ready)
        .map((s, idx) => `${idx + 1}) ${s.title}${s.analogy ? ` [${s.analogy}]` : ''}`)
        .join('; ')
        .slice(0, 240);

      regenInFlightRef.current = true;
      setRegenTargetAnalogy(cleanAnalogy);
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);

      if (regenAbortRef.current) {
        regenAbortRef.current.abort();
      }
      const ac = new AbortController();
      regenAbortRef.current = ac;

      void (async () => {
        const retryDelays = [1800] as const;
        for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
          if (ac.signal.aborted || activeRunIdRef.current !== runId) return;
          try {
            const idToken = await mirvoAuth.currentUser?.getIdToken().catch(() => null);
            const resp = await fetch('/api/lesson/prepare', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
              },
              credentials: 'same-origin',
              body: JSON.stringify({
                topic,
                userContext: cleanAnalogy,
                newAnalogy: cleanAnalogy,
                confusionPoint: cleanConfusion,
                previousSummary,
              }),
              signal: ac.signal,
            });

            if (!resp.ok) {
              if (
                (resp.status === 500 || resp.status === 502 || resp.status === 503) &&
                attempt < retryDelays.length &&
                !ac.signal.aborted &&
                activeRunIdRef.current === runId
              ) {
                const okWait = await waitWithAbort(retryDelays[attempt], ac.signal);
                if (okWait) continue;
                return;
              }
              if (activeRunIdRef.current === runId) {
                regenInFlightRef.current = false;
                setRegenTargetAnalogy(null);
                geminiLiveController.notifyRegenerationFailed(cleanAnalogy);
              }
              return;
            }

            const data = (await resp.json()) as {
              ok?: boolean;
              status?: string;
              manifest?: MirvoBundleManifest;
              html?: string;
            };
            if (
              activeRunIdRef.current !== runId ||
              !data.ok ||
              data.status !== 'lesson_ready' ||
              !data.manifest ||
              !data.html
            ) {
              if (activeRunIdRef.current === runId) {
                regenInFlightRef.current = false;
                setRegenTargetAnalogy(null);
                geminiLiveController.notifyRegenerationFailed(cleanAnalogy);
              }
              return;
            }

            const srcDoc = injectMirvoRuntimeSdk(data.html, data.manifest);
            const regenSim: SessionSimulationItem = {
              id: `regen-${runId}-${Date.now()}`,
              title: data.manifest.titleUz || cleanAnalogy,
              analogy: cleanAnalogy,
              html: data.html,
              srcDoc,
              manifest: data.manifest,
              ready: false,
              isRegen: true,
            };
            setSimulations((prev) => [...prev, regenSim]);

            const currentUser = mirvoAuth.currentUser;
            if (currentUser) {
              void saveMirvoLessonToFirestore(currentUser, {
                topic,
                userContext: cleanAnalogy,
                manifest: data.manifest,
                html: data.html,
              }).then((saved) => {
                if (saved) {
                  setRecentLessons((prev) =>
                    dedupeRecentLessonsByTopic([saved, ...prev.filter((item) => item.id !== saved.id)])
                  );
                }
              });
            }
            return;
          } catch (err) {
            if (isAbortError(err, ac.signal) || activeRunIdRef.current !== runId) {
              return;
            }
            if (attempt < retryDelays.length) {
              const okWait = await waitWithAbort(retryDelays[attempt], ac.signal);
              if (okWait) continue;
              return;
            }
            if (activeRunIdRef.current === runId) {
              regenInFlightRef.current = false;
              setRegenTargetAnalogy(null);
              geminiLiveController.notifyRegenerationFailed(cleanAnalogy);
            }
            return;
          }
        }
      })();

      return {
        status: 'started',
        remainingRegens: Math.max(0, MAX_REGENERATIONS_PER_SESSION - regenCountRef.current - 1),
      };
    },
    []
  );

  const handleRetrySimulation = useCallback(() => {
    if (!activeTopic) return;
    launchSimulationPrepare(activeRunIdRef.current, activeTopic, activeUserContext);
  }, [activeTopic, activeUserContext, launchSimulationPrepare]);

  const startAccountLessonOnServer = useCallback(
    async (
      isCustomTopic: boolean
    ): Promise<{ durationSec: number; expiresAtMs: number } | null> => {
      setCooldownBannerUz('');
      const idToken = await mirvoAuth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) return null;

      try {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          credentials: 'same-origin',
          body: JSON.stringify({
            mode: 'lesson_session_start',
            isCustomTopic,
          }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          code?: string;
          plan?: 'free' | 'pro';
          serverNowMs?: number;
          session?: AccountLessonSession | null;
          error?: string;
        };

        if (typeof data?.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
          const nextOffset = data.serverNowMs - Date.now();
          serverClockOffsetRef.current = nextOffset;
          setServerClockOffsetMs(nextOffset);
          setCooldownNowMs(Date.now());
        }
        if (data?.plan) {
          setAccountPlan(data.plan);
        }
        if (data?.session !== undefined) {
          setAccountSession(data.session ?? null);
        }

        if (!resp.ok || !data?.ok || !data.session) {
          if (data?.code === 'pro_required') {
            setProModalReasonUz(
              data.error ||
                'O‘z mavzungizni yozib simulyatsiya yaratish faqat Mirvo Pro tarifida ochiq.'
            );
            setProModalOpen(true);
            return null;
          }
          if (data?.code === 'lesson_cooldown') {
            if (data.plan !== 'pro') {
              const leftHms = data.session?.resetAtMs
                ? formatCooldownHms(
                    data.session.resetAtMs - (Date.now() + serverClockOffsetRef.current)
                  )
                : '';
              setProModalReasonUz(
                leftHms
                  ? `Keyingi bepul sinov ${leftHms} dan keyin ochiladi. Kutmasdan davom etish uchun Mirvo Pro’ga o‘ting.`
                  : 'Bepul 1 daqiqalik limit tugadi — kutmasdan davom etish uchun Mirvo Pro’ga o‘ting.'
              );
              setProModalOpen(true);
            } else {
              const leftHms = data.session?.resetAtMs
                ? formatCooldownHms(
                    data.session.resetAtMs - (Date.now() + serverClockOffsetRef.current)
                  )
                : '45:00';
              setCooldownBannerUz(
                `10 daqiqalik dars yakunlandi — keyingi dars ${leftHms} dan keyin ochiladi.`
              );
            }
            return null;
          }
          setCooldownBannerUz(data?.error || 'Darsni boshlashda xatolik bo‘ldi. Qayta urinib ko‘ring.');
          return null;
        }

        return {
          durationSec: Math.max(1, data.session.remainingSec),
          expiresAtMs: data.session.expiresAtMs,
        };
      } catch {
        setCooldownBannerUz('Internet aloqasini tekshirib qayta urinib ko‘ring.');
        return null;
      }
    },
    []
  );

  /**
   * Launches State 2 (`LIVE_BRIDGE`) with completely decoupled parallel Flow A + Flow B:
   * - Custom topics are strictly Pro-only (`99,000 so‘m/oy`) with 10m active / 45m cooldown!
   */
  const launchTopicPrompt = useCallback(
    async (rawPrompt: string) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed) return;

      if (accountPlan !== 'pro') {
        setProModalReasonUz(
          'O‘z mavzungizni yozib jonli simulyatsiya yaratish faqat Mirvo Pro (99,000 so‘m/oy) tarifida ochiq.'
        );
        setProModalOpen(true);
        return;
      }

      geminiLiveController.unlockPlaybackAudio();
      const started = await startAccountLessonOnServer(true);
      if (!started) return;

      void geminiLiveController.startMicrophoneInGesture();

      const { topic, displayLabel, userContext, fullPrompt } = parseTopicAndContext(trimmed);
      const runId = activeRunIdRef.current + 1;
      activeRunIdRef.current = runId;

      clearAllReadyTimers();
      clearUserTouchTimer();
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
      }
      if (regenAbortRef.current) {
        regenAbortRef.current.abort();
      }
      regenInFlightRef.current = false;
      regenCountRef.current = 0;
      destroyAllControllers();

      sessionContext.initSession({
        manifest: null,
        personaCluster: 'everyday',
        personaLabelUz: userContext || 'kundalik hayot',
        analogySummaryUz: userContext || 'kundalik hayotiy misol',
      });

      const router = createMirvoRuntimeRouter({
        manifest: null,
        controller: null,
        sessionContext,
        includeGenericVisualTools: true,
        includeUtilityTools: true,
        onVisualMutation: () => {
          const stepId = hostControllerRef.current?.getLatestState()?.stepId || null;
          if (stepId) {
            geminiLiveController.setCurrentStepId(stepId);
          }
          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
        },
      });
      runtimeRouterRef.current = router;

      lessonDeadlineRef.current = started.expiresAtMs - serverClockOffsetRef.current;
      setLessonSecondsLeft(started.durationSec);
      setLessonExpired(false);
      setActiveTopic(displayLabel);
      setActiveFullPrompt(fullPrompt);
      setTopicPopoverOpen(false);
      setActiveUserContext(userContext);
      setInputValue('');
      setSimulations([]);
      setActiveSimIndex(0);
      setRegenTargetAnalogy(null);
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);
      setStage('LIVE_BRIDGE');

      // FLOW A — Instant Two-Way Voice Dialogue (`gemini-3-flash-preview` Native Audio + Fish S3 Pro)
      void geminiLiveController.connectLiveBridge({
        topic,
        userContext,
        runtimeRouter: router,
        onRegenerateSimulation: handleVoiceRegenerateSimulation,
      });

      // FLOW B — 100% From-Scratch Studio Full-Screen Simulation (`gemini-4-helium` MEDIUM)
      launchSimulationPrepare(runId, topic, userContext);
    },
    [
      accountPlan,
      clearAllReadyTimers,
      clearUserTouchTimer,
      destroyAllControllers,
      handleVoiceRegenerateSimulation,
      launchSimulationPrepare,
      sessionContext,
      startAccountLessonOnServer,
    ]
  );

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      void launchTopicPrompt(inputValue);
    },
    [inputValue, launchTopicPrompt]
  );

  const handleOpenSavedLesson = useCallback(
    (
      saved: SavedMirvoLesson,
      options?: { guestTrialSlug?: string; durationSec?: number }
    ) => {
      geminiLiveController.unlockPlaybackAudio();
      void geminiLiveController.startMicrophoneInGesture();

      const runId = activeRunIdRef.current + 1;
      activeRunIdRef.current = runId;

      clearAllReadyTimers();
      clearUserTouchTimer();
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
      }
      if (regenAbortRef.current) {
        regenAbortRef.current.abort();
      }
      regenInFlightRef.current = false;
      regenCountRef.current = 0;
      destroyAllControllers();

      sessionContext.initSession({
        manifest: saved.manifest,
        personaCluster: 'everyday',
        personaLabelUz: saved.userContext || 'kundalik hayot',
        analogySummaryUz: saved.userContext || 'kundalik hayotiy misol',
      });

      const router = createMirvoRuntimeRouter({
        manifest: null,
        controller: null,
        sessionContext,
        includeGenericVisualTools: true,
        includeUtilityTools: true,
        onVisualMutation: () => {
          const stepId = hostControllerRef.current?.getLatestState()?.stepId || null;
          if (stepId) {
            geminiLiveController.setCurrentStepId(stepId);
          }
          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
        },
      });
      runtimeRouterRef.current = router;

      const isTrial = Boolean(options?.guestTrialSlug);
      const durationSec = Math.max(
        1,
        Math.floor(options?.durationSec ?? (isTrial ? GUEST_TRIAL_DURATION_SEC : LESSON_DURATION_SEC))
      );

      const srcDoc = injectMirvoRuntimeSdk(saved.html, saved.manifest);
      const savedSimItem: SessionSimulationItem = {
        id: `saved-${saved.id}-${Date.now()}`,
        title: saved.title || saved.topic,
        analogy: saved.userContext || saved.title || 'Asosiy dars',
        html: saved.html,
        srcDoc,
        manifest: saved.manifest,
        ready: false,
        isRegen: false,
        isSaved: true,
      };
      lessonDeadlineRef.current = Date.now() + durationSec * 1000;
      setLessonSecondsLeft(durationSec);
      setLessonExpired(false);
      setIsGuestTrial(isTrial);
      setActiveTopic(saved.title || deriveShortTopicLabel(saved.topic));
      setActiveFullPrompt(saved.userContext || saved.topic);
      setTopicPopoverOpen(false);
      setActiveUserContext(saved.userContext);
      setSimBuildFailed(false);
      setRegenTargetAnalogy(null);
      setMirvikMood('eureka');
      setReactionNonce((n) => n + 1);
      setSimulations([savedSimItem]);
      setActiveSimIndex(0);
      setStage('LIVE_BRIDGE');

      void geminiLiveController.connectLiveBridge({
        topic: saved.topic,
        userContext: saved.userContext,
        runtimeRouter: router,
        preloadedManifest: saved.manifest,
        isGuestTrial: isTrial,
        onTrialExpired: isTrial
          ? (serverTrial, serverNowMs) => {
              applyServerTrialSnapshot(serverTrial, serverNowMs);
              lessonDeadlineRef.current = Date.now();
              setLessonSecondsLeft(0);
              geminiLiveController.disconnect();
              setIsMicMuted(true);
              setIsSpeaking(false);
              setAudioLevel(0);
              setMicLevel(0);
              setLessonExpired(true);
            }
          : undefined,
        onRegenerateSimulation: isTrial ? undefined : handleVoiceRegenerateSimulation,
      });
    },
    [
      LESSON_DURATION_SEC,
      applyServerTrialSnapshot,
      clearAllReadyTimers,
      clearUserTouchTimer,
      destroyAllControllers,
      handleVoiceRegenerateSimulation,
      sessionContext,
    ]
  );

  const handleStartGuestTrialDemo = useCallback(
    async (demo: {
      slug: string;
      topic: string;
      userContext: string;
      title: string;
      manifest: MirvoBundleManifest;
      html: string;
    }) => {
      // Unlock WebAudio synchronously inside the click gesture before awaiting backend check
      geminiLiveController.unlockPlaybackAudio();

      let serverTrial: GuestTrialRecord | null = null;
      let serverStatus = 200;
      let serverCode = '';
      let serverNowMs: number | undefined;

      try {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            mode: 'guest_trial_start',
            slug: demo.slug,
            title: demo.title || demo.topic,
          }),
        });
        serverStatus = resp.status;
        const data = (await resp.json()) as {
          ok?: boolean;
          code?: string;
          serverNowMs?: number;
          trial?: GuestTrialRecord | null;
        };
        serverCode = String(data?.code || '');
        serverNowMs = typeof data?.serverNowMs === 'number' ? data.serverNowMs : undefined;
        serverTrial = applyServerTrialSnapshot(data?.trial ?? null, serverNowMs);
      } catch {
        const localRec = readGuestTrialRecord(Date.now() + serverClockOffsetRef.current);
        if (localRec && (localRec.exhausted || localRec.remainingSec <= 0)) {
          serverStatus = 403;
          serverCode = 'trial_cooldown';
          serverTrial = localRec;
        } else {
          setAuthCarriedTopic(demo.topic);
          setAuthInitialNotice('Internet aloqasini tekshir yoki davom etish uchun hisobga kir.');
          setAuthInitialView('auth');
          return;
        }
      }

      if (serverStatus === 403 || !serverTrial || serverTrial.exhausted || serverTrial.remainingSec <= 0) {
        setAuthCarriedTopic(demo.topic);
        if (serverCode === 'trial_locked_to_slug' && serverTrial) {
          setAuthInitialNotice(
            `1 daqiqalik sinov faqat 1 ta dars («${serverTrial.title}») uchun beriladi — qolgan darslar uchun hisobga kir.`
          );
          setAuthInitialView('auth');
        } else {
          setProModalReasonUz(
            '1 daqiqalik sinov tugadi — 5 soat kutmasdan davom etish va o‘z mavzungizni yozish uchun Mirvo Pro’ga o‘ting.'
          );
          setProModalOpen(true);
          void syncAccountPlanFromServer();
        }
        return;
      }

      handleOpenSavedLesson(
        {
          id: `trial-${demo.slug}`,
          topic: demo.topic,
          userContext: demo.userContext || '',
          title: demo.title || demo.topic,
          html: demo.html,
          manifest: demo.manifest,
          createdAtMs: Date.now(),
        },
        { guestTrialSlug: demo.slug, durationSec: serverTrial.remainingSec }
      );
      if (serverTrial.expiresAtMs) {
        lessonDeadlineRef.current = serverTrial.expiresAtMs - serverClockOffsetRef.current;
      }
    },
    [applyServerTrialSnapshot, handleOpenSavedLesson]
  );

  const handleOpenAuthFromExpiredTrial = useCallback(() => {
    const topicToCarry = activeTopic || guestTrialRecord?.title || '';
    teardownActiveSession();
    setAuthCarriedTopic(topicToCarry);
    setAuthInitialNotice(
      '1 daqiqalik sinov tugadi — Mirvo Pro bilan kutmasdan davom etish uchun hisobga kiring.'
    );
    setAuthInitialView('auth');
    setAuthGateOpen(true);
    void syncGuestTrialFromServer();
  }, [activeTopic, guestTrialRecord?.title, syncGuestTrialFromServer, teardownActiveSession]);

  const handleOpenProFromExpiredTrial = useCallback(() => {
    teardownActiveSession();
    setAuthInitialView('landing');
    setAuthInitialNotice('');
    setProModalReasonUz(
      '1 daqiqalik sinov tugadi — 5 soat kutmasdan davom etish va o‘z mavzungizni yozish uchun Mirvo Pro’ga o‘ting.'
    );
    setProModalOpen(true);
    void syncAccountPlanFromServer();
    void syncGuestTrialFromServer();
  }, [syncAccountPlanFromServer, syncGuestTrialFromServer, teardownActiveSession]);

  const handleOpenSavedLessonWithGate = useCallback(
    async (saved: SavedMirvoLesson) => {
      geminiLiveController.unlockPlaybackAudio();
      const started = await startAccountLessonOnServer(false);
      if (!started) return;
      handleOpenSavedLesson(saved, { durationSec: started.durationSec });
      lessonDeadlineRef.current = started.expiresAtMs - serverClockOffsetRef.current;
    },
    [handleOpenSavedLesson, startAccountLessonOnServer]
  );

  const handleOpenPrebuiltStarter = useCallback(
    async (demoSlug: string, fallbackPrompt: string) => {
      geminiLiveController.unlockPlaybackAudio();
      const started = await startAccountLessonOnServer(false);
      if (!started) return;
      try {
        const resp = await fetch(`/demos/${demoSlug}.json`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const demo = (await resp.json()) as {
          slug: string;
          topic: string;
          userContext: string;
          title: string;
          manifest: MirvoBundleManifest;
          html: string;
        };
        if (!demo?.html || !demo?.manifest) throw new Error('Invalid demo bundle');
        handleOpenSavedLesson(
          {
            id: `demo-${demo.slug}`,
            topic: demo.topic,
            userContext: demo.userContext || '',
            title: demo.title || demo.topic,
            html: demo.html,
            manifest: demo.manifest,
            createdAtMs: Date.now(),
          },
          { durationSec: started.durationSec }
        );
        lessonDeadlineRef.current = started.expiresAtMs - serverClockOffsetRef.current;
      } catch {
        if (accountPlan === 'pro') {
          void launchTopicPrompt(fallbackPrompt);
        }
      }
    },
    [accountPlan, handleOpenSavedLesson, launchTopicPrompt, startAccountLessonOnServer]
  );

  const handleLinkGuestToGoogle = useCallback(async () => {
    if (googleLinking) return;
    setGoogleLinkNotice('');
    setGoogleLinking(true);
    try {
      const upgraded = await signInWithGoogleMirvo();
      setAuthUser(upgraded);
      const prof = await syncMirvoUserProfile(upgraded);
      if (prof) setUserProfile(prof);
    } catch (err) {
      const msg = formatFirebaseAuthErrorUz(err);
      if (!msg.includes('yopildi')) {
        setGoogleLinkNotice(msg);
      }
    } finally {
      setGoogleLinking(false);
    }
  }, [googleLinking]);

  const handleSignOut = useCallback(async () => {
    setGoogleLinkNotice('');
    teardownActiveSession();
    await signOutMirvo().catch(() => {});
  }, [teardownActiveSession]);

  // =========================================================================
  // STATE 1: `ENTRY` — Liquid-Glass Auth Morph -> Personalized Mirvik Stage
  // =========================================================================
  if (stage === 'ENTRY') {
    if (!authReady) {
      return (
        <main
          className="mirvo-root mirvo-entry-shell w-full flex items-center justify-center"
        />
      );
    }

    const needsEmailVerification = Boolean(
      authUser && !authUser.isAnonymous && !isMirvoEmailVerified(authUser)
    );

    if (!authUser || authGateOpen || needsEmailVerification) {
      return (
        <>
          <MirvikGlassAuth
            pendingVerificationUser={needsEmailVerification ? authUser : null}
            guestTrialStatus={guestTrialRecord}
            serverClockOffsetMs={serverClockOffsetMs}
            initialView={authInitialView}
            initialNoticeUz={authInitialNotice}
            initialCarriedTopic={authCarriedTopic}
            onClearInitialAuth={() => {
              setAuthInitialView('landing');
              setAuthInitialNotice('');
            }}
            onOpenProModal={(reasonUz) => {
              setProModalReasonUz(reasonUz || '');
              setProModalOpen(true);
              void syncAccountPlanFromServer();
            }}
            onStartGuestTrial={(demo) => void handleStartGuestTrialDemo(demo)}
            onAuthenticated={(loggedInUser, initialTopic) => {
              setAuthUser(loggedInUser);
              setAuthGateOpen(false);
              setIsGuestTrial(false);
              setAuthInitialView('landing');
              setAuthInitialNotice('');
              if (pendingProCheckoutRef.current) {
                pendingProCheckoutRef.current = false;
                setProModalReasonUz('');
                setProModalOpen(true);
              }
              if (initialTopic && initialTopic.trim()) {
                setInputValue(initialTopic.trim().slice(0, MAX_TOPIC_INPUT_CHARS));
              }
              if (loggedInUser.isAnonymous || isMirvoEmailVerified(loggedInUser)) {
                void syncMirvoUserProfile(loggedInUser).then((prof) => {
                  if (prof) setUserProfile(prof);
                });
                void fetchRecentMirvoLessons(loggedInUser, 12).then((items) => {
                  setRecentLessons(dedupeRecentLessonsByTopic(items));
                });
              }
            }}
          />
          <QuietProCheckoutModal
            open={proModalOpen}
            onClose={() => setProModalOpen(false)}
            isAuthenticated={false}
            plan="free"
            proUntilMs={null}
            payment={paymentConfig}
            reasonUz={proModalReasonUz}
            onRequireAuthForPro={() => {
              pendingProCheckoutRef.current = true;
              setProModalOpen(false);
              setAuthInitialNotice(
                'Hisobingizga kiring — darhol Mirvo Pro chek yuklash oynasi ochiladi.'
              );
              setAuthInitialView('auth');
              setAuthGateOpen(true);
            }}
            onProActivated={(nextProUntilMs, serverNowMs) => {
              setAccountPlan('pro');
              setProUntilMs(nextProUntilMs);
              setAccountSession(null);
              setCooldownBannerUz('');
              if (typeof serverNowMs === 'number') {
                serverClockOffsetRef.current = serverNowMs - Date.now();
                setServerClockOffsetMs(serverClockOffsetRef.current);
              }
              void syncAccountPlanFromServer();
            }}
          />
        </>
      );
    }

    const learnerFirstName = formatCleanLearnerName(
      userProfile?.displayName ||
        authUser.displayName ||
        (authUser.email ? authUser.email.split('@')[0] : ''),
      authUser.isAnonymous
    );

    const hasSavedLessons = recentLessons.length > 0;

    return (
      <main className="mirvo-root mirvo-entry-shell relative w-full flex flex-col overflow-x-hidden">
        {/* Minimal Quiet Top Bar */}
        <header
          className="relative z-20 w-full border-b border-[#ECE8E0] bg-[#FAF8F5]/90 backdrop-blur-md"
          style={{
            paddingTop: 'max(4px, env(safe-area-inset-top))',
          }}
        >
          <div className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-13 sm:h-14 flex items-center justify-between gap-3">
            {/* Brand Lockup (Left) */}
            <div className="flex items-center gap-2 shrink-0">
              <MirvoBrandMark size={28} />
              <span className="text-[19px] sm:text-[20px] font-extrabold tracking-[-0.025em] text-[#18181B]">
                Mirvo
              </span>
            </div>

            {/* Quiet Pro + Profile Controls (Right) */}
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setProModalReasonUz('');
                  setProModalOpen(true);
                  void syncAccountPlanFromServer();
                }}
                className={`h-9 px-3.5 rounded-full text-[13px] font-semibold inline-flex items-center transition-colors cursor-pointer shrink-0 ${
                  accountPlan === 'pro'
                    ? 'bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE]'
                    : 'bg-white hover:bg-[#F5F2EC] text-[#18181B] border border-[#DDD8CE]'
                }`}
              >
                {accountPlan === 'pro' ? 'Pro · faol' : 'Pro'}
              </button>

              {authUser.isAnonymous && (
                <button
                  type="button"
                  disabled={googleLinking}
                  onClick={handleLinkGuestToGoogle}
                  className="h-9 px-3 sm:px-3.5 rounded-full bg-white hover:bg-[#F5F2EC] border border-[#DDD8CE] text-[12.5px] font-semibold text-[#18181B] flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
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
                  <span className="sm:hidden">{googleLinking ? '...' : 'Google'}</span>
                  <span className="hidden sm:inline">
                    {googleLinking ? 'Ulanmoqda...' : 'Google bilan kirish'}
                  </span>
                </button>
              )}

              <div className="h-9 pl-1 pr-1 rounded-full bg-white border border-[#DDD8CE] flex items-center gap-1.5 sm:gap-2 min-w-0">
                {authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={learnerFirstName}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <span className="w-7 h-7 rounded-full bg-[#2563EB] text-white text-[12px] font-bold flex items-center justify-center shrink-0">
                    {learnerFirstName.charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="hidden sm:inline text-[13px] font-semibold text-[#18181B] max-w-[116px] truncate">
                  {learnerFirstName}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  aria-label="Hisobdan chiqish"
                  title="Chiqish"
                  className="w-7 h-7 rounded-full hover:bg-[#F5F2EC] flex items-center justify-center text-[#71717A] hover:text-[#18181B] cursor-pointer transition-colors shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Compact 1-Screen Editorial Workspace (All 4 Cards Visible Above the Fold on Desktop & Mobile) */}
        <section className="relative z-10 flex-1 w-full max-w-[1040px] mx-auto px-4 sm:px-8 pt-3 sm:pt-5 pb-6 flex flex-col items-center justify-start sm:justify-center">
          <div className="relative flex flex-col items-center text-center mb-3.5 sm:mb-4">
            <div className="relative mb-1.5 sm:mb-2 select-none">
              <div className="mirvo-idle-breathe sm:hidden">
                <MirvikMascot
                  mood="friendly"
                  reactionNonce={1}
                  isSpeaking={false}
                  mouthLevel={0}
                  size={72}
                />
              </div>
              <div className="mirvo-idle-breathe hidden sm:block">
                <MirvikMascot
                  mood="friendly"
                  reactionNonce={1}
                  isSpeaking={false}
                  mouthLevel={0}
                  size={88}
                />
              </div>
            </div>

            <h1
              className="font-extrabold tracking-[-0.03em] text-[#18181B] leading-[1.12] text-balance"
              style={{ fontSize: 'clamp(1.45rem, 2.9vw, 2.2rem)' }}
            >
              Bugun nimani jonli sinab ko‘ramiz?
            </h1>
            {googleLinkNotice && (
              <p className="mt-2 text-[12.5px] font-semibold text-[#DC2626]">
                {googleLinkNotice}
              </p>
            )}
          </div>

          {/* Pure, Uncluttered Full-Width Prompt Composer */}
          <form onSubmit={handleSubmit} className="w-full max-w-[660px] mb-5 sm:mb-6">
            {(() => {
              const showExpandToggle =
                composerExpanded || inputValue.length > 130 || inputValue.includes('\n');
              return (
                <div className="relative w-full flex flex-col rounded-[22px] bg-white border border-[#E7E3DB] focus-within:border-[#2563EB]/55 focus-within:ring-4 focus-within:ring-[#2563EB]/[0.07] transition-all">
                  {showExpandToggle && (
                    <button
                      type="button"
                      onClick={() => {
                        setComposerExpanded((v) => !v);
                        textareaRef.current?.focus();
                      }}
                      aria-label={composerExpanded ? 'Oynani kichraytirish' : 'Oynani kengaytirish'}
                      title={composerExpanded ? 'Kichraytirish' : 'Kengaytirish'}
                      className="absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-full text-[#71717A] hover:text-[#18181B] hover:bg-[#F5F2EC] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      {composerExpanded ? (
                        <Minimize2 className="w-4 h-4 stroke-[2.1]" />
                      ) : (
                        <Maximize2 className="w-4 h-4 stroke-[2.1]" />
                      )}
                    </button>
                  )}

                  <textarea
                    ref={textareaRef}
                    rows={1}
                    maxLength={MAX_TOPIC_INPUT_CHARS}
                    value={inputValue}
                    onChange={(e) => handleInputChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        if (inputValue.trim()) {
                          setComposerExpanded(false);
                          void launchTopicPrompt(inputValue);
                        }
                      }
                    }}
                    placeholder="Istalgan mavzuni yozing..."
                    autoComplete="off"
                    enterKeyHint="send"
                    className={`mirvo-composer-scroll w-full min-h-[48px] pt-3.5 pb-1.5 pl-4 sm:pl-5 bg-transparent text-[15px] sm:text-[15.5px] leading-[1.5] text-[#18181B] placeholder:text-[#9CA3AF] focus:outline-none resize-none break-words ${
                      inputValue ? 'overflow-y-auto' : 'overflow-hidden'
                    } ${showExpandToggle ? 'pr-12' : 'pr-4 sm:pr-5'}`}
                  />

                  <div className="px-3.5 sm:px-4 pb-2.5 pt-1 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex items-center gap-2.5 text-[11.5px] font-medium text-[#71717A]">
                      {inputValue.length > 120 && (
                        <>
                          <span className="hidden sm:inline">Shift + Enter — yangi qator</span>
                          <span
                            className={`tabular-nums font-semibold ${
                              inputValue.length >= MAX_TOPIC_INPUT_CHARS - 80
                                ? 'text-[#DC2626]'
                                : 'text-[#71717A]'
                            }`}
                          >
                            {inputValue.length} / {MAX_TOPIC_INPUT_CHARS}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {inputValue.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setInputValue('');
                            setComposerExpanded(false);
                            textareaRef.current?.focus();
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
                        disabled={!inputValue.trim()}
                        aria-label="Boshlash"
                        className="w-9 h-9 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#E4E4E7] disabled:text-[#A1A1AA] text-white flex items-center justify-center active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                      >
                        <ArrowUp className="w-[17px] h-[17px] stroke-[2.5]" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </form>

          {cooldownBannerUz && (
            <p className="-mt-2 mb-4 text-[13px] font-medium text-[#3F3F46] text-center">
              {cooldownBannerUz}
            </p>
          )}

          {/* Simulations Grid — Fits Cleanly Above the Fold on Desktop & Mobile */}
          <div className="w-full">
            {hasSavedLessons && (
              <div className="flex items-center gap-1.5 px-0.5 mb-2.5 text-[12px] font-semibold text-[#71717A]">
                <History className="w-3.5 h-3.5 shrink-0" />
                <span>Saqlangan simulyatsiyalar</span>
              </div>
            )}

            {hasSavedLessons ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
                {recentLessons.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleOpenSavedLessonWithGate(item)}
                    className="group text-left p-2 sm:p-2.5 rounded-[16px] bg-white hover:bg-[#FCFDFE] border border-[#ECE8E0] hover:border-[#2563EB]/45 active:scale-[0.985] transition-all cursor-pointer flex flex-col justify-between"
                  >
                    <div className="w-full">
                      <SavedSimulationThumbnail
                        html={item.html}
                        manifest={item.manifest}
                        title={item.title}
                      />
                      <h2 className="px-0.5 text-[13px] sm:text-[14px] font-bold text-[#18181B] leading-[1.28] line-clamp-2 break-words">
                        {item.title}
                      </h2>
                    </div>
                    <div className="mt-2 px-0.5 pb-0.5 inline-flex items-center gap-1 text-[11.5px] sm:text-[12px] font-semibold text-[#2563EB]">
                      <span>Davom etish</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
                {STARTER_TOPICS.map((starter) => {
                  const preview = starterDemoPreviews[starter.demoSlug];
                  const cardTitle = preview?.title || starter.title;
                  return (
                    <button
                      key={starter.id}
                      type="button"
                      onClick={() => {
                        void handleOpenPrebuiltStarter(starter.demoSlug, starter.prompt);
                      }}
                      className="group text-left p-2 sm:p-2.5 rounded-[16px] bg-white hover:bg-[#FCFDFE] border border-[#ECE8E0] hover:border-[#2563EB]/45 active:scale-[0.985] transition-all cursor-pointer flex flex-col justify-between"
                    >
                      <div className="w-full">
                        {preview ? (
                          <SavedSimulationThumbnail
                            html={preview.html}
                            manifest={preview.manifest}
                            title={cardTitle}
                          />
                        ) : (
                          <div className="w-full aspect-[12/7] rounded-[11px] bg-[#FAF8F5] border border-[#ECE8E0] flex items-center justify-center mb-2.5">
                            {renderTopicCategoryIcon(cardTitle)}
                          </div>
                        )}
                        <h2 className="px-0.5 text-[13px] sm:text-[14px] font-bold text-[#18181B] leading-[1.28] line-clamp-2 break-words">
                          {cardTitle}
                        </h2>
                      </div>
                      <div className="mt-2 px-0.5 pb-0.5 inline-flex items-center gap-1 text-[11.5px] sm:text-[12px] font-semibold text-[#2563EB]">
                        <span>Sinab ko‘rish</span>
                        <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
      </section>
      <QuietProCheckoutModal
        open={proModalOpen}
        onClose={() => setProModalOpen(false)}
        isAuthenticated={true}
        plan={accountPlan}
        proUntilMs={proUntilMs}
        payment={paymentConfig}
        reasonUz={proModalReasonUz}
        onProActivated={(nextProUntilMs, serverNowMs) => {
          setAccountPlan('pro');
          setProUntilMs(nextProUntilMs);
          setAccountSession(null);
          setCooldownBannerUz('');
          if (typeof serverNowMs === 'number') {
            serverClockOffsetRef.current = serverNowMs - Date.now();
            setServerClockOffsetMs(serverClockOffsetRef.current);
          }
          void syncAccountPlanFromServer();
        }}
      />
      </main>
    );
  }

  // =========================================================================
  // STATE 2 (`LIVE_BRIDGE`) & STATE 3 (`LIVE_SIM`) — CLEAN 2-ZONE STUDIO STAGE:
  // ZONE A (`flex-1`): 100% Unobstructed Interactive Simulation Canvas (`#FAF8F5`)
  //                    + Top-Left ONLY: `←` Back + Topic Pill (+ `1 | 2` switch)
  // ZONE B (Bottom):   ONE Unified Voice Dock:
  //                    [ 3D Mirvik ]  |  [ Siz/Mirvik Live Synced Text ]  |  [ 🔴 Bosib turing ]
  // =========================================================================
  const isMicListening = !isMicMuted;
  const isUserTalkingNow = isMicListening && !isSpeaking && micLevel > 0.04;
  const auraScaleOuter =
    1 + (isSpeaking ? audioLevel * 0.36 : isMicListening ? 0.1 + micLevel * 0.28 : 0.04);
  const auraScaleInner =
    1 + (isSpeaking ? audioLevel * 0.2 : isMicListening ? 0.06 + micLevel * 0.16 : 0.02);
  const micPulseScale = isMicListening ? 1.08 + Math.min(0.28, micLevel * 0.34) : 1;
  const bounceY = isSpeaking ? -(audioLevel * 7) : 0;
  const mascotScale = 1 + (isSpeaking ? audioLevel * 0.045 : 0);
  const isSimRevealed = stage === 'LIVE_SIM';
  const readySimEntries = simulations
    .map((sim, idx) => ({ sim, idx }))
    .filter((entry) => entry.sim.ready);
  const timerMins = String(Math.floor(lessonSecondsLeft / 60)).padStart(2, '0');
  const timerSecs = String(lessonSecondsLeft % 60).padStart(2, '0');
  const isTimerUrgent = !lessonExpired && lessonSecondsLeft <= (isGuestTrial ? 15 : 60);

  return (
    <main
      className="mirvo-root mirvo-live-stage select-none relative w-full h-[100dvh] flex flex-col overflow-hidden"
      style={{ background: '#F8FAFC', padding: 0 }}
    >
      <style>{`
        @keyframes mirvoIndeterminateSlide {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(250%); }
        }
      `}</style>

      {/* =====================================================================
          ZONE A: 100% UNOBSTRUCTED INTERACTIVE SIMULATION STAGE (ZERO OVERLAY CLUTTER!)
         ===================================================================== */}
      <section className="relative flex-1 min-h-0 w-full overflow-hidden">
        {/* Soft Cool Cloud + Cobalt Ambient Breath during LIVE_BRIDGE */}
        <div
          className={`pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-500 ${
            isSimRevealed ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div
            className="mirvo-ambient-orb-a absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[360px] h-[360px] sm:w-[520px] sm:h-[520px] rounded-full opacity-60"
            style={{
              background:
                'radial-gradient(circle, rgba(37,99,235,0.14) 0%, rgba(56,189,248,0.08) 44%, rgba(248,250,252,0) 74%)',
            }}
          />
        </div>

        {/* Centered Large Audio-Reactive 3D Mirvik while waiting in LIVE_BRIDGE */}
        {!isSimRevealed && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
            <div className="relative flex items-center justify-center w-[164px] h-[164px] sm:w-[196px] sm:h-[196px]">
              <div
                className="absolute inset-0 rounded-full transition-transform duration-75"
                style={{
                  transform: `scale(${auraScaleOuter.toFixed(3)})`,
                  background:
                    'radial-gradient(circle, rgba(37,99,235,0.24) 0%, rgba(56,189,248,0.14) 46%, rgba(248,250,252,0) 74%)',
                  opacity: isSpeaking || isMicListening ? 0.96 : 0.55,
                }}
              />
              <div
                className="absolute inset-3.5 rounded-full transition-transform duration-75"
                style={{
                  transform: `scale(${auraScaleInner.toFixed(3)})`,
                  background:
                    'radial-gradient(circle, rgba(255,255,255,0.94) 40%, rgba(59,130,246,0.18) 100%)',
                  boxShadow:
                    isSpeaking || isMicListening
                      ? '0 14px 36px rgba(37, 99, 235, 0.22)'
                      : '0 10px 26px rgba(15, 23, 42, 0.06)',
                }}
              />
              <div
                className="relative z-10 transition-transform duration-75 sm:hidden"
                style={{
                  transform: `translate3d(0, ${bounceY.toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
                }}
              >
                <MirvikMascot
                  mood={mirvikMood}
                  reactionNonce={reactionNonce}
                  isSpeaking={isSpeaking}
                  mouthLevel={audioLevel}
                  size={140}
                />
              </div>
              <div
                className="relative z-10 transition-transform duration-75 hidden sm:block"
                style={{
                  transform: `translate3d(0, ${bounceY.toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
                }}
              >
                <MirvikMascot
                  mood={mirvikMood}
                  reactionNonce={reactionNonce}
                  isSpeaking={isSpeaking}
                  mouthLevel={audioLevel}
                  size={172}
                />
              </div>
            </div>
          </div>
        )}

        {/* Stacked Direct-Manipulation Simulation Layers (`300ms` crossfade, `0ms` tab switch) */}
        {simulations.map((sim, idx) => {
          const isVisible = isSimRevealed && sim.ready && idx === activeSimIndex;
          return (
            <div
              key={sim.id}
              className={`absolute inset-0 transition-opacity duration-300 ease-out ${
                isVisible
                  ? 'opacity-100 z-20 pointer-events-auto'
                  : 'opacity-0 z-10 pointer-events-none'
              }`}
            >
              <iframe
                ref={(el) => {
                  if (el) {
                    iframeElsRef.current.set(sim.id, el);
                  } else {
                    iframeElsRef.current.delete(sim.id);
                  }
                }}
                title={`Mirvo Simulation ${idx + 1}`}
                sandbox="allow-scripts"
                srcDoc={sim.srcDoc}
                onLoad={() => handleSimIframeLoad(sim)}
                className={`w-full h-full border-0 block bg-[#F8FAFC] ${
                  isVisible ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              />
            </div>
          );
        })}

        {/* Calm Minimal Non-Blocking Frosted Veil while Simulation 2 Regenerates In-Window */}
        {isSimRevealed && regenTargetAnalogy && (
          <div
            aria-live="polite"
            aria-label="Yangi simulyatsiya tayyorlanmoqda"
            className="pointer-events-none absolute inset-0 z-30 backdrop-blur-[5px] bg-[#F8FAFC]/60 flex items-center justify-center transition-opacity duration-300"
          >
            <div className="px-5 py-3.5 rounded-full bg-white/95 border border-[#E2E8F0] shadow-[0_14px_38px_rgba(15,23,42,0.08)] flex items-center gap-3">
              <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB] animate-pulse shrink-0" />
              <div className="w-36 sm:w-48 h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden relative">
                <div
                  className="h-full w-2/5 rounded-full bg-[#2563EB]"
                  style={{
                    animation: 'mirvoIndeterminateSlide 1.55s cubic-bezier(0.4, 0, 0.2, 1) infinite',
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {/* TOP HEADER: Left `←` + Topic Pill | Right `1 | 2` Switch (ONLY if Sim 2 exists) */}
        <header
          className="pointer-events-none absolute z-40 inset-x-0 flex items-center justify-between gap-2 px-3 sm:px-5"
          style={{
            top: 'max(10px, env(safe-area-inset-top))',
          }}
        >
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={teardownActiveSession}
              aria-label="Orqaga"
              className="pointer-events-auto w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/96 hover:bg-white border border-[#E2E8F0] text-[#0F172A] flex items-center justify-center shadow-[0_4px_16px_rgba(15,23,42,0.06)] active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-[18px] h-[18px]" />
            </button>

            {activeTopic && (() => {
              const hasFullPromptDetail =
                Boolean(activeFullPrompt) &&
                activeFullPrompt.replace(/\s+/g, ' ').trim().length > activeTopic.length + 6;
              const pillMaxW =
                readySimEntries.length >= 2
                  ? 'max-w-[34vw] sm:max-w-[320px]'
                  : 'max-w-[52vw] sm:max-w-[380px]';
              return (
                <div className="relative pointer-events-auto min-w-0 flex items-center">
                  <button
                    type="button"
                    disabled={!hasFullPromptDetail}
                    onClick={() => {
                      if (hasFullPromptDetail) setTopicPopoverOpen((v) => !v);
                    }}
                    title={activeFullPrompt || activeTopic}
                    aria-label={
                      hasFullPromptDetail ? 'To‘liq mavzuni ko‘rish' : activeTopic
                    }
                    aria-expanded={hasFullPromptDetail ? topicPopoverOpen : undefined}
                    className={`h-10 sm:h-11 px-3.5 sm:px-4 rounded-full bg-white/96 backdrop-blur-md border border-[#E2E8F0] shadow-[0_4px_16px_rgba(15,23,42,0.06)] inline-flex items-center gap-1.5 min-w-0 transition-colors ${
                      hasFullPromptDetail
                        ? 'hover:border-[#2563EB]/45 cursor-pointer active:scale-[0.98]'
                        : 'cursor-default'
                    }`}
                  >
                    <span
                      className={`text-[13.5px] sm:text-[15px] font-extrabold tracking-tight text-[#0F172A] truncate ${pillMaxW}`}
                    >
                      {activeTopic}
                    </span>
                    {hasFullPromptDetail && (
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-[#2563EB] shrink-0 transition-transform duration-200 ${
                          topicPopoverOpen ? 'rotate-180' : ''
                        }`}
                      />
                    )}
                  </button>

                  {hasFullPromptDetail && topicPopoverOpen && (
                    <div
                      role="dialog"
                      aria-label="Kiritilgan to‘liq matn"
                      className="fixed left-3 right-3 sm:left-5 sm:right-auto sm:w-[440px] z-50 max-h-[42dvh] overflow-y-auto rounded-[20px] bg-white/98 backdrop-blur-xl border border-[#E2E8F0] shadow-[0_18px_46px_rgba(15,23,42,0.14)] p-4 text-left"
                      style={{ top: 'calc(max(10px, env(safe-area-inset-top)) + 48px)' }}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#2563EB]">
                          Kiritilgan mavzu
                        </span>
                        <button
                          type="button"
                          onClick={() => setTopicPopoverOpen(false)}
                          aria-label="Yopish"
                          className="w-7 h-7 rounded-full hover:bg-[#EFF6FF] text-[#64748B] flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-[13.5px] leading-[1.52] text-[#0F172A] font-medium whitespace-pre-wrap break-words">
                        {activeFullPrompt}
                      </p>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Top-Left Active Lesson Timer & Status Pill (Free 01:00 | Pro 10:00) */}
            <div
              aria-label={`Dars vaqti ${timerMins}:${timerSecs}`}
              title={
                lessonExpired
                  ? 'Dars vaqti yakunlandi'
                  : isGuestTrial || accountPlan !== 'pro'
                    ? '1 daqiqalik bepul dars'
                    : '10 daqiqalik Mirvo Pro darsi'
              }
              className={`pointer-events-auto h-10 sm:h-11 px-3 sm:px-3.5 rounded-full bg-white/96 backdrop-blur-md border shadow-[0_4px_16px_rgba(15,23,42,0.06)] inline-flex items-center gap-1.5 shrink-0 ${
                isTimerUrgent ? 'border-[#F04E37]/40' : 'border-[#E2E8F0]'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  lessonExpired
                    ? 'bg-[#94A3B8]'
                    : isTimerUrgent
                      ? 'bg-[#F04E37] animate-pulse'
                      : 'bg-[#2563EB] animate-pulse'
                }`}
              />
              <span
                className={`text-[13px] sm:text-[14px] font-extrabold tabular-nums tracking-tight ${
                  lessonExpired
                    ? 'text-[#64748B]'
                    : isTimerUrgent
                      ? 'text-[#F04E37]'
                      : 'text-[#0F172A]'
                }`}
              >
                {timerMins}:{timerSecs}
              </span>
            </div>

            {simBuildFailed && !isSimRevealed && (
              <button
                type="button"
                onClick={handleRetrySimulation}
                aria-label="Simulyatsiyani qayta yaratish"
                title="Simulyatsiyani qayta yaratish"
                className="pointer-events-auto w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/96 hover:bg-white border border-[#E2E8F0] text-[#2563EB] flex items-center justify-center shadow-[0_4px_16px_rgba(15,23,42,0.06)] active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
          </div>

          {isGuestTrial && !lessonExpired && (
            <button
              type="button"
              onClick={handleOpenAuthFromExpiredTrial}
              className="pointer-events-auto min-h-[40px] sm:min-h-[42px] px-4 sm:px-5 rounded-full bg-[#1E3A8A] hover:bg-[#172554] text-white text-[13.5px] sm:text-[14px] font-bold shadow-[0_4px_16px_rgba(30,58,138,0.22)] transition-colors cursor-pointer shrink-0"
            >
              Boshlash
            </button>
          )}

          {readySimEntries.length >= 2 && (
            <div
              role="tablist"
              aria-label="Simulyatsiyalar"
              className="pointer-events-auto h-10 sm:h-11 p-1 rounded-full bg-white/96 backdrop-blur-md border border-[#E2E8F0] shadow-[0_4px_16px_rgba(15,23,42,0.06)] inline-flex items-center gap-1 shrink-0"
            >
              {readySimEntries.map(({ sim, idx }, orderIdx) => {
                const isActiveTab = idx === activeSimIndex;
                return (
                  <button
                    key={sim.id}
                    type="button"
                    role="tab"
                    aria-selected={isActiveTab}
                    aria-label={`${orderIdx + 1}-simulyatsiya`}
                    onClick={() => handleSwitchSimulation(idx)}
                    className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full text-[12.5px] sm:text-[13px] font-extrabold flex items-center justify-center transition-all cursor-pointer ${
                      isActiveTab
                        ? 'bg-[#2563EB] text-white shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#EFF6FF]'
                    }`}
                  >
                    {orderIdx + 1}
                  </button>
                );
              })}
            </div>
          )}
        </header>
        {/* Logged-in Account Lesson Expiry Modal (Free: 1m + 5h Pro upgrade | Pro: 10m + 45m cooldown) */}
        {!isGuestTrial && lessonExpired && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Dars vaqti yakunlandi"
            className="absolute inset-0 z-50 bg-[#FAF8F5]/82 backdrop-blur-md flex items-center justify-center p-4 sm:p-6"
          >
            <div className="w-full max-w-[408px] rounded-[24px] bg-white border border-[#E7E3DB] shadow-[0_24px_60px_-18px_rgba(24,24,27,0.22)] p-6 sm:p-7 text-center">
              {accountSession?.resetAtMs &&
                accountSession.resetAtMs > cooldownNowMs + serverClockOffsetMs && (
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] mb-4">
                    <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-pulse shrink-0" />
                    <span className="text-[12px] font-bold text-[#1E3A8A]">
                      {accountPlan === 'pro' ? 'Keyingi dars:' : 'Keyingi bepul sinov:'}{' '}
                      <span
                        className="tabular-nums font-extrabold text-[#2563EB]"
                        style={{ fontFamily: "'IBM Plex Mono', monospace" }}
                      >
                        {formatCooldownHms(
                          accountSession.resetAtMs - (cooldownNowMs + serverClockOffsetMs)
                        )}
                      </span>{' '}
                      dan keyin
                    </span>
                  </div>
                )}

              <div className="flex justify-center mb-3">
                <MirvikMascot
                  mood={accountPlan === 'pro' ? 'friendly' : 'teasing'}
                  reactionNonce={reactionNonce}
                  isSpeaking={false}
                  mouthLevel={0}
                  size={84}
                />
              </div>

              <h2 className="text-[21px] sm:text-[23px] font-extrabold text-[#18181B] tracking-[-0.025em] leading-tight">
                {accountPlan === 'pro'
                  ? '10 daqiqalik dars yakunlandi!'
                  : '1 daqiqalik bepul limit tugadi!'}
              </h2>
              <p className="mt-2 text-[14px] leading-relaxed text-[#52525B] font-medium">
                {accountPlan === 'pro'
                  ? 'Ajoyib ishlading! 45 daqiqalik tanaffusdan so‘ng yana 10 daqiqalik yangi jonli dars ochiladi.'
                  : '5 soat kutmasdan o‘z mavzungizni yozish va har 45 daqiqada 10 daqiqalik dars olish uchun Mirvo Pro’ga o‘ting.'}
              </p>

              {accountPlan !== 'pro' && (
                <button
                  type="button"
                  onClick={() => {
                    teardownActiveSession();
                    setProModalReasonUz(
                      'Mirvo Pro bilan o‘z mavzungizni yozing va har 45 daqiqada 10 daqiqa jonli o‘rganing.'
                    );
                    setProModalOpen(true);
                  }}
                  className="mt-5 min-h-[48px] w-full rounded-[12px] bg-[#1E3A8A] hover:bg-[#172554] text-white text-[14.5px] font-bold inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <span>Mirvo Pro · 99 000 so‘m</span>
                </button>
              )}

              <button
                type="button"
                onClick={teardownActiveSession}
                className={`${accountPlan === 'pro' ? 'mt-5 min-h-[48px] w-full bg-[#1E3A8A] hover:bg-[#172554] text-white font-bold' : 'mt-2.5 min-h-[42px] px-4 font-semibold text-[#71717A] hover:text-[#18181B]'} rounded-full text-[14px] transition-colors cursor-pointer`}
              >
                Bosh sahifaga qaytish
              </button>
            </div>
          </div>
        )}

        {/* 1-Minute Guest Trial Conversion Modal (Locks immediately at 00:00 + live 5-hour reset countdown) */}
        {isGuestTrial && lessonExpired && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="1 daqiqalik jonli sinov yakunlandi"
            className="absolute inset-0 z-50 bg-[#FAF8F5]/82 backdrop-blur-md flex items-center justify-center p-4 sm:p-6"
          >
            <div className="w-full max-w-[408px] rounded-[24px] bg-white border border-[#E7E3DB] shadow-[0_24px_60px_-18px_rgba(24,24,27,0.22)] p-6 sm:p-7 text-center">
              {/* Top 5-Hour Live Server-Synced Reset Countdown Pill */}
              {guestTrialRecord?.resetAtMs &&
                guestTrialRecord.resetAtMs > cooldownNowMs + serverClockOffsetMs && (
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] mb-4">
                    <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-pulse shrink-0" />
                    <span className="text-[12px] font-bold text-[#1E3A8A]">
                      Keyingi bepul sinov:{' '}
                      <span
                        className="tabular-nums font-extrabold text-[#2563EB]"
                        style={{ fontFamily: "'IBM Plex Mono', monospace" }}
                      >
                        {formatCooldownHms(
                          guestTrialRecord.resetAtMs - (cooldownNowMs + serverClockOffsetMs)
                        )}
                      </span>{' '}
                      dan keyin
                    </span>
                  </div>
                )}

              <div className="flex justify-center mb-3">
                <MirvikMascot
                  mood="teasing"
                  reactionNonce={reactionNonce}
                  isSpeaking={false}
                  mouthLevel={0}
                  size={84}
                />
              </div>
              <h2 className="text-[21px] sm:text-[23px] font-extrabold text-[#18181B] tracking-[-0.025em] leading-tight">
                1 daqiqalik jonli sinov tugadi!
              </h2>
              <p className="mt-2 text-[14px] leading-relaxed text-[#52525B] font-medium">
                5 soat kutmasdan o‘z mavzungizni yozish va har 45 daqiqada 10 daqiqalik dars olish
                uchun Mirvo Pro’ga o‘ting.
              </p>

              <button
                type="button"
                onClick={handleOpenProFromExpiredTrial}
                className="mt-5 min-h-[48px] w-full rounded-[12px] bg-[#1E3A8A] hover:bg-[#172554] text-white text-[14.5px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>
                  Mirvo Pro · {formatPriceUzs(paymentConfig?.priceUzs || 99000)}
                </span>
              </button>

              <button
                type="button"
                onClick={handleOpenAuthFromExpiredTrial}
                className="mt-2.5 min-h-[44px] w-full rounded-[12px] bg-white hover:bg-[#FAF8F5] border border-[#DDD8CE] text-[#18181B] text-[14px] font-semibold inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <span>Hisobga kirish</span>
              </button>

              <button
                type="button"
                onClick={teardownActiveSession}
                className="mt-2 min-h-[38px] px-4 rounded-full text-[13px] font-semibold text-[#71717A] hover:text-[#18181B] transition-colors cursor-pointer"
              >
                Bosh sahifaga qaytish
              </button>
            </div>
          </div>
        )}
      </section>

      {/* =====================================================================
          ZONE B: BOX-FREE ELECTRIC STEM VOICE STAGE
         ===================================================================== */}
      <footer
        className="relative z-40 shrink-0 w-full px-4 sm:px-8 pt-2"
        style={{
          paddingBottom: 'max(14px, env(safe-area-inset-bottom))',
          background:
            'linear-gradient(180deg, rgba(248,250,252,0) 0%, rgba(248,250,252,0.94) 26%, #F8FAFC 100%)',
        }}
      >
        <div className="mx-auto w-full max-w-[660px] flex flex-col items-center gap-3 sm:gap-3.5">
          {/* Borderless Editorial Live Subtitle (Full width, clean Apple/Siri feel) */}
          <div
            aria-live="polite"
            className="w-full flex flex-col items-center text-center px-1"
          >
            <div className="inline-flex items-center gap-1.5 mb-1">
              {isMicListening ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-[#F04E37] shadow-[0_0_8px_rgba(240,78,55,0.65)] animate-pulse" />
                  <span className="text-[11px] sm:text-[11.5px] font-extrabold uppercase tracking-[0.06em] text-[#F04E37]">
                    Siz
                  </span>
                </>
              ) : (
                <>
                  <span
                    className={`w-2 h-2 rounded-full bg-[#2563EB] shadow-[0_0_8px_rgba(37,99,235,0.55)] ${
                      liveCaption.isStreaming || isSpeaking || liveCaption.phase === 'thinking'
                        ? 'animate-pulse'
                        : ''
                    }`}
                  />
                  <span className="text-[11px] sm:text-[11.5px] font-extrabold uppercase tracking-[0.06em] text-[#2563EB]">
                    Mirvik
                  </span>
                </>
              )}
            </div>

            <p className="w-full max-w-[348px] sm:max-w-[600px] text-[14.5px] sm:text-[16px] leading-[1.42] font-semibold text-[#0F172A] line-clamp-4 break-words min-h-[22px]">
              {isMicListening ? (
                liveCaption.speaker === 'user' && liveCaption.fullText ? (
                  <>
                    <span>{liveCaption.fullText}</span>
                    <span className="inline-block w-[2px] h-[14px] sm:h-[15px] ml-1 align-[-2px] bg-[#F04E37] animate-pulse" />
                  </>
                ) : (
                  <span className="text-[#475569]">
                    Gapir, qo‘yib yuborishing bilan Mirvik javob beradi...
                    <span className="inline-block w-[2px] h-[14px] sm:h-[15px] ml-1 align-[-2px] bg-[#F04E37] animate-pulse" />
                  </span>
                )
              ) : liveCaption.phase === 'thinking' && !liveCaption.fullText ? (
                <span className="inline-flex items-center justify-center gap-1.5 text-[#475569]">
                  <span>Javob tayyorlanmoqda</span>
                  <span className="inline-flex gap-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce" />
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce"
                      style={{ animationDelay: '120ms' }}
                    />
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce"
                      style={{ animationDelay: '240ms' }}
                    />
                  </span>
                </span>
              ) : liveCaption.fullText ? (
                <>
                  <span>
                    {liveCaption.fullText.slice(0, liveCaption.revealedChars)}
                  </span>
                  {liveCaption.isStreaming && (
                    <span className="inline-block w-[2px] h-[14px] sm:h-[15px] ml-0.5 align-[-2px] bg-[#2563EB] animate-pulse" />
                  )}
                </>
              ) : lessonExpired ? (
                <span className="text-[#475569]">
                  {isGuestTrial
                    ? '1 daqiqalik jonli sinov tugadi — davom etish uchun Boshlash ni bos'
                    : accountPlan === 'pro'
                      ? '10 daqiqalik dars yakunlandi — 45 daqiqadan so‘ng yangi dars ochiladi'
                      : '1 daqiqalik bepul limit tugadi — Mirvo Pro bilan 10 daqiqa davom eting'}
                </span>
              ) : (
                <span className="text-[#475569]">
                  Savol berish uchun pastdagi tugmani bosib tur
                </span>
              )}
            </p>
          </div>

          {/* Sculptural Bottom Row: Free-Floating 3D Mirvik (Left) + Iconic Circular 3D Coral Orb (Dead-Center) */}
          <div className="relative w-full max-w-[360px] sm:max-w-[460px] h-[86px] sm:h-[92px] flex items-center justify-center">
            {isSimRevealed && (
              <div className="pointer-events-none absolute left-1 sm:left-4 bottom-1 flex items-center justify-center w-[70px] h-[70px] sm:w-[82px] sm:h-[82px]">
                <div
                  className="absolute -inset-2 rounded-full transition-transform duration-75"
                  style={{
                    transform: `scale(${(1 + (isSpeaking ? audioLevel * 0.28 : 0.03)).toFixed(3)})`,
                    background:
                      'radial-gradient(circle, rgba(37,99,235,0.22) 0%, rgba(248,250,252,0) 72%)',
                    opacity: isSpeaking ? 1 : 0.65,
                  }}
                />
                <div
                  className="relative z-10 transition-transform duration-75 sm:hidden"
                  style={{
                    transform: `translate3d(0, ${(bounceY * 0.45).toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
                    filter: 'drop-shadow(0 8px 16px rgba(15,23,42,0.12))',
                  }}
                >
                  <MirvikMascot
                    mood={mirvikMood}
                    reactionNonce={reactionNonce}
                    isSpeaking={isSpeaking}
                    mouthLevel={audioLevel}
                    size={58}
                  />
                </div>
                <div
                  className="relative z-10 transition-transform duration-75 hidden sm:block"
                  style={{
                    transform: `translate3d(0, ${(bounceY * 0.55).toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
                    filter: 'drop-shadow(0 10px 18px rgba(15,23,42,0.12))',
                  }}
                >
                  <MirvikMascot
                    mood={mirvikMood}
                    reactionNonce={reactionNonce}
                    isSpeaking={isSpeaking}
                    mouthLevel={audioLevel}
                    size={72}
                  />
                </div>
              </div>
            )}

            {/* Center 3D Tactile Circular Coral-Red Hold-to-Talk Orb */}
            <div className="flex flex-col items-center gap-1.5">
              <div className="relative flex items-center justify-center w-[64px] h-[64px] sm:w-[68px] sm:h-[68px]">
                <span
                  className="pointer-events-none absolute -inset-[7px] rounded-full transition-transform duration-75"
                  style={{
                    border: isMicListening
                      ? '2px solid rgba(240, 78, 55, 0.48)'
                      : '1.5px solid rgba(240, 78, 55, 0.22)',
                    transform: `scale(${isMicListening ? micPulseScale.toFixed(3) : '1'})`,
                    background: isMicListening
                      ? 'radial-gradient(circle, rgba(240,78,55,0.22) 0%, rgba(240,78,55,0) 74%)'
                      : 'none',
                  }}
                />
                {isMicListening && (
                  <span
                    className="pointer-events-none absolute inset-0 rounded-full bg-[#F04E37]/30 animate-ping"
                    style={{ animationDuration: '1.35s' }}
                  />
                )}
                <button
                  type="button"
                  disabled={lessonExpired}
                  onPointerDown={handleMicHoldStart}
                  onPointerUp={handleMicHoldEnd}
                  onPointerCancel={handleMicHoldEnd}
                  onLostPointerCapture={handleMicHoldEnd}
                  onContextMenu={(e) => e.preventDefault()}
                  aria-pressed={isMicListening}
                  aria-label="Gapirish uchun bosib turing, qo‘yib yuborilganda Mirvik javob beradi"
                  title="Gapirish uchun bosib turing (yoki Space tugmasini bosib turing)"
                  className={`mirvo-hold-btn relative z-10 w-[64px] h-[64px] sm:w-[68px] sm:h-[68px] rounded-full flex items-center justify-center text-white transition-all duration-150 ${
                    lessonExpired
                      ? 'mirvo-orb-3d opacity-45 cursor-not-allowed'
                      : isMicListening
                        ? 'mirvo-orb-3d--active scale-[1.07] cursor-pointer'
                        : 'mirvo-orb-3d hover:scale-[1.04] active:scale-95 cursor-pointer'
                  }`}
                >
                  <Mic
                    className={`w-[25px] h-[25px] sm:w-[26px] sm:h-[26px] stroke-[2.25] transition-transform ${
                      isUserTalkingNow ? 'scale-115' : 'scale-100'
                    }`}
                  />
                </button>
              </div>
              <span
                className={`text-[11px] font-bold tracking-[0.01em] transition-colors ${
                  isMicListening ? 'text-[#F04E37]' : 'text-[#64748B]'
                }`}
              >
                {isMicListening ? 'Gapiring...' : 'Bosib turing'}
              </span>
            </div>
          </div>
        </div>
      </footer>
    </main>
  );
};

export default App;
