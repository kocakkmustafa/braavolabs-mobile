// Test stub, JVM only: just what PhoneKeyPackage.java uses. Never part of the app.
package com.facebook.react;

import com.facebook.react.bridge.*;
import com.facebook.react.uimanager.ViewManager;
import java.util.List;

public interface ReactPackage {
    List<NativeModule> createNativeModules(ReactApplicationContext context);
    List<ViewManager> createViewManagers(ReactApplicationContext context);
}
