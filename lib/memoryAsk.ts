/**
 * SOH-06: an agent keeps something only after the person who started the run has said yes. The question and its answers, the
 * same contract as on the web: GET /memory/options names what may be asked, POST /memory/capture-consent takes one answer.
 * Nothing here grants anything: the server asks for its own switch, role and membership again.
 */
export const MEMORY_ASK = process.env.EXPO_PUBLIC_MEMORY_ASK === "1";

/** The button has just come to mean the other answer: a second tap was still meant for the one before. */
const TURNED_MS = 1_000;
/** The section has just moved: a tap was perhaps meant for what stood there. */
const MOVED_MS = 800;
/** How long an answer that nobody waits for is taken as it was read. */
const FRESH_MS = 60_000;

const VERSION = "memory-capture.v1";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Each has its words (`memoryAsk.what.*`); a question without words is not asked. */
export const ASKS = ["store_memory_SEMANTIC", "store_memory_EPISODIC", "store_memory_PROCEDURAL",
  "generate_brand_voice_SEMANTIC", "generate_icp_SEMANTIC", "handoff_EPISODIC"] as const;
export type AskName = (typeof ASKS)[number];
type Ask = { name: AskName; origin: string; type: string };

const STATES = ["NONE", "ACCEPT", "REJECT", "REVOKE", "USED", "EXPIRED"] as const;
export type Consent = { revision: string | null; state: (typeof STATES)[number]; expiresAtMs: number };
export type ConsentBody = { version: string; companyId: string; runId: string; origin: string; type: string } & (
  { action: "STATUS" } | { action: "ACCEPT" | "REVOKE"; confirmed: true; revision: string | null });
/** One sign-in. It refuses when the sign-in is over. */
export type MemoryAskPort = {
  options(companyId: string, runId: string): Promise<unknown>;
  consent(body: ConsentBody): Promise<unknown>;
};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown) => typeof value === "string" ? value : "";

/** What may be asked for this company; null: nothing, now and later. */
export function parseAsks(raw: unknown, companyId: string): Ask[] | null {
  const from = record(raw);
  if (from?.version !== "memory-options.v1" || from.companyId !== companyId || from.capture !== true || !Array.isArray(from.asks)) return null;
  return from.asks.flatMap((ask: unknown) => {
    const { origin, type } = record(ask) ?? {};
    const name = ASKS.find(known => known === `${text(origin)}_${text(type)}`);
    return name ? [{ name, origin: text(origin), type: text(type) }] : [];
  });
}

export function parseConsent(raw: unknown): Consent {
  const from = record(raw);
  if (!from || Object.keys(from).sort().join() !== "expiresAtMs,revision,state,version" || from.version !== VERSION ||
      !STATES.includes(from.state as Consent["state"]) || !Number.isSafeInteger(from.expiresAtMs) ||
      (from.revision === null ? from.state !== "NONE" : !UUID.test(text(from.revision)))) throw new Error("Unexpected answer about consent");
  return { revision: from.revision as string | null, state: from.state as Consent["state"], expiresAtMs: from.expiresAtMs as number };
}

const TOOLS = ["store_memory", "generate_brand_voice", "generate_icp"];
/** The server's own words when an agent had no yes (modules/memory/capture.ts there). */
const REFUSAL = "Memory capture requires current consent";
const rows = (value: unknown) => (Array.isArray(value) ? value : []).map(record).filter(row => row !== null);

/** `mark` is another one whenever a tool call has begun or ended; `refused`: an agent wanted to keep something and had no yes. */
export function runMemoryState(run: unknown) {
  const from = record(run) ?? {};
  const calls = rows(from.steps).flatMap(step => rows(step.toolCalls)).filter(call => TOOLS.includes(text(call.toolName)));
  return {
    companyId: text(from.companyId), runId: text(from.id), status: text(from.status),
    mark: [text(from.status), ...calls.map(call => `${text(call.id)}:${text(call.status)}`)].join(),
    refused: calls.some(call => call.status !== "COMPLETED" && text(call.error).includes(REFUSAL)),
  };
}

/** An answer that will not be another one the next time; silence, a fault of the server or a token that is being renewed is none. */
const final = (error: unknown) => {
  const status = Number(record(error)?.status);
  return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
};
const stateOf = (consent: Consent) => `${consent.state} ${consent.revision}`;

export type Question = Readonly<{
  ask: Ask;
  seen: Consent | null;
  /** "look": the last look had no answer. Else the state in which an answer was refused; in another state that is over. */
  failed: string | null;
  busy: boolean;
}>;
type Held = { -readonly [K in keyof Question]: Question[K] } & { turn: number; shown: string; turnedAt: number; readAt: number };

/** What the button of a question does now. */
export const meaning = ({ seen }: Question) => !seen ? "retry" : seen.state === "ACCEPT" ? "revoke" : "allow";
/** Whether the line "this did not go through" stands at a question. */
export const failedNow = ({ seen, failed }: Question) => failed === "look" || (!!failed && !!seen && failed === stateOf(seen));

