import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { useAppStore } from "../../lib/store";
import { api, ApiError, OfflineBlockedError } from "../../lib/api";
import {
  chatErrorText,
  toAssistantMessage,
  QUICK_ACTION_KEYS,
  QUICK_ACTION_PROMPT_KEYS,
} from "../../lib/chat";
import { colors } from "../../lib/theme";
import { useT } from "../../lib/i18n";
import { BackHeader } from "../../components/BackHeader";
import { DrawerHost } from "../../components/DrawerHost";
import { ReportOutputRow } from "../../components/ReportOutput";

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

const HAIRLINE = "#14171f";

function IconSend() {
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
      <Path d="M12 19V6M6 11l6-6 6 6" stroke="#fff" strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export default function ChatScreen() {
  const t = useT();
  const insets = useSafeAreaInsets();
  const token = useAppStore((s) => s.token);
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
  /** Synchronous in-flight latch — `busy` state only lands after a commit, so
   *  two taps in the same frame both passed the state guard and double-spent. */
  const inFlight = useRef(false);
  const scrollRef = useRef<ScrollView | null>(null);

  const scrollToEnd = () => requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));

  const send = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || inFlight.current || busy || !token) return;

      // Apple 5.1.2(i): no AI egress before the data-sharing consent is
      // confirmed — same gate the run-triggering surfaces use.
      if (aiConsentAt === null) {
        setConsentSheetVisible(true);
        return;
      }

      inFlight.current = true;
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
        setMessages([
          ...useAppStore.getState().chatMessages,
          toAssistantMessage(raw, Date.now(), t("chat.emptyAnswer")),
        ]);
      } catch (e) {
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
        setMessages([...useAppStore.getState().chatMessages, { id: `e${at}`, role: "error", text: text2, at }]);
      } finally {
        inFlight.current = false;
        setBusy(false);
        scrollToEnd();
      }
    },
    [aiConsentAt, busy, setConsentSheetVisible, t, token],
  );

  return (
    <DrawerHost side="right">
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.voidBase }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <BackHeader title={t("drawer.chat")} />

        {/* Honesty banner: offline mode is on, but no on-device model is wired
            yet, so this screen still routes to the cloud. Never silent. */}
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
            {t("chat.offlineCloudNotice")}
          </Text>
        ) : null}

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 18, gap: 18 }}
          keyboardDismissMode="interactive"
        >
          {messages.length === 0 ? (
            <View style={{ gap: 14, paddingTop: 10 }}>
              <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14.5, color: colors.textMuted, lineHeight: 21 }}>
                {t("chat.intro")}
              </Text>
              <View>
                {QUICK_ACTION_KEYS.map((k) => (
                  <Pressable
                    key={k}
                    accessibilityRole="button"
                    accessibilityLabel={t(k)}
                    onPress={() => void send(t(QUICK_ACTION_PROMPT_KEYS[k]))}
                    style={({ pressed }) => ({
                      opacity: pressed ? 0.6 : 1,
                      minHeight: 48,
                      justifyContent: "center",
                      borderTopWidth: 1,
                      borderTopColor: HAIRLINE,
                    })}
                  >
                    <Text style={{ fontFamily: "Inter_400Regular", fontSize: 14, color: "#c9cfda" }}>{t(k)}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            messages.map((m) =>
              m.role === "user" ? (
                <View key={m.id} style={{ alignItems: "flex-end" }}>
                  <View
                    style={{
                      maxWidth: "82%",
                      backgroundColor: "#151a24",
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
                      color: "#dfe3ea",
                      lineHeight: 22,
                    }}
                  >
                    {m.text}
                  </Text>
                  {m.meta ? (
                    <Text style={{ fontFamily: "SpaceMono_400Regular", fontSize: 11, color: colors.textFaint }}>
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

          {busy && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
              <ActivityIndicator size="small" color={colors.warning} />
              <Text style={{ fontFamily: "SpaceMono_400Regular", fontSize: 12, color: colors.textFaint }}>
                {t("chat.thinking")}
              </Text>
            </View>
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
              borderColor: "#232a3a",
              borderRadius: 26,
              paddingLeft: 18,
              paddingRight: 6,
              paddingVertical: 6,
              backgroundColor: "#0d0f15",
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
                backgroundColor: busy || !draft.trim() ? "#232a3a" : colors.cyanBright,
              }}
            >
              <IconSend />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </DrawerHost>
  );
}
