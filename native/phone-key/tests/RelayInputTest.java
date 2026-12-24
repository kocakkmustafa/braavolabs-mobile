package com.braavolabs.phonekey;

// Synthetic strings only. No Android runtime or cryptographic operations.
public final class RelayInputTest {
    private static final String ID = "cccccccccccccccccccccccccccccccc";
    private static final String PUB = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO_-";

    private static String input(String word, String id, String pub, String session, String epoch) {
        return word + "\ndevice.phone:" + id + ".key:" + id + "\n" + pub + "\n" + session + "\n" + epoch;
    }

    private static void check(boolean condition) { if (!condition) throw new AssertionError(); }

    public static void main(String[] args) {
        String word = "braavo.relay.agreement.v1", session = "sess_403e6e5c-9ad6-46e2-b643-6f244f89bb32";
        String good = input(word, ID, PUB, session, "30900000");
        check(RelayInput.valid(good, ID));
        check(!RelayInput.valid(good, "d" + ID.substring(1)));
        check(!RelayInput.valid(input("braavo.relay.agreement.v2", ID, PUB, session, "1"), ID));
        check(!RelayInput.valid(input(word, ID, PUB + "A", session, "1"), ID));
        check(!RelayInput.valid(input(word, ID, PUB.substring(1), session, "1"), ID));
        check(!RelayInput.valid(input(word, ID, PUB, "sess_a b", "1"), ID));
        check(!RelayInput.valid(input(word, ID, PUB, "other", "1"), ID));
        check(!RelayInput.valid(input(word, ID, PUB, session, "0"), ID));
        check(!RelayInput.valid(input(word, ID, PUB, session, "12345678901"), ID));
        check(!RelayInput.valid(good + "\n", ID));
        check(!RelayInput.valid(good + "\nx", ID));
        check(!RelayInput.valid(null, ID));
        check(!RelayInput.valid(good, null));
        check(!StopInput.valid(good, "\"tenant\",\"user\"", ID, 0));
        check(!ArtifactInput.valid(good, "\"tenant\",\"user\"", ID));
        System.out.println("RelayInputTest passed");
    }
}
