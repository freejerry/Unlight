//! Timestamps as Sequel stores them in SQLite: `YYYY-MM-DD HH:MM:SS.ffffff` (UTC).

use chrono::{NaiveDateTime, Timelike, Utc};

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
        // In the spring-forward gap `Time.new` moves the wall time forward.
        None => local_instant(chrono::NaiveDate::from_ymd_opt(y, m, d).unwrap().and_hms_opt(h, min, 0).unwrap()),
    }
}

pub fn format(t: NaiveDateTime) -> String {
    t.format(FORMAT).to_string()
}

/// `Time.local(wall).getutc + utc_offset` (Sequel's correction of a local Time
/// read with `default_timezone = :utc`): the wall clock itself, except in the
/// host zone's spring-forward gap, where `Time.local` moves it forward by the
/// gap and the value reads that much later.
fn local_wall(w: NaiveDateTime) -> NaiveDateTime {
    use chrono::{Offset, TimeZone};
    let off = |u: NaiveDateTime| chrono::Local.offset_from_utc_datetime(&u).fix().local_minus_utc() as i64;
    // The offset before any transition near `w`, and the one in force at the
    // instant `w` names under it. In a gap `w` read with the earlier offset
    // is past the transition, and read with the later one is before it
    // (the gap's first wall second, e.g. 02:00:00, included).
    let before = off(w - chrono::Duration::days(1));
    let after = off(w - chrono::Duration::seconds(before));
    if after > before && off(w - chrono::Duration::seconds(after)) == before {
        return w + chrono::Duration::seconds(after - before);
    }
    w
}

/// `Time.local(...)` of a wall time as an instant (what `Time.parse` gives
/// for a zone abbreviation it does not apply).
fn local_instant(w: NaiveDateTime) -> NaiveDateTime {
    use chrono::TimeZone;
    match chrono::Local.from_local_datetime(&local_wall_norm(w)).earliest() {
        Some(t) => t.naive_utc(),
        None => w,
    }
}

/// `Time.local`'s normalisation of a wall time in a gap (forward by the gap).
fn local_wall_norm(w: NaiveDateTime) -> NaiveDateTime {
    local_wall(w)
}

/// The constants.rb `Time.relaxed_rfc3339` patch: `Some(Ok(t))` read,
/// `Some(Err(()))` raises (a zone it cannot turn into an offset), `None` no match.
fn relaxed_rfc3339(s: &str) -> Option<Result<NaiveDateTime, ()>> {
    static RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?i)\A[ \t\r\n\f\v]*(-?[0-9]+)-([0-9][0-9])-([0-9][0-9])[T ]([0-9][0-9]):([0-9][0-9]):([0-9][0-9])(?:\.([0-9]+))?(Z|[+-][0-9][0-9](?::?[0-9][0-9])?)?[ \t\r\n\f\v]*\z").unwrap()
    });
    let c = RE.captures(s)?;
    let num = |i: usize| c[i].parse::<i64>().unwrap_or(0);
    let usec: i64 = c.get(7).map_or(0, |m| format!("{}000000", m.as_str())[..6].parse().unwrap_or(0));
    let (y, mon, day, h, mi, sec) = (num(1), num(2), num(3), num(4), num(5), num(6));
    match c.get(8).map(|m| m.as_str()) {
        // `Time.local`: out-of-range parts normalise (or raise), then the gap rule.
        None => Some(ruby_time_args(y, mon, day, h, mi, sec, usec).map(local_wall).ok_or(())),
        Some(z) => {
            // `zone == 'Z'`, else `/^([+-])(\d\d):?(\d\d)?$/`; a lowercase `z`
            // leaves the offset nil and `apply_offset` raises.
            let off = if z == "Z" {
                0
            } else if z.starts_with('+') || z.starts_with('-') {
                let d: String = z[1..].chars().filter(|c| *c != ':').collect();
                let (oh, om) = (d[..2].parse::<i64>().unwrap_or(0), d.get(2..4).map_or(0, |m| m.parse().unwrap_or(0)));
                (oh * 3600 + om * 60) * if z.starts_with('+') { 1 } else { -1 }
            } else {
                return Some(Err(()));
            };
            let (y, mon, day, h, mi, sec) = apply_offset(y, mon, day, h, mi, sec, off);
            Some(ruby_time_args(y, mon, day, h, mi, sec, usec).ok_or(()))
        }
    }
}

