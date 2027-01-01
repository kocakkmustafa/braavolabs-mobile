import { useCallback, useRef, useState } from "react";
import { AppState, NativeModules, Platform, ScrollView, Text, View } from "react-native";
import { Redirect, useNavigation, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { readPairedChange } from "../../lib/pairedReview";
import { readExecutionResult, type BoundEffect, type ExecutionResult, type SignedDecision } from "../../lib/executionResult";
import { executionCopy } from "../../lib/executionResultCopy";
import { lookUpDecision, NOT_ALLOWED, NOT_SENT, NOT_TAKEN, settledByEarlier, submitDecision, visitDecision, type DecisionView } from "../../lib/approvalDecisionFlow";
import { connectWatch, forgetWatch, offerToWatch, watchDecide, watchLink, watchOffer, watchReviews, type WatchBridge } from "../../lib/watchLink";
import { watchCopy } from "../../lib/watchCopy";
import { sitePermissionCopy, type SitePermission } from "../../lib/sitePermission";
import { phoneControlCopy, type PhoneControl } from "../../lib/phoneControl";
import { ApprovalCard } from "../(tabs)/approvals";
import { externalControlView } from "../../lib/externalAutomation";
import { externalCopy } from "../../lib/externalAutomationCopy";
import { decisionKey, readDecision, useDecision, useHeldControls } from "../../lib/externalDecisionState";
import { HeldControls } from "../../components/ExternalAutomationPanel";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { SaidLine } from "../../components/SaidLine";
import { decisionHintCopy } from "../../lib/decisionHintCopy";
import { APPROVAL_PUSH_DETAIL, matchesApprovalTap, validTarget } from "../../lib/approvalTarget";
import { holdStop } from "../../lib/signedStop";
import { useApprovalPhone } from "../../components/ApprovalPhone";
import { phoneMatches, readRecipientTarget, verifyRecipient, type PhoneSession } from "../../lib/approvalRecipient";
import { api, type Approval } from "../../lib/api";
import { getTabDecisions, getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { useTheme } from "../../lib/useTheme";
import { useT } from "../../lib/i18n";
import { computerReviewCopy } from "../../lib/computerReviewCopy";
import type { GrantReview as Review } from "../../lib/computerReview";
import { commandReviewCopy } from "../../lib/commandReviewCopy";
import { CommandReview } from "../../components/CommandReview";
import { ComputerReview } from "../../components/ComputerReview";
import { ComputerClick } from "../../components/ComputerClick";
import { ExactText } from "../../components/ExactText";
import type { ComputerClick as Click } from "../../lib/computerClick";

export default function ApprovalRoute() {
  const { id, tap } = useLocalSearchParams();
  const [owner] = useState(getAuthSessionSnapshot);
  const phone = useApprovalPhone();
  const [initialPhone] = useState(phone);
  const generation = useAppStore(s => s.sessionGeneration);
  const token = useAppStore(s => s.token);
  const tenant = useAppStore(s => s.tenantId);
  const user = useAppStore(s => s.user?.id);
  if (!APPROVAL_PUSH_DETAIL || initialPhone !== phone || !phoneMatches(phone, owner) ||
      !validTarget(id) || typeof tap !== "string" || !matchesApprovalTap(id, owner, tap) ||
      token !== owner.token || generation !== owner.generation || tenant !== owner.tenantId || user !== owner.userId) {
    return <Redirect href="/(tabs)/approvals" />;
  }
  return <Target phone={phone} key={tap} id={id} tap={tap} owner={owner} />;
}

// Only the most recent authenticated tap can be current. Retain its pin
// across blur, background and remount, without retaining the snapshot.
/** `signUntil`: the end of the signature of a control that nobody started to answer (OTO-02). */
let pin: { tap: string; binding: string; rejected: boolean; signUntil?: number } | undefined;

function Target({ id, owner, tap, phone }: { phone: PhoneSession; id: string; tap: string; owner: ReturnType<typeof getAuthSessionSnapshot> }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const navigation = useNavigation();
  const { isCurrentVisit } = useDisclosureLink(navigation);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Approval | "loading" | "error" | "missing">("loading");
  const [change, setChange] = useState<string | null>(null);
  const [action, setAction] = useState<{ submit(choice: "APPROVED" | "REJECTED"): void } | null>(null);
  const [outcome, setOutcome] = useState<"APPROVED" | "REJECTED" | null>(null);
  // A decision of this approval was sent (by this or an earlier visit) and is on its way,
  // or its answer was lost: then `check` looks it up.
  const [inFlight, setInFlight] = useState<{ state: "pending" | "unknown"; looking: boolean; check(): void } | null>(null);
  // ONY-01: an execution grant's result, matched to the signed effect and receipt.
  const [executesOnce, setExecutesOnce] = useState(false);
  // ONY-06: the site permission the signed bytes ask for.
  const [site, setSite] = useState<SitePermission | null>(null);
  // OTO-02: the automation the signed bytes pause or resume.
  /** OTO-02: only the time of this signature is over; the control itself still waits and gives a new one. */
  const [signEnded, setSignEnded] = useState(false);
  /** OTO-02: why the last answer did not count (nothing was sent, or the budget held it back). */
  const [budget, setBudget] = useState<string | null>(null);
  const [phoneControl, setPhoneControl] = useState<PhoneControl | null>(null);
  // BIL-02 e, EK2-04: what the computer will type, press, scroll or run, to read before the yes.
  const [computer, setComputer] = useState<Review | null>(null);
  // BIL-05: where it will click. `picture` holds whether its picture is on the screen now.
  const [click, setClick] = useState<Click | null>(null);
  const [picture] = useState(() => ({ shown: false }));
  const [canApprove, setCanApprove] = useState(false);
  const onPicture = useCallback((shown: boolean) => { picture.shown = shown; setCanApprove(shown); }, [picture]);
  // MOB-12: the same review on the Watch. `run` connects it or offers the review again.
  const [watch, setWatch] = useState<{ note: "offered" | "lost" | "notSent" | null; run: (() => void) | null } | null>(null);
  const [execution, setExecution] = useState<{ result: ExecutionResult | "loading"; check(): void } | null>(null);
  const visible = useRef<{ row: Approval; current: () => boolean } | null>(null);
  useFocusEffect(useCallback(() => {
    let sending = false;
    let left = false;
    let visit = 0;
    let stopVisit: (() => void) | undefined;
    let renewal: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let stopWatch: (() => void) | undefined;
    let onScreen = new AbortController();
    // After a Watch that did not answer or sent nothing, the person asks again: no offer by itself.
    let watchNote: "lost" | "notSent" | null = null;
    let budgetNote: string | null = null;
    const decisions = getTabDecisions();
    const clear = () => {
      visit++;
      onScreen.abort();
      onScreen = new AbortController();
      sending = false;
      stopVisit?.();
      stopVisit = undefined;
      stopWatch?.();
      stopWatch = undefined;
      setWatch(null);
      setAction(null);
      setOutcome(null);
      setInFlight(null);
      setExecutesOnce(false);
      setSite(null);
      setPhoneControl(null);
      setSignEnded(false);
      setBudget(null);
      setComputer(null);
      setClick(null);
      onPicture(false);
      setExecution(null);
      clearTimeout(expiry);
      clearTimeout(renewal);
      setChange(null);
      visible.current = null;
      setResult("loading");
    };
    // An answer became known for a visit that is over: the one on the screen now shows it, unless it follows it already.
    const catchUp = () => {
      if (!left && !sending && !stopVisit && AppState.currentState === "active") load();
    };
    function load() {
      clear();
      if (!phoneMatches(phone, owner) || !matchesApprovalTap(id, owner, tap)) {
        setResult("missing");
        return;
      }
      const ticket = visit;
      const current = () => ticket === visit && phoneMatches(phone, owner) && AppState.currentState === "active" &&
        matchesApprovalTap(id, owner, tap) && isAuthSessionCurrent(owner) && getAuthSessionSnapshot().token === owner.token;
      // Shows the decision outcome and, for an execution grant, reads the result
      // from the server (never from what was shown before). Also used when the
      // user comes back to the screen after leaving it.
      const showOutcome = (choice: "APPROVED" | "REJECTED", effect: BoundEffect | null | undefined, signed: SignedDecision | null) => {
        setOutcome(choice);
        if (!effect || !signed) return;
        // Read only while this outcome stays on screen for the same account.
        const shown = visit;
        const live = () => shown === visit && AppState.currentState === "active" && isAuthSessionCurrent(owner) &&
          getAuthSessionSnapshot().token === owner.token && !phone.signal.aborted;
        let reading = false;
        const check = () => {
          if (reading || !live()) return;
          reading = true;
          setExecution({ result: "loading", check });
          void readExecutionResult(effect, signed, owner.token, phone.signal).then(result => {
            reading = false;
            if (live()) setExecution({ result, check });
          });
        };
        check();
      };
      if (id.startsWith("p16_")) {
        const read = () => readPairedChange(id, owner, api, phone, current, async body => {
          const crypto = await import("expo-crypto");
          return crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, body);
        });
        const lookUp = () => void lookUpDecision(id, owner, phone, async () => !!await read() && current());
        // A decision of this approval may be on its way, or done from an earlier visit.
        const apply = (view: DecisionView) => {
          if (ticket !== visit) return;
          if (view.state === "pending" || view.state === "unknown") {
            setInFlight({ state: view.state, looking: view.state === "unknown" && view.looking,
              check: () => { if (current()) lookUp(); } });
            return;
          }
          if (view.state === "done") { setInFlight(null); showOutcome(view.choice, view.effect, view.signed); return; }
          // Nothing was recorded, as this visit now knows: the review opens again, with the reason.
          if (view.say) {
            if (pin?.tap === tap) pin.rejected = false;
            budgetNote = view.say;
            if (AppState.currentState === "active") load();
            else clear();
            return;
          }
          revoke();
        };
        const earlier = visitDecision(id, owner, phone, apply);
        if (earlier.view.state !== "none") {
          stopVisit = earlier.stop;
          apply(earlier.view);
          // A visit to a lost answer asks once by itself; after that the person asks.
          if (earlier.view.state === "unknown") lookUp();
          return;
        }
        if (pin?.tap === tap && pin.rejected) return revoke();
        expiry = setTimeout(revoke, 10000);
        void read().then(review => {
          if (ticket !== visit) return;
          if (!current() || !review || decisions.settled.has(id) || review.expiresAtMs <= Date.now()) return revoke();
          if (pin?.tap !== tap) pin = { tap, binding: review.binding, rejected: false };
          if (pin.rejected || pin.binding !== review.binding) {
            pin.rejected = true;
            return revoke();
          }
          setComputer(review.computer ?? null);
          setClick(review.click ?? null);
          setChange(review.text);
          setBudget(budgetNote);
          // OFF by default. Asked here, not at Stop: a host end revokes the delivery.
          void holdStop(review.delivery, owner, phone);
          setExecutesOnce(!!review.execution);
          setSite(review.site ?? null);
          setPhoneControl(review.control ?? null);
          if (review.control) pin.signUntil = review.expiresAtMs;
          const eligible = () => current() && navigation.isFocused() && !decisions.settled.has(id) &&
            pin?.tap === tap && pin.binding === review.binding && Date.now() < review.expiresAtMs;
          const hide = () => {
            sending = true;
            clearTimeout(renewal);
            clearTimeout(expiry);
            stopWatch?.();
            stopWatch = undefined;
            setWatch(null);
            setChange(null);
            setAction(null);
            setBudget(null);
            budgetNote = null;
          };
          const showOnWatch = () => {
            const bridge = NativeModules.BraavoWatchStatus as WatchBridge | undefined;
            // A site permission and a pause or resume are asked in the phone's own words, so they stay on the phone.
            if (review.site || review.control || !phone.confirmWatch || typeof bridge?.nextTap !== "function") return;
            const again = () => {
              if (sending || !eligible() || pin?.rejected) return;
              watchNote = null;
              if (watchLink(phone)) return offer();
              hide();
              void connectWatch(bridge, owner, phone, onScreen.signal).then(ok => {
                if (ticket !== visit) return;
                if (!ok) watchNote = "lost";
                // While the app is inactive nothing is drawn; coming back to the front loads it.
                if (AppState.currentState === "active") load();
                else clear();
              });
            };
            const offer = () => {
              const link = watchLink(phone);
              if (!link || watchNote) return setWatch({ note: watchNote, run: again });
              setWatch({ note: "offered", run: null });
              const shown = watchOffer(id, review.text, link.approvals && !review.computer && !review.click);
              stopWatch = offerToWatch(link, shown,
                () => !sending && eligible(), choice => {
                  if (sending || !eligible() || !pin || pin.rejected) return;
                  // The pin stays as it is until something was sent: leaving before that opens the review again.
                  hide();
                  const { execution, delivery } = review;
                  void submitDecision({ id, owner, phone, choice, visible: eligible, here: () => current() && navigation.isFocused(),
                    review: { execution, decide: watchDecide(link, { id, round: shown.round, actionHash: delivery.actionHash, owner, phone, visit: onScreen.signal }) } }).then(done => {
                    if (done.known && pin?.tap === tap) pin.rejected = true;
                    if (ticket !== visit) {
                      if (done.known) catchUp();
                      return;
                    }
                    // Nothing left this phone, so the request is as open as before.
                    if (!done.known) watchNote = "notSent";
                    budgetNote = done.say ?? null;
                    if (AppState.currentState === "active") load();
                    else clear();
                  });
                }, keyGone => {
                  if (keyGone) forgetWatch(phone);
                  watchNote = "lost";
                  if (ticket === visit && !sending) setWatch({ note: "lost", run: again });
                });
            };
            offer();
          };
          if (Platform.OS === "ios" && watchReviews()) showOnWatch();
          if (phone.confirmDecision && typeof review.decide === "function") setAction({
            async submit(choice) {
              if (sending || !eligible() || !pin || pin.rejected) return;
              // No yes to a click whose picture is not on the screen. A no is always possible.
              if (choice === "APPROVED" && review.click && !picture.shown) return;
              pin.signUntil = undefined;
              // The pin stays as it is until something was sent: leaving before that opens the review again.
              hide();
              // Only the check before the POST depends on the screen: the outcome is kept for
              // a later visit, and drawn here only when this visit is still on screen.
              const here = () => current() && navigation.isFocused();
              const done = await submitDecision({ id, owner, phone, review, choice, visible: eligible, here });
              if (done.known && pin?.tap === tap) pin.rejected = true;
              // Nothing was sent, or the budget held it back: the same review, with the reason. The next answer comes from a tap.
              if (!done.known) budgetNote = done.say ?? NOT_SENT;
              if (ticket !== visit) {
                // The app was away while the person signed and is back: say it on what is shown now.
                if (done.known) catchUp();
                else if (!sending) setBudget(budgetNote);
                return;
              }
              if (!done.known) {
                if (AppState.currentState === "active") load();
                else clear();
                return;
              }
              // The record now says what is known: the outcome, or that the answer was lost.
              // While the app is inactive nothing is drawn; coming back to the front loads it.
              if (done.show) load();
              else clear();
            },
          });
          const renew = () => {
            if (ticket !== visit) return;
            if (!current() || Date.now() >= review.expiresAtMs) return revoke();
            clearTimeout(expiry);
            expiry = setTimeout(revoke, Math.min(10000, review.expiresAtMs - Date.now()));
            renewal = setTimeout(async () => {
              const next = await read().catch(() => null);
              if (sending || ticket !== visit) return;
              if (!current() || !next || next.binding !== review.binding || pin?.tap !== tap || pin.rejected) {
                if (pin?.tap === tap) pin.rejected = true;
                return revoke();
              }
              renew();
            }, 5000);
          };
          renew();
        }).catch(() => { if (ticket === visit) revoke(); });
        return;
      }
      void readRecipientTarget(id, owner, api, phone, current).then(row => {
        if (!current()) return;
        // The server proves a signed review only, and a site question has its sign and its no on the list: there the person can finish.
        // A control that was answered here stays, and says below what became of it.
        const answered = ["sending", "checking", "done"].includes(readDecision(decisionKey(owner.generation, id)).k);
        if ((!row || row.siteQuestion) && !answered && !decisions.settled.has(id)) {
          router.replace("/(tabs)/approvals");
          return;
        }
        if (row?.status !== "PENDING" || decisions.settled.has(id)) {
          setResult("missing");
          return;
        }
        visible.current = { row, current };
        setResult(row);
      }).catch(() => { if (current()) setResult("error"); });
    }
    const off = decisions.subscribe(changed => {
      if (changed !== id) return;
      clear();
      setResult("missing");
    });
    const revoke = () => {
      // Also when the time ended while the app was away. After an answer was started nothing is said about it.
      const signUntil = pin?.tap === tap && pin.signUntil && Date.now() >= pin.signUntil ? pin.signUntil : undefined;
      if (id.startsWith("p16_") && matchesApprovalTap(id, owner, tap)) {
        pin = { tap, binding: "", rejected: true, signUntil };
      }
      // The last tap sent nothing, and the review does not open again: that is what the person has to know.
      const unsent = budgetNote === NOT_SENT || budgetNote === NOT_TAKEN || budgetNote === NOT_ALLOWED ? budgetNote : null;
      clear();
      if (unsent) setBudget(unsent);
      setSignEnded(!!signUntil);
      setResult("missing");
      // An answer that was lost before may have arrived after all: then that is what is shown.
      if (id.startsWith("p16_")) void settledByEarlier(id, owner, phone).then(yes => { if (yes) catchUp(); });
    };
    phone.signal.addEventListener("abort", revoke);
    const sub = AppState.addEventListener("change", state => {
      // iOS authentication briefly goes inactive. The snapshot is already hidden.
      if (sending && (state === "active" || (state === "inactive" && Platform.OS === "ios"))) return;
      if (state === "active") load();
      else clear();
    });
    if (AppState.currentState === "active") load();
    return () => { phone.signal.removeEventListener("abort", revoke); off(); sub.remove(); left = true; clear(); };
  }, [id, owner, tap, phone, retry, navigation, router, onPicture, picture]));

  // MOB-14: a control decided on this screen says what became of it, or that it is on its way, once its card is gone.
  const decision = useDecision(decisionKey(owner.generation, id));
  const control = result === "missing" ? decision : null;
  // With an unknown result the card can still look.
  const held = useHeldControls(owner.generation, []).filter(h => h.view.approvalId === id);
  const settledControl = control?.k === "done" ? (control.r === "refused" ? null : control.r) : control?.k === "sending" || control?.k === "checking" ? "sending" : null;

  // What a yes does: on the page above the buttons, and read out with Approve.
  const notice = computer ? ("command" in computer ? commandReviewCopy("notice") : computerReviewCopy("notice")) : click ? computerReviewCopy("clickNotice") : site ? sitePermissionCopy(site) : phoneControl ? phoneControlCopy(phoneControl) : executesOnce ? executionCopy("notice") : t("pair.reviewOnly");

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <BackHeader title={t("tab.approvals")} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        {outcome ? (
          <SaidLine>{t(outcome === "APPROVED" ? "status.approved" : "status.rejected")}</SaidLine>
        ) : inFlight ? (
          <SaidLine>{executionCopy(inFlight.state === "pending" ? "sending" : "unknown")}</SaidLine>
        ) : change !== null && computer ? <>
          {"command" in computer ? <CommandReview review={computer} /> : <ComputerReview review={computer} />}
          <ExactText dir="ltr" text={change} style={{ color: colors.textSecondary }} />
        </> : change !== null && click ? <>
          <ComputerClick click={click} onShown={onPicture} />
          <ExactText dir="ltr" text={change} style={{ color: colors.textSecondary }} />
        </> : change !== null ? (
          <ExactText dir="ltr" text={change} />
        ) : result === "missing" && held.length > 0 ? (
          <HeldControls controls={held} onSettled={() => { if (isCurrentVisit()) setRetry(n => n + 1); }} />
        ) : (result === "missing" || result === "error") && !settledControl ? (
          <SaidLine>{result === "error" ? t("common.error") : signEnded ? externalCopy("signAgain") : t(budget ?? "common.linkFailed")}</SaidLine>
        ) : typeof result === "string" ? (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>
            {settledControl ? externalCopy(settledControl) : t("common.loading")}
          </Text>
        ) : (
          <ApprovalCard approval={result} kind="open" showActions disabled={false}
            externalView={externalControlView(result)} onExternalSettled={() => { if (isCurrentVisit()) setRetry(n => n + 1); }}
            onOpen={async () => {
              const card = visible.current;
              const current = () => !!card && card.current() && isCurrentVisit() && !getTabDecisions().settled.has(id);
              if (card?.row !== result || !current()) return;
              visible.current = null;
              setResult("loading");
              const verified = await verifyRecipient(id, owner, api, phone, current, result);
              if (!current()) return;
              if (!verified) setResult("missing");
              else router.push(`/runs/${result.runId}`);
            }} />
        )}
        {change !== null && action && <>
          <Text style={{ color: colors.textPrimary }}>{notice}</Text>
          <Button variant="primary" disabled={!!click && !canApprove} onPress={() => action.submit("APPROVED")} accessibilityHint={notice}>{t("approvals.approve")}</Button>
          <Button variant="ghost" onPress={() => action.submit("REJECTED")} accessibilityHint={phoneControl ? t("approvals.consequence.reject.cancel") : decisionHintCopy("signedNo")}>{t("approvals.reject")}</Button>
          {budget && <SaidLine>{t(budget)}</SaidLine>}
          {watch?.note && <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>{watchCopy(watch.note)}</Text>}
          {watch?.run && <Button variant="ghost" onPress={watch.run}>{watchCopy("connect")}</Button>}
        </>}
        {!outcome && inFlight?.state === "unknown" && (inFlight.looking
          ? <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>{t("common.loading")}</Text>
          : <Button variant="primary" onPress={() => { if (isCurrentVisit()) inFlight.check(); }}>{executionCopy("check")}</Button>)}
        {result === "error" && <Button variant="primary" onPress={() => { if (isCurrentVisit()) setRetry(n => n + 1); }}>{t("common.retry")}</Button>}
        <Button variant="ghost" onPress={() => { if (isCurrentVisit()) router.replace("/(tabs)/approvals"); }}>{t("tab.approvals")}</Button>
        {outcome && execution && <>
          <Text style={{ color: colors.textPrimary }}>{executionCopy("signed")}</Text>
          {execution.result === "loading"
            ? <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>{t("common.loading")}</Text>
            : <SaidLine>{executionCopy(execution.result)}</SaidLine>}
          {execution.result !== "loading" && (
            <Button variant="ghost" onPress={() => { if (isCurrentVisit()) execution.check(); }}>{executionCopy("check")}</Button>
          )}
        </>}
      </ScrollView>
    </View>
  );
}
