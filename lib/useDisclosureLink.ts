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

  // Polling can replace the action without navigating away. Retire both
  // pending opens and detached callbacks, even if the old action returns.
  const context = useRef<string | null>(null);
  const updateLinkContext = useRef((next: string | null) => {
    const previous = context.current;
    context.current = next;
    if (previous !== null && previous !== next) setVisit(++latest.current);
  }).current;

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

  async function openWithRetry(label: string, open: () => Promise<boolean>, fallbackAddress?: string): Promise<void> {
    const previous = active.current;
    if (!current() || (previous?.pending && previous.visit === visit && previous.generation === generation)) return;
    const request = { visit, generation, pending: true };
    active.current = request;
    try {
      let opened = false;
      try {
        opened = await open();
      } catch {
        // A native URL handler can reject. Keep its error out of the alert.
      }
      if (opened || !current()) return;
      const message = t("common.linkFailed");
      Alert.alert(t(label), fallbackAddress ? message + "\n\n" + fallbackAddress : message, [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("common.retry"), onPress: () => {
          if (active.current === request) return openWithRetry(label, open, fallbackAddress);
        } },
      ]);
    } finally {
      request.pending = false;
    }
  }

  return {
    openWithRetry,
    updateLinkContext,
    openPrivacy: () => openWithRetry("consent.privacyLink", () => openExternalUrl("https://braavolabs.com/privacy")),
    openTerms: () => openWithRetry("register.terms", () => openExternalUrl("https://braavolabs.com/terms")),
    isCurrentVisit: current,
  };
}
