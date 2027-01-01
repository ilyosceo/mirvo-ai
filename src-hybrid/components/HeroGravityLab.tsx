import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { MirvikMood } from '../types/board';
import { MirvikMascot } from './MirvikMascot';

type EnvMode = 'air' | 'vacuum';
type PlanetId = 'earth' | 'moon' | 'jupiter';
type SimPhase = 'dropping' | 'iron_landed' | 'both_landed';

interface PlanetSpec {
  id: PlanetId;
  label: string;
  gravity: number;
  airPressureKpa: number;
  featherDragK: number;
  ironDragK: number;
  accentHex: string;
}

const PLANETS: Record<PlanetId, PlanetSpec> = {
  earth: {
    id: 'earth',
    label: 'Yer',
    gravity: 9.81,
    airPressureKpa: 101.3,
    featherDragK: 0.43,
    ironDragK: 0.0012,
    accentHex: '#38BDF8',
  },
  moon: {
    id: 'moon',
    label: 'Oy',
    gravity: 1.62,
    airPressureKpa: 28.0,
    featherDragK: 0.16,
    ironDragK: 0.0005,
    accentHex: '#93C5FD',
  },
  jupiter: {
    id: 'jupiter',
    label: 'Yupiter',
    gravity: 24.79,
    airPressureKpa: 240.0,
    featherDragK: 0.92,
    ironDragK: 0.0024,
    accentHex: '#60A5FA',
  },
};

const PLANET_ORDER: PlanetId[] = ['earth', 'moon', 'jupiter'];
const DROP_HEIGHT_M = 20.0; // Exact 1:1 real-time vacuum fall on Earth: sqrt(2*20/9.81) = 2.02 s

interface AirParticle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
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

function createParticles(): AirParticle[] {
  const pts: AirParticle[] = [];
  for (let i = 0; i < 42; i++) {
    pts.push({
      x: (i * 0.6180339887 + 0.07) % 1,
      y: (i * 0.3819660113 + 0.11) % 1,
      r: 1.1 + (i % 3) * 0.6,
      vx: (i % 2 === 0 ? 1 : -1) * (0.011 + (i % 5) * 0.0035),
      vy: -0.009 - (i % 4) * 0.0035,
      alpha: 0.18 + (i % 4) * 0.09,
      phase: i * 0.9,
    });
  }
  return pts;
}

