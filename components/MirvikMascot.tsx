import React, { useEffect } from 'react';
import type { MirvikMood, MirvikReaction } from '../lib/mirvikTutorEngine';

export interface MirvikMascotProps {
  mood: MirvikMood;
  speaking?: boolean;
  mouthIntensity?: number; // 0..1.25 real-time RMS from Web Audio AnalyserNode
  lookAt?: [number, number]; // [-1..1, -1..1]
  pointTo?: 'none' | 'left' | 'right' | 'up';
  reaction?: MirvikReaction;
  size?: number;
  onClick?: () => void;
}

declare global {
  interface Window {
    Mirvik?: {
      setMood: (mood: MirvikMood) => void;
      setSpeaking: (flag: boolean) => void;
      pointTo: (dir: 'none' | 'left' | 'right' | 'up') => void;
      react: (reaction: MirvikReaction) => void;
    };
  }
}

/**
 * Mirvik — Mirvo AI's ceramic-white + cobalt-headphone + glowing cyan visor mascot
 * (implements visual DNA & window.Mirvik synchronization from mirvik-tutor SKILL.md v2.0).
 */
export const MirvikMascot: React.FC<MirvikMascotProps & {
  onExternalControl?: (patch: {
    mood?: MirvikMood;
    speaking?: boolean;
    pointTo?: 'none' | 'left' | 'right' | 'up';
    reaction?: MirvikReaction;
  }) => void;
}> = ({
  mood = 'idle',
  speaking = false,
  mouthIntensity = 0,
  lookAt = [0, 0],
  pointTo = 'none',
  reaction = null,
  size = 56,
  onClick,
  onExternalControl,
}) => {
  useEffect(() => {
    if (!onExternalControl) return;
    window.Mirvik = {
      setMood: (m) => onExternalControl({ mood: m }),
      setSpeaking: (flag) => onExternalControl({ speaking: flag }),
      pointTo: (dir) => onExternalControl({ pointTo: dir }),
      react: (r) => onExternalControl({ reaction: r }),
    };
    return () => {
      if (window.Mirvik) {
        delete window.Mirvik;
      }
    };
  }, [onExternalControl]);

  const isAha = mood === 'celebrate' || reaction === 'aha' || reaction === 'cheer';
  const isOops = mood === 'oops';
  const eyeColor = isOops ? '#FB923C' : isAha ? '#34D399' : '#38BDF8';

  const renderEyesAndMouth = () => {
    switch (mood) {
      case 'celebrate':
        return (
          <>
            <path
              d="M35 50 Q40 43 45 50"
              fill="none"
              stroke={eyeColor}
              strokeWidth="3.4"
              strokeLinecap="round"
            />
            <path
              d="M55 50 Q60 43 65 50"
              fill="none"
              stroke={eyeColor}
              strokeWidth="3.4"
              strokeLinecap="round"
            />
            <path
              d="M42 58 Q50 65 58 58"
              fill="none"
              stroke="#FACC15"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </>
        );
      case 'wink':
        return (
          <>
            <path
              d="M35 49 Q40 45 45 49"
              fill="none"
              stroke={eyeColor}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <ellipse cx="60" cy="48.5" rx="4.5" ry="5.5" fill={eyeColor} />
            <circle cx="61.5" cy="46.5" r="1.5" fill="#FFFFFF" />
            <path
              d="M44 58 Q51 63 59 56.5"
              fill="none"
              stroke={eyeColor}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </>
        );
      case 'oops':
        return (
          <>
            <circle cx="40" cy="48.5" r="5" fill="none" stroke={eyeColor} strokeWidth="2.8" />
            <circle cx="60" cy="48.5" r="5" fill="none" stroke={eyeColor} strokeWidth="2.8" />
            <circle cx="50" cy="59.5" r="2.8" fill={eyeColor} />
          </>
        );
      case 'curious':
        return (
          <>
            <ellipse cx="39.5" cy="49" rx="4.2" ry="4.8" fill={eyeColor} />
            <ellipse cx="60.5" cy="47.5" rx="4.8" ry="6.2" fill={eyeColor} />
            <circle cx="62" cy="45.5" r="1.6" fill="#FFFFFF" />
            <path
              d="M46 59 Q50 57 54 59"
              fill="none"
              stroke={eyeColor}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </>
        );
      case 'thinking':
        return (
          <>
            <ellipse cx="39" cy="46" rx="4.3" ry="4.8" fill={eyeColor} />
            <ellipse cx="59" cy="46" rx="4.3" ry="4.8" fill={eyeColor} />
            <circle cx="40.5" cy="44" r="1.5" fill="#FFFFFF" />
            <circle cx="60.5" cy="44" r="1.5" fill="#FFFFFF" />
            <line
              x1="45"
              y1="59"
              x2="55"
              y2="58"
              stroke={eyeColor}
              strokeWidth="2.3"
              strokeLinecap="round"
            />
          </>
        );
      default: {
        const px = Math.max(-3, Math.min(3, (lookAt?.[0] || 0) * 3));
        const py = Math.max(-2.5, Math.min(2.5, -(lookAt?.[1] || 0) * 2.5));
        const hasRms = mouthIntensity > 0.025;
        const dynamicH = Math.max(2.4, Math.min(9.5, 2.2 + mouthIntensity * 7.2));
        const dynamicY = 59 - dynamicH / 2;
        return (
          <>
            <ellipse cx={40 + px} cy={48.5 + py} rx="4.5" ry="5.6" fill={eyeColor} />
            <ellipse cx={60 + px} cy={48.5 + py} rx="4.5" ry="5.6" fill={eyeColor} />
            <circle cx={41.5 + px} cy={46.5 + py} r="1.5" fill="#FFFFFF" />
            <circle cx={61.5 + px} cy={46.5 + py} r="1.5" fill="#FFFFFF" />
            {hasRms ? (
              <rect
                x={50 - Math.min(9, 5.5 + mouthIntensity * 3)}
                y={dynamicY}
                width={Math.min(18, 11 + mouthIntensity * 6)}
                height={dynamicH}
                rx={dynamicH / 2}
                fill={eyeColor}
              />
            ) : speaking ? (
              <g>
                <rect x="43" y="56.5" width="14" height="5" rx="2.5" fill={eyeColor}>
                  <animate
                    attributeName="height"
                    values="2.5;6.5;3;6;2.5"
                    dur="0.38s"
                    repeatCount="indefinite"
                  />
                  <animate
                    attributeName="y"
                    values="58;56;57.8;56.2;58"
                    dur="0.38s"
                    repeatCount="indefinite"
                  />
                </rect>
              </g>
            ) : (
              <path
                d="M44.5 58 Q50 62 55.5 58"
                fill="none"
                stroke={eyeColor}
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            )}
          </>
        );
      }
    }
  };

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      style={{ width: size, height: size }}
      className={`relative select-none inline-flex items-center justify-center shrink-0 transition-transform duration-300 ${
        onClick ? 'cursor-pointer hover:scale-105 active:scale-95' : ''
      } ${reaction === 'nudge' ? 'animate-bounce' : ''}`}
      title="Mirvik — Shaxsiy STEM do‘st-ustozingiz"
    >
      <svg viewBox="0 0 100 100" className="w-full h-full overflow-visible">
        <defs>
          <radialGradient id="mirvikCeramic" cx="38%" cy="28%" r="70%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="68%" stopColor="#F1F5F9" />
            <stop offset="100%" stopColor="#CBD5E1" />
          </radialGradient>
          <linearGradient id="mirvikHeadphone" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#3B82F6" />
            <stop offset="100%" stopColor="#1D4ED8" />
          </linearGradient>
          <linearGradient id="mirvikVisor" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1E293B" />
            <stop offset="100%" stopColor="#090D16" />
          </linearGradient>
        </defs>

        {/* Soft ground shadow */}
        <ellipse cx="50" cy="91" rx="24" ry="4.5" fill="#94A3B8" opacity="0.32" />

        {/* Headphone arch */}
        <path
          d="M18 48 C18 20, 82 20, 82 48"
          fill="none"
          stroke="url(#mirvikHeadphone)"
          strokeWidth="6.5"
          strokeLinecap="round"
        />

        {/* Top antenna + Golden Aha! spark */}
        <line x1="50" y1="16" x2="50" y2="23" stroke="#64748B" strokeWidth="3" strokeLinecap="round" />
        <circle
          cx="50"
          cy="13.5"
          r={isAha ? 5 : 3.6}
          fill={isAha ? '#FACC15' : speaking ? '#38BDF8' : '#60A5FA'}
        />
        {isAha && (
          <path
            d="M50 2 L52.2 8.8 L59 11 L52.2 13.2 L50 20 L47.8 13.2 L41 11 L47.8 8.8 Z"
            fill="#FACC15"
          />
        )}

        {/* Ceramic rounded head/body */}
        <rect
          x="20"
          y="24"
          width="60"
          height="56"
          rx="26"
          fill="url(#mirvikCeramic)"
          stroke="#CBD5E1"
          strokeWidth="1.6"
        />

        {/* Left & Right cobalt headphone earcups */}
        <rect x="11" y="40" width="11" height="24" rx="5.5" fill="url(#mirvikHeadphone)" />
        <rect x="78" y="40" width="11" height="24" rx="5.5" fill="url(#mirvikHeadphone)" />
        {speaking && (
          <>
            <circle cx="16.5" cy="52" r="2.3" fill="#93C5FD">
              <animate attributeName="opacity" values="0.35;1;0.35" dur="0.5s" repeatCount="indefinite" />
            </circle>
            <circle cx="83.5" cy="52" r="2.3" fill="#93C5FD">
              <animate attributeName="opacity" values="0.35;1;0.35" dur="0.5s" repeatCount="indefinite" />
            </circle>
          </>
        )}

        {/* Glossy black visor screen */}
        <rect
          x="27"
          y="35"
          width="46"
          height="32"
          rx="14"
          fill="url(#mirvikVisor)"
          stroke="#334155"
          strokeWidth="1.3"
        />
        {/* Subtle glass reflection */}
        <path
          d="M32 39 Q43 37 52 40"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity="0.22"
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Dynamic LED Eyes & Mouth */}
        {renderEyesAndMouth()}

        {/* Floating ceramic pointing hand when pointing to the board */}
        {pointTo === 'left' && (
          <g transform="translate(0, 2)">
            <ellipse cx="6" cy="58" rx="6.5" ry="5" fill="url(#mirvikCeramic)" stroke="#94A3B8" strokeWidth="1.3" />
            <path d="M2 58 L-4 58" stroke="#2563EB" strokeWidth="2.4" strokeLinecap="round" />
          </g>
        )}
        {pointTo === 'right' && (
          <g transform="translate(0, 2)">
            <ellipse cx="94" cy="58" rx="6.5" ry="5" fill="url(#mirvikCeramic)" stroke="#94A3B8" strokeWidth="1.3" />
            <path d="M98 58 L104 58" stroke="#2563EB" strokeWidth="2.4" strokeLinecap="round" />
          </g>
        )}
        {pointTo === 'up' && (
          <g>
            <ellipse cx="86" cy="28" rx="5" ry="6.5" fill="url(#mirvikCeramic)" stroke="#94A3B8" strokeWidth="1.3" />
          </g>
        )}
      </svg>
    </div>
  );
};
