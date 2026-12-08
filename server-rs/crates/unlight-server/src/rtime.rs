//! Ruby 2.7.8 time.c's `Time` for any year: wide seconds (`timew`),
//! `gmtimew`, `localtimew` (glibc `localtime_r` while it can, else
//! `guess_local_offset`), `timegmw`, and `timelocalw` (`find_time_t`, else
//! the `no_localtime` search). No leap seconds are counted (the host zone is
//! not a `right/` zone, so `number_of_leap_seconds_known` is 0).

use num_bigint::BigInt;
use num_integer::Integer;
use num_traits::{Signed, ToPrimitive, Zero};

/// A Time instant: whole seconds since the epoch and the exact sub-second
/// fraction as decimal digits without trailing zeros (so the derived `Ord`
/// is the instant order).
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct RTime {
    pub secs: BigInt,
    pub frac: String,
}

fn trim_frac(f: &str) -> String {
    f.trim_end_matches('0').to_string()
}

impl RTime {
    pub fn new(secs: BigInt, frac: &str) -> RTime {
        RTime { secs, frac: trim_frac(frac) }
    }

    pub fn from_naive(t: chrono::NaiveDateTime) -> RTime {
        let u = t.and_utc();
        RTime::new(BigInt::from(u.timestamp()), &format!("{:09}", u.timestamp_subsec_nanos()))
    }

    /// The sub-second part truncated to nanoseconds.
    pub fn nsec(&self) -> u32 {
        let mut d: String = self.frac.chars().take(9).collect();
        while d.len() < 9 {
            d.push('0');
        }
        d.parse().unwrap_or(0)
    }

    /// The same instant as a chrono time, when chrono can hold it.
    pub fn to_naive(&self) -> Option<chrono::NaiveDateTime> {
        chrono::DateTime::from_timestamp(self.secs.to_i64()?, self.nsec()).map(|d| d.naive_utc())
    }

    pub fn add_secs(&self, s: i64) -> RTime {
        RTime { secs: &self.secs + s, frac: self.frac.clone() }
    }
}

/// time.c's `struct vtm`.
#[derive(Clone, Debug)]
pub struct Vtm {
    pub year: BigInt,
    pub mon: i32,
    pub mday: i32,
    pub hour: i32,
    pub min: i32,
    pub sec: i32,
    pub frac: String,
    pub wday: i32,
    pub yday: i32,
    pub isdst: i32,
    pub utc_offset: i64,
    pub zone: Option<String>,
}

const VTM_ISDST_INITVAL: i32 = 3;

impl Vtm {
    /// The wall clock as `%Y-%m-%d %H:%M:%S` (Ruby's `%Y`: at least four
    /// digits, a `-` before a negative year).
    pub fn ymd_hms(&self, sep: char) -> String {
        format!("{}-{:02}-{:02}{sep}{:02}:{:02}:{:02}", ruby_year(&self.year), self.mon, self.mday, self.hour, self.min, self.sec)
    }
}

/// `strftime("%Y")`.
pub fn ruby_year(y: &BigInt) -> String {
    if y.is_negative() {
        format!("-{:04}", y.abs())
    } else {
        format!("{y:04}")
    }
}

/// time.c `leap_year_p(long)`.
fn leap_year_p(y: i64) -> bool {
    let uy = y.unsigned_abs();
    if uy % 4 != 0 {
        return false;
    }
    let century = uy / 100;
    if uy != century * 100 {
        return true;
    }
    century % 4 == 0
}

/// `leap_year_v_p`: the year modulo 400.
pub fn leap_year_v_p(y: &BigInt) -> bool {
    leap_year_p(y.mod_floor(&BigInt::from(400)).to_i64().unwrap_or(0))
}

