use braavo_core::verify::{verify, VerifyError};
use serde_json::Value;

fn hex(s: &str) -> Vec<u8> {
    assert!(s.len() % 2 == 0, "odd hex length");
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex"))
        .collect()
}

struct Case {
    name: String,
    public_key: [u8; 32],
    message: Vec<u8>,
    signature: [u8; 64],
}

fn cases() -> Vec<Case> {
    let raw = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/vectors/ed25519-rfc8032.json"
    ))
    .expect("read vectors");
    let doc: Value = serde_json::from_str(&raw).expect("parse vectors");
    doc["vectors"]
        .as_array()
        .expect("vectors array")
        .iter()
        .map(|v| Case {
            name: v["name"].as_str().unwrap().to_owned(),
            public_key: hex(v["publicKey"].as_str().unwrap()).try_into().unwrap(),
            message: hex(v["message"].as_str().unwrap()),
            signature: hex(v["signature"].as_str().unwrap()).try_into().unwrap(),
        })
        .collect()
}

#[test]
fn rfc8032_vectors_verify() {
    let cases = cases();
    let names: Vec<&str> = cases.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["1", "2", "3", "1024", "SHA(abc)"]);
    assert_eq!(cases[3].message.len(), 1023);
    for c in &cases {
        assert_eq!(
            verify(&c.public_key, &c.message, &c.signature),
            Ok(()),
            "TEST {}",
            c.name
        );
    }
}

#[test]
fn flipped_message_bit_is_rejected() {
    for c in cases().iter().filter(|c| !c.message.is_empty()) {
        let mut msg = c.message.clone();
        msg[0] ^= 1;
        assert_eq!(
            verify(&c.public_key, &msg, &c.signature),
            Err(VerifyError::InvalidSignature),
            "TEST {}",
            c.name
        );
    }
}

#[test]
fn appended_message_byte_is_rejected() {
    for c in &cases() {
        let mut msg = c.message.clone();
        msg.push(0);
        assert_eq!(
            verify(&c.public_key, &msg, &c.signature),
            Err(VerifyError::InvalidSignature),
            "TEST {}",
            c.name
        );
    }
}

#[test]
fn flipped_signature_bit_is_rejected() {
    for c in &cases() {
        for byte in [0usize, 31, 40] {
            let mut sig = c.signature;
            sig[byte] ^= 1;
            assert!(
                verify(&c.public_key, &c.message, &sig).is_err(),
                "TEST {} byte {byte}",
                c.name
            );
        }
    }
}

#[test]
fn wrong_public_key_is_rejected() {
    let cases = cases();
    for (i, c) in cases.iter().enumerate() {
        let other = &cases[(i + 1) % cases.len()];
        assert_eq!(
            verify(&other.public_key, &c.message, &c.signature),
            Err(VerifyError::InvalidSignature),
            "TEST {}",
            c.name
        );
    }
}

#[test]
fn non_canonical_s_is_rejected() {
    // S' = S + L is the same point equation but not a canonical scalar.
    const L: [u8; 32] = [
        0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde,
        0x14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10,
    ];
    let c = &cases()[0];
    let mut sig = c.signature;
    let mut carry = 0u16;
    for i in 0..32 {
        let sum = u16::from(sig[32 + i]) + u16::from(L[i]) + carry;
        sig[32 + i] = (sum & 0xff) as u8;
        carry = sum >> 8;
    }
    assert_eq!(carry, 0);
    assert_ne!(sig, c.signature);
    assert_eq!(
        verify(&c.public_key, &c.message, &sig),
        Err(VerifyError::InvalidSignature)
    );
}

#[test]
fn small_order_public_key_is_rejected() {
    // The identity point as public key and R = identity, S = 0 satisfies the plain
    // verification equation for any message; verify_strict must refuse it.
    let mut identity = [0u8; 32];
    identity[0] = 1;
    let mut sig = [0u8; 64];
    sig[0] = 1;
    assert_eq!(
        verify(&identity, b"any message", &sig),
        Err(VerifyError::InvalidSignature)
    );
}

#[test]
fn invalid_public_key_encoding_is_reported() {
    // y = 2 does not decompress to a curve point.
    let mut key = [0u8; 32];
    key[0] = 2;
    let c = &cases()[0];
    let err = verify(&key, &c.message, &c.signature).unwrap_err();
    assert!(matches!(
        err,
        VerifyError::InvalidPublicKey | VerifyError::InvalidSignature
    ));
}
