/**
 * One press is paid once (platform: middleware/paid-once.ts). A request that costs money carries one id per
 * press. When its answer is lost (connection, time limit, a page left) and the person presses again with the same content,
 * the same id goes out again: the server gives the first answer instead of doing and charging the work a second time.
 *
 * The id is given up as soon as the server has answered this press, so the next press is a new one. Held in memory only:
 * closing the app forgets it.
 */
const HELD_MS = 15 * 60_000;
const WAIT_MS = 5 * 60_000;
const PAUSE_MS = 5_000;
/** Answers that end a press whose first answer was lost, besides the first answer itself. */
const ENDED = new Set<unknown>(["REQUEST_RESULT_GONE", "REQUEST_OUTCOME_UNKNOWN", "REQUEST_ID_REUSED", "REQUEST_ID_INVALID"]);

interface Press { id: string; at: number; lost: boolean }
const presses = new Map<string, Press>();

/**
 * A UUID. The engine of the app has no `crypto`, and plain randomness is enough: the server counts an id only for the person
 * who sends it and only for the same content, so it opens nothing to anybody.
 */
function newRequestId(): string {
  const own = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof own?.randomUUID === "function") return own.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}

function pause(signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(Object.assign(new Error("Request aborted"), { name: "AbortError" })); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, PAUSE_MS);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

/** `send` rejects with the server's answer as `{ status, code, serverError, replayed }`, or with anything else when none came. */
export async function payOnce<T>(content: string, send: (id: string) => Promise<T>, signal?: AbortSignal | null): Promise<T> {
  const startedAt = Date.now();
  for (const [key, old] of presses) if (startedAt - old.at > HELD_MS) presses.delete(key);
  const press = presses.get(content) ?? { id: newRequestId(), at: startedAt, lost: false };
  presses.set(content, press);
  const end = () => { if (presses.get(content) === press) presses.delete(content); };
  for (;;) {
    try {
      const result = await send(press.id);
      end();
      return result;
    } catch (error) {
      const e = (error ?? {}) as { status?: unknown; code?: unknown; serverError?: unknown; replayed?: unknown };
      if (e.code === "REQUEST_RUNNING") {
        press.lost = true;
        if (Date.now() - startedAt >= WAIT_MS) throw error;
        await pause(signal);
        continue;
      }
      // A page of a proxy in front of the server is no answer: the work may be going on behind it.
      const answered = e.replayed === true || (typeof e.status === "number" && e.status > 0 && e.status !== 408 && e.status !== 499 && (e.status < 500 || !!e.code || !!e.serverError));
      if (!answered) press.lost = true;
      // After a lost answer a refusal such as "sign in again" or "too many requests" says nothing about the first request.
      // `replayed`: the server has written this answer down under the id, so the id can only bring it again.
      else if (!press.lost || e.replayed === true || ENDED.has(e.code)) end();
      throw error;
    }
  }
}
