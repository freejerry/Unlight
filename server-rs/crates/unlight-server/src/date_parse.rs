//! `Date._parse(str, true)` of the date 3.0.3 gem Ruby 2.7.8 ships
//! (ext/date/date_parse.c without TIGHT_PARSER), as far as `Time.parse`
//! reads it: the fields `make_time` takes, and whether a zone was found
//! (Sequel's `Date._parse(v).has_key?(:offset)`).
//!
//! Each sub-parser matches its Onigmo pattern on the working copy, replaces
//! the match with one space and fills the hash, in date__parse's order.
//! Onigmo's `\d`/`\s` are ASCII, `\b` and `[[:alpha:]]` Unicode.

use num_bigint::BigInt;
use regex::Regex;
use std::sync::LazyLock;

/// The parsed fields (`nil` is `None`).
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Parsed {
    pub year: Option<BigInt>,
    pub yday: Option<i128>,
    pub mon: Option<i128>,
    pub mday: Option<i128>,
    pub hour: Option<i128>,
    pub min: Option<i128>,
    pub sec: Option<i128>,
    /// The fraction's digits (`Rational(digits, 10**len)`).
    pub sec_fraction: Option<String>,
    pub zone: Option<String>,
    pub wday: Option<i128>,
    pub cwyear: Option<BigInt>,
    pub cweek: Option<i128>,
    pub cwday: Option<i128>,
    /// `:offset` is set (to `date_zone_to_diff(zone)`, maybe nil) whenever a
    /// zone was found.
    pub has_offset: bool,
    bc: bool,
    comp: Option<bool>,
}

const S: &str = r"[ \t\n\x0B\x0C\r]";
const ABBR_DAYS: &str = "sun|mon|tue|wed|thu|fri|sat";
const ABBR_MONTHS: &str = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";

/// An Onigmo pattern written with `\d`, `\D`, `\s`, `\S` spelled out as ASCII
/// classes (`{s}` for `\s`, `{ns}` for `\S`).
fn re(src: &str, icase: bool) -> Regex {
    let src = src.replace("{s}", S).replace("{ns}", r"[^ \t\n\x0B\x0C\r]");
    Regex::new(&format!("{}{}", if icase { "(?i)" } else { "" }, src)).unwrap()
}

macro_rules! pat {
    ($name:ident, $src:expr, $icase:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| re(&$src, $icase));
    };
}

/// `str2num` without a bound (a year can be any Integer).
fn str2big(s: &str) -> BigInt {
    let t = s.trim_start_matches([' ', '\t', '\n', '\x0B', '\x0C', '\r']);
    let (neg, t) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let mut d = String::new();
    let mut prev_us = false;
    for (i, c) in t.bytes().enumerate() {
        match c {
            b'0'..=b'9' => {
                d.push(c as char);
                prev_us = false;
            }
            b'_' if i > 0 && !prev_us => prev_us = true,
            _ => break,
        }
    }
    let v: BigInt = if d.is_empty() { BigInt::from(0) } else { d.parse().unwrap() };
    if neg { -v } else { v }
}

/// `rb_str_to_inum(s, 10, 0)`: leading space, a sign, digits (underscores between).
fn str2num(s: &str) -> i128 {
    let t = s.trim_start_matches([' ', '\t', '\n', '\x0B', '\x0C', '\r']);
    let (neg, t) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let mut v: i128 = 0;
    let mut prev_us = false;
    for (i, c) in t.bytes().enumerate() {
        match c {
            b'0'..=b'9' => {
                v = v.saturating_mul(10).saturating_add((c - b'0') as i128);
                prev_us = false;
            }
            b'_' if i > 0 && !prev_us => prev_us = true,
            _ => break,
        }
    }
    if neg { -v } else { v }
}

fn day_num(s: &str) -> i128 {
    let l = s.to_ascii_lowercase();
    ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].iter().position(|d| l.starts_with(d)).unwrap_or(7) as i128
}

fn mon_num(s: &str) -> i128 {
    let l = s.to_ascii_lowercase();
    let m = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    m.iter().position(|d| l.starts_with(d)).unwrap_or(12) as i128 + 1
}

