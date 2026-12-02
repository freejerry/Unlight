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

pub fn now() -> NaiveDateTime {
    match TEST_CLOCK.load(std::sync::atomic::Ordering::SeqCst) {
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

pub fn format(t: NaiveDateTime) -> String {
    t.format(FORMAT).to_string()
}

pub fn parse(s: &str) -> Option<NaiveDateTime> {
    ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S%.f"]
        .iter()
        .find_map(|f| NaiveDateTime::parse_from_str(s.trim_end_matches(" UTC").trim_end_matches('Z'), f).ok())
}
