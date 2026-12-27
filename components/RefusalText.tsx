import { Text, type TextStyle } from "react-native";
import type { Said } from "../lib/refusal";
import { useTheme } from "../lib/useTheme";

/** Why something was refused or stopped (lib/refusal.ts), and small below it the server's own text where there is one. */
export function RefusalText({ said, detail, style }: Said & { style: TextStyle }) {
  const { colors } = useTheme();
  return (
    <>
      <Text style={style}>{said}</Text>
      {detail ? (
        <Text style={{ color: colors.textSecondary, fontFamily: "Inter_400Regular", fontSize: 11.5, lineHeight: 17, marginTop: 4, writingDirection: "auto" }}>{detail}</Text>
      ) : null}
    </>
  );
}
