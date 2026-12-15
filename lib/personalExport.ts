import { AppState, Platform, Share } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { api, ApiError, type AuthSessionSnapshot } from "./api";
import { isAuthSessionCurrent } from "./store";

type Outcome = "cancelled" | "saved" | "shared" | "limited" | "failed";

const shareDirectory = () => new Directory(Paths.cache, "personal-exports");
const activeShares = new Set<string>();
const exportName = /^braavolabs-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/i;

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

// Reject wrong-account, partial and error responses before touching the filesystem.
// Preserve the platform's JSON, including future export fields.
function matchesOwner(data: unknown, session: AuthSessionSnapshot): boolean {
  return record(data) && typeof data.exportedAt === "string" &&
    record(data.profile) && data.profile.id === session.userId &&
    record(data.tenant) && data.tenant.id === session.tenantId &&
    ["companyMemberships", "approvalDecisions", "ownedRuns", "devices", "activity"]
      .every(key => Array.isArray(data[key])) &&
    "notificationPreferences" in data && "skillPublisher" in data &&
    record(data.subscription) && Array.isArray(data.subscription.storeSubscriptions);
}

export async function exportPersonalData(session: AuthSessionSnapshot, signal: AbortSignal): Promise<Outcome> {
  const current = () => !signal.aborted && isAuthSessionCurrent(session);
  if (!current()) return "cancelled";
  if (!session.token || !session.userId || !session.tenantId ||
    (Platform.OS !== "ios" && Platform.OS !== "android")) return "failed";

  try {
    const data = await api.personalExport(session.token, signal);
    if (!current() || AppState.currentState !== "active") return "cancelled";
    if (!matchesOwner(data, session)) return "failed";
    const content = JSON.stringify(data);
    // Never use a server-supplied filename, path or signed URL.
    const name = `braavolabs-${randomUUID()}.json`;
    if (Platform.OS === "android") {
      // RN Android Share only sends text. Write a new JSON file directly to
      // the user's chosen folder without sending personal data via Intent extras.
      const folder = await Directory.pickDirectoryAsync();
      if (!current()) return "cancelled";
      const file = folder.createFile(name, "application/json");
      try {
        file.write(content);
        return "saved";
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
      return result.action === Share.sharedAction ? "shared" : "cancelled";
    } finally {
      activeShares.delete(name);
      file.delete();
    }
  } catch (error) {
    if (!current() || (record(error) && error.code === "ERR_PICKER_CANCELLED")) return "cancelled";
    return error instanceof ApiError && error.status === 429 ? "limited" : "failed";
  }
}
