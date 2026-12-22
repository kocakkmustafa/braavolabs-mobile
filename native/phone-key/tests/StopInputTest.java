package com.braavolabs.phonekey;

// Synthetic strings only. No Android runtime or cryptographic operations.
public final class StopInputTest {
    private static final String ID = "cccccccccccccccccccccccccccccccc";
    private static final String SCOPE = "\"tenant\",\"user\"";
    private static final String NONCE = "YXsPidRCcS2R0EA0kvA5Aq3tzJsXENP1";

    private static String input(String protocol, String run, String nonce, String end) {
        return "[\"" + protocol + "\",1,\"ES256\",\"tenant\",\"user\",\"phone:" + ID + "\",\"key:" + ID + "\"," +
            "\"origin\",\"" + run + "\",\"relay\",\"" + nonce + "\",1797590000000" + end;
    }

    private static void check(boolean condition) { if (!condition) throw new AssertionError(); }

    public static void main(String[] args) {
        String stop = "braavo.signed-stop";
        String good = input(stop, "run", NONCE, "]");
        check(StopInput.valid(good, SCOPE, ID));
        check(!ArtifactInput.valid(good, SCOPE, ID));
        check(!StopInput.valid(input("braavo.signed-approval", "run", NONCE, "]"), SCOPE, ID));
        check(!StopInput.valid(input(stop, "run", NONCE, ",\"APPROVED\"]"), SCOPE, ID));
        check(!StopInput.valid(input(stop, "r n", NONCE, "]"), SCOPE, ID));
        check(!StopInput.valid(input(stop, "run", NONCE + "A", "]"), SCOPE, ID));
        check(!StopInput.valid(good + "\n", SCOPE, ID));
        check(!StopInput.valid(good, "\"tenant\",\"other\"", ID));
        check(!StopInput.valid(good, SCOPE, "d" + ID.substring(1)));
        check(!StopInput.valid(null, SCOPE, ID));
        System.out.println("StopInputTest passed");
    }
}