const COMMON_YDAY_OFFSET: [i32; 12] = [-1, 30, 58, 89, 119, 150, 180, 211, 242, 272, 303, 333];
const LEAP_YDAY_OFFSET: [i32; 12] = [-1, 30, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const COMMON_DAYS_IN_MONTH: [i32; 12] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const LEAP_DAYS_IN_MONTH: [i32; 12] = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/// time.c `DIV` (floor division by a positive divisor).
fn c_div(n: i64, d: i64) -> i64 {
    n.div_euclid(d)
}

fn c_mod(n: i64, d: i64) -> i64 {
    n - c_div(n, d) * d
}

/// `calc_tm_yday(tm_year, tm_mon, tm_mday)`.
fn calc_tm_yday(tm_year: i64, tm_mon: i32, tm_mday: i32) -> i32 {
    let m400 = c_mod(tm_year, 400);
    let off = if leap_year_p(m400 + 1900) { LEAP_YDAY_OFFSET } else { COMMON_YDAY_OFFSET };
    tm_mday + off.get(tm_mon as usize).copied().unwrap_or(0)
}

/// `timegmw_noleapsecond`: whole seconds (the fraction rides along).
pub fn timegmw(vtm: &Vtm) -> BigInt {
    let year1900: BigInt = &vtm.year - BigInt::from(1900);
    let (q400, r400) = year1900.div_mod_floor(&BigInt::from(400));
    let ym = r400.to_i64().unwrap_or(0);
    let yday = calc_tm_yday(ym, vtm.mon - 1, vtm.mday) as i64;
    let ret = vtm.sec as i64 + vtm.min as i64 * 60 + vtm.hour as i64 * 3600;
    let days_in400 = yday - 70 * 365 + c_div(ym - 69, 4) - c_div(ym - 1, 100) + (ym + 299) / 400;
    let vdays = BigInt::from(days_in400) + q400 * 97 + year1900 * 365;
    BigInt::from(ret) + vdays * 86400
}

/// `gmtimew_noleapsecond`.
pub fn gmtimew(secs: &BigInt, frac: &str) -> Vtm {
    let (days, sod) = secs.div_mod_floor(&BigInt::from(86400));
    let wday = (days.mod_floor(&BigInt::from(7)).to_i32().unwrap_or(0) + 4) % 7;
    let mut n = sod.to_i32().unwrap_or(0);
    let sec = n % 60;
    n /= 60;
    let min = n % 60;
    n /= 60;
    let hour = n;
    let (q, v) = days.div_mod_floor(&BigInt::from(400 * 365 + 97));
    let mut year = q * 400;
    let mut n = v.to_i32().unwrap_or(0);
    let mut y = 1970;
    'found: {
        if 30 * 365 + 7 + 31 + 29 - 1 <= n {
            if n < 31 * 365 + 8 {
                y += 30;
                n -= 30 * 365 + 7;
                break 'found;
            } else {
                n -= 1;
            }
        }
        let x = n / (365 * 100 + 24);
        n %= 365 * 100 + 24;
        y += x * 100;
        if 30 * 365 + 7 + 31 + 29 - 1 <= n {
            if n < 31 * 365 + 7 {
                y += 30;
                n -= 30 * 365 + 7;
                break 'found;
            } else {
                n += 1;
            }
        }
        let x = n / (365 * 4 + 1);
        n %= 365 * 4 + 1;
        y += x * 4;
        if 365 * 2 + 31 + 29 - 1 <= n {
            if n < 365 * 2 + 366 {
                y += 2;
                n -= 365 * 2;
                break 'found;
            } else {
                n -= 1;
            }
        }
        let x = n / 365;
        n %= 365;
        y += x;
    }
    year += y;
    let dim = if leap_year_p(y as i64) { LEAP_DAYS_IN_MONTH } else { COMMON_DAYS_IN_MONTH };
    let (mut mon, mut mday) = (1, n + 1);
    for d in dim {
        if mday <= d {
            break;
        }
        mday -= d;
        mon += 1;
    }
    Vtm { year, mon, mday, hour, min, sec, frac: frac.to_string(), wday, yday: n + 1, isdst: 0, utc_offset: 0, zone: Some("UTC".into()) }
}

extern "C" {
    fn tzset();
}

/// `rb_localtime_r` (`update_tz` then glibc `localtime_r`).
fn localtime(t: i64) -> Option<libc::tm> {
    static TZSET: std::sync::Once = std::sync::Once::new();
    TZSET.call_once(|| unsafe { tzset() });
    let t: libc::time_t = t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    let r = unsafe { libc::localtime_r(&t, &mut tm) };
    if r.is_null() {
        None
    } else {
        Some(tm)
    }
}

fn tm_zone(tm: &libc::tm) -> Option<String> {
    if tm.tm_zone.is_null() {
        return Some("(NO-TIMEZONE-ABBREVIATION)".into());
    }
    Some(unsafe { std::ffi::CStr::from_ptr(tm.tm_zone) }.to_string_lossy().into_owned())
}

/// `calc_wday`.
fn calc_wday(year_mod400: i32, month: i32, day: i32) -> i32 {
    let a = (14 - month) / 12;
    let y = year_mod400 + 4800 - a;
    let m = month + 12 * a - 3;
    (day + (153 * m + 2) / 5 + 365 * y + y / 4 - y / 100 + y / 400 + 2) % 7
}

const COMPAT_COMMON: [[i32; 7]; 12] = [
    [2034, 2035, 2036, 2031, 2032, 2027, 2033],
    [2026, 2027, 2033, 2034, 2035, 2030, 2031],
    [2026, 2032, 2033, 2034, 2035, 2030, 2036],
    [2035, 2030, 2036, 2026, 2032, 2033, 2034],
    [2033, 2034, 2035, 2030, 2036, 2026, 2032],
    [2036, 2026, 2032, 2033, 2034, 2035, 2030],
    [2035, 2030, 2036, 2026, 2032, 2033, 2034],
    [2032, 2033, 2034, 2035, 2030, 2036, 2026],
    [2030, 2036, 2026, 2032, 2033, 2034, 2035],
    [2034, 2035, 2030, 2036, 2026, 2032, 2033],
    [2026, 2032, 2033, 2034, 2035, 2030, 2036],
    [2030, 2036, 2026, 2032, 2033, 2034, 2035],
];
const COMPAT_LEAP: [i32; 7] = [2032, 2016, 2028, 2012, 2024, 2036, 2020];

