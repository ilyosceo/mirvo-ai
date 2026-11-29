---
name: mirvik-antigravity-builder
version: 3.0.0
target_ide: Google Antigravity
project: Mirvo AI — Mirvik Interactive STEM Tutor (React + Mafs + JSON MVP)
language: uz-Latn (Colloquial Live Uzbek)
---

# MIRVIK MVP — MASTER BUILDER SKILL (React + Vite + Mafs + Tailwind + OmniVoice)

1. **No Per-Lesson HTML Generation:** Every math/calculus lesson is a ~20-line `MathBoardSpec` JSON rendered at 60 FPS by `components/mirvik/MathBoard.tsx` (`Mafs` + `useMovablePoint` + `mathjs` + `KaTeX`).
2. **Mobile-Native Zero-Scroll (`100dvh`):** On mobile (`<1024px`), top 58% is `MathBoard` (`touch-action: none`), bottom 42% is Mirvik + subtitle + single Turn-Taking control dock (`pointTo: "up"`). On desktop (`>=1024px`), left 36% is Mirvik (`pointTo: "right"`), right 64% is `MathBoard`.
3. **Patience Engine (`lib/patienceEngine.ts`):** `patience=80` -> 1st fail (`wink`/`friendly`, `-20`) -> 2nd fail (`oops`/`angry`, `-30`) -> 3rd fail or `"Tushunmadim"` triggers mandatory **AUTO-BRAKE** (`calm`/`thinking`, `patience=75`, `fails=0`, rotates scenario `radar -> fast_charge -> baklajka -> reels`).
4. **3-Layer Emotional Audio + Mandatory Uzbek Normalization (`lib/uzTtsNormalizer.ts`):**
   - Layer 1: `<50ms` pre-cached reaction audio (`public/audio/reactions/*.wav`) + cached flagship Hosila steps (`public/audio/lessons/hosila/*.wav`).
   - Layer 2: Modal.com `OmniVoice` (`modal_app.py`) with `EMOTION_BANK` (`friendly`, `angry`, `celebrate`, `calm`), `scaledown_window=45`, `@modal.concurrent(max_inputs=8)`, `X-Gen-Time` header, NEVER passing invalid `instruct="angry"`.
   - Layer 3: `uzTtsNormalizer.ts` converts all digits (`300`, `120`, `0`, `100%`, `30°`) and math (`$f'(x)$`, `$\Delta x \to 0$`) into spoken Uzbek words before TTS.
5. **Real-Time RMS Lip-Sync & 4-State Turn Manager:** Web Audio `AnalyserNode` (`fftSize=256`) drives Mirvik's mouth via real RMS intensity; Mic is strictly OFF during `SPEAKING` and uses local VAD (`0.9s` silence) in `LISTENING`.
