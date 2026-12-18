package com.braavolabs.phonekey;

final class Es256 {
    // Android emits DER. The pairing contract uses fixed-width P1363 r || s.
    static byte[] raw(byte[] der) {
        if (der.length < 8 || der.length > 72 || der[0] != 48 || der[1] != der.length - 2)
            throw new IllegalArgumentException();
        byte[] output = new byte[64];
        int at = 2;
        for (int end : new int[]{32, 64}) {
            if (at + 2 > der.length || der[at++] != 2) throw new IllegalArgumentException();
            int n = der[at++];
            if (n < 1 || n > 33 || at + n > der.length || der[at] < 0) throw new IllegalArgumentException();
            if (der[at] == 0) {
                if (n == 1 || der[at + 1] >= 0) throw new IllegalArgumentException();
                at++;
                n--;
            }
            if (n > 32) throw new IllegalArgumentException();
            System.arraycopy(der, at, output, end - n, n);
            at += n;
        }
        if (at != der.length) throw new IllegalArgumentException();
        return output;
    }
}
