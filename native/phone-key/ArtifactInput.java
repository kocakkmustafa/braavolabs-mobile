package com.braavolabs.phonekey;

// KOD-07: the #638 artifact-review.v1 signing input only, after enrollment.
// PhoneKey.consume keeps its own pr16_ or pex_ run with a p16_ approval; neither accepts the other.
// Same pattern as lib/artifactSigner.ts and PhoneKey.swift (checked by test).
final class ArtifactInput {
    static final String TAIL = "\"[A-Za-z0-9_:-]{1,200}\",\"(?!pr16_|pex_)[A-Za-z0-9_:-]{1,200}\",\"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\",\"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\",\"v1:[a-f0-9]{64}\",\"[A-Za-z0-9_-]{32}\",[1-9][0-9]{12},\"(APPROVED|REJECTED)\"\\]";

    // Version 2: a rejection with the SHA-256 of its words, and nothing else. Only PhoneKey.signArtifactWords uses it.
    static final String WORDS_TAIL = "\"[A-Za-z0-9_:-]{1,200}\",\"(?!pr16_|pex_)[A-Za-z0-9_:-]{1,200}\",\"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\",\"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\",\"v1:[a-f0-9]{64}\",\"[A-Za-z0-9_-]{32}\",[1-9][0-9]{12},\"REJECTED\",\"[a-f0-9]{64}\"\\]";

    static boolean valid(String input, String scope, String id) {
        if (input == null || scope == null || id == null) return false;
        String prefix = "[\"braavo.signed-approval\",1,\"ES256\"," + scope + ",\"phone:" + id + "\",\"key:" + id + "\",";
        return input.length() <= 1152 && input.startsWith(prefix) && input.substring(prefix.length()).matches(TAIL);
    }

    static boolean validWords(String input, String scope, String id) {
        if (input == null || scope == null || id == null) return false;
        String prefix = "[\"braavo.signed-approval\",2,\"ES256\"," + scope + ",\"phone:" + id + "\",\"key:" + id + "\",";
        return input.length() <= 1219 && input.startsWith(prefix) && input.substring(prefix.length()).matches(WORDS_TAIL);
    }
}
