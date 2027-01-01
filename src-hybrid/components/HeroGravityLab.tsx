import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { MirvikMood } from '../types/board';
import { MirvikMascot } from './MirvikMascot';

type EnvMode = 'air' | 'vacuum';
type SimPhase = 'dropping' | 'iron_landed' | 'both_landed';

const GRAVITY = 9.81; // m/s^2
const DROP_HEIGHT_M = 20.0; // Exact 1:1 real-time vacuum fall: sqrt(2*20/9.81) = 2.019 s
const IRON_DRAG_K = 0.0012; // Tiny aerodynamic drag on 10 kg steel sphere
const FEATHER_DRAG_K = 0.43; // Strong quadratic air drag on 10 g feather (v_term ~ 4.78 m/s)

interface AirParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
}

interface ImpactRing {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  color: string;
}

interface SparkDot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  r: number;
  color: string;
}

function createAirParticles(): AirParticle[] {
  const pts: AirParticle[] = [];
  for (let i = 0; i < 36; i++) {
    pts.push({
      x: (i * 0.6180339887 + 0.07) % 1,
      y: (i * 0.3819660113 + 0.11) % 1,
      r: 1.4 + (i % 3) * 0.65,
      vx: ((i % 2 === 0 ? 1 : -1) * (0.012 + (i % 5) * 0.004)),
      vy: -0.008 - (i % 4) * 0.004,
      alpha: 0.18 + (i % 4) * 0.07,
    });
  }
  return pts;
}

