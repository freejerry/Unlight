//! Timestamps as Sequel stores them in SQLite: `YYYY-MM-DD HH:MM:SS.ffffff` (UTC).

use crate::rtime::{self, RTime};
use chrono::{NaiveDateTime, Utc};

pub const FORMAT: &str = "%Y-%m-%d %H:%M:%S%.6f";

/// A pinned clock (microseconds since the epoch) for in-process comparisons
/// with the Ruby servers, whose `Time.now` the harness pins the same way.
static TEST_CLOCK: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(i64::MIN);

/// UNLIGHT_TIME_SCALE=N lets the clock run N times faster from process start (play searches with
/// UNLIGHT_QUEST_TICK_MS, see tools/compare/plans); unset = the real clock.
static TIME_SCALE: std::sync::OnceLock<(i64, i64)> = std::sync::OnceLock::new();

pub fn set_test_clock(us: Option<i64>) {
    TEST_CLOCK.store(us.unwrap_or(i64::MIN), std::sync::atomic::Ordering::SeqCst);
}

/// UNLIGHT_CLOCK_FILE=path (test aid): while the file holds microseconds since the epoch, `now`
/// is that instant; empty or missing = the usual clock. tools/compare/clock pins the Ruby
/// servers' `Time.now` and `Date.today` from the same file to compare time boundaries.
static CLOCK_FILE: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();

fn clock_file() -> Option<i64> {
    let path = CLOCK_FILE.get_or_init(|| std::env::var("UNLIGHT_CLOCK_FILE").ok().filter(|p| !p.is_empty())).as_ref()?;
    std::fs::read_to_string(path).ok()?.trim().parse().ok()
}

pub fn now() -> NaiveDateTime {
    match TEST_CLOCK.load(std::sync::atomic::Ordering::SeqCst) {
        i64::MIN if clock_file().is_some() => chrono::DateTime::from_timestamp_micros(clock_file().unwrap()).unwrap().naive_utc(),
        i64::MIN => match *TIME_SCALE.get_or_init(|| (std::env::var("UNLIGHT_TIME_SCALE").ok().and_then(|v| v.parse().ok()).unwrap_or(1), Utc::now().timestamp_micros())) {
            (1, _) => Utc::now().naive_utc(),
            (n, start) => chrono::DateTime::from_timestamp_micros(start + (Utc::now().timestamp_micros() - start) * n).unwrap().naive_utc(),
        },
        us => chrono::DateTime::from_timestamp_micros(us).unwrap().naive_utc(),
    }
}

/// `now` in microseconds since the epoch (the duel clock).
pub fn now_micros() -> i64 {
    now().and_utc().timestamp_micros()
}

/// `Time.now` in nanoseconds since the epoch (Ruby's clock resolution).
pub fn now_nanos() -> i64 {
    now().and_utc().timestamp_nanos_opt().unwrap_or(i64::MAX)
}

/// `Time.now` in the process's local time zone (what `Date.today` and
/// `Time.now.strftime` read).
pub fn local_now() -> NaiveDateTime {
    local_of(now())
}

/// A UTC instant as the process's local wall time.
pub fn local_of(t: NaiveDateTime) -> NaiveDateTime {
    t + chrono::Duration::seconds(local_offset(t))
}

/// A UTC instant in the process's local zone, with its offset (`Time.now.to_s`).
pub fn local_fixed(t: NaiveDateTime) -> chrono::DateTime<chrono::FixedOffset> {
    let off = chrono::FixedOffset::east_opt(local_offset(t) as i32).unwrap_or(chrono::FixedOffset::east_opt(0).unwrap());
    chrono::DateTime::<Utc>::from_naive_utc_and_offset(t, Utc).with_timezone(&off)
}

/// `Date.today`.
pub fn local_today() -> chrono::NaiveDate {
    local_now().date()
}

/// `Time.new(y, m, d, h, min).utc`: a local wall-clock time as UTC.
pub fn local_to_utc(y: i32, m: u32, d: u32, h: u32, min: u32) -> NaiveDateTime {
    use chrono::TimeZone;
    let wall = chrono::NaiveDate::from_ymd_opt(y, m, d).and_then(|d| d.and_hms_opt(h, min, 0)).expect("a valid wall time");
    match chrono::Local.from_local_datetime(&wall) {
        chrono::LocalResult::Single(t) | chrono::LocalResult::Ambiguous(t, _) => t.naive_utc(),
        // A wall time in a DST gap: the hour after it.
        chrono::LocalResult::None => {
            chrono::Local.from_local_datetime(&(wall + chrono::Duration::hours(1))).earliest().expect("a wall time after the gap").naive_utc()
        }
    }
}

/// Sequel's literal (`strftime`).
pub fn format(t: NaiveDateTime) -> String {
    t.format(FORMAT).to_string()
}

/// Sequel's literal of a Time.
pub fn format_wide(t: &RTime) -> String {
    format(t.0)
}

/// The host zone's UTC offset (seconds) at a UTC instant.
pub fn local_offset(t: NaiveDateTime) -> i64 {
    rtime::local_offset(&RTime::from_naive(t))
}

