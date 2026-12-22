// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package android.hardware.biometrics;

import android.content.DialogInterface;
import android.os.CancellationSignal;
import java.security.Signature;
import java.util.concurrent.Executor;

public class BiometricPrompt {
    /** The prompt on screen, if any, and how many were ever shown. */
    public static BiometricPrompt shown;
    public static int count;
    public String title;
    public CryptoObject crypto;
    public AuthenticationCallback callback;

    public void authenticate(CryptoObject crypto, CancellationSignal cancel, Executor executor, AuthenticationCallback callback) {
        this.crypto = crypto;
        this.callback = callback;
        shown = this;
        count++;
    }

    public static class Builder {
        private final BiometricPrompt prompt = new BiometricPrompt();
        public Builder(android.app.Activity activity) {}
        public Builder setTitle(CharSequence title) { prompt.title = title.toString(); return this; }
        public Builder setAllowedAuthenticators(int kinds) { return this; }
        public Builder setNegativeButton(CharSequence text, Executor executor, DialogInterface.OnClickListener listener) { return this; }
        public BiometricPrompt build() { return prompt; }
    }

    public static class CryptoObject {
        private final Signature signature;
        public CryptoObject(Signature signature) { this.signature = signature; }
        public Signature getSignature() { return signature; }
    }

    public static class AuthenticationResult {
        private final CryptoObject crypto;
        public AuthenticationResult(CryptoObject crypto) { this.crypto = crypto; }
        public CryptoObject getCryptoObject() { return crypto; }
    }

    public abstract static class AuthenticationCallback {
        public void onAuthenticationError(int code, CharSequence message) {}
        public void onAuthenticationSucceeded(AuthenticationResult result) {}
    }
}
