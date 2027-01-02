import { useSyncExternalStore } from "react";
import { NativeModules } from "react-native";
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from "expo-crypto";
import { API_BASE, setCallerSigner } from "../lib/api";
import { setBeforeLogout } from "../lib/notifications";
import { phoneProofEnabled } from "../lib/callerStatement";
import { createPhoneInstallation } from "../lib/phoneInstallation";
import { setHeldPhoneKey } from "../lib/phoneProofCopy";
import { secureStorage } from "../lib/secureStorage";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";

/** Whether this build uses the lasting key at all: to prove requests, for sealed sessions, or both. */
export const phoneKeyEnabled = () => phoneProofEnabled() || (process.env.EXPO_PUBLIC_SEALED_RELAY === "1" && process.env.EXPO_PUBLIC_MOCK !== "1");

/**
 * EK1-06, ONY-15: this phone's lasting key. Null while both EXPO_PUBLIC_PHONE_PROOF and EXPO_PUBLIC_SEALED_RELAY are off;
 * then nothing here runs and every request is as before. With sealed sessions alone no request carries a proof.
 */
export const phoneInstallation = !phoneKeyEnabled() ? null : createPhoneInstallation({
  api: API_BASE, bridge: NativeModules.BraavoInstallationKey, storage: secureStorage, owner: getAuthSessionSnapshot,
  ready: new Promise<void>(done => {
    if (useAppStore.getState().hydrated) return done();
    const stop = useAppStore.subscribe(s => { if (s.hydrated) { stop(); done(); } });
  }),
  subscribe: fn => useAppStore.subscribe(fn),
  sha256: text => digestStringAsync(CryptoDigestAlgorithm.SHA256, text),
  uuid: () => randomUUID().toLowerCase(),
});
if (phoneInstallation) {
  setHeldPhoneKey(phoneInstallation.held);
  if (phoneProofEnabled()) setCallerSigner(phoneInstallation.sign, phoneInstallation.refusedProof);
  setBeforeLogout(phoneInstallation.signOut);
}

/** This phone's key for a sealed session, or null. */
export const relayKey = () => phoneInstallation?.relayKey() ?? Promise.resolve(null);

/** What the server says about that key. One it does not count can be connected again in Settings. */
export const relayKeyCounted = (kid: string, yes: boolean) => phoneInstallation?.counted(kid.split(".")[1], yes);

const none = () => null;
const never = () => () => {};
/** The installation this phone can prove itself with now, or null. */
export function useOwnInstallation(): string | null {
  return useSyncExternalStore(phoneInstallation?.subscribe ?? never, phoneInstallation?.current ?? none, none);
}
/** The key this phone holds in this login, also after a refused proof. A change means: look at the sealed session again. */
export function useHeldInstallation(): string | null {
  return useSyncExternalStore(phoneInstallation?.subscribe ?? never, phoneInstallation?.held ?? none, none);
}
