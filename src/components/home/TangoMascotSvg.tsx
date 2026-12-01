import React from 'react';

export type TangoMascotMood =
  | 'idle'
  | 'walking'
  | 'greeting'
  | 'excited'
  | 'thinking'
  | 'happy'
  | 'speaking'
  | 'sleeping'
  | 'nudging'
  | 'poke';

export interface TangoMascotSvgProps {
  mood?: TangoMascotMood;
  size?: number;
  uid?: string;
  /** Normalized cursor/tap gaze offset in [-1, 1] for both axes */
  lookOffset?: { x: number; y: number };
  /** 'full' for floating mascot with paws & tail; 'portrait' for circular avatars */
  variant?: 'full' | 'portrait';
  /** Disable motion when user prefers reduced motion */
  reducedMotion?: boolean;
  className?: string;
}

/**
 * Lightweight, studio-crafted SVG + CSS animated Tango mascot.
 * Keeps Tango's recognizable orange tabby identity while harmonizing
 * with Scholario's signature Midnight Navy (#0F1D3A) & Gold (#F4C430) palette.
 */
export const TangoMascotSvg: React.FC<TangoMascotSvgProps> = ({
  mood = 'idle',
  size = 96,
  uid = 'tango',
  lookOffset = { x: 0, y: 0 },
  variant = 'full',
  reducedMotion = false,
  className = '',
}) => {
  const isSleeping = mood === 'sleeping';
  const isThinking = mood === 'thinking';
  const isHappy = mood === 'happy' || mood === 'poke';
  const isExcited = mood === 'excited';
  const isGreeting = mood === 'greeting';
  const isSpeaking = mood === 'speaking';
  const isNudging = mood === 'nudging';
  const isWalking = mood === 'walking';

  // Clamp gaze offset cleanly; neutralize gaze during sleep/thinking
  const rawX = isSleeping ? 0 : isThinking ? 0.65 : Math.max(-1, Math.min(1, lookOffset.x));
  const rawY = isSleeping ? 0 : isThinking ? -0.65 : Math.max(-1, Math.min(1, lookOffset.y));

  const pupilDx = reducedMotion ? 0 : Number((rawX * 2.4).toFixed(2));
  const pupilDy = reducedMotion ? 0 : Number((rawY * 1.7).toFixed(2));
  const headTiltDeg = reducedMotion
    ? 0
    : isThinking
      ? -5.5
      : isSleeping
        ? 3.5
        : Number((rawX * 3.8).toFixed(2));

  // Portrait variant (for chat header, message bubbles, minimized pill)
  if (variant === 'portrait') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 88 88"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={`block select-none overflow-visible ${className}`}
      >
        <defs>
          <radialGradient id={`${uid}-p-fur`} cx="45%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#FFC978" />
            <stop offset="55%" stopColor="#F59632" />
            <stop offset="100%" stopColor="#D96B16" />
          </radialGradient>
          <linearGradient id={`${uid}-p-cream`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFBF2" />
            <stop offset="100%" stopColor="#FDE7C4" />
          </linearGradient>
          <linearGradient id={`${uid}-p-gold`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFE17D" />
            <stop offset="55%" stopColor="#F4C430" />
            <stop offset="100%" stopColor="#D49B0E" />
          </linearGradient>
          <linearGradient id={`${uid}-p-navy`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1B2F58" />
            <stop offset="100%" stopColor="#0C172E" />
          </linearGradient>
        </defs>

        {/* Ears */}
        <path
          d="M17 38 L13 13 C13 10.5 15.8 9.2 18 10.8 L34 22 Z"
          fill={`url(#${uid}-p-fur)`}
          stroke="#B64B0C"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path d="M18.5 32 L16.8 16.5 L29.5 24 Z" fill="#F9B2A7" />

        <path
          d="M71 38 L75 13 C75 10.5 72.2 9.2 70 10.8 L54 22 Z"
          fill={`url(#${uid}-p-fur)`}
          stroke="#B64B0C"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path d="M69.5 32 L71.2 16.5 L58.5 24 Z" fill="#F9B2A7" />

        {/* Head */}
        <ellipse
          cx="44"
          cy="47"
          rx="30"
          ry="26.5"
          fill={`url(#${uid}-p-fur)`}
          stroke="#B64B0C"
          strokeWidth="1.2"
        />

        {/* Forehead Tabby Stripes */}
        <path d="M44 21.5 V31.5" stroke="#BD4F0D" strokeWidth="3.2" strokeLinecap="round" opacity="0.88" />
        <path d="M36 23.5 L38.5 31" stroke="#BD4F0D" strokeWidth="2.6" strokeLinecap="round" opacity="0.82" />
        <path d="M52 23.5 L49.5 31" stroke="#BD4F0D" strokeWidth="2.6" strokeLinecap="round" opacity="0.82" />

        {/* Side Cheek Stripes */}
        <path d="M16.5 46.5 L23 47.5" stroke="#BD4F0D" strokeWidth="2.1" strokeLinecap="round" opacity="0.65" />
        <path d="M17.5 52 L23.5 52" stroke="#BD4F0D" strokeWidth="1.9" strokeLinecap="round" opacity="0.55" />
        <path d="M71.5 46.5 L65 47.5" stroke="#BD4F0D" strokeWidth="2.1" strokeLinecap="round" opacity="0.65" />
        <path d="M70.5 52 L64.5 52" stroke="#BD4F0D" strokeWidth="1.9" strokeLinecap="round" opacity="0.55" />

        {/* Cream Muzzle */}
        <ellipse cx="44" cy="56.5" rx="14.5" ry="10.2" fill={`url(#${uid}-p-cream)`} />

        {/* Rosy Blush */}
        <ellipse cx="26" cy="54" rx="4.5" ry="2.6" fill="#FF8E7A" opacity={isHappy || isExcited ? 0.52 : 0.3} />
        <ellipse cx="62" cy="54" rx="4.5" ry="2.6" fill="#FF8E7A" opacity={isHappy || isExcited ? 0.52 : 0.3} />

        {/* Eyes */}
        {isSleeping ? (
          <g stroke="#1D1620" strokeWidth="2.4" strokeLinecap="round" fill="none">
            <path d="M27.5 46.5 Q32.5 50.5 37.5 46.5" />
            <path d="M50.5 46.5 Q55.5 50.5 60.5 46.5" />
          </g>
        ) : isHappy ? (
          <g stroke="#161D2E" strokeWidth="2.6" strokeLinecap="round" fill="none">
            <path d="M27.5 47.5 Q32.5 41.5 37.5 47.5" />
            <path d="M50.5 47.5 Q55.5 41.5 60.5 47.5" />
          </g>
        ) : (
          <g>
            {/* Eye bases */}
            <circle cx="32.5" cy="46" r="5.6" fill="#131C30" />
            <circle cx="55.5" cy="46" r="5.6" fill="#131C30" />
            {/* Warm amber lower iris glow */}
            <path d="M28.5 48.5 Q32.5 51.8 36.5 48.5" stroke="#F4B738" strokeWidth="1.4" strokeLinecap="round" opacity="0.72" />
            <path d="M51.5 48.5 Q55.5 51.8 59.5 48.5" stroke="#F4B738" strokeWidth="1.4" strokeLinecap="round" opacity="0.72" />
            {/* Specular highlights */}
            <g transform={`translate(${pupilDx * 0.55}, ${pupilDy * 0.55})`}>
              <circle cx="34.2" cy="43.8" r="2.1" fill="#FFFFFF" />
              <circle cx="30.6" cy="47.4" r="0.95" fill="#FFFFFF" opacity="0.85" />
              <circle cx="57.2" cy="43.8" r="2.1" fill="#FFFFFF" />
              <circle cx="53.6" cy="47.4" r="0.95" fill="#FFFFFF" opacity="0.85" />
            </g>
          </g>
        )}

        {/* Nose */}
        <path d="M41 53.2 Q44 51.8 47 53.2 L44.7 56.2 Q44 57 43.3 56.2 Z" fill="#F27988" />

        {/* Mouth */}
        {isSpeaking ? (
          <ellipse cx="44" cy="59.4" rx="3.4" ry="2.6" fill="#C94B5C" />
        ) : isThinking ? (
          <path d="M41.5 59.2 Q44 58.2 46.8 59.4" stroke="#6B3410" strokeWidth="1.8" strokeLinecap="round" fill="none" />
        ) : (
          <path
            d="M38.8 58.5 Q41.4 61.4 44 58.6 Q46.6 61.4 49.2 58.5"
            stroke="#6B3410"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        )}

        {/* Whiskers */}
        <g stroke="#8E4110" strokeWidth="1.15" strokeLinecap="round" opacity="0.58">
          <line x1="20" y1="54.5" x2="10.5" y2="52.8" />
          <line x1="20" y1="58" x2="11" y2="59.2" />
          <line x1="68" y1="54.5" x2="77.5" y2="52.8" />
          <line x1="68" y1="58" x2="77" y2="59.2" />
        </g>

        {/* Scholario Navy & Gold Collar */}
        <path
          d="M23.5 69.5 Q44 77.5 64.5 69.5 L62 76.5 Q44 83.2 26 76.5 Z"
          fill={`url(#${uid}-p-navy)`}
        />
        <path
          d="M25.5 72.5 Q44 79.4 62.5 72.5"
          stroke={`url(#${uid}-p-gold)`}
          strokeWidth="1.8"
          strokeLinecap="round"
          fill="none"
        />
        {/* Gold Scholar Charm */}
        <circle cx="44" cy="77.8" r="4.2" fill={`url(#${uid}-p-gold)`} stroke="#0F1D3A" strokeWidth="1.1" />
        <circle cx="44" cy="77.8" r="1.4" fill="#FFF8DC" />
      </svg>
    );
  }

  // Full floating Tango mascot with body, paws, swishing tail, animated ears, blink & mood states
  const bodyAnimClass = reducedMotion
    ? ''
    : isSleeping
      ? 'tango-anim-sleep'
      : isExcited
        ? 'tango-anim-excited'
        : isHappy
          ? 'tango-anim-happy'
          : isNudging
            ? 'tango-anim-nudge'
            : isWalking
              ? 'tango-anim-walk'
              : 'tango-anim-float';

  const tailAnimClass = reducedMotion
    ? ''
    : isSleeping
      ? 'tango-tail-sleep'
      : isExcited || isHappy || isNudging
        ? 'tango-tail-fast'
        : 'tango-tail-idle';

  return (
    <svg
      width={size}
      height={Math.round(size * 1.04)}
      viewBox="0 0 120 125"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`block select-none overflow-visible ${className}`}
    >
      <defs>
        <radialGradient id={`${uid}-fur`} cx="42%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#FFCA7A" />
          <stop offset="52%" stopColor="#F59632" />
          <stop offset="100%" stopColor="#D66814" />
        </radialGradient>
        <radialGradient id={`${uid}-body-fur`} cx="45%" cy="25%" r="75%">
          <stop offset="0%" stopColor="#FBB04E" />
          <stop offset="60%" stopColor="#EC8424" />
          <stop offset="100%" stopColor="#C95C10" />
        </radialGradient>
        <linearGradient id={`${uid}-cream`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFBF2" />
          <stop offset="100%" stopColor="#FCE6C3" />
        </linearGradient>
        <linearGradient id={`${uid}-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFE589" />
          <stop offset="52%" stopColor="#F4C430" />
          <stop offset="100%" stopColor="#CE960A" />
        </linearGradient>
        <linearGradient id={`${uid}-navy`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1D3360" />
          <stop offset="100%" stopColor="#0B1528" />
        </linearGradient>
        <filter id={`${uid}-soft-shadow`} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="4" stdDeviation="3.5" floodColor="#0B1528" floodOpacity="0.22" />
        </filter>
      </defs>

      {/* Soft Floating Ground Shadow */}
      <ellipse
        cx="58"
        cy="118.5"
        rx={isSleeping ? 31 : 25}
        ry="4.2"
        fill="#0B1528"
        opacity="0.18"
        className={reducedMotion ? '' : isSleeping ? '' : 'tango-shadow-float'}
      />

      {/* Main Animated Mascot Group */}
      <g className={bodyAnimClass} filter={`url(#${uid}-soft-shadow)`}>
        {/* Swishing Tabby Tail */}
        <g
          className={tailAnimClass}
          style={{ transformOrigin: '80px 93px' }}
        >
          <path
            d="M80 94 C97 94 109 82 106 67 C104.2 58 96.5 58 94.8 64.5 C93.5 69.5 96.5 76 86 83.5"
            stroke={`url(#${uid}-body-fur)`}
            strokeWidth="10.5"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M80 94 C97 94 109 82 106 67 C104.2 58 96.5 58 94.8 64.5"
            stroke="#B64B0C"
            strokeWidth="1.2"
            strokeLinecap="round"
            fill="none"
            opacity="0.45"
          />
          {/* Tail Stripes */}
          <path d="M97.5 85 L102 88" stroke="#B64B0C" strokeWidth="2.8" strokeLinecap="round" opacity="0.7" />
          <path d="M102.5 75.5 L107.2 76.5" stroke="#B64B0C" strokeWidth="2.6" strokeLinecap="round" opacity="0.7" />
          {/* Cream Tail Tip */}
          <circle cx="96.8" cy="62.2" r="4.3" fill="#FFF7E8" />
        </g>

        {/* Rounded Cozy Body */}
        <path
          d="M32 82 C30 98 37 111 58 111 C79 111 86 98 84 82 C82.5 71 74 66 58 66 C42 66 33.5 71 32 82 Z"
          fill={`url(#${uid}-body-fur)`}
          stroke="#B64B0C"
          strokeWidth="1.3"
        />

        {/* Soft Cream Belly Patch */}
        <ellipse cx="58" cy="94" rx="16.5" ry="14" fill={`url(#${uid}-cream)`} opacity="0.96" />

        {/* Scholario Navy & Gold Scholar Scarf */}
        <path
          d="M34.5 70.5 Q58 80.5 81.5 70.5 L79.5 78.8 Q58 87.8 36.5 78.8 Z"
          fill={`url(#${uid}-navy)`}
        />
        {/* Scarf Tail Accent */}
        <path
          d="M66 77.5 L72.5 91.5 L63.5 92.2 L59.5 79.5 Z"
          fill={`url(#${uid}-navy)`}
        />
        <path
          d="M67.2 88.2 L71.2 88"
          stroke={`url(#${uid}-gold)`}
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          d="M36.5 74 Q58 82.8 79.5 74"
          stroke={`url(#${uid}-gold)`}
          strokeWidth="2.1"
          strokeLinecap="round"
          fill="none"
        />
        {/* Gold Scholar Crest Medallion */}
        <circle cx="58" cy="81.8" r="5" fill={`url(#${uid}-gold)`} stroke="#0B1528" strokeWidth="1.3" />
        <path d="M55.6 81.8 H60.4 M58 79.4 V84.2" stroke="#0B1528" strokeWidth="1.15" strokeLinecap="round" opacity="0.65" />

        {/* Front Paws */}
        <g className={reducedMotion || !isWalking ? '' : 'tango-paw-step-l'}>
          <ellipse cx="44" cy="108.5" rx="8.8" ry="5.5" fill="#FFF8EC" stroke="#C76A24" strokeWidth="1.1" />
          <path d="M41.5 109.5 V112 M44 110 V112.5 M46.5 109.5 V112" stroke="#D99864" strokeWidth="1" strokeLinecap="round" />
        </g>

        {/* Right Paw — Waves warmly when greeting or excited! */}
        <g
          className={
            reducedMotion
              ? ''
              : isGreeting || isExcited
                ? 'tango-anim-wave-paw'
                : isWalking
                  ? 'tango-paw-step-r'
                  : ''
          }
          style={{ transformOrigin: '76px 96px' }}
        >
          {isGreeting || isExcited ? (
            <g>
              <path
                d="M78 88 C86 82 92 75 93 67"
                stroke={`url(#${uid}-fur)`}
                strokeWidth="9.5"
                strokeLinecap="round"
              />
              <ellipse cx="93.5" cy="65.5" rx="6.2" ry="5.5" fill="#FFF8EC" stroke="#C76A24" strokeWidth="1.1" />
              <circle cx="93.5" cy="66" r="2.1" fill="#F9B2A7" />
              <circle cx="90.8" cy="63.3" r="1" fill="#F9B2A7" />
              <circle cx="93.5" cy="62.4" r="1" fill="#F9B2A7" />
              <circle cx="96.2" cy="63.3" r="1" fill="#F9B2A7" />
            </g>
          ) : (
            <g>
              <ellipse cx="72" cy="108.5" rx="8.8" ry="5.5" fill="#FFF8EC" stroke="#C76A24" strokeWidth="1.1" />
              <path d="M69.5 109.5 V112 M72 110 V112.5 M74.5 109.5 V112" stroke="#D99864" strokeWidth="1" strokeLinecap="round" />
            </g>
          )}
        </g>

        {/* Head Assembly (smooth tilt toward cursor/tap or thoughtful tilt) */}
        <g
          style={{
            transform: `rotate(${headTiltDeg}deg)`,
            transformOrigin: '58px 50px',
            transition: reducedMotion ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {/* Left Ear */}
          <g
            className={reducedMotion || isSleeping ? '' : 'tango-ear-l'}
            style={{ transformOrigin: '34px 30px' }}
          >
            <path
              d="M27 40 L22 14 C21.6 11 25 9.2 27.6 11 L46 24 Z"
              fill={`url(#${uid}-fur)`}
              stroke="#B64B0C"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            <path d="M29.2 34 L26.8 18 L41.5 26 Z" fill="#F9B2A7" />
          </g>

          {/* Right Ear */}
          <g
            className={reducedMotion || isSleeping ? '' : 'tango-ear-r'}
            style={{ transformOrigin: '82px 30px' }}
          >
            <path
              d="M89 40 L94 14 C94.4 11 91 9.2 88.4 11 L70 24 Z"
              fill={`url(#${uid}-fur)`}
              stroke="#B64B0C"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            <path d="M86.8 34 L89.2 18 L74.5 26 Z" fill="#F9B2A7" />
          </g>

          {/* Head Base */}
          <ellipse
            cx="58"
            cy="49"
            rx="34"
            ry="29"
            fill={`url(#${uid}-fur)`}
            stroke="#B64B0C"
            strokeWidth="1.3"
          />

          {/* Soft Top Crown Highlight */}
          <ellipse cx="52" cy="29" rx="14" ry="5" fill="#FFE0A6" opacity="0.45" />

          {/* Forehead Tabby Stripes ("M" mark) */}
          <path d="M58 20.5 V31.5" stroke="#B64B0C" strokeWidth="3.5" strokeLinecap="round" opacity="0.88" />
          <path d="M49 22.8 L51.8 31" stroke="#B64B0C" strokeWidth="2.8" strokeLinecap="round" opacity="0.82" />
          <path d="M67 22.8 L64.2 31" stroke="#B64B0C" strokeWidth="2.8" strokeLinecap="round" opacity="0.82" />

          {/* Side Tabby Cheek Stripes */}
          <path d="M26 48 L33.5 49" stroke="#B64B0C" strokeWidth="2.3" strokeLinecap="round" opacity="0.65" />
          <path d="M27.5 54 L34 54" stroke="#B64B0C" strokeWidth="2" strokeLinecap="round" opacity="0.55" />
          <path d="M90 48 L82.5 49" stroke="#B64B0C" strokeWidth="2.3" strokeLinecap="round" opacity="0.65" />
          <path d="M88.5 54 L82 54" stroke="#B64B0C" strokeWidth="2" strokeLinecap="round" opacity="0.55" />

          {/* Cream Muzzle & Chin */}
          <ellipse cx="58" cy="59.5" rx="16.5" ry="11.2" fill={`url(#${uid}-cream)`} />

          {/* Rosy Cheeks */}
          <ellipse
            cx="37"
            cy="56.5"
            rx="5.2"
            ry="3"
            fill="#FF8E7A"
            opacity={isHappy || isExcited || isGreeting ? 0.56 : 0.3}
          />
          <ellipse
            cx="79"
            cy="56.5"
            rx="5.2"
            ry="3"
            fill="#FF8E7A"
            opacity={isHappy || isExcited || isGreeting ? 0.56 : 0.3}
          />

          {/* Eyes Layer */}
          {isSleeping ? (
            <g stroke="#1D1620" strokeWidth="2.6" strokeLinecap="round" fill="none">
              <path d="M39 48.5 Q44.5 53 50 48.5" />
              <path d="M66 48.5 Q71.5 53 77 48.5" />
            </g>
          ) : isHappy ? (
            <g stroke="#131C30" strokeWidth="2.8" strokeLinecap="round" fill="none">
              <path d="M38.5 49.5 Q44.5 42.2 50.5 49.5" />
              <path d="M65.5 49.5 Q71.5 42.2 77.5 49.5" />
            </g>
          ) : (
            <g className={reducedMotion ? '' : 'tango-eye-blink'} style={{ transformOrigin: '58px 47.5px' }}>
              {/* Sclera / Deep Navy-Espresso Eyes */}
              <circle cx="44.5" cy="47.5" r={isExcited ? 6.8 : 6.2} fill="#111A2E" />
              <circle cx="71.5" cy="47.5" r={isExcited ? 6.8 : 6.2} fill="#111A2E" />
              {/* Warm Golden Lower Iris Rim */}
              <path d="M40 50.5 Q44.5 54 49 50.5" stroke="#F4C430" strokeWidth="1.6" strokeLinecap="round" opacity="0.78" />
              <path d="M67 50.5 Q71.5 54 76 50.5" stroke="#F4C430" strokeWidth="1.6" strokeLinecap="round" opacity="0.78" />
              {/* Cursor/Tap-Tracking Specular Catchlights */}
              <g
                style={{
                  transform: `translate(${pupilDx}px, ${pupilDy}px)`,
                  transition: reducedMotion ? 'none' : 'transform 110ms ease-out',
                }}
              >
                <circle cx="46.4" cy="45.1" r={isExcited ? 2.5 : 2.2} fill="#FFFFFF" />
                <circle cx="42.4" cy="49.2" r="1.05" fill="#FFFFFF" opacity="0.88" />
                <circle cx="73.4" cy="45.1" r={isExcited ? 2.5 : 2.2} fill="#FFFFFF" />
                <circle cx="69.4" cy="49.2" r="1.05" fill="#FFFFFF" opacity="0.88" />
              </g>
            </g>
          )}

          {/* Cute Pink Triangle Nose */}
          <path d="M54.8 55.6 Q58 54 61.2 55.6 L58.8 58.8 Q58 59.8 57.2 58.8 Z" fill="#F27988" />

          {/* Mouth Expression */}
          {isSleeping ? (
            <path d="M55.5 62.2 Q58 63.8 60.5 62.2" stroke="#6B3410" strokeWidth="1.7" strokeLinecap="round" fill="none" />
          ) : isSpeaking ? (
            <ellipse cx="58" cy="62.5" rx="3.8" ry="3" fill="#C94B5C" className={reducedMotion ? '' : 'tango-mouth-talk'} />
          ) : isThinking ? (
            <path d="M55 62 Q58 60.8 61.2 62.4" stroke="#6B3410" strokeWidth="1.9" strokeLinecap="round" fill="none" />
          ) : isExcited || isGreeting ? (
            <g>
              <path
                d="M52 61.2 Q55 64.5 58 61.5 Q61 64.5 64 61.2"
                stroke="#6B3410"
                strokeWidth="1.9"
                strokeLinecap="round"
                fill="none"
              />
              <path d="M55.8 62.6 Q58 66 60.2 62.6 Z" fill="#F27988" opacity="0.88" />
            </g>
          ) : (
            <path
              d="M52.2 61.5 Q55.1 64.5 58 61.6 Q60.9 64.5 63.8 61.5"
              stroke="#6B3410"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          )}

          {/* Whiskers */}
          <g stroke="#8E4110" strokeWidth="1.25" strokeLinecap="round" opacity="0.6">
            <line x1="30" y1="56.5" x2="18.5" y2="54.2" />
            <line x1="30" y1="60.5" x2="19.5" y2="62.2" />
            <line x1="86" y1="56.5" x2="97.5" y2="54.2" />
            <line x1="86" y1="60.5" x2="96.5" y2="62.2" />
          </g>
        </g>
      </g>

      {/* Floating Gold Thought Dots when Thinking */}
      {isThinking && (
        <g aria-hidden="true">
          <circle
            cx="93"
            cy="24"
            r="2.4"
            fill="#F4C430"
            className={reducedMotion ? '' : 'tango-think-dot-1'}
          />
          <circle
            cx="100.5"
            cy="16.5"
            r="3.2"
            fill="#F4C430"
            className={reducedMotion ? '' : 'tango-think-dot-2'}
          />
          <circle
            cx="108"
            cy="8.5"
            r="4.1"
            fill="#FFE17D"
            stroke="#0F1D3A"
            strokeWidth="0.9"
            className={reducedMotion ? '' : 'tango-think-dot-3'}
          />
        </g>
      )}

      {/* Drifting Gold zZz when Asleep (~30s inactivity) */}
      {isSleeping && (
        <g aria-hidden="true" fontFamily="Plus Jakarta Sans, sans-serif" fontWeight="800">
          <text
            x="84"
            y="25"
            fontSize="11"
            fill="#F4C430"
            stroke="#0F1D3A"
            strokeWidth="0.7"
            paintOrder="stroke"
            className={reducedMotion ? '' : 'tango-zzz-1'}
          >
            z
          </text>
          <text
            x="94"
            y="15"
            fontSize="14"
            fill="#FFE17D"
            stroke="#0F1D3A"
            strokeWidth="0.8"
            paintOrder="stroke"
            className={reducedMotion ? '' : 'tango-zzz-2'}
          >
            Z
          </text>
          <text
            x="105"
            y="6"
            fontSize="10"
            fill="#F4C430"
            stroke="#0F1D3A"
            strokeWidth="0.65"
            paintOrder="stroke"
            className={reducedMotion ? '' : 'tango-zzz-3'}
          >
            z
          </text>
        </g>
      )}
    </svg>
  );
};

export default TangoMascotSvg;
