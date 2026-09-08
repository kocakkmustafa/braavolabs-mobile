import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { StatusDot } from "./StatusDot";
import { useTheme } from "../lib/useTheme";
import { initials } from "../lib/format";
import { useT } from "../lib/i18n";
import type { Company } from "../lib/api";

interface CompanyRowProps {
  company: Company;
  isLast?: boolean;
}

const STATUS_DOT: Record<string, Parameters<typeof StatusDot>[0]["status"]> = {
  ACTIVE: "running",
  PAUSED: "paused",
  DRAFT: "draft",
  ARCHIVED: "archived",
};

export function CompanyRow({ company, isLast }: CompanyRowProps) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const dotStatus = STATUS_DOT[company.status] ?? "draft";
  const isActive = company.status === "ACTIVE";
  const statusLower = company.status.toLowerCase();
  const statusLabel = t(`status.${statusLower}`);

  return (
    <Pressable
      cssInterop={false}
      onPress={() => {
        Haptics.selectionAsync();
        router.push(`/companies/${company.id}`);
      }}
      accessibilityRole="button"
      accessibilityLabel={t("status.a11yLabel", {
        name: company.name,
        status: statusLabel,
      })}
      accessibilityHint={t("status.a11yHintCompany")}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: colors.glassBorder,
        minHeight: 44,
      })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingVertical: 12,
        }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 12,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.selected,
          }}
        >
          <Text
            style={{
              color: colors.textPrimary,
              fontWeight: "700",
              fontSize: 15,
              fontFamily: "Inter_700Bold",
            }}
          >
            {initials(company.name)}
          </Text>
        </View>

        <View style={{ flex: 1, minWidth: 0 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              marginBottom: 2,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontSize: 14,
                fontWeight: "600",
                color: colors.textPrimary,
                fontFamily: "Inter_600SemiBold",
              }}
            >
              {company.name}
            </Text>
            <StatusDot status={dotStatus} ping={isActive} size={7} />
          </View>
          <Text
            numberOfLines={1}
            style={{
              fontSize: 12,
              color: colors.textMuted,
              fontFamily: "Inter_400Regular",
            }}
          >
            {company.description ?? t("companies.noDescription")}
          </Text>
        </View>

        <Icon name="chevron_right" size={18} color={colors.textFaint} />
      </View>
    </Pressable>
  );
}