/// `guess_local_offset`: (offset, isdst, zone).
fn guess_local_offset(vtm_utc: &Vtm) -> (i64, i32, Option<String>) {
    if vtm_utc.year < BigInt::from(1916) {
        const THE_TIME_OLD_ENOUGH: i64 = (1600 - 1970) * 366 * 24 * 60 * 60;
        for t in [THE_TIME_OLD_ENOUGH, 0] {
            if let Some(tm) = localtime(t) {
                return (tm.tm_gmtoff, tm.tm_isdst, tm_zone(&tm));
            }
        }
        return (0, 0, Some("UTC".into()));
    }
    let year_mod400 = vtm_utc.year.mod_floor(&BigInt::from(400)).to_i32().unwrap_or(0);
    let wday = calc_wday(year_mod400, vtm_utc.mon, 1) as usize;
    let mut vtm2 = vtm_utc.clone();
    vtm2.year = BigInt::from(if vtm_utc.mon == 2 && leap_year_p(year_mod400 as i64) {
        COMPAT_LEAP[wday]
    } else {
        COMPAT_COMMON[(vtm_utc.mon - 1) as usize][wday]
    });
    if let Some(tm) = timegmw(&vtm2).to_i64().and_then(localtime) {
        return (tm.tm_gmtoff, tm.tm_isdst, tm_zone(&tm));
    }
    // The current time's offset as a last resort.
    static NOW: std::sync::OnceLock<(i64, i32, Option<String>)> = std::sync::OnceLock::new();
    NOW.get_or_init(|| {
        let now = unsafe { libc::time(std::ptr::null_mut()) };
        match localtime(now) {
            Some(tm) => (tm.tm_gmtoff, tm.tm_isdst, tm_zone(&tm)),
            None => (0, 0, None),
        }
    })
    .clone()
}

/// `localtimew`: `None` is Ruby's "localtimew error".
pub fn localtimew(t: &RTime) -> Option<Vtm> {
    if let Some(tm) = t.secs.to_i64().and_then(localtime) {
        return Some(Vtm {
            year: BigInt::from(tm.tm_year as i64 + 1900),
            mon: tm.tm_mon + 1,
            mday: tm.tm_mday,
            hour: tm.tm_hour,
            min: tm.tm_min,
            sec: tm.tm_sec,
            frac: t.frac.clone(),
            wday: tm.tm_wday,
            yday: tm.tm_yday + 1,
            isdst: tm.tm_isdst,
            utc_offset: tm.tm_gmtoff,
            zone: tm_zone(&tm),
        });
    }
    let v = gmtimew(&t.secs, &t.frac);
    let (off, isdst, zone) = guess_local_offset(&v);
    let mut v = gmtimew(&(&t.secs + off), &t.frac);
    v.utc_offset = off;
    v.isdst = isdst;
    v.zone = zone;
    Some(v)
}

/// The host zone's offset at an instant (`Time#utc_offset` of `localtime`).
pub fn local_offset(t: &RTime) -> i64 {
    localtimew(t).map_or(0, |v| v.utc_offset)
}

fn tmcmp(a: &libc::tm, b: &libc::tm) -> i32 {
    let ka = (a.tm_year, a.tm_mon, a.tm_mday, a.tm_hour, a.tm_min, a.tm_sec);
    let kb = (b.tm_year, b.tm_mon, b.tm_mday, b.tm_hour, b.tm_min, b.tm_sec);
    match ka.cmp(&kb) {
        std::cmp::Ordering::Less => -1,
        std::cmp::Ordering::Equal => 0,
        std::cmp::Ordering::Greater => 1,
    }
}

/// `timegm_noleapsecond(struct tm *)` (long arithmetic).
fn timegm_noleapsecond(tm: &libc::tm) -> i64 {
    let y = tm.tm_year as i64;
    let yday = calc_tm_yday(y, tm.tm_mon, tm.tm_mday) as i64;
    (tm.tm_sec as i64 + tm.tm_min as i64 * 60 + tm.tm_hour as i64 * 3600).wrapping_add(
        (yday + (y - 70) * 365 + c_div(y - 69, 4) - c_div(y - 1, 100) + c_div(y + 299, 400)).wrapping_mul(86400),
    )
}

fn c_div32(n: i32, d: i32) -> i32 {
    if n < 0 {
        -(-(n + 1) / d) - 1
    } else {
        n / d
    }
}

