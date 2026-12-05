import type { CSSProperties } from 'react';

function waveTile(width: number, height: number, strands: number): string {
  const steps = 22;
  const amp = height / 2 - 0.6;
  const paths: string[] = [];
  for (let k = 0; k < strands; k++) {
    const phase = (k / strands) * Math.PI * 2;
    let d = '';
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * width;
      const y = height / 2 + amp * Math.sin((x / width) * Math.PI * 2 + phase) * (0.55 + 0.45 * Math.cos(phase));
      d += `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`;
    }
    paths.push(d);
  }
  return paths.join(' ');
}

function rosette(r1: number, r2: number, d: number, turns: number): string {
  const n = turns * 80;
  let path = '';
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * turns * Math.PI * 2;
    const x = (r1 - r2) * Math.cos(t) + d * Math.cos(((r1 - r2) / r2) * t);
    const y = (r1 - r2) * Math.sin(t) - d * Math.sin(((r1 - r2) / r2) * t);
    path += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
}

const TILE = 22;
const BAND = 11;
const WAVES = waveTile(TILE, BAND, 5);
const ROSETTE = rosette(96, 37, 58, 37);

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
const stroke = `fill='none' stroke='#1F5D4C' stroke-opacity='.55' stroke-width='.45'`;

const H = svgUrl(`<svg xmlns='http://www.w3.org/2000/svg' width='${TILE}' height='${BAND}'><path d='${WAVES}' ${stroke}/></svg>`);
const V = svgUrl(
  `<svg xmlns='http://www.w3.org/2000/svg' width='${BAND}' height='${TILE}'><path transform='matrix(0 1 1 0 0 0)' d='${WAVES}' ${stroke}/></svg>`,
);

const frameVars = { '--wave-h': H, '--wave-v': V } as CSSProperties;

export function GuillocheFrame() {
  return (
    <div className="g-frame" style={frameVars} aria-hidden="true">
      <span className="g-t" />
      <span className="g-b" />
      <span className="g-l" />
      <span className="g-r" />
    </div>
  );
}

export function Rosette({ size = 240 }: { size?: number }) {
  return (
    <svg className="rosette" aria-hidden="true" width={size} height={size} viewBox="-100 -100 200 200">
      <path d={ROSETTE} fill="none" stroke="currentColor" strokeWidth="0.35" />
    </svg>
  );
}
