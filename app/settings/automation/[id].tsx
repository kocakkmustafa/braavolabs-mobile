import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { BackHeader } from "../../../components/BackHeader";
import { Button } from "../../../components/Button";
import { ExactText } from "../../../components/ExactText";
import { GlassCard } from "../../../components/GlassCard";
import { MeshBackground } from "../../../components/MeshBackground";
import { announceCommand } from "../../../lib/announceCommand";
import { checkReason, externalAutomationEnabled, fetchConnections, REASON_MAX, type ExternalConnectionRow } from "../../../lib/externalAutomation";
import { externalCopy } from "../../../lib/externalAutomationCopy";
import {
  acceptedAnswer, askReview, controlKey, controlResult, fetchFlows, fetchHistory, flowActions, leaveControl, readControl,
  sendControl, useControl, writeControl, type ControlPhase, type ControlResult, type Flow, type HistoryRow, type PersonAction,
  type RunStatus, type Wanted,
} from "../../../lib/externalControl";
import { controlCopy, type ControlCopyKey } from "../../../lib/externalControlCopy";
import { formatDate, useT } from "../../../lib/i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../../lib/store";
import { useKeptText } from "../../../lib/useKeptText";
import { radii } from "../../../lib/theme";
import { useRevealAboveKeyboard } from "../../../lib/useRevealAboveKeyboard";
import { verifyOwner } from "../../../lib/useTabApprovalDecision";
import { useTheme } from "../../../lib/useTheme";

