// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package com.facebook.react.bridge;

import android.app.Activity;
import com.facebook.react.common.LifecycleState;

public class ReactApplicationContext {
    public Activity activity;
    public LifecycleState state = LifecycleState.RESUMED;
    public Activity getCurrentActivity() { return activity; }
    public LifecycleState getLifecycleState() { return state; }
    public void addLifecycleEventListener(LifecycleEventListener listener) {}
    public void removeLifecycleEventListener(LifecycleEventListener listener) {}
}
