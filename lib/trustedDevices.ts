import { apiFetch, type AuthSessionSnapshot } from "./api";

export const TRUSTED_DEVICES =
  process.env.EXPO_PUBLIC_TRUSTED_DEVICES === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
export type Device = Readonly<{ deviceId: string; keyId: string }>;
type Post = (action: "list" | "revoke", body: Record<string, unknown>) => Promise<unknown>;

export type DeviceView = {
  phase: "idle" | "loading" | "ready" | "confirm" | "error" | "unknown" | "removed";
  authorize?: (password: string) => Promise<void>;
  close?: () => void;
  reload?: () => Promise<void>;
  rows?: { device: Device; select: () => void }[];
  selected?: Device;
  confirm?: () => Promise<void>;
  cancel?: () => void;
};

function binding(raw: unknown): Device {
  const row = raw as Device;
  const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_:-]{1,200}$/.test(value);
  if (!row || Object.keys(row).length !== 2 || !id(row.deviceId) || !id(row.keyId)) {
    throw new Error("Invalid device binding");
  }
  return { deviceId: row.deviceId, keyId: row.keyId };
}

export function deviceList(raw: unknown): Device[] {
  const value = raw as { devices: unknown[] };
  if (!value || Object.keys(value).length !== 1 || !Array.isArray(value.devices)) throw new Error("Invalid devices");
  const rows = value.devices.map(binding);
  if (new Set(rows.map(d => d.deviceId)).size !== rows.length ||
      new Set(rows.map(d => d.keyId)).size !== rows.length) throw new Error("Ambiguous device");
  return rows;
}

// Every rendered action belongs to one owner, visit and version of the view.
export function trustedDevices(post: Post, current: () => boolean, show: (state: DeviceView) => void) {
  let active = true;
  let version = 0;
  const valid = (ticket: number) => active && version === ticket && current();

  function render(phase: "idle" | "error" | "unknown" | "ready" | "removed", devices?: Device[]) {
    const ticket = ++version;
    show({
      phase,
      reload: () => load(ticket),
      rows: devices?.map(device => ({
        device,
        select() {
          if (!valid(ticket)) return;
          const confirmation = ++version;
          show({
            phase: "confirm", selected: device,
            cancel() { if (valid(confirmation)) render("ready", devices); },
            confirm: () => load(confirmation, device),
          });
        },
      })),
    });
  }

  async function load(ticket: number, revoke?: Device) {
    if (!valid(ticket)) return;
    const request = ++version;
    show({ phase: "loading" });
    try {
      if (revoke) {
        const ack = binding(await post("revoke", { ...revoke, confirmed: true }));
        if (!valid(request)) return;
        if (ack.deviceId !== revoke.deviceId || ack.keyId !== revoke.keyId) throw new Error("Unconfirmed");
      }
      const rows = deviceList(await post("list", {}));
      if (!valid(request)) return;
      if (revoke && rows.some(d => d.deviceId === revoke.deviceId || d.keyId === revoke.keyId)) {
        throw new Error("Still active");
      }
      render(revoke ? "removed" : "ready", rows);
    } catch {
      if (valid(request)) render(revoke ? "unknown" : "error");
    }
  }
  render("idle");
  return () => { active = false; };
}

// Inventory is account-scoped. Its password-bound owner session cannot be
// borrowed from phone enrollment, or used as evidence of a particular pair.
export function manageDevices(owner: AuthSessionSnapshot, current: () => boolean, show: (view: DeviceView) => void) {
  const { token, tenantId, userId, generation } = owner;
  let active = true;
  let epoch = 0;
  let retire = () => {};
  const visible = () => active && current();

  function reset(phase: "idle" | "error" | "unknown" = "idle") {
    const ticket = ++epoch;
    retire();
    retire = () => {};
    if (!visible()) return;
    show({
      phase,
      async authorize(password) {
        if (!visible() || ticket !== epoch || !password || !token || !tenantId || !userId ||
            !Number.isSafeInteger(generation) || process.env.EXPO_PUBLIC_MOCK === "1") return;
        const attempt = ++epoch;
        const controller = new AbortController();
        const started = performance.now();
        const wall = Date.now();
        let handle: string | null = null;
        let stop = () => {};
        let revoking = false;
        const close = () => { if (attempt === epoch) reset(revoking ? "unknown" : "idle"); };
        const expire = () => { if (attempt === epoch) reset(revoking ? "unknown" : "error"); };
        const timer = setTimeout(expire, 300_000);
        retire = () => {
          handle = null;
          clearTimeout(timer);
          stop();
          controller.abort();
        };
        const valid = () => {
          if (attempt !== epoch || !visible()) return false;
          const age = Math.ceil(performance.now() - started);
          if (age >= 0 && age < 300_000 && Date.now() - wall < 300_000) return true;
          expire();
          return false;
        };
        const options = {
          method: "POST", token, signal: controller.signal, cache: "no-store", redirect: "error", skipAuthRefresh: true,
        } as const;
        const post: Post = async (action, body) => {
          if (!valid() || !handle) throw new Error("Inactive owner");
          if (action === "revoke") revoking = true;
          const result = await apiFetch<unknown>("/device-pairing/v1/" + action, {
            ...options, expectedStatus: 200, body: JSON.stringify(body),
            headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
          });
          if (!valid()) throw new Error("Expired owner");
          return result;
        };
        show({ phase: "loading", close });
        try {
          const request = apiFetch<unknown>("/auth/pairing-session", {
            ...options, expectedStatus: 201, body: JSON.stringify({ side: "owner", password }),
          });
          password = "";
          const raw = await request;
          if (!valid()) return;
          const issued = (raw as { handle?: unknown } | null)?.handle;
          if (!raw || typeof raw !== "object" || Object.keys(raw).length !== 1 ||
              typeof issued !== "string" || !/^[a-f0-9]{64}$/.test(issued) || issued === token) return reset("error");
          handle = issued;
          let load: DeviceView["reload"];
          stop = trustedDevices(post, valid, state => {
            if (!valid()) return;
            if (state.phase === "idle") { load = state.reload; return; }
            if (state.phase === "error" || state.phase === "unknown") return reset(state.phase);
            if (state.phase === "removed") revoking = false;
            show({ ...state, close });
          });
          await load?.();
        } catch {
          if (valid()) reset("error");
        }
      },
    });
  }
  reset();
  return () => { active = false; epoch++; retire(); };
}
