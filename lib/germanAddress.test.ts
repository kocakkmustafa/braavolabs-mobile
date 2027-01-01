import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// German speaks to the person with "du" in the whole app, as the web mostly does. Every file that can hold a text is read,
// the native labels too, so a new file of texts needs no line here.
const ROOT = join(__dirname, "..");
const FOLDERS = ["app", "components", "lib", "modules", "native", "native-locales", "plugins"];
const FILES = ["app.json", "app.config.js"];
const filesIn = (folder: string): string[] => readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap(entry => {
  const path = `${folder}/${entry.name}`;
  if (entry.isDirectory()) return entry.name === "node_modules" ? [] : filesIn(path);
  return /\.(tsx?|jsx?|json|swift|kt|xml|strings|plist)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
});

/** These begin with "Sie" and mean "it" or "they", not the person. A new one is added here on purpose. */
const NOT_THE_PERSON = [
  "Sie wird nicht noch einmal gesendet.", "Sie wird nicht beobachtet.", "Sie startet von selbst keine neuen Läufe, bis du sie fortsetzt.",
  "Sie läuft wieder von selbst nach ihrem eigenen Zeitplan oder Auslöser.", "Sie läuft jetzt einmal, und zwar wirklich.",
  "Sie ändert keine Inhalte, die deine KI-Agenten im Web-Dashboard erstellen.", "Sie wartet weiter.", "Sie ist beendet oder du bist darin nicht genannt.",
  "Sie kann nicht mehr unterschrieben werden; starte einen neuen Lauf.", "Sie kann unvollständig oder falsch sein und Geld gekostet haben.",
  "Sie folgen, sobald diese beantwortet sind.",
];
const FORMAL = /(?<![\p{L}\p{N}])(Sie|Ihr|Ihre[mnrs]?|Ihnen)(?![\p{L}\p{N}])/u;
const formalIn = (source: string) => source.split("\n")
  .filter(line => FORMAL.test(NOT_THE_PERSON.reduce((rest, sentence) => rest.split(sentence).join(""), line)));

it("no text says Sie to the person", () => {
  const sources = [...FILES, ...FOLDERS.flatMap(filesIn)].map(path => [path, readFileSync(join(ROOT, path), "utf8")] as const);
  expect(sources.flatMap(([path, source]) => formalIn(source).map(line => `${path}: ${line.trim()}`))).toEqual([]);
  // All of them are still there: the files were read, and the list names nothing that is gone.
  expect(NOT_THE_PERSON.filter(sentence => !sources.some(([, source]) => source.includes(sentence)))).toEqual([]);
});

it("knows the formal address when it stands there", () => {
  for (const line of ["Laden Sie die Prüfung erneut.", "Ihre Antwort", "Die Uhr Ihres Telefons", "Sie können nur ablehnen.", "Sie wartet weiter. Prüfen Sie es.", "die Ihnen zugeordneten", "Ihr Konto"])
    expect(formalIn(line), line).toEqual([line]);
  for (const line of ["Lade die Prüfung erneut.", "ihre Antwort", "Sie wartet weiter.", "Siehe oben", "się"]) expect(formalIn(line), line).toEqual([]);
});