/// `find_time_t(tptr, 0, &t)` for local time: `Err` is its error message.
fn find_time_t(tptr: &libc::tm) -> Result<i64, &'static str> {
    let guess_tm = |t: i64| localtime(t);
    let mut guess_lo = i64::MIN;
    let mut guess_hi = i64::MAX;
    let find_dst = 0 < tptr.tm_isdst;
    let mut tm0 = *tptr;
    if tm0.tm_mon < 0 {
        (tm0.tm_mon, tm0.tm_mday, tm0.tm_hour, tm0.tm_min, tm0.tm_sec) = (0, 1, 0, 0, 0);
    } else if 11 < tm0.tm_mon {
        (tm0.tm_mon, tm0.tm_mday, tm0.tm_hour, tm0.tm_min, tm0.tm_sec) = (11, 31, 23, 59, 60);
    } else if tm0.tm_mday < 1 {
        (tm0.tm_mday, tm0.tm_hour, tm0.tm_min, tm0.tm_sec) = (1, 0, 0, 0);
    } else if {
        let d = if leap_year_p(1900 + tm0.tm_year as i64) { LEAP_DAYS_IN_MONTH } else { COMMON_DAYS_IN_MONTH }[tm0.tm_mon as usize];
        d < tm0.tm_mday
    } {
        let d = if leap_year_p(1900 + tm0.tm_year as i64) { LEAP_DAYS_IN_MONTH } else { COMMON_DAYS_IN_MONTH }[tm0.tm_mon as usize];
        (tm0.tm_mday, tm0.tm_hour, tm0.tm_min, tm0.tm_sec) = (d, 23, 59, 60);
    } else if tm0.tm_hour < 0 {
        (tm0.tm_hour, tm0.tm_min, tm0.tm_sec) = (0, 0, 0);
    } else if 23 < tm0.tm_hour {
        (tm0.tm_hour, tm0.tm_min, tm0.tm_sec) = (23, 59, 60);
    } else if tm0.tm_min < 0 {
        (tm0.tm_min, tm0.tm_sec) = (0, 0);
    } else if 59 < tm0.tm_min {
        (tm0.tm_min, tm0.tm_sec) = (59, 60);
    } else if tm0.tm_sec < 0 {
        tm0.tm_sec = 0;
    } else if 60 < tm0.tm_sec {
        tm0.tm_sec = 60;
    }

    let guess0 = timegm_noleapsecond(&tm0);
    let mut guess = guess0;
    'search: {
        if let Some(tm) = guess_tm(guess) {
            let d = tmcmp(tptr, &tm);
            if d == 0 {
                break 'search;
            }
            if d < 0 {
                guess_hi = guess;
                guess = guess.wrapping_sub(24 * 60 * 60);
            } else {
                guess_lo = guess;
                guess = guess.wrapping_add(24 * 60 * 60);
            }
            if guess_lo < guess && guess < guess_hi {
                if let Some(tm) = guess_tm(guess) {
                    let d = tmcmp(tptr, &tm);
                    if d == 0 {
                                break 'search;
                    }
                    if d < 0 {
                        guess_hi = guess;
                    } else {
                        guess_lo = guess;
                    }
                }
            }
        }

        let tm = guess_tm(guess_lo).ok_or("gmtime/localtime error")?;
        let d = tmcmp(tptr, &tm);
        if d < 0 {
            return Err("time out of range");
        }
        if d == 0 {
            guess = guess_lo;
            break 'search;
        }
        let mut tm_lo = tm;

        let tm = guess_tm(guess_hi).ok_or("gmtime/localtime error")?;
        let d = tmcmp(tptr, &tm);
        if d > 0 {
            return Err("time out of range");
        }
        if d == 0 {
            guess = guess_hi;
            break 'search;
        }
        let mut tm_hi = tm;

        let mut status = 1;
        while guess_lo.wrapping_add(1) < guess_hi {
            let mut bin = status == 0;
            if !bin {
                if status == 1 {
                    let guess0_hi = timegm_noleapsecond(&tm_hi);
                    guess = guess_hi.wrapping_sub(guess0_hi.wrapping_sub(guess0));
                    if guess == guess_hi {
                        guess -= 1;
                    }
                    status = 2;
                } else if status == 2 {
                    let guess0_lo = timegm_noleapsecond(&tm_lo);
                    guess = guess_lo.wrapping_add(guess0.wrapping_sub(guess0_lo));
                    if guess == guess_lo {
                        guess += 1;
                    }
                    status = 0;
                }
                if guess <= guess_lo || guess_hi <= guess {
                    bin = true;
                }
            }
            if bin {
                guess = guess_lo / 2 + guess_hi / 2;
                if guess <= guess_lo {
                    guess = guess_lo + 1;
                } else if guess >= guess_hi {
                    guess = guess_hi - 1;
                }
                status = 1;
            }
            let tm = guess_tm(guess).ok_or("gmtime/localtime error")?;
            let d = tmcmp(tptr, &tm);
            if d < 0 {
                guess_hi = guess;
                tm_hi = tm;
            } else if d > 0 {
                guess_lo = guess;
                tm_lo = tm;
            } else {
                break 'search;
            }
        }

        // No time_t names the wall clock: extrapolate (int arithmetic).
        let ty = tptr.tm_year;
        let ly = tm_lo.tm_year;
        let tptr_tm_yday = calc_tm_yday(ty as i64, tptr.tm_mon, tptr.tm_mday);
        let days = ty
            .wrapping_sub(ly)
            .wrapping_mul(365)
            .wrapping_add(c_div32(ty.wrapping_sub(69), 4))
            .wrapping_sub(c_div32(ty.wrapping_sub(1), 100))
            .wrapping_add(c_div32(ty.wrapping_add(299), 400))
            .wrapping_sub(c_div32(ly.wrapping_sub(69), 4))
            .wrapping_add(c_div32(ly.wrapping_sub(1), 100))
            .wrapping_sub(c_div32(ly.wrapping_add(299), 400))
            .wrapping_add(tptr_tm_yday)
            .wrapping_sub(tm_lo.tm_yday);
        let lo_sec = if tm_lo.tm_sec == 60 { 59 } else { tm_lo.tm_sec };
        return Ok(guess_lo
            .wrapping_add(days.wrapping_mul(86400) as i64)
            .wrapping_add(tptr.tm_hour.wrapping_sub(tm_lo.tm_hour).wrapping_mul(3600) as i64)
            .wrapping_add(tptr.tm_min.wrapping_sub(tm_lo.tm_min).wrapping_mul(60) as i64)
            .wrapping_add(tptr.tm_sec.wrapping_sub(lo_sec) as i64));
    }
    // found: if localtime is nonmonotonic, another result may exist.
    let mut guess2;
    if find_dst {
        guess2 = guess.wrapping_sub(2 * 60 * 60);
        if let Some(tm) = localtime(guess2) {
            if tptr.tm_hour != (tm.tm_hour + 2) % 24 || tptr.tm_min != tm.tm_min || tptr.tm_sec != tm.tm_sec {
                guess2 -= ((tm.tm_hour - tptr.tm_hour) * 60 * 60 + (tm.tm_min - tptr.tm_min) * 60 + (tm.tm_sec - tptr.tm_sec)) as i64;
                if tptr.tm_mday != tm.tm_mday {
                    guess2 += 24 * 60 * 60;
                }
                if guess != guess2 {
                    if let Some(tm) = localtime(guess2) {
                        if tmcmp(tptr, &tm) == 0 {
                            return Ok(guess.min(guess2));
                        }
                    }
                }
            }
        }
    } else {
        guess2 = guess.wrapping_add(2 * 60 * 60);
        if let Some(tm) = localtime(guess2) {
            if (tptr.tm_hour + 2) % 24 != tm.tm_hour || tptr.tm_min != tm.tm_min || tptr.tm_sec != tm.tm_sec {
                guess2 -= ((tm.tm_hour - tptr.tm_hour) * 60 * 60 + (tm.tm_min - tptr.tm_min) * 60 + (tm.tm_sec - tptr.tm_sec)) as i64;
                if tptr.tm_mday != tm.tm_mday {
                    guess2 -= 24 * 60 * 60;
                }
                if guess != guess2 {
                    if let Some(tm) = localtime(guess2) {
                        if tmcmp(tptr, &tm) == 0 {
                            return Ok(guess.max(guess2));
                        }
                    }
                }
            }
        }
    }
    Ok(guess)
}

