import { enrollmentPort, type ProvisionedPhone } from "./pairingEnrollment";
import { apiFetch, type AuthSessionSnapshot } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { StopNotAsked } from "./stopSigner";

export const PHONE_APPROVAL_SESSIONS =
  process.env.EXPO_PUBLIC_PHONE_APPROVAL_SESSIONS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
const MAX_AGE = 300_000;

export function createApprovalPhone(getOwner: () => AuthSessionSnapshot, subscribe: (change: () => void) => () => void,
  push?: import("./pushChallenge").PushChallenge) {
  let session: PhoneSession | null = null;
  let failedGeneration: number | undefined;
  let pairing = false;
  let enrolled = false;
  let signer: ProvisionedPhone["confirmDecision"];
  let artifactSigner: ProvisionedPhone["confirmArtifact"];
  let wordsSigner: ProvisionedPhone["confirmArtifactWords"];
  let orderedSigner: ProvisionedPhone["confirmOrdered"];
  let stopSigner: ProvisionedPhone["confirmStop"];
  let watchSigner: ProvisionedPhone["confirmWatch"];
  let relaySigner: ProvisionedPhone["confirmRelay"];
  let installationSigner: ProvisionedPhone["confirmInstallation"];
  let credential: Readonly<{ deviceId: string; keyId: string; publicKey: string }> | null = null;
  let stop: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(fn => fn());

  async function start(password: string, lifetime: AbortSignal) {
    const owner = getOwner();
    const { userId, tenantId, token, generation } = owner;
    if (stop || lifetime.aborted || !password || !token || !userId || !tenantId ||
        !Number.isSafeInteger(generation) || process.env.EXPO_PUBLIC_MOCK === "1") return false;
    failedGeneration = undefined;
    const controller = new AbortController();
    const { signal } = controller;

    let secret: string | null = null;
    const started = performance.now();
    // Monotonic time covers a clock rollback. Wall time can only shorten
    // the lifetime if the phone sleeps while native timers are suspended.
    const wall = Date.now();
    const elapsed = () => Math.max(Math.ceil(performance.now() - started), Date.now() - wall);
    const valid = () => {
      const live = getOwner();
      const age = elapsed();
      return !signal.aborted && live.userId === userId && live.tenantId === tenantId &&
        live.token === token && live.generation === generation && age >= 0 && age < MAX_AGE;
    };
    function close() {
      if (signal.aborted) return;
      signer = artifactSigner = wordsSigner = orderedSigner = stopSigner = watchSigner = relaySigner = installationSigner = undefined;
      secret = null;
      credential = null;
      pairing = enrolled = false;
      stop = null;
      session = null;
      clearTimeout(timer);
      unsubscribe();
      lifetime.removeEventListener("abort", close);
      controller.abort();
      notify();
    }
    stop = close;
    const timer = setTimeout(close, MAX_AGE);
    const unsubscribe = subscribe(() => { if (!valid()) close(); });
    lifetime.addEventListener("abort", close);
    try {
      const response = await apiFetch<unknown>("/auth/pairing-session", {
        token, method: "POST", body: JSON.stringify({ side: "phone", password }), signal,
        expectedStatus: 201, cache: "no-store", redirect: "error", skipAuthRefresh: true,
      });
      const handle = (response as { handle?: unknown } | null)?.handle;
      if (!valid() || !response || typeof response !== "object" || Object.keys(response).length !== 1 ||
          typeof handle !== "string" || !/^[a-f0-9]{64}$/.test(handle) || handle === token) {
        close();
        return false;
      }
      // The form lifetime covers issuance only. The session must predate
      // enrollment and the push. Never issue another session from a tap.
      lifetime.removeEventListener("abort", close);
      secret = handle;
      session = Object.freeze({ userId, tenantId, generation, signal,
        async confirmDecision(input: string, request: AbortSignal) {
          if (!valid() || !enrolled || !signer) throw Error("Unavailable");
          try { return await signer(input, request); }
          catch {
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        },
        async confirmArtifact(input: string, request: AbortSignal) {
          if (!valid() || !enrolled || !artifactSigner) throw Error("Unavailable");
          try { return await artifactSigner(input, request); }
          catch {
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        },
        async confirmArtifactWords(input: string, request: AbortSignal) {
          if (!valid() || !enrolled || !wordsSigner) throw Error("Unavailable");
          try { return await wordsSigner(input, request); }
          catch {
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        },
        signsArtifactWords: () => valid() && enrolled && !!wordsSigner,
        async confirmOrdered(input: string, request: AbortSignal) {
          if (!valid() || !enrolled || !orderedSigner) throw Error("Unavailable");
          try { return await orderedSigner(input, request); }
          catch {
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        },
        async confirmStop(input: string, request: AbortSignal) {
          if (!valid() || !enrolled || !stopSigner) throw Error("Unavailable");
          try { return await stopSigner(input, request); }
          catch (e) {
            // A focus loss before the prompt is no refusal: the key and session stay.
            if (e instanceof StopNotAsked) throw e;
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        },
        async confirmWatch(input: string, request: AbortSignal) {
          if (!valid() || !enrolled || !watchSigner) throw Error("Unavailable");
          try { return await watchSigner(input, request); }
          catch (e) {
            if (e instanceof StopNotAsked) throw e;
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        },
        async confirmRelay(input: string, request: AbortSignal) {
          if (!valid() || !enrolled || !relaySigner) throw Error("Unavailable");
          try { return await relaySigner(input, request); }
          catch (e) {
            if (e instanceof StopNotAsked) throw e;
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        },
        async confirmInstallation(input: string, title: string, request: AbortSignal) {
          if (!valid() || !enrolled || !installationSigner) throw Error("Unavailable");
          try { return await installationSigner(input, title, request); }
          catch (e) {
            if (e instanceof StopNotAsked) throw e;
            if (session?.signal === signal) close();
            throw Error("Unavailable");
          }
        }, publicKey: () => valid() && enrolled ? credential?.publicKey ?? null : null, credential: () => valid() ? credential : null, enrolled: () => enrolled && valid(), active: valid, handle: () => valid() ? secret : null });
      notify();
      return true;
    } catch {
      close();
      return false;
    }
  }

  return {
    pairing(expected: PhoneSession, key: ProvisionedPhone) {
      if (session !== expected || !expected.active() || pairing || enrolled || key.signal.aborted ||
          expected.generation !== key.generation || expected.userId !== key.userId || expected.tenantId !== key.tenantId) return null;
      pairing = true;
      const binding = Object.freeze({ deviceId: key.deviceId, keyId: key.keyId, publicKey: key.publicKey });
      return enrollmentPort(expected, getOwner(), key, () => {
        if (session === expected && expected.active()) { signer = key.confirmDecision; artifactSigner = key.confirmArtifact; wordsSigner = key.confirmArtifactWords; orderedSigner = key.confirmOrdered; stopSigner = key.confirmStop; watchSigner = key.confirmWatch; relaySigner = key.confirmRelay; installationSigner = key.confirmInstallation; credential = binding; enrolled = true; notify(); }
      }, failed => {
        if (session !== expected) return;
        if (failed && expected.active()) failedGeneration = expected.generation;
        stop?.();
      }, push, () => {
        if (!session && getOwner().generation === expected.generation) {
          failedGeneration = expected.generation;
          notify();
        }
      });
    },
    failure: () => failedGeneration,
    pairingFailed: (generation: number) => failedGeneration === generation,
    start, end: () => stop?.(), read: () => session,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}
