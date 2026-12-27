import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Platform, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { announceCommand } from "../lib/announceCommand";
import type { AuthSessionSnapshot } from "../lib/api";
import { PHONE_APPROVAL_SESSIONS } from "../lib/approvalPhone";
import { phoneMatches, type PhoneSession } from "../lib/approvalRecipient";
import { APPROVAL_PUSH_DETAIL, bindApprovalTap, endChatAsk } from "../lib/approvalTarget";
import { LTR_TEXT } from "../lib/bidi";
import { formatCost } from "../lib/chat";
import { formatDate, useT } from "../lib/i18n";
import { connectPhoneText } from "../lib/phoneProofCopy";
import { openExternalUrl } from "../lib/safeOpenUrl";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import {
  telegram, TelegramError, type ChatLink, type JobPlan, type LinkCode, type OpenedJob, type TelegramFault, type WaitingDecision, type WaitingJob,
} from "../lib/telegramChannel";
import { telegramCopy } from "../lib/telegramCopy";
import { spokenText } from "../lib/exactText";
import { useTheme } from "../lib/useTheme";
import { useApprovalPhone } from "./ApprovalPhone";
import { ApprovalPhonePanel } from "./ApprovalPhonePanel";
import { Button } from "./Button";
import { ExactLine, ExactText, own } from "./ExactText";
import { GlassCard } from "./GlassCard";

type Waiting = { jobs: WaitingJob[]; decisions: WaitingDecision[]; more: boolean };
/** What a yes would mean. `opened` only for a question that waits; `fault`: it was opened, but its plan could not be read. */
type Shown = { job: WaitingJob; plan: JobPlan | null; opened?: OpenedJob; fault?: TelegramFault };
/** The question is still open after these, and the screen shows it again. */
const staysOpen = (fault: TelegramFault | null | undefined) => fault === "kept" || fault === "changed";

/** How the last yes ended, null: started. Kept outside the screen: it may come after the person left it, and must not be lost. */
type Outcome = Readonly<{ generation: number; fault: TelegramFault | null }>;
let lastOutcome: Outcome | null = null;
const watchers = new Set<() => void>();
const setOutcome = (next: Outcome | null) => { lastOutcome = next; watchers.forEach(fn => fn()); };
const watchOutcome = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
const readOutcome = () => lastOutcome;

/**
 * AJS-10: link a Telegram chat, and answer here what was asked for there. Seeing and ending the
 * link needs the sign-in only; a code, the waiting messages and every yes also need the live
 * phone session (password, five minutes). `onMessage`: a message now stands at the top of the
 * panel; the buttons it answers may be far below it, so the screen brings it into view.
 */
