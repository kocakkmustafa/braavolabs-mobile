package com.braavolabs.phonekey;

import android.app.Activity;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.*;
import android.util.Base64;
import com.facebook.react.ReactPackage;
import com.facebook.react.common.LifecycleState;
import com.facebook.react.bridge.*;
import com.facebook.react.uimanager.ViewManager;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.*;

public final class PhoneKeyPackage implements ReactPackage {
    public List<NativeModule> createNativeModules(ReactApplicationContext context) {
        return Arrays.asList(new PhoneKey(context), new InstallationKey(context));
    }
    public List<ViewManager> createViewManagers(ReactApplicationContext context) {
        return Collections.emptyList();
    }

    public static final class PhoneKey extends ReactContextBaseJavaModule implements LifecycleEventListener {
        private static final String SLOT = "braavo.g16.session.v1";
        private static final String STORE = "AndroidKeyStore";
        private String id, scope, intent, challenge, fingerprint;
        private KeyStore store;
        private PrivateKey key;
        private CancellationSignal prompt;
        private Callback pending;
        private boolean finished;

        PhoneKey(ReactApplicationContext context) {
            super(context);
            context.addLifecycleEventListener(this);
        }

        private boolean resumed(Activity activity) {
            ReactApplicationContext context = getReactApplicationContext();
            return activity != null && !activity.isFinishing() && !activity.isDestroyed() &&
                context.getCurrentActivity() == activity && context.getLifecycleState() == LifecycleState.RESUMED;
        }

        @Override public void onHostResume() {}
        @Override public synchronized void onHostPause() {
            // Scanner handoff can pause the host before proof. Only an
            // in-flight authentication must be retired here.
            if (prompt != null) close(id);
        }
        @Override public synchronized void onHostDestroy() { close(id); }

        public String getName() { return "BraavoPhoneKey"; }

        private static String hex(byte[] bytes) {
            StringBuilder out = new StringBuilder();
            for (byte value : bytes) out.append(String.format(Locale.ROOT, "%02x", value));
            return out.toString();
        }

