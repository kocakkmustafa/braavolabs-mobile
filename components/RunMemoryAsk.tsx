import { useEffect, useReducer, useRef, useState } from "react";
import { Pressable, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { announceCommand } from "../lib/announceCommand";
import { api, SessionChangedError, type RunDetail } from "../lib/api";
import { getLocale, useT } from "../lib/i18n";
import { failedNow, meaning, MemoryAsk, type AskName, type MemoryAskPort, type Question } from "../lib/memoryAsk";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { useFocusPoll } from "../lib/useFocusPoll";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";

function connect(): MemoryAskPort {
  const owner = getAuthSessionSnapshot();
  const as = <T,>(send: (token: string) => Promise<T>) => {
    const { token } = getAuthSessionSnapshot();
    return token && isAuthSessionCurrent(owner) ? send(token) : Promise.reject(new SessionChangedError());
  };
  return {
    options: (companyId, runId) => as(token => api.memoryOptions(token, companyId, runId)),
    consent: body => as(token => api.captureConsent(token, body)),
  };
}

/**
 * SOH-06: "May this run remember something?", the last thing on the run screen. The server names the questions; without one
 * nothing is drawn. The section comes and goes by itself, so it stands under everything else and never gets shorter: no
 * button of the screen moves because of it. `RunMemoryHint` at the top says that it is there.
 */
export function RunMemoryAsk({ run, onPlace }: { run: RunDetail; /** Where the section begins; null: nothing to answer. */ onPlace: (y: number | null) => void }) {
  const { colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const t = useT();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [asks, setAsks] = useState<MemoryAsk | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const [room, setRoom] = useState({ of: "", height: 0 });
  const { id } = run;
  useEffect(() => {
    const own = new MemoryAsk(connect(), id, redraw);
    setAsks(own);
    return () => own.close();
  }, [id]);
  useEffect(() => { asks?.update(run); }, [asks, run]);
  useFocusPoll(() => asks?.look(), { intervalMs: 15_000, enabled: asks !== null });

  const open = !!asks?.ready && asks.questions.length > 0;
  const title = t("memoryAsk.title");
  useEffect(() => { onPlace(open ? top : null); }, [open, top, onPlace]);
  useEffect(() => { if (open) announceCommand(title); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPlace(null), [onPlace]);
  if (!asks?.ready) return null;

  const of = `${width} ${fontScale}`;
  const placed = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    asks.moved();
    setTop(layout.y);
    setRoom(before => before.of === of && before.height >= layout.height ? before : { of, height: layout.height });
  };
  return (
    <View testID="run-memory-ask" onLayout={placed} style={{ marginTop: 12, minHeight: room.of === of ? room.height : 0 }}>
      <GlassCard style={{ flexGrow: 1, gap: 14 }}>
        <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14, lineHeight: 20 }}>{title}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{t(open ? "memoryAsk.help" : "memoryAsk.over")}</Text>
        {asks.questions.map(question => (
          <Row key={question.ask.name} question={question} onMove={() => asks.moved()} onPress={name => void asks.press(name)} />
        ))}
        {/* Under the questions: it comes by itself. */}
        {open && asks.refused ? <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{t("memoryAsk.refused")}</Text> : null}
      </GlassCard>
    </View>
  );
}

function Row({ question, onMove, onPress }: { question: Question; onMove: () => void; onPress: (name: AskName) => void }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const t = useT();
  const { ask: { name }, seen, busy } = question;
  const what = t(`memoryAsk.what.${name}`);
  const does = meaning(question);
  const label = t(does === "retry" ? "common.retry" : `memoryAsk.${does}`);
  const failed = failedNow(question);
  const state = seen?.state === "ACCEPT" ? t("memoryAsk.until", { time: new Date(seen.expiresAtMs).toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" }) })
    : seen?.state === "USED" ? t("memoryAsk.used") : seen?.state === "EXPIRED" ? t("memoryAsk.expired") : "";
  // Both stand there: a choice that did not go through, and what became of the entry instead.
  const wrong = failed ? t("memoryAsk.failed") : "";
  const said = [state, wrong].filter(Boolean).join(" ");
  // What was there when the row came up is on the page to read; what happens afterwards is said.
  const before = useRef(said);
  useEffect(() => {
    if (said && said !== before.current) announceCommand(`${what}. ${said}`);
    before.current = said;
  }, [said, what]);
  return (
    <View onLayout={onMove} style={{ gap: 6 }}>
      <Text style={{ color: colors.textPrimary, fontSize: 14, lineHeight: 20 }}>{what}</Text>
      <Button variant="ghost" disabled={busy} accessibilityLabel={`${label}: ${what}`} onPress={() => onPress(name)}
        style={{ backgroundColor: colors.surfaceVariant }}>{label}</Button>
      {/* Both lines keep their place, so that the next question stays where it is. */}
      <View style={{ minHeight: 36 * fontScale }}>
        {state ? <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{state}</Text> : null}
        {wrong ? <Text style={{ color: colors.danger, fontSize: 12, lineHeight: 18 }}>{wrong}</Text> : null}
      </View>
    </View>
  );
}

/**
 * Says at the top that something is asked at the end of the page, and goes there. It always has its place, also while nothing
 * is asked, so that nothing moves when it comes.
 */
export function RunMemoryHint({ shown, onPress }: { shown: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <Pressable cssInterop={false} onPress={onPress} disabled={!shown} accessibilityRole="button" accessible={shown}
      accessibilityElementsHidden={!shown} importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={{ minHeight: 48, justifyContent: "center", opacity: shown ? 1 : 0 }}>
      <Text maxFontSizeMultiplier={1.5} style={{ color: colors.text2, fontFamily: "Inter_600SemiBold", fontSize: 13, lineHeight: 19, textDecorationLine: "underline" }}>{t("memoryAsk.title")}</Text>
    </Pressable>
  );
}
