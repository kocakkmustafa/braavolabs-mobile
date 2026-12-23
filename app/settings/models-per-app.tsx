import { ScrollView, View } from "react-native";
import { Redirect } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { MeshBackground } from "../../components/MeshBackground";
import { ModelsPerApp } from "../../components/ModelsPerApp";
import { phoneProofEnabled } from "../../lib/callerStatement";
import { phoneProofText } from "../../lib/phoneProofCopy";
import { useAppStore } from "../../lib/store";
import { useTheme } from "../../lib/useTheme";

/** EK1-06: models per app, and this phone's own proof. A new sign-in starts from nothing. */
export default function ModelsPerAppScreen() {
  const { colors } = useTheme();
  const generation = useAppStore(s => s.sessionGeneration);
  const token = useAppStore(s => s.token);
  if (!phoneProofEnabled() || !token) return <Redirect href="/settings" />;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={phoneProofText("title")} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        <ModelsPerApp key={generation} />
      </ScrollView>
    </View>
  );
}