/// Captures copied out before `sub` replaces the match.
pub struct Caps<'a>(&'a [Option<String>]);

impl Caps<'_> {
    fn get(&self, i: usize) -> Option<&str> {
        self.0.get(i).and_then(|s| s.as_deref())
    }
}

/// `subx`: the first match is replaced by one space, then handed to `cb`.
fn sub(str: &mut String, pat: &Regex, h: &mut Parsed, cb: impl FnOnce(&Caps, &mut Parsed)) -> bool {
    let Some(c) = pat.captures(str) else { return false };
    let r = c.get(0).unwrap().range();
    let owned: Vec<Option<String>> = (0..c.len()).map(|i| c.get(i).map(|m| m.as_str().to_string())).collect();
    str.replace_range(r, " ");
    cb(&Caps(&owned), h);
    true
}

fn digits(s: &[u8]) -> usize {
    s.iter().take_while(|b| b.is_ascii_digit()).count()
}

fn is_sign(b: u8) -> bool {
    b == b'-' || b == b'+'
}

/// `s3e(hash, y, m, d, bc)`.
fn s3e(h: &mut Parsed, y: Option<String>, m: Option<String>, d: Option<String>, bc: bool) {
    let (mut y, mut d) = (y, d);
    // `m = f_to_s(m)` unless a String: nil becomes "".
    let mut m = Some(m.unwrap_or_default());
    let mut c: Option<bool> = None;

    if y.is_some() && m.is_some() && d.is_none() {
        let (oy, om, od) = (y.take(), m.take(), d.take());
        y = od;
        m = oy;
        d = om;
    }

    if y.is_none() {
        if d.as_ref().is_some_and(|d| d.len() > 2) {
            y = d.take();
        }
        if d.as_ref().is_some_and(|d| d.starts_with('\'')) {
            y = d.take();
        }
    }

    if let Some(ys) = y.clone() {
        let b = ys.as_bytes();
        let mut s = 0;
        while s < b.len() && !is_sign(b[s]) && !b[s].is_ascii_digit() {
            s += 1;
        }
        if s < b.len() {
            let bp = s;
            if is_sign(b[s]) {
                s += 1;
            }
            let ep = s + digits(&b[s..]);
            if ep < b.len() {
                y = d.take();
                d = Some(ys[bp..ep].to_string());
            }
        }
    }

    if let Some(ms) = m.clone() {
        if ms.starts_with('\'') || ms.len() > 2 {
            // us -> be
            let (oy, om, od) = (y.take(), m.take(), d.take());
            y = om;
            m = od;
            d = oy;
        }
    }

    if let Some(ds) = d.clone() {
        if ds.starts_with('\'') || ds.len() > 2 {
            let (oy, od) = (y.take(), d.take());
            y = od;
            d = oy;
        }
    }

    if let Some(ys) = &y {
        let b = ys.as_bytes();
        let mut s = 0;
        while s < b.len() && !is_sign(b[s]) && !b[s].is_ascii_digit() {
            s += 1;
        }
        if s < b.len() {
            let bp = s;
            if is_sign(b[s]) {
                s += 1;
                c = Some(false);
            }
            let l = digits(&b[s..]);
            let ep = s + l;
            if l > 2 {
                c = Some(false);
            }
            h.year = Some(str2big(&ys[bp..ep]));
        }
    }

    if bc {
        h.bc = true;
    }

    if let Some(ms) = &m {
        let b = ms.as_bytes();
        let s = b.iter().position(|c| c.is_ascii_digit());
        if let Some(s) = s {
            h.mon = Some(str2num(&ms[s..s + digits(&b[s..])]));
        }
    }

    if let Some(ds) = &d {
        let b = ds.as_bytes();
        if let Some(s) = b.iter().position(|c| c.is_ascii_digit()) {
            h.mday = Some(str2num(&ds[s..s + digits(&b[s..])]));
        }
    }

    if let Some(c) = c {
        h.comp = Some(c);
    }
}

