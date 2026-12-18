package com.braavolabs.phonekey;

import android.app.Activity;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.*;
import android.util.Base64;
import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.*;
import com.facebook.react.uimanager.ViewManager;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.*;

public final class PhoneKeyPackage implements ReactPackage {
    public List<NativeModule> createNativeModules(ReactApplicationContext context) {
        return Collections.singletonList(new PhoneKey(context));
    }
    public List<ViewManager> createViewManagers(ReactApplicationContext context) {
        return Collections.emptyList();
    }

    public static final class PhoneKey extends ReactContextBaseJavaModule {
        private static final String SLOT = "braavo.g16.session.v1";
        private static final String STORE = "AndroidKeyStore";
        private String id, scope, challenge, fingerprint;
        private KeyStore store;
        private PrivateKey key;
        private CancellationSignal prompt;
        private boolean finished;

        PhoneKey(ReactApplicationContext context) { super(context); }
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
            if (challenge != null) {
                finished = true;
                return input.equals("[\"braavo.device-pairing\",1,\"ES256\"," + scope + ",\"" + challenge + "\"," + binding + ",true]");
            }
            String[] parts = input.split("\"", -1);
            if (parts.length != 15 || !parts[5].matches("[a-f0-9]{64}") || !parts[7].matches("[a-f0-9]{64}")) return false;
            if (!input.equals("[\"braavo.device-possession\",1,\"ES256\",\"" + parts[5] + "\",\"" + parts[7] + "\"," +
                              binding + ",\"" + fingerprint + "\"]")) return false;
            challenge = parts[7];
            return true;
        }

        @ReactMethod public synchronized void sign(String ticket, String input, String title, String cancel, Callback result) {
            Activity activity = getReactApplicationContext().getCurrentActivity();
            if (Build.VERSION.SDK_INT < 31 || !ticket.equals(id) || finished || prompt != null ||
                activity == null || !activity.hasWindowFocus() || input.length() > 768 || !consume(input)) {
                result.invoke((Object)null);
                return;
            }
            try {
                Signature signer = Signature.getInstance("SHA256withECDSA");
                signer.initSign(key);
                CancellationSignal request = new CancellationSignal();
                prompt = request;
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
                                    if (auth.getCryptoObject().getSignature() == signer && !request.isCanceled()) {
                                        signer.update(input.getBytes(StandardCharsets.UTF_8));
                                        proof = Base64.encodeToString(Es256.raw(signer.sign()),
                                            Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE);
                                    }
                                } catch (Exception denied) { /* reject */ }
                                finish(request, result, proof);
                            }
                        }
                    });
            } catch (Exception denied) { close(ticket); result.invoke((Object)null); }
        }

        private synchronized void finish(CancellationSignal request, Callback result, String value) {
            if (prompt != request) return;
            prompt = null;
            if (value == null) close(id);
            result.invoke(value);
        }

        @ReactMethod public synchronized void close(String ticket) {
            if (id == null || !id.equals(ticket)) return;
            CancellationSignal active = prompt;
            prompt = null;
            id = scope = challenge = fingerprint = null;
            key = null;
            finished = false;
            if (active != null) active.cancel();
            try { if (store != null) store.deleteEntry(SLOT); } catch (Exception ignored) { /* purge before next open */ }
            store = null;
        }

        @Override public synchronized void invalidate() { close(id); super.invalidate(); }
    }
}
