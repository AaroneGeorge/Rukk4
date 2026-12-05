import { useState, type ReactNode } from 'react';
import type { Address, Hex } from 'viem';
import { addressUrl, short, txUrl } from '../lib/format';

export function Loading({ children }: { children: ReactNode }) {
  return (
    <p className="loading" role="status">
      {children}
    </p>
  );
}

export function ErrorNote({ title, error, onRetry, children }: { title: string; error?: unknown; onRetry?: () => void; children?: ReactNode }) {
  const detail = error instanceof Error ? ((error as { shortMessage?: string }).shortMessage ?? error.message) : error ? String(error) : null;
  return (
    <div className="note bad" role="alert">
      <p>
        <strong>{title}</strong>
      </p>
      {detail && <p className="muted">{detail}</p>}
      {children}
      {onRetry && (
        <button type="button" className="btn ghost" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="ledger-empty">{children}</p>;
}

export function Addr({ a, full = false }: { a: Address; full?: boolean }) {
  return (
    <a className="num" href={addressUrl(a)} target="_blank" rel="noreferrer" title={a}>
      {full ? a : short(a)}
    </a>
  );
}

export function Tx({ hash, label }: { hash: Hex; label?: string }) {
  return (
    <a className="num" href={txUrl(hash)} target="_blank" rel="noreferrer" title={hash}>
      {label ?? short(hash, 10, 6)}
    </a>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn ghost"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        });
      }}
    >
      {done ? 'Copied' : label}
    </button>
  );
}