pat!(GSUB, r"[^\-+',./:@\p{Alphabetic}\p{Nd}\[\]]+", false);
pat!(DAY, format!(r"\b({ABBR_DAYS})[^\-/0-9 \t\n\x0B\x0C\r]*"), true);
pat!(
    TIME,
    concat!(
        r"(",
        r"(?:[0-9]+{s}*:{s}*[0-9]+(?:{s}*:{s}*[0-9]+(?:[,.][0-9]*)?)?",
        r"|[0-9]+{s}*h(?:{s}*[0-9]+m?(?:{s}*[0-9]+s?)?)?)",
        r"(?:{s}*[ap](?:m\b|\.m\.))?",
        r"|[0-9]+{s}*[ap](?:m\b|\.m\.)",
        r")",
        r"(?:{s}*(",
        r"(?:gmt|utc?)?[\-+][0-9]+(?:[,.:][0-9]+(?::[0-9]+)?)?",
        r"|(?-i:[\p{Alphabetic}.{s}]+)(?:standard|daylight){s}time\b",
        r"|(?-i:\p{Alphabetic}+)(?:{s}dst)?\b",
        r"))?"
    ),
    true
);
pat!(
    TIME2,
    r"\A([0-9]+)h?(?:{s}*:?{s}*([0-9]+)m?(?:{s}*:?{s}*([0-9]+)(?:[,.]([0-9]+))?s?)?)?(?:{s}*([ap])(?:m\b|\.m\.))?",
    true
);
pat!(
    EU,
    format!(
        r"('?[0-9]+)[^\-0-9 \t\n\x0B\x0C\r]*{{s}}*({ABBR_MONTHS})[^\-0-9 \t\n\x0B\x0C\r']*(?:{{s}}*(c(?:e|\.e\.)|b(?:ce|\.c\.e\.)|a(?:d|\.d\.)|b(?:c|\.c\.))?{{s}}*('?-?[0-9]+(?:(?:st|nd|rd|th)\b)?))?"
    ),
    true
);
pat!(
    US,
    format!(
        r"\b({ABBR_MONTHS})[^\-0-9 \t\n\x0B\x0C\r']*{{s}}*('?[0-9]+)[^\-0-9 \t\n\x0B\x0C\r']*(?:{{s}}*,?{{s}}*(c(?:e|\.e\.)|b(?:ce|\.c\.e\.)|a(?:d|\.d\.)|b(?:c|\.c\.))?{{s}}*('?-?[0-9]+))?"
    ),
    true
);
pat!(ISO, r"('?[\-+]?[0-9]+)-([0-9]+)-('?-?[0-9]+)", false);
pat!(ISO21, r"\b([0-9]{2}|[0-9]{4})?-?w([0-9]{2})(?:-?([0-9]))?\b", true);
pat!(ISO22, r"-w-([0-9])\b", true);
pat!(ISO23, r"--([0-9]{2})?-([0-9]{2})\b", false);
pat!(ISO24, r"--([0-9]{2})([0-9]{2})?\b", false);
pat!(ISO25_0, r"[,.]([0-9]{2}|[0-9]{4})-[0-9]{3}\b", false);
pat!(ISO25, r"\b([0-9]{2}|[0-9]{4})-([0-9]{3})\b", false);
pat!(ISO26_0, r"[0-9]-[0-9]{3}\b", false);
pat!(ISO26, r"\b-([0-9]{3})\b", false);
pat!(JIS, r"\b([mtshr])([0-9]+)\.([0-9]+)\.([0-9]+)", true);
pat!(VMS11, format!(r"('?-?[0-9]+)-({ABBR_MONTHS})[^\-/.]*-('?-?[0-9]+)"), true);
pat!(VMS12, format!(r"\b({ABBR_MONTHS})[^\-/.]*-('?-?[0-9]+)(?:-('?-?[0-9]+))?"), true);
pat!(SLA, r"('?-?[0-9]+)/{s}*('?[0-9]+)(?:[^0-9]{s}*('?-?[0-9]+))?", true);
pat!(DOT, r"('?-?[0-9]+)\.{s}*('?[0-9]+)\.{s}*('?-?[0-9]+)", true);
pat!(YEAR, r"'([0-9]+)\b", false);
pat!(MON, format!(r"\b({ABBR_MONTHS})[^ \t\n\x0B\x0C\r]*"), true);
pat!(MDAY, r"([0-9]+)(st|nd|rd|th)\b", true);
pat!(
    DDD,
    r"([\-+]?)([0-9]{2,14})(?:{s}*t?{s}*([0-9]{2,6})?(?:[,.]([0-9]*))?)?(?:{s}*(z\b|[\-+][0-9]{1,4}\b|\[[\-+]?[0-9][^\]]*\]))?",
    true
);
pat!(BC, r"\b(bc\b|bce\b|b\.c\.|b\.c\.e\.)", true);
pat!(FRAG, r"\A{s}*([0-9]{1,2}){s}*\z", true);

