import { AppState, Platform, Share } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { api, ApiError, type AuthSessionSnapshot } from "./api";
import { isAuthSessionCurrent } from "./store";

// Keep only the next request in memory, never previous files or an access token.
export type NextPart = { generation: number; part: number; cursor: string };
type Progress = NextPart | "complete" | "partial";
type Outcome = Progress | "cancelled" | "saved" | "shared" | "limited" | "slowDown" | "expired" | "passEnded" | "failed";

const shareDirectory = () => new Directory(Paths.cache, "personal-exports");
const activeShares = new Set<string>();
const exportName = /^braavolabs-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:-part-[1-9]\d*)?\.json$/i;

// A force quit can bypass finally. Never recurse, inspect file contents, or
// let an unavailable cache prevent startup. Failed deletes retry next launch.
export function cleanInterruptedExports(): void {
  if (Platform.OS !== "ios") return;
  try {
    const directory = shareDirectory();
    if (!directory.exists) return;
    for (const entry of directory.list()) {
      if (!(entry instanceof File) || !exportName.test(entry.name) || activeShares.has(entry.name)) continue;
      try { entry.delete(); } catch { /* Keep attempting the other files. */ }
    }
  } catch { /* Cache unavailable. */ }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const perList = 1000;
const topLevelLists = ["companyMemberships", "approvalDecisions", "ownedRuns", "devices", "activity"];
const listPaths = new Set([...topLevelLists, "subscription.storeSubscriptions"]);
const bounded = (rows: unknown) => Array.isArray(rows) && rows.length <= perList;

// Reject wrong-account, partial and error responses before touching the filesystem.
// Preserve the platform's JSON, including future export fields.
function matchesOwner(data: unknown, session: AuthSessionSnapshot): data is Record<string, unknown> {
  return record(data) && typeof data.exportedAt === "string" &&
    record(data.profile) && data.profile.id === session.userId &&
    record(data.tenant) && data.tenant.id === session.tenantId &&
    topLevelLists.every(key => bounded(data[key])) &&
    "notificationPreferences" in data && "skillPublisher" in data &&
    record(data.subscription) && bounded(data.subscription.storeSubscriptions);
}

function prepareFile(data: Record<string, unknown>, generation: number, next?: NextPart) {
  const limits = data.exportLimits;
  if (limits === undefined && !next) return { data };
  if (!record(limits) || limits.perList !== perList || !Array.isArray(limits.truncatedLists) ||
    limits.truncatedLists.length > listPaths.size || !limits.truncatedLists.every(key => listPaths.has(key)) ||
    new Set(limits.truncatedLists).size !== limits.truncatedLists.length) return null;

  const more = limits.truncatedLists.length > 0;
  if (!next && !("page" in limits) && !("nextCursor" in limits)) {
    // Older servers may report a cap without providing a way to continue.
    return { data, progress: more ? "partial" as const : undefined };
  }

  const { nextCursor, ...publicLimits } = limits;
  const page = next?.part ?? 1;
  if (limits.page !== page) return null;
  let progress: Progress = "complete";
  if (more) {
    if (typeof nextCursor !== "string" || !nextCursor.trim() ||
      nextCursor.length > 8192 || nextCursor === next?.cursor) return null;
    progress = { generation, part: page + 1, cursor: nextCursor };
  } else if (nextCursor !== null) return null;
  return { data: { ...data, exportLimits: publicLimits }, progress, page };
}

/** `closed`: `session` is the owner of a closed account's pass (see closedAccount.ts), not a session. */
export async function exportPersonalData(
  session: AuthSessionSnapshot, signal: AbortSignal, next?: NextPart, closed = false,
): Promise<Outcome> {
  const current = () => !signal.aborted && (closed || isAuthSessionCurrent(session));
  if (!current() || (next && next.generation !== session.generation)) return "cancelled";
  if (!session.token || !session.userId || !session.tenantId ||
    (Platform.OS !== "ios" && Platform.OS !== "android")) return "failed";

  try {
    const data = await (closed ? api.closedAccountExport : api.personalExport)(session.token, signal, next?.cursor);
    if (!current() || AppState.currentState !== "active") return "cancelled";
    if (!matchesOwner(data, session)) return "failed";
    const prepared = prepareFile(data, session.generation, next);
    if (!prepared) return "failed";
    const content = JSON.stringify(prepared.data);
    // Never use a server-supplied filename, path or signed URL.
    const suffix = prepared.page ? `-part-${prepared.page}` : "";
    const name = `braavolabs-${randomUUID()}${suffix}.json`;
    if (Platform.OS === "android") {
      // RN Android Share only sends text. Write a new JSON file directly to
      // the user's chosen folder without sending personal data via Intent extras.
      const folder = await Directory.pickDirectoryAsync();
      if (!current()) return "cancelled";
      const file = folder.createFile(name, "application/json");
      try {
        file.write(content);
        return prepared.progress ?? "saved";
      } catch {
        file.delete();
        return "failed";
      }
    }

    const directory = shareDirectory();
    directory.create({ idempotent: true });
    const file = new File(directory, name);
    file.create();
    activeShares.add(name);
    try {
      file.write(content);
      const result = await Share.share({ url: file.uri });
      if (!current() || result.action !== Share.sharedAction) return "cancelled";
      return prepared.progress ?? "shared";
    } finally {
      activeShares.delete(name);
      // Cleanup must not undo a completed share. Retry leftovers on cold start.
      try { file.delete(); } catch { /* cleanInterruptedExports handles this file. */ }
    }
  } catch (error) {
    if (!current() || (record(error) && error.code === "ERR_PICKER_CANCELLED")) return "cancelled";
    if (closed && error instanceof ApiError && error.status === 401) return "passEnded";
    if (error instanceof ApiError && error.status === 400 && next) return "expired";
    if (error instanceof ApiError && error.status === 429) return next ? "slowDown" : "limited";
    return "failed";
  }
}
