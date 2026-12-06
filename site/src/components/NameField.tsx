import { useId } from 'react';
import { normalizeName } from '@sdk/index';

export type NameCheck =
  | { kind: 'empty' }
  | { kind: 'ok'; name: string }
  | { kind: 'unnormalized'; typed: string; normalized: string }
  | { kind: 'invalid'; typed: string; reason: string };

export function checkName(typed: string): NameCheck {
  const t = typed.trim();
  if (!t) return { kind: 'empty' };
  let normalized: string;
  try {
    normalized = normalizeName(t);
  } catch (e) {
    return { kind: 'invalid', typed: t, reason: (e as Error).message.split('\n')[0] ?? 'not a valid ENS name' };
  }
  if (!normalized.includes('.')) return { kind: 'invalid', typed: t, reason: 'an ENS name has at least two labels, such as name.eth' };
  if (normalized !== t) return { kind: 'unnormalized', typed: t, normalized };
  return { kind: 'ok', name: normalized };
}

export function NameVerdict({ check, onUse }: { check: NameCheck; onUse?: (name: string) => void }) {
  if (check.kind === 'unnormalized')
    return (
      <div className="note bad" role="alert">
        <p>
          Refused: <span className="num">{check.typed}</span> is not in its normalised form, so it could be a lookalike. The contract cannot
          normalise names, so the site refuses them here. The normalised spelling is <strong className="num">{check.normalized}</strong>.
        </p>
        {onUse && (
          <button type="button" className="btn ghost" onClick={() => onUse(check.normalized)}>
            Use {check.normalized}
          </button>
        )}
      </div>
    );
  if (check.kind === 'invalid')
    return (
      <div className="note bad" role="alert">
        <p>
          Refused: <span className="num">{check.typed}</span> is not a valid ENS name ({check.reason}).
        </p>
      </div>
    );
  return null;
}

export function NameField({ value, onChange, check }: { value: string; onChange: (v: string) => void; check: NameCheck }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Pay to the name</label>
      <input
        id={id}
        className="input hand"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="anyagent.eth"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        inputMode="url"
        aria-invalid={check.kind === 'invalid' || check.kind === 'unnormalized'}
      />
      <span className="hint">Any Sepolia ENS name. There is no address field, here or in the contract.</span>
      <NameVerdict check={check} onUse={onChange} />
    </div>
  );
}
