import { ReactNode, useState } from "react";
import { TextInput, View, TextInputProps } from "react-native";
import { Icon } from "./Icon";
import { colors } from "../lib/theme";

interface InputProps extends TextInputProps {
  icon?: string;
  /** Right-aligned slot — typically a visibility toggle. */
  trailing?: ReactNode;
}

/**
 * Form input — leading icon + native TextInput + optional trailing
 * slot. Border tints cyan + background tints when the input is
 * focused, mirroring `.bv-input:focus-within` from braavo.css.
 */
export function Input({ icon, trailing, style, onFocus, onBlur, ...rest }: InputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={{
        width: "100%",
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 14,
        paddingVertical: 12,
        backgroundColor: focused ? "rgba(59,130,246,0.06)" : "rgba(255,255,255,0.03)",
        borderWidth: 1,
        borderColor: focused ? "rgba(59,130,246,0.45)" : "rgba(255,255,255,0.08)",
        borderRadius: 14,
        minHeight: 44,
      }}
    >
      {icon && <Icon name={icon} size={18} color={colors.textMuted} />}
      <TextInput
        {...rest}
        placeholderTextColor={colors.textMuted}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          {
            flex: 1,
            color: colors.textPrimary,
            fontSize: 15,
            fontFamily: "Inter_400Regular",
            minWidth: 0,
            paddingVertical: 0,
          },
          style,
        ]}
      />
      {trailing}
    </View>
  );
}
