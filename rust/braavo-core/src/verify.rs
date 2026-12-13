//! Ed25519 signature verification (RFC 8032), strict mode.
//!
//! The relay contract carries no signatures today; this slice is the foundation for
//! end-to-end encrypted / signed approvals.

use ed25519_dalek::{Signature, VerifyingKey};
use std::fmt;

/// Why a signature was not accepted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VerifyError {
    /// The public key bytes are not a valid curve point.
    InvalidPublicKey,
    /// The signature does not verify (also: non-canonical S, small-order key).
    InvalidSignature,
}

impl fmt::Display for VerifyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VerifyError::InvalidPublicKey => f.write_str("invalid public key"),
            VerifyError::InvalidSignature => f.write_str("invalid signature"),
        }
    }
}

impl std::error::Error for VerifyError {}

/// Verify `sig` over `msg` with `public_key` using `verify_strict`
/// (rejects non-canonical `S` and small-order public keys).
pub fn verify(public_key: &[u8; 32], msg: &[u8], sig: &[u8; 64]) -> Result<(), VerifyError> {
    let key = VerifyingKey::from_bytes(public_key).map_err(|_| VerifyError::InvalidPublicKey)?;
    let signature = Signature::from_bytes(sig);
    key.verify_strict(msg, &signature)
        .map_err(|_| VerifyError::InvalidSignature)
}
