import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useT } from "./i18n";
import { openExternalUrl } from "./safeOpenUrl";
import { getAuthSessionSnapshot, useAppStore } from "./store";

/** The global consent modal lives outside the settings navigation stack. */
export function useDisclosureLink(navigation?: {
  isFocused(): boolean;
  addListener(event: "blur", listener: () => void): () => void;
}) {
  const t = useT();
  const generation = useAppStore(s => s.sessionGeneration);
  const [visit, setVisit] = useState(0);
  const latest = useRef(0);
  const mounted = useRef(false);
  const active = useRef<{ visit: number; generation: number; pending: boolean } | null>(null);

  useEffect(() => {
    mounted.current = true;
    const leave = () => setVisit(++latest.current);
    const unsubscribe = navigation
      ? navigation.addListener("blur", leave)
      : useAppStore.subscribe((state, previous) => {
          if (previous.consentSheetVisible && !state.consentSheetVisible) leave();
        });
    return () => { mounted.current = false; unsubscribe(); };
  }, [navigation]);

  const current = () => mounted.current && visit === latest.current &&
    getAuthSessionSnapshot().generation === generation &&
    (navigation ? navigation.isFocused() : useAppStore.getState().consentSheetVisible);

  async function openPolicy(page: "privacy" | "terms"): Promise<void> {
    const previous = active.current;
    if (!current() || (previous?.pending && previous.visit === visit && previous.generation === generation)) return;
    const request = { visit, generation, pending: true };
    active.current = request;
    try {
      const opened = await openExternalUrl(page === "terms" ? "https://braavolabs.com/terms" : "https://braavolabs.com/privacy");
      if (opened || !current()) return;
      Alert.alert(t(page === "terms" ? "register.terms" : "consent.privacyLink"), t("common.linkFailed"), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("common.retry"), onPress: () => {
          if (active.current === request) return openPolicy(page);
        } },
      ]);
    } finally {
      request.pending = false;
    }
  }

  return {
    openPrivacy: () => openPolicy("privacy"),
    openTerms: () => openPolicy("terms"),
    isCurrentVisit: current,
  };
}
