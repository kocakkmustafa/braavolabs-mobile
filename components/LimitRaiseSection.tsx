import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import {
  approve, checkRaiseFresh, consume, isLimitConflict, parseRaiseBudget, parseUsdInput, planRaise, raiseAcknowledged,
  type Approval, type RaisePlan, type RaiseRefusal,
} from "../lib/limitDecision";
import type { BudgetView } from "../lib/modelAuthority";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { SectionHead } from "./SectionHead";

const usd = (n: number) => `$${n.toFixed(2)}`;
type Step = { name: "idle" } | { name: "input" } | { name: "review"; plan: RaisePlan } | { name: "busy" };

/**
 * MAL-04: raise the company spending limit. Two explicit steps (exact amounts shown, then a separate approve press),
 * a limit check before review and again against a fresh read right before the write. Stopping runs is a separate
 * approval on the run screen; raising never stops, starts or resumes anything. The server decides (billing:budget, audited).
 */
export function LimitRaiseSection({ token, companyId, openRequest = 0, refreshKey = 0, onLimitChanged }: {
  token: string;
  companyId: string;
  /** Grows when another section of the screen asks for a raise: reads the budget again and opens the amount. */
  openRequest?: number;
  /** Grows when the screen is refreshed: the budget is read again. */
  refreshKey?: number;
  /** Another limit than before is in force: raised here, or found changed by somebody else. */
  onLimitChanged?: () => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const [budget, setBudget] = useState<BudgetView | null | undefined>(undefined);
  const [step, setStep] = useState<Step>({ name: "idle" });
  const [text, setText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const approval = useRef<Approval | null>(null);
  const alive = useRef(true);
  /** One write at a time, also for two presses within one frame. */
  const writing = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = useCallback(async (): Promise<BudgetView | null> => {
    try { return parseRaiseBudget(await api.companySummaryRaw(token, companyId), companyId); } catch { return null; }
  }, [token, companyId]);

  // A failed read never replaces a known budget here: the check right before a write reads again and fails closed.
  const reread = useCallback(() => read().then(b => { if (alive.current) setBudget(old => b ?? old ?? null); }), [read]);
  useEffect(() => { void reread(); }, [reread, refreshKey]);

  useEffect(() => {
    // Never throws away an amount in review or a write on its way.
    if (openRequest === 0) return;
    void reread();
    setMessage(null);
    setStep(current => (current.name === "idle" ? { name: "input" } : current));
  }, [openRequest, reread]);

  const refusal = (r: RaiseRefusal) => t(`limitRaise.err.${r}`);

  // A limit that is not set has nothing to raise, and an unreadable one is not offered (fail closed).
  if (budget === undefined || budget === null || budget.limitUsd === null || budget.spentUsd === null) {
    // Somebody asked for the raise or is in the middle of one: say why it is not there instead of showing nothing.
    if (budget === undefined || step.name === "idle") return null;
    return (
      <View accessibilityLabel={t("limitRaise.title")}>
        <SectionHead title={t("limitRaise.title")} />
        <GlassCard style={{ marginBottom: 16, gap: 10 }}>
          <Text accessibilityRole="alert" style={{ color: colors.warning, fontSize: 13, lineHeight: 20 }}>
            {t(budget !== null && budget.limitUsd === null ? "limitRaise.err.no-limit" : "limitRaise.err.unreadable")}
          </Text>
          <Button variant="ghost" onPress={() => void reread()}>{t("common.retry")}</Button>
        </GlassCard>
      </View>
    );
  }

  const review = () => {
    const planned = planRaise(companyId, budget, parseUsdInput(text));
    if (!planned.ok) { setMessage(refusal(planned.reason)); return; }
    approval.current = null;
    setMessage(null);
    setStep({ name: "review", plan: planned.plan });
  };

  /**
   * The limit is no longer the one that was approved: nothing was written. Show the new limit and ask for the amount
   * again; the old amount and its approval are not carried over.
   */
  const askAgain = (fresh: BudgetView | null) => {
    if (fresh) { setBudget(fresh); onLimitChanged?.(); }
    approval.current = null;
    setText("");
    // Without a limit there is nothing left to raise and the section goes away: say so where it can still be read.
    if (fresh && fresh.limitUsd === null) {
      setStep({ name: "idle" });
      Alert.alert(t("limitRaise.title"), t("limitRaise.err.no-limit"));
      return;
    }
    setStep({ name: "input" });
    setMessage(fresh && fresh.limitUsd !== null ? t("limitRaise.changedTo", { limit: usd(fresh.limitUsd) }) : t("limitRaise.err.limitChanged"));
  };

  const approveRaise = async (plan: RaisePlan) => {
    if (writing.current) return;
    writing.current = true;
    try { await raise(plan); } finally { writing.current = false; }
  };
  const raise = async (plan: RaisePlan) => {
    approval.current = approve(plan);
    setStep({ name: "busy" });
    const fresh = await read();
    if (!alive.current) return;
    const check = checkRaiseFresh(plan, fresh);
    if (check === "limit-changed" || (fresh && fresh.limitUsd === null)) { askAgain(fresh); return; }
    if (check !== "ok") {
      if (fresh) setBudget(fresh);
      approval.current = null;
      setStep({ name: "input" });
      setMessage(t(check === "below-spent" ? "limitRaise.err.below-spent" : "limitRaise.err.unreadable"));
      return;
    }
    if (!consume(approval.current, plan)) { setStep({ name: "input" }); return; }
    try {
      const ack = await api.setCompanyLimit(token, companyId, plan.toUsd, plan.fromUsd, { canReplayAfterRefresh: () => alive.current });
      if (!alive.current) return;
      if (!raiseAcknowledged(ack, plan)) throw new Error("ack");
      const after = await read();
      if (!alive.current) return;
      if (after) setBudget(after);
      setStep({ name: "idle" });
      setText("");
      setMessage(t("limitRaise.done", { to: usd(plan.toUsd) }));
      onLimitChanged?.();
    } catch (err) {
      if (!alive.current) return;
      if (isLimitConflict(err)) {
        const now = await read();
        if (alive.current) askAgain(now);
        return;
      }
      // The write may have landed even though the reply was lost: decide from a fresh read, never from the error.
      const after = await read();
      if (!alive.current) return;
      if (after) setBudget(after);
      setStep({ name: "idle" });
      if (after && after.limitUsd !== null && Math.round(after.limitUsd * 100) === Math.round(plan.toUsd * 100)) {
        setText("");
        setMessage(t("limitRaise.done", { to: usd(plan.toUsd) }));
        onLimitChanged?.();
      } else {
        Alert.alert(t("common.error"), t(after ? "limitRaise.failed" : "limitRaise.unverified"));
      }
    }
  };

  return (
    <View accessibilityLabel={t("limitRaise.title")}>
      <SectionHead title={t("limitRaise.title")} />
      <GlassCard style={{ marginBottom: 16, gap: 10 }}>
        <Text style={{ color: budget.state === "over" ? colors.warning : colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14 }}>
          {t("limitRaise.current", { limit: usd(budget.limitUsd), spent: usd(budget.spentUsd) })}
        </Text>
        {step.name === "idle" ? (
          <Button variant="ghost" onPress={() => { setMessage(null); setStep({ name: "input" }); }}>{t("limitRaise.action")}</Button>
        ) : null}
        {step.name === "input" ? (
          <View style={{ gap: 8 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{t("limitRaise.intro")}</Text>
            <TextInput
              value={text} onChangeText={setText} keyboardType="decimal-pad" autoCorrect={false}
              accessibilityLabel={t("limitRaise.amountLabel")} placeholder={t("limitRaise.amountLabel")}
              placeholderTextColor={colors.textMuted}
              style={{ color: colors.textPrimary, borderColor: colors.outline, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 16 }}
            />
            <Button onPress={review}>{t("limitRaise.review")}</Button>
            <Button variant="ghost" onPress={() => { setStep({ name: "idle" }); setMessage(null); }}>{t("common.cancel")}</Button>
          </View>
        ) : null}
        {step.name === "review" ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 15 }}>
              {t("limitRaise.summary", { from: usd(step.plan.fromUsd), to: usd(step.plan.toUsd), spent: usd(step.plan.spentUsd) })}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{t("limitRaise.stopNote")}</Text>
            <Button onPress={() => approveRaise(step.plan)}>{t("limitRaise.approve", { to: usd(step.plan.toUsd) })}</Button>
            <Button variant="ghost" onPress={() => { approval.current = null; setStep({ name: "input" }); }}>{t("common.cancel")}</Button>
          </View>
        ) : null}
        {step.name === "busy" ? <Text style={{ color: colors.textMuted }}>{t("limitRaise.checking")}</Text> : null}
        {message ? <Text accessibilityRole="alert" style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{message}</Text> : null}
      </GlassCard>
    </View>
  );
}