/// `Time.utc` / `Time.local` arguments: each part is range-checked (`mon`
/// 1-12, `mday` 1-31, `hour` 0-24, `min` 0-59, `sec` 0-60, and 24 only as
/// 24:00:00), then the wall time is normalised (Feb 30 is Mar 2, 24:00 and
/// :60 carry). `None`: ArgumentError.
fn ruby_time_args(y: i64, mon: i64, day: i64, h: i64, mi: i64, sec: i64, usec: i64) -> Option<NaiveDateTime> {
    if !(1..=12).contains(&mon) || !(1..=31).contains(&day) || !(0..=24).contains(&h) || !(0..=59).contains(&mi) || !(0..=60).contains(&sec) {
        return None;
    }
    if h == 24 && (mi > 0 || sec > 0) {
        return None;
    }
    let first = chrono::NaiveDate::from_ymd_opt(i32::try_from(y).ok()?, mon as u32, 1)?;
    let base = first.and_hms_opt(0, 0, 0)?;
    base.checked_add_signed(chrono::Duration::days(day - 1))?
        .checked_add_signed(chrono::Duration::seconds(h * 3600 + mi * 60 + sec))?
        .checked_add_signed(chrono::Duration::microseconds(usec))
}

/// time.rb's `month_days(y, m)`: `LeapYearMonthDays[m-1]` / `CommonYearMonthDays[m-1]`
/// (Ruby Array indexing: a negative index counts from the end, past it nil).
fn month_days(y: i64, m: i64) -> Option<i64> {
    const COMMON: [i64; 12] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let mut i = m - 1;
    if i < 0 {
        i += 12;
    }
    if !(0..12).contains(&i) {
        return None;
    }
    Some(if leap && i == 1 { 29 } else { COMMON[i as usize] })
}

/// time.rb's private `Time.apply_offset`: subtracts `off` seconds from the
/// parts with Ruby's floored `divmod`, moving at most one day (and fixing the
/// month only at its ends).
fn apply_offset(mut year: i64, mut mon: i64, mut day: i64, mut hour: i64, mut min: i64, mut sec: i64, off: i64) -> (i64, i64, i64, i64, i64, i64) {
    let dm = |a: i64, b: i64| (a.div_euclid(b), a.rem_euclid(b));
    if off < 0 {
        let (mut off, o) = dm(-off, 60);
        if o != 0 {
            sec += o;
            let (q, r) = dm(sec, 60);
            sec = r;
            off += q;
        }
        let (o2, o) = dm(off, 60);
        off = o2;
        if o != 0 {
            min += o;
            let (q, r) = dm(min, 60);
            min = r;
            off += q;
        }
        let (o2, o) = dm(off, 24);
        off = o2;
        if o != 0 {
            hour += o;
            let (q, r) = dm(hour, 24);
            hour = r;
            off += q;
        }
        if off != 0 {
            day += off;
            if let Some(days) = month_days(year, mon) {
                if days < day {
                    mon += 1;
                    if 12 < mon {
                        mon = 1;
                        year += 1;
                    }
                    day = 1;
                }
            }
        }
    } else if 0 < off {
        let (mut off, o) = dm(off, 60);
        if o != 0 {
            sec -= o;
            let (q, r) = dm(sec, 60);
            sec = r;
            off -= q;
        }
        let (o2, o) = dm(off, 60);
        off = o2;
        if o != 0 {
            min -= o;
            let (q, r) = dm(min, 60);
            min = r;
            off -= q;
        }
        let (o2, o) = dm(off, 24);
        off = o2;
        if o != 0 {
            hour -= o;
            let (q, r) = dm(hour, 24);
            hour = r;
            off -= q;
        }
        if off != 0 {
            day -= off;
            if day < 1 {
                mon -= 1;
                if mon < 1 {
                    year -= 1;
                    mon = 12;
                }
                // `month_days` of a valid month is never nil here.
                day = month_days(year, mon).unwrap_or(0);
            }
        }
    }
    (year, mon, day, hour, min, sec)
}

