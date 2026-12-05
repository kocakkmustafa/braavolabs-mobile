/**
 * Call to action for the "no workspace yet" empty state (Dashboard and
 * Companies tabs).
 *
 * BRA-256 / BRA-263: subscriptions are sold only through the iOS app. A
 * "Choose a plan" button on any other platform would lead to a notice that
 * says exactly that, so non-iOS users who are not subscribed get an honest
 * note and a single "Already subscribed — open web" action instead.
 */
export type EmptyAction = {
  labelKey: "empty.openWeb" | "empty.subscribe" | "empty.alreadySubscribed";
  target: "web" | "plans";
};

export type WorkspaceEmptyState = {
  descriptionKey: "empty.workspaceDesc" | "empty.workspaceDescNoPlan";
  primary: EmptyAction;
  secondary: EmptyAction | null;
};

export function workspaceEmptyState(input: {
  platform: string;
  planActive: boolean;
}): WorkspaceEmptyState {
  if (input.planActive) {
    return {
      descriptionKey: "empty.workspaceDesc",
      primary: { labelKey: "empty.openWeb", target: "web" },
      secondary: null,
    };
  }
  if (input.platform === "ios") {
    return {
      descriptionKey: "empty.workspaceDesc",
      primary: { labelKey: "empty.subscribe", target: "plans" },
      secondary: { labelKey: "empty.alreadySubscribed", target: "web" },
    };
  }
  return {
    descriptionKey: "empty.workspaceDescNoPlan",
    primary: { labelKey: "empty.alreadySubscribed", target: "web" },
    secondary: null,
  };
}
