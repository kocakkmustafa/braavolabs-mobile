//! Relay framing: an incremental SSE frame parser and the relay contract validators
//! (session events and control commands).
//!
//! Semantics follow `vectors/relay-contract.json`:
//! * string lengths count Unicode code points;
//! * `trim` strips the JavaScript whitespace set (not U+200B);
//! * unknown object fields are stripped, `null` is not "absent";
//! * `datetime` is strict (seconds required, upper-case `T` and `Z`, only `Z`);
//! * integers must be JavaScript safe integers.
//!
//! Limits are read from the contract's `constants` section, never hard-coded.

use serde_json::{Map, Value};
use std::fmt;

/// Largest accepted SSE frame (bytes, all lines of one frame together).
pub const MAX_FRAME_BYTES: usize = 256 * 1024;

/// Largest integer JavaScript represents exactly (2^53 - 1).
pub const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

// ─── SSE parser ─────────────────────────────────────────────────────────────

/// One dispatched SSE frame. `id` is per frame (not carried over from earlier frames).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SseFrame {
    pub id: Option<String>,
    pub event: Option<String>,
    pub data: String,
}

/// SSE parsing failure. After an error the parser state is reset.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SseError {
    /// A single frame grew past [`MAX_FRAME_BYTES`].
    FrameTooLarge,
    /// A line was not valid UTF-8.
    InvalidUtf8,
}

impl fmt::Display for SseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SseError::FrameTooLarge => f.write_str("sse frame too large"),
            SseError::InvalidUtf8 => f.write_str("sse line is not valid utf-8"),
        }
    }
}

impl std::error::Error for SseError {}

/// Incremental SSE parser: feed byte chunks, get complete frames back.
/// Line ends are `\n`, `\r\n` or `\r`; `:` lines are comments; one space after the
/// colon is dropped; several `data:` lines join with `\n`; a frame without any
/// `data:` line is not dispatched.
#[derive(Debug, Default)]
pub struct SseParser {
    buf: Vec<u8>,
    started: bool,
    id: Option<String>,
    event: Option<String>,
    data: Option<String>,
    frame_bytes: usize,
}

impl SseParser {
    pub fn new() -> Self {
        Self::default()
    }

    fn reset(&mut self) {
        self.buf.clear();
        self.id = None;
        self.event = None;
        self.data = None;
        self.frame_bytes = 0;
    }

    /// Feed a chunk; returns the frames completed by it.
    pub fn feed(&mut self, chunk: &[u8]) -> Result<Vec<SseFrame>, SseError> {
        self.buf.extend_from_slice(chunk);
        let result = self.drain();
        if result.is_err() {
            self.reset();
        }
        result
    }

    fn drain(&mut self) -> Result<Vec<SseFrame>, SseError> {
        let mut frames = Vec::new();
        let mut pos = 0usize;
        loop {
            let rest = &self.buf[pos..];
            let Some(idx) = rest.iter().position(|&b| b == b'\n' || b == b'\r') else {
                break;
            };
            let term = rest[idx];
            let mut next = pos + idx + 1;
            if term == b'\r' {
                match self.buf.get(next) {
                    // A lone trailing CR may still be followed by LF: wait for more bytes.
                    None => break,
                    Some(b'\n') => next += 1,
                    Some(_) => {}
                }
            }
            let line = self.buf[pos..pos + idx].to_vec();
            pos = next;
            if let Some(frame) = self.line(&line)? {
                frames.push(frame);
            }
        }
        self.buf.drain(..pos);
        if self.frame_bytes + self.buf.len() > MAX_FRAME_BYTES {
            return Err(SseError::FrameTooLarge);
        }
        Ok(frames)
    }

