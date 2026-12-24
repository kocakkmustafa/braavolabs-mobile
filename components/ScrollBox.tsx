import { useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** A text in a box of limited height. As long as its end is not on the screen, a line below says that there is more. */
export function ScrollBox({ maxHeight, children }: { maxHeight: number; children: ReactNode }) {
  const { colors } = useTheme();
  const t = useT();
  const [content, setContent] = useState(0);
  const [height, setHeight] = useState(maxHeight);
  const [top, setTop] = useState(0);
  return (
    <View>
      <ScrollView
        style={{ maxHeight }}
        nestedScrollEnabled
        contentContainerStyle={{ paddingHorizontal: 11, paddingVertical: 9 }}
        onContentSizeChange={(_, size) => setContent(size)}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        onScroll={(e) => setTop(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={100}
      >
        {children}
      </ScrollView>
      {content - height - top > 4 ? (
        <Text style={{ paddingHorizontal: 11, paddingVertical: 8, fontSize: 12, lineHeight: 17, color: colors.warning, fontFamily: "Inter_500Medium" }}>
          {t("approvals.scrollMore")}
        </Text>
      ) : null}
    </View>
  );
}
