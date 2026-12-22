// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package android.util;

public class Base64 {
    public static final int NO_PADDING = 1, NO_WRAP = 2, URL_SAFE = 8;
    public static String encodeToString(byte[] bytes, int flags) {
        if (flags != (NO_PADDING | NO_WRAP | URL_SAFE)) throw new AssertionError("flags");
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
