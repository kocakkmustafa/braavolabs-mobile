// EKP-03 (BRA-453): a team member registers, replaces or removes their OWN
// provider key for one team. Platform contract (flag MEMBER_PROVIDER_KEYS):
//   GET    /member-provider-keys/:companyId            -> { providers: [...] }
//   PUT    /member-provider-keys/:companyId/:provider  { apiKey } -> 204
//   DELETE /member-provider-keys/:companyId/:provider  -> 204
// Tenant and user come only from the session; no field can name another member.
// The server never returns a key and neither does this client: the key goes out
// in one PUT body and is not stored, echoed, logged or put in an error.
import { apiFetch, ApiError, SessionChangedError } from "./api";

/** OFF by default. While OFF the entry is hidden and no request leaves. */
export const MEMBER_PROVIDER_KEYS = process.env.EXPO_PUBLIC_MEMBER_PROVIDER_KEYS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

/** Product names, the same in every language. */
export const MEMBER_PROVIDERS = {
  ANTHROPIC: "Anthropic", OPENAI: "OpenAI", GOOGLE: "Google", MISTRAL: "Mistral", GROQ: "Groq", OPENROUTER: "OpenRouter",
  DEEPSEEK: "DeepSeek", KIMI: "Kimi", QWEN: "Qwen", CEREBRAS: "Cerebras", ZHIPU: "Zhipu GLM",
} as const;
export type MemberProvider = keyof typeof MEMBER_PROVIDERS;
export const isMemberProvider = (v: unknown): v is MemberProvider =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(MEMBER_PROVIDERS, v);

/** Same shape the server accepts: visible ASCII, no whitespace, 1..8192. */
export const validMemberKey = (v: string) => v.length <= 8192 && /^[!-~]+$/.test(v);

export type MemberKeyErrorCode = "disabled" | "invalid" | "auth" | "notMember" | "rate" | "failed";
/** Carries a code only: never the key and never server text. */
export class MemberKeyError extends Error {
  constructor(readonly code: MemberKeyErrorCode) {
    super(code);
    this.name = "MemberKeyError";
  }
}

function classify(e: unknown): Error {
  // The screen drops a result of an earlier session; nothing to show.
  if (e instanceof MemberKeyError || e instanceof SessionChangedError) return e;
  if (e instanceof ApiError) {
    if (e.status === 401) return new MemberKeyError("auth");
    if (e.status === 429) return new MemberKeyError("rate");
    if (e.status === 400) return new MemberKeyError("invalid");
    // Flag OFF on the server answers a bare "Not found"; a non-member (or an
    // unknown team) gets the fixed "Member credential unavailable".
    if (e.status === 404) return new MemberKeyError(e.message === "Member credential unavailable" ? "notMember" : "disabled");
  }
  return new MemberKeyError("failed");
}

async function send(token: string, method: "GET" | "PUT" | "DELETE", companyId: string, provider?: MemberProvider, apiKey?: string,
  mayReplay?: () => boolean) {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(companyId)) throw new MemberKeyError("invalid");
  if (provider !== undefined && !isMemberProvider(provider)) throw new MemberKeyError("invalid");
  try {
    return await apiFetch<unknown>(`/member-provider-keys/${companyId}${provider ? `/${provider}` : ""}`, {
      token, method, cache: "no-store", canReplayAfterRefresh: mayReplay, ...(apiKey === undefined ? {} : { body: JSON.stringify({ apiKey }) }),
    });
  } catch (e) {
    throw classify(e);
  }
}

export const memberKeys = {
  /** Providers this member has registered for the team (names only). */
  async list(token: string, companyId: string): Promise<MemberProvider[]> {
    const r = await send(token, "GET", companyId) as { providers?: unknown } | null | undefined;
    if (!r || !Array.isArray(r.providers)) throw new MemberKeyError("failed");
    return r.providers.filter(isMemberProvider);
  },
  /** Register or replace. The key is not kept. `mayReplay`: whether a refused sign-in may still be refreshed and the write sent. */
  async set(token: string, companyId: string, provider: MemberProvider, apiKey: string, mayReplay: () => boolean): Promise<void> {
    if (!validMemberKey(apiKey)) throw new MemberKeyError("invalid");
    await send(token, "PUT", companyId, provider, apiKey, mayReplay);
  },
  async remove(token: string, companyId: string, provider: MemberProvider, mayReplay: () => boolean): Promise<void> {
    await send(token, "DELETE", companyId, provider, undefined, mayReplay);
  },
};