const C_ALPHA: u8 = 1;
const C_DIGIT: u8 = 2;
const C_DASH: u8 = 4;
const C_DOT: u8 = 8;
const C_SLASH: u8 = 16;

/// `check_class`: C `isalpha`/`isdigit` on the bytes (ASCII).
fn class(s: &str) -> u8 {
    let mut f = 0;
    for b in s.bytes() {
        if b.is_ascii_alphabetic() {
            f |= C_ALPHA;
        }
        if b.is_ascii_digit() {
            f |= C_DIGIT;
        }
        match b {
            b'-' => f |= C_DASH,
            b'.' => f |= C_DOT,
            b'/' => f |= C_SLASH,
            _ => {}
        }
    }
    f
}

fn have(s: &str, x: u8) -> bool {
    class(s) & x == x
}

fn sec_fraction(f: &str) -> String {
    f.to_string()
}

fn parse_time(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &TIME, h, |c, h| {
        if let Some(z) = c.get(2) {
            h.zone = Some(z.to_string());
        }
        let s1 = c.get(1).unwrap_or("");
        let Some(m) = TIME2.captures(s1) else { return };
        let mut hr = str2num(&m[1]);
        let min = m.get(2).map(|x| str2num(x.as_str()));
        let sec = m.get(3).map(|x| str2num(x.as_str()));
        let f = m.get(4).map(|x| sec_fraction(x.as_str()));
        if let Some(p) = m.get(5) {
            // `NUM2INT(h) % 12` (C remainder of an int)
            let mut ih = (hr as i32) % 12;
            if p.as_str().eq_ignore_ascii_case("p") {
                ih += 12;
            }
            hr = ih as i128;
        }
        h.hour = Some(hr);
        if min.is_some() {
            h.min = min;
        }
        if sec.is_some() {
            h.sec = sec;
        }
        if f.is_some() {
            h.sec_fraction = f;
        }
    })
}

fn bc_of(b: Option<&str>) -> bool {
    b.and_then(|b| b.bytes().next()).is_some_and(|c| c == b'B' || c == b'b')
}

fn own(s: Option<&str>) -> Option<String> {
    s.map(str::to_string)
}

fn parse_eu(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &EU, h, |c, h| {
        let mon = mon_num(c.get(2).unwrap_or(""));
        s3e(h, own(c.get(4)), Some(mon.to_string()), own(c.get(1)), bc_of(c.get(3)));
    })
}

fn parse_us(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &US, h, |c, h| {
        let mon = mon_num(c.get(1).unwrap_or(""));
        s3e(h, own(c.get(4)), Some(mon.to_string()), own(c.get(2)), bc_of(c.get(3)));
    })
}

fn parse_iso(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &ISO, h, |c, h| s3e(h, own(c.get(1)), own(c.get(2)), own(c.get(3)), false))
}

