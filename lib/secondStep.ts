import { create } from "zustand";
import { ACCOUNT_CLOSED } from "./closedAccount";
import { dismissSessionEnded } from "./endedSession";

export const SECOND_STEP_REQUIRED = "SECOND_STEP_REQUIRED";
export const SECOND_STEP_EXPIRED = "SECOND_STEP_EXPIRED";
const SECOND_STEP_TOO_MANY = "SECOND_STEP_TOO_MANY";

/**
 * The second step of a sign-in: the server took the password or the provider's answer and asks for a code. Every way
 * in comes here through `signIn` in lib/api.ts and waits; the screen that began it gets the session only when the
 * server has given it. Memory only: the server's handle stays inside `send`, the typed code inside the field. Neither
 * is in a store, a route, a log line or an error.
 */
type Step = {
  id: number;
  send: (code: string, signal: AbortSignal) => Promise<unknown>;
  dropped: () => Error;
  resolve: (session: unknown) => void;
  reject: (error: unknown) => void;
  work: AbortController | null;
};

export type SecondStepOutcome = "done" | "wrong" | "tooMany" | "wait" | "offline" | "failed" | "expired" | "closed" | "gone";

/** What the screen may know: that a question is open, and which one. */
export const useSecondStep = create<{ id: number | null }>(() => ({ id: null }));

let begun = 0;
/** Attempts up to this one belong to a screen the person has left. */
let left = 0;
let open: Step | null = null;

function close(): Step | null {
  const step = open;
  open = null;
  if (step) useSecondStep.setState({ id: null });
  return step;
}

function drop(): void {
  const step = close();
  step?.work?.abort();
  step?.reject(step.dropped());
}

/** A new sign-in: the question of an earlier one is dropped, together with its handle. */
export function beginSignIn(): number {
  begun += 1;
  dismissSessionEnded();
  drop();
  return begun;
}

/** No other sign-in began and the person has not left since this one began. A leave from before does not count. */
export function isAwaited(attempt: number): boolean {
  return attempt === begun && attempt > left;
}

/** Back, or the sign-in screens are gone. A question that is still on its way for that attempt is not asked. */
export function leaveSignIn(): void {
  left = begun;
  drop();
}

/** Resolves with the session the server gives for the right code. Rejects when the question ends without one. */
export function askSecondStep<T>(attempt: number, send: (code: string, signal: AbortSignal) => Promise<T>, dropped: () => Error): Promise<T> {
  if (!isAwaited(attempt)) return Promise.reject(dropped());
  drop();
  return new Promise<T>((resolve, reject) => {
    open = { id: attempt, send, dropped, resolve: resolve as Step["resolve"], reject, work: null };
    useSecondStep.setState({ id: attempt });
  });
}

function failure(error: unknown): { status: number; code?: string } {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  return { status: typeof status === "number" ? status : 0, code: typeof code === "string" ? code : undefined };
}

/** One code, one request. `gone`: this question is no longer the open one, so there is nothing to show. */
export async function submitSecondStep(id: number, code: string): Promise<SecondStepOutcome> {
  const step = open;
  if (!step || step.id !== id || step.work) return "gone";
  const work = new AbortController();
  step.work = work;
  try {
    const session = await step.send(code, work.signal);
    if (open !== step) return "gone";
    close();
    step.resolve(session);
    return "done";
  } catch (error) {
    if (open !== step) return "gone";
    step.work = null;
    const { status, code: name } = failure(error);
    if (name === SECOND_STEP_EXPIRED || name === ACCOUNT_CLOSED) {
      close();
      step.reject(error);
      return name === ACCOUNT_CLOSED ? "closed" : "expired";
    }
    if (status === 400) return "wrong";
    // Without the name it is the limit of the address, which stops a recovery code as well.
    if (status === 429) return name === SECOND_STEP_TOO_MANY ? "tooMany" : "wait";
    return status === 0 ? "offline" : "failed";
  }
}