function drawSteelSphereDark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  vy: number,
  floorY: number,
  isVacuum: boolean
) {
  // Luminous slipstream trail while accelerating
  if (vy > 2.2) {
    const streakLen = Math.min(64, vy * 2.5);
    const streakGrad = ctx.createLinearGradient(x, y - r - streakLen, x, y);
    streakGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
    streakGrad.addColorStop(1, isVacuum ? 'rgba(56, 189, 248, 0.34)' : 'rgba(148, 163, 184, 0.24)');
    ctx.fillStyle = streakGrad;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.72, y);
    ctx.lineTo(x + r * 0.72, y);
    ctx.lineTo(x + r * 0.24, y - r - streakLen);
    ctx.lineTo(x - r * 0.24, y - r - streakLen);
    ctx.closePath();
    ctx.fill();
  }

  // Soft ambient halo behind sphere
  const halo = ctx.createRadialGradient(x, y, r * 0.3, x, y, r * 2.1);
  halo.addColorStop(0, isVacuum ? 'rgba(56, 189, 248, 0.22)' : 'rgba(148, 163, 184, 0.12)');
  halo.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
  ctx.fill();

  // Floor contact shadow / reflection
  const heightNorm = Math.max(0, Math.min(1, (floorY - (y + r)) / Math.max(80, floorY * 0.8)));
  const shadowRx = r * (0.6 + (1 - heightNorm) * 0.62);
  const shadowRy = 3 + (1 - heightNorm) * 2.5;
  ctx.fillStyle = `rgba(2, 6, 23, ${(0.28 + (1 - heightNorm) * 0.42).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(x, floorY + 2, shadowRx, shadowRy, 0, 0, Math.PI * 2);
  ctx.fill();

  // Sculpted high-contrast titanium-steel 3D sphere
  const grad = ctx.createRadialGradient(x - r * 0.36, y - r * 0.38, r * 0.08, x, y, r * 1.05);
  grad.addColorStop(0, '#F8FAFC');
  grad.addColorStop(0.22, '#CBD5E1');
  grad.addColorStop(0.56, '#475569');
  grad.addColorStop(0.88, '#1E293B');
  grad.addColorStop(1, '#38BDF8');

  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  // Crisp cyan rim edge
  ctx.strokeStyle = isVacuum ? 'rgba(56, 189, 248, 0.72)' : 'rgba(203, 213, 225, 0.42)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Studio specular highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.34, y - r * 0.34, r * 0.22, r * 0.12, -Math.PI / 4, 0, Math.PI * 2);
  ctx.fill();

  // Engraved weight label
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 9.5px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('10 kg', x, y + 3);
}

function drawLuminousFeatherDark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  floorY: number,
  isVacuum: boolean,
  vy: number
) {
  // Motion slipstream in Vacuum
  if (isVacuum && vy > 2.2) {
    const streakLen = Math.min(58, vy * 2.3);
    const streakGrad = ctx.createLinearGradient(x, y - 14 - streakLen, x, y);
    streakGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
    streakGrad.addColorStop(1, 'rgba(56, 189, 248, 0.3)');
    ctx.fillStyle = streakGrad;
    ctx.fillRect(x - 11, y - 14 - streakLen, 22, streakLen);
  }

  // Soft luminous glow aura around feather
  const aura = ctx.createRadialGradient(x, y, 2, x, y, 34);
  aura.addColorStop(0, isVacuum ? 'rgba(56, 189, 248, 0.28)' : 'rgba(96, 165, 250, 0.18)');
  aura.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(x, y, 34, 0, Math.PI * 2);
  ctx.fill();

  // Floor contact shadow
  const heightNorm = Math.max(0, Math.min(1, (floorY - (y + 10)) / Math.max(80, floorY * 0.8)));
  ctx.fillStyle = `rgba(56, 189, 248, ${(0.08 + (1 - heightNorm) * 0.22).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(
    x,
    floorY + 2,
    13 + (1 - heightNorm) * 8,
    2.4 + (1 - heightNorm) * 1.8,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);

  // Luminous cobalt-cyan feather vane with warm amber-gold inner filament highlight
  const vaneGrad = ctx.createLinearGradient(-26, -10, 26, 8);
  vaneGrad.addColorStop(0, '#FDE68A');
  vaneGrad.addColorStop(0.28, '#BAE6FD');
  vaneGrad.addColorStop(0.66, '#38BDF8');
  vaneGrad.addColorStop(1, '#2563EB');

  ctx.fillStyle = vaneGrad;
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-25, 2.5);
  ctx.bezierCurveTo(-18, -12, 3, -14, 23, -2);
  ctx.bezierCurveTo(27, 0.5, 27, 3.5, 22, 6);
  ctx.bezierCurveTo(6, 12, -12, 10.5, -21, 4.5);
  ctx.lineTo(-14, 1.2);
  ctx.lineTo(-25, 2.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Delicate barb strokes
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 0.9;
  for (let b = -10; b <= 14; b += 5.5) {
    ctx.beginPath();
    ctx.moveTo(b, 1);
    ctx.lineTo(b + 3.5, -6);
    ctx.moveTo(b, 1.5);
    ctx.lineTo(b + 3, 6.5);
    ctx.stroke();
  }

  // Glowing white rachis quill spine
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-28, 5);
  ctx.quadraticCurveTo(-2, 0.5, 22, -0.5);
  ctx.stroke();

  ctx.restore();
}

