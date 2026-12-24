package com.braavolabs.phonekey;

import java.util.UUID;

// Synthetic strings only. No Android runtime or cryptographic operations. Same cases as installation-input.swift.
public final class InstallationInputTest {
    private static final long NOW = System.currentTimeMillis();
    private static final String SCOPE = "\"t1\",\"u1\"", ID = "c".repeat(32), PUB = "04" + "ab".repeat(64);
    private static final String INSTALLATION = "6bdf77a9-e2f5-8ac0-806a-02fe6ab9e322", KID = UUID.randomUUID().toString();

    private static String call(String operation, String kind, String installation, long at, String hash) {
        return "[\"braavo.caller\",1,\"ES256\",\"" + operation + "\"," + SCOPE + ",\"" + kind + "\",\"" + installation + "\",\"" + KID + "\",\""
            + UUID.randomUUID() + "\"," + at + ",\"" + hash + "\"]";
    }

    private static String enroll(String device, String installation, String pub, long at) {
        return "[\"braavo.phone-installation\",1,\"ES256\"," + SCOPE + ",\"phone:" + device + "\",\"key:" + ID + "\",\"" + installation + "\",\""
            + KID + "\",\"" + pub + "\"," + at + "]";
    }

    private static boolean caller(String input) { return InstallationInput.caller(input, SCOPE, INSTALLATION, KID, NOW); }
    private static boolean own(String input) { return InstallationInput.enrollment(input, SCOPE, INSTALLATION, KID, PUB, NOW); }
    private static boolean relay(String input) { return InstallationInput.relay(input, INSTALLATION, KID); }
    private static boolean approval(String input) { return InstallationInput.approval(input, SCOPE, ID, NOW); }
    private static void check(boolean condition, String what) { if (!condition) throw new AssertionError(what); }

    public static void main(String[] args) throws Exception {
        String hash = "0a".repeat(32), run = "POST /pipelines/abc/run?x=1&y=%20";
        check(InstallationInput.installationId(SCOPE, PUB).equals(INSTALLATION), "installation id");

        String good = call(run, "phone", INSTALLATION, NOW, hash);
        check(caller(good) && !own(good) && !approval(good), "a caller statement");
        check(caller(call("media.generate", "phone", INSTALLATION, NOW - 30000, hash)), "media, 30 s old");
        for (String operation : new String[] { "GET /runs", "POST /auth/logout", "POST /device-pairing/x", "POST /executor/v1/enroll", "POST runs",
            "media.grant", "POST /a\\\"b", "POST /a b", "POST /" + "a".repeat(1024) })
            check(!caller(call(operation, "phone", INSTALLATION, NOW, hash)), operation);
        check(!caller(call(run, "executor", INSTALLATION, NOW, hash)), "computer");
        check(!caller(call(run, "phone", KID, NOW, hash)), "other installation");
        check(!caller(call(run, "phone", INSTALLATION, NOW - 30001, hash)), "old");
        check(!caller(call(run, "phone", INSTALLATION, NOW + 5001, hash)), "ahead");
        check(!caller(call(run, "phone", INSTALLATION, NOW, hash.toUpperCase())), "hash");
        check(!caller(good + "\n") && !caller(good.replace("\"u1\"", "\"u2\"")) && !caller(good.replace("braavo.caller", "braavo.signed-stop")), "changed");

        String mine = enroll(ID, INSTALLATION, PUB, NOW);
        check(own(mine) && approval(mine) && !caller(mine), "an enrollment");
        check(!own(enroll(ID, KID, PUB, NOW)) && !approval(enroll(ID, KID, PUB, NOW)), "not an installation id");
        check(!own(enroll(ID, INSTALLATION, "04" + "ac".repeat(64), NOW)), "another public half");
        check(!own(enroll("d".repeat(32), INSTALLATION, PUB, NOW)) && !approval(enroll("d".repeat(32), INSTALLATION, PUB, NOW)), "device and key differ");
        check(!own(enroll(ID, INSTALLATION, PUB, NOW - 30001)) && !approval(enroll(ID, INSTALLATION, PUB, NOW + 5001)), "time");
        check(!approval(mine.replace("]", ",\"APPROVED\"]")) && !approval(mine.replace("phone-installation", "signed-approval")), "no decision");
        check(!StopInput.valid(mine, SCOPE, ID, NOW) && !ArtifactInput.valid(mine, SCOPE, ID), "no Stop, no review");

        String agreement = "A".repeat(43), session = "sess_" + UUID.randomUUID();
        String join = "braavo.relay.agreement.v1\nphone." + INSTALLATION + "." + KID + "\n" + agreement + "\n" + session + "\n30900000";
        check(relay(join) && !caller(join) && !own(join) && !approval(join) && !RelayInput.valid(join, ID), "a sealed session");
        check(!relay(good) && !relay(mine), "nothing else as a sealed session");
        for (String bad : new String[] { join + "\n", " " + join, join.replace(".v1", ".v2"), join.replace(INSTALLATION, KID), join.replace("phone.", "device."),
            join.replace("." + KID, "." + UUID.randomUUID()), join.replace(agreement, agreement + "A"), join.replace("sess_", "x_"),
            join.replace("30900000", "0"), join.replace("30900000", "030900000"), join.replace("\n", "\r\n"), join.replace(session, session + "\nx"), "" })
            check(!relay(bad), "changed: " + bad);
        System.out.println("InstallationInputTest passed");
    }
}
