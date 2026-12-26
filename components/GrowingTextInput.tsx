import { Platform, Text, TextInput, View, type TextInputProps } from "react-native";
import { useTheme } from "../lib/useTheme";

const LIMIT = 110;
const font = { fontFamily: "Inter_400Regular", fontSize: 14.5, paddingVertical: 6 } as const;

/**
 * The text box of a chat: as high as its words need at every text size, up to a limit, then it scrolls.
 *
 * On the iPhone React Native measures words the app itself puts into the box (a question given back, a suggestion,
 * dictation, a shared draft) one text too late, so the box kept the height of what stood there before. There an
 * unseen copy of the words, which is always measured, gives the height.
 */
export function GrowingTextInput({ value, ...props }: Omit<TextInputProps, "style" | "multiline" | "value"> & { value: string }) {
  const { colors } = useTheme();
  const look = { ...font, color: colors.textPrimary };
  const input = { ...props, value, placeholderTextColor: colors.textFaint, multiline: true };
  if (Platform.OS !== "ios") return <TextInput {...input} style={{ flex: 1, maxHeight: LIMIT, ...look }} />;
  return (
    <View style={{ flex: 1, minWidth: 0, maxHeight: LIMIT, overflow: "hidden" }}>
      {/* The mark without width gives an empty last line its height. */}
      <Text accessible={false} accessibilityElementsHidden pointerEvents="none" style={{ ...font, opacity: 0 }}>
        {(value || props.placeholder || "") + "​"}
      </Text>
      <TextInput {...input} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, ...look }} />
    </View>
  );
}