const WORDS: Record<PersonAction, { verb: ControlCopyKey; ask: ControlCopyKey; effect: ControlCopyKey; make?: ControlCopyKey }> = {
  TRIGGER: { verb: "trigger", ask: "askTrigger", effect: "effectTrigger" },
  PAUSE: { verb: "pause", ask: "askPause", effect: "effectPause", make: "makePause" },
  RESUME: { verb: "resume", ask: "askResume", effect: "effectResume", make: "makeResume" },
  RETRY: { verb: "retry", ask: "askRetry", effect: "effectRetry", make: "makeRetry" },
  STOP: { verb: "stop", ask: "askStop", effect: "effectStop" },
};
const STATUS: Record<RunStatus, string> = {
  PENDING: "status.pending", RUNNING: "status.running", COMPLETED: "status.completed", FAILED: "status.failed", CANCELLED: "status.cancelled",
};
const at = (date: string) => formatDate(date, { ...(new Date(date).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }), day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
type Part<T> = T | "loading" | "error";

/** MOB-14: one connected automation: its flows, its run history, and what this person may do with them now. */
export default function AutomationScreen() {
  const generation = useAppStore(s => s.sessionGeneration);
  const { id } = useLocalSearchParams<{ id: string }>();
  if (!externalAutomationEnabled() || typeof id !== "string") return <Redirect href="/settings" />;
  return <Automation key={`${generation}:${id}`} id={id} generation={generation} />;
}

function Automation({ id, generation }: { id: string; generation: number }) {
  const { colors } = useTheme();
  const t = useT();
  const key = controlKey(generation, id);
  const phase = useControl(key);
  const { scroll, section } = useRevealAboveKeyboard();
  const [conn, setConn] = useState<Part<ExternalConnectionRow>>("loading");
  const [flows, setFlows] = useState<Part<Flow[]>>("loading");
  const [runs, setRuns] = useState<Part<HistoryRow[]>>("loading");
  const [reading, setReading] = useState(false);
  const visit = useRef(0);

  const load = useCallback(async () => {
    const owner = getAuthSessionSnapshot();
    if (!owner.token) return;
    const token = owner.token;
    const mine = ++visit.current;
    const current = () => mine === visit.current && isAuthSessionCurrent(owner);
    // Each part stands alone: the flows come live from the platform, which can be slow or away.
    const part = async <T,>(read: () => Promise<T>, set: (value: Part<T>) => void) => {
      const value = await read().catch(() => "error" as const);
      if (current()) set(value);
    };
    setReading(true);
    await Promise.all([
      part(async () => {
        const row = (await fetchConnections(token)).find(r => r.id === id);
        if (!row) throw new Error("Connection not found");
        return row;
      }, setConn),
      part(() => fetchFlows(token, id), setFlows),
      part(() => fetchHistory(token, id), setRuns),
    ]);
    if (current()) setReading(false);
  }, [id]);
  useFocusEffect(useCallback(() => {
    void load();
    return () => { visit.current++; setReading(false); leaveControl(key); };
  }, [load, key]));

  // Whichever page is open when the answer comes reads the new state, also when the one that asked was left.
  const seen = useRef(phase.k);
  useEffect(() => {
    if (phase.k === "done" && seen.current !== "done") {
      // What was read before says nothing any more: no button of the old state behind the card.
      setFlows("loading");
      setRuns("loading");
      void load();
    }
    seen.current = phase.k;
  }, [phase.k, load]);

  const finish = (wanted: Wanted, result: ControlResult) => {
    writeControl(key, { k: "done", wanted, result });
    // Android reads the live region of the card.
    if (Platform.OS === "ios") announceCommand(resultText(result, wanted, t));
  };

  const ask = async (row: ExternalConnectionRow, wanted: Wanted) => {
    const owner = getAuthSessionSnapshot();
    if (readControl(key).k !== "idle" || !owner.token || owner.generation !== generation) return;
    if (wanted.way === "direct") { writeControl(key, { k: "confirm", wanted, review: null }); return; }
    const asking: ControlPhase = { k: "asking", wanted };
    writeControl(key, asking);
    // Left or withdrawn meanwhile: the answer is not wanted any more.
    const wantedStill = () => readControl(key) === asking && isAuthSessionCurrent(owner);
    try {
      const review = await askReview(owner.token, row, wanted);
      if (wantedStill()) writeControl(key, { k: "confirm", wanted, review });
    } catch (error) {
      if (wantedStill()) finish(wanted, controlResult(error, false));
    }
  };

  const confirm = async (asked: ControlPhase, reason: string) => {
    if (asked.k !== "confirm" || readControl(key) !== asked) return;
    const { wanted, review } = asked;
    const owner = getAuthSessionSnapshot();
    if (!owner.token || owner.generation !== generation) return;
    const verifying: ControlPhase = { k: "verifying", wanted, review };
    writeControl(key, verifying);
    const verified = await verifyOwner().catch(() => false);
    // Left or withdrawn while the phone asked.
    if (readControl(key) !== verifying) return;
    if (!verified) { writeControl(key, { k: "confirm", wanted, review, unverified: true }); return; }
    // The token may have been renewed while the phone asked who is there.
    const now = getAuthSessionSnapshot();
    if (!now.token || now.generation !== generation) return;
    writeControl(key, { k: "sending", wanted, review });
    let result: ControlResult;
    try { result = acceptedAnswer(await sendControl(now.token, id, wanted, review, reason)); }
    catch (error) { result = controlResult(error); }
    if (isAuthSessionCurrent(now)) finish(wanted, result);
  };

  const muted = { color: colors.textSecondary };
  const heading = { color: colors.textPrimary, fontWeight: "600", fontSize: 16 } as const;
  const failed = <Text accessibilityLiveRegion="polite" style={{ color: colors.errorTone }}>{controlCopy("readFailed")}</Text>;
  const waiting = <Text style={muted}>{t("common.loading")}</Text>;
  const row = typeof conn === "object" ? conn : null;
  const controls = row?.controls ?? {};
  const button = (type: PersonAction, targetId: string, name: string, when = "") => (
    <Button key={type} variant={type === "STOP" ? "danger" : "ghost"} accessibilityLabel={`${controlCopy(WORDS[type].verb)}: ${name}${when && `, ${when}`}`}
      onPress={() => { const way = controls[type]; if (row && way) void ask(row, { type, targetId, name, way, platform: row.platform, label: row.label }); }}>
      {controlCopy(WORDS[type].verb)}
    </Button>
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={externalCopy("title")} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
      <ScrollView {...scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12 }}
        refreshControl={<RefreshControl refreshing={reading && conn !== "loading"} onRefresh={() => void load()} />}>
        {phase.k !== "idle" ? (
          // Alone on the page: a question about one automation cannot be taken for one about another.
          <View {...section}>
          <ControlCard phase={phase}
            onConfirm={reason => void confirm(phase, reason)} onClose={() => writeControl(key, { k: "idle" })} />
          </View>
        ) : <>
          {conn === "loading" ? waiting : null}
          {conn === "error" ? failed : null}
          {row ? <ExactText line text={row.label} style={heading} /> : null}
          {row ? <Text style={muted}>{row.platform}</Text> : null}
          {row && !row.enabled ? <Text style={muted}>{externalCopy("paused")}</Text> : null}

          <Text accessibilityRole="header" style={heading}>{controlCopy("automations")}</Text>
          {flows === "loading" ? waiting : null}
          {flows === "error" ? failed : null}
          {Array.isArray(flows) && !flows.length && row?.enabled ? <Text style={muted}>{controlCopy("noAutomations")}</Text> : null}
          {Array.isArray(flows) ? flows.map(flow => {
            const actions = flowActions(flow, controls);
            return (
              <GlassCard key={flow.id} style={{ gap: 8 }}>
                <ExactText line text={flow.name} style={{ fontWeight: "600" }} />
                {flow.active !== null ? <Text style={muted}>{controlCopy(flow.active ? "activeTag" : "pausedTag")}</Text> : null}
                {actions.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{actions.map(type => button(type, flow.id, flow.name))}</View> : null}
              </GlassCard>
            );
          }) : null}

          <Text accessibilityRole="header" style={heading}>{controlCopy("history")}</Text>
          {row?.pollFailed ? <Text style={{ color: colors.errorTone }}>{externalCopy("pollError")}</Text> : row ? <Text style={muted}>{row.lastPolledAt ? controlCopy("lastRead").replace("{date}", at(row.lastPolledAt)) : controlCopy("notRead")}</Text> : null}
          {runs === "loading" ? waiting : null}
          {runs === "error" ? failed : null}
          {Array.isArray(runs) && !runs.length ? <Text style={muted}>{controlCopy("noHistory")}</Text> : null}
          {Array.isArray(runs) ? runs.map(run => {
            // The platform often names only the automation the execution belongs to.
            const name = run.workflowName ?? (Array.isArray(flows) ? flows.find(flow => flow.id === run.workflowId)?.name : undefined) ?? run.externalId;
            const actions = run.actions.filter(type => controls[type]);
            return (
              <GlassCard key={run.id} style={{ gap: 8 }}>
                <ExactText line text={name} style={{ fontWeight: "600" }} />
                <Text style={{ color: run.status === "FAILED" ? colors.errorTone : colors.textSecondary }}>
                  {run.status ? t(STATUS[run.status]) : externalCopy("unconfirmed")} · {run.startedAt ? at(run.startedAt) : controlCopy("noStart")}
                </Text>
                {actions.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{actions.map(type => button(type, run.externalId, name, run.startedAt ? at(run.startedAt) : ""))}</View> : null}
              </GlassCard>
            );
          }) : null}
          {conn === "error" || flows === "error" || runs === "error" ? <Button variant="ghost" loading={reading} onPress={() => void load()}>{externalCopy("check")}</Button> : null}
        </>}
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/** The run history lists executions: a pause or a resume never appears there. */
const resultText = (result: ControlResult, { type }: Wanted, t: ReturnType<typeof useT>) => result === "blocked" ? t("chat.offlineBlockedNotice")
  : controlCopy(result === "accepted" && (type === "PAUSE" || type === "RESUME") ? "acceptedNow" : result);

function ControlCard({ phase, onConfirm, onClose }: {
  phase: Exclude<ControlPhase, { k: "idle" }>;
  onConfirm: (reason: string) => void; onClose: () => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const { wanted } = phase;
  useKeptText(`automation:${JSON.stringify([wanted.type, wanted.platform, wanted.targetId])}`, reason, setReason);
  const words = WORDS[wanted.type];
  const review = "review" in phase ? phase.review : null;
  // What the server reviewed is what is asked about.
  const on = review?.platform ?? wanted.platform;
  const label = review?.label ?? wanted.label;
  const name = review?.workflowName ?? wanted.name;
  const plain = { color: colors.textPrimary, fontSize: 14, lineHeight: 20 } as const;
  const muted = { color: colors.textSecondary, fontSize: 13, lineHeight: 18 } as const;
  const sending = phase.k === "sending";
  const busy = sending || phase.k === "verifying";
  const asks = phase.k === "confirm" || busy;
  useEffect(() => {
    if (phase.k !== "confirm") return;
    // The refusal is a live region on Android; the question is none on either system.
    if (!phase.unverified) announceCommand(controlCopy(words.ask));
    else if (Platform.OS === "ios") announceCommand(controlCopy("unverified"));
  }, [phase, words.ask]);
  const submit = () => {
    const checked = checkReason(reason);
    if (review?.reasonRequired && !checked.ok) {
      setMissing(true);
      if (Platform.OS === "ios") announceCommand(externalCopy("reasonNeeded"));
      return;
    }
    onConfirm(checked.ok ? checked.reason : "");
  };
  return (
    <GlassCard style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontWeight: "600", fontSize: 17 }}>{controlCopy(words.ask)}</Text>
      <ExactText line text={name} style={{ fontWeight: "600" }} />
      {name !== wanted.targetId ? <ExactText line dir="ltr" text={wanted.targetId} style={muted} /> : null}
      <Text style={muted}>{on}</Text>
      {label ? <ExactText line text={label} style={muted} /> : null}
      {review?.startedAt ? <Text style={muted}>{at(review.startedAt)}</Text> : null}
      {phase.k === "asking" ? <Text accessibilityLiveRegion="polite" style={muted}>{t("common.loading")}</Text> : null}
      {asks ? <>
        <Text style={plain}>{controlCopy(words.effect)}</Text>
        {on === "MAKE" && words.make ? <Text style={plain}>{controlCopy(words.make)}</Text> : null}
        {review?.reasonRequired ? (
          <TextInput value={reason} onChangeText={value => { setReason(value); setMissing(false); }} multiline maxLength={REASON_MAX} editable={!busy}
            placeholder={externalCopy("reason")} placeholderTextColor={colors.textSecondary} accessibilityLabel={externalCopy("reason")}
            style={{ minHeight: 64, padding: 10, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.textSecondary, color: colors.textPrimary }} />
        ) : null}
        {missing || (phase.k === "confirm" && phase.unverified) ? (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.errorTone }}>{missing ? externalCopy("reasonNeeded") : controlCopy("unverified")}</Text>
        ) : null}
        <Button fullWidth variant={wanted.type === "STOP" ? "danger" : "primary"} disabled={busy} onPress={submit}>
          {sending ? externalCopy("sending") : controlCopy(words.verb)}
        </Button>
      </> : null}
      {phase.k === "done" ? (
        <Text accessibilityLiveRegion="polite" style={{ ...plain, color: phase.result === "accepted" ? colors.textPrimary : colors.errorTone }}>{resultText(phase.result, wanted, t)}</Text>
      ) : null}
      {sending ? null : <Button fullWidth variant="ghost" onPress={onClose}>{controlCopy(phase.k === "done" ? "close" : "cancel")}</Button>}
    </GlassCard>
  );
}
