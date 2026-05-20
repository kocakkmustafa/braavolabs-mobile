/**
 * Minimal in-app i18n.
 *
 * The web project uses next-intl with 6 locales × 600+ keys. Mobile
 * doesn't need that scale — companion UI is read+approve, so the
 * total string surface is small. Rather than pull in a runtime
 * (i18n-js, react-i18next, expo-localization) and add 30-80KB to
 * every bundle, we ship a 30-line helper:
 *
 *   - `t("key", { name: "Alice" })` looks up the key in the active
 *     locale, falls back to English, falls back to the key itself
 *     (with the placeholders interpolated so the UI still reads
 *     sensibly during development before the key has been added).
 *   - Locale is resolved from the OS at boot via expo-localization
 *     when available, otherwise English. Users can override via
 *     Settings → Language.
 *   - RTL (Arabic) is honoured via `I18nManager.forceRTL` on the
 *     first read, with a hint to restart the app — Expo Router
 *     doesn't yet support live RTL flips mid-session.
 *
 * The bundled locales mirror the web project: en, tr, es, de, fr,
 * ar. Strings here are the subset of web keys that map to mobile's
 * "read + approve" surface plus a handful mobile-specific ones
 * (Push consent prompt, IAP screen).
 */

import { I18nManager } from "react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type Locale = "en" | "tr" | "es" | "de" | "fr" | "ar";
export const SUPPORTED_LOCALES: Locale[] = ["en", "tr", "es", "de", "fr", "ar"];

// ── Locale dictionaries (compact subset; web has the full set) ──

type Dict = Record<string, string>;

const EN: Dict = {
  // Auth
  "auth.signIn": "Sign in",
  "auth.signOut": "Sign out",
  "auth.signUp": "Create account",
  "auth.email": "Email",
  "auth.password": "Password",
  "auth.confirmPassword": "Confirm password",
  "auth.forgotPassword": "Forgot password?",
  "auth.continueWithApple": "Continue with Apple",
  "auth.continueWithGoogle": "Continue with Google",
  "auth.continueWithGithub": "Continue with GitHub",
  "auth.orDivider": "or",
  "auth.aiDisclosure": "Powered by AI · how we handle your data",
  "auth.alreadyHaveAccount": "Already have an account?",
  "auth.dontHaveAccount": "Don't have an account?",
  // Tabs
  "tab.dashboard": "Dashboard",
  "tab.companies": "Companies",
  "tab.workflows": "Workflows",
  "tab.approvals": "Approvals",
  "tab.more": "More",
  // Dashboard
  "dashboard.activeCompanies": "Active companies",
  "dashboard.runningPipelines": "Running pipelines",
  "dashboard.pendingApprovals": "Pending approvals",
  "dashboard.recentActivity": "Recent activity",
  // Approvals
  "approvals.empty": "No pending approvals",
  "approvals.approve": "Approve",
  "approvals.reject": "Reject",
  "approvals.confirmReject": "Reject this spend?",
  // Common
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.retry": "Retry",
  "common.loading": "Loading…",
  "common.error": "Something went wrong",
  // Settings
  "settings.language": "Language",
  "settings.notifications": "Notifications",
  "settings.deleteAccount": "Delete account",
  "settings.plan": "Plan",
  // Logout
  "logout.title": "Sign out",
  "logout.body": "You'll need to sign in again to monitor your AI companies.",
  // Empty workspace funnel — Mobile is read+approve, authoring lives
  // on the web. New signups get this flow on the Companies tab and
  // the Dashboard.
  "empty.workspaceTitle": "Welcome aboard",
  "empty.workspaceDesc": "Start with a subscription, then build your first AI company on the web — it's a 10-minute desktop flow with file uploads and BYOK keys that aren't great on a phone.",
  "empty.subscribe": "Choose a plan",
  "empty.openWeb": "Open web dashboard",
  "empty.alreadySubscribed": "Already subscribed — open web",
};

