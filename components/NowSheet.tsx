import { jobName } from "../lib/outsideAsk";
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "./Icon";
import { api } from "../lib/api";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { buildNowSections, nowRowRoute, NOW_GLYPH, type NowKind, type NowRow, type NowSection } from "../lib/nowModel";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; sections: NowSection[] };

const LABEL_KEY: Record<NowKind, string> = {
  approval: "now.approval",
  error: "now.error",
  working: "now.working",
};

/**
 * "Şu an" (Ilık Grafit M3): the top-end button and the layer it opens. It only
 * reads the existing run buckets (needs approval / stuck / running); nothing is
 * polled while closed and no new backend is involved.
 */
export function NowButton() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    if (!token) return;
    const session = getAuthSessionSnapshot();
    const mine = ++seq.current;
    setLoad({ status: "loading" });
    try {
      const [needs, stuck, working] = await Promise.all([
        api.inboxRuns(token, "needs_approval", null),
        api.inboxRuns(token, "stuck", null),
        api.inboxRuns(token, "working", null),
      ]);
      if (mine !== seq.current || !isAuthSessionCurrent(session)) return;
      setLoad({
        status: "ready",
        sections: buildNowSections({ needs_approval: needs.runs, stuck: stuck.runs, working: working.runs }),
      });
    } catch {
      if (mine !== seq.current) return;
      setLoad({ status: "error" });
    }
  }, [token]);

  useEffect(() => {
    if (open) void refresh();
    else seq.current += 1;
  }, [open, refresh]);

  // A different account must never see the previous owner's rows.
  useEffect(() => {
    seq.current += 1;
    setOpen(false);
    setLoad({ status: "loading" });
  }, [sessionGeneration]);

  const tone = (kind: NowKind) => (kind === "approval" ? colors.dotApproval : kind === "error" ? colors.dotError : colors.dotWorking);
  const textTone = (kind: NowKind) => (kind === "approval" ? colors.statusWaiting : kind === "error" ? colors.danger : colors.warning);

  const go = (row: NowRow) => {
    setOpen(false);
    router.push(nowRowRoute(row) as never);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("now.openA11y")}
        onPress={() => setOpen(true)}
        hitSlop={4}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="notifications_none" size={22} color={colors.textSecondary} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: colors.overlay }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("now.closeA11y")}
            onPress={() => setOpen(false)}
            style={{ flex: 1 }}
          />
          <View
            style={{
              maxHeight: "82%",
              backgroundColor: colors.surface,
              borderTopStartRadius: 24,
              borderTopEndRadius: 24,
              paddingTop: 8,
              paddingHorizontal: 16,
              paddingBottom: Math.max(insets.bottom, 16),
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", minHeight: 52 }}>
              <Text
                accessibilityRole="header"
                style={{ flex: 1, fontFamily: "Inter_600SemiBold", fontSize: 26, color: colors.textPrimary }}
              >
                {t("now.title")}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("now.closeA11y")}
                onPress={() => setOpen(false)}
                style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
              {load.status === "loading" ? (
                <Text style={{ fontFamily: "Inter_400Regular", fontSize: 15, color: colors.textMuted, paddingVertical: 16 }}>
                  {t("common.loading")}
                </Text>
              ) : load.status === "error" ? (
                <View style={{ gap: 12, paddingVertical: 12 }}>
                  <Text accessibilityRole="alert" style={{ fontFamily: "Inter_400Regular", fontSize: 15, color: colors.danger }}>
                    {t("now.loadFailed")}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("common.retry")}
                    onPress={() => void refresh()}
                    style={{ minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: colors.buttonPrimary }}
                  >
                    <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 15, color: colors.onPrimary }}>{t("common.retry")}</Text>
                  </Pressable>
                </View>
              ) : load.sections.length === 0 ? (
                <Text style={{ fontFamily: "Inter_400Regular", fontSize: 15, color: colors.textMuted, paddingVertical: 16, lineHeight: 22 }}>
                  {t("now.empty")}
                </Text>
              ) : (
                load.sections.map((section) => (
                  <View key={section.kind} style={{ gap: 8 }}>
                    <View style={{ flexDirection: "row", gap: 8, paddingTop: 10, paddingHorizontal: 4 }}>
                      <Text style={{ fontSize: 12, color: tone(section.kind) }}>{NOW_GLYPH[section.kind]}</Text>
                      <Text style={{ fontFamily: "Inter_500Medium", fontSize: 13, color: textTone(section.kind) }}>
                        {t(LABEL_KEY[section.kind])}
                      </Text>
                      <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted }}>{section.total}</Text>
                    </View>
                    {section.rows.map((row) => (
                      <Pressable
                        key={row.id}
                        accessibilityRole="button"
                        accessibilityLabel={`${t(LABEL_KEY[row.kind])}: ${jobName(row.title, t) ?? t("now.untitled")}${row.company ? ` · ${row.company}` : ""}`}
                        onPress={() => go(row)}
                        style={{
                          minHeight: 56,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 12,
                          paddingHorizontal: 14,
                          paddingVertical: 10,
                          borderRadius: 16,
                          backgroundColor: colors.selected,
                        }}
                      >
                        <Text style={{ fontSize: 13, color: tone(row.kind) }}>{NOW_GLYPH[row.kind]}</Text>
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 15.5, color: colors.textPrimary }}>
                            {jobName(row.title, t) ?? t("now.untitled")}
                          </Text>
                          {row.company ? (
                            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted }}>{row.company}</Text>
                          ) : null}
                        </View>
                      </Pressable>
                    ))}
                    {section.total > section.rows.length ? (
                      <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted, paddingHorizontal: 4 }}>
                        {t("now.more", { n: section.total - section.rows.length })}
                      </Text>
                    ) : null}
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}