    fn line(&mut self, raw: &[u8]) -> Result<Option<SseFrame>, SseError> {
        let mut text = std::str::from_utf8(raw).map_err(|_| SseError::InvalidUtf8)?;
        if !self.started {
            self.started = true;
            text = text.strip_prefix('\u{feff}').unwrap_or(text);
        }
        self.frame_bytes += raw.len() + 1;
        if self.frame_bytes > MAX_FRAME_BYTES {
            return Err(SseError::FrameTooLarge);
        }
        if text.is_empty() {
            let frame = self.data.take().map(|mut data| {
                data.pop(); // trailing "\n"
                SseFrame {
                    id: self.id.take(),
                    event: self.event.take(),
                    data,
                }
            });
            self.id = None;
            self.event = None;
            self.frame_bytes = 0;
            return Ok(frame);
        }
        if text.starts_with(':') {
            return Ok(None);
        }
        let (field, value) = match text.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (text, ""),
        };
        match field {
            "id" => {
                if !value.contains('\0') {
                    self.id = Some(value.to_owned());
                }
            }
            "event" => self.event = Some(value.to_owned()),
            "data" => {
                let data = self.data.get_or_insert_with(String::new);
                data.push_str(value);
                data.push('\n');
            }
            _ => {}
        }
        Ok(None)
    }
}

// ─── Contract ───────────────────────────────────────────────────────────────

/// A value that does not satisfy the contract.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invalid(pub String);

impl fmt::Display for Invalid {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "invalid: {}", self.0)
    }
}

impl std::error::Error for Invalid {}

fn bad<T>(why: &str) -> Result<T, Invalid> {
    Err(Invalid(why.to_owned()))
}

/// The contract constants the validators need, read from `constants` of the vector file.
#[derive(Debug, Clone)]
pub struct Contract {
    pub max_text_len: usize,
    pub max_output_b64_len: usize,
    pub max_action_id_len: usize,
    pub max_action_kind_len: usize,
    pub max_snapshot_agents: usize,
    pub max_snapshot_routines: usize,
    pub company_name_max: usize,
    pub agent_name_max: usize,
    pub agent_role_max: usize,
    pub model_max: usize,
    pub routine_name_max: usize,
    pub last_outcome_max: usize,
    pub runs_this_month_max: i64,
    pub session_states: Vec<String>,
    pub command_types: Vec<String>,
    pub efforts: Vec<String>,
    pub agent_statuses: Vec<String>,
    pub panel_snapshot: String,
}

fn get<'a>(v: &'a Value, path: &[&str]) -> Result<&'a Value, Invalid> {
    let mut cur = v;
    for key in path {
        cur = cur
            .get(*key)
            .ok_or_else(|| Invalid(format!("contract is missing {}", path.join("."))))?;
    }
    Ok(cur)
}

fn get_usize(v: &Value, path: &[&str]) -> Result<usize, Invalid> {
    get(v, path)?
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .ok_or_else(|| Invalid(format!("contract {} is not a size", path.join("."))))
}

fn get_strings(v: &Value, path: &[&str]) -> Result<Vec<String>, Invalid> {
    get(v, path)?
        .as_array()
        .ok_or_else(|| Invalid(format!("contract {} is not a list", path.join("."))))?
        .iter()
        .map(|s| {
            s.as_str()
                .map(str::to_owned)
                .ok_or_else(|| Invalid(format!("contract {} holds a non-string", path.join("."))))
        })
        .collect()
}

