import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

import { SUPPORTED_LOCALES, setLocale, t, type Locale } from "./i18n";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const plansScreen = readFileSync(resolve(ROOT, "app/settings/plans.tsx"), "utf8");
const i18nSource = readFileSync(resolve(ROOT, "lib/i18n.ts"), "utf8");
const DEAD_BILLING_COPY =
  /billing dashboard|faturalama panel|panel de facturación|abrechnungs-dashboard|tableau de bord de facturation|لوحة الفوترة|painel de faturamento|請求ダッシュボード|dashboard di fatturazione|결제 대시보드|dasbor penagihan|panel rozliczeń|बिलिंग डैशबोर्ड|账单仪表板|计费仪表板/i;

const EXPECTED: Record<
  Locale,
  {
    period: string;
    inference: string;
    providerCost: string;
    unavailable: string;
    restoredActive: string;
    restoredManualReview: string;
    restoredFinishPending: string;
    restoredRetryRequired: string;
    restoredAttentionRequired: string;
    restoredNone: string;
  }
> = {
  en: {
    period: "/mo",
    inference: "Inference is not included.",
    providerCost: "Connect tenant-owned BYOK or a local provider; provider costs are yours.",
    unavailable: "Plan status unavailable",
    restoredActive: "Purchases restored — your plan is active.",
    restoredManualReview: "A restored purchase needs manual review.",
    restoredFinishPending: "Your purchase is active, but store acknowledgement is pending. Restore again to retry.",
    restoredRetryRequired: "Some purchases could not be checked. Try restoring again.",
    restoredAttentionRequired: "A purchase could not be restored. Contact support for review.",
    restoredNone: "No previous purchases to restore.",
  },
  tr: {
    period: "/ay",
    inference: "Inference kullanımı dahil değildir.",
    providerCost: "Tenant'a ait BYOK veya yerel sağlayıcı bağlayın; sağlayıcı maliyetleri size aittir.",
    unavailable: "Plan durumu kullanılamıyor",
    restoredActive: "Satın almalar geri yüklendi — planın aktif.",
    restoredManualReview: "Geri yüklenen bir satın alma manuel inceleme gerektiriyor.",
    restoredFinishPending: "Satın alman aktif, ancak mağaza onayı bekliyor. Yeniden denemek için tekrar geri yükle.",
    restoredRetryRequired: "Bazı satın almalar doğrulanamadı. Geri yüklemeyi tekrar dene.",
    restoredAttentionRequired: "Bir satın alma geri yüklenemedi. İnceleme için destekle iletişime geç.",
    restoredNone: "Geri yüklenecek önceki satın alma yok.",
  },
  "es-419": {
    period: "/mes",
    inference: "La inferencia no está incluida.",
    providerCost: "Conecta BYOK del tenant o un proveedor local; los costes del proveedor corren por tu cuenta.",
    unavailable: "Estado del plan no disponible",
    restoredActive: "Compras restauradas — tu plan está activo.",
    restoredManualReview: "Una compra restaurada necesita revisión manual.",
    restoredFinishPending: "Tu compra está activa, pero falta la confirmación de la tienda. Restaura de nuevo para reintentarlo.",
    restoredRetryRequired: "No se pudieron comprobar algunas compras. Intenta restaurar de nuevo.",
    restoredAttentionRequired: "No se pudo restaurar una compra. Contacta con soporte para revisarla.",
    restoredNone: "No hay compras anteriores para restaurar.",
  },
  de: {
    period: "/Mon.",
    inference: "Inferenz ist nicht enthalten.",
    providerCost: "Verbinde tenant-eigene BYOK- oder lokale Anbieter; Anbieterkosten trägst du.",
    unavailable: "Planstatus nicht verfügbar",
    restoredActive: "Käufe wiederhergestellt — dein Plan ist aktiv.",
    restoredManualReview: "Ein wiederhergestellter Kauf muss manuell geprüft werden.",
    restoredFinishPending: "Dein Kauf ist aktiv, aber die Store-Bestätigung steht aus. Stelle erneut wieder her, um es nochmals zu versuchen.",
    restoredRetryRequired: "Einige Käufe konnten nicht geprüft werden. Versuche die Wiederherstellung erneut.",
    restoredAttentionRequired: "Ein Kauf konnte nicht wiederhergestellt werden. Kontaktiere den Support zur Prüfung.",
    restoredNone: "Keine früheren Käufe zur Wiederherstellung.",
  },
  fr: {
    period: "/mois",
    inference: "L'inférence n'est pas incluse.",
    providerCost: "Connectez le BYOK du tenant ou un fournisseur local ; les coûts du fournisseur sont à votre charge.",
    unavailable: "Statut du forfait indisponible",
    restoredActive: "Achats restaurés — votre forfait est actif.",
    restoredManualReview: "Un achat restauré nécessite une vérification manuelle.",
    restoredFinishPending: "Votre achat est actif, mais l’accusé du store est en attente. Relancez la restauration pour réessayer.",
    restoredRetryRequired: "Certains achats n’ont pas pu être vérifiés. Relancez la restauration.",
    restoredAttentionRequired: "Un achat n’a pas pu être restauré. Contactez l’assistance pour vérification.",
    restoredNone: "Aucun achat précédent à restaurer.",
  },
  ar: {
    period: "/شهر",
    inference: "تكلفة الاستدلال غير مشمولة.",
    providerCost: "اربط BYOK مملوكًا للمستأجر أو مزودًا محليًا؛ تكاليف المزود عليك.",
    unavailable: "حالة الخطة غير متاحة",
    restoredActive: "تم استرداد المشتريات — خطتك مفعّلة.",
    restoredManualReview: "تحتاج عملية شراء مستردة إلى مراجعة يدوية.",
    restoredFinishPending: "عملية الشراء نشطة، لكن إقرار المتجر ما زال معلقًا. أعد الاسترداد للمحاولة مرة أخرى.",
    restoredRetryRequired: "تعذر التحقق من بعض المشتريات. حاول الاسترداد مرة أخرى.",
    restoredAttentionRequired: "تعذر استرداد عملية شراء. تواصل مع الدعم للمراجعة.",
    restoredNone: "لا توجد مشتريات سابقة لاستردادها.",
  },
  "pt-BR": {
    period: "/mês",
    inference: "A inferência não está incluída.",
    providerCost: "Conecte um BYOK da sua organização ou um provedor local; os custos do provedor são seus.",
    unavailable: "Status do plano indisponível",
    restoredActive: "Compras restauradas — seu plano está ativo.",
    restoredManualReview: "Uma compra restaurada precisa de análise manual.",
    restoredFinishPending: "Sua compra está ativa, mas a confirmação da loja está pendente. Restaure novamente para tentar outra vez.",
    restoredRetryRequired: "Algumas compras não puderam ser verificadas. Tente restaurar novamente.",
    restoredAttentionRequired: "Uma compra não pôde ser restaurada. Entre em contato com o suporte para análise.",
    restoredNone: "Nenhuma compra anterior para restaurar.",
  },
  ja: {
    period: "/月",
    inference: "推論は含まれていません。",
    providerCost: "テナント所有のBYOKまたはローカルプロバイダーを接続してください。プロバイダーの費用はお客様のご負担となります。",
    unavailable: "プランの状態を取得できません",
    restoredActive: "購入を復元しました。プランは有効です。",
    restoredManualReview: "復元された購入には手動での確認が必要です。",
    restoredFinishPending: "購入は有効ですが、ストアでの承認処理が保留中です。再試行するにはもう一度復元してください。",
    restoredRetryRequired: "一部の購入を確認できませんでした。もう一度復元をお試しください。",
    restoredAttentionRequired: "購入を復元できませんでした。確認のためサポートにお問い合わせください。",
    restoredNone: "復元できる過去の購入はありません。",
  },
  it: {
    period: "/mese",
    inference: "L'inferenza non è inclusa.",
    providerCost: "Collega un BYOK di proprietà del tenant o un fornitore locale; i costi del fornitore sono a tuo carico.",
    unavailable: "Stato del piano non disponibile",
    restoredActive: "Acquisti ripristinati: il tuo piano è attivo.",
    restoredManualReview: "Un acquisto ripristinato richiede una verifica manuale.",
    restoredFinishPending: "Il tuo acquisto è attivo, ma la conferma dello store è in sospeso. Ripristina di nuovo per riprovare.",
    restoredRetryRequired: "Non è stato possibile verificare alcuni acquisti. Prova a ripristinare di nuovo.",
    restoredAttentionRequired: "Non è stato possibile ripristinare un acquisto. Contatta l'assistenza per una verifica.",
    restoredNone: "Nessun acquisto precedente da ripristinare.",
  },
  ko: {
    period: "/월",
    inference: "추론 비용은 포함되어 있지 않습니다.",
    providerCost: "테넌트 소유의 BYOK 또는 로컬 제공업체를 연결하세요. 제공업체 비용은 사용자가 부담합니다.",
    unavailable: "요금제 상태를 확인할 수 없음",
    restoredActive: "구매가 복원되었습니다. 요금제가 활성화되었습니다.",
    restoredManualReview: "복원된 구매에 수동 검토가 필요합니다.",
    restoredFinishPending: "구매는 활성 상태이지만 스토어 확인이 대기 중입니다. 다시 시도하려면 다시 복원하세요.",
    restoredRetryRequired: "일부 구매를 확인할 수 없습니다. 다시 복원해 보세요.",
    restoredAttentionRequired: "구매를 복원할 수 없습니다. 검토를 위해 지원팀에 문의하세요.",
    restoredNone: "복원할 이전 구매가 없습니다.",
  },
  id: {
    period: "/bln",
    inference: "Inferensi tidak termasuk.",
    providerCost: "Hubungkan BYOK milik tenant atau penyedia lokal; biaya penyedia menjadi tanggungan Anda.",
    unavailable: "Status paket tidak tersedia",
    restoredActive: "Pembelian dipulihkan — paket Anda aktif.",
    restoredManualReview: "Pembelian yang dipulihkan memerlukan peninjauan manual.",
    restoredFinishPending: "Pembelian Anda aktif, tetapi konfirmasi dari toko masih tertunda. Pulihkan lagi untuk mencoba ulang.",
    restoredRetryRequired: "Beberapa pembelian tidak dapat diperiksa. Coba pulihkan lagi.",
    restoredAttentionRequired: "Pembelian tidak dapat dipulihkan. Hubungi dukungan untuk peninjauan.",
    restoredNone: "Tidak ada pembelian sebelumnya untuk dipulihkan.",
  },
  pl: {
    period: "/mies.",
    inference: "Inferencja nie jest wliczona.",
    providerCost: "Podłącz własne klucze BYOK dzierżawcy lub lokalnego dostawcę; koszty dostawcy ponosisz Ty.",
    unavailable: "Stan planu niedostępny",
    restoredActive: "Zakupy przywrócone — Twój plan jest aktywny.",
    restoredManualReview: "Przywrócony zakup wymaga ręcznej weryfikacji.",
    restoredFinishPending: "Twój zakup jest aktywny, ale potwierdzenie ze sklepu jest w toku. Przywróć ponownie, aby spróbować jeszcze raz.",
    restoredRetryRequired: "Nie udało się sprawdzić niektórych zakupów. Spróbuj przywrócić ponownie.",
    restoredAttentionRequired: "Nie udało się przywrócić zakupu. Skontaktuj się z pomocą techniczną w celu weryfikacji.",
    restoredNone: "Brak wcześniejszych zakupów do przywrócenia.",
  },
  hi: {
    period: "/माह",
    inference: "इन्फ़रेंस शामिल नहीं है।",
    providerCost: "टेनेंट के स्वामित्व वाली BYOK या कोई लोकल प्रदाता कनेक्ट करें; प्रदाता की लागत आपकी होगी।",
    unavailable: "प्लान की स्थिति उपलब्ध नहीं है",
    restoredActive: "खरीदारी रीस्टोर हो गई — आपका प्लान सक्रिय है।",
    restoredManualReview: "रीस्टोर की गई एक खरीदारी की मैन्युअल समीक्षा ज़रूरी है।",
    restoredFinishPending: "आपकी खरीदारी सक्रिय है, लेकिन स्टोर की पुष्टि लंबित है। फिर से कोशिश करने के लिए दोबारा रीस्टोर करें।",
    restoredRetryRequired: "कुछ खरीदारियों की जाँच नहीं हो सकी। फिर से रीस्टोर करके देखें।",
    restoredAttentionRequired: "एक खरीदारी रीस्टोर नहीं हो सकी। समीक्षा के लिए सपोर्ट से संपर्क करें।",
    restoredNone: "रीस्टोर करने के लिए कोई पिछली खरीदारी नहीं है।",
  },
  "zh-Hans": {
    period: "/月",
    inference: "不包含推理费用。",
    providerCost: "连接租户自有的 BYOK 或本地提供商；提供商费用由您承担。",
    unavailable: "无法获取方案状态",
    restoredActive: "购买已恢复——您的方案已生效。",
    restoredManualReview: "一项已恢复的购买需要人工审核。",
    restoredFinishPending: "您的购买已生效，但商店确认仍在处理中。请再次恢复以重试。",
    restoredRetryRequired: "部分购买无法核验。请再次尝试恢复。",
    restoredAttentionRequired: "一项购买无法恢复。请联系客服进行审核。",
    restoredNone: "没有可恢复的历史购买。",
  },
};