function drawMetallicSphere(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  vy: number,
  floorY: number
) {
  // Subtle downward motion streak at higher speeds
  if (vy > 3.5) {
    const streakLen = Math.min(48, vy * 2.1);
    const streakGrad = ctx.createLinearGradient(x, y - r - streakLen, x, y);
    streakGrad.addColorStop(0, 'rgba(37, 99, 235, 0)');
    streakGrad.addColorStop(1, 'rgba(37, 99, 235, 0.18)');
    ctx.fillStyle = streakGrad;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.72, y);
    ctx.lineTo(x + r * 0.72, y);
    ctx.lineTo(x + r * 0.25, y - r - streakLen);
    ctx.lineTo(x - r * 0.25, y - r - streakLen);
    ctx.closePath();
    ctx.fill();
  }

  // Dynamic contact shadow on the floor
  const heightNorm = Math.max(0, Math.min(1, (floorY - (y + r)) / (floorY * 0.85)));
  const shadowRx = r * (0.55 + (1 - heightNorm) * 0.65);
  const shadowRy = 3.2 + (1 - heightNorm) * 2.6;
  ctx.save();
  ctx.fillStyle = `rgba(15, 23, 42, ${(0.06 + (1 - heightNorm) * 0.22).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(x, floorY + 1, shadowRx, shadowRy, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Sculpted 3D iron sphere shading
  const grad = ctx.createRadialGradient(x - r * 0.34, y - r * 0.36, r * 0.08, x, y, r * 1.05);
  grad.addColorStop(0, '#E2E8F0');
  grad.addColorStop(0.24, '#64748B');
  grad.addColorStop(0.68, '#1E293B');
  grad.addColorStop(0.92, '#0F172A');
  grad.addColorStop(1, '#334155');

  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle cobalt rim light on bottom-right edge
  ctx.strokeStyle = 'rgba(59, 130, 246, 0.32)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Crisp studio specular glint
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.34, y - r * 0.34, r * 0.22, r * 0.13, -Math.PI / 4, 0, Math.PI * 2);
  ctx.fill();

  // Clean engraved weight text on the sphere
  ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
  ctx.font = '700 9.5px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('10kg', x, y + 2);
}

function drawBirdFeather(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  floorY: number,
  isVacuum: boolean,
  vy: number
) {
  // Subtle motion slipstream in vacuum so lockstep speed feels palpable
  if (isVacuum && vy > 3.5) {
    const streakLen = Math.min(44, vy * 1.9);
    const streakGrad = ctx.createLinearGradient(x, y - 14 - streakLen, x, y);
    streakGrad.addColorStop(0, 'rgba(37, 99, 235, 0)');
    streakGrad.addColorStop(1, 'rgba(59, 130, 246, 0.16)');
    ctx.fillStyle = streakGrad;
    ctx.fillRect(x - 10, y - 14 - streakLen, 20, streakLen);
  }

  // Soft floor shadow beneath feather
  const heightNorm = Math.max(0, Math.min(1, (floorY - (y + 10)) / (floorY * 0.85)));
  ctx.fillStyle = `rgba(37, 99, 235, ${(0.04 + (1 - heightNorm) * 0.14).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(x, floorY + 1, 12 + (1 - heightNorm) * 8, 2.5 + (1 - heightNorm) * 1.8, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);

  // Outer feather vane (clean cobalt-sky editorial vector feather)
  const vaneGrad = ctx.createLinearGradient(-24, -8, 24, 8);
  vaneGrad.addColorStop(0, '#DBEAFE');
  vaneGrad.addColorStop(0.55, '#60A5FA');
  vaneGrad.addColorStop(1, '#2563EB');

  ctx.fillStyle = vaneGrad;
  ctx.strokeStyle = '#1D4ED8';
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  ctx.moveTo(-24, 2);
  ctx.bezierCurveTo(-18, -11, 2, -13, 21, -2);
  ctx.bezierCurveTo(25, 0, 25, 3, 20, 5);
  ctx.bezierCurveTo(6, 11, -12, 10, -20, 4);
  // Small crisp barb notch on lower vane
  ctx.lineTo(-14, 1);
  ctx.lineTo(-24, 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Delicate feather barb texture strokes
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 0.9;
  for (let b = -10; b <= 12; b += 5.5) {
    ctx.beginPath();
    ctx.moveTo(b, 1);
    ctx.lineTo(b + 3.5, -5.5);
    ctx.moveTo(b, 1.5);
    ctx.lineTo(b + 3, 6.2);
    ctx.stroke();
  }

  // Luminous central quill spine (rachis)
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.75;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-27, 4.5);
  ctx.quadraticCurveTo(-2, 0.5, 20, -0.5);
  ctx.stroke();

  ctx.restore();
}

export const HeroGravityLab: React.FC = () => {
  const [envMode, setEnvMode] = useState<EnvMode>('air');
  const [simPhase, setSimPhase] = useState<SimPhase>('dropping');
  const [reactionNonce, setReactionNonce] = useState<number>(1);
  const [dropCount, setDropCount] = useState<number>(1);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const ironTimerElRef = useRef<HTMLSpanElement | null>(null);
  const featherTimerElRef = useRef<HTMLSpanElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 540, h: 310, dpr: 2 });

  const envRef = useRef<EnvMode>('air');
  const simRef = useRef({
    elapsed: 0,
    airVisual: 1, // smoothly tweens 1 (air) <-> 0 (vacuum)
    ironY: 0,
    ironV: 0,
    ironLanded: false,
    ironTime: 0,
    ironBounce: 0,
    featherY: 0,
    featherV: 0,
    featherXOffset: 0,
    featherAngle: 0,
    featherLanded: false,
    featherTime: 0,
    reportedPhase: 'dropping' as SimPhase,
    airParticles: createAirParticles(),
    rings: [] as ImpactRing[],
    sparks: [] as SparkDot[],
    reducedMotion: false,
  });

  const resetAndDrop = useCallback((nextMode: EnvMode) => {
    envRef.current = nextMode;
    setEnvMode(nextMode);
    setDropCount((c) => c + 1);

    const s = simRef.current;
    s.elapsed = 0;
    s.ironY = 0;
    s.ironV = 0;
    s.ironLanded = false;
    s.ironTime = 0;
    s.ironBounce = 0;
    s.featherY = 0;
    s.featherV = 0;
    s.featherXOffset = 0;
    s.featherAngle = 0;
    s.featherLanded = false;
    s.featherTime = 0;
    s.rings = [];
    s.sparks = [];
    s.reportedPhase = 'dropping';
    setSimPhase('dropping');

    if (s.reducedMotion) {
      // Respect reduced motion: immediately display final scientific landed state
      s.ironY = DROP_HEIGHT_M;
      s.featherY = DROP_HEIGHT_M;
      s.ironLanded = true;
      s.featherLanded = true;
      s.ironTime = nextMode === 'vacuum' ? 2.02 : 2.04;
      s.featherTime = nextMode === 'vacuum' ? 2.02 : 4.68;
      s.airVisual = nextMode === 'vacuum' ? 0 : 1;
      s.reportedPhase = 'both_landed';
      setSimPhase('both_landed');
      if (ironTimerElRef.current) ironTimerElRef.current.textContent = `${s.ironTime.toFixed(2)} s`;
      if (featherTimerElRef.current) {
        featherTimerElRef.current.textContent = `${s.featherTime.toFixed(2)} s`;
      }
    } else {
      if (ironTimerElRef.current) ironTimerElRef.current.textContent = '0.00 s';
      if (featherTimerElRef.current) featherTimerElRef.current.textContent = '0.00 s';
    }
  }, []);

  const mirvikState: { mood: MirvikMood; line: string } = useMemo(() => {
    if (envMode === 'vacuum') {
      if (simPhase === 'both_landed') {
        return {
          mood: 'eureka',
          line: '2.02 s = 2.02 s! Ikkalasi aynan bir millisoniyada tushdi! Aybdor og‘irlik emas — havo ekan!',
        };
      }
      return {
        mood: 'shocked',
        line: 'Havo so‘rib olindi! Diqqat bilan qara — 10 kg temir va qush pati baravar ketyapti!',
      };
    }
    if (simPhase === 'both_landed') {
      return {
        mood: 'teasing',
        line: 'Hamma «og‘ir tosh tezroq tushadi» deydi... Endi Vakuum tugmasini bosib ko‘r-chi!',
      };
    }
    if (simPhase === 'iron_landed') {
      return {
        mood: 'thinking',
        line: '10 kg temir allaqachon tushdi, pat esa havoda tebranyapti — nima uchun deb o‘ylaysan?',
      };
    }
    return {
      mood: 'friendly',
      line: '10 kg temir shar va 10 g qush pati bir balandlikdan tashlandi — qaysi biri yutadi?',
    };
  }, [envMode, simPhase]);

  useEffect(() => {
    setReactionNonce((n) => n + 1);
  }, [mirvikState.mood, dropCount]);

  // Retina Canvas Resize + Smooth 60-120 FPS Physics Loop (0 React re-renders per frame)
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const reduced =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    simRef.current.reducedMotion = reduced;
    if (reduced) {
      resetAndDrop('air');
    }

    const syncCanvasSize = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(280, Math.round(rect.width));
      const h = w < 420 ? 276 : 316;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };
    syncCanvasSize();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncCanvasSize) : null;
    ro?.observe(wrap);

    let inView = true;
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inView = Boolean(entries[0]?.isIntersecting);
            },
            { threshold: 0.05 }
          )
        : null;
    io?.observe(wrap);

    let rafId = 0;
    let lastTs = performance.now();

    const spawnImpact = (x: number, y: number, color: string, sparkCount: number) => {
      const s = simRef.current;
      s.rings.push({ x, y, r: 6, maxR: 38, alpha: 0.62, color });
      for (let i = 0; i < sparkCount; i++) {
        const ang = -Math.PI * (0.12 + (i / Math.max(1, sparkCount - 1)) * 0.76);
        const spd = 28 + (i % 3) * 20;
        s.sparks.push({
          x,
          y: y - 1,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          alpha: 0.75,
          r: 1.8 + (i % 2) * 0.9,
          color,
        });
      }
    };

    const drawFrame = (now: number) => {
      const rawDt = Math.min(0.032, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const s = simRef.current;
      const mode = envRef.current;
      const { w, h, dpr } = sizeRef.current;

      const padX = w < 400 ? 16 : 24;
      const chamberLeft = padX;
      const chamberTop = 14;
      const chamberW = w - padX * 2;
      const chamberH = h - 28;
      const startY = chamberTop + 36;
      const floorY = chamberTop + chamberH - 22;
      const fallPx = Math.max(120, floorY - startY);
      const ironX = chamberLeft + chamberW * 0.31;
      const featherBaseX = chamberLeft + chamberW * 0.69;
      const sphereR = w < 400 ? 16 : 19;

      // Smoothly tween air density visualization (1 -> 0 when switching to Vacuum)
      const targetAir = mode === 'vacuum' ? 0 : 1;
      s.airVisual += (targetAir - s.airVisual) * Math.min(1, rawDt * 7.5);

      // Step physics ONLY when visible & active
      if (!s.reducedMotion && inView && !document.hidden) {
        const dt = rawDt;

        // Ambient air particles drift gently in Air mode, lift upward while evacuating to Vacuum
        for (const p of s.airParticles) {
          p.x = (p.x + p.vx * dt + 1) % 1;
          const evacBoost = targetAir === 0 ? -0.55 : 0;
          p.y = (p.y + (p.vy + evacBoost) * dt + 1) % 1;
        }

        if (!s.ironLanded || !s.featherLanded) {
          s.elapsed += dt;
        }

        // 1. Iron Sphere (10 kg) integration (sub-stepped 2x for surgical accuracy)
        if (!s.ironLanded) {
          const subDt = dt * 0.5;
          for (let k = 0; k < 2; k++) {
            const dragA = mode === 'air' ? IRON_DRAG_K * s.ironV * s.ironV : 0;
            const a = GRAVITY - dragA;
            s.ironV += a * subDt;
            s.ironY += s.ironV * subDt;
            if (s.ironY >= DROP_HEIGHT_M) {
              s.ironY = DROP_HEIGHT_M;
              s.ironLanded = true;
              s.ironTime = s.elapsed;
              s.ironBounce = 1;
              spawnImpact(ironX, floorY, mode === 'vacuum' ? '#2563EB' : '#475569', 7);
              break;
            }
          }
          if (ironTimerElRef.current) {
            ironTimerElRef.current.textContent = `${(s.ironLanded ? s.ironTime : s.elapsed).toFixed(2)} s`;
          }
        } else if (s.ironBounce > 0.01) {
          s.ironBounce = Math.max(0, s.ironBounce - dt * 3.4);
        }

        // 2. Bird Feather (10 g) integration
        if (!s.featherLanded) {
          const subDt = dt * 0.5;
          for (let k = 0; k < 2; k++) {
            if (mode === 'vacuum') {
              // Exact same vacuum acceleration g — dead-heat sync!
              s.featherV += GRAVITY * subDt;
              s.featherY += s.featherV * subDt;
              s.featherXOffset *= 0.85;
              s.featherAngle *= 0.85;
            } else {
              const dragA = FEATHER_DRAG_K * s.featherV * s.featherV;
              const a = Math.max(0, GRAVITY - dragA);
              s.featherV += a * subDt;
              s.featherY += s.featherV * subDt;
              // Graceful aerodynamic flutter sway in air
              const flutterEnv = Math.min(1, s.elapsed * 1.4);
              const swayAmp = Math.min(26, chamberW * 0.065) * flutterEnv;
              s.featherXOffset = Math.sin(s.elapsed * 3.35) * swayAmp;
              s.featherAngle = Math.cos(s.elapsed * 3.35) * 0.34 * flutterEnv;
            }

            if (s.featherY >= DROP_HEIGHT_M) {
              s.featherY = DROP_HEIGHT_M;
              s.featherLanded = true;
              // Guarantee exact scientific display sync in Vacuum
              s.featherTime = mode === 'vacuum' && s.ironLanded ? s.ironTime : s.elapsed;
              s.featherAngle = 0;
              spawnImpact(
                featherBaseX + s.featherXOffset,
                floorY,
                '#2563EB',
                mode === 'vacuum' ? 7 : 3
              );
              break;
            }
          }
          if (featherTimerElRef.current) {
            featherTimerElRef.current.textContent = `${(s.featherLanded ? s.featherTime : s.elapsed).toFixed(2)} s`;
          }
        }

        // Update impact rings & dust sparks
        for (let i = s.rings.length - 1; i >= 0; i--) {
          const ring = s.rings[i];
          ring.r += dt * 78;
          ring.alpha -= dt * 1.45;
          if (ring.alpha <= 0 || ring.r >= ring.maxR) s.rings.splice(i, 1);
        }
        for (let i = s.sparks.length - 1; i >= 0; i--) {
          const sp = s.sparks[i];
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.vy += 120 * dt;
          sp.alpha -= dt * 1.8;
          if (sp.alpha <= 0) s.sparks.splice(i, 1);
        }

        // Emit discrete React phase transitions ONLY when changed
        const nextPhase: SimPhase =
          s.ironLanded && s.featherLanded
            ? 'both_landed'
            : s.ironLanded
              ? 'iron_landed'
              : 'dropping';
        if (nextPhase !== s.reportedPhase) {
          s.reportedPhase = nextPhase;
          setSimPhase(nextPhase);
        }
      }

      // === RENDER CRISP RETINA FRAME ===
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        // Soft lab backdrop
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(0, 0, w, h);

        // Glass chamber container (shifts subtly toward crisp cobalt tint in Vacuum)
        const vacTint = 1 - s.airVisual;
        const chGrad = ctx.createLinearGradient(chamberLeft, chamberTop, chamberLeft, chamberTop + chamberH);
        chGrad.addColorStop(
          0,
          `rgba(${Math.round(255 - vacTint * 16)}, ${Math.round(255 - vacTint * 9)}, 255, 1)`
        );
        chGrad.addColorStop(
          1,
          `rgba(${Math.round(248 - vacTint * 10)}, ${Math.round(250 - vacTint * 4)}, 255, 1)`
        );

        ctx.beginPath();
        ctx.roundRect(chamberLeft, chamberTop, chamberW, chamberH, 14);
        ctx.fillStyle = chGrad;
        ctx.fill();
        ctx.strokeStyle =
          vacTint > 0.5
            ? `rgba(37, 99, 235, ${(0.22 + vacTint * 0.24).toFixed(2)})`
            : '#E2E8F0';
        ctx.lineWidth = vacTint > 0.5 ? 1.5 : 1.1;
        ctx.stroke();

        // Clip interior to glass chamber
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(chamberLeft + 1, chamberTop + 1, chamberW - 2, chamberH - 2, 13);
        ctx.clip();

        // Subtle altitude depth grid lines (0m, 5m, 10m, 15m, 20m)
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let m = 0; m <= 20; m += 5) {
          const ly = startY + (m / DROP_HEIGHT_M) * fallPx;
          ctx.strokeStyle = m === 20 ? '#CBD5E1' : 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = m === 20 ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(chamberLeft + 12, ly);
          ctx.lineTo(chamberLeft + chamberW - 40, ly);
          ctx.stroke();

          ctx.fillStyle = '#94A3B8';
          ctx.fillText(`${20 - m}m`, chamberLeft + chamberW - 10, ly);
        }

        // Translucent drifting air molecules (fade out cleanly in Vacuum!)
        if (s.airVisual > 0.02) {
          for (const p of s.airParticles) {
            const px = chamberLeft + 14 + p.x * (chamberW - 56);
            const py = chamberTop + 10 + p.y * (chamberH - 36);
            ctx.fillStyle = `rgba(100, 116, 139, ${(p.alpha * s.airVisual).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Clean lab floor surface
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(chamberLeft, floorY, chamberW, chamberTop + chamberH - floorY);

        // Compute object pixel Y positions
        const ironBounceOffset = s.ironLanded
          ? Math.abs(Math.sin(s.ironBounce * Math.PI * 1.5)) * s.ironBounce * 7
          : 0;
        const ironCenterY =
          startY + (s.ironY / DROP_HEIGHT_M) * (fallPx - sphereR) - ironBounceOffset;
        const featherCenterY = startY + (s.featherY / DROP_HEIGHT_M) * (fallPx - 10);
        const featherCenterX = featherBaseX + s.featherXOffset;

        // Horizontal Cobalt Sync Laser Line in Vacuum showing dead-heat side-by-side drop!
        if (mode === 'vacuum' && !s.ironLanded && s.ironY > 0.4) {
          ctx.save();
          ctx.strokeStyle = 'rgba(37, 99, 235, 0.38)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(ironX + sphereR + 8, ironCenterY);
          ctx.lineTo(featherCenterX - 28, ironCenterY);
          ctx.stroke();
          ctx.restore();
        }

        // Soft airflow curve cues under feather in Air mode
        if (mode === 'air' && !s.featherLanded && s.featherV > 1.2) {
          ctx.save();
          ctx.strokeStyle = 'rgba(59, 130, 246, 0.24)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(featherCenterX, featherCenterY + 14, 18, Math.PI * 0.2, Math.PI * 0.8);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(featherCenterX, featherCenterY + 22, 12, Math.PI * 0.25, Math.PI * 0.75);
          ctx.stroke();
          ctx.restore();
        }

        // Draw impact shockwave rings & floor sparks
        for (const ring of s.rings) {
          ctx.strokeStyle = ring.color;
          ctx.globalAlpha = Math.max(0, ring.alpha);
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.ellipse(ring.x, ring.y, ring.r, ring.r * 0.26, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        for (const sp of s.sparks) {
          ctx.fillStyle = sp.color;
          ctx.globalAlpha = Math.max(0, sp.alpha);
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        // Draw 10 kg Iron Sphere & 10 g Bird Feather
        drawMetallicSphere(ctx, ironX, ironCenterY, sphereR, s.ironV, floorY);
        drawBirdFeather(
          ctx,
          featherCenterX,
          featherCenterY,
          s.featherAngle,
          floorY,
          mode === 'vacuum',
          s.featherV
        );

        // Top-left atmospheric pressure micro-readout inside chamber
        ctx.font = '600 10.5px "IBM Plex Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = mode === 'vacuum' ? '#2563EB' : '#64748B';
        ctx.fillText(
          mode === 'vacuum' ? '0.00 kPa · VAKUUM' : '101.3 kPa · HAVO',
          chamberLeft + 14,
          chamberTop + 12
        );

        // Celebratory Dead-Heat Result Pill in Vacuum after synchronized landing
        if (mode === 'vacuum' && s.ironLanded && s.featherLanded) {
          const pillW = 196;
          const pillH = 30;
          const pillX = chamberLeft + (chamberW - pillW) * 0.5;
          const pillY = chamberTop + chamberH * 0.4;
          ctx.fillStyle = '#2563EB';
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, 15);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 12px "Plus Jakarta Sans", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            `${s.ironTime.toFixed(2)} s = ${s.featherTime.toFixed(2)} s · BARAVAR!`,
            pillX + pillW * 0.5,
            pillY + pillH * 0.5 + 0.5
          );
        }

        ctx.restore();
        ctx.restore();
      }

      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      io?.disconnect();
    };
  }, [resetAndDrop]);

  return (
    <div
      role="region"
      aria-label="Galiley erkin tushish tajribasi: 10 kilogramm temir shar va 10 gramm qush pati havo va vakuumda"
      className="w-full rounded-[16px] bg-white border border-[#E2E8F0] overflow-hidden"
    >
      {/* Top Precision Header: Title Left | Air/Vacuum Switch + Replay Right */}
      <div className="px-3.5 sm:px-5 py-3 border-b border-[#F1F5F9] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="w-2 h-2 rounded-full bg-[#2563EB] shrink-0"
          />
          <span className="text-[13px] font-bold text-[#0F172A] truncate">
            Galiley tajribasi · 20 m
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Muhitni tanlash"
            className="inline-flex p-0.5 rounded-full bg-[#F1F5F9] border border-[#E2E8F0]"
          >
            <button
              type="button"
              aria-pressed={envMode === 'air'}
              onClick={() => resetAndDrop('air')}
              className={`min-h-[34px] px-3.5 rounded-full text-[12.5px] font-bold transition-colors cursor-pointer ${
                envMode === 'air'
                  ? 'bg-white text-[#0F172A]'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Havo
            </button>
            <button
              type="button"
              aria-pressed={envMode === 'vacuum'}
              onClick={() => resetAndDrop('vacuum')}
              className={`min-h-[34px] px-3.5 rounded-full text-[12.5px] font-bold transition-colors cursor-pointer ${
                envMode === 'vacuum'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Vakuum
            </button>
          </div>

          <button
            type="button"
            onClick={() => resetAndDrop(envMode)}
            aria-label="Qayta tashlash"
            title="Qayta tashlash"
            className="w-9 h-9 rounded-full bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] text-[#334155] hover:text-[#2563EB] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-4 h-4 stroke-[2.2]" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Retina 60-120 FPS Interactive Physics Canvas (Click chamber to replay) */}
      <div
        ref={wrapRef}
        onClick={() => resetAndDrop(envMode)}
        title="Qayta tashlash uchun bosing"
        className="w-full cursor-pointer select-none bg-[#F8FAFC]"
      >
        <canvas ref={canvasRef} className="block w-full" />
      </div>

      {/* Synchronized Dual Millisecond Chronometers */}
      <div className="px-4 sm:px-5 py-2.5 border-t border-[#F1F5F9] grid grid-cols-2 gap-3 bg-white">
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-[10px] bg-[#F8FAFC] border border-[#E2E8F0]/80">
          <span className="text-[12px] font-bold text-[#334155]">10 kg temir</span>
          <span
            ref={ironTimerElRef}
            className="text-[13px] font-bold text-[#0F172A] tabular-nums"
            style={{ fontFamily: "'IBM Plex Mono', monospace" }}
          >
            0.00 s
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-[10px] bg-[#F8FAFC] border border-[#E2E8F0]/80">
          <span className="text-[12px] font-bold text-[#334155]">10 g pat</span>
          <span
            ref={featherTimerElRef}
            className={`text-[13px] font-bold tabular-nums ${
              envMode === 'vacuum' ? 'text-[#2563EB]' : 'text-[#475569]'
            }`}
            style={{ fontFamily: "'IBM Plex Mono', monospace" }}
          >
            0.00 s
          </span>
        </div>
      </div>

      {/* Non-Overlapping Original 3D Mirvik Reaction Bar */}
      <div className="px-4 sm:px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center gap-3">
        <div className="shrink-0">
          <MirvikMascot
            mood={mirvikState.mood}
            reactionNonce={reactionNonce}
            isSpeaking={false}
            mouthLevel={0}
            size={48}
          />
        </div>
        <div className="min-w-0">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
            Mirvik
          </span>
          <p className="text-[13.5px] leading-snug font-semibold text-[#0F172A]">
            {mirvikState.line}
          </p>
        </div>
      </div>
    </div>
  );
};
