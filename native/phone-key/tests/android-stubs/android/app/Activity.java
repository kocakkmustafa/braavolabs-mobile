// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package android.app;

public class Activity {
    public boolean finishing, destroyed, focused;
    /** Focus is lost right after this many more reads; -1 is never. */
    public int reads = -1;
    public boolean isFinishing() { return finishing; }
    public boolean isDestroyed() { return destroyed; }
    public boolean hasWindowFocus() {
        if (reads == 0) focused = false;
        if (reads >= 0) reads--;
        return focused;
    }
    public java.util.concurrent.Executor getMainExecutor() { return Runnable::run; }
}
