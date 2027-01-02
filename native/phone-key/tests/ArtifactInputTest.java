package com.braavolabs.phonekey;

// Synthetic strings only. No Android runtime or cryptographic operations.
// Mirrors the platform #638 artifact-review-v1 vector field shapes.
public final class ArtifactInputTest {
    private static String input(String run, String approval, String decision) {
        return "[\"braavo.signed-approval\",1,\"ES256\",\"tenant\",\"user\",\"phone:" + ID + "\",\"key:" + ID + "\"," +
            "\"origin\",\"" + run + "\",\"" + approval + "\",\"f15ab62e-61a3-4c12-bb98-fabe76766feb\"," +
            "\"v1:c5ef5fd3323354b6c58767edeba4ff03e3a50f4ccefb90a0b459959e6ea126a3\",\"YXsPidRCcS2R0EA0kvA5Aq3tzJsXENP1\"," +
            "1797590000000,\"" + decision + "\"]";
    }
    private static final String ID = "cccccccccccccccccccccccccccccccc";
    private static final String SCOPE = "\"tenant\",\"user\"";
    private static final String UUID = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";

    private static String words(String decision, String digest) {
        return input("synthetic-run", UUID, decision).replace(",1,\"ES256\"", ",2,\"ES256\"").replace("\"]", "\",\"" + digest + "\"]");
    }

    private static void check(boolean condition) { if (!condition) throw new AssertionError(); }

    public static void main(String[] args) {
        check(ArtifactInput.valid(input("synthetic-run", UUID, "APPROVED"), SCOPE, ID));
        check(ArtifactInput.valid(input("synthetic-run", UUID, "REJECTED"), SCOPE, ID));
        check(!ArtifactInput.valid(input("pr16_" + UUID, UUID, "APPROVED"), SCOPE, ID));
        check(!ArtifactInput.valid(input("pex_" + UUID, UUID, "APPROVED"), SCOPE, ID));
        check(!ArtifactInput.valid(input("pex_" + UUID, "p16_" + UUID, "APPROVED"), SCOPE, ID));
        check(!ArtifactInput.valid(input("synthetic-run", "p16_" + UUID, "APPROVED"), SCOPE, ID));
        check(!ArtifactInput.valid(input("synthetic-run", UUID.toUpperCase(), "APPROVED"), SCOPE, ID));
        check(!ArtifactInput.valid(input("synthetic-run", UUID, "INPUT"), SCOPE, ID));
        check(!ArtifactInput.valid(input("synthetic-run", UUID, "APPROVED") + " ", SCOPE, ID));
        check(!ArtifactInput.valid(input("synthetic-run", UUID, "APPROVED"), "\"tenant\",\"other\"", ID));
        check(!ArtifactInput.valid(input("synthetic-run", UUID, "APPROVED"), SCOPE, "d" + ID.substring(1)));
        check(!ArtifactInput.valid(null, SCOPE, ID));
        // Version 2: a rejection with the digest of its words, only through its own check.
        String words = words("REJECTED", "d95145c98a2333292c3ce42f66971ae7e1821641338f44501f182353b17d866b");
        check(ArtifactInput.validWords(words, SCOPE, ID));
        check(!ArtifactInput.valid(words, SCOPE, ID));
        check(!ArtifactInput.validWords(input("synthetic-run", UUID, "REJECTED"), SCOPE, ID));
        check(!ArtifactInput.validWords(input("synthetic-run", UUID, "REJECTED").replace(",1,", ",2,"), SCOPE, ID));
        check(!ArtifactInput.validWords(words.replace(",2,", ",1,"), SCOPE, ID));
        check(!ArtifactInput.validWords(words("APPROVED", "d95145c98a2333292c3ce42f66971ae7e1821641338f44501f182353b17d866b"), SCOPE, ID));
        check(!ArtifactInput.validWords(words("REJECTED", "D95145C98A2333292C3CE42F66971AE7E1821641338F44501F182353B17D866B"), SCOPE, ID));
        check(!ArtifactInput.validWords(words("REJECTED", "d95145c9"), SCOPE, ID));
        check(!ArtifactInput.validWords(words.replace("synthetic-run", "pr16_" + UUID), SCOPE, ID));
        check(!ArtifactInput.validWords(words + " ", SCOPE, ID));
        check(!ArtifactInput.validWords(words, "\"tenant\",\"other\"", ID));
        check(!ArtifactInput.validWords(words, SCOPE, "d" + ID.substring(1)));
        check(!ArtifactInput.validWords(null, SCOPE, ID));
        System.out.println("ArtifactInputTest passed");
    }
}
