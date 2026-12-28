import { ShareDraftControl } from "../../components/ShareDraftControl";
import { DraftStartNotice } from "../../components/DraftStartNotice";
import { DraftWorkflowStart } from "../../components/DraftWorkflowStart";
import { useDraftStartState } from "../../lib/draftStart";
import { announceCommand } from "../../lib/announceCommand";
import { useKeyboardOpen } from "../../lib/useKeyboardOpen";
import { useTheme } from "../../lib/useTheme";
import { type ComponentRef, useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Svg, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useKeptText } from "../../lib/useKeptText";
import { api, ApiError, OfflineBlockedError, SessionChangedError, type AuthSessionSnapshot } from "../../lib/api";
import { replyPrice, chatUsageLine, chatErrorText, toAssistantMessage, toStoppedMessage, type ChatMessage } from "../../lib/chat";
import { connectPhoneText } from "../../lib/phoneProofCopy";
import { knownRefusal } from "../../lib/refusal";
import { refusalText } from "../../lib/refusalCopy";
import { chatMotion } from "../../lib/brandMotion";
import {
  chatConversationsEnabled, conversationTotalKey, parseConversationClosed, parseConversationId, parseConversationUsage,
  type ConversationTotal,
} from "../../lib/chatConversation";
import { AskCompanyPicker } from "../../components/AskCompanyPicker";
import { askCompanyEnabled, companyRefusalText, isCompanyLimitStop, keepAskCompany, keptAskCompany, uncertainAsk, type AskCompany, type AskCompanyNote } from "../../lib/askCompany";
import { AskSelectionProtocolError, AskSelectionUnsupportedError, isAskSelectionAvailable, type AskChoiceState, type AskOptionsStatus, type AskSelection } from "../../lib/askSelection";

import { useT } from "../../lib/i18n";
import { useAuthGuard } from "../../lib/useAuthGuard";
import { NowButton } from "../../components/NowSheet";
import { ValarHeader, ValarStatusLine, ValarEmpty } from "../../components/ValarChat";
import { DrawerHost } from "../../components/DrawerHost";
import { ReportOutputRow } from "../../components/ReportOutput";
import { GrowingTextInput } from "../../components/GrowingTextInput";
import { MicButton, SpeakButton } from "../../components/VoiceControls";
import { AskModelPicker } from "../../components/AskModelPicker";

/**
 * Mobile Ask (comp 01) — quick questions from the phone. Text-first: no
 * framed cards in the thread, user bubbles right, answers as plain text.
 *
 * The answer comes from the CLOUD cascade (the tenant's own BYOK keys resolve
 * server-side) so no provider key is ever stored on or sent from this device.
 * Heavy work belongs on desktop — long threads are not the point here.
 *
 * Play policy: every assistant answer is long-pressable → "Report this
 * response", wired to the existing api.reportContent endpoint.
 */


/** Whose answer it is and why it is only that: above the answer, and read aloud before it. */
const stoppedMark = (m: ChatMessage): string => `${refusalText("stoppedAnswer")}\n${refusalText(m.failed ? "failedAnswerNote" : "stoppedAnswerNote")}`;

