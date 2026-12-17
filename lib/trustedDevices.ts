import { apiFetch } from "./api";

export const TRUSTED_DEVICES = false;
export type Device = Readonly<{ deviceId: string; keyId: string }>;
type Post = (action: "list" | "revoke", body: Record<string, unknown>) => Promise<unknown>;

export function devicePost(token: () => string | null): Post {
  return (action, body) => {
    const bearer = token();
    if (!bearer) throw new Error("No active session");
    return apiFetch("/device-pairing/v1/" + action, {
      method: "POST", token: bearer, body: JSON.stringify(body),
      canReplayAfterRefresh: () => false,
    });
  };
}

export type DeviceView = {
  phase: "idle" | "loading" | "ready" | "confirm" | "error" | "unknown" | "removed";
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
  if (!value || !Array.isArray(value.devices)) throw new Error("Invalid devices");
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
