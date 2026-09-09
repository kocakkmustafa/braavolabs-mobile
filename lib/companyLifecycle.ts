/** Company lifecycle guard shared by the workflow presentation and handler. */
export function getCompanyRunBlockKey(status: unknown): string | null {
  if (status === "ACTIVE" || status === "DRAFT") return null;
  if (status === "PAUSED") return "workflowDetail.companyPaused";
  if (status === "ARCHIVED") return "workflowDetail.companyArchived";
  return "workflowDetail.companyUnavailable";
}