fn parse_iso2(str: &mut String, h: &mut Parsed) -> bool {
    if sub(str, &ISO21, h, |c, h| {
        if let Some(y) = c.get(1) {
            h.cwyear = Some(str2big(y));
        }
        h.cweek = Some(str2num(c.get(2).unwrap_or("")));
        if let Some(d) = c.get(3) {
            h.cwday = Some(str2num(d));
        }
    }) {
        return true;
    }
    if sub(str, &ISO22, h, |c, h| h.cwday = Some(str2num(c.get(1).unwrap_or("")))) {
        return true;
    }
    if sub(str, &ISO23, h, |c, h| {
        if let Some(m) = c.get(1) {
            h.mon = Some(str2num(m));
        }
        h.mday = Some(str2num(c.get(2).unwrap_or("")));
    }) {
        return true;
    }
    if sub(str, &ISO24, h, |c, h| {
        h.mon = Some(str2num(c.get(1).unwrap_or("")));
        if let Some(d) = c.get(2) {
            h.mday = Some(str2num(d));
        }
    }) {
        return true;
    }
    if !ISO25_0.is_match(str)
        && sub(str, &ISO25, h, |c, h| {
            h.year = Some(str2big(c.get(1).unwrap_or("")));
            h.yday = Some(str2num(c.get(2).unwrap_or("")));
        })
    {
        return true;
    }
    if !ISO26_0.is_match(str) && sub(str, &ISO26, h, |c, h| h.yday = Some(str2num(c.get(1).unwrap_or("")))) {
        return true;
    }
    false
}

fn gengo(c: u8) -> i128 {
    match c.to_ascii_uppercase() {
        b'M' => 1867,
        b'T' => 1911,
        b'S' => 1925,
        b'H' => 1988,
        b'R' => 2018,
        _ => 0,
    }
}

fn parse_jis(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &JIS, h, |c, h| {
        let ep = gengo(c.get(1).unwrap_or(" ").as_bytes()[0]);
        h.year = Some(str2big(c.get(2).unwrap_or("")) + ep);
        h.mon = Some(str2num(c.get(3).unwrap_or("")));
        h.mday = Some(str2num(c.get(4).unwrap_or("")));
    })
}

fn parse_vms(str: &mut String, h: &mut Parsed) -> bool {
    if sub(str, &VMS11, h, |c, h| {
        let mon = mon_num(c.get(2).unwrap_or(""));
        s3e(h, own(c.get(3)), Some(mon.to_string()), own(c.get(1)), false);
    }) {
        return true;
    }
    sub(str, &VMS12, h, |c, h| {
        let mon = mon_num(c.get(1).unwrap_or(""));
        s3e(h, own(c.get(3)), Some(mon.to_string()), own(c.get(2)), false);
    })
}

fn parse_sla(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &SLA, h, |c, h| s3e(h, own(c.get(1)), own(c.get(2)), own(c.get(3)), false))
}

fn parse_dot(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &DOT, h, |c, h| s3e(h, own(c.get(1)), own(c.get(2)), own(c.get(3)), false))
}

fn n2i(s: &[u8], f: usize, w: usize) -> i128 {
    let mut v: i32 = 0;
    for &b in &s[f..f + w] {
        v = v.wrapping_mul(10).wrapping_add((b as i32) - ('0' as i32));
    }
    v as i128
}

