import { Alert, AppState, Platform } from "react-native";
import { alertsInTurn } from "./alertQueue";
import { getAuthSessionSnapshot, useAppStore } from "./store";

// Every alert of the app, wherever it is raised. Imported once, by the root layout, before any screen draws.
Alert.alert = alertsInTurn(Alert.alert, {
  android: Platform.OS === "android", app: AppState,
  owner: () => getAuthSessionSnapshot().userId, onOwner: next => useAppStore.subscribe(next),
});
