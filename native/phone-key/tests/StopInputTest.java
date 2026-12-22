package com.braavolabs.phonekey;

// Synthetic strings only. No Android runtime or cryptographic operations.
public final class StopInputTest {
    private static final String ID = "cccccccccccccccccccccccccccccccc";
    private static final String SCOPE = "\"tenant\",\"user\"";
    private static final long NOW = 1797590000000L - 120000;
    private static final String NONCE = "YXsPidRCcS2R0EA0kvA5Aq3tzJsXENP1";

    private static String input(String protocol, String run, String nonce, String end) {
        return "[\"" + protocol + "\",1,\"ES256\",\"tenant\",\"user\",\"phone:" + ID + "\",\"key:" + ID + "\"," +
            "\"origin\",\"" + run + "\",\"relay\",\"" + nonce + "\",1797590000000" + end;
    }

    private static void check(boolean condition) { if (!condition) throw new AssertionError(); }

    public static void main(String[] args) {
        String stop = "braavo.signed-stop";
        String good = input(stop, "run", NONCE, "]");
        check(StopInput.valid(good, SCOPE, ID, NOW));
        check(!ArtifactInput.valid(good, SCOPE, ID));
        check(!StopInput.valid(input("braavo.signed-approval", "run", NONCE, "]"), SCOPE, ID, NOW));
        check(!StopInput.valid(input(stop, "run", NONCE, ",\"APPROVED\"]"), SCOPE, ID, NOW));
        check(!StopInput.valid(input(stop, "r n", NONCE, "]"), SCOPE, ID, NOW));
        check(!StopInput.valid(input(stop, "run", NONCE + "A", "]"), SCOPE, ID, NOW));
        check(!StopInput.valid(good + "\n", SCOPE, ID, NOW));
        check(!StopInput.valid(good, "\"tenant\",\"other\"", ID, NOW));
        check(!StopInput.valid(good, SCOPE, "d" + ID.substring(1), NOW));
        check(!StopInput.valid(good, SCOPE, ID, NOW - 1));
        check(StopInput.valid(good, SCOPE, ID, NOW + 119999));
        check(!StopInput.valid(good, SCOPE, ID, NOW + 120000));
        check(!StopInput.valid(null, SCOPE, ID, NOW));
        System.out.println("StopInputTest passed");
    }
}
