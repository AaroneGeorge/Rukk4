import { useId } from 'react';

export type StampKind = 'paid' | 'stopped' | 'stale' | 'refused';

const WORD: Record<StampKind, string> = { paid: 'PAID', stopped: 'STOPPED', stale: 'STALE', refused: 'REFUSED' };

export function Stamp({ kind, line, tilt = -8, className = '' }: { kind: StampKind; line?: string; tilt?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const word = WORD[kind];
  const width = 60 + word.length * 26;
  return (
    <svg
      className={`stamp stamp-${kind} ${className}`}
      viewBox={`0 0 ${width} 92`}
      role="img"
      aria-label={line ? `${word}, ${line}` : word}
      style={{ transform: `rotate(${tilt}deg)` }}
    >
      <defs>
        <filter id={`ink${id}`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed={word.length * 7} result="noise" />
          <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.6 1.55" result="mask" />
          <feComposite in="SourceGraphic" in2="mask" operator="in" result="speckled" />
          <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="1" seed="3" result="warp" />
          <feDisplacementMap in="speckled" in2="warp" scale="2.2" />
        </filter>
      </defs>
      <g filter={`url(#ink${id})`} fill="none" stroke="currentColor">
        <rect x="4" y="4" width={width - 8} height="84" rx="7" strokeWidth="4" />
        <rect x="11" y="11" width={width - 22} height="70" rx="4" strokeWidth="1.4" />
        <text
          x={width / 2}
          y={line ? 52 : 60}
          textAnchor="middle"
          fill="currentColor"
          stroke="none"
          fontFamily="'Libre Caslon Text', Georgia, serif"
          fontWeight="700"
          fontSize="38"
          letterSpacing="5"
        >
          {word}
        </text>
        {line && (
          <text x={width / 2} y="72" textAnchor="middle" fill="currentColor" stroke="none" fontFamily="'IBM Plex Mono', monospace" fontSize="11" letterSpacing="1.5">
            {line}
          </text>
        )}
      </g>
    </svg>
  );
}