        @ReactMethod public synchronized void open(String ticket, String tenant, String user, Callback result) {
            if (Build.VERSION.SDK_INT < 31 || id != null || !ticket.matches("[a-f0-9]{32}") ||
                !tenant.matches("[A-Za-z0-9_:-]{1,200}") || !user.matches("[A-Za-z0-9_:-]{1,200}")) {
                result.invoke((Object)null);
                return;
            }
            id = ticket;
            scope = "\"" + tenant + "\",\"" + user + "\"";
            try {
                store = KeyStore.getInstance(STORE);
                store.load(null);
                store.deleteEntry(SLOT);
                KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", STORE);
                generator.initialize(new KeyGenParameterSpec.Builder(SLOT, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setUserAuthenticationRequired(true)
                    .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                    .setInvalidatedByBiometricEnrollment(true).build());
                KeyPair pair = generator.generateKeyPair();
                key = pair.getPrivate();
                KeyInfo info = KeyFactory.getInstance("EC", STORE).getKeySpec(key, KeyInfo.class);
                int level = info.getSecurityLevel();
                if ((level != KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT && level != KeyProperties.SECURITY_LEVEL_STRONGBOX)
                    || !info.isUserAuthenticationRequired() || !info.isUserAuthenticationRequirementEnforcedBySecureHardware()
                    || info.getUserAuthenticationType() != KeyProperties.AUTH_BIOMETRIC_STRONG
                    || info.getUserAuthenticationValidityDurationSeconds() > 0)
                    throw new SecurityException();
                java.security.spec.ECPoint point = ((ECPublicKey)pair.getPublic()).getW();
                String pub = String.format(Locale.ROOT, "04%064x%064x", point.getAffineX(), point.getAffineY());
                byte[] raw = new byte[65];
                for (int i = 0; i < raw.length; i++) raw[i] = (byte)Integer.parseInt(pub.substring(i*2, i*2+2), 16);
                fingerprint = hex(MessageDigest.getInstance("SHA-256").digest(raw));
                result.invoke(pub);
            } catch (Exception denied) { close(ticket); result.invoke((Object)null); }
        }

        private boolean consume(String input) {
            String binding = "\"phone:" + id + "\",\"key:" + id + "\"";
            if (finished) {
                String prefix = "[\"braavo.signed-approval\",1,\"ES256\"," + scope + "," + binding + ",";
                // pr16_: a step review. pex_: the server's own approval run of one computer step or site permission.
                return input.startsWith(prefix) && input.substring(prefix.length()).matches("\"[A-Za-z0-9_:-]{1,200}\",\"(?:pr16|pex)_[0-9a-f-]{36}\",\"p16_[0-9a-f-]{36}\",\"[0-9a-f-]{36}\",\"v1:[a-f0-9]{64}\",\"[A-Za-z0-9_-]{32}\",[1-9][0-9]{12},\"(APPROVED|REJECTED)\"\\]");
            }
            String[] fields = input.split("\"", -1);
            if (intent != null && fields.length == 15 && fields[11].matches("[a-f0-9]{64}") && fields[13].matches("[a-f0-9]{64}") &&
                input.equals("[\"braavo.push-destination\",1,\"ES256\",\"" + intent + "\"," + binding + ",\"" + fields[11] + "\",\"" + fields[13] + "\"]")) {
                intent = null;
                return true;
            }
            if (challenge != null) {
                return finished = input.equals("[\"braavo.device-pairing\",1,\"ES256\"," + scope + ",\"" + challenge + "\"," + binding + ",true]");
            }
            String[] parts = input.split("\"", -1);
            if (parts.length != 15 || !parts[5].matches("[a-f0-9]{64}") || !parts[7].matches("[a-f0-9]{64}")) return false;
            if (!input.equals("[\"braavo.device-possession\",1,\"ES256\",\"" + parts[5] + "\",\"" + parts[7] + "\"," +
                              binding + ",\"" + fingerprint + "\"]")) return false;
            intent = parts[5];
            challenge = parts[7];
            return true;
        }

        // KOD-07: the #638 artifact-review.v1 payload only, through ArtifactInput.
        @ReactMethod public synchronized void signArtifact(String ticket, String input, String title, String cancel, Callback result) {
            authorize(ticket, input, title, cancel, result, null, () -> finished && ArtifactInput.valid(input, scope, id));
        }

        // KOD-07 version 2: a rejection with the digest of its words only, through ArtifactInput.
        @ReactMethod public synchronized void signArtifactWords(String ticket, String input, String title, String cancel, Callback result) {
            authorize(ticket, input, title, cancel, result, null, () -> finished && ArtifactInput.validWords(input, scope, id));
        }

        // EKP-08: one ordered review of a workflow step only, through OrderedInput.
        @ReactMethod public synchronized void signOrdered(String ticket, String input, String title, String cancel, Callback result) {
            authorize(ticket, input, title, cancel, result, null, () -> finished && OrderedInput.valid(input, scope, id));
        }

        @ReactMethod public synchronized void sign(String ticket, String input, String title, String cancel, Callback result) {
            authorize(ticket, input, title, cancel, result, null, () -> consume(input));
        }

        // AJS-08 b: braavo.signed-stop v1 only, through StopInput.
        @ReactMethod public synchronized void signStop(String ticket, String input, String title, String cancel, Callback result) {
            focused(ticket, input, title, cancel, result, 20,
                () -> finished && StopInput.valid(input, scope, id, System.currentTimeMillis()));
        }

        // ONY-15: the agreement statement of a sealed relay session only, through RelayInput.
        // The request may come while a system sheet has focus, so it waits like a Stop.
        @ReactMethod public synchronized void signRelay(String ticket, String input, String title, String cancel, Callback result) {
            focused(ticket, input, title, cancel, result, 20, () -> finished && RelayInput.valid(input, id));
        }

        // EK1-06: this key vouches for the lasting key of this phone, through InstallationInput only.
        @ReactMethod public synchronized void signInstallation(String ticket, String input, String title, String cancel, Callback result) {
            focused(ticket, input, title, cancel, result, 20, () -> finished && InstallationInput.approval(input, scope, id, System.currentTimeMillis()));
        }

        // The Stop confirmation dialog, or the alert of a failed Stop, may hold window focus.
        // Wait for the activity to get it back (at most 2 s); authorize then checks everything
        // again. Without focus it answers false (not asked: no prompt, nothing signed), never
        // null, because null retires the key and the phone session.
        private synchronized void focused(String ticket, String input, String title, String cancel, Callback result, int tries,
                                          java.util.function.BooleanSupplier allowed) {
            Activity activity = getReactApplicationContext().getCurrentActivity();
            if (tries > 0 && ticket.equals(id) && resumed(activity) && !activity.hasWindowFocus()) {
                new Handler(Looper.getMainLooper()).postDelayed(() -> focused(ticket, input, title, cancel, result, tries - 1, allowed), 100);
                return;
            }
            authorize(ticket, input, title, cancel, result, false, allowed);
        }

        // unfocused: the answer when only focus is missing, read once here so no gap is left.
        private void authorize(String ticket, String input, String title, String cancel, Callback result,
                               Object unfocused, java.util.function.BooleanSupplier allowed) {
            Activity activity = getReactApplicationContext().getCurrentActivity();
            if (ticket.equals(id) && (!resumed(activity) || !activity.hasWindowFocus())) {
                result.invoke(unfocused);
                return;
            }
            if (Build.VERSION.SDK_INT < 31 || !ticket.equals(id) || prompt != null || input.length() > 1152 ||
                !allowed.getAsBoolean()) {
                result.invoke((Object)null);
                return;
            }
            try {
                Signature signer = Signature.getInstance("SHA256withECDSA");
                signer.initSign(key);
                CancellationSignal request = new CancellationSignal();
                prompt = request;
                pending = result;
                BiometricPrompt dialog = new BiometricPrompt.Builder(activity).setTitle(title)
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButton(cancel, activity.getMainExecutor(), (d, which) -> finish(request, result, null))
                    .build();
                dialog.authenticate(new BiometricPrompt.CryptoObject(signer), request, activity.getMainExecutor(),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override public void onAuthenticationError(int code, CharSequence message) {
                            finish(request, result, null);
                        }
                        @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult auth) {
                            synchronized (PhoneKey.this) {
                                if (prompt != request) return;
                                String proof = null;
                                try {
                                    if (resumed(activity) && auth.getCryptoObject().getSignature() == signer && !request.isCanceled()) {
                                        signer.update(input.getBytes(StandardCharsets.UTF_8));
                                        proof = Base64.encodeToString(Es256.raw(signer.sign()),
                                            Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE);
                                    }
                                } catch (Exception denied) { /* reject */ }
                                finish(request, result, proof);
                            }
                        }
                    });
            } catch (Exception denied) {
                if (pending == null) result.invoke((Object)null);
                close(ticket);
            }
        }

        private synchronized void finish(CancellationSignal request, Callback result, String value) {
            if (prompt != request) return;
            pending = null;
            prompt = null;
            if (value == null) close(id);
            result.invoke(value);
        }

        @ReactMethod public synchronized void close(String ticket) {
            if (id == null || !id.equals(ticket)) return;
            Callback cancelled = pending;
            pending = null;
            CancellationSignal active = prompt;
            prompt = null;
            id = scope = intent = challenge = fingerprint = null;
            key = null;
            finished = false;
            if (active != null) active.cancel();
            try { if (store != null) store.deleteEntry(SLOT); } catch (Exception ignored) { /* purge before next open */ }
            store = null;
            if (cancelled != null) cancelled.invoke((Object)null);
        }

        @Override public synchronized void invalidate() {
            getReactApplicationContext().removeLifecycleEventListener(this);
            pending = null;
            close(id);
            super.invalidate();
        }
    }
}