export function TelegramPanel({ generation, onMessage }: { generation: number; onMessage?: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const phone = useApprovalPhone();
  /** undefined: not read yet. */
  const [link, setLink] = useState<ChatLink | null | undefined>(undefined);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean; reading?: boolean } | null>(null);
  /** One number per visit of the screen: a late answer for an earlier one is dropped. */
  const visit = useRef(0);
  const sending = useRef(false);
  /** A refresh was asked for while another request ran: it follows that one. */
  const again = useRef(false);
  const focused = useRef(false);
  const stored = useSyncExternalStore(watchOutcome, readOutcome, readOutcome);
  const outcome = stored?.generation === generation ? stored : null;

  const faultText = (fault: TelegramFault) => fault === "blocked" ? t("chat.errOfflineBlocked")
    : fault === "connect" ? connectPhoneText("CALLER_IDENTITY_REQUIRED") ?? telegramCopy("err.failed") : telegramCopy(`err.${fault}`);
  const outcomeText = outcome && (outcome.fault ? faultText(outcome.fault) : telegramCopy("started"));
  const say = (text: string, error = false, reading = false, quiet = false) => {
    setNotice({ text, error, reading });
    // Not asked for by a tap: the person may be reading further down.
    if (!quiet) onMessage?.();
    // Android reads the live region below.
    if (Platform.OS === "ios") announceCommand(text);
  };

  /** One request at a time. `done` and `failed` run only while this visit and sign-in are still current. */
  async function run<T>(work: (owner: AuthSessionSnapshot, current: () => boolean) => Promise<T>, done: (value: T) => void, failed?: (fault: TelegramFault) => void, reading = false, quiet = false) {
    const owner = getAuthSessionSnapshot();
    if (sending.current || !owner.token || owner.generation !== generation) return;
    const mine = visit.current;
    const current = () => mine === visit.current && isAuthSessionCurrent(owner);
    sending.current = true;
    setBusy(true);
    if (!quiet) setNotice(null);
    try {
      const value = await work(owner, current);
      if (current()) done(value);
    } catch (e) {
      if (current()) {
        const fault = e instanceof TelegramError ? e.code : "failed";
        say(faultText(fault), true, reading, quiet);
        failed?.(fault);
      }
    } finally {
      sending.current = false;
      setBusy(false);
      if (again.current) {
        again.current = false;
        refreshRef.current();
      }
    }
  }

  const heard = useRef(outcome);
  /** `quiet`: not asked for by a tap, so what the screen says now stays. */
  const refresh = (quiet: boolean) => {
    if (sending.current) { again.current = true; return; }
    void run(async (owner, current) => {
      // Shown as soon as it is known: a failure below does not hide it.
      const now = await telegram.link(owner.token!);
      if (!current()) return null;
      setLink(now);
      // The bot took the code: it is spent.
      if (now) setCode(null);
      // A new link knows nothing of what was asked for through the old one.
      if (!now || (link && link.linkedAt !== now.linkedAt)) endChatAsk();
      // Renewing the sign-in above ends the phone session. That is no refusal: the screen asks for the password again.
      if (!phone?.active()) return null;
      try {
        const open = await telegram.waiting(owner, phone);
        if (current()) endChatAsk(open.decisions.map(d => d.updateId));
        return open;
      }
      catch (e) { if (!phone.active()) return null; throw e; }
    }, value => {
      setWaiting(value);
      // Reading works again. What another request said stays: it may not have been seen yet.
      setNotice(n => n?.reading ? null : n);
    }, () => setWaiting(null), true, quiet);
  };

  const refreshRef = useRef(() => refresh(true));
  refreshRef.current = () => { if (focused.current) refresh(true); };
  useFocusEffect(useCallback(() => {
    focused.current = true;
    // It came while the person was away, and the screen may still stand further down.
    if (readOutcome()) onMessage?.();
    refreshRef.current();
    const sub = AppState.addEventListener("change", state => {
      // The code links a chat to this account: not in an app-switcher picture. Coming back from Telegram reads again.
      if (state === "active") refreshRef.current();
      else setCode(null);
    });
    return () => {
      sub.remove();
      focused.current = false;
      // Seen on this visit: it must not stand above the next job.
      if (heard.current && heard.current === readOutcome()) setOutcome(null);
      visit.current++;
      again.current = false;
      setNotice(null);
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
    if (phone) refreshRef.current();
  }, [phone]);
  // The answer to a yes, also when it comes after the person left and came back: said, and the list is read again.
  useEffect(() => {
    if (heard.current === outcome) return;
    heard.current = outcome;
    if (!outcomeText || !focused.current) return;
    if (Platform.OS === "ios") announceCommand(outcomeText);
    onMessage?.();
    if (staysOpen(outcome?.fault)) return;
    setShown(null);
    refreshRef.current();
  }, [outcome]);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(null), Math.max(0, code.until - Date.now()));
    return () => clearTimeout(timer);
  }, [code]);

  const makeCode = (session: PhoneSession) => run(owner => telegram.code(owner, session), setCode);
  const end = () => run((owner, current) => telegram.unlink(owner.token!, current), () => {
    // Ended for certain. Nothing asked for in that chat is open any more.
    endChatAsk();
    setLink(null);
    setCode(null);
    setShown(null);
    setWaiting(w => w && { jobs: [], decisions: [], more: false });
    say(telegramCopy("ended"));
  });
  const drop = (job: WaitingJob) => {
    setShown(null);
    setWaiting(w => w && { ...w, jobs: w.jobs.filter(j => j.updateId !== job.updateId) });
  };
  /** Everything a yes would mean, read now. */
  const look = async (owner: AuthSessionSnapshot, session: PhoneSession, job: WaitingJob): Promise<Shown> => {
    if (!job.waits) return { job, plan: await telegram.plan(owner.token!, job) };
    const opened = await telegram.open(owner, session, job);
    if (!opened.shown) return { job: opened.job, opened, plan: null };
    // Without its plan nothing can be started, but the question is still there: it can be refused.
    try { return { job: opened.job, opened, plan: await telegram.plan(owner.token!, opened.job) }; }
    catch (e) { if (!(e instanceof TelegramError)) throw e; return { job: opened.job, opened, plan: null, fault: e.code }; }
  };
  const plan = (session: PhoneSession, job: WaitingJob) => {
    setOutcome(null);
    return run(owner => look(owner, session, job), next => {
      setShown(next);
      if (next.fault && Platform.OS === "ios") announceCommand(faultText(next.fault));
    }, fault => {
      if (fault !== "closed" && fault !== "unavailable") return;
      // It is not there any more: the list is read again, so nobody taps on it a second time.
      setShown(null);
      again.current = true;
    });
  };
  const decline = (session: PhoneSession, job: WaitingJob) => {
    setOutcome(null);
    // Whatever comes back, the list is read again: it says what is still open.
    return run(owner => telegram.decline(owner, session, job), () => { drop(job); say(telegramCopy("declined")); again.current = true; },
      () => { setShown(null); again.current = true; });
  };
  const confirm = (session: PhoneSession, { job, opened }: Shown, approved: JobPlan) => {
    if (Date.now() >= job.confirmBefore) {
      drop(job);
      say(telegramCopy("err.closed"), true);
      return;
    }
    // Yes was said once. Whatever comes back, the plan is gone and the list is read again before another try.
    // Only a question that stays open is read and shown again at once: the next yes is for what stands there then.
    setOutcome(null);
    void run(async (owner, current) => {
      let fault: TelegramFault | null = null;
      let next: Shown | null = null;
      try { await telegram.confirm(owner, session, job, approved, current, opened?.shown ?? undefined); }
      catch (e) { fault = e instanceof TelegramError ? e.code : "unconfirmed"; }
      // Asked the older way: an older server holds the yes together with this plan, so the same card stays and nothing is read anew.
      if (fault === "kept" && !job.waits) next = { job, plan: approved };
      else if (fault === "kept") {
        try {
          next = await look(owner, session, job);
          if (next.opened?.shown !== opened?.shown || (!next.fault && next.plan?.planHash !== approved.planHash)) fault = "changed";
        } catch (e) { if (e instanceof TelegramError && e.code === "closed") fault = "notStarted"; }
      }
      // For this sign-in only, but also when the person has left the screen.
      if (isAuthSessionCurrent(owner)) setOutcome({ generation, fault });
      return { next, open: staysOpen(fault) };
    }, ({ next, open }) => { if (open) setShown(next); else drop(job); });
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
      {outcomeText && (
        <Text accessibilityLiveRegion="polite" role={outcome?.fault ? "alert" : undefined}
          style={{ color: outcome?.fault ? colors.danger : colors.textPrimary }}>{outcomeText}</Text>
      )}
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
      <ApprovalPhonePanel key={generation} generation={generation} verifyLabel={telegramCopy("password")} />
      {phone && waiting && (
        <View style={{ gap: 10 }}>
          <Text role="heading" style={{ ...primary, fontWeight: "600" }}>{telegramCopy("waiting")}</Text>
          {!waiting.jobs.length && !waiting.decisions.length && <Text style={muted}>{telegramCopy("none")}</Text>}
          {waiting.jobs.some(job => job.waits) && <Text style={muted}>{telegramCopy("stays")}</Text>}
          {waiting.jobs.map(job => (
            <GlassCard key={job.updateId} style={{ gap: 10 }}>
              <ExactText text={job.message} />
              {shown?.job.updateId !== job.updateId
                ? <Button variant="ghost" disabled={busy} onPress={() => void plan(phone, job)}
                  accessibilityLabel={`${telegramCopy("review")}: ${spokenText(job.message, t)}`}>{telegramCopy("review")}</Button>
                : <>
                  {shown.opened?.company && <ExactLine parts={[own(`${telegramCopy("company")}: `), shown.opened.company]} />}
                  {shown.opened?.agent && <ExactLine parts={[own(`${telegramCopy("agent")}: `), shown.opened.agent]} />}
                  {shown.plan
                    ? <Plan plan={shown.plan} busy={busy} confirm={() => confirm(phone, shown, shown.plan!)} cancel={() => setShown(null)} />
                    : shown.fault
                      ? <>
                        <Text accessibilityLiveRegion="polite" role="alert" style={{ color: colors.danger }}>{faultText(shown.fault)}</Text>
                        <Button variant="ghost" disabled={busy} onPress={() => void plan(phone, job)}
                          accessibilityLabel={`${telegramCopy("review")}: ${spokenText(job.message, t)}`}>{telegramCopy("review")}</Button>
                      </>
                      : <Text style={muted}>{telegramCopy(shown.opened && !shown.opened.shown ? "onlyNo" : "notJob")}</Text>}
                  {shown.opened && <Button variant="ghost" disabled={busy} onPress={() => void decline(phone, job)}
                    accessibilityLabel={`${telegramCopy("decline")}: ${spokenText(job.message, t)}`}>{telegramCopy("decline")}</Button>}
                </>}
            </GlassCard>
          ))}
          {waiting.more && <Text style={muted}>{telegramCopy("more")}</Text>}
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
      <Button variant="ghost" loading={busy} onPress={() => { setShown(null); setOutcome(null); refresh(false); }}>{telegramCopy("refresh")}</Button>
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
      <ExactText header line text={plan.title} style={{ fontWeight: "600" }} />
      <ExactText text={plan.goal} />
      {plan.steps.map((step, i) => (
        <ExactLine key={i} parts={[own(`${i + 1}. `), step.title, ...(step.needsApproval ? [own(` (${telegramCopy("needsApproval")})`)] : [])]} />
      ))}
      <Text style={primary}>
        {plan.cost ? telegramCopy("cost", { cost: `${formatCost(plan.cost.low)} – ${formatCost(plan.cost.high)}` }) : telegramCopy("costUnknown")}
      </Text>
      {plan.warnings.map((warning, i) => <ExactText key={i} line text={warning} style={muted} />)}
      {plan.needsApproval && <Text style={{ color: colors.danger }}>{telegramCopy("risky")}</Text>}
      <Button loading={busy} onPress={confirm}>{telegramCopy("confirm")}</Button>
      <Button variant="ghost" disabled={busy} onPress={cancel}>{t("common.cancel")}</Button>
    </>
  );
}
