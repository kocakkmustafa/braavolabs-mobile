import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { announceCommand } from "../lib/announceCommand";
import type { AuthSessionSnapshot } from "../lib/api";
import { PHONE_APPROVAL_SESSIONS } from "../lib/approvalPhone";
import { phoneMatches, type PhoneSession } from "../lib/approvalRecipient";
import { APPROVAL_PUSH_DETAIL, bindApprovalTap } from "../lib/approvalTarget";
import { LTR_TEXT } from "../lib/bidi";
import { formatCost } from "../lib/chat";
import { formatDate, useT } from "../lib/i18n";
import { openExternalUrl } from "../lib/safeOpenUrl";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import {
  telegram, TelegramError, type ChatLink, type JobPlan, type LinkCode, type WaitingDecision, type WaitingJob,
} from "../lib/telegramChannel";
import { telegramCopy } from "../lib/telegramCopy";
import { useTheme } from "../lib/useTheme";
import { visible } from "../lib/visibleText";
import { useApprovalPhone } from "./ApprovalPhone";
import { ApprovalPhonePanel } from "./ApprovalPhonePanel";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";

type Waiting = { jobs: WaitingJob[]; decisions: WaitingDecision[] };

/**
 * AJS-10: link a Telegram chat, and answer here what was asked for there. Seeing and ending the
 * link needs the sign-in only; a code, the waiting messages and every yes also need the live
 * phone session (password, five minutes).
 */
