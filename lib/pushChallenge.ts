/**
 * Build setting, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on.
 * Enable only with the platform's protected single-registration sender (PAIRED_PRIVATE_PUSH):
 * with it on, a phone that receives no challenge cannot enroll.
 */
export function destinationProofEnabled(): boolean {
  return process.env.EXPO_PUBLIC_DESTINATION_PROOF === "1";
}

// Foreground delivery only. Never consume tap history or persist a nonce.
export type PushChallenge = {
  revision(token: string): number | null;
  listen(receive: (data: unknown) => void): () => void;
};

const hex = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export async function receiveChallenge(source: PushChallenge, signal: AbortSignal,
  begin: () => Promise<{ challengeId: string; expiresAtMs: number }>) {
  // The server sends before returning 202. Bound the early delivery buffer.
  const early = new Map<string, string>();
  let expected: string | undefined;
  let deliver!: (nonce: string | null) => void;
  const incoming = new Promise<string | null>(resolve => { deliver = resolve; });
  const stop = () => deliver(null);
  const opened = Date.now();
  const started = performance.now();
  const remove = source.listen(data => {
    if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).length !== 3) return;
    const { kind, challengeId, nonce } = data as Record<string, unknown>;
    if (kind !== "pairing-challenge" || !hex(challengeId) || !hex(nonce)) return;
    if (expected === challengeId) deliver(nonce);
    else if (!expected && early.size < 4 && !early.has(challengeId)) early.set(challengeId, nonce);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener("abort", stop);
  try {
    const { challengeId, expiresAtMs } = await begin();
    const valid = () => !signal.aborted && Date.now() >= opened && Date.now() < expiresAtMs &&
      performance.now() - started < expiresAtMs - opened;
    if (!hex(challengeId) || !Number.isSafeInteger(expiresAtMs) || !valid()) throw Error("Invalid challenge");
    expected = challengeId;
    timer = setTimeout(stop, Math.min(120000, expiresAtMs - Date.now()));
    const nonce = early.get(challengeId) ?? await incoming;
    if (!nonce || !valid()) throw Error("Challenge unavailable");
    return { challengeId, nonce, valid };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    remove();
    early.clear();
  }
}
