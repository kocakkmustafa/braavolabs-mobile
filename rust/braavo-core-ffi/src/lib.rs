//! UniFFI wrapper: exposes frame validation and ed25519 verification to Swift/Kotlin/JS.
//! Everything crosses the boundary as strings/bytes; JSON in, JSON out.

use braavo_core::frame::{Contract, Decoded, SseParser, StreamKind};
use serde_json::Value;
use std::fmt;

uniffi::setup_scaffolding!();

/// Errors crossing the bridge.
#[derive(Debug, uniffi::Error)]
pub enum BridgeError {
    /// The caller passed something unusable (bad JSON, wrong key length, unknown stream).
    BadInput { message: String },
    /// The data was well-formed but the contract refused it.
    Rejected { message: String },
}

impl fmt::Display for BridgeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BridgeError::BadInput { message } => write!(f, "bad input: {message}"),
            BridgeError::Rejected { message } => write!(f, "rejected: {message}"),
        }
    }
}

impl std::error::Error for BridgeError {}

fn bad(message: impl ToString) -> BridgeError {
    BridgeError::BadInput {
        message: message.to_string(),
    }
}

fn contract_of(doc: &str) -> Result<(Contract, Value), BridgeError> {
    let doc: Value = serde_json::from_str(doc).map_err(bad)?;
    Ok((Contract::from_document(&doc).map_err(bad)?, doc))
}

/// Result of replaying the contract vectors.
#[derive(Debug, uniffi::Record)]
pub struct VectorReport {
    pub total: u32,
    pub passed: u32,
    pub failed_names: Vec<String>,
}

/// Replay `sessionEvents` and `commands` of the vector document.
#[uniffi::export]
pub fn verify_vectors(contract_json: String) -> Result<VectorReport, BridgeError> {
    let (contract, doc) = contract_of(&contract_json)?;
    let mut report = VectorReport {
        total: 0,
        passed: 0,
        failed_names: Vec::new(),
    };
    for (section, is_event) in [("sessionEvents", true), ("commands", false)] {
        let rows = doc[section]
            .as_array()
            .ok_or_else(|| bad(format!("missing {section}")))?;
        for row in rows {
            report.total += 1;
            let got = if is_event {
                contract.validate_session_event(&row["input"])
            } else {
                contract.validate_command(&row["input"])
            };
            let ok = match row["expect"].as_str() {
                Some("valid") => got.as_ref().is_ok_and(|v| *v == row["output"]),
                Some("invalid") => got.is_err(),
                _ => false,
            };
            if ok {
                report.passed += 1;
            } else {
                report.failed_names.push(format!(
                    "{section}: {}",
                    row["name"].as_str().unwrap_or("?")
                ));
            }
        }
    }
    Ok(report)
}

/// Feed SSE bytes (`stream` is `"events"` or `"commands"`); returns one JSON string per
/// validated message (`{"seq":..,"ts":..,"body":..}`). A frame that fails validation fails the call.
#[uniffi::export]
pub fn frame_decode(
    contract_json: String,
    stream: String,
    session_id: String,
    wire: Vec<u8>,
) -> Result<Vec<String>, BridgeError> {
    let (contract, _) = contract_of(&contract_json)?;
    let kind = match stream.as_str() {
        "events" => StreamKind::Events,
        "commands" => StreamKind::Commands,
        other => return Err(bad(format!("unknown stream {other}"))),
    };
    let frames = SseParser::new()
        .feed(&wire)
        .map_err(|e| BridgeError::Rejected {
            message: e.to_string(),
        })?;
    let mut out = Vec::new();
    for frame in &frames {
        match contract
            .decode_frame(kind, frame, &session_id)
            .map_err(|e| BridgeError::Rejected {
                message: e.to_string(),
            })? {
            Decoded::Done => {}
            Decoded::Message(e) => {
                out.push(serde_json::json!({"seq": e.seq, "ts": e.ts, "body": e.body}).to_string());
            }
        }
    }
    Ok(out)
}

/// ed25519 `verify_strict`; true when the signature is valid.
#[uniffi::export]
pub fn verify_ed25519(
    public_key: Vec<u8>,
    message: Vec<u8>,
    signature: Vec<u8>,
) -> Result<bool, BridgeError> {
    let key: [u8; 32] = public_key
        .try_into()
        .map_err(|_| bad("public key must be 32 bytes"))?;
    let sig: [u8; 64] = signature
        .try_into()
        .map_err(|_| bad("signature must be 64 bytes"))?;
    Ok(braavo_core::verify::verify(&key, &message, &sig).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> String {
        std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../braavo-core/vectors/relay-contract.json"
        ))
        .unwrap()
    }

    #[test]
    fn vectors_replay_through_the_wrapper() {
        let r = verify_vectors(doc()).unwrap();
        assert_eq!((r.total, r.passed), (75, 75), "{:?}", r.failed_names);
    }

    #[test]
    fn frame_decode_returns_validated_messages() {
        let wire = b"id: 1\ndata: {\"sessionId\":\"s\",\"seq\":1,\"ts\":\"2026-12-13T10:00:00Z\",\"type\":\"status\",\"state\":\"idle\"}\n\nevent: done\ndata: {}\n\n";
        let out = frame_decode(doc(), "events".into(), "s".into(), wire.to_vec()).unwrap();
        assert_eq!(out.len(), 1);
        assert!(out[0].contains("\"state\":\"idle\""));
        assert!(frame_decode(doc(), "events".into(), "other".into(), wire.to_vec()).is_err());
    }

    #[test]
    fn verify_wrapper_checks_lengths_and_signature() {
        assert!(verify_ed25519(vec![0; 31], vec![], vec![0; 64]).is_err());
        assert_eq!(
            verify_ed25519(vec![1; 32], vec![], vec![0; 64]).ok(),
            Some(false)
        );
    }
}