const TR: Dict = {
  "auth.signIn": "Giriş yap",
  "auth.signOut": "Çıkış yap",
  "auth.signUp": "Hesap oluştur",
  "auth.email": "E-posta",
  "auth.password": "Şifre",
  "auth.confirmPassword": "Şifreyi doğrula",
  "auth.forgotPassword": "Şifremi unuttum",
  "auth.continueWithApple": "Apple ile devam et",
  "auth.continueWithGoogle": "Google ile devam et",
  "auth.continueWithGithub": "GitHub ile devam et",
  "auth.orDivider": "veya",
  "auth.aiDisclosure": "Yapay zeka destekli · verilerinizi nasıl kullanıyoruz",
  "auth.alreadyHaveAccount": "Zaten hesabın var mı?",
  "auth.dontHaveAccount": "Hesabın yok mu?",
  "tab.dashboard": "Panel",
  "tab.companies": "Şirketler",
  "tab.workflows": "İş Akışları",
  "tab.approvals": "Onaylar",
  "tab.more": "Daha Fazla",
  "dashboard.activeCompanies": "Aktif şirketler",
  "dashboard.runningPipelines": "Çalışan akışlar",
  "dashboard.pendingApprovals": "Bekleyen onaylar",
  "dashboard.recentActivity": "Son aktiviteler",
  "approvals.empty": "Bekleyen onay yok",
  "approvals.approve": "Onayla",
  "approvals.reject": "Reddet",
  "approvals.confirmReject": "Bu harcama reddedilsin mi?",
  "common.cancel": "İptal",
  "common.save": "Kaydet",
  "common.retry": "Tekrar dene",
  "common.loading": "Yükleniyor…",
  "common.error": "Bir sorun oluştu",
  "settings.language": "Dil",
  "settings.notifications": "Bildirimler",
  "settings.deleteAccount": "Hesabı sil",
  "settings.plan": "Plan",
  "logout.title": "Çıkış yap",
  "logout.body": "AI şirketlerinizi izlemek için tekrar giriş yapmanız gerekecek.",
  "empty.workspaceTitle": "Hoş geldin",
  "empty.workspaceDesc": "Önce bir abonelik seç, sonra ilk AI şirketini web panelinden kur — dosya yükleme ve API anahtarı girişi telefonda zor olduğundan kurulum masaüstünde yapılıyor (~10 dk).",
  "empty.subscribe": "Plan seç",
  "empty.openWeb": "Web panelini aç",
  "empty.alreadySubscribed": "Zaten abonesin — web panelini aç",
};

const ES: Dict = {
  "auth.signIn": "Iniciar sesión",
  "auth.signOut": "Cerrar sesión",
  "auth.signUp": "Crear cuenta",
  "auth.email": "Email",
  "auth.password": "Contraseña",
  "auth.confirmPassword": "Confirmar contraseña",
  "auth.forgotPassword": "¿Olvidaste tu contraseña?",
  "auth.continueWithApple": "Continuar con Apple",
  "auth.continueWithGoogle": "Continuar con Google",
  "auth.continueWithGithub": "Continuar con GitHub",
  "auth.orDivider": "o",
  "auth.aiDisclosure": "Impulsado por IA · cómo manejamos tus datos",
  "auth.alreadyHaveAccount": "¿Ya tienes una cuenta?",
  "auth.dontHaveAccount": "¿No tienes una cuenta?",
  "tab.dashboard": "Panel",
  "tab.companies": "Empresas",
  "tab.workflows": "Flujos",
  "tab.approvals": "Aprobaciones",
  "tab.more": "Más",
  "dashboard.activeCompanies": "Empresas activas",
  "dashboard.runningPipelines": "Pipelines en ejecución",
  "dashboard.pendingApprovals": "Aprobaciones pendientes",
  "dashboard.recentActivity": "Actividad reciente",
  "approvals.empty": "Sin aprobaciones pendientes",
  "approvals.approve": "Aprobar",
  "approvals.reject": "Rechazar",
  "approvals.confirmReject": "¿Rechazar este gasto?",
  "common.cancel": "Cancelar",
  "common.save": "Guardar",
  "common.retry": "Reintentar",
  "common.loading": "Cargando…",
  "common.error": "Algo salió mal",
  "settings.language": "Idioma",
  "settings.notifications": "Notificaciones",
  "settings.deleteAccount": "Eliminar cuenta",
  "settings.plan": "Plan",
  "logout.title": "Cerrar sesión",
  "logout.body": "Tendrás que iniciar sesión de nuevo para monitorizar tus empresas de IA.",
  "empty.workspaceTitle": "Bienvenido",
  "empty.workspaceDesc": "Empieza con una suscripción y luego crea tu primera empresa de IA desde la web — el flujo de escritorio (10 min) maneja la carga de archivos y las claves BYOK mejor que el móvil.",
  "empty.subscribe": "Elegir plan",
  "empty.openWeb": "Abrir panel web",
  "empty.alreadySubscribed": "Ya suscrito — abrir web",
};

