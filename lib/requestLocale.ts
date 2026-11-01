import { resolveLocale } from "./localeRegistry";

let accessor: () => unknown = () => "en";
/** i18n supplies the current app choice without adding an API/store import cycle. */
export function setRequestLocaleAccessor(value: () => unknown): void { accessor = value; }
export function getRequestLocale(): string { return resolveLocale(accessor()) ?? "en"; }

export function localizedRequestHeaders(headers: HeadersInit | undefined, locale: string, defaults: Record<string, string> = {}): Record<string, string> {
  const result: Record<string, string> = {};
  const set = (name: string, value: string) => {
    const lower = name.toLowerCase();
    for (const existing of Object.keys(result)) if (existing.toLowerCase() === lower) delete result[existing];
    const canonical = lower === "authorization" ? "Authorization" : lower === "content-type" ? "Content-Type" : name;
    result[canonical] = value;
  };
  for (const [name, value] of Object.entries(defaults)) set(name, value);
  if (Array.isArray(headers)) {
    for (const [name, value] of headers) set(name, value);
  } else if (headers && typeof (headers as Headers).forEach === "function") {
    (headers as Headers).forEach((value, name) => set(name, value));
  } else {
    for (const [name, value] of Object.entries(headers ?? {})) set(name, value);
  }
  for (const name of Object.keys(result)) if (name.toLowerCase() === "accept-language") delete result[name];
  result["Accept-Language"] = resolveLocale(locale) ?? "en";
  return result;
}
