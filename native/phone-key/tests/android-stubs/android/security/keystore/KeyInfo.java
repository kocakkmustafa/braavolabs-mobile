// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package android.security.keystore;

public class KeyInfo implements java.security.spec.KeySpec {
    public int getSecurityLevel() { return 0; }
    public boolean isUserAuthenticationRequired() { return false; }
    public boolean isUserAuthenticationRequirementEnforcedBySecureHardware() { return false; }
    public int getUserAuthenticationType() { return 0; }
    public int getUserAuthenticationValidityDurationSeconds() { return 0; }
}