const DE: Dict = {
  "auth.signIn": "Anmelden",
  "auth.signOut": "Abmelden",
  "auth.signUp": "Konto erstellen",
  "auth.email": "E-Mail",
  "auth.password": "Passwort",
  "auth.confirmPassword": "Passwort bestätigen",
  "auth.forgotPassword": "Passwort vergessen?",
  "auth.continueWithApple": "Mit Apple fortfahren",
  "auth.continueWithGoogle": "Mit Google fortfahren",
  "auth.continueWithGithub": "Mit GitHub fortfahren",
  "auth.orDivider": "oder",
  "auth.aiDisclosure": "KI-gestützt · so verwenden wir Ihre Daten",
  "auth.alreadyHaveAccount": "Schon ein Konto?",
  "auth.dontHaveAccount": "Noch kein Konto?",
  "tab.dashboard": "Übersicht",
  "tab.companies": "Unternehmen",
  "tab.workflows": "Workflows",
  "tab.approvals": "Freigaben",
  "tab.more": "Mehr",
  "dashboard.activeCompanies": "Aktive Unternehmen",
  "dashboard.runningPipelines": "Laufende Pipelines",
  "dashboard.pendingApprovals": "Offene Freigaben",
  "dashboard.recentActivity": "Letzte Aktivität",
  "approvals.empty": "Keine offenen Freigaben",
  "approvals.approve": "Freigeben",
  "approvals.reject": "Ablehnen",
  "approvals.confirmReject": "Diese Ausgabe ablehnen?",
  "common.cancel": "Abbrechen",
  "common.save": "Speichern",
  "common.retry": "Wiederholen",
  "common.loading": "Wird geladen…",
  "common.error": "Etwas ist schiefgelaufen",
  "settings.language": "Sprache",
  "settings.notifications": "Benachrichtigungen",
  "settings.deleteAccount": "Konto löschen",
  "settings.plan": "Tarif",
  "logout.title": "Abmelden",
  "logout.body": "Sie müssen sich erneut anmelden, um Ihre KI-Unternehmen zu überwachen.",
  "empty.workspaceTitle": "Willkommen",
  "empty.workspaceDesc": "Starten Sie mit einem Abo und richten Sie dann Ihr erstes KI-Unternehmen im Web-Dashboard ein — Datei-Uploads und BYOK-Schlüssel funktionieren am Desktop besser (~10 min).",
  "empty.subscribe": "Plan wählen",
  "empty.openWeb": "Web-Dashboard öffnen",
  "empty.alreadySubscribed": "Bereits abonniert — Web öffnen",
};