fn vtmcmp(a: &Vtm, b: &Vtm) -> i32 {
    use std::cmp::Ordering::*;
    let o = a
        .year
        .cmp(&b.year)
        .then(a.mon.cmp(&b.mon))
        .then(a.mday.cmp(&b.mday))
        .then(a.hour.cmp(&b.hour))
        .then(a.min.cmp(&b.min))
        .then(a.sec.cmp(&b.sec))
        .then(a.frac.cmp(&b.frac));
    match o {
        Less => -1,
        Equal => 0,
        Greater => 1,
    }
}

fn small_vtm_sub(v1: &Vtm, v2: &Vtm) -> i64 {
    let mut off = (v1.sec - v2.sec) as i64;
    off += (v1.min - v2.min) as i64 * 60;
    off += (v1.hour - v2.hour) as i64 * 3600;
    if v1.year != v2.year {
        off += if v1.year < v2.year { -24 * 3600 } else { 24 * 3600 };
    } else if v1.mon != v2.mon {
        off += if v1.mon < v2.mon { -24 * 3600 } else { 24 * 3600 };
    } else if v1.mday != v2.mday {
        off += if v1.mday < v2.mday { -24 * 3600 } else { 24 * 3600 };
    }
    off
}

/// `timelocalw`: whole seconds of the wall clock `vtm` in the host zone.
/// `None`: "localtimew error".
pub fn timelocalw(vtm: &Vtm) -> Option<BigInt> {
    if let Some(ty) = (&vtm.year - BigInt::from(1900)).to_i32() {
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        tm.tm_year = ty;
        tm.tm_mon = vtm.mon - 1;
        tm.tm_mday = vtm.mday;
        tm.tm_hour = vtm.hour;
        tm.tm_min = vtm.min;
        tm.tm_sec = vtm.sec;
        tm.tm_isdst = if vtm.isdst == VTM_ISDST_INITVAL { -1 } else { vtm.isdst };
        if let Ok(t) = find_time_t(&tm) {
            return Some(BigInt::from(t));
        }
    }
    // no_localtime
    let lt = |s: &BigInt| localtimew(&RTime { secs: s.clone(), frac: vtm.frac.clone() });
    let mut timew1 = timegmw(vtm);
    let mut vtm1 = lt(&timew1)?;
    let mut n = vtmcmp(vtm, &vtm1);
    if n == 0 {
        timew1 -= 12 * 3600;
        vtm1 = lt(&timew1)?;
        n = 1;
    }
    let (mut timew2, mut vtm2);
    if n < 0 {
        timew2 = timew1.clone();
        vtm2 = vtm1;
        timew1 -= 24 * 3600;
        vtm1 = lt(&timew1)?;
    } else {
        timew2 = &timew1 + 24 * 3600;
        vtm2 = lt(&timew2)?;
    }
    timew1 += small_vtm_sub(vtm, &vtm1);
    timew2 += small_vtm_sub(vtm, &vtm2);
    if timew1 == timew2 {
        return Some(timew1);
    }
    vtm1 = lt(&timew1)?;
    if vtm.hour != vtm1.hour || vtm.min != vtm1.min || vtm.sec != vtm1.sec {
        return Some(timew2);
    }
    vtm2 = lt(&timew2)?;
    if vtm.hour != vtm2.hour || vtm.min != vtm2.min || vtm.sec != vtm2.sec {
        return Some(timew1);
    }
    if vtm.isdst != 0 {
        Some(if vtm1.utc_offset < vtm2.utc_offset { timew2 } else { timew1 })
    } else {
        Some(if vtm1.utc_offset < vtm2.utc_offset { timew1 } else { timew2 })
    }
}

