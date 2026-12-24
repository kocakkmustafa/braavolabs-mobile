package com.braavolabs.phonekey;

import android.os.Build;
import android.security.keystore.*;
import android.util.Base64;
import com.facebook.react.bridge.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.*;
import java.util.concurrent.*;

// EK1-06: one lasting AndroidKeyStore key per API address, tenant and user. It asks for no fingerprint, works only
// while this phone is unlocked and signs only what InstallationInput allows.
// Answers: a value, null (none, or refused), false (the store could not be read or changed).
// The alias carries the key id: braavo.installation.v1.<hash of the account>.<key id>.
public final class InstallationKey extends ReactContextBaseJavaModule {
    private static final String STORE = "AndroidKeyStore";
    // Not the shared module thread: a StrongBox can take its time.
    private final ExecutorService queue = Executors.newSingleThreadExecutor();

    InstallationKey(ReactApplicationContext context) { super(context); }

    public String getName() { return "BraavoInstallationKey"; }

    private interface Work { Object run(KeyStore store, String prefix, String scope) throws Exception; }

    private void run(String api, String tenant, String user, Callback result, Object failed, Work work) {
        queue.execute(() -> {
            Object answer = failed;
            try {
                if (Build.VERSION.SDK_INT >= 31 && api.matches("https?://[A-Za-z0-9.:/_-]{1,300}")
                    && tenant.matches("[A-Za-z0-9_:-]{1,200}") && user.matches("[A-Za-z0-9_:-]{1,200}")) {
                    String scope = "\"" + tenant + "\",\"" + user + "\"";
                    KeyStore store = KeyStore.getInstance(STORE);
                    store.load(null);
                    answer = work.run(store, "braavo.installation.v1." + InstallationInput.sha256("[\"" + api + "\"," + scope + "]") + ".", scope);
                }
            } catch (Exception denied) { /* the failed answer */ }
            result.invoke(answer);
        });
    }

    private static String alias(KeyStore store, String prefix) throws KeyStoreException {
        for (String alias : Collections.list(store.aliases())) if (alias.startsWith(prefix)) return alias;
        return null;
    }

    private static String hex(PublicKey key) {
        java.security.spec.ECPoint point = ((ECPublicKey)key).getW();
        return String.format(Locale.ROOT, "04%064x%064x", point.getAffineX(), point.getAffineY());
    }

    @ReactMethod public void read(String api, String tenant, String user, Callback result) {
        run(api, tenant, user, result, false, (store, prefix, scope) -> {
            String alias = alias(store, prefix);
            return alias == null ? null : alias.substring(prefix.length()) + "." + hex(store.getCertificate(alias).getPublicKey());
        });
    }

    private static KeyPair generate(String alias, boolean strongBox) throws GeneralSecurityException {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", STORE);
        generator.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(false)
            .setUnlockedDeviceRequired(true)
            .setIsStrongBoxBacked(strongBox).build());
        return generator.generateKeyPair();
    }

    // Never replaces a key: the app removes the old one first.
    @ReactMethod public void create(String api, String tenant, String user, String keyId, Callback result) {
        run(api, tenant, user, result, null, (store, prefix, scope) -> {
            if (!keyId.matches("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}") || alias(store, prefix) != null) return null;
            String alias = prefix + keyId;
            try {
                KeyPair pair;
                try { pair = generate(alias, true); }
                catch (StrongBoxUnavailableException none) { pair = generate(alias, false); }
                int level = KeyFactory.getInstance("EC", STORE).getKeySpec(pair.getPrivate(), KeyInfo.class).getSecurityLevel();
                if (level != KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT && level != KeyProperties.SECURITY_LEVEL_STRONGBOX)
                    throw new SecurityException();
                return hex(pair.getPublic());
            } catch (Exception denied) {
                store.deleteEntry(alias);
                throw denied;
            }
        });
    }

    @ReactMethod public void sign(String api, String tenant, String user, String input, Callback result) {
        run(api, tenant, user, result, null, (store, prefix, scope) -> {
            String alias = alias(store, prefix);
            if (alias == null) return null;
            String keyId = alias.substring(prefix.length()), publicKey = hex(store.getCertificate(alias).getPublicKey());
            String installationId = InstallationInput.installationId(scope, publicKey);
            long now = System.currentTimeMillis();
            if (!InstallationInput.caller(input, scope, installationId, keyId, now) &&
                !InstallationInput.enrollment(input, scope, installationId, keyId, publicKey, now) &&
                !InstallationInput.relay(input, installationId, keyId)) return null;
            Signature signer = Signature.getInstance("SHA256withECDSA");
            signer.initSign((PrivateKey)store.getKey(alias, null));
            signer.update(input.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(Es256.raw(signer.sign()), Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE);
        });
    }

    // true: no key is left.
    @ReactMethod public void remove(String api, String tenant, String user, Callback result) {
        run(api, tenant, user, result, false, (store, prefix, scope) -> {
            for (String alias = alias(store, prefix); alias != null; alias = alias(store, prefix)) store.deleteEntry(alias);
            return true;
        });
    }

    @Override public void invalidate() {
        queue.shutdown();
        super.invalidate();
    }
}
