import { useEffect, useState } from 'react';

const SCRIPTS = ['रुक्का', 'RUKKA'] as const;
const HOLD_MS = 3000;

export function BrandName() {
  const [i, setI] = useState(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setI(1);
      return;
    }
    const t = setInterval(() => setI((n) => (n + 1) % SCRIPTS.length), HOLD_MS);
    return () => clearInterval(t);
  }, []);

  return (
    <span className="brand-name" aria-label="Rukka">
      {SCRIPTS.map((word, n) => (
        <span
          key={word}
          aria-hidden="true"
          lang={n === 0 ? 'hi' : 'en'}
          className={`brand-word${n === 0 ? ' deva' : ''}${n === i ? ' on' : ''}`}
        >
          {word}
        </span>
      ))}
    </span>
  );
}