/// A stored time as Sequel reads it (`Sequel.string_to_datetime` with the
/// constants.rb patch and `default_timezone = :utc`). A string without an
/// offset is a local wall time (see `local_wall`). Unreadable text gives
/// `None` (Ruby raises Sequel::InvalidValue when the row loads).
pub fn parse(s: &str) -> Option<NaiveDateTime> {
    if let Some(r) = relaxed_rfc3339(s) {
        return r.ok();
    }
    // `Time.parse`
    let s = s.trim();
    for z in [" UTC", " GMT", " UT"] {
        if let Some(b) = s.strip_suffix(z) {
            return parse_wall(b);
        }
    }
    if let Some(b) = s.strip_suffix('Z') {
        return parse_wall(b);
    }
    for f in ["%Y-%m-%d %H:%M:%S%.f%:z", "%Y-%m-%d %H:%M:%S%.f %z", "%Y-%m-%d %H:%M:%S%.f%z", "%Y-%m-%dT%H:%M:%S%.f%:z", "%Y-%m-%d %H:%M%:z"] {
        if let Ok(t) = chrono::DateTime::parse_from_str(s, f) {
            return Some(t.naive_utc());
        }
    }
    // A zone abbreviation other than UTC/GMT: the wall time in the host zone.
    if let Some((b, z)) = s.rsplit_once(' ') {
        if z.len() >= 3 && z.chars().all(|c| c.is_ascii_uppercase()) {
            return parse_wall(b).map(local_instant);
        }
    }
    parse_wall(s).map(local_wall)
}

/// The wall-clock forms `Time.parse` reads (no zone).
fn parse_wall(s: &str) -> Option<NaiveDateTime> {
    let s = s.trim();
    // `dd/mm/yyyy` (Date._parse reads a leading day)
    static DMY: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"^([0-9]{1,2})/([0-9]{1,2})/([0-9]{3,})(.*)$").unwrap());
    let owned;
    let s = match DMY.captures(s) {
        Some(c) => {
            owned = format!("{}-{}-{}{}", &c[3], &c[2], &c[1], &c[4]);
            owned.as_str()
        }
        None => s,
    };
    let n = s.replace('/', "-").replacen('T', " ", 1);
    for f in ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y%m%d %H%M%S"] {
        if let Ok(t) = NaiveDateTime::parse_from_str(&n, f) {
            // Time keeps microseconds (Sequel truncates the fraction to 6 digits).
            return Some(t.with_nanosecond(t.nanosecond() / 1000 * 1000).unwrap_or(t));
        }
    }
    chrono::NaiveDate::parse_from_str(&n, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0))
}

#[cfg(test)]
mod parse_tests {
    use super::parse;

