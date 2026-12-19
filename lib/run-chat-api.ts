import { apiFetch } from "./api";
import { runChat } from "./run-chat";

export function mobileRunChat(id: string, signal: AbortSignal, currentToken: () => string | null) {
  return runChat(id, (path, body) => {
    const token = currentToken();
    if (!token) throw new Error("session");
    return apiFetch(path, { token, cache: "no-store", redirect: "error", signal,
      method: body ? "PATCH" : "GET", body: body && JSON.stringify(body) });
  });
}
