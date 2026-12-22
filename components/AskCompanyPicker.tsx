import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { api } from "../lib/api";
import { askCompanies, type AskCompany } from "../lib/askCompany";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";

/**
 * MAL-08: which company a question is for (flag EXPO_PUBLIC_ASK_COMPANY). A change applies at once; the screen then
 * goes back to the automatic model, because the choices are those of the company. `limitReached`: the last question was
 * refused by this company's limit, so the way to raise it is offered (the company screen has its own approval).
 */
export function AskCompanyPicker({ token, company, busy, limitReached, onChange }: {
  token: string; company: AskCompany | null; busy: boolean; limitReached: boolean; onChange: (company: AskCompany | null) => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<AskCompany[] | "loading" | "error">("loading");
  const alive = useRef(true);
  const reads = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = async () => {
    const mine = ++reads.current;
    setList("loading");
    const next = await api.listCompanies(token).then(askCompanies, () => "error" as const);
    if (alive.current && reads.current === mine) setList(next);
  };
  const label = company?.name ?? t("askCompany.none");
  const row = (key: string, name: string, checked: boolean, value: AskCompany | null) => (
    <Pressable
      key={key} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked, disabled: busy }} disabled={busy}
      onPress={() => { setOpen(false); if (!checked) onChange(value); }}
      style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 12 }}
    >
      <Text style={{ color: checked ? colors.primary : colors.textPrimary, fontSize: 14 }}>{name}</Text>
    </Pressable>
  );
  return (
    <View style={{ paddingHorizontal: 18, paddingBottom: 6, gap: 6 }}>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${t("askCompany.label")}: ${label}`}
        accessibilityState={{ expanded: open, disabled: busy }} disabled={busy}
        onPress={() => { setOpen(!open); if (!open) void load(); }}
        style={{ minHeight: 44, justifyContent: "center", opacity: busy ? 0.5 : 1 }}
      >
        <Text style={{ color: colors.textMuted, fontFamily: "Inter_400Regular", fontSize: 12 }}>{t("askCompany.label")}</Text>
        <Text numberOfLines={2} style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{label}</Text>
      </Pressable>
      {open ? (
        <View>
          {row("none", t("askCompany.none"), company === null, null)}
          {list === "loading" ? <Text style={{ color: colors.textMuted, padding: 12 }}>{t("common.loading")}</Text> : null}
          {list === "error" ? <Text accessibilityRole="alert" style={{ color: colors.warning, padding: 12 }}>{t("askCompany.loadFailed")}</Text> : null}
          {list === "error" ? <Button variant="ghost" onPress={() => void load()}>{t("common.retry")}</Button> : null}
          {Array.isArray(list) ? list.map(c => row(c.id, c.name, company?.id === c.id, c)) : null}
        </View>
      ) : null}
      {company && limitReached ? (
        <View style={{ gap: 6 }}>
          <Text accessibilityRole="alert" style={{ color: colors.warning, fontSize: 12, lineHeight: 18 }}>{t("askCompany.limitReached", { company: company.name })}</Text>
          <Button variant="ghost" onPress={() => router.push(`/companies/${encodeURIComponent(company.id)}`)}>{t("launch.raiseAction")}</Button>
        </View>
      ) : null}
    </View>
  );
}
