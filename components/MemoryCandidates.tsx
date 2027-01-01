import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import type { MemoryApi } from "../lib/memoryApi";
import type { MemoryCompany } from "../lib/memoryConsent";
import type { OfferedRoles } from "../lib/memoryRoles";
import type { SavedSource } from "../lib/savedMemory";
import { Button } from "./Button";
import { MemoryConsent, MemoryReviewContext } from "./MemoryConsent";

type Load = NonNullable<MemoryApi["candidates"]>;
type Page = Awaited<ReturnType<Load>>;
type Preview = Awaited<ReturnType<Page["items"][number]["open"]>>;
type State = "idle" | "busy" | "failed" | Page | Preview;

export function MemoryCandidates({ company, source, roles, load }: { company: MemoryCompany; source: SavedSource; roles?: OfferedRoles; load: Load }) {
  const t = useT();
  const { colors } = useTheme();
  const [state, set] = useState<State>("idle");
  // Parent remounts on authority, company ID or display name change.
  const active = useRef<State | symbol | null>(null);
  const dismiss = useCallback(() => {
    active.current = "idle";
    set("idle");
  }, []);
  useLayoutEffect(() => {
    active.current = "idle";
    return () => {
      const previous = active.current;
      active.current = null;
      if (previous && typeof previous === "object" && "review" in previous) previous.review.cancel();
    };
  }, []);

  async function run(operation: () => Promise<Page | Preview | void>) {
    if (active.current !== state) return;
    const ticket = Symbol();
    active.current = ticket;
    set("busy");
    try {
      const result = await operation();
      if (ticket !== active.current) return;
      set(active.current = result ?? "idle");
    } catch {
      if (ticket === active.current) set(active.current = "failed");
    }
  }

  const label = { color: colors.textPrimary };
  if (state === "busy") return <Text style={label}>{t("common.loading")}</Text>;
  if (typeof state === "string") return (
    <View>
      {state === "failed" && <Text role="alert" style={label}>{t("common.error")}</Text>}
      <Button variant="ghost" onPress={() => void run(() => load(company))}>{t("memory.candidates")}</Button>
    </View>
  );
  if ("review" in state) return (
    <MemoryReviewContext.Provider value={state.review}>
      <MemoryConsent company={company} roles={roles && { source, port: roles, id: state.id }} onDismiss={dismiss} confirm={choice => void run(() => state.confirm(choice))} />
    </MemoryReviewContext.Provider>
  );
  const next = state.next;
  return (
    <View>
      <Text accessibilityRole="header" style={label}>{t("memory.candidates")}</Text>
      {!state.items.length && <Text style={label}>{t("memory.noPending")}</Text>}
      {state.items.map(item => (
        <Button key={item.id} variant="ghost" onPress={() => void run(item.open)}>{item.id}</Button>
      ))}
      {next && <Button onPress={() => void run(next)}>{t("memory.next")}</Button>}
      <Button variant="ghost" onPress={dismiss}>{t("common.cancel")}</Button>
    </View>
  );
}
