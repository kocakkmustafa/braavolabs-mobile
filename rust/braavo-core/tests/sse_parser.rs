use braavo_core::frame::{SseError, SseFrame, SseParser, MAX_FRAME_BYTES};

fn frames(input: &str) -> Vec<SseFrame> {
    SseParser::new().feed(input.as_bytes()).expect("parse")
}

#[test]
fn parses_id_event_and_data() {
    let got = frames("id: 7\nevent: message\ndata: {\"a\":1}\n\n");
    assert_eq!(
        got,
        vec![SseFrame {
            id: Some("7".into()),
            event: Some("message".into()),
            data: "{\"a\":1}".into()
        }]
    );
}

#[test]
fn joins_multiline_data_and_keeps_extra_spaces() {
    let got = frames("data: one\ndata:  two\ndata:\n\n");
    assert_eq!(got[0].data, "one\n two\n");
}

#[test]
fn ignores_comments_unknown_fields_and_data_less_frames() {
    let got = frames(": keepalive 123\n\nretry: 5\nfoo: bar\n\nid: 3\ndata: x\n\n");
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].id.as_deref(), Some("3"));
}

#[test]
fn handles_crlf_and_cr_line_ends() {
    let got = frames("id: 1\r\ndata: a\r\n\r\nid: 2\rdata: b\r\r: end\n");
    assert_eq!(
        got.iter().map(|f| f.data.as_str()).collect::<Vec<_>>(),
        ["a", "b"]
    );
}

#[test]
fn frames_split_across_chunks_arrive_once() {
    let wire = "id: 1\ndata: héllo\n\nid: 2\r\ndata: w\r\n\r\n";
    let bytes = wire.as_bytes();
    for cut in 1..bytes.len() {
        let mut p = SseParser::new();
        let mut got = p.feed(&bytes[..cut]).unwrap();
        got.extend(p.feed(&bytes[cut..]).unwrap());
        assert_eq!(got.len(), 2, "cut {cut}");
        assert_eq!(got[0].data, "héllo");
        assert_eq!(got[1].id.as_deref(), Some("2"));
    }
}

#[test]
fn id_does_not_leak_into_next_frame() {
    let got = frames("id: 1\ndata: a\n\ndata: b\n\n");
    assert_eq!(got[1].id, None);
}

#[test]
fn strips_leading_bom() {
    let got = frames("\u{feff}id: 1\ndata: a\n\n");
    assert_eq!(got[0].id.as_deref(), Some("1"));
}

#[test]
fn frame_at_the_limit_is_accepted_and_over_is_refused() {
    // "data: " + payload + "\n" per line, then the blank line (1 byte).
    let ok_payload = "x".repeat(MAX_FRAME_BYTES - "data: ".len() - 1 - 1);
    let mut p = SseParser::new();
    let got = p
        .feed(format!("data: {ok_payload}\n\n").as_bytes())
        .unwrap();
    assert_eq!(got.len(), 1);

    let too_big = "x".repeat(MAX_FRAME_BYTES);
    let mut p = SseParser::new();
    assert_eq!(
        p.feed(format!("data: {too_big}\n\n").as_bytes()),
        Err(SseError::FrameTooLarge)
    );
}

#[test]
fn unterminated_oversize_line_is_refused_without_a_newline() {
    let mut p = SseParser::new();
    assert_eq!(p.feed("data: ".as_bytes()).unwrap().len(), 0);
    assert_eq!(
        p.feed("x".repeat(MAX_FRAME_BYTES).as_bytes()),
        Err(SseError::FrameTooLarge)
    );
}

#[test]
fn invalid_utf8_is_refused() {
    let mut p = SseParser::new();
    assert_eq!(p.feed(b"data: \xff\xfe\n\n"), Err(SseError::InvalidUtf8));
}