const FR: Dict = {
  "auth.signIn": "Se connecter",
  "auth.signOut": "Se déconnecter",
  "auth.signUp": "Créer un compte",
  "auth.email": "E-mail",
  "auth.password": "Mot de passe",
  "auth.confirmPassword": "Confirmer le mot de passe",
  "auth.forgotPassword": "Mot de passe oublié ?",
  "auth.continueWithApple": "Continuer avec Apple",
  "auth.continueWithGoogle": "Continuer avec Google",
  "auth.continueWithGithub": "Continuer avec GitHub",
  "auth.orDivider": "ou",
  "auth.aiDisclosure": "Propulsé par IA · comment nous gérons vos données",
  "auth.alreadyHaveAccount": "Vous avez déjà un compte ?",
  "auth.dontHaveAccount": "Pas encore de compte ?",
  "tab.dashboard": "Tableau de bord",
  "tab.companies": "Entreprises",
  "tab.workflows": "Workflows",
  "tab.approvals": "Approbations",
  "tab.more": "Plus",
  "dashboard.activeCompanies": "Entreprises actives",
  "dashboard.runningPipelines": "Pipelines en cours",
  "dashboard.pendingApprovals": "Approbations en attente",
  "dashboard.recentActivity": "Activité récente",
  "approvals.empty": "Aucune approbation en attente",
  "approvals.approve": "Approuver",
  "approvals.reject": "Refuser",
  "approvals.confirmReject": "Refuser cette dépense ?",
  "common.cancel": "Annuler",
  "common.save": "Enregistrer",
  "common.retry": "Réessayer",
  "common.loading": "Chargement…",
  "common.error": "Une erreur s'est produite",
  "settings.language": "Langue",
  "settings.notifications": "Notifications",
  "settings.deleteAccount": "Supprimer le compte",
  "settings.plan": "Forfait",
  "logout.title": "Se déconnecter",
  "logout.body": "Vous devrez vous reconnecter pour superviser vos entreprises d'IA.",
  "empty.workspaceTitle": "Bienvenue",
  "empty.workspaceDesc": "Commencez par un abonnement, puis configurez votre première entreprise IA depuis le web — le flux desktop (~10 min) gère mieux les uploads et les clés BYOK.",
  "empty.subscribe": "Choisir un plan",
  "empty.openWeb": "Ouvrir le panneau web",
  "empty.alreadySubscribed": "Déjà abonné — ouvrir le web",
};

const AR: Dict = {
  "auth.signIn": "تسجيل الدخول",
  "auth.signOut": "تسجيل الخروج",
  "auth.signUp": "إنشاء حساب",
  "auth.email": "البريد الإلكتروني",
  "auth.password": "كلمة المرور",
  "auth.confirmPassword": "تأكيد كلمة المرور",
  "auth.forgotPassword": "نسيت كلمة المرور؟",
  "auth.continueWithApple": "المتابعة عبر Apple",
  "auth.continueWithGoogle": "المتابعة عبر Google",
  "auth.continueWithGithub": "المتابعة عبر GitHub",
  "auth.orDivider": "أو",
  "auth.aiDisclosure": "مدعوم بالذكاء الاصطناعي · كيف نتعامل مع بياناتك",
  "auth.alreadyHaveAccount": "هل لديك حساب بالفعل؟",
  "auth.dontHaveAccount": "ليس لديك حساب؟",
  "tab.dashboard": "اللوحة",
  "tab.companies": "الشركات",
  "tab.workflows": "سير العمل",
  "tab.approvals": "الموافقات",
  "tab.more": "المزيد",
  "dashboard.activeCompanies": "الشركات النشطة",
  "dashboard.runningPipelines": "المسارات النشطة",
  "dashboard.pendingApprovals": "الموافقات المعلقة",
  "dashboard.recentActivity": "النشاط الأخير",
  "approvals.empty": "لا توجد موافقات معلقة",
  "approvals.approve": "موافقة",
  "approvals.reject": "رفض",
  "approvals.confirmReject": "رفض هذا الإنفاق؟",
  "common.cancel": "إلغاء",
  "common.save": "حفظ",
  "common.retry": "إعادة المحاولة",
  "common.loading": "جارٍ التحميل…",
  "common.error": "حدث خطأ ما",
  "settings.language": "اللغة",
  "settings.notifications": "الإشعارات",
  "settings.deleteAccount": "حذف الحساب",
  "settings.plan": "الخطة",
  "logout.title": "تسجيل الخروج",
  "logout.body": "ستحتاج إلى تسجيل الدخول مرة أخرى لمراقبة شركات الذكاء الاصطناعي الخاصة بك.",
  "empty.workspaceTitle": "أهلاً بك",
  "empty.workspaceDesc": "ابدأ باشتراك ثم أعدّ شركتك الأولى للذكاء الاصطناعي من لوحة الويب — التدفق المكتبي (~١٠ دقائق) يتعامل مع رفع الملفات ومفاتيح BYOK بشكل أفضل من الهاتف.",
  "empty.subscribe": "اختر خطة",
  "empty.openWeb": "افتح لوحة الويب",
  "empty.alreadySubscribed": "مشترك بالفعل — افتح الويب",
};

