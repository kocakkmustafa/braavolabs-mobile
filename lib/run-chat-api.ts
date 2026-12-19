import { apiFetch } from "./api";
import { runChat } from "./run-chat";

export function mobileRunChat(id: string, signal: AbortSignal, currentToken: () => string | null, visit: () => () => boolean = () => () => true) {
  return runChat(id, (path, body) => {
    const token = currentToken();
    const eligible = visit();
    if (!token || !eligible()) throw new Error("session");
    return apiFetch(path, { token, canReplayAfterRefresh: eligible, cache: "no-store", redirect: "error", signal,
      method: body ? "PATCH" : "GET", body: body && JSON.stringify(body) });
  });
}
