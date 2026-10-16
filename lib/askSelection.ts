/** Mobile Ask's exact-single-v1 wire boundary. No native code or credentials. */
export type AskEffort = "low" | "medium" | "high";
export interface AskSelection { provider: string; model: string; reasoningEffort?: AskEffort }
export interface AskModelOption { provider: string; model: string; reasoningEfforts: AskEffort[] }
export type AskOptionsStatus = "idle" | "loading" | "ready" | "unsupported" | "error";
export interface AskChoiceState {
  owner: number;
  selection: AskSelection | null;
  options: AskModelOption[];
  status: AskOptionsStatus;
}
export interface SelectedAskAnswer {
  answer: string;
  provider: string;
  model: string;
  totalCostUsd: number;
  selection: AskSelection;
}
export class AskSelectionUnsupportedError extends Error {
  constructor() { super("Unsupported Ask selection contract"); this.name = "AskSelectionUnsupportedError"; }
}
export class AskSelectionProtocolError extends Error {
  constructor() { super("Invalid Ask selection response"); this.name = "AskSelectionProtocolError"; }
}
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const exactText = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.trim() === value;
const effort = (value: unknown): value is AskEffort => value === "low" || value === "medium" || value === "high";

export function parseAskSelection(value: unknown): AskSelection {
  if (!record(value) || !exactText(value.provider) || !exactText(value.model)
    || Object.keys(value).some(key => !["provider", "model", "reasoningEffort"].includes(key))
    || (value.reasoningEffort !== undefined && !effort(value.reasoningEffort))) throw new AskSelectionProtocolError();
  return { provider: value.provider, model: value.model,
    ...(value.reasoningEffort !== undefined ? { reasoningEffort: value.reasoningEffort as AskEffort } : {}) };
}

export function askPairKey(value: Pick<AskSelection, "provider" | "model">): string {
  return JSON.stringify([value.provider, value.model]);
}

export function parseAskOptions(value: unknown): { selectionContract: "exact-single-v1"; selections: AskModelOption[] } {
  if (!record(value) || value.selectionContract !== "exact-single-v1") throw new AskSelectionUnsupportedError();
  if (!Array.isArray(value.selections)) throw new AskSelectionProtocolError();
  const seen = new Set<string>();
  const selections = value.selections.map(raw => {
    if (!record(raw) || !exactText(raw.provider) || !exactText(raw.model)
      || !Array.isArray(raw.reasoningEfforts) || !raw.reasoningEfforts.every(effort)
      || new Set(raw.reasoningEfforts).size !== raw.reasoningEfforts.length) throw new AskSelectionProtocolError();
    const option = { provider: raw.provider, model: raw.model, reasoningEfforts: [...raw.reasoningEfforts] as AskEffort[] };
    const key = askPairKey(option);
    if (seen.has(key)) throw new AskSelectionProtocolError();
    seen.add(key);
    return option;
  });
  return { selectionContract: "exact-single-v1", selections };
}

export function isAskSelectionAvailable(selection: AskSelection, options: AskModelOption[]): boolean {
  const option = options.find(item => item.provider === selection.provider && item.model === selection.model);
  return Boolean(option && (selection.reasoningEffort === undefined || option.reasoningEfforts.includes(selection.reasoningEffort)));
}

export function parseSelectedAskAnswer(raw: unknown, requested: AskSelection): SelectedAskAnswer {
  if (!record(raw) || typeof raw.answer !== "string" || raw.provider !== requested.provider || raw.model !== requested.model
    || typeof raw.totalCostUsd !== "number" || !Number.isFinite(raw.totalCostUsd) || raw.totalCostUsd < 0
    || raw.escalated !== false || !Array.isArray(raw.attempts) || raw.attempts.length !== 1) throw new AskSelectionProtocolError();
  const accepted = parseAskSelection(raw.selection);
  const attempt = raw.attempts[0];
  if (accepted.provider !== requested.provider || accepted.model !== requested.model
    || accepted.reasoningEffort !== requested.reasoningEffort || !record(attempt)
    || attempt.provider !== requested.provider || attempt.model !== requested.model) throw new AskSelectionProtocolError();
  return { answer: raw.answer, provider: raw.provider as string, model: raw.model as string,
    totalCostUsd: raw.totalCostUsd, selection: accepted };
}
