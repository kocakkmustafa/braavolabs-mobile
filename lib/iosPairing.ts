import { AppState } from "react-native";

type Receipt = {
  addListener(event: "challenge", receive: (body: unknown) => void): { remove(): void };
};

function nativeReceipt() {
  const { requireNativeModule } = require("expo") as typeof import("expo");
  return requireNativeModule<Receipt>("PairingReceipt");
}

export function listenIOSPairing(receive: (data: unknown) => void, receipt = nativeReceipt()) {
  if (AppState.currentState !== "active") throw Error("Inactive pairing");
  let open = true;
  const events = receipt.addListener("challenge", (body) => {
    if (open && AppState.currentState === "active") receive(body);
  });
  const state = AppState.addEventListener("change", (next) => {
    if (next !== "active") open = false;
  });
  return () => {
    open = false;
    events.remove();
    state.remove();
  };
}
