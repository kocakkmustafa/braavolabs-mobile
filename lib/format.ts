// Kept import-free for pure consumers; i18n installs its live locale accessor.
let formatLocale = () => "en";
export function setFormatLocaleAccessor(accessor: () => string): void { formatLocale = accessor; }
function formattedNumber(value: number, options: Intl.NumberFormatOptions, fallback: string): string {
  try { return new Intl.NumberFormat(formatLocale(), options).format(value); }
  catch { return fallback; }
}

function knownNumber(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === "boolean" ||
      (typeof value !== "number" && typeof value !== "string") ||
      typeof value === "string" && value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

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
  const number = knownNumber(value);
  if (number === null) return "—";
  return formattedNumber(number, { style: "currency", currency: "USD", minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }, `USD\u00a0${number.toFixed(fractionDigits)}`);
}

/** Two decimals, and more for an amount under one cent: it is never shown as $0.00. */
export function smallCurrency(value: number | string | null | undefined): string {
  const number = Math.abs(knownNumber(value) ?? 0);
  if (number === 0 || number >= 0.01) return currency(value, 2);
  // The first two digits that are not zero (0.0042 -> 4 decimals), within what Intl accepts.
  const digits = Math.min(20, Math.ceil(-Math.log10(number)) + 1);
  return formattedNumber(Number(value), { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: digits }, `USD\u00a0${Number(value).toFixed(digits)}`);
}

/** An amount as the server wrote it, up to six decimals: a limit "of at least" that is rounded down would be too small. */
export function exactCurrency(value: number): string {
  return formattedNumber(value, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 }, `USD\u00a0${value}`);
}

/** A plain number in the person's language, at most two decimals. */
export function plainNumber(value: number): string {
  return formattedNumber(value, { maximumFractionDigits: 2 }, String(value));
}

export function percent(ratio: number | string | null | undefined, fractionDigits = 0): string {
  const number = knownNumber(ratio);
  if (number === null) return "—";
  return formattedNumber(number, { style: "percent", minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }, `${(number * 100).toFixed(fractionDigits)}%`);
}

export function compactNumber(n: number | string | null | undefined): string {
  const number = knownNumber(n);
  if (number === null) return "—";
  return formattedNumber(number, { notation: "compact", maximumFractionDigits: 1 }, String(number));
}

/** First letter of a name → avatar fallback. */
export function initials(name?: string | null, fallback = "?"): string {
  if (!name) return fallback;
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return (parts[0]!.charAt(0) + parts[parts.length - 1]!.charAt(0)).toUpperCase();
}