fn parse_ddd(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &DDD, h, |c, h| {
        let s1 = c.get(1);
        let s2 = c.get(2).unwrap_or("").as_bytes();
        let s3 = c.get(3);
        let s4 = c.get(4);
        let s5 = c.get(5);
        let l2 = s2.len();
        let neg = s1.is_some_and(|s| s.starts_with('-'));
        let time_only = s3.is_none() && s4.is_some();
        match l2 {
            2 => {
                if time_only {
                    h.sec = Some(n2i(s2, l2 - 2, 2));
                } else {
                    h.mday = Some(n2i(s2, 0, 2));
                }
            }
            4 => {
                if time_only {
                    h.sec = Some(n2i(s2, l2 - 2, 2));
                    h.min = Some(n2i(s2, l2 - 4, 2));
                } else {
                    h.mon = Some(n2i(s2, 0, 2));
                    h.mday = Some(n2i(s2, 2, 2));
                }
            }
            6 => {
                if time_only {
                    h.sec = Some(n2i(s2, l2 - 2, 2));
                    h.min = Some(n2i(s2, l2 - 4, 2));
                    h.hour = Some(n2i(s2, l2 - 6, 2));
                } else {
                    let y = n2i(s2, 0, 2);
                    h.year = Some(BigInt::from(if neg { -y } else { y }));
                    h.mon = Some(n2i(s2, 2, 2));
                    h.mday = Some(n2i(s2, 4, 2));
                }
            }
            8 | 10 | 12 | 14 => {
                if time_only {
                    h.sec = Some(n2i(s2, l2 - 2, 2));
                    h.min = Some(n2i(s2, l2 - 4, 2));
                    h.hour = Some(n2i(s2, l2 - 6, 2));
                    h.mday = Some(n2i(s2, l2 - 8, 2));
                    if l2 >= 10 {
                        h.mon = Some(n2i(s2, l2 - 10, 2));
                    }
                    if l2 == 12 {
                        let y = n2i(s2, l2 - 12, 2);
                        h.year = Some(BigInt::from(if neg { -y } else { y }));
                    }
                    if l2 == 14 {
                        let y = n2i(s2, l2 - 14, 4);
                        h.year = Some(BigInt::from(if neg { -y } else { y }));
                        h.comp = Some(false);
                    }
                } else {
                    let y = n2i(s2, 0, 4);
                    h.year = Some(BigInt::from(if neg { -y } else { y }));
                    h.mon = Some(n2i(s2, 4, 2));
                    h.mday = Some(n2i(s2, 6, 2));
                    if l2 >= 10 {
                        h.hour = Some(n2i(s2, 8, 2));
                    }
                    if l2 >= 12 {
                        h.min = Some(n2i(s2, 10, 2));
                    }
                    if l2 >= 14 {
                        h.sec = Some(n2i(s2, 12, 2));
                    }
                    h.comp = Some(false);
                }
            }
            3 => {
                if time_only {
                    h.sec = Some(n2i(s2, l2 - 2, 2));
                    h.min = Some(n2i(s2, l2 - 3, 1));
                } else {
                    h.yday = Some(n2i(s2, 0, 3));
                }
            }
            5 => {
                if time_only {
                    h.sec = Some(n2i(s2, l2 - 2, 2));
                    h.min = Some(n2i(s2, l2 - 4, 2));
                    h.hour = Some(n2i(s2, l2 - 5, 1));
                } else {
                    let y = n2i(s2, 0, 2);
                    h.year = Some(BigInt::from(if neg { -y } else { y }));
                    h.yday = Some(n2i(s2, 2, 3));
                }
            }
            7 => {
                if time_only {
                    h.sec = Some(n2i(s2, l2 - 2, 2));
                    h.min = Some(n2i(s2, l2 - 4, 2));
                    h.hour = Some(n2i(s2, l2 - 6, 2));
                    h.mday = Some(n2i(s2, l2 - 7, 1));
                } else {
                    let y = n2i(s2, 0, 4);
                    h.year = Some(BigInt::from(if neg { -y } else { y }));
                    h.yday = Some(n2i(s2, 4, 3));
                }
            }
            _ => {}
        }
        if let Some(s3) = s3 {
            let b = s3.as_bytes();
            let l3 = b.len();
            if matches!(l3, 2 | 4 | 6) {
                if s4.is_some() {
                    h.sec = Some(n2i(b, l3 - 2, 2));
                    if l3 >= 4 {
                        h.min = Some(n2i(b, l3 - 4, 2));
                    }
                    if l3 >= 6 {
                        h.hour = Some(n2i(b, l3 - 6, 2));
                    }
                } else {
                    h.hour = Some(n2i(b, 0, 2));
                    if l3 >= 4 {
                        h.min = Some(n2i(b, 2, 2));
                    }
                    if l3 >= 6 {
                        h.sec = Some(n2i(b, 4, 2));
                    }
                }
            }
        }
        if let Some(s4) = s4 {
            h.sec_fraction = Some(sec_fraction(s4));
        }
        if let Some(s5) = s5 {
            h.zone = Some(s5.to_string());
            if let Some(inner) = s5.strip_prefix('[') {
                let inner = &inner[..inner.len() - 1];
                let zone = match inner.find(':') {
                    Some(i) => &inner[i + 1..],
                    None => inner,
                };
                h.zone = Some(zone.to_string());
                h.has_offset = true;
            }
        }
    })
}

