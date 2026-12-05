//! Timestamps as Sequel stores them in SQLite: `YYYY-MM-DD HH:MM:SS.ffffff` (UTC).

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

/// `Time.now` in the process's local time zone (what `Date.today` and
/// `Time.now.strftime` read).
pub fn local_now() -> NaiveDateTime {
    chrono::DateTime::<Utc>::from_naive_utc_and_offset(now(), Utc).with_timezone(&chrono::Local).naive_local()
}

/// `Date.today`.
pub fn local_today() -> chrono::NaiveDate {
    local_now().date()
}

/// `Time.new(y, m, d, h, min).utc`: a local wall-clock time as UTC.
pub fn local_to_utc(y: i32, m: u32, d: u32, h: u32, min: u32) -> NaiveDateTime {
    use chrono::TimeZone;
    match chrono::Local.with_ymd_and_hms(y, m, d, h, min, 0).earliest() {
        Some(t) => t.naive_utc(),
        None => chrono::NaiveDate::from_ymd_opt(y, m, d).unwrap().and_hms_opt(h, min, 0).unwrap(),
    }
}

pub fn format(t: NaiveDateTime) -> String {
    t.format(FORMAT).to_string()
}

/// A stored time as Sequel reads it (`Sequel.string_to_datetime` with
/// `default_timezone = :utc`): the usual `YYYY-MM-DD HH:MM:SS.ffffff`, and also
/// slashes, a `T`, minute or date-only precision, compact digits and an offset,
/// which is applied. Unreadable text gives `None`.
pub fn parse(s: &str) -> Option<NaiveDateTime> {
    let s = s.trim();
    let s = s.strip_suffix(" UTC").or_else(|| s.strip_suffix('Z')).unwrap_or(s);
    for f in ["%Y-%m-%d %H:%M:%S%.f%:z", "%Y-%m-%d %H:%M:%S%.f %z", "%Y-%m-%d %H:%M:%S%.f%z", "%Y-%m-%dT%H:%M:%S%.f%:z", "%Y-%m-%d %H:%M%:z"] {
        if let Ok(t) = chrono::DateTime::parse_from_str(s, f) {
            return Some(t.naive_utc());
        }
    }
    let n = s.replace('/', "-").replacen('T', " ", 1);
    for f in ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y%m%d %H%M%S"] {
        if let Ok(t) = NaiveDateTime::parse_from_str(&n, f) {
            return Some(t);
        }
    }
    chrono::NaiveDate::parse_from_str(&n, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0))
}

#[cfg(test)]
mod parse_tests {
    use super::parse;
    #[test]
    fn sequel_like_formats() {
        let f = |s: &str| parse(s).map(|t| t.format("%Y-%m-%d %H:%M:%S%.f").to_string());
        assert_eq!(f("2026-12-05 00:00").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026/12/05 00:00:00").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026-12-05 09:00:00+09:00").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026-12-05 09:00:00 +0900").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("2026-12-05").as_deref(), Some("2026-12-05 00:00:00"));
        assert_eq!(f("20261205T010203").as_deref(), Some("2026-12-05 01:02:03"));
        assert_eq!(f("2026-12-05T01:02:03Z").as_deref(), Some("2026-12-05 01:02:03"));
        assert_eq!(f("2026-12-01 11:37:09.454821").as_deref(), Some("2026-12-01 11:37:09.454821"));
        assert_eq!(f("2026-12-01 11:37:09 UTC").as_deref(), Some("2026-12-01 11:37:09"));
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
