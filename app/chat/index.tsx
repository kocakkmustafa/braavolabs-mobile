import { useTheme } from "../../lib/useTheme";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { Svg, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { api, ApiError, OfflineBlockedError, SessionChangedError, type AuthSessionSnapshot } from "../../lib/api";
import { chatErrorText, toAssistantMessage, type ChatMessage } from "../../lib/chat";
import { chatMotion } from "../../lib/brandMotion";

import { useT } from "../../lib/i18n";
import { BackHeader } from "../../components/BackHeader";
import { DrawerHost } from "../../components/DrawerHost";
import { ReportOutputRow } from "../../components/ReportOutput";
import { BrandMascot } from "../../components/BrandMascot";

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
  const insets = useSafeAreaInsets();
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
  // Only a result observed here can celebrate; restored history stays quiet.
  const [motionResult, setMotionResult] = useState<ChatMessage | null>(null);
  const motionState = chatMotion(busy, motionResult);
  /** Synchronous in-flight latch — `busy` state only lands after a commit, so
   *  two taps in the same frame both passed the state guard and double-spent. */
  const inFlight = useRef<AuthSessionSnapshot | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    inFlight.current = null;
    setDraft("");
    setBusy(false);
    setMotionResult(null);
  }, [sessionGeneration]);

  const scrollToEnd = () => requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));

  const send = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || inFlight.current || busy || !token) return;
      const session = getAuthSessionSnapshot();
      if (session.token !== token) return;

      // Apple 5.1.2(i): no AI egress before the data-sharing consent is
      // confirmed — same gate the run-triggering surfaces use.
      if (useAppStore.getState().aiConsentAt === null) {
        setConsentSheetVisible(true);
        return;
      }

      inFlight.current = session;
      Haptics.selectionAsync();
      const now = Date.now();
      // useAppStore.getState() (not the `messages` closure) so two updates in
      // the same tick both append onto the true latest state — the same
      // guarantee the old setMessages(prev => ...) functional form gave us.
      setMessages([...useAppStore.getState().chatMessages, { id: `u${now}`, role: "user", text: prompt, at: now }]);
      setDraft("");
      setBusy(true);
      scrollToEnd();

      try {
        const raw = await api.cascade(token, prompt);
        if (!isAuthSessionCurrent(session)) return;
        const response = toAssistantMessage(raw, Date.now(), t("chat.emptyAnswer"));
        setMessages([
          ...useAppStore.getState().chatMessages,
          response,
        ]);
        setMotionResult(response);
      } catch (e) {
        if (!isAuthSessionCurrent(session) || e instanceof SessionChangedError) return;
        const at = Date.now();
        const text2 =
          e instanceof OfflineBlockedError
            ? t("chat.errOfflineBlocked")
            : chatErrorText(e instanceof ApiError ? { status: e.status, message: e.message } : null, {
                noProvider: t("chat.errNoProvider"),
                offline: t("chat.errOffline"),
                rateLimited: t("chat.errRateLimited"),
                generic: t("chat.errGeneric"),
              });
        const response: ChatMessage = { id: `e${at}`, role: "error", text: text2, at };
        setMessages([...useAppStore.getState().chatMessages, response]);
        setMotionResult(response);
      } finally {
        // A's finally cannot release a newer B request's latch or busy state.
        if (inFlight.current === session) {
          inFlight.current = null;
          if (isAuthSessionCurrent(session)) {
            setBusy(false);
            scrollToEnd();
          }
        }
      }
    },
    [aiConsentAt, busy, setConsentSheetVisible, setMessages, t, token],
  );

  return (
    <DrawerHost side="right">
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.voidBase }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <BackHeader title={t("drawer.chat")} />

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

        {/* Fixed beside the header so a looping coin never scrolls offscreen. */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingBottom: 8 }}>
          <BrandMascot state={motionState} size={80} />
          <Text style={{ flex: 1, fontFamily: "Inter_400Regular", fontSize: 12, color: colors.textMuted }}>
            {busy ? t("chat.thinking") : motionState === "success" ? t("status.completed") : motionState === "error" ? t("common.error") : t("drawer.chat")}
          </Text>
        </View>

        <ScrollView
          cssInterop={false}
          ref={scrollRef}
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 18, gap: 18 }}
          keyboardDismissMode="interactive"
        >
          {messages.length === 0 ? (
            /* Empty state states the scope instead of advertising three
               questions the cascade cannot answer — see lib/chat.ts. */
            <View style={{ gap: 12, paddingTop: 10 }}>
              <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textMuted, lineHeight: 21 }}>
                {t("chat.intro")}
              </Text>
              <Text
                style={{
                  fontFamily: "Inter_400Regular",
                  fontSize: 13,
                  color: colors.textFaint,
                  lineHeight: 19,
                  borderTopWidth: 1,
                  borderTopColor: colors.glassBorder,
                  paddingTop: 12,
                }}
              >
                {t("chat.scopeNote")}
              </Text>
            </View>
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
              {t("chat.desktopNudge")}
            </Text>
          )}
        </ScrollView>

        {/* Composer — pill row (comp 01) */}
        <View style={{ paddingHorizontal: 14, paddingBottom: Math.max(insets.bottom, 14), paddingTop: 4 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              borderWidth: 1,
              borderColor: colors.glassBorder,
              borderRadius: 18,
              paddingLeft: 18,
              paddingRight: 6,
              paddingVertical: 6,
              backgroundColor: colors.surface,
            }}
          >
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={t("chat.placeholder")}
              placeholderTextColor={colors.textFaint}
              multiline
              style={{
                flex: 1,
                maxHeight: 110,
                fontFamily: "Inter_400Regular",
                fontSize: 14.5,
                color: colors.textPrimary,
                paddingVertical: 6,
              }}
              accessibilityLabel={t("chat.placeholder")}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chat.send")}
              accessibilityState={{ disabled: busy || !draft.trim() }}
              onPress={() => void send(draft)}
              disabled={busy || !draft.trim()}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: busy || !draft.trim() ? colors.surfaceVariant : colors.buttonPrimary,
              }}
            >
              <IconSend disabled={busy || !draft.trim()} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </DrawerHost>
  );
}
