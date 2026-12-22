// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package android.security.keystore;

public class KeyGenParameterSpec implements java.security.spec.AlgorithmParameterSpec {
    public static class Builder {
        public Builder(String alias, int purposes) {}
        public Builder setAlgorithmParameterSpec(java.security.spec.AlgorithmParameterSpec spec) { return this; }
        public Builder setDigests(String... digests) { return this; }
        public Builder setUserAuthenticationRequired(boolean required) { return this; }
        public Builder setUserAuthenticationParameters(int seconds, int kinds) { return this; }
        public Builder setInvalidatedByBiometricEnrollment(boolean invalidated) { return this; }
        public KeyGenParameterSpec build() { return new KeyGenParameterSpec(); }
    }
}
