// EK4-05: one-tap Watch decision flag. OFF. Kept in its own module so the only
// way to run the one-tap path is this flag together with MOB-12's
// WATCH_DECISIONS; there is no parameter that overrides it.
export const WATCH_ONE_TAP = process.env.EXPO_PUBLIC_WATCH_DECISIONS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
