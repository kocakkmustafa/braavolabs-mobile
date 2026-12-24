import { ComponentRef, ReactNode, Ref, useState } from "react";
import { TextInput, View, TextInputProps } from "react-native";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";

interface InputProps extends TextInputProps {
  icon?: string;
  /** The native field, for a caller that puts the focus back. */
  ref?: Ref<ComponentRef<typeof TextInput>>;
  /** Right-aligned slot — typically a visibility toggle. */
  trailing?: ReactNode;
}

/**
 * Form input — leading icon + native TextInput + optional trailing
 * slot. Border tints cyan + background tints when the input is
 * focused, keeping its label and placeholder legible in either appearance.
 */
export function Input({ icon, trailing, style, onFocus, onBlur, editable = true, accessibilityState, ...rest }: InputProps) {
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
        borderColor: focused && editable ? colors.primary : "transparent",
        borderRadius: 14,
        minHeight: 48,
        opacity: editable ? 1 : 0.6,
      }}
    >
      {icon && <Icon name={icon} size={18} color={colors.textMuted} />}
      <TextInput
        {...rest}
        // css-interop would drop the ref (see NativeAnimated.tsx); this field uses no className.
        cssInterop={false}
        editable={editable}
        accessibilityState={{ ...accessibilityState, disabled: !editable || accessibilityState?.disabled }}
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
