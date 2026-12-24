import { type ComponentRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, Keyboard, ScrollView, Pressable, Text, View } from "react-native";
import { useNavigation, useRouter } from "expo-router";
import { api, ApiError, OfflineBlockedError, type Pipeline } from "../lib/api";
import { RUN_COST_CONSENT_PHONE } from "../lib/decisionQueueConfig";
import { draftRunInput } from "../lib/draftAuthority";
import { isComputerTask } from "../lib/computerTarget";
import { claimDraftStart, draftStartState, settleDraftStart, useDraftStartState } from "../lib/draftStart";
import { errorMessage, useT } from "../lib/i18n";
import { withOfflineFallback } from "../lib/offlineFallback";
import { approveOffer, buildOffer, checkApproval, parseQuoteReply, type Offer } from "../lib/runCostConsent";
import { runCostCopy } from "../lib/runCostConsentCopy";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { acknowledgedRunId, launchBlockKey } from "../lib/templateLaunch";
import { useKeyboardOpen } from "../lib/useKeyboardOpen";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { RunCostConsentSheet } from "./RunCostConsentSheet";

type Stage =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "pick"; rows: Pipeline[] }
  | { kind: "confirm"; row: Pipeline }
  | { kind: "starting"; row: Pipeline };

/** Rows a start may target: a valid, unambiguous route id with a company. */
function startable(rows: unknown): Pipeline[] | null {
  if (!Array.isArray(rows)) return null;
  const valid = (rows as Pipeline[]).filter(r => typeof r?.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(r.id));
  return valid.filter(r => !!r.companyId && valid.filter(other => other.id === r.id).length === 1);
}

/**
 * MOB-13: the authorized start of a workflow from an imported shared draft. Three separate taps (open, choose, start);
 * the text is not sent before the last one. The start goes through lib/templateLaunch.ts: a fresh company-scope check
 * before the POST and an acknowledged run after it. The receive path (ShareDraftControl, lib/shareDraft.ts) never imports this.
 */
