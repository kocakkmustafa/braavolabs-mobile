import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { Redirect } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { MeshBackground } from "../../components/MeshBackground";
import { ModelsPerApp } from "../../components/ModelsPerApp";
import { phoneKeyEnabled } from "../../components/PhoneInstallation";
import { phoneProofEnabled } from "../../lib/callerStatement";
import { phoneProofText } from "../../lib/phoneProofCopy";
import { useAppStore } from "../../lib/store";
import { useTheme } from "../../lib/useTheme";

/** EK1-06, ONY-15: models per app (or only the connected phones), and this phone's own key. A new sign-in starts from nothing. */
export default function ModelsPerAppScreen() {
  const { colors } = useTheme();
  const generation = useAppStore(s => s.sessionGeneration);
  const token = useAppStore(s => s.token);
  if (!phoneKeyEnabled() || !token) return <Redirect href="/settings" />;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={phoneProofText(phoneProofEnabled() ? "title" : "phones")} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        <ModelsPerApp key={generation} />
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
