import { useCallback, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { openMemoryApi } from "../lib/memoryApi";
import type { SavedSource } from "../lib/savedMemory";
import { SavedMemory, SavedSourceContext } from "./SavedMemory";

// Reacquire authority on every visit. No production preview clock is wired.
export function MemoryApiPanel({ companyId }: { companyId: string }) {
  const generation = useAppStore(s => s.sessionGeneration);
  const [source, setSource] = useState<SavedSource | null>(null);
  useFocusEffect(useCallback(() => {
    let visit: AbortController | undefined;
    function stop() {
      visit?.abort();
      visit = undefined;
      setSource(null);
    }
    function start() {
      stop();
      const owner = getAuthSessionSnapshot();
      if (!owner.token || owner.generation !== generation) return;
      const current = visit = new AbortController();
      void openMemoryApi({ companyId, session: getAuthSessionSnapshot, lifetime: current.signal })
        .then(api => {
          if (current !== visit || api.source.signal.aborted || api.source.generation !== generation) {
            api.retire();
            return;
          }
          api.source.signal.addEventListener("abort", () => { if (current === visit) setSource(null); });
          setSource(api.source);
        })
        .catch(() => { if (current === visit) stop(); });
    }
    // A token rotation can reflect a demotion without a generation change.
    // Retire synchronously, including while the membership read is pending.
    const unsubscribe = useAppStore.subscribe((next, previous) => {
      if (next.token === previous.token && next.sessionGeneration === previous.sessionGeneration &&
          next.user?.id === previous.user?.id && next.tenantId === previous.tenantId) return;
      if (AppState.currentState === "active") start();
      else stop();
    });
    if (AppState.currentState === "active") start();
    const sub = AppState.addEventListener("change", state => state === "active" ? start() : stop());
    return () => { unsubscribe(); sub.remove(); stop(); };
  }, [companyId, generation]));
  if (!source || source.signal.aborted || source.companyId !== companyId || source.generation !== generation) return null;
  return (
    <SavedSourceContext.Provider value={source}>
      <SavedMemory companyId={companyId} />
    </SavedSourceContext.Provider>
  );
}
