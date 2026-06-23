/**
 * Coerce an unknown numeric input to a finite number.
 *
 * The API serialises Postgres NUMERIC columns (costUsd, budgetUsd, …)
 * as JSON *strings* ("0.0194"), not numbers. Calling `.toFixed()` on a
 * string throws "toFixed is not a function" and — with no error
 * boundary on the route — white-screens the whole tab. Coerce here so
 * every formatter is string-safe; non-finite inputs fall back to 0.
 */
export function toFiniteNumber(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function currency(value: number | string | null | undefined, fractionDigits = 2): string {
  return `$${toFiniteNumber(value).toFixed(fractionDigits)}`;
}

export function percent(ratio: number | string | null | undefined, fractionDigits = 0): string {
  return `${(toFiniteNumber(ratio) * 100).toFixed(fractionDigits)}%`;
}

export function compactNumber(n: number | string | null | undefined): string {
  const v = toFiniteNumber(n);
  if (v < 1000) return String(v);
  if (v < 1_000_000) return `${(v / 1000).toFixed(1)}k`;
  return `${(v / 1_000_000).toFixed(1)}m`;
}

/** First letter of a name → avatar fallback. */
export function initials(name?: string | null, fallback = "?"): string {
  if (!name) return fallback;
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return (parts[0]!.charAt(0) + parts[parts.length - 1]!.charAt(0)).toUpperCase();
}