/// `time_arg` for `Time.utc`/`Time.local(year, mon, day, hour, min, sec,
/// usec)`: each part is range-checked, then the month and day are
/// normalised (Feb 30 is Mar 2, Apr 31 is May 1). `None`: ArgumentError.
pub fn time_arg(year: BigInt, mon: i64, mday: i64, hour: i64, min: i64, sec: i64, frac: &str) -> Option<Vtm> {
    // obj2ubits: an int that fits the bit width.
    let ubits = |v: i64, bits: u32| -> Option<i32> {
        let v = i32::try_from(v).ok()?;
        let mask = (1i64 << bits) - 1;
        ((v as i64) & mask == v as i64).then_some(v)
    };
    let mut mon = ubits(mon, 4)?;
    let mut mday = ubits(mday, 5)?;
    match mon {
        2 => {
            let mday2 = if leap_year_v_p(&year) { 29 } else { 28 };
            if mday > mday2 {
                mday -= mday2;
                mon += 1;
            }
        }
        4 | 6 | 9 | 11 => {
            if mday == 31 {
                mon += 1;
                mday = 1;
            }
        }
        _ => {}
    }
    let hour = ubits(hour, 5)?;
    let min = ubits(min, 6)?;
    let sec = ubits(sec, 6)?;
    // validate_vtm
    if !(1..=12).contains(&mon) || !(1..=31).contains(&mday) || !(0..=24).contains(&hour) {
        return None;
    }
    if min > if hour == 24 { 0 } else { 59 } || sec > if hour == 24 { 0 } else { 60 } {
        return None;
    }
    Some(Vtm { year, mon, mday, hour, min, sec, frac: trim_frac(frac), wday: 7, yday: 0, isdst: VTM_ISDST_INITVAL, utc_offset: 0, zone: None })
}

/// `Time.utc(...)` of checked parts.
pub fn time_utc(vtm: &Vtm) -> RTime {
    RTime { secs: timegmw(vtm), frac: vtm.frac.clone() }
}

/// `Time.local(...)` of checked parts. `None`: "localtimew error".
pub fn time_local(vtm: &Vtm) -> Option<RTime> {
    Some(RTime { secs: timelocalw(vtm)?, frac: vtm.frac.clone() })
}

impl From<chrono::NaiveDateTime> for RTime {
    fn from(t: chrono::NaiveDateTime) -> RTime {
        RTime::from_naive(t)
    }
}

impl PartialEq<chrono::NaiveDateTime> for RTime {
    fn eq(&self, o: &chrono::NaiveDateTime) -> bool {
        *self == RTime::from_naive(*o)
    }
}

impl PartialOrd<chrono::NaiveDateTime> for RTime {
    fn partial_cmp(&self, o: &chrono::NaiveDateTime) -> Option<std::cmp::Ordering> {
        Some(self.cmp(&RTime::from_naive(*o)))
    }
}

impl PartialEq<RTime> for chrono::NaiveDateTime {
    fn eq(&self, o: &RTime) -> bool {
        RTime::from_naive(*self) == *o
    }
}

impl PartialOrd<RTime> for chrono::NaiveDateTime {
    fn partial_cmp(&self, o: &RTime) -> Option<std::cmp::Ordering> {
        Some(RTime::from_naive(*self).cmp(o))
    }
}

impl std::ops::Add<chrono::Duration> for RTime {
    type Output = RTime;
    fn add(self, d: chrono::Duration) -> RTime {
        self.add_nanos(d.num_seconds() as i128 * 1_000_000_000 + d.subsec_nanos() as i128)
    }
}

impl std::ops::Sub<chrono::Duration> for RTime {
    type Output = RTime;
    fn sub(self, d: chrono::Duration) -> RTime {
        self.add_nanos(-(d.num_seconds() as i128 * 1_000_000_000 + d.subsec_nanos() as i128))
    }
}

/// `Float#to_i` (truncation toward zero), any size. `None`: FloatDomainError.
pub fn float_to_i(f: f64) -> Option<BigInt> {
    <BigInt as num_traits::FromPrimitive>::from_f64(f.trunc())
}

/// The low 64 bits (two's complement) of an Integer: what `pack` keeps of it.
pub fn wrap_i64(v: &BigInt) -> i64 {
    let m = v.mod_floor(&(BigInt::from(1) << 64u32));
    m.to_u64().unwrap_or(0) as i64
}

/// `Float#to_i` of a finite Float, wrapped to 64 bits.
pub fn float_to_i64_wrapped(f: f64) -> i64 {
    float_to_i(f).map_or(0, |v| wrap_i64(&v))
}

/// `ldexp(d, e)`.
fn ldexp(d: f64, e: i64) -> f64 {
    let mut d = d;
    let mut e = e;
    while e > 0 {
        let s = e.min(1000);
        d *= 2f64.powi(s as i32);
        e -= s;
    }
    while e < 0 {
        let s = (-e).min(1000);
        d /= 2f64.powi(s as i32);
        e += s;
    }
    d
}

/// bignum.c `big2dbl` (32-bit digits): the top 54 bits summed as doubles,
/// the 55th rounded up only when a lower bit is set, then scaled.
pub fn big2dbl(x: &BigInt) -> f64 {
    let ds = x.magnitude().to_u32_digits();
    let mut i = ds.len() as i64;
    let mut d = 0.0f64;
    if i > 0 {
        let mut bits = i * 32 - ds[(i - 1) as usize].leading_zeros() as i64;
        let mut lo = 0i64;
        if bits > 53 + 1024 {
            d = f64::INFINITY;
        } else {
            if bits > 53 + 1 {
                bits -= 53 + 1;
                lo = bits / 32;
            } else {
                bits = 0;
            }
            i -= 1;
            while i > lo {
                d = ds[i as usize] as f64 + 4294967296.0 * d;
                i -= 1;
            }
            let mut dl = ds[i as usize];
            if bits != 0 {
                let b = (bits % 32) as u32;
                if dl & (1u32 << b) != 0 {
                    let mut carry = (dl & !(u32::MAX << b)) != 0;
                    if !carry {
                        let mut j = i;
                        while j > 0 {
                            j -= 1;
                            if ds[j as usize] != 0 {
                                carry = true;
                                break;
                            }
                        }
                    }
                    if carry {
                        let mask = u32::MAX << b;
                        let bit = 1u32 << b;
                        dl &= mask;
                        dl = dl.wrapping_add(bit);
                        if dl == 0 {
                            d += 1.0;
                        }
                    }
                }
            }
            d = dl as f64 + 4294967296.0 * d;
            if lo != 0 {
                d = ldexp(d, lo * 32);
            }
        }
    }
    if x.is_negative() {
        -d
    } else {
        d
    }
}

