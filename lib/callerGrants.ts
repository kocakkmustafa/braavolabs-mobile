import { ApiError, apiFetch } from "./api";

/** EK1-06: the installations of a person and the models each may use (platform media/caller-identity.md). */
export type AppInstallation = { applicationId: string; app: "desktop" | "cli" | "phone" | null; name: string | null; enrolledAt: string };
export type CallerGrant = { id: string; userId: string; applicationId: string; provider: string; model: string; voice: string | null; grantedAt: string };
export const GRANT_PROVIDERS = { FAL: "fal.ai", ELEVENLABS: "ElevenLabs", GOOGLE_TTS: "Google" } as const;
export type GrantProvider = keyof typeof GRANT_PROVIDERS;
export type GrantResult = "ok" | "exists" | "limit" | "gone" | "connect" | "refused" | "unclear";

type Row = Record<string, unknown>;
const rows = (raw: unknown, name: string): Row[] => {
  const list = (raw as Row | null)?.[name];
  if (!Array.isArray(list) || list.some(r => !r || typeof r !== "object")) throw new Error("Unexpected answer");
  return list as Row[];
};
const text = (v: unknown) => { if (typeof v !== "string" || !v || v.length > 300) throw new Error("Unexpected answer"); return v; };
const maybe = (v: unknown) => v === null || v === undefined ? null : text(v);

/** "off": this server does not have it (404). Anything unreadable throws. `phonesOnly`: no grants are asked for. */
export async function loadModelsPerApp(token: string, phonesOnly = false): Promise<{ installations: AppInstallation[]; grants: CallerGrant[] } | "off"> {
  try {
    const [apps, grants] = await Promise.all([
      apiFetch<unknown>("/media/caller-grants/installations", { token }),
      phonesOnly ? { grants: [] } : apiFetch<unknown>("/media/caller-grants", { token }),
    ]);
    return {
      installations: rows(apps, "installations").map((r): AppInstallation => ({ applicationId: text(r.applicationId), enrolledAt: text(r.enrolledAt), name: maybe(r.name),
        app: r.app === "desktop" || r.app === "cli" || r.app === "phone" ? r.app : null }))
        .filter(i => !phonesOnly || i.applicationId.startsWith("phone:")),
      grants: rows(grants, "grants").map(r => ({ id: text(r.id), userId: text(r.userId), applicationId: text(r.applicationId), provider: text(r.provider),
        model: text(r.model), voice: maybe(r.voice), grantedAt: text(r.grantedAt) })),
    };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return "off";
    throw e;
  }
}

/** The catalog names the picture models only; the names of voices and voice models are typed. */
export async function loadImageModels(token: string): Promise<string[]> {
  const raw = await apiFetch<{ models?: unknown }>("/media/catalog", { token });
  return rows(raw?.models, "image").map(r => text(r.model));
}

const VOICE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,64}$/;
/** Google has no model of its own: its voice stands in both places. */
export function grantBody(applicationId: string, provider: GrantProvider, model: string, voice: string) {
  const base = { applicationId, operation: "media.generate" as const, provider };
  const m = model.trim(), v = voice.trim();
  if (provider === "FAL") return m ? { ...base, model: m } : null;
  if (!VOICE.test(v)) return null;
  if (provider === "GOOGLE_TTS") return { ...base, model: v, voice: v };
  return /^[a-z0-9_]{1,48}$/.test(m) ? { ...base, model: m, voice: v } : null;
}

export async function addGrant(token: string, body: NonNullable<ReturnType<typeof grantBody>>): Promise<GrantResult> {
  try {
    await apiFetch<unknown>("/media/caller-grants", { method: "POST", token, body: JSON.stringify(body) });
    return "ok";
  } catch (e) {
    if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) return "unclear";
    return e.code === "CALLER_GRANT_EXISTS" ? "exists" : e.code === "CALLER_GRANT_LIMIT" ? "limit" :
      e.code === "CALLER_IDENTITY_REQUIRED" ? "connect" : e.status === 404 ? "gone" : "refused";
  }
}

/** Final. A 404 means that it is not there any more, which is what was asked for. */
export async function revokeGrant(token: string, id: string): Promise<"ok" | "connect" | "unclear"> {
  try {
    await apiFetch<unknown>(`/media/caller-grants/${id}`, { method: "DELETE", token });
    return "ok";
  } catch (e) {
    if (!(e instanceof ApiError)) return "unclear";
    return e.status === 404 ? "ok" : e.code === "CALLER_IDENTITY_REQUIRED" ? "connect" : "unclear";
  }
}
