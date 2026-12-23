import React, {useEffect, useState} from 'react';

/**
 * Normalizes full-width Japanese digits/symbols (e.g. "０５", "－３．５")
 * to ASCII so numeric parsing works reliably with Japanese mobile IMEs.
 */
export function normalizeNumericText(raw: string): string {
  return raw
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/[－ー−]/g, '-')
    .replace(/，/g, '')
    .trim();
}

export interface NumericInputProps {
  value: number;
  onCommit: (next: number) => void;
  /** Optional callback fired while typing when the draft parses to a valid number within bounds. */
  onLiveChange?: (next: number) => void;
  min?: number;
  max?: number;
  step?: number | string;
  integer?: boolean;
  allowNegative?: boolean;
  /** Fallback used on blur when the field is left empty or invalid (defaults to current `value`). */
  fallback?: number;
  /** Optional normalizer applied when committing (e.g. normalizeTsipScanConfig field clamp). */
  normalize?: (val: number) => number;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  'aria-label'?: string;
}

/**
 * Controlled numeric text input that preserves the raw string while focused.
 * Prevents deleting the last digit from snapping back to "0" (which causes "05" on re-entry),
 * and lets users type intermediate values like "", "-", "0.", or ".5" cleanly on Android & desktop.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onCommit,
  onLiveChange,
  min,
  max,
  integer = false,
  allowNegative,
  fallback,
  normalize,
  className = '',
  placeholder,
  disabled = false,
  'aria-label': ariaLabel,
}) => {
  const canBeNegative = allowNegative ?? (min === undefined || min < 0);
  const [draft, setDraft] = useState<string>(() => (Number.isFinite(value) ? String(value) : ''));
  const [isFocused, setIsFocused] = useState(false);

  // Sync from external value changes ONLY when the user is not actively editing this field.
  useEffect(() => {
    if (!isFocused) {
      setDraft(Number.isFinite(value) ? String(value) : '');
    }
  }, [value, isFocused]);

  const parseDraft = (raw: string): number | null => {
    const normalized = normalizeNumericText(raw);
    if (
      normalized === '' ||
      normalized === '-' ||
      normalized === '.' ||
      normalized === '-.'
    ) {
      return null;
    }
    const parsed = integer ? parseInt(normalized, 10) : parseFloat(normalized);
    if (!Number.isFinite(parsed)) return null;
    return parsed;
  };

  const clampValue = (n: number): number => {
    let next = integer ? Math.round(n) : n;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    if (normalize) next = normalize(next);
    return next;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraft(raw);

    if (onLiveChange) {
      const normalized = normalizeNumericText(raw);
      // Wait for user to finish intermediate states like "0." or trailing zeros before live-updating
      const parsed = parseDraft(raw);
      if (parsed !== null && !normalized.endsWith('.')) {
        if (
          (min === undefined || parsed >= min) &&
          (max === undefined || parsed <= max) &&
          (canBeNegative || parsed >= 0)
        ) {
          onLiveChange(normalize ? normalize(integer ? Math.round(parsed) : parsed) : integer ? Math.round(parsed) : parsed);
        }
      }
    }
  };

  const commit = () => {
    const parsed = parseDraft(draft);
    const rawNext = parsed !== null ? parsed : (fallback ?? value);
    const committed = clampValue(Number.isFinite(rawNext) ? rawNext : 0);
    setIsFocused(false);
    setDraft(String(committed));
    if (committed !== value) {
      onCommit(committed);
    } else if (onLiveChange) {
      // Ensure parent stays consistent even if parsed matches value after trimming
      onCommit(committed);
    }
  };

  return (
    <input
      type="text"
      inputMode={integer && !canBeNegative ? 'numeric' : 'decimal'}
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => {
        setIsFocused(true);
        setDraft(Number.isFinite(value) ? String(value) : '');
      }}
      onChange={handleChange}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};
