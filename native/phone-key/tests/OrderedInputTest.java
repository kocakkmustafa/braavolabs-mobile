package com.braavolabs.phonekey;

// Synthetic strings only. No Android runtime or cryptographic operations.
public final class OrderedInputTest {
    private static final String ID = "cccccccccccccccccccccccccccccccc";
    private static final String SCOPE = "\"tenant\",\"user\"";
    private static final String UUID = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";

    private static String input(String approval, String action, String nonce, String decision) {
        return "[\"braavo.signed-approval\",1,\"ES256\",\"tenant\",\"user\",\"phone:" + ID + "\",\"key:" + ID + "\"," +
            "\"origin\",\"run\",\"" + approval + "\",\"" + action + "\"," +
            "\"v1:c5ef5fd3323354b6c58767edeba4ff03e3a50f4ccefb90a0b459959e6ea126a3\",\"" + nonce + "\",1797590000000,\"" + decision + "\"]";
    }

    private static void check(boolean condition) { if (!condition) throw new AssertionError(); }

    public static void main(String[] args) {
        String nonce = UUID.replace("-", ""), review = "ordered-review:" + UUID;
        String good = input(review, "step:0:1", nonce, "APPROVED");
        check(OrderedInput.valid(good, SCOPE, ID));
        check(OrderedInput.valid(input(review, "step:12:0", nonce, "REJECTED"), SCOPE, ID));
        check(!ArtifactInput.valid(good, SCOPE, ID));
        check(!StopInput.valid(good, SCOPE, ID, 1797590000000L - 60000));
        check(!OrderedInput.valid(input(UUID, UUID, nonce, "APPROVED"), SCOPE, ID));
        check(!OrderedInput.valid(input("p16_" + UUID, UUID, nonce, "APPROVED"), SCOPE, ID));
        check(!OrderedInput.valid(input(review, "step:01:0", nonce, "APPROVED"), SCOPE, ID));
        check(!OrderedInput.valid(input(review, "step:0", nonce, "APPROVED"), SCOPE, ID));
        check(!OrderedInput.valid(input(review, "step:0:0", UUID, "APPROVED"), SCOPE, ID));
        check(!OrderedInput.valid(input(review, "step:0:0", nonce, "INPUT"), SCOPE, ID));
        check(!OrderedInput.valid(good + "\n", SCOPE, ID));
        check(!OrderedInput.valid(good, "\"tenant\",\"other\"", ID));
        check(!OrderedInput.valid(good, SCOPE, "d" + ID.substring(1)));
        check(!OrderedInput.valid(null, SCOPE, ID));
        System.out.println("OrderedInputTest passed");
    }
}
