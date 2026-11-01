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
import { refreshAndroidChannelLabels, registerForPushNotifications, resolvePushTokenForSession, resetPushTokenLifecycleForTests } from "./notifications";

const ids = ["approvals", "risks", "default"];
const names = {
  it: ["Approvazioni", "Protezione dai rischi", "Attività"],
  ko: ["승인", "위험 보호", "활동"],
  id: ["Persetujuan", "Perlindungan risiko", "Aktivitas"],
  pl: ["Zatwierdzenia", "Ochrona przed ryzykiem", "Aktywność"],
  hi: ["मंज़ूरियाँ", "जोखिम सुरक्षा", "गतिविधि"],
  "zh-Hans": ["审批", "风险防护", "活动"],
"pt-BR": ["Aprovações","Risk Shield","Atividade"],
"ja": ["承認","Risk Shield","アクティビティ"],
  en: ["Approvals", "Risk Shield", "Activity"],
  tr: ["Onaylar", "Risk Kalkanı", "Etkinlik"],
  "es-419": ["Aprobaciones", "Escudo de riesgo", "Actividad"],
  de: ["Freigaben", "Risikoschild", "Aktivität"],
  fr: ["Approbations", "Bouclier de risque", "Activité"],
  ar: ["الموافقات", "درع المخاطر", "النشاط"],
};

beforeEach(() => {
  vi.clearAllMocks();
  resetPushTokenLifecycleForTests();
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe("registration continuation ownership at native dispatch boundaries", () => {
  it("does not start any registration effect for a retired caller", async () => {
    expect(await registerForPushNotifications({ shouldContinue: () => false })).toBeNull();
    expectNoRegistration();
    expect(native.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it("checks current ownership before querying permission after awaited Android setup", async () => {
    let current = true;
    const channel = deferred<null>(); const started = deferred<void>();
    native.setNotificationChannelAsync.mockImplementationOnce(() => { started.resolve(); return channel.promise; });
    const result = registerForPushNotifications({ shouldContinue: () => current });
    await started.promise; current = false; channel.resolve(null);
    expect(await result).toBeNull();
    expectNoRegistration();
  });

  it("does not dispatch a token lookup after a granted read completes for a retired caller", async () => {
    let current = true; const permission = deferred<{ status: string }>();
    const started = deferred<void>();
    native.getPermissionsAsync.mockImplementationOnce(() => { started.resolve(); return permission.promise; });
    const result = registerForPushNotifications({ allowRequest: false, shouldContinue: () => current });
    await started.promise; current = false; permission.resolve({ status: "granted" });
    expect(await result).toBeNull();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it("does not start a token lookup after an already-dispatched prompt completes for a retired caller", async () => {
    let current = true; const permission = deferred<{ status: string }>();
    const started = deferred<void>();
    native.getPermissionsAsync.mockResolvedValue({ status: "undetermined" });
    native.requestPermissionsAsync.mockImplementationOnce(() => { started.resolve(); return permission.promise; });
    const result = registerForPushNotifications({ shouldContinue: () => current });
    await started.promise; current = false; permission.resolve({ status: "granted" });
    expect(await result).toBeNull();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it("lets a current readonly caller retry a retired flight without escalating to a prompt", async () => {
    let oldCurrent = true; const permission = deferred<{ status: string }>();
    const started = deferred<void>();
    native.getPermissionsAsync.mockImplementationOnce(() => { started.resolve(); return permission.promise; });
    const old = resolvePushTokenForSession({ allowRequest: false, shouldContinue: () => oldCurrent });
    await started.promise;
    const current = resolvePushTokenForSession({ allowRequest: false, shouldContinue: () => true });
    oldCurrent = false; permission.resolve({ status: "granted" });
    expect(await old).toBeNull();
    expect(await current).toBe("fixture-token");
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(native.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it("does not let a retired joiner consume or replace a live flight", async () => {
    const permission = deferred<{ status: string }>(); const started = deferred<void>();
    native.getPermissionsAsync.mockImplementationOnce(() => { started.resolve(); return permission.promise; });
    const live = resolvePushTokenForSession({ allowRequest: false, shouldContinue: () => true });
    await started.promise;
    const retired = resolvePushTokenForSession({ shouldContinue: () => false });
    permission.resolve({ status: "granted" });
    expect(await retired).toBeNull();
    expect(await live).toBe("fixture-token");
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
  });
});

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

  it("a foreground denied check never prompts, acquires a token or resubmits channel settings", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    expect(await registerForPushNotifications({ allowRequest: false })).toBeNull();
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(native.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it("a granted foreground lookup acquires the token without prompting or changing channel preferences", async () => {
    expect(await registerForPushNotifications({ allowRequest: false })).toBe("fixture-token");
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(native.setNotificationChannelAsync).not.toHaveBeenCalled();
  });

  it("a no-prompt flight cannot suppress a concurrent first-login permission request", async () => {
    let release!: (status: { status: string }) => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    native.getPermissionsAsync.mockImplementationOnce(() => {
      entered(); return new Promise(resolve => { release = resolve; });
    }).mockResolvedValue({ status: "denied" });
    native.requestPermissionsAsync.mockResolvedValue({ status: "granted" });
    const foreground = resolvePushTokenForSession({ allowRequest: false });
    const login = resolvePushTokenForSession();
    await started; release({ status: "denied" });
    expect(await foreground).toBeNull();
    expect(await login).toBe("fixture-token");
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(2);
  });

  it("a foreground caller joins a pending login prompt without starting a second prompt", async () => {
    let release!: (status: { status: string }) => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    native.requestPermissionsAsync.mockImplementationOnce(() => {
      entered(); return new Promise(resolve => { release = resolve; });
    });
    const login = resolvePushTokenForSession(); await started;
    const foreground = resolvePushTokenForSession({ allowRequest: false });
    expect(foreground).toBe(login);
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    release({ status: "denied" });
    expect(await login).toBeNull(); expect(await foreground).toBeNull();
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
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