/// `big_shift(x, n)`: n > 0 shifts right (floor), n < 0 left.
fn big_shift(x: &BigInt, n: i64) -> BigInt {
    if n < 0 {
        x << ((-n) as u64)
    } else if n > 0 {
        x.div_floor(&(BigInt::from(1) << (n as u64)))
    } else {
        x.clone()
    }
}

/// bignum.c `big_fdiv_int(x, y)` (y > 0).
fn big_fdiv_int(x: &BigInt, y: &BigInt) -> f64 {
    let ey = y.bits() as i64 - 64;
    let y = big_shift(y, ey);
    big_fdiv(x, &y, ey)
}

/// bignum.c `big_fdiv_float(x, y)` for a finite positive Float y.
fn big_fdiv_float(x: &BigInt, y: f64) -> f64 {
    // frexp: y = m * 2**i, 0.5 <= m < 1; y' = m * 2**53 exactly
    let bits = y.to_bits();
    let e = ((bits >> 52) & 0x7ff) as i64;
    let i = e - 1022;
    let mant = (bits & ((1u64 << 52) - 1)) | (1u64 << 52);
    big_fdiv(x, &BigInt::from(mant), i - 53)
}

/// bignum.c `big_fdiv(x, y, ey)`.
fn big_fdiv(x: &BigInt, y: &BigInt, ey: i64) -> f64 {
    let mut ex = x.bits() as i64 - 128;
    if ex > 32 {
        ex -= 32;
    } else if ex > 0 {
        ex = 0;
    }
    let x = big_shift(x, ex);
    let z = &x / y;
    ldexp(big2dbl(&z), ex - ey)
}

/// A 64-bit value Ruby keeps as a Fixnum ([-2**62, 2**62)).
pub fn fixnum_i64(v: i64) -> bool {
    (-(1i64 << 62)..(1i64 << 62)).contains(&v)
}

fn fixnum_p(v: &BigInt) -> bool {
    let lim = BigInt::from(1) << 62u32;
    *v >= -lim.clone() && *v < lim
}

/// `Rational(num, den).to_f` (reduced, den > 0): `rb_int_fdiv_double`.
fn rat_to_f(num: &BigInt, den: &BigInt) -> f64 {
    if fixnum_p(num) {
        if fixnum_p(den) {
            num.to_i64().unwrap() as f64 / den.to_i64().unwrap() as f64
        } else {
            big_fdiv_int(num, den)
        }
    } else {
        let dx = big2dbl(num);
        if fixnum_p(den) {
            if dx.is_infinite() {
                big_fdiv_int(num, den)
            } else {
                dx / den.to_i64().unwrap() as f64
            }
        } else {
            big_fdiv_int(num, den)
        }
    }
}

impl RTime {
    /// The fraction as (whole nanoseconds, the digits below them).
    fn frac_ns(&self) -> (i128, &str) {
        let ns = self.nsec() as i128;
        (ns, self.frac.get(9..).unwrap_or(""))
    }

    pub fn add_nanos(&self, d: i128) -> RTime {
        let (ns, rest) = self.frac_ns();
        let total = ns + d;
        let secs = &self.secs + BigInt::from(total.div_euclid(1_000_000_000));
        let ns = total.rem_euclid(1_000_000_000);
        RTime::new(secs, &format!("{ns:09}{rest}"))
    }

    pub fn add_secs_big(&self, s: &BigInt) -> RTime {
        RTime { secs: &self.secs + s, frac: self.frac.clone() }
    }

    /// `Time#-`: the difference of the nanosecond `timew`s to a Float
    /// (`rb_time_unmagnify_to_float`): an Integer is `fdiv(1e9)`, a Rational
    /// (a part below the nanosecond) is `(v / 10**9).to_f`.
    pub fn minus(&self, o: &RTime) -> f64 {
        let k = self.frac.len().max(o.frac.len()).max(9);
        let pad = |f: &str| -> BigInt {
            let mut d = f.to_string();
            while d.len() < k {
                d.push('0');
            }
            d.parse().unwrap_or_default()
        };
        // nanoseconds as num / 10**(k-9)
        let den = BigInt::from(10).pow((k - 9) as u32);
        let num = (&self.secs - &o.secs) * BigInt::from(10).pow(k as u32) + pad(&self.frac) - pad(&o.frac);
        let g = num.gcd(&den);
        let (num, den) = if g.is_zero() { (num, den) } else { (&num / &g, &den / &g) };
        if den == BigInt::from(1) {
            if fixnum_p(&num) {
                // FIXWV: an exact multiple is `(double)c`, else Float / Float
                let a = num.to_i64().unwrap();
                let c = a / 1_000_000_000;
                if c * 1_000_000_000 == a {
                    return c as f64;
                }
                return a as f64 / 1e9;
            }
            // a Bignum: Integer#fdiv(1e9) (`rb_big_fdiv_double`)
            let dx = big2dbl(&num);
            if dx.is_infinite() {
                return big_fdiv_float(&num, 1e9);
            }
            return dx / 1e9;
        }
        let den = den * 1_000_000_000i64;
        let g = num.gcd(&den);
        rat_to_f(&(&num / &g), &(&den / &g))
    }

