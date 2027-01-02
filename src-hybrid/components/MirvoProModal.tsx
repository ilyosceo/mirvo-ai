import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  CreditCard,
  ImagePlus,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { mirvoAuth } from '../services/firebaseClient';

export interface MirvoPaymentDisplayConfig {
  priceUzs: number;
  cardNumber: string;
  cardHolder: string;
  cardType: string;
  isSampleCard: boolean;
  requiresBankSms?: boolean;
}

interface MirvoProModalProps {
  open: boolean;
  onClose: () => void;
  plan: 'free' | 'pro';
  proUntilMs: number | null;
  payment: MirvoPaymentDisplayConfig | null;
  reasonUz?: string;
  onProActivated: (proUntilMs: number, serverNowMs?: number) => void;
}

function formatPriceUzs(amount: number): string {
  return `${Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
}

function fileToBase64Payload(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      resolve({
        base64,
        mimeType: file.type || 'image/jpeg',
      });
    };
    reader.onerror = () => reject(new Error('Rasmni o‘qib bo‘lmadi'));
    reader.readAsDataURL(file);
  });
}

export const MirvoProModal: React.FC<MirvoProModalProps> = ({
  open,
  onClose,
  plan,
  proUntilMs,
  payment,
  reasonUz = '',
  onProActivated,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [copiedField, setCopiedField] = useState<'card' | 'amount' | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorUz, setErrorUz] = useState<string>('');
  const [successUz, setSuccessUz] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);

  useEffect(() => {
    if (!open) {
      setErrorUz('');
      setSuccessUz('');
      setSubmitting(false);
      setIsDragging(false);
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

  const activePayment: MirvoPaymentDisplayConfig = payment || {
    priceUzs: 99000,
    cardNumber: '9860 0000 0000 0000',
    cardHolder: 'MIRVO AI (NAMUNA KARTA)',
    cardType: 'Humo',
    isSampleCard: true,
    requiresBankSms: false,
  };

  const handleCopy = async (text: string, field: 'card' | 'amount') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1800);
    } catch {
      // Fallback for restricted clipboard
    }
  };

  const acceptFile = (file: File | null | undefined) => {
    if (!file) return;
    setErrorUz('');
    setSuccessUz('');
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
      setErrorUz('Faqat JPG, PNG yoki WebP chek rasmini yuklang.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setErrorUz('Chek rasmi 4 MB dan kichik bo‘lishi kerak.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleVerifyReceipt = async () => {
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
      const { base64, mimeType } = await fileToBase64Payload(selectedFile);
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
        plan?: 'pro';
        proUntilMs?: number;
        serverNowMs?: number;
        messageUz?: string;
        error?: string;
      };
      if (!resp.ok || !data?.ok) {
        setErrorUz(data?.error || 'Chek tasdiqlanmadi. Qayta tekshirib yuklang.');
        setSubmitting(false);
        return;
      }
      setSuccessUz(data.messageUz || 'Tabriklaymiz! Mirvo Pro faollashtirildi.');
      if (data.proUntilMs) {
        onProActivated(data.proUntilMs, data.serverNowMs);
      }
      window.setTimeout(() => {
        onClose();
      }, 1400);
    } catch {
      setErrorUz('Internet aloqasini tekshirib qayta urinib ko‘ring.');
    } finally {
      setSubmitting(false);
    }
  };

  const remainingProDays =
    plan === 'pro' && proUntilMs ? Math.max(1, Math.ceil((proUntilMs - Date.now()) / 86400000)) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mirvo Pro obunasi"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#18181B]/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="mirvo-composer-scroll w-full sm:max-w-[468px] max-h-[92dvh] overflow-y-auto rounded-t-[26px] sm:rounded-[26px] bg-[#FAF8F5] border-t sm:border border-[#E7E3DB] shadow-[0_28px_70px_-16px_rgba(24,24,27,0.34)] text-[#18181B]">
        {/* Top Sticky Header */}
        <div className="sticky top-0 z-10 bg-[#FAF8F5]/95 backdrop-blur-md px-5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-[#ECE8E0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-full bg-[#1E3A8A] text-white flex items-center justify-center shrink-0 shadow-[0_6px_16px_-4px_rgba(30,58,138,0.45)]">
              <Sparkles className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[18px] sm:text-[19px] font-extrabold tracking-[-0.025em] text-[#18181B] leading-tight">
                  Mirvo Pro
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] font-extrabold text-[#1D4ED8] tabular-nums">
                  {formatPriceUzs(activePayment.priceUzs)} / oy
                </span>
              </div>
              <p className="text-[12px] text-[#71717A] font-medium truncate">
                {plan === 'pro'
                  ? `Faol obuna · yana ${remainingProDays} kun qoldi`
                  : 'Saytdan chiqmasdan darhol faollashtiring'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Yopish"
            className="w-9 h-9 rounded-full hover:bg-[#EFECE6] text-[#71717A] hover:text-[#18181B] flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        <div
          className="px-5 sm:px-6 pt-4 pb-6 space-y-4"
          style={{ paddingBottom: 'max(22px, env(safe-area-inset-bottom))' }}
        >
          {/* Contextual Reason Banner (e.g. clicked custom topic on Free plan) */}
          {reasonUz && plan !== 'pro' && (
            <div className="px-3.5 py-2.5 rounded-[14px] bg-[#EFF6FF] border border-[#BFDBFE] text-[13px] font-semibold text-[#1E3A8A] leading-snug">
              {reasonUz}
            </div>
          )}

          {/* Crisp Free vs Pro Summary */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-[16px] bg-white border border-[#ECE8E0]">
              <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-[#2563EB] mb-1">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>O‘z mavzungiz</span>
              </div>
              <p className="text-[12px] leading-snug text-[#52525B] font-medium">
                Istalgan fizika va matematika mavzusida jonli simulyatsiya
              </p>
            </div>
            <div className="p-3 rounded-[16px] bg-white border border-[#ECE8E0]">
              <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-[#2563EB] mb-1">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>10 daq dars</span>
              </div>
              <p className="text-[12px] leading-snug text-[#52525B] font-medium">
                Har 45 daqiqada 10 daqiqa jonli dars (bepulda: 5 soatda 1 daq)
              </p>
            </div>
          </div>

          {plan === 'pro' ? (
            <div className="p-5 rounded-[20px] bg-white border border-[#BBF7D0] text-center space-y-2">
              <div className="w-11 h-11 mx-auto rounded-full bg-[#ECFDF5] text-[#059669] flex items-center justify-center">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <h3 className="text-[16px] font-extrabold text-[#18181B]">
                Mirvo Pro faol!
              </h3>
              <p className="text-[13px] text-[#52525B] font-medium leading-relaxed">
                Obunangiz yana <span className="font-bold text-[#18181B]">{remainingProDays} kun</span>{' '}
                amal qiladi. Istalgan mavzuni yozib 10 daqiqalik jonli darslarni boshlashingiz mumkin.
              </p>
            </div>
          ) : (
            <>
              {/* Step 1: Payment Card Block */}
              <div className="rounded-[20px] bg-white border border-[#E7E3DB] p-4 shadow-[0_8px_22px_-14px_rgba(24,24,27,0.12)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[#EFF6FF] text-[#2563EB] text-[12px] font-extrabold flex items-center justify-center">
                      1
                    </span>
                    <span className="text-[13px] font-extrabold text-[#18181B]">
                      Kartaga o‘tkazing
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {activePayment.isSampleCard && (
                      <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#FDE68A] text-[10.5px] font-extrabold text-[#92400E]">
                        Namuna
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F5F2EC] text-[11px] font-bold text-[#3F3F46]">
                      <CreditCard className="w-3 h-3 text-[#2563EB]" />
                      {activePayment.cardType}
                    </span>
                  </div>
                </div>

                {/* Card Number + 1-Click Copy */}
                <div className="rounded-[14px] bg-[#FAF8F5] border border-[#ECE8E0] px-3.5 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#71717A]">
                      Karta raqami
                    </div>
                    <div
                      className="mt-0.5 text-[16px] sm:text-[17px] font-extrabold tracking-[0.04em] text-[#18181B] tabular-nums select-all"
                      style={{ fontFamily: "'IBM Plex Mono', monospace" }}
                    >
                      {activePayment.cardNumber}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(activePayment.cardNumber.replace(/\s+/g, ''), 'card')}
                    className={`min-h-[36px] px-3 rounded-full text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                      copiedField === 'card'
                        ? 'bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]'
                        : 'bg-white hover:bg-[#EFF6FF] text-[#1D4ED8] border border-[#DDD8CE]'
                    }`}
                  >
                    {copiedField === 'card' ? (
                      <>
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        <span>Nusxalandi</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Nusxalash</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Cardholder + Exact Amount Row */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-[12px] bg-[#FAF8F5] border border-[#ECE8E0] px-3 py-2">
                    <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#71717A]">
                      Karta egasi
                    </div>
                    <div className="mt-0.5 text-[13.5px] font-extrabold text-[#18181B] truncate">
                      {activePayment.cardHolder}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopy(String(activePayment.priceUzs), 'amount')}
                    className="text-left rounded-[12px] bg-[#FAF8F5] hover:bg-[#EFF6FF]/60 border border-[#ECE8E0] px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div>
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#71717A]">
                        Aniq summa
                      </div>
                      <div className="mt-0.5 text-[14px] font-extrabold text-[#2563EB] tabular-nums">
                        {formatPriceUzs(activePayment.priceUzs)}
                      </div>
                    </div>
                    {copiedField === 'amount' ? (
                      <Check className="w-4 h-4 text-[#059669] shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                    )}
                  </button>
                </div>
              </div>

              {/* Step 2: Receipt Screenshot Upload */}
              <div className="rounded-[20px] bg-white border border-[#E7E3DB] p-4 shadow-[0_8px_22px_-14px_rgba(24,24,27,0.12)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[#EFF6FF] text-[#2563EB] text-[12px] font-extrabold flex items-center justify-center">
                      2
                    </span>
                    <span className="text-[13px] font-extrabold text-[#18181B]">
                      Chek rasmini yuklang
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#71717A]">
                    Avtomatik AI tekshiruv
                  </span>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => acceptFile(e.target.files?.[0])}
                />

                {!selectedFile ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      acceptFile(e.dataTransfer.files?.[0]);
                    }}
                    className={`w-full rounded-[16px] border-2 border-dashed px-4 py-5 flex flex-col items-center justify-center text-center gap-1.5 transition-colors cursor-pointer ${
                      isDragging
                        ? 'border-[#2563EB] bg-[#EFF6FF]'
                        : 'border-[#DDD8CE] hover:border-[#2563EB]/60 bg-[#FAF8F5] hover:bg-[#EFF6FF]/40'
                    }`}
                  >
                    <span className="w-10 h-10 rounded-full bg-white border border-[#E7E3DB] text-[#2563EB] flex items-center justify-center shadow-2xs">
                      <ImagePlus className="w-5 h-5" />
                    </span>
                    <span className="text-[13.5px] font-bold text-[#18181B]">
                      Chek skrinshotini tanlang
                    </span>
                    <span className="text-[11.5px] text-[#71717A] font-medium">
                      Click, Payme, Uzum yoki bank cheki · JPG, PNG (4 MB gacha)
                    </span>
                  </button>
                ) : (
                  <div className="rounded-[16px] bg-[#FAF8F5] border border-[#ECE8E0] p-3 flex items-center gap-3">
                    {previewUrl && (
                      <img
                        src={previewUrl}
                        alt="Yuklangan chek"
                        className="w-14 h-16 rounded-[10px] object-cover border border-[#E7E3DB] bg-white shrink-0"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-bold text-[#18181B] truncate">
                        {selectedFile.name}
                      </p>
                      <p className="text-[11.5px] text-[#71717A] font-medium">
                        {(selectedFile.size / 1024).toFixed(0)} KB · Tekshirishga tayyor
                      </p>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => fileInputRef.current?.click()}
                        className="mt-1 text-[12px] font-bold text-[#2563EB] hover:underline cursor-pointer"
                      >
                        Boshqa rasm tanlash
                      </button>
                    </div>
                  </div>
                )}

                {errorUz && (
                  <div className="px-3.5 py-2.5 rounded-[12px] bg-[#FEF2F2] border border-[#FECACA] text-[12.5px] font-semibold text-[#DC2626] leading-snug">
                    {errorUz}
                  </div>
                )}

                {successUz && (
                  <div className="px-3.5 py-2.5 rounded-[12px] bg-[#ECFDF5] border border-[#A7F3D0] text-[12.5px] font-bold text-[#059669] leading-snug">
                    {successUz}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!selectedFile || submitting}
                  onClick={() => void handleVerifyReceipt()}
                  className="min-h-[48px] w-full rounded-[14px] bg-[#1E3A8A] hover:bg-[#172554] disabled:bg-[#E4E4E7] disabled:text-[#A1A1AA] text-white text-[14.5px] font-bold inline-flex items-center justify-center gap-2 shadow-[0_10px_22px_-8px_rgba(30,58,138,0.42)] disabled:shadow-none transition-all cursor-pointer disabled:cursor-not-allowed"
                >
                  {submitting ? (
                    <>
                      <span className="w-4 h-4 rounded-full border-2 border-white/35 border-t-white animate-spin" />
                      <span>Chek tekshirilmoqda...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4 stroke-[2.3]" />
                      <span>Chekni tekshirish va Pro yoqish</span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
