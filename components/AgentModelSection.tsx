import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { api, ApiError } from "../lib/api";
import { useT } from "../lib/i18n";
import {
  agentHas, checkModelPlanFresh, effortsOf, limitBlocks, modelChangeAcknowledged, parseModelOptions, planModelChange, refusedWrite, withModel,
  type AgentModel, type Effort, type ModelChoice, type ModelOptionsView, type ModelPlan,
} from "../lib/modelOptions";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { SectionHead } from "./SectionHead";

type State = { status: "loading" | "hidden" | "error" } | { status: "ready"; view: ModelOptionsView };
type Step =
  | { name: "idle" }
  | { name: "edit"; agentId: string; draft: ModelChoice | null }
  | { name: "review"; plan: ModelPlan }
  | { name: "busy"; agentId: string };

/**
 * MAL-08: the model and the effort of each agent, chosen within what the server allows (lib/modelOptions.ts). Exact
 * from/to is shown and approved with a separate press; a fresh read comes right before the write. A choice the company
 * limit refuses, before or at the write, offers the two ways out on this screen: raise the limit (LimitRaiseSection,
 * its own review and approval) or pause the company (its own confirmation). Shows nothing on a server without the switch.
 */
export function AgentModelSection({ token, companyId, refreshKey = 0, onRaise, onPause }: {
  token: string;
  companyId: string;
  /** Grows after a refresh or another limit: the choices are read again. */
  refreshKey?: number;
  onRaise: () => void;
  onPause?: () => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const [state, setState] = useState<State>({ status: "loading" });
  const [step, setStep] = useState<Step>({ name: "idle" });
  const [message, setMessage] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const alive = useRef(true);
  /** One write at a time, also for two presses within one frame. */
  const writing = useRef(false);
  /** Only the newest read may fill the screen. */
  const reads = useRef(0);
  /** The server has the switch: until it has answered once, nothing is shown, also no failure. */
  const known = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = useCallback(async () => parseModelOptions(await api.companyModelOptions(token, companyId), companyId), [token, companyId]);
  const show = useCallback((view: ModelOptionsView) => {
    reads.current += 1;
    known.current = true;
    setState({ status: "ready", view });
    // The agent in hand is gone: do not leave the others without their control.
    setStep(step => {
      const id = step.name === "edit" ? step.agentId : step.name === "review" ? step.plan.agentId : null;
      return id !== null && !view.agents.some(a => a.id === id) ? { name: "idle" } : step;
    });
    if (!limitBlocks(view)) setStopped(false);
  }, []);
  const load = useCallback(async () => {
    const mine = ++reads.current;
    try {
      const view = await read();
      if (alive.current && reads.current === mine) show(view);
    } catch (err) {
      if (!alive.current || reads.current !== mine) return;
      setState({ status: err instanceof ApiError && err.status === 404 || !known.current ? "hidden" : "error" });
    }
  }, [read, show]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  if (state.status === "loading" || state.status === "hidden") return null;

  const nameOf = (model: string | null, effort: Effort | null) =>
    `${model ?? t("agentModel.unknownModel")} · ${effort ? t(`chat.modelEffort.${effort}`) : t("chat.modelEffortDefault")}`;
  const muted = { color: colors.textMuted, fontSize: 12, lineHeight: 18 };

  const approve = async (plan: ModelPlan) => {
    if (writing.current) return;
    writing.current = true;
    setStep({ name: "busy", agentId: plan.agentId });
    const done = (text: string) => { setStep({ name: "idle" }); setMessage(text); };
    try {
      const fresh = await read().catch(() => null);
      if (!alive.current) return;
      if (!fresh) { done(t("agentModel.unreadable")); return; }
      show(fresh);
      const reason = checkModelPlanFresh(plan, fresh);
      if (reason === "budget") { setStopped(true); done(t("agentModel.refusal.budget")); return; }
      if (reason === "changed") { done(t("agentModel.changed")); return; }
      if (reason !== null) { done(t(`agentModel.refusal.${reason}`)); return; }
      let refused: ReturnType<typeof refusedWrite> = null;
      let landed = false;
      try {
        landed = modelChangeAcknowledged(
          await api.setAgentModel(token, companyId, plan.agentId, plan.to, plan.from, { canReplayAfterRefresh: () => alive.current }), plan);
      } catch (err) { refused = refusedWrite(err); }
      // Without a clear answer the write may still have landed: a fresh read decides, never the error.
      const after = await read().catch(() => null);
      if (!alive.current) return;
      if (after) show(after);
      if (refused === "budget") { setStopped(true); done(t("agentModel.refusal.budget")); return; }
      if (refused === "changed") { done(t("agentModel.changed")); return; }
      if (refused !== null) { done(t(`agentModel.refusal.${refused}`)); return; }
      if (landed || (after && agentHas(after, plan.agentId, plan.to))) {
        done(t("agentModel.done", { agent: plan.agentName, to: nameOf(plan.to.model, plan.to.effort) }));
      } else done(t(after ? "agentModel.failed" : "agentModel.unverified"));
    } finally { writing.current = false; }
  };

  const confirmPause = () => Alert.alert(t("agentModel.pauseTitle"), t("agentModel.pauseBody"), [
    { text: t("common.cancel"), style: "cancel" },
    { text: t("agentModel.pause"), style: "destructive", onPress: onPause },
  ]);

  const radio = (key: string, label: string, checked: boolean, onPress: () => void, why?: string) => (
    <Pressable
      key={key} accessibilityRole="radio" accessibilityLabel={why ? `${label}. ${why}` : label}
      accessibilityState={{ checked, disabled: !!why }} disabled={!!why} onPress={onPress}
      style={{ minHeight: 48, justifyContent: "center", paddingVertical: 8, paddingHorizontal: 12 }}
    >
      <Text style={{ color: checked ? colors.primary : why ? colors.textMuted : colors.textPrimary, fontSize: 14 }}>{`${checked ? "●" : "○"}  ${label}`}</Text>
      {why ? <Text style={{ color: colors.warning, fontSize: 12, lineHeight: 18 }}>{why}</Text> : null}
    </Pressable>
  );

  const editor = (view: ModelOptionsView, agent: AgentModel, draft: ModelChoice | null) => {
    const pick = (next: ModelChoice) => { setMessage(null); setStep({ name: "edit", agentId: agent.id, draft: next }); };
    const model = draft?.model ?? null;
    const effort = draft?.effort ?? null;
    const review = () => {
      if (!draft) return;
      const planned = planModelChange(view, agent.id, draft);
      if (!planned.ok) { setMessage(t(`agentModel.refusal.${planned.reason}`)); return; }
      setMessage(null);
      setStep({ name: "review", plan: planned.plan });
    };
    return (
      <View style={{ gap: 4 }}>
        {view.options.length === 0 ? <Text style={muted}>{t("agentModel.refusal.no-provider")}</Text> : null}
        {view.options.map(o => radio(`model-${o.model}`, o.model, o.model === model,
          () => pick(withModel(view, { effort: draft ? effort : agent.effort }, o.model)),
          // The agent's own model stays selectable, so its level can still go back to the default.
          o.refusal !== null && o.model !== agent.model ? t(`agentModel.refusal.${o.refusal}`) : undefined))}
        {model !== null ? (
          <View>
            <Text style={muted}>{t("chat.modelEffort")}</Text>
            {radio("default", t("chat.modelEffortDefault"), effort === null, () => pick({ model, effort: null }))}
            {effortsOf(view, model).map(level =>
              radio(level, t(`chat.modelEffort.${level}`), effort === level, () => pick({ model, effort: level })))}
          </View>
        ) : null}
        {/* Its own model is not among the choices: the level can still go back to the default. */}
        {model === null && agent.model !== null && agent.effort !== null
          ? radio("own-default", `${agent.model} · ${t("chat.modelEffortDefault")}`, false, () => pick({ model: agent.model!, effort: null })) : null}
        <Button disabled={!draft} onPress={review}>{t("agentModel.review")}</Button>
        <Button variant="ghost" onPress={() => { setMessage(null); setStep({ name: "idle" }); }}>{t("common.cancel")}</Button>
      </View>
    );
  };

  const view = state.status === "ready" ? state.view : null;
  const blocked = view !== null && view.canChange && (stopped || limitBlocks(view));
  // A refusal by the limit is no longer true once the limit was raised.
  const said = message === t("agentModel.refusal.budget") && !blocked ? null : message;
  return (
    <View accessibilityLabel={t("agentModel.title")}>
      <SectionHead title={t("agentModel.title")} />
      <GlassCard style={{ marginBottom: 16, gap: 12 }}>
        {!view ? <Text accessibilityRole="alert" style={{ color: colors.warning, lineHeight: 20 }}>{t("agentModel.loadFailed")}</Text> : null}
        {!view ? <Button variant="ghost" onPress={() => void load()}>{t("common.retry")}</Button> : null}
        {view && view.agents.length === 0 ? <Text style={muted}>{t("agentModel.empty")}</Text> : null}
        {view ? view.agents.map(agent => (
          <View key={agent.id} style={{ gap: 4 }}>
            <Text style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14 }}>{agent.name}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{nameOf(agent.model, agent.effort)}</Text>
            {agent.runsOn && agent.runsOn !== agent.model ? <Text style={muted}>{t("agentModel.runsOn", { model: agent.runsOn })}</Text> : null}
            {step.name === "edit" && step.agentId === agent.id ? editor(view, agent, step.draft) : null}
            {step.name === "review" && step.plan.agentId === agent.id ? (
              <View style={{ gap: 8 }}>
                <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14, lineHeight: 20 }}>
                  {t("agentModel.summary", {
                    agent: step.plan.agentName,
                    from: nameOf(step.plan.from.model, step.plan.from.effort),
                    to: nameOf(step.plan.to.model, step.plan.to.effort),
                  })}
                </Text>
                <Button onPress={() => void approve(step.plan)}>{t("agentModel.approve")}</Button>
                <Button variant="ghost" onPress={() => setStep({ name: "idle" })}>{t("common.cancel")}</Button>
              </View>
            ) : null}
            {step.name === "busy" && step.agentId === agent.id ? <Text style={muted}>{t("agentModel.saving")}</Text> : null}
            {view.canChange && step.name === "idle" ? (
              <Button
                variant="ghost"
                accessibilityLabel={`${t("agentModel.change")}: ${agent.name}`}
                onPress={() => {
                  setMessage(null);
                  const offered = agent.model !== null && view.options.some(o => o.model === agent.model);
                  setStep({ name: "edit", agentId: agent.id, draft: offered ? { model: agent.model!, effort: agent.effort } : null });
                }}
              >
                {t("agentModel.change")}
              </Button>
            ) : null}
          </View>
        )) : null}
        {view && !view.canChange ? <Text style={muted}>{t("agentModel.refusal.no-permission")}</Text> : null}
        {said ? <Text accessibilityRole="alert" style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{said}</Text> : null}
        {blocked ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="alert" style={{ color: colors.warning, fontSize: 13, lineHeight: 20 }}>{t("agentModel.limitNotice")}</Text>
            <Button variant="ghost" onPress={onRaise}>{t("launch.raiseAction")}</Button>
            {onPause ? <Button variant="ghost" onPress={confirmPause}>{t("agentModel.pause")}</Button> : null}
          </View>
        ) : null}
      </GlassCard>
    </View>
  );
}
