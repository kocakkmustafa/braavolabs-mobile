import { expect, it, vi } from "vitest";
import { PhoneRegistration } from "../components/PhoneRegistration";

const ui = vi.hoisted(() => ({ open: vi.fn(), session: { generation: 1, active: () => true, enrolled: () => false, signal: {} }, bridge: {} }));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn, useRef: (current: unknown) => ({ current }), useState: (value: unknown) => [value, () => {}],
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  NativeModules: { BraavoPhoneKey: ui.bridge }, Platform: { OS: "android" }, Text: "Text",
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "403e6e5c-9ad6-46e2-b643-6f244f89bb32" }));
vi.mock("expo-router", () => ({ useFocusEffect: () => {}, useNavigation: () => ({ isFocused: () => true }) }));
vi.mock("./i18n", () => ({ getLocale: () => "tr", useT: () => (key: string) => "text of " + key }));
vi.mock("./draftReviewCopy", () => ({ draftReviewCopy: (key: string) => "draft text of " + key }));
vi.mock("./phoneKey", () => ({ openPhoneKey: ui.open }));
vi.mock("./pairingIntake", () => ({ PAIRING_INTAKE: true }));
vi.mock("../components/ApprovalPhone", () => ({ approvalPhone: { read: () => ui.session }, useApprovalPhone: () => ui.session }));
vi.mock("../components/PairingReview", () => ({ PairingReview: "PairingReview" }));
vi.mock("../components/Button", () => ({ Button: "Button" }));

it("gives the native prompts their own translated titles, the Stop title included", async () => {
  ui.open.mockResolvedValue({});
  const tree = PhoneRegistration({ generation: 1 })!;
  await tree.props.children[1].props.onPress();
  expect(ui.open).toHaveBeenCalledExactlyOnceWith(ui.bridge, ui.session, "403e6e5c9ad646e2b6436f244f89bb32", expect.any(AbortSignal), {
    proof: "text of pair.send", enroll: "text of pair.enroll", cancel: "text of common.cancel", stop: "text of signedStop.sign", watch: "Apple Watch’unuzun karar vermesine izin ver",
    approve: "text of approvals.approve", reject: "text of approvals.reject", relay: "text of sealed.sign",
    approveDraft: "draft text of signApprove", rejectDraft: "draft text of signReject", rejectDraftWords: "draft text of signRejectWords",
  }, expect.any(Function));
});