impl Contract {
    /// Read the constants from the parsed contract document (`relay-contract.json`).
    pub fn from_document(doc: &Value) -> Result<Self, Invalid> {
        let c = get(doc, &["constants"])?;
        Ok(Self {
            max_text_len: get_usize(c, &["limits", "maxTextLen"])?,
            max_output_b64_len: get_usize(c, &["limits", "maxOutputB64Len"])?,
            max_action_id_len: get_usize(c, &["limits", "maxActionIdLen"])?,
            max_action_kind_len: get_usize(c, &["limits", "maxActionKindLen"])?,
            max_snapshot_agents: get_usize(c, &["limits", "maxSnapshotAgents"])?,
            max_snapshot_routines: get_usize(c, &["limits", "maxSnapshotRoutines"])?,
            company_name_max: get_usize(c, &["snapshot", "companyNameMax"])?,
            agent_name_max: get_usize(c, &["snapshot", "agentNameMax"])?,
            agent_role_max: get_usize(c, &["snapshot", "agentRoleMax"])?,
            model_max: get_usize(c, &["snapshot", "modelMax"])?,
            routine_name_max: get_usize(c, &["snapshot", "routineNameMax"])?,
            last_outcome_max: get_usize(c, &["snapshot", "lastOutcomeMax"])?,
            runs_this_month_max: i64::try_from(get_usize(c, &["snapshot", "runsThisMonthMax"])?)
                .map_err(|_| Invalid("runsThisMonthMax out of range".into()))?,
            session_states: get_strings(c, &["sessionStates"])?,
            command_types: get_strings(c, &["commandTypes"])?,
            efforts: get_strings(c, &["snapshot", "efforts"])?,
            agent_statuses: get_strings(c, &["snapshot", "agentStatuses"])?,
            panel_snapshot: get(c, &["panelSnapshot"])?
                .as_str()
                .ok_or_else(|| Invalid("panelSnapshot is not a string".into()))?
                .to_owned(),
        })
    }
}

// ─── Primitive checks ───────────────────────────────────────────────────────

/// The JavaScript `String.prototype.trim` whitespace set (U+200B is not part of it).
fn is_js_whitespace(c: char) -> bool {
    matches!(
        c,
        '\u{9}'
            | '\u{a}'
            | '\u{b}'
            | '\u{c}'
            | '\u{d}'
            | '\u{20}'
            | '\u{a0}'
            | '\u{1680}'
            | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// Trim with the JavaScript whitespace set.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_whitespace)
}

/// `z.string().trim().min(1).max(max)`: lengths count code points, after trimming.
fn trimmed_text(v: Option<&Value>, max: usize) -> Result<Value, Invalid> {
    let s = v
        .and_then(Value::as_str)
        .map_or_else(|| bad("expected string"), Ok)?;
    let t = js_trim(s);
    let len = t.chars().count();
    if len == 0 || len > max {
        return bad("string length out of range");
    }
    Ok(Value::String(t.to_owned()))
}

/// `z.string().min(1).max(max)` (no trim).
fn raw_text(v: Option<&Value>, max: usize) -> Result<Value, Invalid> {
    let s = v
        .and_then(Value::as_str)
        .map_or_else(|| bad("expected string"), Ok)?;
    let len = s.chars().count();
    if len == 0 || len > max {
        return bad("string length out of range");
    }
    Ok(Value::String(s.to_owned()))
}

fn nullable<F>(v: Option<&Value>, f: F) -> Result<Value, Invalid>
where
    F: FnOnce(Option<&Value>) -> Result<Value, Invalid>,
{
    match v {
        None => bad("required (null is allowed, absence is not)"),
        Some(Value::Null) => Ok(Value::Null),
        other => f(other),
    }
}

/// A JavaScript safe integer in `[min, max]` (an integral float such as `3.0` counts).
fn safe_int(v: Option<&Value>, min: i64, max: i64) -> Result<Value, Invalid> {
    let n = match v {
        Some(Value::Number(n)) => n,
        _ => return bad("expected integer"),
    };
    let i = if let Some(i) = n.as_i64() {
        i
    } else if let Some(f) = n.as_f64() {
        if f.fract() != 0.0 || f.abs() > MAX_SAFE_INTEGER as f64 {
            return bad("not a safe integer");
        }
        f as i64
    } else {
        return bad("not a safe integer");
    };
    if !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&i) || i < min || i > max {
        return bad("integer out of range");
    }
    Ok(Value::from(i))
}

fn one_of(v: Option<&Value>, allowed: &[String]) -> Result<Value, Invalid> {
    match v.and_then(Value::as_str) {
        Some(s) if allowed.iter().any(|a| a == s) => Ok(Value::String(s.to_owned())),
        _ => bad("not an allowed value"),
    }
}