/// A stored time as Sequel reads it (`default_timezone = :utc`): a wall
/// clock without a zone is UTC, one with an offset or `Z`/`UTC` is turned
/// into UTC. `None`: not a time this reads.
pub fn parse(s: &str) -> Option<RTime> {
    let s = s.trim();
    // A zone at the end: `Z`, `UTC`, `GMT`, or `+hh`, `+hhmm`, `+hh:mm`.
    static ZONE: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)\s*(Z|UTC|GMT|[+-]\d\d(?::?\d\d)?)\z").unwrap());
    let (wall, off) = match ZONE.find(s) {
        // A date alone ("2026-12-05") ends in digits that are not a zone.
        Some(m) if m.start() > 0 && s[..m.start()].contains(':') => {
            let z = m.as_str().trim();
            let off = if z.starts_with('+') || z.starts_with('-') {
                let d: String = z[1..].chars().filter(|c| *c != ':').collect();
                let (h, mi) = (d[..2].parse::<i64>().ok()?, d.get(2..4).map_or(Some(0), |m| m.parse::<i64>().ok())?);
                (h * 3600 + mi * 60) * if z.starts_with('-') { -1 } else { 1 }
            } else {
                0
            };
            (&s[..m.start()], off)
        }
        _ => (s, 0),
    };
    const FORMATS: &[&str] = &[
        "%Y-%m-%d %H:%M:%S%.f",
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M",
        "%Y/%m/%d %H:%M:%S%.f",
        "%Y/%m/%d %H:%M",
        "%Y%m%dT%H%M%S",
    ];
    let t = FORMATS
        .iter()
        .find_map(|f| NaiveDateTime::parse_from_str(wall, f).ok())
        .or_else(|| {
            ["%Y-%m-%d", "%Y/%m/%d"].iter().find_map(|f| chrono::NaiveDate::parse_from_str(wall, f).ok()).and_then(|d| d.and_hms_opt(0, 0, 0))
        })?;
    Some(RTime(t - chrono::Duration::seconds(off)))
}

/// `parse` (kept for callers that read any stored time).
pub fn parse_wide(s: &str) -> Option<RTime> {
    parse(s)
}

#[cfg(test)]
mod parse_tests {
    use super::parse;

    #[test]
    fn sequel_like_formats() {
        let f = |s: &str| parse(s).and_then(|t| t.to_naive()).map(|t| t.format("%Y-%m-%d %H:%M:%S%.f").to_string());
        assert_eq!(f("2026-12-05 00:00").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026/12/05 00:00:00").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026-12-05 09:00:00+09:00").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026-12-05 09:00:00+09").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026-12-05 09:00:00 +0900").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026-12-05").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("20261205T010203").as_deref(), Some("2026-12-05 01:02:03"));
        assert_eq!(f("2026-12-05T01:02:03Z").as_deref(), Some("2026-12-05 01:02:03"));
        assert_eq!(f("2026-12-01 11:37:09.454821").as_deref(), Some("2026-12-01 11:37:09.454821"));
        assert_eq!(f("2026-12-01 11:37:09 UTC").as_deref(), Some("2026-12-01 11:37:09"));
        assert_eq!(f(" 2026-12-01 11:37:09 ").as_deref(), Some("2026-12-01 11:37:09"));
        assert_eq!(f("garbage"), None);
        assert_eq!(f(""), None);
    }
}

/// `floor(x * 1e6)` of a Float, exactly (Ruby turns a Float into the exact binary rational).
fn float_micros_floor(x: f64) -> i64 {
    if x == 0.0 || !x.is_finite() {
        return 0;
    }
    let bits = x.abs().to_bits();
    let exp = ((bits >> 52) & 0x7ff) as i64;
    let frac = (bits & ((1u64 << 52) - 1)) as i128;
    let (m, e) = if exp == 0 { (frac, -1074) } else { (frac | (1i128 << 52), exp - 1075) };
    let num = m * 1_000_000;
    let (q, exact) = if e >= 0 {
        (num << e, true)
    } else if -e >= 120 {
        (0, num == 0)
    } else {
        let den = 1i128 << -e;
        (num / den, num % den == 0)
    };
    let q = q as i64;
    if x > 0.0 {
        q
    } else if exact {
        -q
    } else {
        -q - 1
    }
}

/// Ruby `time - float` as stored (Sequel keeps whole microseconds, `usec` truncates).
pub fn sub_float_secs(t: NaiveDateTime, s: f64) -> NaiveDateTime {
    t + chrono::Duration::microseconds(float_micros_floor(-s))
}

/// Ruby `time + float` as stored.
pub fn add_float_secs(t: NaiveDateTime, s: f64) -> NaiveDateTime {
    t + chrono::Duration::microseconds(float_micros_floor(s))
}

/// Ruby `Float#divmod` (fmod, then the quotient rounded).
pub fn float_divmod(x: f64, y: f64) -> (f64, f64) {
    let mut m = if x == 0.0 || (y.is_infinite() && !x.is_infinite()) { x } else { x % y };
    let mut d = if x.is_infinite() && !y.is_infinite() { x } else { ((x - m) / y).round() };
    if y * m < 0.0 {
        m += y;
        d -= 1.0;
    }
    (d, m)
}

#[cfg(test)]
mod float_time_tests {
    #[test]
    fn micros_floor() {
        assert_eq!(super::float_micros_floor(1.9), 1_899_999);
        assert_eq!(super::float_micros_floor(1.1), 1_100_000);
        assert_eq!(super::float_micros_floor(-1.1), -1_100_001);
        assert_eq!(super::float_micros_floor(-0.5), -500_000);
        assert_eq!(super::float_micros_floor(3.0), 3_000_000);
    }
}

/// Sequel `save` of a new row: `before_save` sets `updated_at = Time.now.utc`, then `before_create`
/// sets `created_at = Time.now.utc`, each with its own clock read (created_at is the later one).
/// Returns `(created_at, updated_at)`, formatted.
pub fn save_stamps() -> (String, String) {
    let updated = format(now());
    let created = format(now());
    (created, updated)
}
