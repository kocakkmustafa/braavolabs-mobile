import { useEffect } from "react";
import { Alert } from "react-native";
import { RELAY_RECEIPTS } from "../lib/companion";
import { t } from "../lib/i18n";
import { openMessage } from "../lib/openMessage";
import { useAppStore } from "../lib/store";

/** Once after a start: a message still waited for its answer when the app was closed (lib/openMessage.ts). */
export function OpenMessageNotice() {
  // The person, not the bearer: a token that is renewed is the same session.
  const person = useAppStore(state => state.token ? JSON.stringify([state.user?.id ?? null, state.tenantId]) : null);
  useEffect(() => {
    if (!RELAY_RECEIPTS) return;
    if (!person) { openMessage.forget(); return; }
    let here = true;
    void openMessage.leftOpen().then(left => {
      if (!here || !left) return;
      openMessage.told();
      Alert.alert(t("companion.title"), t("companion.leftOpen"));
    });
    // Signed out, or another person: what is open belongs to the one before.
    return () => { here = false; openMessage.forget(); };
  }, [person]);
  return null;
}
