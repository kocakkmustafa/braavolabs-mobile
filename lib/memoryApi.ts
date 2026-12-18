import { apiFetch, ApiError, type AuthSessionSnapshot, type FetchOptions } from "./api";
import { memoryReview, type MemoryChoice, type MemoryCompany } from "./memoryConsent";
import type { EditPort } from "./memoryEdit";
import type { SavedSource } from "./savedMemory";

export const MEMORY_API = false;
type HeadersReader = NonNullable<FetchOptions["onResponseHeaders"]>;
type Options = {
  companyId: string;
  session: () => AuthSessionSnapshot;
  lifetime: AbortSignal;
  // Must decode an authoritative DB sample for this exact response. No
  // production decoder until the server defines it. Never use the phone clock.
  previewTime?: (headers: Parameters<HeadersReader>[0]) => number | null;
};

function requireValue(ok: unknown): asserts ok {
  if (!ok) throw new Error("Memory unavailable");
}
function segment(id: string) {
  requireValue(typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id));
  return id;
}

// Only the existing app transport handles authentication, offline routing,
// timeout and cancellation. The adapter never retries a memory operation.
export async function openMemoryApi({ companyId, session, lifetime, previewTime }: Options) {
  const { userId, tenantId, generation, token: bearer } = session();
  requireValue(userId && tenantId && bearer && Number.isSafeInteger(generation));
  const query = "?companyId=" + segment(companyId);
  const scope = new AbortController();
  const retire = () => scope.abort();
  requireValue(!lifetime.aborted);
  lifetime.addEventListener("abort", retire);
  scope.signal.addEventListener("abort", () => lifetime.removeEventListener("abort", retire));
  function token() {
    const current = session();
    if (current.token !== bearer || current.generation !== generation || current.userId !== userId ||
        current.tenantId !== tenantId) retire();
    requireValue(!scope.signal.aborted && current.token);
    return current.token;
  }
  async function request(path: string, signal: AbortSignal, body?: object, onResponseHeaders?: HeadersReader) {
    requireValue(!signal.aborted);
    const call = new AbortController();
    const stop = () => call.abort();
    signal.addEventListener("abort", stop);
    scope.signal.addEventListener("abort", stop);
    try {
      const result = await apiFetch<unknown>(path, {
        // A 401 must retire this scope without rotating its bearer. Otherwise
        // the provider would reopen the same denied scope on every refresh.
        token: token(), cache: "no-store", signal: call.signal, skipAuthRefresh: true,
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, onResponseHeaders,
      });
      token();
      requireValue(!call.signal.aborted);
      return result;
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) retire();
      token();
      throw new Error("Memory request failed");
    } finally {
      signal.removeEventListener("abort", stop);
      scope.signal.removeEventListener("abort", stop);
    }
  }

  async function authority() {
    const me = await request("/users/me", scope.signal) as { id: string; tenant: { id: string }; role: string };
    requireValue(me?.id === userId && me.tenant?.id === tenantId && typeof me.role === "string");
    const group = await request("/companies/" + companyId + "/members", scope.signal) as {
      members: { userId: string; role: string }[];
    };
    requireValue(Array.isArray(group?.members));
    const matches = group.members.filter(row => row?.userId === userId);
    const membership = matches[0]?.role;
    requireValue(matches.length === 1 && (membership === "OWNER" || membership === "MEMBER"));
    return { membership, role: me.role } as const;
  }
  const { membership, role } = await authority().catch(() => {
    retire();
    throw new Error("Memory unavailable");
  });
  const admin = role === "ADMIN" || role === "OWNER";
  const check = (company: string) => requireValue(company === companyId);
  const path = (id: string) => "/memory/" + segment(id);
  async function inspect(id: string, signal: AbortSignal) {
    requireValue(admin && previewTime);
    let stamp: number | null = null;
    const response = await request(path(id) + "/consent", signal, { companyId, action: "PREVIEW" },
      headers => { stamp = previewTime(headers); });
    const serverNowMs = Number(stamp);
    requireValue(Number.isSafeInteger(serverNowMs) && serverNowMs > 0);
    return { response, serverNowMs };
  }

  const edits: EditPort | undefined = membership === "OWNER" && admin && previewTime ? {
    tenantRole: role,
    recovery: {
      pending(input, signal) {
        check(input.companyId);
        const cursor = input.cursor === undefined ? "" : "&cursor=" + segment(input.cursor);
        return request("/memory/edits/pending" + query + cursor, signal);
      },
      previous(id, input, signal) {
        check(input.companyId);
        return request(path(id) + "/edit" + query, signal);
      },
    },
    edit(id, input, signal) {
      check(input.companyId);
      requireValue(input.confirmed === true && input.version === "memory-edit.v1");
      const base = { version: input.version, companyId, confirmed: true, action: input.action };
      const endpoint = path(id) + "/edit";
      switch (input.action) {
        case "PROPOSE":
          return request(endpoint, signal, { ...base, content: input.content, updatedAt: input.updatedAt });
        case "UNDO":
          return request(endpoint, signal, { ...base, candidateId: segment(input.candidateId) });
        case "RESTORE":
          return request(endpoint, signal, { ...base, updatedAt: input.updatedAt,
            previousId: segment(input.previousId), previousUpdatedAt: input.previousUpdatedAt });
        default: throw new Error("Unknown memory operation");
      }
    },
    preview(id, input, signal) {
      check(input.companyId);
      requireValue(input.action === "PREVIEW");
      return inspect(id, signal);
    },
    decide(id, input, signal) {
      check(input.companyId);
      requireValue(input.version === "memory-replacement.v1" && input.confirmed === true &&
        (input.action === "APPROVE" || input.action === "REJECT"));
      return request(path(id) + "/consent", signal, {
        companyId, confirmed: true, version: input.version, action: input.action,
        review: input.review, expiresAtMs: input.expiresAtMs,
      });
    },
  } : undefined;
  const source: SavedSource = Object.freeze({
    companyId, generation, userId, tenantId, membership, signal: scope.signal, edits,
    list(input, signal) {
      check(input.companyId);
      requireValue(input.status === "APPROVED");
      return request("/memory" + query + "&status=APPROVED", signal);
    },
    detail(id, input, signal) {
      check(input.companyId);
      return request(path(id) + query, signal);
    },
  } satisfies SavedSource);

  // #186 is deliberately separate. Never infer a candidate from saved rows.
  // Only an authorized discovery source may supply the item and its revision.
  let revision = 0;
  let cancelPrevious: (() => void) | undefined;
  async function candidate(company: MemoryCompany, itemId: string, updatedAt: string) {
    check(company.id);
    requireValue(role === "ADMIN" || role === "OWNER");
    const current = ++revision;
    cancelPrevious?.();
    const requestStarted = performance.now();
    const { response, serverNowMs } = await inspect(itemId, scope.signal);
    const review = memoryReview(response, { companyId, companyName: company.name, itemId, updatedAt,
      role, userId: source.userId, tenantId: source.tenantId, generation, signal: scope.signal, serverNowMs, requestStarted });
    requireValue(current === revision && review && review.read(session(), company));
    cancelPrevious = review.cancel;
    const { version, expiresAtMs, review: proof } = response as Record<string, unknown>;
    return { review, async confirm(action: MemoryChoice) {
      requireValue(review.read(session(), company) && (action === "APPROVE" || action === "REJECT"));
      review.cancel();
      const result = await request(path(itemId) + "/consent", scope.signal, {
        version, companyId, expiresAtMs, review: proof, action, confirmed: true,
      }) as { version: string; id: string; status: string };
      requireValue(result?.version === version && result.id === itemId &&
        result.status === (action === "APPROVE" ? "APPROVED" : "DEPRECATED"));
    } };
  }
  return { source, candidate: admin && previewTime ? candidate : undefined, retire };
}