    /// `Time#to_i`.
    pub fn to_i(&self) -> BigInt {
        self.secs.clone()
    }

    /// The UTC parts (`Time#utc` then `year`, `yday`, ...).
    pub fn utc(&self) -> Vtm {
        gmtimew(&self.secs, &self.frac)
    }

    /// `Time#yday` of a UTC Time.
    pub fn yday(&self) -> i32 {
        self.utc().yday
    }

    /// `Time#strftime` of a UTC Time for `%a %b %d %e %H %M %S %Y %m %j %Z %%`.
    pub fn strftime(&self, fmt: &str) -> String {
        const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        const MONS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        let v = self.utc();
        let mut out = String::new();
        let mut it = fmt.chars();
        while let Some(c) = it.next() {
            if c != '%' {
                out.push(c);
                continue;
            }
            match it.next() {
                Some('a') => out += DAYS[v.wday as usize],
                Some('b') => out += MONS[(v.mon - 1) as usize],
                Some('d') => out += &format!("{:02}", v.mday),
                Some('e') => out += &format!("{:2}", v.mday),
                Some('H') => out += &format!("{:02}", v.hour),
                Some('M') => out += &format!("{:02}", v.min),
                Some('S') => out += &format!("{:02}", v.sec),
                Some('m') => out += &format!("{:02}", v.mon),
                Some('j') => out += &format!("{:03}", v.yday),
                Some('Y') => out += &ruby_year(&v.year),
                Some('Z') => out += "UTC",
                Some('%') => out.push('%'),
                Some(o) => {
                    out.push('%');
                    out.push(o);
                }
                None => out.push('%'),
            }
        }
        out
    }
}

/// `Time.gm(*(DateTime.new(t.year, t.month, t.day) + 1).values_at(:year, :month, :day))`
/// of a UTC Time: the next calendar day by the ITALY reform (Julian before
/// 1582-10-15, the ten skipped days invalid), read back as a proleptic
/// Gregorian UTC midnight. `None`: Date::Error.
pub fn next_day_utc_italy(t: &RTime) -> Option<RTime> {
    let v = t.utc();
    let (y, m, d) = (v.year, v.mon, v.mday);
    let y1582 = y == BigInt::from(1582);
    if y1582 && m == 10 && (5..=14).contains(&d) {
        return None;
    }
    let (ny, nm, nd) = if y1582 && m == 10 && d == 4 {
        (y, 10, 15)
    } else {
        let julian = y < BigInt::from(1582) || (y1582 && (m < 10 || (m == 10 && d < 15)));
        let leap = if julian { y.mod_floor(&BigInt::from(4)).is_zero() } else { leap_year_v_p(&y) };
        let dim = if leap { LEAP_DAYS_IN_MONTH } else { COMMON_DAYS_IN_MONTH }[(m - 1) as usize];
        if d < dim {
            (y, m, d + 1)
        } else if m < 12 {
            (y, m + 1, 1)
        } else {
            (y + 1, 1, 1)
        }
    };
    Some(time_utc(&time_arg(ny, nm as i64, nd as i64, 0, 0, 0, "")?))
}

#[cfg(test)]
mod ruby_cmp {
    /// `Time#-` (bits), `.to_i`, the ITALY next day, `yday` and `strftime`
    /// of Sequel-loaded times against Ruby 2.7.8 (tests/fixtures/dst/
    /// minus-<zone>.tsv, run with `TZ=<zone>`; `MINUS_FILE` for another list).
    #[test]
    fn ruby_time_ops() {
        let f = match (std::env::var("MINUS_FILE"), std::env::var("TZ")) {
            (Ok(f), _) => f,
            (_, Ok(tz)) => format!("{}/tests/fixtures/dst/minus-{}.tsv", env!("CARGO_MANIFEST_DIR"), tz.replace('/', "_")),
            _ => return,
        };
        let Ok(text) = std::fs::read_to_string(&f) else { return };
        let mut bad = Vec::new();
        for line in text.lines() {
            let c: Vec<&str> = line.split('\t').collect();
            let (a, b) = (crate::time::parse(c[0]).unwrap(), crate::time::parse(c[1]).unwrap());
            let d = a.minus(&b);
            let nd = super::next_day_utc_italy(&a).map_or("RAISE".to_string(), |t| (t + chrono::Duration::seconds(1)).strftime("%Y-%m-%d %H:%M:%S"));
            let got = [
                format!("{:016x}", d.to_bits()),
                super::float_to_i(d).unwrap().to_string(),
                nd,
                a.yday().to_string(),
                a.strftime("%a %b %d %H:%M:%S %Z %Y"),
            ];
            if got[..] != c[2..] {
                bad.push(format!("{line}\n  got {got:?}"));
            }
        }
        assert!(bad.is_empty(), "{} wrong:\n{}", bad.len(), bad[..bad.len().min(5)].join("\n"));
    }
}
