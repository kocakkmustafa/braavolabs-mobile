package com.braavolabs.phonekey;

import android.security.keystore.*;
import com.facebook.react.bridge.Callback;
import com.facebook.react.bridge.ReactApplicationContext;
import java.io.*;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.Certificate;
import java.security.interfaces.ECPublicKey;
import java.security.spec.*;
import java.util.*;
import java.util.concurrent.*;

// The real InstallationKey on a plain JVM with an AndroidKeyStore made here in memory (software keys).
// It proves the operations and their refusals, not a real Keystore or StrongBox.
public final class InstallationKeyTest {
    static final Map<String, KeyPair> KEYS = new LinkedHashMap<>();
    static final List<KeyGenParameterSpec> MADE = new ArrayList<>();
    static boolean strongBox;
    static int level = KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT;

    public static final class Fake extends Provider {
        public Fake() {
            super("AndroidKeyStore", "1", "test");
            put("KeyStore.AndroidKeyStore", Store.class.getName());
            put("KeyPairGenerator.EC", Generator.class.getName());
            put("KeyFactory.EC", Factory.class.getName());
        }
    }

    public static final class Generator extends KeyPairGeneratorSpi {
        private KeyGenParameterSpec spec;
        @Override public void initialize(int size, SecureRandom random) {}
        @Override public void initialize(AlgorithmParameterSpec params, SecureRandom random) { spec = (KeyGenParameterSpec)params; }
        @Override public KeyPair generateKeyPair() {
            MADE.add(spec);
            if (spec.strongBox && !strongBox) throw new StrongBoxUnavailableException();
            try {
                KeyPairGenerator software = KeyPairGenerator.getInstance("EC", "SunEC");
                software.initialize(new ECGenParameterSpec("secp256r1"));
                KeyPair pair = software.generateKeyPair();
                KEYS.put(spec.alias, pair);
                return pair;
            } catch (GeneralSecurityException e) { throw new ProviderException(e); }
        }
    }

    public static final class Factory extends KeyFactorySpi {
        @Override protected PublicKey engineGeneratePublic(KeySpec spec) { return null; }
        @Override protected PrivateKey engineGeneratePrivate(KeySpec spec) { return null; }
        @Override protected Key engineTranslateKey(Key key) { return key; }
        @Override protected <T extends KeySpec> T engineGetKeySpec(Key key, Class<T> kind) {
            return kind.cast(new KeyInfo() { @Override public int getSecurityLevel() { return level; } });
        }
    }

    public static final class Store extends KeyStoreSpi {
        @Override public Key engineGetKey(String alias, char[] password) { return KEYS.get(alias).getPrivate(); }
        @Override public Certificate engineGetCertificate(String alias) {
            return new Certificate("test") {
                @Override public byte[] getEncoded() { return new byte[0]; }
                @Override public void verify(PublicKey key) {}
                @Override public void verify(PublicKey key, String provider) {}
                @Override public String toString() { return "test"; }
                @Override public PublicKey getPublicKey() { return KEYS.get(alias).getPublic(); }
            };
        }
        @Override public Enumeration<String> engineAliases() { return Collections.enumeration(new ArrayList<>(KEYS.keySet())); }
        @Override public void engineDeleteEntry(String alias) { KEYS.remove(alias); }
        @Override public boolean engineContainsAlias(String alias) { return KEYS.containsKey(alias); }
        @Override public int engineSize() { return KEYS.size(); }
        @Override public Certificate[] engineGetCertificateChain(String alias) { return null; }
        @Override public Date engineGetCreationDate(String alias) { return null; }
        @Override public void engineSetKeyEntry(String alias, Key key, char[] password, Certificate[] chain) {}
        @Override public void engineSetKeyEntry(String alias, byte[] key, Certificate[] chain) {}
        @Override public void engineSetCertificateEntry(String alias, Certificate cert) {}
        @Override public boolean engineIsKeyEntry(String alias) { return true; }
        @Override public boolean engineIsCertificateEntry(String alias) { return false; }
        @Override public String engineGetCertificateAlias(Certificate cert) { return null; }
        @Override public void engineStore(OutputStream stream, char[] password) {}
        @Override public void engineLoad(InputStream stream, char[] password) {}
    }

    private interface Ask { void of(Callback result); }
    private static Object ask(Ask ask) throws Exception {
        CompletableFuture<Object[]> answer = new CompletableFuture<>();
        ask.of(answer::complete);
        Object[] args = answer.get(20, TimeUnit.SECONDS);
        check(args.length == 1, "one answer");
        return args[0];
    }

