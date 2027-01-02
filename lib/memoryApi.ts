import { apiFetch, ApiError, type AuthSessionSnapshot } from "./api";
import { memoryReview, type MemoryChoice, type MemoryCompany } from "./memoryConsent";
import type { EditPort } from "./memoryEdit";
import { MEMORY_ROLES, offersRoles, type RolePort } from "./memoryRoles";
import type { SavedSource } from "./savedMemory";

export const MEMORY_API = process.env.EXPO_PUBLIC_MEMORY_CONSENT === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
type Options = {
  companyId: string;
  session: () => AuthSessionSnapshot;
  lifetime: AbortSignal;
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
export async function openMemoryApi({ companyId, session, lifetime }: Options) {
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
  /** `optional`: a server that does not know the path refuses nothing. */
  async function request(path: string, signal: AbortSignal, body?: object, optional = false) {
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
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
      });
      token();
      requireValue(!call.signal.aborted);
      return result;
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined;
      if (status === 401 || status === 403 || (status === 404 && !optional)) retire();
      token();
      throw Object.assign(new Error("Memory request failed"), { status });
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
    requireValue(admin);
    const raw = await request(path(id) + "/consent", signal, { companyId, action: "PREVIEW" });
    requireValue(raw && typeof raw === "object" && !Array.isArray(raw));
    // Strip the response-only sample before the two strict v1 decoders.
    const { serverNowMs, ...response } = raw as Record<string, unknown>;
    const { expiresAtMs } = response;
    requireValue(typeof serverNowMs === "number" && Number.isSafeInteger(serverNowMs) && serverNowMs > 0 &&
      typeof expiresAtMs === "number" && Number.isSafeInteger(expiresAtMs) && expiresAtMs - serverNowMs === 300_000);
    return { response, serverNowMs };
  }

  const edits: EditPort | undefined = membership === "OWNER" && admin ? {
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
  token();
  const rolePort: RolePort = {
    read(id, input, signal) {
      check(input.companyId);
      return request(path(id) + "/roles" + query, signal);
    },
    change(id, input, signal) {
      check(input.companyId);
      requireValue(input.version === "memory-roles.v1" && input.confirmed === true);
      return request(path(id) + "/roles", signal, { version: input.version, companyId, confirmed: true, from: input.from, to: input.to });
    },
  };
  // Nothing waits for this answer but the roles themselves. It never rejects.
  const roles = MEMORY_ROLES && membership === "OWNER" && admin
    ? request("/memory/options" + query, scope.signal, undefined, true).then(raw => offersRoles(raw, companyId) ? rolePort : undefined, () => undefined)
    : undefined;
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

  // Only the current page can open a preview or advance the cursor.
  let revision = 0;
  let cancelPrevious: (() => void) | undefined;
  function advance(expected: number) {
    token();
    requireValue(expected === revision);
    cancelPrevious?.();
    cancelPrevious = undefined;
    return ++revision;
  }
  type Page = {
    items: { id: string; open: () => ReturnType<typeof candidate> }[];
    next: (() => Promise<Page>) | null;
  };
  async function page(company: MemoryCompany, expected: number, cursor?: string): Promise<Page> {
    check(company.id);
    requireValue(admin);
    const current = advance(expected);
    const data = await request("/memory/candidates/pending" + query + (cursor ? "&cursor=" + cursor : ""),
      scope.signal) as { version: string; items: { id: string }[]; nextCursor: string | null };
    requireValue(current === revision && data?.version === "memory-candidates.v1" && Object.keys(data).length === 3 &&
      Array.isArray(data.items) && data.items.length <= 50);
    let last = cursor ?? "";
    const items = data.items.map(row => {
      const id = segment(row?.id);
      requireValue(Object.keys(row).length === 1 && id > last);
      last = id;
      return { id, open: () => candidate(company, id, current) };
    });
    requireValue(data.nextCursor === null || (items.length === 50 && data.nextCursor === last));
    return { items, next: data.nextCursor === null ? null : () => page(company, current, last) };
  }
  async function candidate(company: MemoryCompany, itemId: string, expected: number) {
    check(company.id);
    requireValue(admin);
    const current = advance(expected);
    const requestStarted = performance.now();
    const { response, serverNowMs } = await inspect(itemId, scope.signal);
    const updatedAt = (response.item as { updatedAt?: unknown } | null)?.updatedAt;
    requireValue(typeof updatedAt === "string");
    const review = memoryReview(response, { companyId, companyName: company.name, itemId, updatedAt,
      role, userId: source.userId, tenantId: source.tenantId, generation, signal: scope.signal, serverNowMs, requestStarted });
    requireValue(current === revision && review && review.read(session(), company));
    cancelPrevious = review.cancel;
    const { version, expiresAtMs, review: proof } = response;
    return { id: itemId, review, async confirm(action: MemoryChoice) {
      requireValue(review.read(session(), company) && (action === "APPROVE" || action === "REJECT"));
      review.cancel();
      const result = await request(path(itemId) + "/consent", scope.signal, {
        version, companyId, expiresAtMs, review: proof, action, confirmed: true,
      }) as { version: string; id: string; status: string };
      requireValue(result?.version === version && result.id === itemId &&
        result.status === (action === "APPROVE" ? "APPROVED" : "DEPRECATED"));
    } };
  }
  return { source, roles, candidates: admin ? (company: MemoryCompany) =>
    page({ id: company.id, name: company.name }, revision) : undefined, retire };
}
export type MemoryApi = Awaited<ReturnType<typeof openMemoryApi>>;
