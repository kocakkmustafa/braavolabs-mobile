// Test stub, JVM only: just what PhoneKeyPackage.java and InstallationKey.java use. Never part of the app.
package android.security.keystore;

public class KeyGenParameterSpec implements java.security.spec.AlgorithmParameterSpec {
    public String alias;
    public boolean authentication = true, unlocked, strongBox;

    public static class Builder {
        private final KeyGenParameterSpec spec = new KeyGenParameterSpec();
        public Builder(String alias, int purposes) { spec.alias = alias; }
        public Builder setAlgorithmParameterSpec(java.security.spec.AlgorithmParameterSpec spec) { return this; }
        public Builder setDigests(String... digests) { return this; }
        public Builder setUserAuthenticationRequired(boolean required) { spec.authentication = required; return this; }
        public Builder setUserAuthenticationParameters(int seconds, int kinds) { return this; }
        public Builder setInvalidatedByBiometricEnrollment(boolean invalidated) { return this; }
        public Builder setUnlockedDeviceRequired(boolean required) { spec.unlocked = required; return this; }
        public Builder setIsStrongBoxBacked(boolean backed) { spec.strongBox = backed; return this; }
        public KeyGenParameterSpec build() { return spec; }
    }
}
