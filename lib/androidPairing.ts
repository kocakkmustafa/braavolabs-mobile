import * as Notifications from "expo-notifications";

// Android destination proof. Foreground remote receipt only: it never reads
// tap history, routes, presents or persists the payload. Notification routing
// (resolveNotificationRoute, tap handling) is a separate path that ignores
// kind "pairing-challenge".
type Source = Pick<typeof Notifications, "addNotificationReceivedListener">;

export function listenAndroidPairing(receive: (data: unknown) => void, source: Source = Notifications) {
  const subscription = source.addNotificationReceivedListener(notification => {
    const trigger = notification.request.trigger;
    if (trigger && "type" in trigger && trigger.type === "push") receive(notification.request.content.data);
  });
  return () => subscription.remove();
}
