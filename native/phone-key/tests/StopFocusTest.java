package com.braavolabs.phonekey;

import android.app.Activity;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Handler;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.common.LifecycleState;
import java.security.KeyPairGenerator;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.List;

// The real PhoneKeyPackage on a plain JVM against android-stubs: virtual time and a
// software key made here. It proves the focus wait, not a real prompt or Keystore.
public final class StopFocusTest {
    private static final String ID = "cccccccccccccccccccccccccccccccc";
    private static final String TENANT = "\"tenant\",\"user\"";
    private static final Object DENIED = null, NOT_ASKED = false;

    private final Activity activity = new Activity();
    private final ReactApplicationContext context = new ReactApplicationContext();
    private final PhoneKeyPackage.PhoneKey phone;
    private final List<Object> results = new ArrayList<>();

    // An enrolled phone. open() needs a real Keystore, so its outcome is set directly.
    private StopFocusTest() throws Exception {
        Handler.next = null;
        Handler.now = 0;
        BiometricPrompt.shown = null;
        BiometricPrompt.count = 0;
        activity.focused = true;
        context.activity = activity;
        phone = new PhoneKeyPackage.PhoneKey(context);
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        set("id", ID);
        set("scope", TENANT);
        set("finished", true);
        set("key", generator.generateKeyPair().getPrivate());
    }

    private void set(String name, Object value) throws Exception {
        java.lang.reflect.Field field = PhoneKeyPackage.PhoneKey.class.getDeclaredField(name);
        field.setAccessible(true);
        field.set(phone, value);
    }

    private boolean open() throws Exception {
        for (String name : new String[] { "id", "key" }) {
            java.lang.reflect.Field field = PhoneKeyPackage.PhoneKey.class.getDeclaredField(name);
            field.setAccessible(true);
            if (field.get(phone) == null) return false;
        }
        return true;
    }

    private static String input() {
        return "[\"braavo.signed-stop\",1,\"ES256\"," + TENANT + ",\"phone:" + ID + "\",\"key:" + ID + "\"," +
            "\"origin\",\"run\",\"relay\",\"YXsPidRCcS2R0EA0kvA5Aq3tzJsXENP1\"," + (System.currentTimeMillis() + 60000) + "]";
    }

    private void stop(String input) { phone.signStop(ID, input, "Stop title", "Cancel", args -> results.add(args[0])); }

    // Runs posted waits up to a virtual time. False when nothing was left to run.
    private static boolean until(long time) {
        while (Handler.next != null && Handler.now <= time) {
            Runnable task = Handler.next;
            Handler.next = null;
            task.run();
        }
        return Handler.next != null;
    }

    private void approve() {
        BiometricPrompt prompt = BiometricPrompt.shown;
        prompt.callback.onAuthenticationSucceeded(new BiometricPrompt.AuthenticationResult(prompt.crypto));
    }

    private void signs() throws Exception {
        int before = results.size();
        check(BiometricPrompt.count == 1 && BiometricPrompt.shown.title.equals("Stop title"), "one prompt");
        approve();
        check(results.size() == before + 1 && results.get(before) instanceof String
            && ((String)results.get(before)).matches("[A-Za-z0-9_-]{86}"), "signature");
        check(open(), "key kept after signing");
    }

    private void only(Object expected, boolean kept, String what) throws Exception {
        check(results.size() == 1 && java.util.Objects.equals(results.get(0), expected), what + ": result " + results);
        check(open() == kept, what + ": key " + (kept ? "kept" : "retired"));
        check(Handler.next == null, what + ": nothing left waiting");
    }

    private static void check(boolean condition, String what) { if (!condition) throw new AssertionError(what); }

