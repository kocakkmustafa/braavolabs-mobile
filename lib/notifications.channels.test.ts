import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  getNotificationChannelAsync: vi.fn(),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getExpoPushTokenAsync: vi.fn(),
  AndroidImportance: { HIGH: 6, DEFAULT: 5 },
}));
const platform = vi.hoisted(() => ({ OS: "android" }));
const apiMock = vi.hoisted(() => ({ apiFetch: vi.fn(), api: {} }));
vi.mock("expo-notifications", () => native);
vi.mock("expo-device", () => ({ isDevice: true }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { extra: { eas: { projectId: "fixture" } } } } }));
vi.mock("react-native", () => ({ Platform: platform, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock("./api", () => apiMock);
vi.mock("./observability", () => ({ captureException: vi.fn() }));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { refreshAndroidChannelLabels, registerForPushNotifications } from "./notifications";

const ids = ["approvals", "risks", "default"];
const names = {
  en: ["Approvals", "Risk Shield", "Activity"],
  tr: ["Onaylar", "Risk Kalkanı", "Etkinlik"],
  "es-419": ["Aprobaciones", "Escudo de riesgo", "Actividad"],
  "pt-BR": ["Aprovações", "Escudo de Risco", "Atividade"],
  de: ["Freigaben", "Risikoschild", "Aktivität"],
  fr: ["Approbations", "Bouclier de risque", "Activité"],
  ja: ["承認", "リスクシールド", "アクティビティ"],
  ar: ["الموافقات", "درع المخاطر", "النشاط"],
  it: ["Approvazioni", "Scudo rischi", "Attività"],
  ko: ["승인", "리스크 실드", "활동"],
  id: ["Persetujuan", "Perisai Risiko", "Aktivitas"],
  pl: ["Zatwierdzenia", "Tarcza ryzyka", "Aktywność"],
  hi: ["मंज़ूरियाँ", "रिस्क शील्ड", "गतिविधि"],
  "zh-Hans": ["审批", "风险防护", "活动"],
};

beforeEach(() => {
  vi.clearAllMocks();
  platform.OS = "android";
  setLocale("en", { persist: false });
  native.setNotificationChannelAsync.mockResolvedValue(null);
  native.getNotificationChannelAsync.mockImplementation(async (id: string) => ({
    id, name: "Old", description: "Old", importance: 2, sound: "custom", vibrationPattern: [9, 9], showBadge: false,
  }));
  native.getPermissionsAsync.mockResolvedValue({ status: "granted" });
  native.requestPermissionsAsync.mockResolvedValue({ status: "denied" });
  native.getExpoPushTokenAsync.mockResolvedValue({ data: "fixture-token" });
});
afterEach(() => { platform.OS = "android"; });

function expectNoRegistration() {
  expect(native.getPermissionsAsync).not.toHaveBeenCalled();
  expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
  expect(apiMock.apiFetch).not.toHaveBeenCalled();
}

describe("Android channel localized metadata", () => {
  it("registration uses Turkish text with the exact previous IDs and alert defaults", async () => {
    setLocale("tr", { persist: false });
    expect(await registerForPushNotifications()).toBe("fixture-token");
    expect(native.setNotificationChannelAsync.mock.calls.map(([id, options]) => [id, options.name])).toEqual(ids.map((id, index) => [id, names.tr[index]]));
    expect(native.setNotificationChannelAsync.mock.calls.map(([id, { name, description, ...options }]) => [id, options])).toEqual([
      ["approvals", { importance: 6, sound: "default", vibrationPattern: [0, 250, 250, 250], lightColor: "#00d1ff" }],
      ["risks", { importance: 6, sound: "default", lightColor: "#f87171" }],
      ["default", { importance: 5, lightColor: "#a4e6ff" }],
    ]);
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
  });

  it.each(SUPPORTED_LOCALES)("%s updates existing channel texts without changing user settings or registration", async locale => {
    setLocale(locale, { persist: false });
    await refreshAndroidChannelLabels();
    expect(native.setNotificationChannelAsync.mock.calls.map(([id, options]) => [id, options.name])).toEqual(ids.map((id, index) => [id, names[locale][index]]));
    const descKeys = ["notifications.channelApprovalsDesc", "notifications.channelRisksDesc", "notifications.channelActivityDesc"];
    native.setNotificationChannelAsync.mock.calls.forEach(([id, options], index) => {
      expect(id).toBe(ids[index]);
      expect(options).toEqual({ name: names[locale][index], description: t(descKeys[index]!), importance: 2 });
      expect(options.description).not.toBe(descKeys[index]);
    });
    expectNoRegistration();
  });

  it("does not create absent channels on a language change", async () => {
    native.getNotificationChannelAsync.mockResolvedValue(null);
    await refreshAndroidChannelLabels();
    expect(native.getNotificationChannelAsync.mock.calls.flat()).toEqual(ids);
    expect(native.setNotificationChannelAsync).not.toHaveBeenCalled();
    expectNoRegistration();
  });

  it("is a no-op on iOS", async () => {
    platform.OS = "ios";
    await refreshAndroidChannelLabels();
    expect(native.getNotificationChannelAsync).not.toHaveBeenCalled();
    expect(native.setNotificationChannelAsync).not.toHaveBeenCalled();
    expectNoRegistration();
  });

  it("keeps denied-permission registration behavior unchanged", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    expect(await registerForPushNotifications()).toBeNull();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it("serializes overlapping locale refreshes so the latest locale wins every channel", async () => {
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    native.setNotificationChannelAsync.mockImplementationOnce(() => {
      entered();
      return new Promise(resolve => { release = () => resolve(null); });
    });
    const first = refreshAndroidChannelLabels();
    await started;
    setLocale("ar", { persist: false });
    const latest = refreshAndroidChannelLabels();
    release();
    await Promise.all([first, latest]);
    expect(native.setNotificationChannelAsync.mock.calls.map(([id]) => id)).toEqual([...ids, ...ids]);
    expect(native.setNotificationChannelAsync.mock.calls.slice(-3).map(([, options]) => options.name)).toEqual(names.ar);
    expectNoRegistration();
  });

  it("a failed refresh rejects without poisoning a later locale refresh", async () => {
    native.getNotificationChannelAsync.mockRejectedValueOnce(new Error("Native fixture failure"));
    await expect(refreshAndroidChannelLabels()).rejects.toThrow("Native fixture failure");
    setLocale("fr", { persist: false });
    await refreshAndroidChannelLabels();
    expect(native.setNotificationChannelAsync.mock.calls.map(([, options]) => options.name)).toEqual(names.fr);
    expectNoRegistration();
  });
});