fn parse_frag(str: &mut String, h: &mut Parsed) -> bool {
    sub(str, &FRAG, h, |c, h| {
        let s = c.get(1).unwrap_or("");
        if h.hour.is_some() && h.mday.is_none() {
            let n = str2num(s);
            if (1..=31).contains(&n) {
                h.mday = Some(n);
            }
        }
        if h.mday.is_some() && h.hour.is_none() {
            let n = str2num(s);
            if (0..=24).contains(&n) {
                h.hour = Some(n);
            }
        }
    })
}

/// `Date._parse(str, true)`; `Err` for a string over the 128-byte limit.
pub fn date_parse(s: &str) -> Result<Parsed, ()> {
    if s.len() > 128 {
        return Err(());
    }
    let mut str = GSUB.replace_all(s, " ").into_owned();
    let mut h = Parsed { comp: Some(true), ..Default::default() };

    if have(&str, C_ALPHA) {
        sub(&mut str, &DAY, &mut h, |c, h| h.wday = Some(day_num(c.get(1).unwrap_or(""))));
    }
    if have(&str, C_DIGIT) {
        parse_time(&mut str, &mut h);
    }

    'ok: {
        if have(&str, C_ALPHA | C_DIGIT) && (parse_eu(&mut str, &mut h) || parse_us(&mut str, &mut h)) {
            break 'ok;
        }
        if have(&str, C_DIGIT | C_DASH) && parse_iso(&mut str, &mut h) {
            break 'ok;
        }
        if have(&str, C_DIGIT | C_DOT) && parse_jis(&mut str, &mut h) {
            break 'ok;
        }
        if have(&str, C_ALPHA | C_DIGIT | C_DASH) && parse_vms(&mut str, &mut h) {
            break 'ok;
        }
        if have(&str, C_DIGIT | C_SLASH) && parse_sla(&mut str, &mut h) {
            break 'ok;
        }
        if have(&str, C_DIGIT | C_DOT) && parse_dot(&mut str, &mut h) {
            break 'ok;
        }
        if have(&str, C_DIGIT) && parse_iso2(&mut str, &mut h) {
            break 'ok;
        }
        if have(&str, C_DIGIT) && sub(&mut str, &YEAR, &mut h, |c, h| h.year = Some(str2big(c.get(1).unwrap_or("")))) {
            break 'ok;
        }
        if have(&str, C_ALPHA) && sub(&mut str, &MON, &mut h, |c, h| h.mon = Some(mon_num(c.get(1).unwrap_or("")))) {
            break 'ok;
        }
        if have(&str, C_DIGIT) && sub(&mut str, &MDAY, &mut h, |c, h| h.mday = Some(str2num(c.get(1).unwrap_or("")))) {
            break 'ok;
        }
        if have(&str, C_DIGIT) && parse_ddd(&mut str, &mut h) {
            break 'ok;
        }
    }

    if have(&str, C_ALPHA) {
        sub(&mut str, &BC, &mut h, |_, h| h.bc = true);
    }
    if have(&str, C_DIGIT) {
        parse_frag(&mut str, &mut h);
    }

    if std::mem::take(&mut h.bc) {
        if let Some(y) = h.cwyear.take() {
            h.cwyear = Some(-y + 1);
        }
        if let Some(y) = h.year.take() {
            h.year = Some(-y + 1);
        }
    }
    if h.comp.take() == Some(true) {
        use num_traits::ToPrimitive;
        let c = |y: &BigInt| y.to_i64().filter(|y| (0..=99).contains(y)).map(|y| BigInt::from(if y >= 69 { y + 1900 } else { y + 2000 }));
        if let Some(y) = h.cwyear.as_ref().and_then(c) {
            h.cwyear = Some(y);
        }
        if let Some(y) = h.year.as_ref().and_then(c) {
            h.year = Some(y);
        }
    }
    if h.zone.is_some() {
        h.has_offset = true;
    }
    Ok(h)
}