    public static void main(String[] args) throws Exception {
        StopFocusTest t = new StopFocusTest();
        t.stop(input());
        check(Handler.next == null, "no wait with focus");
        t.signs();

        // The Stop dialog gives focus back late, but inside the wait.
        t = new StopFocusTest();
        t.activity.focused = false;
        t.stop(input());
        check(until(1900) && BiometricPrompt.count == 0 && t.results.isEmpty(), "still waiting at 1.9 s");
        t.activity.focused = true;
        until(2000);
        t.signs();

        // Offline: the alert of the failed Stop keeps focus. The wait ends, the key does not.
        t = new StopFocusTest();
        t.activity.focused = false;
        t.stop(input());
        check(!until(Long.MAX_VALUE) && Handler.now == 2000, "wait ends at 2 s, was " + Handler.now);
        t.only(NOT_ASKED, true, "alert keeps focus");
        check(BiometricPrompt.count == 0, "no prompt behind the alert");
        t.activity.focused = true;
        t.stop(input());
        t.signs();

        // Leaving the app before any prompt asks nothing either.
        t = new StopFocusTest();
        t.activity.focused = false;
        t.stop(input());
        t.context.state = LifecycleState.BEFORE_RESUME;
        t.phone.onHostPause();
        until(Long.MAX_VALUE);
        check(Handler.now == 100, "no wait while paused");
        t.only(NOT_ASKED, true, "paused before the prompt");

        // Focus lost between the wait's check and the last one.
        t = new StopFocusTest();
        t.activity.reads = 1;
        t.stop(input());
        t.only(NOT_ASKED, true, "focus lost at the last moment");
        check(BiometricPrompt.count == 0, "no prompt without focus");

        // Unchanged: a decision without focus is still denied.
        t = new StopFocusTest();
        t.activity.focused = false;
        List<Object> decision = t.results;
        String uuid = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
        String approve = input().replace("signed-stop", "signed-approval").replaceAll("\"run\".*", "\"pr16_" + uuid + "\",\"p16_" + uuid +
            "\",\"" + uuid + "\",\"v1:" + "a".repeat(64) + "\",\"" + ID + "\",1797590000000,\"APPROVED\"]");
        t.phone.sign(ID, approve, "Approve", "Cancel", a -> decision.add(a[0]));
        t.only(DENIED, true, "decision without focus");
        check(BiometricPrompt.count == 0, "no decision prompt without focus");
        t.activity.focused = true; // The same input does prompt with focus, so only focus denied it.
        t.phone.sign(ID, approve, "Approve", "Cancel", a -> decision.add(a[0]));
        check(BiometricPrompt.count == 1, "decision prompt with focus");

        // The approval run of a computer step (pex_) is signed too; the working run itself never is.
        t = new StopFocusTest();
        List<Object> grant = t.results;
        t.phone.sign(ID, approve.replace("pr16_", "run_"), "Approve", "Cancel", a -> grant.add(a[0]));
        t.only(DENIED, true, "decision on a working run");
        check(BiometricPrompt.count == 0, "no prompt for a working run");
        t = new StopFocusTest();
        t.phone.sign(ID, approve.replace("pr16_", "pex_"), "Approve", "Cancel", a -> { });
        check(BiometricPrompt.count == 1, "prompt for an execution grant");

        // EK1-06: only signInstallation takes the text that vouches for the lasting key, and nothing else.
        String vouch = "[\"braavo.phone-installation\",1,\"ES256\"," + TENANT + ",\"phone:" + ID + "\",\"key:" + ID + "\",\""
            + uuid.replace("-46e2-", "-86e2-") + "\",\"" + uuid + "\",\"04" + "ab".repeat(64) + "\"," + System.currentTimeMillis() + "]";
        for (int other = 0; other < 3; other++) {
            t = new StopFocusTest();
            List<Object> denied = t.results;
            com.facebook.react.bridge.Callback to = a -> denied.add(a[0]);
            if (other == 0) t.phone.sign(ID, vouch, "x", "Cancel", to);
            else if (other == 1) t.phone.signStop(ID, vouch, "x", "Cancel", to);
            else t.phone.signInstallation(ID, input(), "x", "Cancel", to);
            t.only(DENIED, true, "text of another operation " + other);
            check(BiometricPrompt.count == 0, "no prompt for the text of another operation");
        }
        t = new StopFocusTest();
        List<Object> vouched = t.results;
        t.activity.focused = false;
        t.phone.signInstallation(ID, vouch, "Stop title", "Cancel", a -> vouched.add(a[0]));
        until(Long.MAX_VALUE);
        t.only(NOT_ASKED, true, "vouching without focus");
        t.activity.focused = true;
        t.phone.signInstallation(ID, vouch, "Stop title", "Cancel", a -> vouched.add(a[0]));
        t.signs();

        // A retired or foreign ticket stays a denial and never prompts.
        t = new StopFocusTest();
        t.activity.focused = false;
        t.stop(input());
        t.phone.close(ID);
        t.activity.focused = true;
        until(Long.MAX_VALUE);
        t.only(DENIED, false, "closed while waiting");
        check(BiometricPrompt.count == 0, "no prompt after close");

        // Unchanged: a wrong input is denied, a cancelled prompt or leaving during it retires the key.
        t = new StopFocusTest();
        t.stop(input().replace("signed-stop", "signed-approval"));
        t.only(DENIED, true, "wrong input");
        check(BiometricPrompt.count == 0, "no prompt for a wrong input");

        t = new StopFocusTest();
        t.stop(input());
        BiometricPrompt.shown.callback.onAuthenticationError(10, "cancelled");
        t.only(DENIED, false, "cancelled prompt");

        t = new StopFocusTest();
        t.stop(input());
        t.phone.onHostPause();
        t.only(DENIED, false, "left during the prompt");
        t.approve();
        t.only(DENIED, false, "late approval");

        System.out.println("StopFocusTest passed");
    }
}
