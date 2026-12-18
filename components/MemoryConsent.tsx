import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import type { MemoryChoice, MemoryCompany, MemoryReview } from "../lib/memoryConsent";
import { Button } from "./Button";

// Intentionally unprovided pending an authorized preview source.
export const MemoryReviewContext = createContext<MemoryReview | null>(null);

export function MemoryConsent({ company }: { company: MemoryCompany }) {
  const review = useContext(MemoryReviewContext);
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const generation = useAppStore(s => s.sessionGeneration);
  const [selection, setSelection] = useState<{ key: symbol; choice: MemoryChoice } | null>(null);
  const [dismissed, dismiss] = useState<symbol | null>(null);
  const live = useRef<MemoryReview | null>(null);
  useLayoutEffect(() => {
    setSelection(null);
    if (!review) return;
    const close = () => {
      review.cancel();
      live.current = null;
      setSelection(null);
      dismiss(review.key);
    };
    const state = review.read(getAuthSessionSnapshot(), company);
    if (!state || !navigation.isFocused() || AppState.currentState !== "active") {
      close();
      return;
    }
    live.current = review;
    const off = navigation.addListener("blur", close);
    const background = AppState.addEventListener("change", status => { if (status !== "active") close(); });
    const timer = setTimeout(close, state.remaining);
    review.signal.addEventListener("abort", close);
    return () => {
      live.current = null;
      clearTimeout(timer);
      off();
      background.remove();
      review.signal.removeEventListener("abort", close);
    };
  }, [review, company, generation, navigation]);

  const current = review?.read(getAuthSessionSnapshot(), company);
  if (!review || !current || dismissed === review.key) return null;
  const { candidate } = current;
  const selected = selection?.key === review.key ? selection.choice : null;
  const choose = (choice: MemoryChoice | null) => {
    if (live.current !== review || !navigation.isFocused() || AppState.currentState !== "active" ||
        !review.read(getAuthSessionSnapshot(), company)) return;
    if (choice === null) {
      review.cancel();
      setSelection(null);
      dismiss(review.key);
    } else {
      setSelection({ key: review.key, choice });
    }
  };
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: 16, gap: 12, marginBottom: 16 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontWeight: "600" }}>{t("memory.scope")}</Text>
      <Text style={{ color: colors.textSecondary }}>{candidate.companyName} · {candidate.companyId}</Text>
      <Text style={{ color: colors.textPrimary, fontSize: 16, lineHeight: 24 }}>{candidate.content}</Text>
      <Text style={{ color: colors.textSecondary }}>{t("memory.localOnly")}</Text>
      <View accessibilityRole="radiogroup">
        {(["APPROVE", "REJECT"] as const).map(choice => (
          <Pressable key={choice} accessibilityRole="radio" accessibilityState={{ checked: selected === choice }}
            onPress={() => choose(choice)} style={{ minHeight: 48, justifyContent: "center" }}>
            <Text style={{ color: colors.textPrimary }}>
              {selected === choice ? "◉ " : "○ "}{t(choice === "APPROVE" ? "memory.allow" : "memory.decline")}
            </Text>
          </Pressable>
        ))}
      </View>
      <Button variant="ghost" onPress={() => choose(null)}>{t("common.cancel")}</Button>
    </View>
  );
}
