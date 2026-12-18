package com.braavolabs.phonekey;

import java.util.Arrays;

// Synthetic DER integers only. No Android runtime or cryptographic operations.
public final class Es256Test {
    private static void reject(byte[] input) {
        try { Es256.raw(input); throw new AssertionError(); }
        catch (IllegalArgumentException expected) { }
    }

    public static void main(String[] args) {
        byte[] valid = {48, 7, 2, 1, 1, 2, 2, 0, -128};
        byte[] expected = new byte[64];
        expected[31] = 1;
        expected[63] = -128;
        if (!Arrays.equals(expected, Es256.raw(valid))) throw new AssertionError();
        for (int i = 0; i < valid.length; i++) reject(Arrays.copyOf(valid, i));
        reject(new byte[]{48, 6, 2, 1, 0, 2, 1, 1});
        reject(new byte[]{48, 6, 2, 1, -1, 2, 1, 1});
        reject(new byte[]{48, 7, 2, 1, 1, 2, 2, 0, 1});
        reject(new byte[]{48, 7, 2, 1, 1, 2, 1, 1, 1});
        byte[] full = new byte[72];
        full[0] = 48;
        full[1] = 70;
        full[2] = full[37] = 2;
        full[3] = full[38] = 33;
        full[5] = full[40] = -1;
        if (Es256.raw(full)[32] != -1) throw new AssertionError();
        full[4] = 1;
        reject(full);
    }
}
