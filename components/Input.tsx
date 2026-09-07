import { ReactNode, useState } from "react";
import { TextInput, View, TextInputProps } from "react-native";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";

interface InputProps extends TextInputProps {
  icon?: string;
  /** Right-aligned slot — typically a visibility toggle. */
  trailing?: ReactNode;
}

/**
 * Form input — leading icon + native TextInput + optional trailing
 * slot. Border tints cyan + background tints when the input is
 * focused, keeping its label and placeholder legible in either appearance.
 */
export function Input({ icon, trailing, style, onFocus, onBlur, ...rest }: InputProps) {
  const { colors } = useTheme();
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
        backgroundColor: focused ? colors.selected : colors.surface,
        borderWidth: 1,
        borderColor: focused ? colors.primary : colors.glassBorder,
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
