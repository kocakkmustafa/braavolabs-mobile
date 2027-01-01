import { useCallback, useState, useMemo, useRef } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { openMemoryApi, type MemoryApi } from "../lib/memoryApi";
import { MEMORY_CONSENT_PREVIEW } from "../lib/memoryConsent";
import type { OfferedRoles } from "../lib/memoryRoles";
import { MemoryCandidates } from "./MemoryCandidates";
import { SavedMemory, SavedSourceContext } from "./SavedMemory";

// Reacquire authority on every visit.
export function MemoryApiPanel({ companyId, companyName }: { companyId: string; companyName: string }) {
  const generation = useAppStore(s => s.sessionGeneration);
  const company = useMemo(() => ({ id: companyId, name: companyName }), [companyId, companyName]);
  const serial = useRef(0);
  const [bound, bind] = useState<{ api: MemoryApi; key: number; roles: OfferedRoles } | null>(null);
  useFocusEffect(useCallback(() => {
    let visit: AbortController | undefined;
    function stop() {
      visit?.abort();
      visit = undefined;
      bind(null);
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
          api.source.signal.addEventListener("abort", () => { if (current === visit) bind(null); });
          bind({ api, key: ++serial.current, roles: api.roles && "asked" });
          void api.roles?.then(roles => { if (current === visit) bind(now => now && { ...now, roles }); });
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
  const source = bound?.api.source;
  if (!bound || !source || source.signal.aborted || source.companyId !== companyId || source.generation !== generation) return null;
  return (
    <SavedSourceContext.Provider key={bound.key} value={source}>
      {MEMORY_CONSENT_PREVIEW && bound.api.candidates &&
        <MemoryCandidates key={JSON.stringify([companyId, companyName])} company={company} source={source} roles={bound.roles} load={bound.api.candidates} />}
      <SavedMemory companyId={companyId} roles={bound.roles} />
    </SavedSourceContext.Provider>
  );
}