export function DraftWorkflowStart({ text, onStarted, onStep }: { text: string; onStarted(text: string): void; /** The person is choosing or starting. */ onStep?(open: boolean): void }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const navigation = useNavigation();
  const [owner] = useState(getAuthSessionSnapshot);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const answer = useRef<((ok: boolean) => void) | null>(null);
  // One visit: leaving the screen retires every open choice and every late reply.
  const visit = useRef(0);
  /** The list is being read. A start has its own latch in lib/draftStart.ts, shared by every instance of this control. */
  const listing = useRef(false);
  const pending = useDraftStartState(owner.generation).pending;
  const mounted = useRef(true);
  // Company names, shown when the list spans more than one: two workflows may share a name.
  const [companies, setCompanies] = useState<Record<string, string>>({});
  // Beside an open keyboard there is little room; the control then scrolls as a whole and gives way to the text box.
  const keyboard = useKeyboardOpen();
  const boxRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  // A new step starts at its first line, not where the list was scrolled to; the screen makes room for it.
  useEffect(() => { boxRef.current?.scrollTo({ y: 0, animated: false }); onStep?.(stage.kind !== "idle"); }, [stage.kind, onStep]);
  const shownText = useRef(text);
  useLayoutEffect(() => { shownText.current = text; }, [text]);

  const answerOffer = (ok: boolean) => {
    const resolve = answer.current;
    answer.current = null;
    setOffer(null);
    resolve?.(ok);
  };
  useLayoutEffect(() => {
    const retire = () => {
      visit.current++;
      answer.current?.(false);
      answer.current = null;
    };
    mounted.current = true;
    const off = navigation.addListener("blur", () => {
      retire();
      setOffer(null);
      setFeedback(null);
      setStage({ kind: "idle" });
    });
    return () => { mounted.current = false; off(); retire(); };
  }, [navigation]);

  const here = (ticket: number) => visit.current === ticket && navigation.isFocused() && isAuthSessionCurrent(owner);

  /** The same person still has this control, even if the visit of the tap is over. */
  const alive = () => mounted.current && isAuthSessionCurrent(owner);
  const label = (row: Pipeline) => companies[row.companyId] ? `${row.name} · ${companies[row.companyId]}` : row.name;

  const open = async () => {
    const ticket = visit.current;
    const token = useAppStore.getState().token;
    if (!token || listing.current || draftStartState(owner.generation).pending || !here(ticket)) return;
    listing.current = true;
    Keyboard.dismiss(); // Choosing needs the room, not the keys.
    setFeedback(null);
    setStage({ kind: "loading" });
    try {
      const [list, owners] = await Promise.all([api.listPipelines(token), api.listCompanies(token).catch(() => null)]);
      const rows = startable(list);
      if (!here(ticket)) {
        if (alive()) setStage({ kind: "idle" });
        return;
      }
      if (!rows) throw new Error(t("common.error"));
      const several = new Set(rows.map(r => r.companyId)).size > 1;
      const names: Record<string, string> = several && Array.isArray(owners) ? Object.fromEntries(owners.map(c => [c.id, c.name])) : {};
      // Without the names the text could start in the wrong company: no list then.
      if (several && !rows.every(r => names[r.companyId])) throw new Error(t("common.error"));
      setCompanies(names);
      setStage(rows.length ? { kind: "pick", rows } : { kind: "idle" });
      if (!rows.length) setFeedback(t("workflows.noPipelines"));
    } catch (e) {
      if (alive()) setStage({ kind: "idle" });
      if (here(ticket)) setFeedback(errorMessage(e, t("common.error")));
    } finally {
      listing.current = false;
    }
  };

  const start = async (row: Pipeline) => {
    const ticket = visit.current;
    if (!here(ticket) || !text.trim() || text !== shownText.current) return;
    // Apple 5.1.2(i): explicit consent before a run can send workspace data to an AI provider.
    const consent = useAppStore.getState().aiConsentAt;
    if (!consent) {
      useAppStore.getState().setConsentSheetVisible(true);
      return;
    }
    const scope = { pipelineId: row.id, companyId: row.companyId };
    // Only the text that was on screen at the tap may start, and only while nothing about the tap has changed.
    const eligible = () => here(ticket) && shownText.current === text && useAppStore.getState().aiConsentAt === consent;
    if (!claimDraftStart(owner.generation)) return;
    setFeedback(null);
    setStage({ kind: "starting", row });
    let runId: string | null = null;
    // True from the POST on: without a clear refusal the run may exist.
    let sent = false;
    let unconfirmed = false;
    try {
      const outcome = await withOfflineFallback(async opts => {
        const readToken = useAppStore.getState().token;
        if (!readToken || !eligible()) return null;
        try {
          const fresh = await api.getPipeline(readToken, row.id);
          // KOD-02: a computer task takes no text and needs a chosen computer; both belong to the workflow's own screen.
          const blockKey = launchBlockKey(fresh, scope) ?? (isComputerTask(fresh) ? "codeTask.startThere" : null);
          if (!eligible()) return null;
          if (blockKey !== null) {
            setFeedback(t(blockKey));
            return null;
          }
          let costConsent: { quoteId: string; upperBoundUsd: string | null } | undefined;
          if (RUN_COST_CONSENT_PHONE) {
            // MAL-02: show the limit and send only the exact approval of what was shown, as the workflow screen does.
            const quoteToken = useAppStore.getState().token;
            if (!quoteToken) return null;
            const reply = parseQuoteReply(await api.costQuote(quoteToken, row.id, { ...opts, canReplayAfterRefresh: eligible }), row.id);
            if (!eligible()) return null;
            if (!reply) {
              setFeedback(runCostCopy("unreadable"));
              return null;
            }
            const shown = buildOffer(reply.quote, Date.now());
            const approved = await new Promise<boolean>(resolve => {
              answer.current = resolve;
              setOffer(shown);
            });
            if (!approved || !eligible()) return null;
            const approval = approveOffer(shown);
            if (checkApproval(approval, shown, row.id, Date.now()) !== "ok") {
              setFeedback(runCostCopy("expired"));
              return null;
            }
            costConsent = approval.consent;
          }
          const sendToken = useAppStore.getState().token;
          if (!sendToken || !eligible()) return null;
          sent = true;
          const run = await api.triggerRun(sendToken, row.id, draftRunInput(text), { ...opts, canReplayAfterRefresh: eligible, costConsent });
          return acknowledgedRunId(run, scope);
        } catch (e) {
          if (e instanceof OfflineBlockedError) sent = false; // Refused on the phone, nothing left it.
          // A late offline error must not open a prompt on another screen.
          if (!here(ticket) && !sent) return null;
          throw e;
        }
      });
      runId = outcome.ran ? outcome.result : null;
    } catch (e) {
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500;
      if (sent && !refused) {
        unconfirmed = true;
      } else if (here(ticket)) {
        setFeedback(refused && e.status === 409 && !RUN_COST_CONSENT_PHONE
          ? t("workflowDetail.companyConflict")
          : errorMessage(e, t("workflows.startRunFailed")));
      }
    } finally {
      settleDraftStart(owner.generation, runId ? "acknowledged" : unconfirmed ? "unconfirmed" : sent ? "refused" : "not-sent");
    }
    const visible = here(ticket);
    // DraftStartNotice shows it in the chat. Whoever is somewhere else is told there: the run may exist.
    if (unconfirmed && !visible && isAuthSessionCurrent(owner)) Alert.alert(t("common.error"), t("chat.startUnconfirmed"));
    if (alive()) setStage(runId || !visible ? { kind: "idle" } : { kind: "confirm", row });
    if (!runId || !isAuthSessionCurrent(owner)) return;
    // The run exists even if the person has left the screen: the draft is used up, so it cannot start twice.
    onStarted(text);
    const openRun = () => { if (isAuthSessionCurrent(owner)) router.push(`/runs/${runId}`); };
    if (visible) return openRun();
    // Whoever has left is told once, with the way to the run; no screen changes by itself.
    Alert.alert(label(row), t("chat.startedAway"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("approvals.openDetails"), onPress: openRun },
    ]);
  };

  const link = { minHeight: 44, justifyContent: "center" } as const;
  const cancel = <Button variant="ghost" onPress={() => setStage({ kind: "idle" })}>{t("common.cancel")}</Button>;
  const pick = (rows: Pipeline[]) => rows.map(row => (
    <Pressable key={row.id} accessibilityRole="button" onPress={() => setStage({ kind: "confirm", row })} style={link}>
      <Text style={{ color: colors.textPrimary }}>{label(row)}</Text>
    </Pressable>
  ));
  const content = (
    <>
      <RunCostConsentSheet offer={offer} onApprove={() => answerOffer(true)} onCancel={() => answerOffer(false)} />
      {feedback !== null && <Text accessibilityRole="alert" style={{ color: colors.warning }}>{feedback}</Text>}
      {(pending && stage.kind !== "starting") || stage.kind === "idle" || stage.kind === "loading" ? (
        <Pressable accessibilityRole="button" disabled={pending || stage.kind === "loading"} onPress={() => void open()} style={link}>
          <Text style={{ color: colors.primary }}>{t(pending || stage.kind === "loading" ? "common.loading" : "chat.startWorkflow")}</Text>
        </Pressable>
      ) : stage.kind === "pick" && keyboard ? (
        // Cancel stands beside the sentence, so it stays in view however little room is left; the rows scroll with the control.
        <>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <Text style={{ flex: 1, color: colors.textSecondary }}>{t("chat.startPick")}</Text>
            {cancel}
          </View>
          {pick(stage.rows)}
        </>
      ) : stage.kind === "pick" ? (
        <>
          <Text style={{ color: colors.textSecondary }}>{t("chat.startPick")}</Text>
          <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {pick(stage.rows)}
          </ScrollView>
          {cancel}
        </>
      ) : (
        // Beside the keyboard: what is started, then the buttons, then the sentence. Start never stands there without a name.
        <View style={{ gap: 6 }}>
          {keyboard ? <Text key="name" numberOfLines={2} style={{ color: colors.textPrimary }}>{label(stage.row)}</Text>
            : <Text key="sentence" style={{ color: colors.textSecondary }}>{t("chat.startConfirm", { name: label(stage.row) })}</Text>}
          <View key="buttons" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button loading={stage.kind === "starting"} onPress={() => void start(stage.row)}>{t("chat.startNow")}</Button>
            <Button variant="ghost" disabled={stage.kind === "starting"} onPress={() => setStage({ kind: "idle" })}>{t("common.cancel")}</Button>
          </View>
          {keyboard ? <Text key="below" style={{ color: colors.textSecondary }}>{t("chat.startConfirm", { name: label(stage.row) })}</Text> : null}
        </View>
      )}
    </>
  );
  const box = { gap: 6, paddingBottom: 8 };
  // The control is the only part of the composer that may get shorter (app/chat/index.tsx): what does not fit is scrolled to.
  return (
    <ScrollView cssInterop={false} ref={boxRef} testID="draft-workflow-start" keyboardShouldPersistTaps="handled" contentContainerStyle={box}
      style={{ flexGrow: 0, flexShrink: 1, maxHeight: keyboard ? 176 : undefined }}>
      {content}
    </ScrollView>
  );
}
