import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { api, ApiError } from "../lib/api";
import { askCompanies, type AskCompany, type AskCompanyNote } from "../lib/askCompany";
import { AskSelectionUnsupportedError } from "../lib/askSelection";
import { useT } from "../lib/i18n";
import { useKeyboardOpen } from "../lib/useKeyboardOpen";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";

/**
 * MAL-08: which company a question is for (flag EXPO_PUBLIC_ASK_COMPANY). A change applies at once; the screen then
 * goes back to the automatic model, because the choices are those of the company. A company is taken only after the
 * server has answered for it, so a server that would ignore it never looks bound. `note`: the last question was refused
 * by the company's limit (the way to raise it is offered; that screen has its own approval), or the company was let go
 * because it is gone or the server does not tie questions to a company any more.
 */
export function AskCompanyPicker({ token, company, busy, note, onChange, onRaise, onPending, onReturn }: {
  token: string; company: AskCompany | null; busy: boolean; note: AskCompanyNote; onChange: (company: AskCompany | null) => void;
  /** The person goes to raise the limit: the note was about the question before it. */
  onRaise: () => void;
  /** A company was picked and the server has not answered for it yet: a question now would go to another scope. */
  onPending: (pending: boolean) => void;
  /** The chat is in front again, perhaps after a raise: what the company may use can have changed. */
  onReturn: () => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Beside an open keyboard the room belongs to the text box: the list and the notes wait until it is closed.
  const keyboard = useKeyboardOpen();
  const [list, setList] = useState<AskCompany[] | "loading" | "error">("loading");
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  const reads = useRef(0);
  const pending = useRef(onPending);
  pending.current = onPending;
  useEffect(() => { alive.current = true; return () => { alive.current = false; pending.current(false); }; }, []);
  const returned = useRef(onReturn);
  returned.current = onReturn;
  const shown = useRef(false);
  const focused = useRef(false);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    if (shown.current) returned.current();
    shown.current = true;
    return () => { focused.current = false; };
  }, []));
  // What is said here must be seen, before the next question goes out: the keyboard makes room, on this screen only.
  useEffect(() => { if ((problem || note) && focused.current) Keyboard.dismiss(); }, [problem, note]);
  // A note is newer than a list left open: it takes its place.
  useEffect(() => { if (note) { setProblem(null); setOpen(false); } }, [note]);
  const load = async () => {
    const mine = ++reads.current;
    setList("loading");
    const next = await api.listCompanies(token).then(askCompanies, () => "error" as const);
    if (alive.current && reads.current === mine) setList(next);
  };
  const pick = async (value: AskCompany | null) => {
    setProblem(null);
    if (value === null) { reads.current += 1; onPending(false); setOpen(false); if (company) onChange(null); return; }
    const mine = ++reads.current;
    const before = list;
    setList("loading");
    onPending(true);
    try {
      await api.askModelOptions(token, { companyId: value.id });
      if (!alive.current || reads.current !== mine) return;
      onPending(false);
      setOpen(false);
      if (company?.id !== value.id) onChange(value);
    } catch (err) {
      if (!alive.current || reads.current !== mine) return;
      onPending(false);
      setList(before);
      setProblem(err instanceof AskSelectionUnsupportedError ? "askCompany.unsupported"
        : err instanceof ApiError && err.status === 404 ? "askCompany.gone" : "common.error");
    }
  };
  const label = company?.name ?? t("askCompany.none");
  const row = (key: string, name: string, checked: boolean, value: AskCompany | null) => (
    <Pressable
      key={key} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked, disabled: busy }} disabled={busy}
      onPress={() => void pick(value)}
      style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 12 }}
    >
      <Text style={{ color: checked ? colors.primary : colors.textPrimary, fontSize: 14 }}>{`${checked ? "●" : "○"}  ${name}`}</Text>
    </Pressable>
  );
  return (
    <View style={{ paddingHorizontal: 18, paddingBottom: 6, gap: 6 }}>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${t("askCompany.label")}: ${label}`}
        accessibilityState={{ expanded: open && !keyboard, disabled: busy }} disabled={busy}
        onPress={() => { Keyboard.dismiss(); if (open && keyboard) return; setProblem(null); setOpen(!open); if (open) { reads.current += 1; onPending(false); } else void load(); }}
        style={{ minHeight: 44, justifyContent: "center", opacity: busy ? 0.5 : 1 }}
      >
        <Text style={{ color: colors.textMuted, fontFamily: "Inter_400Regular", fontSize: 12 }}>{t("askCompany.label")}</Text>
        <Text numberOfLines={2} style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{label}</Text>
      </Pressable>
      {open && keyboard && list === "loading" ? <Text style={{ color: colors.textMuted }}>{t("common.loading")}</Text> : null}
      {open && !keyboard ? (
        <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {row("none", t("askCompany.none"), company === null, null)}
          {list === "loading" ? <Text style={{ color: colors.textMuted, padding: 12 }}>{t("common.loading")}</Text> : null}
          {list === "error" ? <Text accessibilityRole="alert" style={{ color: colors.warning, padding: 12 }}>{t("askCompany.loadFailed")}</Text> : null}
          {list === "error" ? <Button variant="ghost" onPress={() => void load()}>{t("common.retry")}</Button> : null}
          {Array.isArray(list) ? list.map(c => row(c.id, c.name, company?.id === c.id, c)) : null}
          {problem ? <Text accessibilityRole="alert" style={{ color: colors.warning, padding: 12 }}>{t(problem)}</Text> : null}
        </ScrollView>
      ) : null}
      {(note === "gone" || note === "unsupported") && !open && !keyboard ? <Text accessibilityRole="alert" style={{ color: colors.warning, fontSize: 12, lineHeight: 18 }}>{t(`askCompany.${note}`)}</Text> : null}
      {company && note === "limit" && !keyboard ? (
        <View style={{ gap: 6 }}>
          <Text accessibilityRole="alert" style={{ color: colors.warning, fontSize: 12, lineHeight: 18 }}>{t("askCompany.limitReached", { company: company.name })}</Text>
          <Button variant="ghost" onPress={() => { onRaise(); router.push(`/companies/${encodeURIComponent(company.id)}`); }}>{t("launch.raiseAction")}</Button>
        </View>
      ) : null}
    </View>
  );
}
