import { forwardRef, type ComponentRef } from "react";
import { Animated, Image, View, type ImageProps, type ViewProps } from "react-native";

// Inline-only animation targets: css-interop 0.1.x drops React 19 function
// components' ref props. Opt out on the inner native JSX dispatch, not on
// Animated.View/Image (whose outer dispatch consumes the flag too early).
// No extra layout node; RN Animated still owns the driver and ref lifecycle.
const NativeView = forwardRef<ComponentRef<typeof View>, ViewProps>((props, ref) => (
  <View {...props} cssInterop={false} ref={ref} />
));
const NativeImage = forwardRef<ComponentRef<typeof Image>, ImageProps>((props, ref) => (
  <Image {...props} cssInterop={false} ref={ref} />
));

NativeView.displayName = "NativeAnimatedViewTarget";
NativeImage.displayName = "NativeAnimatedImageTarget";

export const AnimatedView = Animated.createAnimatedComponent(NativeView);
export const AnimatedImage = Animated.createAnimatedComponent(NativeImage);