/** The questions about one run, for as long as its screen is open. */
export class MemoryAsk {
  questions: readonly Question[] = [];
  /** An agent of this run wanted to keep something without a yes. */
  refused = false;
  /** Every question was looked at once: only then is the section drawn, in one piece. */
  ready = false;
  private held: Held[] = [];
  private run: ReturnType<typeof runMemoryState> | null = null;
  private asked: string | null = null; // the status of the run the questions belong to
  private asking: string | null = null;
  private movedAt = -Infinity;
  private closed = false;

  constructor(private readonly port: MemoryAskPort, private readonly runId: string, private readonly changed: () => void) {}

  /** Nothing is asked any more. */
  close() {
    this.closed = true;
    this.held = [];
    this.publish();
  }
  /** The section moved, or something in it did. */
  moved() { this.movedAt = performance.now(); }

  /** The run as it was read last. */
  update(raw: unknown) {
    if (this.closed) return;
    const run = runMemoryState(raw), before = this.run;
    if (run.runId !== this.runId || !run.companyId || (before && before.companyId !== run.companyId)) return this.close();
    this.run = run;
    if (before?.mark === run.mark && before.refused === run.refused) return;
    this.refused = run.refused;
    this.publish();
    void this.look();
  }

  /** Looks at everything that may have changed elsewhere: an open yes is used by the run or runs out. */
  async look(): Promise<void> {
    if (this.closed || !this.run) return;
    const { companyId, status } = this.run;
    if (status !== this.asked) {
      // Nothing is kept for a run that is over.
      if (status === "COMPLETED" || status === "CANCELLED") this.show([], status);
      else {
        if (this.asking === status) return;
        this.asking = status;
        const asks = await this.port.options(companyId, this.runId).then(raw => parseAsks(raw, companyId), error => final(error) ? null : undefined);
        if (this.asking === status) this.asking = null;
        if (this.closed || this.run.status !== status || asks === undefined) return; // a newer look, or the next one
        if (!asks) return this.close();
        this.show(asks, status);
      }
    }
    await Promise.all(this.held.filter(q => !q.seen || q.failed === "look" || q.seen.state === "ACCEPT" || Math.abs(Date.now() - q.readAt) >= FRESH_MS).map(q => this.read(q)));
  }

  /** One tap on the button of a question, on what the person saw there. */
  async press(name: AskName): Promise<void> {
    const q = this.held.find(one => one.ask.name === name);
    const now = performance.now();
    if (this.closed || !q || q.busy || now - q.turnedAt < TURNED_MS || now - this.movedAt < MOVED_MS) return;
    q.busy = true;
    q.turn++; // a look that began before this tap knows less than it
    // Nobody can answer before they know how it stands: that tap only looks again.
    if (q.seen) await this.answer(q, q.seen);
    else await this.read(q, true);
    q.busy = false;
    this.publish();
  }

  private async answer(q: Held, before: Consent) {
    const action = before.state === "ACCEPT" ? "REVOKE" : "ACCEPT";
    q.failed = null;
    this.publish();
    // It is bound to what the person saw: if that has changed, the server refuses it.
    const answer = await this.port.consent({ ...this.scope(q), action, confirmed: true, revision: before.revision }).then(parseConsent).catch(() => null);
    if (answer?.state === action) return this.set(q, answer);
    // The answer may be lost and the choice still made; a yes that was used at once did go through as well.
    const now = await this.read(q, true);
    const through = now && (now.state === action || (action === "ACCEPT" && now.state === "USED" && now.revision !== before.revision));
    if (now && !through) q.failed = stateOf(now);
  }

  private scope = ({ ask }: Held) => ({ version: VERSION, companyId: this.run!.companyId, runId: this.runId, origin: ask.origin, type: ask.type });

  private async read(q: Held, answering = false): Promise<Consent | null> {
    if (q.busy && !answering) return null;
    const mine = ++q.turn;
    const seen = await this.port.consent({ ...this.scope(q), action: "STATUS" }).then(parseConsent).catch(() => null);
    if (mine !== q.turn) return null; // only the newest look or answer may be shown
    if (seen) this.set(q, seen);
    q.failed = !seen ? "look" : q.failed === "look" ? null : q.failed;
    this.publish();
    return seen;
  }
  private set(q: Held, seen: Consent) {
    q.seen = seen;
    q.readAt = Date.now();
  }
  private show(asks: Ask[], status: string) {
    this.asked = status;
    this.moved();
    this.held = asks.map(ask => this.held.find(q => q.ask.name === ask.name) ??
      { ask, seen: null, failed: null, busy: false, turn: 0, shown: "", turnedAt: -Infinity, readAt: 0 });
    this.publish();
  }
  private publish() {
    this.questions = this.held.filter(q => q.seen || q.failed).map(q => {
      const { ask, seen, failed, busy, shown } = q;
      q.shown = meaning(q);
      if (shown && shown !== q.shown) q.turnedAt = performance.now();
      return { ask, seen, failed, busy };
    });
    this.ready ||= this.held.length > 0 && this.questions.length === this.held.length;
    this.changed();
  }
}
