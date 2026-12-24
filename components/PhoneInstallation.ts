import { useSyncExternalStore } from "react";
import { NativeModules } from "react-native";
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from "expo-crypto";
import { API_BASE, setCallerSigner } from "../lib/api";
import { setBeforeLogout } from "../lib/notifications";
import { phoneProofEnabled } from "../lib/callerStatement";
import { createPhoneInstallation } from "../lib/phoneInstallation";
import { secureStorage } from "../lib/secureStorage";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";

/** EK1-06: null while EXPO_PUBLIC_PHONE_PROOF is off; then nothing here runs and every request is as before. */
export const phoneInstallation = !phoneProofEnabled() ? null : createPhoneInstallation({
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
  setCallerSigner(phoneInstallation.sign, phoneInstallation.refusedProof);
  setBeforeLogout(phoneInstallation.signOut);
}

const none = () => null;
const never = () => () => {};
/** The installation this phone can prove itself with now, or null. */
export function useOwnInstallation(): string | null {
  return useSyncExternalStore(phoneInstallation?.subscribe ?? never, phoneInstallation?.current ?? none, none);
}