function IconSend({ disabled }: { disabled: boolean }) {
  const { colors } = useTheme();
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
      <Path d="M12 19V6M6 11l6-6 6 6" stroke={disabled ? colors.textFaint : colors.onPrimary} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export default function ChatScreen() {
  const { colors } = useTheme();
  const t = useT();
  const [receipt, setReceipt] = useState<{ owner: number; message: ChatMessage; price: string | null } | null>(null);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen(); // It covers the navigation bar: no room for that bar then.
  /** The start control is past its first line: beside an open keyboard the choices for a question then make room for it. */
  const [starts, setStarts] = useState(false);
  useAuthGuard();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);
  const offlineMode = useAppStore((s) => s.offlineMode);

  // Persisted in the store (not local state) so leaving Chat via the drawer —
  // the only way to reach another drawer destination — doesn't destroy a
  // thread the user paid for. lib/store.ts caps what's actually persisted.
  const messages = useAppStore((s) => s.chatMessages);
  const setMessages = useAppStore((s) => s.setChatMessages);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // EK1-04 c (flag OFF): one server-issued conversation per chat run; closed on
  // demand, then the server total (or "unknown") is shown. Memory only.
  const convRef = useRef<{ gen: number; id: string } | null>(null);
  const [convOpenGen, setConvOpenGen] = useState<number | null>(null);
  const [convClosing, setConvClosing] = useState(false);
  const [convResult, setConvResult] = useState<{ gen: number; total: ConversationTotal | "failed" | "offline"; own?: ReadonlySet<string> } | null>(null);
  // The messages that belong to a server conversation, by its id. Messages outlive a restart and a closed chat, this does not.
  const convMessages = useRef<{ id: string; messages: Set<string> }>({ id: "", messages: new Set() });
  const setConv = (next: { gen: number; id: string } | null) => { convRef.current = next; setConvOpenGen(next ? next.gen : null); };
  // Only a result observed here can celebrate; restored history stays quiet.
  const [motionResult, setMotionResult] = useState<ChatMessage | null>(null);
  const [savedModels, setModels] = useState<AskChoiceState>({ owner: sessionGeneration, selection: null, options: [], status: "idle" });
  // Never expose A's choices in the first B render before effects run.
  const models: AskChoiceState = savedModels.owner === sessionGeneration ? savedModels : { owner: sessionGeneration, selection: null, options: [], status: "idle" };
  const modelsRef = useRef(models);
  modelsRef.current = models;
  // MAL-08 (flag OFF): the company this session's questions are for, and why the last one was not answered.
  const [savedCompany, setSavedCompany] = useState<{ owner: number; company: AskCompany | null; note: AskCompanyNote } | null>(() => {
    const company = askCompanyEnabled() ? keptAskCompany(sessionGeneration) : null;
    return company && { owner: sessionGeneration, company, note: null };
  });
  const askCompany = savedCompany?.owner === sessionGeneration ? savedCompany : null;
  const [companyPending, setCompanyPending] = useState(false);
  const askCompanyRef = useRef(askCompany);
  askCompanyRef.current = askCompany;
  const mounted = useRef(true);
  const optionsRequest = useRef<{ controller: AbortController; session: AuthSessionSnapshot; previousStatus: AskOptionsStatus } | null>(null);
  // MOB-13: the session whose current draft came in through the share import; only that draft offers a workflow start.
  const [sharedDraft, setSharedDraft] = useState<number | null>(null);
  // The text of a start on its way stays as it is: no edit and no send until the start has ended.
  const starting = useDraftStartState(sessionGeneration).pending && sharedDraft === sessionGeneration;
  const motionState = chatMotion(busy, motionResult);
  /** Synchronous in-flight latch — `busy` state only lands after a commit, so
   *  two taps in the same frame both passed the state guard and double-spent. */
  const inFlight = useRef<AuthSessionSnapshot | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      optionsRequest.current?.controller.abort();
      optionsRequest.current = null;
    };
  }, []);

  useEffect(() => {
    optionsRequest.current?.controller.abort();
    optionsRequest.current = null;
    inFlight.current = null;
    setDraft("");
    setBusy(false);
    setMotionResult(null);
    setReceipt(null);
    const reset: AskChoiceState = { owner: sessionGeneration, selection: null, options: [], status: "idle" };
    modelsRef.current = reset;
    setModels(reset);
  }, [sessionGeneration]);
  useKeptText("chat", draft, setDraft);

  const scrollToEnd = () => requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  const updateModels = (update: (state: AskChoiceState) => AskChoiceState) => {
    const next = update(modelsRef.current);
    modelsRef.current = next;
    setModels(next);
  };
  const cancelModelOptions = () => {
    const request = optionsRequest.current;
    if (!request || request.session.generation !== sessionGeneration) return;
    optionsRequest.current = null;
    request.controller.abort();
    if (mounted.current && modelsRef.current.status === "loading") updateModels(state => ({ ...state, status: request.previousStatus }));
  };
  /** `quiet`: nobody asked for it, so a failed read leaves the choices as they were. */
  const loadModelOptions = async (quiet = false) => {
    if (inFlight.current || !mounted.current) return;
    const session = getAuthSessionSnapshot();
    // A request can refresh its token without changing owner. Re-discovery
    // uses that owner's current token, even from the pre-refresh closure.
    if (!session.token || session.generation !== sessionGeneration || modelsRef.current.owner !== sessionGeneration) return;
    cancelModelOptions();
    const request = { controller: new AbortController(), session, previousStatus: modelsRef.current.status };
    const companyId = askCompanyRef.current?.company?.id;
    optionsRequest.current = request;
    updateModels(state => ({ ...state, status: "loading" }));
    try {
      const result = await api.askModelOptions(session.token, { signal: request.controller.signal, companyId });
      if (!mounted.current || optionsRequest.current !== request || !isAuthSessionCurrent(session)) return;
      updateModels(state => ({ ...state, options: result.selections, status: "ready" }));
    } catch (e) {
      if (!mounted.current || optionsRequest.current !== request || !isAuthSessionCurrent(session)) return;
      const missing = e instanceof ApiError && e.status === 404;
      const unsupported = e instanceof AskSelectionUnsupportedError || missing;
      // The server does not answer for this company any more: it must not stay on the screen as if it bound the question.
      if (companyId && unsupported) {
        updateModels(state => ({ ...state, status: request.previousStatus }));
        changeCompany(null, missing ? "gone" : "unsupported");
        return;
      }
      updateModels(state => ({ ...state, status: unsupported ? "unsupported" : quiet ? request.previousStatus : "error" }));
    } finally {
      if (optionsRequest.current === request) optionsRequest.current = null;
    }
  };
  const changeCompany = (company: AskCompany | null, note: AskCompanyNote = null) => {
    if (inFlight.current || !mounted.current || getAuthSessionSnapshot().generation !== sessionGeneration) return;
    // The choices belong to a company: start again from the automatic model.
    optionsRequest.current?.controller.abort();
    optionsRequest.current = null;
    updateModels(() => ({ owner: sessionGeneration, selection: null, options: [], status: "idle" }));
    const next = { owner: sessionGeneration, company, note };
    askCompanyRef.current = next;
    keepAskCompany(sessionGeneration, company);
    setSavedCompany(next);
  };
  // Another chat screen may have been open on top of this one: the last choice counts, whichever screen it was made on.
  const returnToChat = () => {
    const kept = keptAskCompany(sessionGeneration);
    if (kept?.id !== askCompanyRef.current?.company?.id) changeCompany(kept);
    else if (kept && modelsRef.current.status !== "idle") void loadModelOptions(true);
  };
  const applyModelChoice = (selection: AskSelection | null) => {
    const session = getAuthSessionSnapshot();
    const current = modelsRef.current;
    if (inFlight.current || !mounted.current || session.generation !== sessionGeneration || session.generation !== current.owner || session.token !== token) return false;
    if (selection && (current.status !== "ready" || !isAskSelectionAvailable(selection, current.options))) return false;
    updateModels(state => ({ ...state, selection: selection ? { ...selection } : null }));
    return true;
  };

  const send = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || prompt.length > 4000 || inFlight.current || busy || convClosing || companyPending || !token || !mounted.current) return;
      const session = getAuthSessionSnapshot();
      if (session.token !== token || session.generation !== sessionGeneration || modelsRef.current.owner !== sessionGeneration) return;
      const choice = modelsRef.current.selection;
      if (choice && (modelsRef.current.status !== "ready" || !isAskSelectionAvailable(choice, modelsRef.current.options))) return;

      // Apple 5.1.2(i): no AI egress before the data-sharing consent is
      // confirmed — same gate the run-triggering surfaces use.
      if (useAppStore.getState().aiConsentAt === null) {
        setConsentSheetVisible(true);
        return;
      }

      const companyId = askCompanyRef.current?.company?.id;
      setReceipt(null);
      inFlight.current = session;
      Haptics.selectionAsync();
      const now = Date.now();
      // useAppStore.getState() (not the `messages` closure) so two updates in
      // the same tick both append onto the true latest state — the same
      // guarantee the old setMessages(prev => ...) functional form gave us.
      setMessages([...useAppStore.getState().chatMessages, { id: `u${now}`, role: "user", text: prompt, at: now }]);
      setDraft("");
      setSharedDraft(null);
      // What was said about the last question is over; said again, it is seen again.
      setSavedCompany(current => current?.note ? { ...current, note: null } : current);
      setBusy(true);
      scrollToEnd();

      let rediscover = false;
      let lostCompany: AskCompanyNote = null;
      let conversationId: string | undefined;
      let asked = companyId === undefined;
      try {
        // The server may have stopped tying questions to a company since it was chosen; it would then take the question
        // without the limit. Ask first, and send nothing when it does not answer for this company.
        if (companyId) {
          await api.askModelOptions(token, { companyId });
          if (!isAuthSessionCurrent(session)) return;
          asked = true;
        }
        if (chatConversationsEnabled()) {
          setConvResult(null);
          const open = convRef.current;
          if (open && open.gen === session.generation) conversationId = open.id;
          else {
            // Best effort: no id (older server, flag off there, rate limit) sends the plain legacy body.
            const id = await api.openChatConversation(token).then(parseConversationId, () => null);
            if (id) { conversationId = id; setConv({ gen: session.generation, id }); }
          }
          if (conversationId) {
            if (convMessages.current.id !== conversationId) convMessages.current = { id: conversationId, messages: new Set() };
            convMessages.current.messages.add(`u${now}`);
          }
        }
        const raw = choice
          ? await api.selectedCascade(token, prompt, choice, conversationId, companyId)
          : await api.cascade(token, prompt, conversationId, companyId);
        if (!isAuthSessionCurrent(session)) return;
        if (companyId) setSavedCompany(current => current && { ...current, note: null });
        const response = toAssistantMessage(raw, Date.now(), t("chat.emptyAnswer"));
        if (conversationId) convMessages.current.messages.add(response.id);
        setMessages([
          ...useAppStore.getState().chatMessages,
          response,
        ]);
        if (mounted.current) {
          setReceipt({ owner: session.generation, message: response, price: replyPrice(raw) });
          setMotionResult(response);
          if (choice && response.role === "error") setDraft(current => current.trim() ? current : prompt);
        }
      } catch (e) {
        if (!isAuthSessionCurrent(session) || e instanceof SessionChangedError) return;
        const at = Date.now();
        // Closed elsewhere (409), gone (404) or refused by a server with the flag off (400): forget the id so the next send opens a fresh one.
        // With a company a 404 may be the company's own. Without a conversation it is; with both, the server is asked about the company.
        const companyGone = companyId !== undefined && e instanceof ApiError && e.status === 404
          && (!conversationId || await api.askModelOptions(token, { companyId }).then(() => false, err => err instanceof ApiError && err.status === 404));
        if (!isAuthSessionCurrent(session)) return;
        const conversationLost = conversationId !== undefined && companyId !== undefined && !companyGone && e instanceof ApiError && e.status === 404;
        const unbound = companyId !== undefined && e instanceof AskSelectionUnsupportedError;
        const refusal = asked ? companyRefusalText(e, companyId) : null;
        const plainText = () => chatErrorText(e instanceof ApiError ? { status: e.status, message: e.message } : null, {
          noProvider: t("chat.errNoProvider"),
          offline: t("chat.errOffline"),
          rateLimited: t("chat.errRateLimited"),
          generic: t("chat.errGeneric"),
        });
        // A question that was sent before keeps the conversation: in another one it would be asked and paid anew.
        const before = e instanceof ApiError && e.status === 409 && !!e.code?.startsWith("REQUEST_");
        if (conversationId && !companyGone && !before && e instanceof ApiError && (e.status === 409 || e.status === 404 || e.status === 400)) setConv(null);
        const limitStop = isCompanyLimitStop(e, companyId);
        if (limitStop) setSavedCompany(current => current && { ...current, note: "limit" });
        const text2 =
          e instanceof OfflineBlockedError
            ? t("chat.errOfflineBlocked")
            : e instanceof ApiError && connectPhoneText(e.code) ? connectPhoneText(e.code)!
            : before ? t((e as ApiError).code === "REQUEST_RUNNING" ? "paid.running" : "paid.before")
            : limitStop ? t("askCompany.limitReached", { company: askCompanyRef.current?.company?.name ?? "" })
            : companyGone ? t("askCompany.gone")
            : unbound ? t("askCompany.unsupported")
            : refusal ? t(refusal)
            : asked && knownRefusal(e) ? knownRefusal(e)!
            // The check failed and no model was asked: nothing is said about the chosen one.
            : !asked ? (e instanceof AskSelectionProtocolError ? t("chat.errGeneric") : plainText())
            : choice && e instanceof AskSelectionProtocolError ? t("chat.modelProtocol")
            : choice && !conversationLost && e instanceof ApiError && e.status === 404 ? t("chat.modelUnsupported")
            : choice && e instanceof ApiError && e.status === 400 ? t("chat.modelStale")
            : choice && e instanceof ApiError && e.status >= 500 ? `${t("chat.modelSelectedFailed")}\n${uncertainAsk(e)}`
            : uncertainAsk(e) ?? plainText();
        const response: ChatMessage = { id: `e${at}`, role: "error", text: text2, at };
        // What an earlier model had answered before a Stop is handed over, marked, above the reason.
        const stopped = toStoppedMessage(e, at);
        if (stopped && conversationId) convMessages.current.messages.add(stopped.id);
        setMessages([...useAppStore.getState().chatMessages, ...(stopped ? [stopped] : []), response]);
        if (mounted.current) {
          // A reached limit is no fault: its own sentence stands alone, without the mark of an error above it.
          setMotionResult(limitStop ? null : response);
          // The server closed the conversation (unused for days): the question comes back. Normally no model was asked yet.
          // A question that got a paid answer does not stand ready to be paid again.
          if (choice || companyId || (conversationId && e instanceof ApiError && e.status === 409)) {
            if (!stopped) setDraft(current => current.trim() ? current : prompt);
            if (choice && !companyGone && !conversationLost && e instanceof ApiError && e.status === 404) updateModels(state => ({ ...state, status: "unsupported" }));
            lostCompany = companyGone ? "gone" : unbound ? "unsupported" : null;
            rediscover = choice !== null && e instanceof ApiError && e.status === 400;
          }
        }
      } finally {
        // A's finally cannot release a newer B request's latch or busy state.
        if (inFlight.current === session) {
          inFlight.current = null;
          if (isAuthSessionCurrent(session) && mounted.current) {
            setBusy(false);
            scrollToEnd();
            // Chosen on another open chat while this question was on its way: that choice counts, also over a lost company.
            const kept = keptAskCompany(session.generation);
            if (kept?.id !== companyId) changeCompany(kept);
            else if (lostCompany) changeCompany(null, lostCompany);
            else if (rediscover) void loadModelOptions();
          }
        }
      }
    },
    [aiConsentAt, busy, companyPending, convClosing, setConsentSheetVisible, setMessages, t, token, sessionGeneration],
  );

  const closeConversation = useCallback(async () => {
    const open = convRef.current;
    const session = getAuthSessionSnapshot();
    if (!open || !token || inFlight.current || convClosing || session.token !== token || open.gen !== session.generation) return;
    setConvClosing(true);
    setConvResult(null);
    try {
      const closed = await api.closeChatConversation(token, open.id);
      if (!isAuthSessionCurrent(session)) return;
      if (!parseConversationClosed(closed, open.id)) { setConvResult({ gen: open.gen, total: "failed" }); return; }
      if (convRef.current?.id === open.id) setConv(null);
      const usage = await api.chatConversationUsage(token, open.id).then(
        raw => parseConversationUsage(raw, open.id),
        (): ConversationTotal => ({ kind: "unknown", reason: "unreadable" }),
      );
      // A newer conversation may have started meanwhile: its row must not sit next to this total.
      if (isAuthSessionCurrent(session) && convRef.current === null) {
        setConvResult({ gen: open.gen, total: usage, own: convMessages.current.id === open.id ? convMessages.current.messages : new Set() });
      }
    } catch (e) {
      if (isAuthSessionCurrent(session)) setConvResult({ gen: open.gen, total: e instanceof OfflineBlockedError ? "offline" : "failed" });
    } finally {
      setConvClosing(false);
    }
  }, [token, convClosing]);
  const convTotalText = (() => {
    if (!convResult || convResult.gen !== sessionGeneration) return null;
    const key = conversationTotalKey(convResult.total);
    if (typeof convResult.total === "string" || convResult.total.kind !== "total") return t(key);
    const { usd, calls } = convResult.total;
    const total = t(key, { usd, calls, n: calls }); // n picks the plural form
    // Decided at every drawing: another chat screen or a question that never left may add messages under a total that is already shown.
    return messages.some(m => m.role !== "error" && !convResult.own?.has(m.id)) ? `${total}\n${t("chat.convPartial")}` : total;
  })();
  // The total comes in below the long chat: bring it into view when it appears.
  useEffect(() => {
    if (convTotalText !== null) requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, [convTotalText]);
  // A failed close says nothing about the total, so there the unknown total stays.
  const usageLine = chatUsageLine(t, sessionGeneration, messages[messages.length - 1], busy || offlineMode || !token ? null : receipt,
    chatConversationsEnabled() && convTotalText !== null && convResult?.total !== "failed");
  // Android reads the live region below; iOS has none and is told once per result.
  useEffect(() => {
    if (Platform.OS === "ios" && convTotalText !== null) announceCommand(convTotalText);
  }, [convResult, convTotalText]);
  const selectionBlocked = models.selection !== null && (models.status !== "ready" || !isAskSelectionAvailable(models.selection, models.options));
  const importDraft = useCallback((text: string) => {
    if (inFlight.current || getAuthSessionSnapshot().generation !== sessionGeneration) return;
    setDraft(current => current || text);
    setSharedDraft(sessionGeneration);
  }, [sessionGeneration]);
  // An emptied, replaced, sent or used draft is no longer a shared one.
  const editDraft = (text: string) => {
    setDraft(text);
    if (!text) setSharedDraft(null);
  };
  const pickSuggestion = (text: string) => {
    setDraft(text);
    setSharedDraft(null);
  };
  const finishSharedStart = useCallback((text: string) => {
    setSharedDraft(null);
    setDraft(current => current === text ? "" : current);
  }, []);
  const startOffered = !!token && sharedDraft === sessionGeneration && !!draft.trim() && draft.trim().length <= 4000 && !busy;
  const sendDisabled = busy || starting || convClosing || companyPending || selectionBlocked || !draft.trim() || draft.trim().length > 4000;

  return (
    <DrawerHost>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.background }}
        behavior="padding"
      >
        <ValarHeader trailing={<NowButton />} />
        <View style={keyboard && starts && startOffered ? { display: "none" } : undefined}>
        {askCompanyEnabled() && token ? (
          <AskCompanyPicker
            key={`company-${sessionGeneration}`} token={token} busy={busy}
            company={askCompany?.company ?? null} note={askCompany?.note ?? null} onChange={changeCompany}
            onRaise={() => setSavedCompany(current => current && { ...current, note: null })}
            onPending={setCompanyPending}
            onReturn={returnToChat}
          />
        ) : null}
        <AskModelPicker
          key={sessionGeneration}
          selection={models.selection}
          options={models.options}
          status={models.status}
          lost={askCompany && !askCompany.company && (askCompany.note === "gone" || askCompany.note === "unsupported") ? t(`askCompany.${askCompany.note}`) : null}
          busy={busy}
          onLoad={() => void loadModelOptions()}
          onCancelLoad={cancelModelOptions}
          onApply={applyModelChoice}
        />
        </View>

        {/* Show the current request policy before the user asks a question. */}
        {offlineMode ? (
          <Text
            style={{
              fontFamily: "Inter_400Regular",
              fontSize: 12.5,
              color: colors.warning,
              paddingHorizontal: 18,
              paddingBottom: 6,
              lineHeight: 18,
            }}
          >
            {t("chat.offlineBlockedNotice")}
          </Text>
        ) : null}

        {motionState === "idle" ? null : (
          <ValarStatusLine
            state={motionState}
            label={busy ? t("chat.thinking") : motionState === "success" ? t("status.completed") : t("common.error")}
          />
        )}

        <ScrollView
          cssInterop={false}
          ref={scrollRef}
          // Open keyboard: the messages give up all their room first, then the start control below; never the text box.
          style={{ flexBasis: 0 }}
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 18, gap: 18 }}
          keyboardDismissMode="interactive"
          // With the keyboard open the first tap on a control inside (Close chat and show total, Retry) must reach it, not only close the keyboard.
          keyboardShouldPersistTaps="handled"
        >
          {messages.length === 0 ? (
            <ValarEmpty onPick={pickSuggestion} />
          ) : (
            messages.map((m) =>
              m.role === "user" ? (
                <View key={m.id} style={{ alignItems: "flex-end" }}>
                  <View
                    style={{
                      maxWidth: "82%",
                      backgroundColor: colors.selected,
                      borderRadius: 20,
                      paddingHorizontal: 15,
                      paddingVertical: 11,
                    }}
                  >
                    <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textPrimary }}>
                      {m.text}
                    </Text>
                  </View>
                </View>
              ) : m.role === "assistant" ? (
                <View key={m.id} style={{ gap: 6 }}>
                  {m.stopped ? (
                    <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13.5, color: colors.warning, lineHeight: 20 }}>
                      {stoppedMark(m)}
                    </Text>
                  ) : null}
                  <Text
                    style={{
                      fontFamily: "Inter_400Regular",
                      fontSize: 14.5,
                      color: colors.textPrimary,
                      lineHeight: 22,
                    }}
                  >
                    {m.text}
                  </Text>
                  {m.meta ? (
                    <Text style={{ fontFamily: "Inter_400Regular", fontSize: 11, color: colors.textFaint }}>
                      {m.meta}
                    </Text>
                  ) : null}
                  {/* Apple 1.2 / Play AI-GC: a VISIBLE reporting affordance per
                      answer, using the same component + reason enum as run
                      output — a long-press-only path is not discoverable. */}
                  <SpeakButton text={m.stopped ? `${stoppedMark(m)}\n${m.text}` : m.text}handsFree={!busy && !draft && aiConsentAt && m === messages[messages.length - 1]
                    ? { generation: sessionGeneration, onDraft: value => {
                        if (!inFlight.current && getAuthSessionSnapshot().generation === sessionGeneration) {
                          setDraft(current => current || value);
                        }
                      } }
                    : undefined} />
                  <ReportOutputRow target={`chat:${m.id}`} />
                </View>
              ) : (
                <Text
                  key={m.id}
                  style={{ fontFamily: "Inter_400Regular", fontSize: 13.5, color: colors.warning, lineHeight: 20 }}
                >
                  {m.text}
                </Text>
              ),
            )
          )}

          {messages.length > 0 && (
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: colors.textFaint, lineHeight: 18 }}>
              {[usageLine, t("chat.desktopNudge")].filter(Boolean).join("\n")}
            </Text>
          )}
          {chatConversationsEnabled() && token && convOpenGen === sessionGeneration && !busy && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: convClosing }}
              disabled={convClosing}
              onPress={() => void closeConversation()}
              style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }}
            >
              <Text style={{ fontFamily: "Inter_500Medium", fontSize: 13, color: colors.textPrimary }}>{t("chat.convClose")}</Text>
            </Pressable>
          )}
          {chatConversationsEnabled() && convTotalText !== null && (
            <Text accessibilityLiveRegion="polite" style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, color: colors.textFaint, lineHeight: 18 }}>
              {convTotalText}
            </Text>
          )}
        </ScrollView>

        {/* Composer — pill row (comp 01) */}
        <View style={{ paddingHorizontal: 14, paddingBottom: keyboard ? 14 : Math.max(insets.bottom, 14), paddingTop: 4, flexShrink: 1 }}>
          {token && !draft && !busy && <ShareDraftControl key={sessionGeneration} generation={sessionGeneration} apply={importDraft} />}
          {token ? <DraftStartNotice generation={sessionGeneration} /> : null}
          {startOffered
            ? <DraftWorkflowStart key={`start-${sessionGeneration}`} text={draft} onStarted={finishSharedStart} onStep={setStarts} /> : null}
          {draft.trim().length > 4000 ? <Text accessibilityRole="alert" style={{ color: colors.warning, paddingBottom: 8 }}>{t("chat.promptTooLong")}</Text> : null}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              borderRadius: 26,
              paddingLeft: 18,
              paddingRight: 6,
              paddingVertical: 6,
              backgroundColor: colors.surface,
            }}
          >
            <GrowingTextInput
              value={draft}
              onChangeText={editDraft}
              editable={!starting}
              placeholder={t("chat.placeholder")}
              accessibilityLabel={t("chat.placeholder")}
            />
            <MicButton draft={draft} onDraft={setDraft} disabled={busy || starting} onError={(message) => Alert.alert(t("voice.dictate"), message)} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.send")}
              accessibilityState={{ disabled: sendDisabled }}
              onPress={() => void send(draft)}
              disabled={sendDisabled}
              style={{
                width: 48,
                height: 48,
                borderRadius: 24,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: sendDisabled ? colors.surfaceVariant : colors.buttonPrimary,
              }}
            >
              <IconSend disabled={sendDisabled} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </DrawerHost>
  );
}
