import { useTheme } from "../../lib/useTheme";
import { Stack } from "expo-router";
import { SignInFrame } from "../../components/SignInFrame";
import { useReducedMotion } from "../../lib/useReducedMotion";

export default function AuthLayout() {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  return (
    <SignInFrame>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: reduced ? "none" : "fade",
        }}
      />
    </SignInFrame>
  );
}