fn is_leap(y: u32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

/// Strict datetime: `YYYY-MM-DDTHH:MM:SS[.f+]Z`; upper-case `T`/`Z`, seconds required,
/// only the `Z` offset, and the date must exist.
pub fn is_strict_datetime(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() < 20 || b[b.len() - 1] != b'Z' {
        return false;
    }
    let digits = |r: std::ops::Range<usize>| -> Option<u32> {
        let part = b.get(r)?;
        if part.iter().all(u8::is_ascii_digit) {
            Some(part.iter().fold(0, |a, d| a * 10 + u32::from(d - b'0')))
        } else {
            None
        }
    };
    if b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return false;
    }
    let (Some(y), Some(mo), Some(d), Some(h), Some(mi), Some(sec)) = (
        digits(0..4),
        digits(5..7),
        digits(8..10),
        digits(11..13),
        digits(14..16),
        digits(17..19),
    ) else {
        return false;
    };
    let rest = &b[19..b.len() - 1];
    if !rest.is_empty()
        && !(rest[0] == b'.' && rest.len() > 1 && rest[1..].iter().all(u8::is_ascii_digit))
    {
        return false;
    }
    let dim = match mo {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
        _ => return false,
    };
    (1..=dim).contains(&d) && h < 24 && mi < 60 && sec < 60
}

fn datetime(v: Option<&Value>) -> Result<Value, Invalid> {
    match v.and_then(Value::as_str) {
        Some(s) if is_strict_datetime(s) => Ok(Value::String(s.to_owned())),
        _ => bad("not a strict datetime"),
    }
}

fn object(v: Option<&Value>) -> Result<&Map<String, Value>, Invalid> {
    match v {
        Some(Value::Object(m)) => Ok(m),
        _ => bad("expected object"),
    }
}

fn array(v: Option<&Value>, max: usize) -> Result<&Vec<Value>, Invalid> {
    match v {
        Some(Value::Array(a)) if a.len() <= max => Ok(a),
        _ => bad("expected array within bounds"),
    }
}

fn pick(out: &mut Map<String, Value>, key: &str, v: Result<Value, Invalid>) -> Result<(), Invalid> {
    out.insert(
        key.to_owned(),
        v.map_err(|e| Invalid(format!("{key}: {}", e.0)))?,
    );
    Ok(())
}

// ─── Validators ─────────────────────────────────────────────────────────────

impl Contract {
    /// Validate a session event (no envelope). On success returns the parsed form:
    /// unknown fields dropped, strings trimmed.
    pub fn validate_session_event(&self, input: &Value) -> Result<Value, Invalid> {
        let obj = object(Some(input))?;
        let ty = match obj.get("type").and_then(Value::as_str) {
            Some(t) => t,
            None => return bad("missing type"),
        };
        let mut out = Map::new();
        pick(&mut out, "type", Ok(Value::String(ty.to_owned())))?;
        match ty {
            "approval-request" => {
                pick(
                    &mut out,
                    "actionId",
                    trimmed_text(obj.get("actionId"), self.max_action_id_len),
                )?;
                pick(
                    &mut out,
                    "kind",
                    trimmed_text(obj.get("kind"), self.max_action_kind_len),
                )?;
                pick(
                    &mut out,
                    "dialogText",
                    trimmed_text(obj.get("dialogText"), self.max_text_len),
                )?;
            }
            "agent-turn" | "audit" => {
                pick(
                    &mut out,
                    "summary",
                    trimmed_text(obj.get("summary"), self.max_text_len),
                )?;
            }
            "output" => pick(
                &mut out,
                "textB64",
                raw_text(obj.get("textB64"), self.max_output_b64_len),
            )?,
            "status" => pick(
                &mut out,
                "state",
                one_of(obj.get("state"), &self.session_states),
            )?,
            t if t == self.panel_snapshot => self.panel_snapshot_fields(obj, &mut out)?,
            _ => return bad("unknown event type"),
        }
        Ok(Value::Object(out))
    }

