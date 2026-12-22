// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package android.os;

public class CancellationSignal {
    private boolean canceled;
    public void cancel() { canceled = true; }
    public boolean isCanceled() { return canceled; }
}
