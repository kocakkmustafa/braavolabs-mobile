package com.braavolabs.phonekey;

// ONY-15: the agreement statement of a sealed relay session only, after enrollment.
// It starts with a word, never with "[", so no signed decision, Stop or pairing step can look like it.
// Same pattern as lib/relaySigner.ts and PhoneKey.swift (checked by test).
final class RelayInput {
    static final String TAIL = "[A-Za-z0-9_-]{43}\\nsess_[A-Za-z0-9_-]{1,64}\\n[1-9][0-9]{0,9}";

    static boolean valid(String input, String id) {
        if (input == null || id == null) return false;
        String prefix = "braavo.relay.agreement.v1\ndevice.phone:" + id + ".key:" + id + "\n";
        return input.length() <= 1152 && input.startsWith(prefix) && input.substring(prefix.length()).matches(TAIL);
    }
}