    /// Ruby 2.7.8 + Sequel 4.49 + the constants.rb patch reading each string
    /// (scratch t.rb), in UTC and, with `TZ=America/Los_Angeles`, in LA.
    #[test]
    fn ruby_reads() {
        let tz = std::env::var("TZ").unwrap_or_default();
        if !matches!(tz.as_str(), "" | "UTC" | "America/Los_Angeles") {
            return;
        }
        let la = tz == "America/Los_Angeles";
        let rows: &[(&str, &str, &str)] = &[
            ("2026-03-08 02:30:00.123456", "2026-03-08 02:30:00.123456", "2026-03-08 03:30:00.123456"),
            ("2026-03-08 02:30:00", "2026-03-08 02:30:00.000000", "2026-03-08 03:30:00.000000"),
            ("2026-03-08 03:30:00", "2026-03-08 03:30:00.000000", "2026-03-08 03:30:00.000000"),
            ("2026-11-01 01:30:00", "2026-11-01 01:30:00.000000", "2026-11-01 01:30:00.000000"),
            ("2026-12-05 09:00:00+09", "2026-12-05 00:00:00.000000", "2026-12-05 00:00:00.000000"),
            ("2026-12-05 09:00:00+09:00", "2026-12-05 00:00:00.000000", "2026-12-05 00:00:00.000000"),
            ("2026-12-05 09:00:00 +0900", "2026-12-05 00:00:00.000000", "2026-12-05 00:00:00.000000"),
            ("2026-12-05 09:00:00 JST", "2026-12-05 09:00:00.000000", "2026-12-05 17:00:00.000000"),
            ("2026-12-05 09:00:00 GMT", "2026-12-05 09:00:00.000000", "2026-12-05 09:00:00.000000"),
            ("2026-12-05 09:00:00 UTC", "2026-12-05 09:00:00.000000", "2026-12-05 09:00:00.000000"),
            ("2026-12-05 09:00:00-00", "2026-12-05 09:00:00.000000", "2026-12-05 09:00:00.000000"),
            ("2026-12-05T09:00:00Z", "2026-12-05 09:00:00.000000", "2026-12-05 09:00:00.000000"),
            ("2026-12-05t09:00:00z", "RAISE", "RAISE"),
            ("12/05/2026 09:00", "2026-05-12 09:00:00.000000", "2026-05-12 09:00:00.000000"),
            ("2026/12/05 09:00:00", "2026-12-05 09:00:00.000000", "2026-12-05 09:00:00.000000"),
            ("2026-12-05 09:00", "2026-12-05 09:00:00.000000", "2026-12-05 09:00:00.000000"),
            ("2026-03-08 02:30", "2026-03-08 02:30:00.000000", "2026-03-08 03:30:00.000000"),
            ("2026-12-05", "2026-12-05 00:00:00.000000", "2026-12-05 00:00:00.000000"),
            ("20261205T010203", "2026-12-05 01:02:03.000000", "2026-12-05 01:02:03.000000"),
            ("2026-12-01 11:37:09.1234567", "2026-12-01 11:37:09.123456", "2026-12-01 11:37:09.123456"),
            ("2026-12-01 11:37:09.9", "2026-12-01 11:37:09.900000", "2026-12-01 11:37:09.900000"),
            (" 2026-12-01 11:37:09 ", "2026-12-01 11:37:09.000000", "2026-12-01 11:37:09.000000"),
            ("garbage", "RAISE", "RAISE"),
            ("", "RAISE", "RAISE"),
        ];
        for (s, utc, l) in rows {
            let want = if la { l } else { utc };
            let got = parse(s).map_or("RAISE".to_string(), |t| t.format("%Y-%m-%d %H:%M:%S%.6f").to_string());
            assert_eq!(&got, want, "{s:?}");
        }
    }
    /// Every minute (seconds 0, 1, 30, 59) of 00:00-03:59 on a 2026 transition
    /// day, read by Ruby 2.7.8 + Sequel 4.49 + the constants.rb patch in that
    /// zone (tests/fixtures/dst/dense-<zone>.tsv), and out-of-range parts and
    /// offsets (range-<zone>.tsv). Run with `TZ=<zone>`.
    #[test]
    fn ruby_reads_dst_days() {
        let Ok(tz) = std::env::var("TZ") else { return };
        let mut text = String::new();
        for kind in ["dense", "range"] {
            let f = format!("{}/tests/fixtures/dst/{kind}-{}.tsv", env!("CARGO_MANIFEST_DIR"), tz.replace('/', "_"));
            text += &std::fs::read_to_string(&f).unwrap_or_default();
        }
        let mut bad = Vec::new();
        for line in text.lines() {
            let (s, want) = line.split_once('\t').unwrap();
            let got = parse(s).map_or("RAISE".to_string(), |t| t.format("%Y-%m-%d %H:%M:%S%.6f").to_string());
            if got != want {
                bad.push(format!("{s}: {got} != {want}"));
            }
        }
        assert!(bad.is_empty(), "{tz}: {} wrong, e.g. {:?}", bad.len(), &bad[..bad.len().min(5)]);
    }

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