    private static boolean verifies(String input, String signature, PublicKey key) throws Exception {
        Signature check = Signature.getInstance("SHA256withECDSAinP1363Format");
        check.initVerify(key);
        check.update(input.getBytes(StandardCharsets.UTF_8));
        return check.verify(java.util.Base64.getUrlDecoder().decode(signature));
    }

    private static void check(boolean condition, String what) { if (!condition) throw new AssertionError(what); }

    public static void main(String[] args) throws Exception {
        Security.addProvider(new Fake());
        String api = "https://api.example.test/api/v1", kid = UUID.randomUUID().toString();
        InstallationKey phone = new InstallationKey(new ReactApplicationContext());

        check(ask(r -> phone.read(api, "t1", "u1", r)) == null, "nothing at first");
        check(Boolean.FALSE.equals(ask(r -> phone.read("ftp://x", "t1", "u1", r))), "an address that is none");
        check(ask(r -> phone.create(api, "t1", "u1", "no", r)) == null && MADE.isEmpty(), "a key id that is none");

        String pub = (String)ask(r -> phone.create(api, "t1", "u1", kid, r));
        check(pub.matches("04[0-9a-f]{128}"), "public half");
        check(MADE.size() == 2 && MADE.get(0).strongBox && !MADE.get(1).strongBox, "StrongBox first, then without");
        check(!MADE.get(1).authentication && MADE.get(1).unlocked, "no fingerprint, only unlocked");
        check((kid + "." + pub).equals(ask(r -> phone.read(api, "t1", "u1", r))), "read");
        check(ask(r -> phone.create(api, "t1", "u1", UUID.randomUUID().toString(), r)) == null && KEYS.size() == 1, "never replaced");
        check(ask(r -> phone.read(api, "t1", "u2", r)) == null && ask(r -> phone.read(api + "/x", "t1", "u1", r)) == null, "one per account and address");

        String id = InstallationInput.installationId("\"t1\",\"u1\"", pub), device = "c".repeat(32);
        PublicKey key = KEYS.values().iterator().next().getPublic();
        String call = "[\"braavo.caller\",1,\"ES256\",\"POST /runs\",\"t1\",\"u1\",\"phone\",\"" + id + "\",\"" + kid + "\",\"" + UUID.randomUUID() + "\","
            + System.currentTimeMillis() + ",\"" + "0a".repeat(32) + "\"]";
        String enroll = "[\"braavo.phone-installation\",1,\"ES256\",\"t1\",\"u1\",\"phone:" + device + "\",\"key:" + device + "\",\"" + id + "\",\"" + kid
            + "\",\"" + pub + "\"," + System.currentTimeMillis() + "]";
        String join = "braavo.relay.agreement.v1\nphone." + id + "." + kid + "\n" + "A".repeat(43) + "\nsess_" + UUID.randomUUID() + "\n30900000";
        for (String input : new String[] { call, enroll, join }) {
            String signature = (String)ask(r -> phone.sign(api, "t1", "u1", input, r));
            check(signature.matches("[A-Za-z0-9_-]{86}") && verifies(input, signature, key), "signs " + input);
        }
        for (String input : new String[] { "", "[]", call.replace("\"phone\"", "\"executor\""), call.replace("/runs", "/auth/logout"),
            enroll.replace("phone-installation", "signed-approval"), enroll.replace(pub, "04" + "ab".repeat(64)),
            join.replace("." + kid, "." + UUID.randomUUID()), join.replace(id, kid), join.replace("phone.", "device.") })
            check(ask(r -> phone.sign(api, "t1", "u1", input, r)) == null, "refuses " + input);
        check(ask(r -> phone.sign(api, "t1", "u2", call, r)) == null, "another account");
        check(ask(r -> phone.sign(api, "t1", "u2", join, r)) == null, "another account's sealed session");

        check(Boolean.TRUE.equals(ask(r -> phone.remove(api, "t1", "u2", r))) && KEYS.size() == 1, "removes only its own");
        check(Boolean.TRUE.equals(ask(r -> phone.remove(api, "t1", "u1", r))) && KEYS.isEmpty(), "removed");
        check(ask(r -> phone.sign(api, "t1", "u1", call, r)) == null, "signs nothing after that");

        strongBox = true;
        MADE.clear();
        check(ask(r -> phone.create(api, "t1", "u1", kid, r)) != null && MADE.size() == 1, "StrongBox where there is one");
        ask(r -> phone.remove(api, "t1", "u1", r));
        level = 0;
        check(ask(r -> phone.create(api, "t1", "u1", kid, r)) == null && KEYS.isEmpty(), "a software key is refused and removed");
        phone.invalidate();
        System.out.println("InstallationKeyTest passed");
    }
}
