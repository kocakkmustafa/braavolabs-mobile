// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package android.os;

public class Handler {
    /** The one posted task and the virtual time it is due. The test runs it. */
    public static Runnable next;
    public static long now;
    public Handler(Looper looper) {}
    public boolean postDelayed(Runnable task, long delay) {
        if (next != null) throw new AssertionError("two waits at once");
        next = task;
        now += delay;
        return true;
    }
}
