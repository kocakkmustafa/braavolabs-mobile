// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package com.facebook.react.bridge;

public abstract class ReactContextBaseJavaModule implements NativeModule {
    private final ReactApplicationContext context;
    public ReactContextBaseJavaModule(ReactApplicationContext context) { this.context = context; }
    protected final ReactApplicationContext getReactApplicationContext() { return context; }
    public void invalidate() {}
}
