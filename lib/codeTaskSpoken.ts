import { t } from "./i18n";

// KOD-02 b2: the texts of the computer picker live in lib/i18n.ts and lib/locales/* under `codeTask.*`
// and are read through t() like every other text. This file only holds how the two values are written into them.
export type CodeTaskKey =
  | "title" | "listUnavailable" | "listEmpty" | "rowId" | "rowRevoked" | "rowUnsafe" | "gone"
  | "confirmPrompt" | "confirmAction" | "confirmed" | "match" | "waiting" | "server" | "other" | "unconfirmed" | "lastMatch" | "lastOther"
  | "rowUnnamed" | "nameHelp" | "nameLabel" | "namePlaceholder" | "nameSave" | "nameRefused" | "nameFailed"
  | "approveLater" | "chooseFirst" | "changed" | "ownerRequired" | "startThere";
export interface CodeTaskValues { id?: string; label?: string }

/** Values for t() on screen: the id is isolated left-to-right and the name by its own direction, so neither reorders an Arabic sentence. */
export function codeTaskShown(values: CodeTaskValues = {}): { id: string; label: string } {
  return { id: `⁦${values.id ?? ""}⁩`, label: `⁨${values.label ?? ""}⁩` };
}

/** Screen reader text: the id is spelled out character by character, without invisible marks. */
export function codeTaskSpoken(key: CodeTaskKey, values: CodeTaskValues = {}): string {
  return t(`codeTask.${key}`, { id: Array.from(values.id ?? "").join(" "), label: values.label ?? "" });
}
