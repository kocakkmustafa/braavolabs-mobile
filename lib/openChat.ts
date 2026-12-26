import { useNavigationContainerRef, useRouter } from "expo-router";

type Route = { key: string; name: string; state?: unknown };
type Stack = { key: string; index: number; routeNames: string[]; routes: Route[] };
const CHAT = "chat/index";

/**
 * The stack after a sign-in: the chat and nothing else. The screens under the sign-in belong to the session before; a
 * chat among them stays the chat (the lowest one: it mounts first, so the words of an ended session are in it), and
 * no second one is put over it. Null when the chat is not in the tree that is shown.
 */
export function onlyChat(root: unknown) {
  let stack = root as Stack | undefined;
  while (stack && !stack.routeNames?.includes(CHAT)) stack = stack.routes?.[stack.index]?.state as Stack | undefined;
  if (!stack) return null;
  const chat = stack.routes.find(route => route.name === CHAT) ?? { name: CHAT };
  return { type: "RESET", target: stack.key, payload: { ...stack, index: 0, routes: [chat] } };
}

/**
 * For the sign-in screens, right after the new session is stored. `dispatchSync` does not wait in the router's queue: the
 * screens under the sign-in are gone before they are drawn for the new session, so none takes its kept words with it.
 */
export function useOpenChat(): () => void {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  return () => {
    const action = navigation.current ? onlyChat(navigation.current.getRootState()) : null;
    if (action) navigation.current!.dispatchSync(action as never);
    else router.replace("/chat");
  };
}