    fn panel_snapshot_fields(
        &self,
        obj: &Map<String, Value>,
        out: &mut Map<String, Value>,
    ) -> Result<(), Invalid> {
        let company = object(obj.get("company"))?;
        let mut c = Map::new();
        pick(
            &mut c,
            "name",
            trimmed_text(company.get("name"), self.company_name_max),
        )?;
        out.insert("company".into(), Value::Object(c));

        let mut agents = Vec::new();
        for a in array(obj.get("agents"), self.max_snapshot_agents)? {
            let a = object(Some(a))?;
            let mut o = Map::new();
            pick(
                &mut o,
                "id",
                trimmed_text(a.get("id"), self.max_action_id_len),
            )?;
            pick(
                &mut o,
                "name",
                trimmed_text(a.get("name"), self.agent_name_max),
            )?;
            pick(
                &mut o,
                "role",
                trimmed_text(a.get("role"), self.agent_role_max),
            )?;
            pick(
                &mut o,
                "managerId",
                nullable(a.get("managerId"), |v| {
                    trimmed_text(v, self.max_action_id_len)
                }),
            )?;
            pick(
                &mut o,
                "model",
                nullable(a.get("model"), |v| trimmed_text(v, self.model_max)),
            )?;
            pick(
                &mut o,
                "effort",
                nullable(a.get("effort"), |v| one_of(v, &self.efforts)),
            )?;
            pick(
                &mut o,
                "status",
                one_of(a.get("status"), &self.agent_statuses),
            )?;
            pick(
                &mut o,
                "runsThisMonth",
                safe_int(a.get("runsThisMonth"), 0, self.runs_this_month_max),
            )?;
            agents.push(Value::Object(o));
        }
        out.insert("agents".into(), Value::Array(agents));

        let mut routines = Vec::new();
        for r in array(obj.get("routines"), self.max_snapshot_routines)? {
            let r = object(Some(r))?;
            let mut o = Map::new();
            pick(
                &mut o,
                "id",
                trimmed_text(r.get("id"), self.max_action_id_len),
            )?;
            pick(
                &mut o,
                "name",
                trimmed_text(r.get("name"), self.routine_name_max),
            )?;
            pick(
                &mut o,
                "agentId",
                trimmed_text(r.get("agentId"), self.max_action_id_len),
            )?;
            pick(
                &mut o,
                "nextFireAt",
                nullable(r.get("nextFireAt"), datetime),
            )?;
            pick(
                &mut o,
                "lastOutcome",
                nullable(r.get("lastOutcome"), |v| {
                    trimmed_text(v, self.last_outcome_max)
                }),
            )?;
            routines.push(Value::Object(o));
        }
        out.insert("routines".into(), Value::Array(routines));

        let month = object(obj.get("month"))?;
        let mut m = Map::new();
        pick(
            &mut m,
            "inputTokens",
            safe_int(month.get("inputTokens"), 0, MAX_SAFE_INTEGER),
        )?;
        pick(
            &mut m,
            "outputTokens",
            safe_int(month.get("outputTokens"), 0, MAX_SAFE_INTEGER),
        )?;
        out.insert("month".into(), Value::Object(m));
        Ok(())
    }

    /// Validate a control command (no envelope); same output rules as events.
    pub fn validate_command(&self, input: &Value) -> Result<Value, Invalid> {
        let obj = object(Some(input))?;
        let ty = match obj.get("type").and_then(Value::as_str) {
            Some(t) if self.command_types.iter().any(|c| c == t) => t,
            _ => return bad("unknown command type"),
        };
        let mut out = Map::new();
        pick(&mut out, "type", Ok(Value::String(ty.to_owned())))?;
        match ty {
            "steer" => pick(
                &mut out,
                "message",
                trimmed_text(obj.get("message"), self.max_text_len),
            )?,
            "approve" | "reject" => {
                pick(
                    &mut out,
                    "actionId",
                    trimmed_text(obj.get("actionId"), self.max_action_id_len),
                )?;
            }
            "kill" => {}
            _ => return bad("unsupported command type"),
        }
        Ok(Value::Object(out))
    }
}

