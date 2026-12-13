use braavo_core::frame::{
    is_strict_datetime, js_trim, Contract, Decoded, FrameError, SseFrame, StreamKind,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/vectors");

fn load() -> (Vec<u8>, Value) {
    let bytes = std::fs::read(format!("{DIR}/relay-contract.json")).expect("read vectors");
    let doc = serde_json::from_slice(&bytes).expect("parse vectors");
    (bytes, doc)
}

fn contract() -> (Contract, Value) {
    let (_, doc) = load();
    (Contract::from_document(&doc).expect("constants"), doc)
}

#[test]
fn vector_copy_matches_its_sha256_sidecar() {
    let (bytes, _) = load();
    let sidecar =
        std::fs::read_to_string(format!("{DIR}/relay-contract.json.sha256")).expect("sidecar");
    let want = sidecar.split_whitespace().next().expect("hash");
    let got: String = Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(
        got, want,
        "vector copy differs from the platform file: re-copy both files"
    );
}

fn replay(
    section: &str,
    check: impl Fn(&Contract, &Value) -> Result<Value, braavo_core::frame::Invalid>,
) -> usize {
    let (contract, doc) = contract();
    let rows = doc[section]
        .as_array()
        .unwrap_or_else(|| panic!("section {section}"));
    let mut failures = Vec::new();
    let mut visited = 0usize;
    for row in rows {
        visited += 1;
        let name = row["name"].as_str().unwrap_or("?");
        let got = check(&contract, &row["input"]);
        match row["expect"].as_str().unwrap() {
            "valid" => match got {
                Ok(v) if v == row["output"] => {}
                Ok(v) => failures.push(format!("{name}: output differs: {v}")),
                Err(e) => failures.push(format!("{name}: rejected: {e}")),
            },
            "invalid" => {
                if got.is_ok() {
                    failures.push(format!("{name}: accepted"));
                }
            }
            other => panic!("unknown expect {other}"),
        }
    }
    assert!(
        failures.is_empty(),
        "{section}: {} failing rows:\n{}",
        failures.len(),
        failures.join("\n")
    );
    // Every row in the file must have been visited, not just counted.
    assert_eq!(visited, rows.len(), "{section}: rows skipped");
    visited
}

#[test]
fn session_event_vectors() {
    assert_eq!(
        replay("sessionEvents", |c, i| c.validate_session_event(i)),
        65
    );
}

#[test]
fn command_vectors() {
    assert_eq!(replay("commands", |c, i| c.validate_command(i)), 10);
}

#[test]
fn limits_come_from_the_vector_file() {
    let (c, doc) = contract();
    let l = &doc["constants"]["limits"];
    assert_eq!(c.max_text_len as u64, l["maxTextLen"].as_u64().unwrap());
    assert_eq!(
        c.max_output_b64_len as u64,
        l["maxOutputB64Len"].as_u64().unwrap()
    );
    // Boundary rows for the huge output limit are derived, not stored.
    let at = "A".repeat(c.max_output_b64_len);
    assert!(c
        .validate_session_event(&json!({"type": "output", "textB64": at}))
        .is_ok());
    let over = "A".repeat(c.max_output_b64_len + 1);
    assert!(c
        .validate_session_event(&json!({"type": "output", "textB64": over}))
        .is_err());
}

#[test]
fn js_trim_set_excludes_zero_width_space() {
    assert_eq!(js_trim("\u{a0}\u{feff}\u{2028} x \u{3000}"), "x");
    assert_eq!(js_trim("\u{200b}x\u{200b}"), "\u{200b}x\u{200b}");
    assert_eq!(js_trim("\u{85}x"), "\u{85}x");
}

#[test]
fn lengths_count_code_points() {
    let (c, _) = contract();
    let at = "😀".repeat(c.max_action_kind_len);
    let ev = |kind: &str| json!({"type": "approval-request", "actionId": "a", "kind": kind, "dialogText": "d"});
    assert!(c.validate_session_event(&ev(&at)).is_ok());
    assert!(c.validate_session_event(&ev(&format!("{at}😀"))).is_err());
}

#[test]
fn strict_datetime_rules() {
    assert!(is_strict_datetime("2026-12-13T10:00:00Z"));
    assert!(is_strict_datetime("2024-02-29T23:59:59.123Z"));
    for bad in [
        "2026-12-13T10:00Z",
        "2026-12-13t10:00:00Z",
        "2026-12-13T10:00:00z",
        "2026-12-13T10:00:00+00:00",
        "2026-02-29T10:00:00Z",
        "2026-12-13T24:00:00Z",
        "2026-12-13T10:00:00.Z",
        "2026-12-13 10:00:00Z",
    ] {
        assert!(!is_strict_datetime(bad), "{bad}");
    }
}

fn frame(id: Option<&str>, data: &Value) -> SseFrame {
    SseFrame {
        id: id.map(str::to_owned),
        event: None,
        data: data.to_string(),
    }
}

#[test]
fn frame_envelope_checks() {
    let (c, _) = contract();
    let msg = json!({"sessionId": "s1", "seq": 5, "ts": "2026-12-13T10:00:00Z", "type": "status", "state": "idle", "extra": 1});
    match c
        .decode_frame(StreamKind::Events, &frame(Some("5"), &msg), "s1")
        .unwrap()
    {
        Decoded::Message(e) => {
            assert_eq!((e.seq, e.session_id.as_str()), (5, "s1"));
            assert_eq!(e.body, json!({"type": "status", "state": "idle"}));
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(
        c.decode_frame(StreamKind::Events, &frame(Some("6"), &msg), "s1"),
        Err(FrameError::IdSeqMismatch)
    );
    assert_eq!(
        c.decode_frame(StreamKind::Events, &frame(None, &msg), "s1"),
        Err(FrameError::IdSeqMismatch)
    );
    assert_eq!(
        c.decode_frame(StreamKind::Events, &frame(Some("5"), &msg), "other"),
        Err(FrameError::SessionMismatch)
    );

    let mut bad_ts = msg.clone();
    bad_ts["ts"] = json!("2026-12-13T10:00Z");
    assert_eq!(
        c.decode_frame(StreamKind::Events, &frame(Some("5"), &bad_ts), "s1"),
        Err(FrameError::BadTimestamp)
    );

    let mut bad_seq = msg.clone();
    bad_seq["seq"] = json!(-1);
    assert_eq!(
        c.decode_frame(StreamKind::Events, &frame(Some("-1"), &bad_seq), "s1"),
        Err(FrameError::BadSeq)
    );

    let mut bad_body = msg.clone();
    bad_body["state"] = json!("paused");
    assert!(matches!(
        c.decode_frame(StreamKind::Events, &frame(Some("5"), &bad_body), "s1"),
        Err(FrameError::Invalid(_))
    ));

    let cmd = json!({"sessionId": "s1", "seq": 1, "ts": "2026-12-13T10:00:00Z", "type": "kill"});
    assert!(matches!(
        c.decode_frame(StreamKind::Commands, &frame(Some("1"), &cmd), "s1"),
        Ok(Decoded::Message(_))
    ));

    let done = SseFrame {
        id: None,
        event: Some("done".into()),
        data: "{}".into(),
    };
    assert_eq!(
        c.decode_frame(StreamKind::Events, &done, "s1"),
        Ok(Decoded::Done)
    );
    let weird = SseFrame {
        id: None,
        event: Some("x".into()),
        data: "{}".into(),
    };
    assert!(matches!(
        c.decode_frame(StreamKind::Events, &weird, "s1"),
        Err(FrameError::UnknownEventName(_))
    ));
}

#[test]
fn id_must_be_the_canonical_decimal_of_seq() {
    let (c, _) = contract();
    let msg = json!({"sessionId": "s1", "seq": 5, "ts": "2026-12-13T10:00:00Z", "type": "kill"});
    for id in ["05", " 5", "+5", "5.0", "5 ", "0x5", "", "five"] {
        assert_eq!(
            c.decode_frame(StreamKind::Commands, &frame(Some(id), &msg), "s1"),
            Err(FrameError::IdSeqMismatch),
            "id {id:?}"
        );
    }
    assert!(c
        .decode_frame(StreamKind::Commands, &frame(Some("5"), &msg), "s1")
        .is_ok());
}

#[test]
fn datetime_rejects_month_and_day_out_of_range() {
    for bad in [
        "2026-00-13T10:00:00Z",
        "2026-13-13T10:00:00Z",
        "2026-12-00T10:00:00Z",
        "2026-12-32T10:00:00Z",
        "2026-04-31T10:00:00Z",
    ] {
        assert!(!is_strict_datetime(bad), "{bad}");
    }
}

#[test]
fn steer_strips_unknown_fields() {
    let (c, _) = contract();
    let out = c
        .validate_command(&json!({"type": "steer", "message": " hi ", "extra": {"a": 1}}))
        .unwrap();
    assert_eq!(out, json!({"type": "steer", "message": "hi"}));
}
