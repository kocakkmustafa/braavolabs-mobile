import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import type { MemoryChoice, MemoryCompany, MemoryReview } from "../lib/memoryConsent";
import type { OfferedRoles } from "../lib/memoryRoles";
import type { SavedSource } from "../lib/savedMemory";
import { Button } from "./Button";
import { EntryRoles } from "./EntryRoles";
import { between, ExactLine, ExactText } from "./ExactText";

export const MemoryReviewContext = createContext<MemoryReview | null>(null);

type Shown = NonNullable<ReturnType<MemoryReview["read"]>>["candidate"];

/** The page has just moved: a tap was perhaps meant for what stood there. */
const MOVED_MS = 800;

/** Stands where the roles will stand until the server says whether they can be chosen. The yes waits for it. */
function RolesAsked({ onView }: { onView: (open: boolean) => void }) {
  const { colors } = useTheme();
  const t = useT();
  const tell = useRef(onView);
  useEffect(() => {
    tell.current(true);
    return () => tell.current(false);
  }, []);
  return <Text style={{ color: colors.textSecondary }}>{t("common.loading")}</Text>;
}

export function MemoryConsent({ company, roles, confirm, onDismiss }: {
  company: MemoryCompany;
  /** The entry whose agent roles can be chosen here, or whether they can is not known yet. */
  roles?: { source: SavedSource; port: NonNullable<OfferedRoles>; id: string };
  confirm?: (choice: MemoryChoice) => void;
  onDismiss?: () => void;
}) {
  const review = useContext(MemoryReviewContext);
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const generation = useAppStore(s => s.sessionGeneration);
  const [selection, setSelection] = useState<{ key: symbol; choice: MemoryChoice } | null>(null);
  const [dismissed, dismiss] = useState<symbol | null>(null);
  const live = useRef<{ review: MemoryReview; choice: MemoryChoice | null; candidate: Shown; choosing?: boolean; open?: boolean; movedAt?: number } | null>(null);
  // The review whose time ran out while a choice of roles was open.
  const [ranOut, setRanOut] = useState<symbol | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** `asked`: nothing can be chosen yet, so no choice of anybody is open. */
  const rolesView = (open: boolean, asked = false) => {
    if (live.current) Object.assign(live.current, { choosing: open, open: open && !asked, movedAt: performance.now() });
    setChoosing(open);
  };
  useLayoutEffect(() => {
    setSelection(null);
    if (!review) return;
    const close = () => {
      review.cancel();
      live.current = null;
      setSelection(null);
      dismiss(review.key);
      onDismiss?.();
    };
    const state = review.read(getAuthSessionSnapshot(), company);
    if (!state || !navigation.isFocused() || AppState.currentState !== "active") {
      close();
      return;
    }
    live.current = { review, choice: null, candidate: state.candidate };
    const off = navigation.addListener("blur", close);
    const background = AppState.addEventListener("change", status => { if (status !== "active") close(); });
    // The time ends the yes and the no. An open choice of roles stays, and the entry with it.
    const timer = setTimeout(() => {
      if (!live.current?.open) return close();
      review.cancel();
      live.current.choice = null;
      setSelection(null);
      setRanOut(review.key);
    }, state.remaining);
    review.signal.addEventListener("abort", close);
    return () => {
      live.current = null;
      clearTimeout(timer);
      off();
      background.remove();
      review.signal.removeEventListener("abort", close);
    };
  }, [review, company, generation, navigation, onDismiss]);

  const current = review?.read(getAuthSessionSnapshot(), company);
  // The page can be drawn after the time and before its timer.
  const over = !!review && (ranOut === review.key || (!current && live.current?.review === review && !!live.current.open));
  const candidate = current?.candidate ?? (over && live.current?.review === review ? live.current.candidate : null);
  if (!review || !candidate || dismissed === review.key) return null;
  const selected = selection?.key === review.key ? selection.choice : null;
  const drop = () => {
    review.cancel();
    live.current = null;
    setSelection(null);
    dismiss(review.key);
    onDismiss?.();
  };
  const choose = (choice: MemoryChoice | null) => {
    if (live.current?.review !== review || !navigation.isFocused() || AppState.currentState !== "active" ||
        !review.read(getAuthSessionSnapshot(), company)) return;
    if (choice === null) {
      drop();
    } else {
      live.current.choice = choice;
      setSelection({ key: review.key, choice });
    }
  };
  // A yes while a choice is open would give the entry to the roles of before, not to the ones on the screen.
  const wait = choosing && selected === "APPROVE";
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: 16, gap: 12, marginBottom: 16 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontWeight: "600" }}>{t("memory.scope")}</Text>
      <ExactLine parts={between([candidate.companyName, candidate.companyId], " · ")} style={{ color: colors.textSecondary }} />
      <ExactText text={candidate.content} style={{ fontSize: 16, lineHeight: 24 }} />
      {/* The roles stand before the yes, so that an entry never goes to a role it is not meant for. */}
      {confirm ? roles && (roles.port === "asked" ? <RolesAsked onView={open => rolesView(open, true)} /> : <>
        <EntryRoles key={roles.id} source={roles.source} port={roles.port} id={roles.id} onView={rolesView} />
        {choosing && !over && <Text style={{ color: colors.textSecondary }}>{t("memory.rolesFirst")}</Text>}
      </>) : <Text style={{ color: colors.textSecondary }}>{t("memory.localOnly")}</Text>}
      {!over && <View accessibilityRole="radiogroup">
        {(["APPROVE", "REJECT"] as const).map(choice => (
          <Pressable key={choice} accessibilityRole="radio" accessibilityState={{ checked: selected === choice }}
            onPress={() => choose(choice)} style={{ minHeight: 48, justifyContent: "center" }}>
            <Text style={{ color: colors.textPrimary }}>
              {selected === choice ? "◉ " : "○ "}{t(choice === "APPROVE" ? "memory.allow" : "memory.decline")}
            </Text>
          </Pressable>
        ))}
      </View>}
      <Button variant="ghost" onPress={over ? drop : () => choose(null)}>{t("common.cancel")}</Button>
      {!over && confirm && selected && <Button disabled={wait} onPress={() => {
        if ((selected === "APPROVE" && live.current?.choosing) || performance.now() - (live.current?.movedAt ?? -MOVED_MS) < MOVED_MS) return;
        if (live.current?.review !== review || live.current.choice !== selected ||
            !navigation.isFocused() || AppState.currentState !== "active" ||
            !review.read(getAuthSessionSnapshot(), company)) return;
        live.current = null;
        confirm(selected);
      }}>{t("memory.confirmEdit")} · {t(selected === "APPROVE" ? "memory.allow" : "memory.decline")}</Button>}
      {over && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>{t("memory.reviewRanOut")}</Text>}
    </View>
  );
}
