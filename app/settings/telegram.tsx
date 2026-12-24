import { useCallback, useRef, type ComponentRef } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { Redirect } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { MeshBackground } from "../../components/MeshBackground";
import { TelegramPanel } from "../../components/TelegramPanel";
import { useAppStore } from "../../lib/store";
import { telegramChannelEnabled } from "../../lib/telegramChannel";
import { telegramCopy } from "../../lib/telegramCopy";
import { useTheme } from "../../lib/useTheme";

/** AJS-10: the Telegram channel. A new sign-in starts from nothing. */
export default function TelegramScreen() {
  const { colors } = useTheme();
  const generation = useAppStore(s => s.sessionGeneration);
  const scroll = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const toMessage = useCallback(() => scroll.current?.scrollTo({ y: 0, animated: false }), []);
  if (!telegramChannelEnabled()) return <Redirect href="/settings" />;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={telegramCopy("title")} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
      <ScrollView ref={scroll} cssInterop={false} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        <TelegramPanel key={generation} generation={generation} onMessage={toMessage} />
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
