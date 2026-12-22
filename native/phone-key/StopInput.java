package com.braavolabs.phonekey;

// AJS-08 b: the braavo.signed-stop v1 signing input only, after enrollment.
// Same pattern as lib/stopSigner.ts and PhoneKey.swift (checked by test).
final class StopInput {
    static final String TAIL = "\"[A-Za-z0-9_:-]{1,200}\",\"[A-Za-z0-9_:-]{1,200}\",\"[A-Za-z0-9_:-]{1,200}\",\"[A-Za-z0-9_-]{32}\",[1-9][0-9]{12}\\]";

    static boolean valid(String input, String scope, String id, long nowMs) {
        if (input == null || scope == null || id == null) return false;
        String prefix = "[\"braavo.signed-stop\",1,\"ES256\"," + scope + ",\"phone:" + id + "\",\"key:" + id + "\",";
        if (input.length() > 1152 || !input.startsWith(prefix) || !input.substring(prefix.length()).matches(TAIL)) return false;
        long expires = Long.parseLong(input.substring(input.length() - 14, input.length() - 1));
        return expires > nowMs && expires <= nowMs + 120_000;
    }
}