describe("localized subscription truth", () => {
  it("covers the exact 14-locale catalog without a fallback locale", () => {
    expect(SUPPORTED_LOCALES).toEqual(["en", "tr", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"]);

    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      expect({
        period: t("plans.perMonth"),
        inference: t("plans.inferenceNotIncluded"),
        providerCost: t("plans.byokLocalCost"),
        unavailable: t("settings.planUnavailable"),
        restoredActive: t("plans.restoredOk"),
        restoredManualReview: t("plans.restoredManualReview"),
        restoredFinishPending: t("plans.restoredFinishPending"),
        restoredRetryRequired: t("plans.restoredRetryRequired"),
        restoredAttentionRequired: t("plans.restoredAttentionRequired"),
        restoredNone: t("plans.restoredNone"),
      }).toEqual(EXPECTED[locale]);
    }
  });

  it("describes the platform store management action truthfully in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const description = t("plans.unavailableDesc");
      const action = t("plans.openBilling");

      expect(description).toContain("App Store");
      expect(action).toContain("App Store");
      expect(description).not.toBe(action);
      expect(description).not.toMatch(DEAD_BILLING_COPY);
      expect(action).not.toMatch(DEAD_BILLING_COPY);
    }

    expect(i18nSource).not.toMatch(DEAD_BILLING_COPY);
  });

  it("keeps forbidden new-sale vocabulary out of every reachable billing contract", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const billingCopy = [
        t("plans.perMonth"),
        t("plans.inferenceNotIncluded"),
        t("plans.byokLocalCost"),
        t("settings.planUnavailable"),
        t("plans.restoredOk"),
        t("plans.restoredManualReview"),
        t("plans.restoredFinishPending"),
        t("plans.restoredRetryRequired"),
        t("plans.restoredAttentionRequired"),
        t("plans.restoredNone"),
      ].join(" ");
      expect(billingCopy).not.toMatch(/\b(?:annual|free|trial|creator|pro|business)\b/i);
    }

    expect(i18nSource).not.toMatch(/"plans\.(?:annual|perYear|feature\d+|catalogTruth|teamPeriod)"/);
    expect(i18nSource).not.toMatch(/\$(?:19|39)\b|active seat|aktif koltuk|asiento activo|aktiver Sitz|siège actif|مقعد نشط/i);
    expect(i18nSource).not.toMatch(/"settings\.(?:planFree|trialRunsLeft)"/);
  });

  it("renders canonical plan copy only through i18n keys", () => {
    for (const key of [
      "plans.perMonth",
      "plans.inferenceNotIncluded",
      "plans.byokLocalCost",
    ]) {
      expect(plansScreen).toContain(`t("${key}")`);
    }
    expect(plansScreen).not.toContain('t("plans.catalogTruth")');
    expect(plansScreen).toContain("authoritativePriceSummary(packages)");
    expect(plansScreen).toContain("pkg.priceLabel");
    expect(plansScreen).not.toMatch(/\$(?:19|39)\b/);
    expect(plansScreen).not.toMatch(/Individual \$19|Inference is not included|active seat \/ month|TEAM|teamPeriod/);
    expect(plansScreen).not.toContain('t("plans.annual")');
  });

  it("keeps coexisting active, manual-review, finish-pending, retry, attention and no-active messages distinct in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const messages = [
        t("plans.restoredOk"),
        t("plans.restoredManualReview"),
        t("plans.restoredFinishPending"),
        t("plans.restoredRetryRequired"),
        t("plans.restoredAttentionRequired"),
        t("plans.restoredNone"),
      ];
      expect(new Set(messages).size).toBe(6);
      expect(messages).toEqual([
        EXPECTED[locale].restoredActive,
        EXPECTED[locale].restoredManualReview,
        EXPECTED[locale].restoredFinishPending,
        EXPECTED[locale].restoredRetryRequired,
        EXPECTED[locale].restoredAttentionRequired,
        EXPECTED[locale].restoredNone,
      ]);
      expect(messages.join(" ")).not.toMatch(/\b(?:free|trial|creator|pro|business)\b/i);
    }
  });
});
