/** Company API agents currently omit live status. Preserve freeform activity
 * and only translate the mobile's known compatibility status labels. Missing
 * or future states must not be presented as idle or running.
 */
export function getAgentActivity(
  currentActivity: unknown,
  status: unknown,
  translate: (key: string) => string,
): string {
  if (typeof currentActivity === "string") return currentActivity;
  const key = status === "RUNNING" ? "status.running"
    : status === "IDLE" ? "companyDetail.agentIdle" : "status.unknown";
  return translate(key);
}
