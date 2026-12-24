import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";

// No enrollment until independent key provisioning and origin delegation exist.
// The same build switch puts the native phone key into the app (app.config.js).
export const PAIRING_INTAKE = process.env.EXPO_PUBLIC_PAIRING_INTAKE === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

type Identity = { tenantId: string; userId: string; deviceId: string; keyId: string };
type Review = (card: { confirm(): void; cancel(): void }) => void;
type Consume = (qrText: string, input: string) => void;
type Visit = {
  identity: Identity;
  current: () => boolean;
  review: Review;
  consume: Consume;
  started: number;
  pending: boolean;
  qrText?: string;
  input?: string;
};

export function decodePairing(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = /^(?:braavolabs:\/\/pair\/v1#|BRAAVO-PAIR\|1\|)([0-9a-f]{64})$/.exec(raw);
  return match ? "BRAAVO-PAIR|1|" + match[1] : null;
}

// Only an already-open authenticated pairing view may arm this receiver.
// The local window limits retention. The server owns expiry and single use.
export function createPairingIntake(enabled: boolean, now = Date.now) {
  let visit: Visit | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function retire(candidate: Visit) {
    candidate.qrText = undefined;
    candidate.input = undefined;
    if (visit === candidate) {
      clearTimeout(timer);
      visit = undefined;
    }
  }

  function valid(candidate: Visit) {
    const age = now() - candidate.started;
    if (visit === candidate && age >= 0 && age < 120_000 && candidate.current()) return true;
    retire(candidate);
    return false;
  }

  // Do not capture the incoming URL, digest or QR in a retained UI closure.
  function card(candidate: Visit) {
    return {
      cancel: () => retire(candidate),
      confirm() {
        if (!valid(candidate) || !candidate.qrText || !candidate.input) return;
        const { qrText, input } = candidate;
        retire(candidate);
        candidate.consume(qrText, input);
      },
    };
  }

  return {
    arm(identity: Identity, current: () => boolean, review: Review, consume: Consume) {
      if (visit) retire(visit);
      const { tenantId, userId, deviceId, keyId } = identity;
      if (!enabled || !current() || ![tenantId, userId, deviceId, keyId].every(
        id => typeof id === "string" && /^[A-Za-z0-9_:-]{1,200}$/.test(id),
      )) return () => {};
      const candidate: Visit = { identity: { tenantId, userId, deviceId, keyId }, current, review, consume, started: now(), pending: false };
      visit = candidate;
      timer = setTimeout(() => retire(candidate), 120_000);
      return () => retire(candidate);
    },
    async receive(raw: unknown) {
      const candidate = visit;
      if (!candidate || candidate.pending || !valid(candidate)) return;
      const qrText = decodePairing(raw);
      if (!qrText) return;
      candidate.pending = true;
      try {
        const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, qrText);
        if (!valid(candidate) || !/^[0-9a-f]{64}$/.test(digest)) return retire(candidate);
        const { tenantId, userId, deviceId, keyId } = candidate.identity;
        candidate.qrText = qrText;
        candidate.input = JSON.stringify(["braavo.device-pairing", 1, "ES256", tenantId, userId, digest, deviceId, keyId, true]);
        candidate.review(card(candidate));
      } catch {
        retire(candidate);
      }
    },
  };
}

export const pairingIntake = createPairingIntake(PAIRING_INTAKE);
