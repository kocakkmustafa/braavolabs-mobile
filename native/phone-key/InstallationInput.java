package com.braavolabs.phonekey;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Locale;

// EK1-06, ONY-15: the three texts of the lasting installation key, and the one the paired key approves for it.
// Same patterns as lib/callerStatement.ts, lib/relaySigner.ts and InstallationInput.swift (checked by test).
final class InstallationInput {
    static final String HEAD = "\\[\"braavo\\.caller\",1,\"ES256\",\"(?:media\\.generate|(?:POST|PUT|PATCH|DELETE) (?!/auth/|/device-pairing/|/executor/v1/)/[A-Za-z0-9._~!$&()*+,;=:@%/?-]{0,1023})";
    static final String TAIL = "\"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\",[1-9][0-9]{12},\"[0-9a-f]{64}\"\\]";
    static final String DEVICE = "\"phone:([0-9a-f]{32})\",\"key:\\1\",";
    static final String APPROVAL = "\"[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\",\"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\",\"04[0-9a-f]{128}\",[1-9][0-9]{12}\\]";

    // scope: "tenant","user" with the quotes, both already checked.
    static boolean caller(String input, String scope, String installationId, String keyId, long nowMs) {
        String middle = "," + scope + ",\"phone\",\"" + installationId + "\",\"" + keyId + "\",";
        int at = input.indexOf("\"" + middle);
        if (at < 0 || input.length() > 2048) return false;
        String tail = input.substring(at + 1 + middle.length());
        return input.substring(0, at).matches(HEAD) && tail.matches(TAIL) && fresh(tail.substring(39, 52), nowMs);
    }

    static boolean enrollment(String input, String scope, String installationId, String keyId, String publicKey, long nowMs) {
        String prefix = prefix(scope), own = "\"" + installationId + "\",\"" + keyId + "\",\"" + publicKey + "\",";
        int at = input.indexOf(own);
        return input.length() <= 2048 && at >= prefix.length() && input.startsWith(prefix)
            && input.substring(prefix.length(), at).matches(DEVICE)
            && input.substring(at + own.length()).matches("[1-9][0-9]{12}\\]") && fresh(last(input), nowMs);
    }

    // The agreement statement of a sealed relay session, only for this key's own id. It starts with a word, never with "[".
    static boolean relay(String input, String installationId, String keyId) {
        String prefix = "braavo.relay.agreement.v1\nphone." + installationId + "." + keyId + "\n";
        return input.length() <= 1152 && input.startsWith(prefix) && input.substring(prefix.length()).matches(RelayInput.TAIL);
    }

    static boolean approval(String input, String scope, String id, long nowMs) {
        String prefix = prefix(scope) + "\"phone:" + id + "\",\"key:" + id + "\",";
        return input.length() <= 2048 && input.startsWith(prefix) && input.substring(prefix.length()).matches(APPROVAL)
            && fresh(last(input), nowMs);
    }

    static String installationId(String scope, String publicKey) throws GeneralSecurityException {
        String hex = sha256("[\"braavo.phone-installation\",1,\"id\"," + scope + ",\"" + publicKey + "\"]");
        return hex.substring(0, 8) + "-" + hex.substring(8, 12) + "-8" + hex.substring(13, 16) + "-"
            + "89ab".charAt(Character.digit(hex.charAt(16), 16) & 3) + hex.substring(17, 20) + "-" + hex.substring(20, 32);
    }

    static String sha256(String text) throws GeneralSecurityException {
        StringBuilder out = new StringBuilder();
        for (byte value : MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)))
            out.append(String.format(Locale.ROOT, "%02x", value));
        return out.toString();
    }

    private static String prefix(String scope) { return "[\"braavo.phone-installation\",1,\"ES256\"," + scope + ","; }

    private static String last(String input) { return input.substring(input.length() - 14, input.length() - 1); }

    private static boolean fresh(String at, long nowMs) {
        long time = Long.parseLong(at);
        return time >= nowMs - 30_000 && time <= nowMs + 5_000;
    }
}