// ─── Envelope / frame decoding ──────────────────────────────────────────────

/// Which stream a frame came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamKind {
    /// Session events (local session to companion).
    Events,
    /// Control commands (companion to local session).
    Commands,
}

/// A validated stream message with its server envelope.
#[derive(Debug, Clone, PartialEq)]
pub struct Envelope {
    pub session_id: String,
    pub seq: i64,
    pub ts: String,
    /// The validated event or command (without envelope fields).
    pub body: Value,
}

/// What a frame turned out to be.
#[derive(Debug, Clone, PartialEq)]
pub enum Decoded {
    Message(Envelope),
    /// The terminal `event: done` frame.
    Done,
}

/// Why a frame was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameError {
    UnknownEventName(String),
    NotJson,
    NotAnObject,
    /// `sessionId` missing or different from the expected session.
    SessionMismatch,
    /// `seq` missing or not a safe non-negative integer.
    BadSeq,
    /// `id:` line missing or different from `seq`.
    IdSeqMismatch,
    /// `ts` is not a strict datetime.
    BadTimestamp,
    /// The body failed contract validation.
    Invalid(Invalid),
}

impl fmt::Display for FrameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FrameError::UnknownEventName(n) => write!(f, "unknown sse event name: {n}"),
            FrameError::NotJson => f.write_str("frame data is not json"),
            FrameError::NotAnObject => f.write_str("frame data is not an object"),
            FrameError::SessionMismatch => f.write_str("sessionId does not match"),
            FrameError::BadSeq => f.write_str("seq is not a safe non-negative integer"),
            FrameError::IdSeqMismatch => f.write_str("id does not equal seq"),
            FrameError::BadTimestamp => f.write_str("ts is not a strict datetime"),
            FrameError::Invalid(i) => i.fmt(f),
        }
    }
}

impl std::error::Error for FrameError {}

impl Contract {
    /// Decode and validate one SSE frame of the given stream for `session_id`.
    pub fn decode_frame(
        &self,
        kind: StreamKind,
        frame: &SseFrame,
        session_id: &str,
    ) -> Result<Decoded, FrameError> {
        match frame.event.as_deref() {
            None | Some("message") => {}
            Some("done") => return Ok(Decoded::Done),
            Some(other) => return Err(FrameError::UnknownEventName(other.to_owned())),
        }
        let value: Value = serde_json::from_str(&frame.data).map_err(|_| FrameError::NotJson)?;
        let Value::Object(mut obj) = value else {
            return Err(FrameError::NotAnObject);
        };
        match obj.remove("sessionId") {
            Some(Value::String(s)) if s == session_id => {}
            _ => return Err(FrameError::SessionMismatch),
        }
        let seq = match safe_int(obj.remove("seq").as_ref(), 0, MAX_SAFE_INTEGER) {
            Ok(Value::Number(n)) => n.as_i64().ok_or(FrameError::BadSeq)?,
            _ => return Err(FrameError::BadSeq),
        };
        if frame.id.as_deref() != Some(seq.to_string().as_str()) {
            return Err(FrameError::IdSeqMismatch);
        }
        let ts = match obj.remove("ts") {
            Some(Value::String(s)) if is_strict_datetime(&s) => s,
            _ => return Err(FrameError::BadTimestamp),
        };
        let body = Value::Object(obj);
        let body = match kind {
            StreamKind::Events => self.validate_session_event(&body),
            StreamKind::Commands => self.validate_command(&body),
        }
        .map_err(FrameError::Invalid)?;
        Ok(Decoded::Message(Envelope {
            session_id: session_id.to_owned(),
            seq,
            ts,
            body,
        }))
    }
}