const DICTIONARIES: Record<Locale, Dict> = { en: EN, tr: TR, es: ES, de: DE, fr: FR, ar: AR };

// ── Active-locale state + subscribers ───────────────────────

const STORAGE_KEY = "braavolabs:locale";
let activeLocale: Locale = "en";
const subscribers = new Set<() => void>();

function notify() {
  for (const fn of subscribers) fn();
}

/**
 * Initialise the active locale from storage (highest priority) →
 * device locale → `en`. Call once at app boot, before the first
 * `t()` reads. The OS-locale path uses `expo-localization` if
 * available; the dynamic-require keeps the helper usable in
 * test/dev environments where expo-localization isn't installed.
 */
export async function initI18n(): Promise<void> {
  let stored: Locale | null = null;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw && (SUPPORTED_LOCALES as string[]).includes(raw)) {
      stored = raw as Locale;
    }
  } catch {
    /* ignore */
  }
  if (stored) {
    setLocale(stored, { persist: false });
    return;
  }

  // Best-effort OS lookup. We can't do `require("expo-localization")`
  // because Metro statically resolves require() calls at bundle time —
  // when the package isn't a dependency (the lib was designed to work
  // standalone), Metro replaces the missing module with `undefined` and
  // the call throws "Requiring unknown module" before the try/catch
  // runs. Instead, use globalThis Intl + the RN platform's native
  // NSLocale bridge through the global ExponentConstants symbol which
  // Expo Go exposes universally.
  let osLocale: string | undefined;
  try {
    const intlLocale = (Intl as { DateTimeFormat?: () => { resolvedOptions: () => { locale: string } } })
      .DateTimeFormat?.()
      .resolvedOptions().locale;
    if (intlLocale) osLocale = intlLocale.slice(0, 2).toLowerCase();
  } catch {
    /* Intl might not be available in some RN engines — fall through */
  }
  const inferred = osLocale && (SUPPORTED_LOCALES as string[]).includes(osLocale)
    ? (osLocale as Locale)
    : "en";
  setLocale(inferred, { persist: false });
}

export function getLocale(): Locale {
  return activeLocale;
}

export function setLocale(next: Locale, options: { persist?: boolean } = { persist: true }): void {
  if (!(SUPPORTED_LOCALES as string[]).includes(next)) return;
  activeLocale = next;
  if (options.persist) {
    AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
  }
  // RTL flip — only forces on first switch, the user must restart to
  // see the change because Expo Router rehydrates layout once.
  const rtl = next === "ar";
  if (I18nManager.isRTL !== rtl) {
    try {
      I18nManager.allowRTL(true);
      I18nManager.forceRTL(rtl);
    } catch {
      /* ignore */
    }
  }
  notify();
}

// ── Lookup + interpolation ──────────────────────────────────

const PLACEHOLDER_RE = /\{(\w+)\}/g;

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(PLACEHOLDER_RE, (_, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : `{${name}}`,
  );
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const active = DICTIONARIES[activeLocale];
  const fallback = DICTIONARIES.en;
  const raw = active[key] ?? fallback[key] ?? key;
  return interpolate(raw, vars);
}

// ── React hook: subscribes to locale changes ────────────────

export function useLocale(): Locale {
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
    () => activeLocale,
    () => "en",
  );
}

/**
 * Convenience hook returning a stable `t(key, vars)` function that
 * re-renders the consumer when the locale changes. Equivalent to
 * `useTranslations()` in next-intl.
 */
export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  // Force re-render on locale change.
  useLocale();
  return t;
}