export const HeroGravityLab: React.FC = () => {
  const [envMode, setEnvMode] = useState<EnvMode>('air');
  const [planet, setPlanet] = useState<PlanetId>('earth');
  const [simPhase, setSimPhase] = useState<SimPhase>('dropping');
  const [reactionNonce, setReactionNonce] = useState<number>(1);
  const [dropCount, setDropCount] = useState<number>(1);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const ironTimerElRef = useRef<HTMLSpanElement | null>(null);
  const featherTimerElRef = useRef<HTMLSpanElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 540, h: 310, dpr: 2 });

  const envRef = useRef<EnvMode>('air');
  const planetRef = useRef<PlanetId>('earth');
  const simRef = useRef({
    elapsed: 0,
    ambientClock: 0,
    airVisual: 1,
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
    particles: createParticles(),
    rings: [] as ImpactRing[],
    sparks: [] as SparkDot[],
    reducedMotion: false,
  });

  const resetAndDrop = useCallback((nextMode: EnvMode, nextPlanet: PlanetId) => {
    envRef.current = nextMode;
    planetRef.current = nextPlanet;
    setEnvMode(nextMode);
    setPlanet(nextPlanet);
    setDropCount((c) => c + 1);

    const spec = PLANETS[nextPlanet];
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
      const vacTime = Math.sqrt((2 * DROP_HEIGHT_M) / spec.gravity);
      s.ironY = DROP_HEIGHT_M;
      s.featherY = DROP_HEIGHT_M;
      s.ironLanded = true;
      s.featherLanded = true;
      s.ironTime = nextMode === 'vacuum' ? vacTime : vacTime * 1.01;
      s.featherTime = nextMode === 'vacuum' ? vacTime : vacTime * 2.25;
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

  const handleSelectPlanet = useCallback(
    (nextPlanet: PlanetId) => {
      // Moon naturally has no atmosphere -> auto-switch to Vacuum for the famous Apollo 15 demo!
      const nextEnv = nextPlanet === 'moon' ? 'vacuum' : envRef.current;
      resetAndDrop(nextEnv, nextPlanet);
    },
    [resetAndDrop]
  );

  const mirvikState: { mood: MirvikMood; line: string } = useMemo(() => {
    const vacTime = Math.sqrt((2 * DROP_HEIGHT_M) / PLANETS[planet].gravity).toFixed(2);
    if (envMode === 'vacuum') {
      if (simPhase === 'both_landed') {
        if (planet === 'moon') {
          return {
            mood: 'celebrate',
            line: `Oyda havo yo‘q! ${vacTime} s = ${vacTime} s — ikkalasi sekin va baravar tushdi!`,
          };
        }
        if (planet === 'jupiter') {
          return {
            mood: 'eureka',
            line: `Yupiterda tortishish 2.5× kuchli! ${vacTime} s da o‘qdek birga tushdi!`,
          };
        }
        return {
          mood: 'eureka',
          line: `${vacTime} s = ${vacTime} s! Aybdor og‘irlik emas — havo qarshiligi ekan!`,
        };
      }
      if (planet === 'moon') {
        return {
          mood: 'shocked',
          line: 'Oy tortishishi 6 marta kuchsiz — ikkalasi koinotdagidek baravar uchib tushyapti!',
        };
      }
      if (planet === 'jupiter') {
        return {
          mood: 'shocked',
          line: 'Yupiter! Tortishish dahshatli kuchli — pat ham 10 kg temir bilan baravar uchyapti!',
        };
      }
      return {
        mood: 'shocked',
        line: 'Havo so‘rib olindi! Qara — 10 kg temir va qush pati aynan baravar ketyapti!',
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
        line: '10 kg temir tushdi, pat esa havoda tebranyapti — nima to‘syapti deb o‘ylaysan?',
      };
    }
    return {
      mood: 'friendly',
      line: `${PLANETS[planet].label}da 10 kg temir va 10 g pat tashlandi — qaysi biri oldin tushadi?`,
    };
  }, [envMode, planet, simPhase]);

  useEffect(() => {
    setReactionNonce((n) => n + 1);
  }, [mirvikState.mood, dropCount]);

  // Retina 60-120 FPS Physics & Dark Observatory Renderer (0 React re-renders per frame)
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const reduced =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    simRef.current.reducedMotion = reduced;
    if (reduced) {
      resetAndDrop('air', 'earth');
    }

    const syncCanvasSize = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.max(260, Math.round(rect.width));
      const h = w < 420 ? 228 : w < 540 ? 276 : 316;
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
      s.rings.push({ x, y, r: 6, maxR: 46, alpha: 0.85, color });
      for (let i = 0; i < sparkCount; i++) {
        const ang = -Math.PI * (0.1 + (i / Math.max(1, sparkCount - 1)) * 0.8);
        const spd = 34 + (i % 3) * 26;
        s.sparks.push({
          x,
          y: y - 1,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          alpha: 0.92,
          r: 1.7 + (i % 2) * 1.1,
          color,
        });
      }
    };

    const drawFrame = (now: number) => {
      const rawDt = Math.min(0.032, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const s = simRef.current;
      const mode = envRef.current;
      const spec = PLANETS[planetRef.current];
      const { w, h, dpr } = sizeRef.current;
      const isCompact = w < 420;

      const padX = isCompact ? 12 : 20;
      const padTop = isCompact ? 10 : 12;
      const padBottom = isCompact ? 10 : 12;
      const chamberLeft = padX;
      const chamberTop = padTop;
      const chamberW = w - padX * 2;
      const chamberH = h - padTop - padBottom;
      const startY = chamberTop + (isCompact ? 34 : 40);
      const floorY = chamberTop + chamberH - (isCompact ? 24 : 28);
      const fallPx = Math.max(96, floorY - startY);
      const ironX = chamberLeft + chamberW * 0.30;
      const featherBaseX = chamberLeft + chamberW * 0.67;
      const sphereR = isCompact ? 16 : 20;

      const targetAir = mode === 'vacuum' ? 0 : 1;
      s.airVisual += (targetAir - s.airVisual) * Math.min(1, rawDt * 7.5);

      if (!s.reducedMotion && inView && !document.hidden) {
        const dt = rawDt;
        s.ambientClock += dt;

        // Ambient particles keep the chamber breathing continuously (even after landing!)
        for (const p of s.particles) {
          p.x = (p.x + p.vx * dt + 1) % 1;
          const evacBoost = targetAir === 0 ? -0.45 * s.airVisual : 0;
          const idleDrift = targetAir === 0 ? -0.004 : p.vy;
          p.y = (p.y + (idleDrift + evacBoost) * dt + 1) % 1;
        }

        if (!s.ironLanded || !s.featherLanded) {
          s.elapsed += dt;
        }

        // 1. Iron Sphere (10 kg)
        if (!s.ironLanded) {
          const subDt = dt * 0.5;
          for (let k = 0; k < 2; k++) {
            const dragA = mode === 'air' ? spec.ironDragK * s.ironV * s.ironV : 0;
            const a = spec.gravity - dragA;
            s.ironV += a * subDt;
            s.ironY += s.ironV * subDt;
            if (s.ironY >= DROP_HEIGHT_M) {
              s.ironY = DROP_HEIGHT_M;
              s.ironLanded = true;
              s.ironTime = s.elapsed;
              s.ironBounce = 1;
              spawnImpact(ironX, floorY, mode === 'vacuum' ? '#38BDF8' : '#94A3B8', 9);
              break;
            }
          }
          if (ironTimerElRef.current) {
            ironTimerElRef.current.textContent = `${(s.ironLanded ? s.ironTime : s.elapsed).toFixed(2)} s`;
          }
        } else if (s.ironBounce > 0.01) {
          s.ironBounce = Math.max(0, s.ironBounce - dt * 3.2);
        }

        // 2. Bird Feather (10 g)
        if (!s.featherLanded) {
          const subDt = dt * 0.5;
          for (let k = 0; k < 2; k++) {
            if (mode === 'vacuum') {
              s.featherV += spec.gravity * subDt;
              s.featherY += s.featherV * subDt;
              s.featherXOffset *= 0.85;
              s.featherAngle *= 0.85;
            } else {
              const dragA = spec.featherDragK * s.featherV * s.featherV;
              const a = Math.max(0, spec.gravity - dragA);
              s.featherV += a * subDt;
              s.featherY += s.featherV * subDt;
              const flutterEnv = Math.min(1, s.elapsed * 1.4);
              const swayAmp = Math.min(24, chamberW * 0.065) * flutterEnv;
              s.featherXOffset = Math.sin(s.elapsed * 3.35) * swayAmp;
              s.featherAngle = Math.cos(s.elapsed * 3.35) * 0.34 * flutterEnv;
            }

            if (s.featherY >= DROP_HEIGHT_M) {
              s.featherY = DROP_HEIGHT_M;
              s.featherLanded = true;
              s.featherTime = mode === 'vacuum' && s.ironLanded ? s.ironTime : s.elapsed;
              s.featherAngle = 0;
              spawnImpact(
                featherBaseX + s.featherXOffset,
                floorY,
                '#38BDF8',
                mode === 'vacuum' ? 9 : 4
              );
              break;
            }
          }
          if (featherTimerElRef.current) {
            featherTimerElRef.current.textContent = `${(s.featherLanded ? s.featherTime : s.elapsed).toFixed(2)} s`;
          }
        }

        for (let i = s.rings.length - 1; i >= 0; i--) {
          const ring = s.rings[i];
          ring.r += dt * 88;
          ring.alpha -= dt * 1.5;
          if (ring.alpha <= 0 || ring.r >= ring.maxR) s.rings.splice(i, 1);
        }
        for (let i = s.sparks.length - 1; i >= 0; i--) {
          const sp = s.sparks[i];
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.vy += 130 * dt;
          sp.alpha -= dt * 1.75;
          if (sp.alpha <= 0) s.sparks.splice(i, 1);
        }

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

      // === RENDER CRISP DARK OBSERVATORY RETINA FRAME ===
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        // Deep Observatory outer surround
        ctx.fillStyle = '#0B1224';
        ctx.fillRect(0, 0, w, h);

        // Inner chamber gradient (deep navy -> luminous indigo-cobalt in Vacuum)
        const vacTint = 1 - s.airVisual;
        const chGrad = ctx.createLinearGradient(
          chamberLeft,
          chamberTop,
          chamberLeft,
          chamberTop + chamberH
        );
        chGrad.addColorStop(0, vacTint > 0.5 ? '#0C1A36' : '#0F172A');
        chGrad.addColorStop(0.65, vacTint > 0.5 ? '#0A162F' : '#0C1324');
        chGrad.addColorStop(1, '#081020');

        ctx.beginPath();
        ctx.roundRect(chamberLeft, chamberTop, chamberW, chamberH, 14);
        ctx.fillStyle = chGrad;
        ctx.fill();
        ctx.strokeStyle =
          vacTint > 0.5 ? 'rgba(56, 189, 248, 0.34)' : 'rgba(148, 163, 184, 0.18)';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // Clip interior to glass observatory chamber
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(chamberLeft + 1, chamberTop + 1, chamberW - 2, chamberH - 2, 13);
        ctx.clip();

        // Subtle central radial spotlight glow (breathes softly so scene is always alive)
        const pulse = 0.08 + Math.sin(s.ambientClock * 1.9) * 0.025;
        const spotGrad = ctx.createRadialGradient(
          chamberLeft + chamberW * 0.5,
          chamberTop + chamberH * 0.42,
          10,
          chamberLeft + chamberW * 0.5,
          chamberTop + chamberH * 0.42,
          chamberW * 0.58
        );
        spotGrad.addColorStop(
          0,
          vacTint > 0.5
            ? `rgba(37, 99, 235, ${(pulse + 0.1).toFixed(3)})`
            : `rgba(56, 189, 248, ${pulse.toFixed(3)})`
        );
        spotGrad.addColorStop(1, 'rgba(11, 18, 36, 0)');
        ctx.fillStyle = spotGrad;
        ctx.fillRect(chamberLeft, chamberTop, chamberW, chamberH);

        // Precision Observatory blueprint grid & right-side altitude scale (20m..0m, ZERO clipping!)
        const rulerX = chamberLeft + chamberW - (isCompact ? 34 : 40);
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const stepM = isCompact ? 10 : 5;
        for (let m = 0; m <= 20; m += stepM) {
          const ly = startY + (m / DROP_HEIGHT_M) * fallPx;
          ctx.strokeStyle = m === 20 ? 'rgba(56, 189, 248, 0.32)' : 'rgba(148, 163, 184, 0.12)';
          ctx.lineWidth = m === 20 ? 1.4 : 1;
          ctx.beginPath();
          ctx.moveTo(chamberLeft + 12, ly);
          ctx.lineTo(rulerX - 6, ly);
          ctx.stroke();

          ctx.fillStyle = m === 20 ? '#94A3B8' : '#64748B';
          ctx.fillText(`${20 - m}m`, chamberLeft + chamberW - 9, ly);
        }

        // Ambient particles: Air molecules in Havo / Soft twinkling space dust in Vakuum
        for (const p of s.particles) {
          const px = chamberLeft + 14 + p.x * (chamberW - 56);
          const py = chamberTop + 12 + p.y * (chamberH - 42);
          if (s.airVisual > 0.15) {
            ctx.fillStyle = `rgba(148, 163, 184, ${(p.alpha * 1.15 * s.airVisual).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, p.r, 0, Math.PI * 2);
            ctx.fill();
          } else {
            const twinkle = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(s.ambientClock * 2.2 + p.phase));
            ctx.fillStyle = `rgba(125, 211, 252, ${(twinkle * 0.42).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, p.r * 0.72, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Dark reflective chamber floor platform
        const floorGrad = ctx.createLinearGradient(0, floorY, 0, chamberTop + chamberH);
        floorGrad.addColorStop(0, 'rgba(30, 58, 138, 0.34)');
        floorGrad.addColorStop(1, 'rgba(15, 23, 42, 0.85)');
        ctx.fillStyle = floorGrad;
        ctx.fillRect(chamberLeft, floorY, chamberW, chamberTop + chamberH - floorY);

        // Compute object positions
        const ironBounceOffset = s.ironLanded
          ? Math.abs(Math.sin(s.ironBounce * Math.PI * 1.5)) * s.ironBounce * 8
          : 0;
        const ironCenterY =
          startY + (s.ironY / DROP_HEIGHT_M) * (fallPx - sphereR) - ironBounceOffset;
        const featherCenterY = startY + (s.featherY / DROP_HEIGHT_M) * (fallPx - 10);
        const featherCenterX = featherBaseX + s.featherXOffset;

        // Luminous Horizontal Cobalt Laser Sync Line in Vacuum!
        if (mode === 'vacuum' && s.ironY > 0.2) {
          const laserY = s.ironLanded && s.featherLanded ? floorY - 12 : ironCenterY;
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(ironX + sphereR + 4, laserY);
          ctx.lineTo(featherCenterX - 26, laserY);
          ctx.stroke();

          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(ironX + sphereR + 4, laserY);
          ctx.lineTo(featherCenterX - 26, laserY);
          ctx.stroke();
          ctx.restore();
        }

        // Curved airflow lift arcs under feather in Air mode
        if (mode === 'air' && !s.featherLanded && s.featherV > 1.0) {
          ctx.save();
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.36)';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(featherCenterX, featherCenterY + 14, 19, Math.PI * 0.2, Math.PI * 0.8);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(featherCenterX, featherCenterY + 23, 12, Math.PI * 0.25, Math.PI * 0.75);
          ctx.stroke();
          ctx.restore();
        }

        // Draw impact shockwave rings & floor sparks
        for (const ring of s.rings) {
          ctx.strokeStyle = ring.color;
          ctx.globalAlpha = Math.max(0, ring.alpha);
          ctx.lineWidth = 2;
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

        // Draw 10 kg forged steel sphere & luminous 10 g bird feather
        drawSteelSphereDark(ctx, ironX, ironCenterY, sphereR, s.ironV, floorY, mode === 'vacuum');
        drawLuminousFeatherDark(
          ctx,
          featherCenterX,
          featherCenterY,
          s.featherAngle,
          floorY,
          mode === 'vacuum',
          s.featherV
        );

        // Top-left crisp telemetry readout
        ctx.font = '600 10.5px "IBM Plex Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = mode === 'vacuum' ? '#38BDF8' : '#94A3B8';
        ctx.fillText(
          mode === 'vacuum'
            ? `0.00 kPa · VAKUUM · g=${spec.gravity.toFixed(1)}`
            : `${spec.airPressureKpa.toFixed(1)} kPa · HAVO · g=${spec.gravity.toFixed(1)}`,
          chamberLeft + 12,
          chamberTop + 11
        );

        // Glowing Dead-Heat Result Badge in Vacuum after synchronized landing
        if (mode === 'vacuum' && s.ironLanded && s.featherLanded) {
          const pillW = isCompact ? 186 : 212;
          const pillH = 32;
          const pillX = chamberLeft + (chamberW - pillW) * 0.5;
          const pillY = chamberTop + chamberH * 0.38;

          ctx.save();
          ctx.shadowColor = 'rgba(37, 99, 235, 0.65)';
          ctx.shadowBlur = 18;
          ctx.fillStyle = '#2563EB';
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, 16);
          ctx.fill();
          ctx.restore();

          ctx.strokeStyle = 'rgba(147, 197, 253, 0.75)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, 16);
          ctx.stroke();

          ctx.fillStyle = '#FFFFFF';
          ctx.font = `700 ${isCompact ? 11.5 : 12.5}px "Plus Jakarta Sans", system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            `${s.ironTime.toFixed(2)} s = ${s.featherTime.toFixed(2)} s · BARAVAR!`,
            pillX + pillW * 0.5,
            pillY + pillH * 0.5 + 0.5
          );
        }

        // Subtle tap-to-replay whisper once settled
        if (s.ironLanded && s.featherLanded) {
          const hintAlpha = 0.45 + 0.25 * Math.sin(s.ambientClock * 2.6);
          ctx.font = '600 10px "Plus Jakarta Sans", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = `rgba(148, 163, 184, ${hintAlpha.toFixed(2)})`;
          ctx.fillText('Qayta tashlash uchun bosing', chamberLeft + chamberW * 0.5, floorY + 13);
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

  const highlightVacuumBtn = envMode === 'air' && simPhase === 'both_landed';

  return (
    <div
      role="region"
      aria-label="Galiley erkin tushish tajribasi: 10 kilogramm temir shar va 10 gramm qush pati havo va vakuumda"
      className="w-full rounded-[20px] sm:rounded-[22px] bg-[#0B1224] text-white border border-[#2563EB]/35 shadow-[0_24px_60px_-16px_rgba(15,23,42,0.42)] overflow-hidden"
    >
      {/* Inline scoped CSS for smooth GPU-only voice equalizer bars */}
      <style>{`
        @keyframes mirvoWavePulse {
          0%, 100% { transform: scaleY(0.32); }
          50% { transform: scaleY(1); }
        }
        .mirvo-wave-bar {
          transform-origin: center;
          animation: mirvoWavePulse 1.05s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .mirvo-wave-bar { animation: none; transform: scaleY(0.65); }
        }
      `}</style>

      {/* Top Observatory Control Strip: Thumb-First on Mobile, Precision Single Row on Desktop */}
      <div className="px-3 sm:px-4 py-2.5 sm:py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2 bg-[#0F172A]/85">
        <div className="hidden sm:flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="w-2 h-2 rounded-full bg-[#38BDF8] shadow-[0_0_8px_#38BDF8] shrink-0"
          />
          <span className="text-[13px] font-bold text-[#F8FAFC] truncate">
            Galiley tajribasi · 20 m
          </span>
        </div>

        <div className="w-full sm:w-auto flex flex-wrap items-center justify-between sm:justify-end gap-1.5 sm:gap-2">
          {/* Air | Vacuum Switch */}
          <div
            role="group"
            aria-label="Muhitni tanlash"
            className="inline-flex p-0.5 rounded-full bg-white/[0.06] border border-white/[0.1]"
          >
            <button
              type="button"
              aria-pressed={envMode === 'air'}
              onClick={() => resetAndDrop('air', planet)}
              className={`min-h-[34px] px-2.5 sm:px-3.5 rounded-full text-[12px] sm:text-[12.5px] font-bold transition-colors cursor-pointer ${
                envMode === 'air'
                  ? 'bg-white text-[#0F172A]'
                  : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              Havo
            </button>
            <button
              type="button"
              aria-pressed={envMode === 'vacuum'}
              onClick={() => resetAndDrop('vacuum', planet)}
              className={`min-h-[34px] px-2.5 sm:px-3.5 rounded-full text-[12px] sm:text-[12.5px] font-bold transition-all cursor-pointer ${
                envMode === 'vacuum'
                  ? 'bg-[#2563EB] text-white shadow-[0_0_16px_rgba(37,99,235,0.65)]'
                  : highlightVacuumBtn
                    ? 'text-[#7DD3FC] ring-1 ring-[#38BDF8]/70 bg-[#2563EB]/20 hover:bg-[#2563EB]/35'
                    : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              Vakuum
            </button>
          </div>

          {/* Earth | Moon | Jupiter Gravity Switcher */}
          <div
            role="group"
            aria-label="Sayyora tortishishini tanlash"
            className="inline-flex p-0.5 rounded-full bg-white/[0.06] border border-white/[0.1]"
          >
            {PLANET_ORDER.map((pid) => {
              const active = planet === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectPlanet(pid)}
                  className={`min-h-[34px] px-2 sm:px-3 rounded-full text-[11.5px] sm:text-[12px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {PLANETS[pid].label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => resetAndDrop(envMode, planet)}
            aria-label="Qayta tashlash"
            title="Qayta tashlash"
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.1] text-[#CBD5E1] hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.2]" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Retina 60-120 FPS Dark Observatory Canvas */}
      <div
        ref={wrapRef}
        onClick={() => resetAndDrop(envMode, planet)}
        title="Qayta tashlash uchun bosing"
        className="w-full cursor-pointer select-none bg-[#0B1224]"
      >
        <canvas ref={canvasRef} className="block w-full" />
      </div>

      {/* Synchronized Luminous Dual Millisecond Chronometers */}
      <div className="px-3 sm:px-4 pb-2.5 grid grid-cols-2 gap-2.5 bg-[#0B1224]">
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[11px] bg-white/[0.05] border border-white/[0.08]">
          <span className="text-[12px] font-semibold text-[#CBD5E1]">10 kg temir</span>
          <span
            ref={ironTimerElRef}
            className="text-[13.5px] sm:text-[14px] font-bold text-white tabular-nums"
            style={{ fontFamily: "'IBM Plex Mono', monospace" }}
          >
            0.00 s
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[11px] bg-white/[0.05] border border-white/[0.08]">
          <span className="text-[12px] font-semibold text-[#CBD5E1]">10 g pat</span>
          <span
            ref={featherTimerElRef}
            className={`text-[13.5px] sm:text-[14px] font-bold tabular-nums ${
              envMode === 'vacuum' ? 'text-[#38BDF8]' : 'text-[#CBD5E1]'
            }`}
            style={{ fontFamily: "'IBM Plex Mono', monospace" }}
          >
            0.00 s
          </span>
        </div>
      </div>

      {/* Prominent Original 3D Mirvik Live Voice Reaction Dock */}
      <div className="px-3 sm:px-4 py-3 bg-[#0F172A]/95 border-t border-white/[0.08] flex items-center gap-3">
        <div className="shrink-0 relative flex items-center gap-2">
          <div className="w-[54px] h-[54px] sm:w-[62px] sm:h-[62px] flex items-center justify-center shrink-0">
            <MirvikMascot
              mood={mirvikState.mood}
              reactionNonce={reactionNonce}
              isSpeaking={simPhase !== 'both_landed' || envMode === 'vacuum'}
              mouthLevel={0.28}
              size={58}
            />
          </div>

          {/* Animated Cobalt Voice Waveform Bars */}
          <div aria-hidden="true" className="flex items-center gap-[2.5px] sm:gap-[3px] h-6 sm:h-7">
            {[0, 1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className="mirvo-wave-bar w-[3px] rounded-full bg-gradient-to-t from-[#2563EB] to-[#38BDF8]"
                style={{
                  height: idx === 2 ? '24px' : idx === 1 || idx === 3 ? '18px' : '11px',
                  animationDelay: `${idx * 0.14}s`,
                }}
              />
            ))}
          </div>
        </div>

        <div className="min-w-0 flex-1 rounded-[13px] bg-white/[0.06] border border-white/[0.1] px-3 py-2">
          <span className="block text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#38BDF8]">
            Mirvik · Jonli izoh
          </span>
          <p className="mt-0.5 text-[12.5px] sm:text-[13.5px] font-semibold text-[#F1F5F9] leading-snug">
            {mirvikState.line}
          </p>
        </div>
      </div>
    </div>
  );
};
