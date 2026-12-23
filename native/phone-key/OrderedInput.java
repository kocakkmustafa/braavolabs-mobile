package com.braavolabs.phonekey;

// EKP-08: the signing input of one ordered review only, after enrollment. The "ordered-review:" approval
// field keeps it apart from PhoneKey.consume and ArtifactInput; none of them accepts another's input.
// Same pattern as lib/orderedSigner.ts and PhoneKey.swift (checked by test).
final class OrderedInput {
    static final String TAIL = "\"[A-Za-z0-9_:-]{1,200}\",\"[A-Za-z0-9_:-]{1,200}\",\"ordered-review:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\",\"step:(?:0|[1-9][0-9]{0,3}):(?:0|[1-9][0-9]{0,3})\",\"v1:[a-f0-9]{64}\",\"[a-f0-9]{32}\",[1-9][0-9]{12},\"(APPROVED|REJECTED)\"\\]";

    static boolean valid(String input, String scope, String id) {
        if (input == null || scope == null || id == null) return false;
        String prefix = "[\"braavo.signed-approval\",1,\"ES256\"," + scope + ",\"phone:" + id + "\",\"key:" + id + "\",";
        return input.length() <= 1152 && input.startsWith(prefix) && input.substring(prefix.length()).matches(TAIL);
    }
}