export function TelegramPanel({ generation }: { generation: number }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const phone = useApprovalPhone();
  /** undefined: not read yet. */
  const [link, setLink] = useState<ChatLink | null | undefined>(undefined);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [shown, setShown] = useState<{ job: WaitingJob; plan: JobPlan | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  /** One number per visit of the screen: a late answer for an earlier one is dropped. */
  const visit = useRef(0);
  const sending = useRef(false);

  const say = (text: string, error = false) => {
    setNotice({ text, error });
    // Android reads the live region below.
    if (Platform.OS === "ios") announceCommand(text);
  };

  /** One request at a time. `done` and `failed` run only while this visit and sign-in are still current. */
  async function run<T>(work: (owner: AuthSessionSnapshot, current: () => boolean) => Promise<T>, done: (value: T) => void, failed?: () => void) {
    const owner = getAuthSessionSnapshot();
    if (sending.current || !owner.token || owner.generation !== generation) return;
    const mine = visit.current;
    const current = () => mine === visit.current && isAuthSessionCurrent(owner);
    sending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const value = await work(owner, current);
      if (current()) done(value);
    } catch (e) {
      if (current()) {
        say(telegramCopy(`err.${e instanceof TelegramError ? e.code : "failed"}`), true);
        failed?.();
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const read = async (owner: AuthSessionSnapshot, session: PhoneSession | null) => ({
    link: await telegram.link(owner.token!),
    waiting: session ? await telegram.waiting(owner, session) : null,
  });
  const showRead = (value: Awaited<ReturnType<typeof read>>) => {
    setLink(value.link);
    setWaiting(value.waiting);
    // The bot took the code: it is spent.
    if (value.link && code) setCode(null);
  };
  const refresh = () => run(owner => read(owner, phone), showRead, () => setWaiting(null));

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useFocusEffect(useCallback(() => {
    void refreshRef.current();
    const sub = AppState.addEventListener("change", state => {
      // The code links a chat to this account: not in an app-switcher picture. Coming back from Telegram reads again.
      if (state === "active") void refreshRef.current();
      else setCode(null);
    });
    return () => {
      sub.remove();
      visit.current++;
      setCode(null);
      setWaiting(null);
      setShown(null);
    };
  }, []));

  // Nothing the phone session showed outlives it, and a new one reads at once.
  const seen = useRef(phone);
  useEffect(() => {
    if (seen.current === phone) return;
    seen.current = phone;
    setCode(null);
    setWaiting(null);
    setShown(null);
    if (phone) void refreshRef.current();
  }, [phone]);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(null), Math.max(0, code.until - Date.now()));
    return () => clearTimeout(timer);
  }, [code]);

  const makeCode = (session: PhoneSession) => run(owner => telegram.code(owner, session), setCode);
  const end = () => run(async (owner, current) => {
    await telegram.unlink(owner.token!, current);
    return current() ? read(owner, phone) : null;
  }, value => {
    if (!value) return;
    showRead(value);
    setCode(null);
    setShown(null);
    say(telegramCopy("ended"));
  });
  const plan = (job: WaitingJob) => run(owner => telegram.plan(owner.token!, job), made => setShown({ job, plan: made }));
  const confirm = (session: PhoneSession, job: WaitingJob, approved: JobPlan) => {
    if (Date.now() >= job.confirmBefore) {
      setShown(null);
      setWaiting(w => w && { ...w, jobs: w.jobs.filter(j => j !== job) });
      say(telegramCopy("err.closed"), true);
      return;
    }
    // Yes was said once. Whatever comes back, the plan is gone and the list is read again before another try.
    const settle = () => {
      setShown(null);
      setWaiting(w => w && { ...w, jobs: w.jobs.filter(j => j !== job) });
    };
    void run((owner, current) => telegram.confirm(owner, session, job, approved, current),
      () => { settle(); say(telegramCopy("started")); }, settle);
  };
  const decide = (ask: WaitingDecision) => {
    const { approvalId, updateId, decision, until } = ask;
    const tap = bindApprovalTap(approvalId, getAuthSessionSnapshot(), { updateId, decision, until });
    if (tap) router.push({ pathname: "/approval/[id]", params: { id: approvalId, tap } });
  };

  const primary = { color: colors.textPrimary };
  const muted = { color: colors.textMuted };
  const signs = (id: string) => PHONE_APPROVAL_SESSIONS && APPROVAL_PUSH_DETAIL && id.startsWith("p16_") &&
    phoneMatches(phone, getAuthSessionSnapshot());
  return (
    <View style={{ gap: 16 }}>
      <Text style={muted}>{telegramCopy("intro")}</Text>
      {notice && (
        <Text accessibilityLiveRegion="polite" role={notice.error ? "alert" : undefined}
          style={{ color: notice.error ? colors.danger : colors.textPrimary }}>{notice.text}</Text>
      )}
      <GlassCard style={{ gap: 10 }}>
        <Text style={primary}>
          {link === undefined ? t(busy ? "common.loading" : "common.error") : link
            ? telegramCopy("linked", { date: formatDate(link.expiresAt, { day: "numeric", month: "long", year: "numeric" }) })
            : telegramCopy("notLinked")}
        </Text>
        {link && <Button variant="ghost" disabled={busy} onPress={() => void end()}>{telegramCopy("unlink")}</Button>}
        {phone && !code && <Button variant="ghost" disabled={busy} onPress={() => void makeCode(phone)}>{telegramCopy("getCode")}</Button>}
        {phone && code && <>
          <Text style={muted}>{telegramCopy("codeHelp")}</Text>
          <Text selectable style={{ ...primary, ...LTR_TEXT }}>{"/start " + code.code}</Text>
          {code.url && <Button onPress={() => void openExternalUrl(code.url!)}>{telegramCopy("open")}</Button>}
        </>}
      </GlassCard>
      {!phone && <Text style={muted}>{telegramCopy("verify")}</Text>}
      <ApprovalPhonePanel key={generation} generation={generation} />
      {phone && waiting && (
        <View style={{ gap: 10 }}>
          <Text role="heading" style={{ ...primary, fontWeight: "600" }}>{telegramCopy("waiting")}</Text>
          {!waiting.jobs.length && !waiting.decisions.length && <Text style={muted}>{telegramCopy("none")}</Text>}
          {waiting.jobs.map(job => (
            <GlassCard key={job.updateId} style={{ gap: 10 }}>
              <Text style={primary}>{visible(job.message).map(piece => piece.text).join("")}</Text>
              {shown?.job !== job
                ? <Button variant="ghost" disabled={busy} onPress={() => void plan(job)}>{telegramCopy("review")}</Button>
                : !shown.plan ? <Text style={muted}>{telegramCopy("notJob")}</Text>
                  : <Plan plan={shown.plan} busy={busy} confirm={() => confirm(phone, job, shown.plan!)} cancel={() => setShown(null)} />}
            </GlassCard>
          ))}
          {waiting.decisions.map(ask => (
            <GlassCard key={ask.updateId} style={{ gap: 10 }}>
              <Text style={primary}>{telegramCopy(ask.decision === "APPROVED" ? "wantApprove" : "wantReject")}</Text>
              {signs(ask.approvalId)
                ? <Button variant="ghost" disabled={busy} onPress={() => decide(ask)}>{telegramCopy("decide")}</Button>
                : <>
                  <Text style={muted}>{telegramCopy("cannotSign")}</Text>
                  <Button variant="ghost" onPress={() => router.push("/(tabs)/approvals")}>{t("tab.approvals")}</Button>
                </>}
            </GlassCard>
          ))}
        </View>
      )}
      <Button variant="ghost" loading={busy} onPress={() => { setShown(null); void refresh(); }}>{telegramCopy("refresh")}</Button>
    </View>
  );
}

/** Everything the confirmation covers: the server recomputes this plan and refuses a changed one. */
function Plan({ plan, busy, confirm, cancel }: { plan: JobPlan; busy: boolean; confirm: () => void; cancel: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  const primary = { color: colors.textPrimary };
  const muted = { color: colors.textMuted };
  return (
    <>
      <Text role="heading" style={{ ...primary, fontWeight: "600" }}>{plan.title}</Text>
      <Text style={primary}>{plan.goal}</Text>
      {plan.steps.map((step, i) => (
        <Text key={i} style={primary}>{`${i + 1}. ${step.title}${step.needsApproval ? ` (${telegramCopy("needsApproval")})` : ""}`}</Text>
      ))}
      <Text style={primary}>
        {plan.cost ? telegramCopy("cost", { cost: `${formatCost(plan.cost.low)} – ${formatCost(plan.cost.high)}` }) : telegramCopy("costUnknown")}
      </Text>
      {plan.warnings.map((warning, i) => <Text key={i} style={muted}>{warning}</Text>)}
      {plan.needsApproval && <Text style={{ color: colors.danger }}>{telegramCopy("risky")}</Text>}
      <Button loading={busy} onPress={confirm}>{telegramCopy("confirm")}</Button>
      <Button variant="ghost" disabled={busy} onPress={cancel}>{t("common.cancel")}</Button>
    </>
  );
}
