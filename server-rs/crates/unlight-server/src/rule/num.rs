//! A Ruby Integer or Float. Hit points and damage are Integers until a
//! "x1.5" passive multiplies a damage by `1.5`; from then on the Ruby
//! arithmetic carries Floats (`10 - 4.5`, `5.5 / 2`, `"5.5"`), so the values
//! that can meet one are kept as `Num` and follow Ruby's rules: Integer
//! division floors, any Float operand makes a Float.

use std::cmp::Ordering;
use std::ops::{Add, AddAssign, Div, Mul, MulAssign, Neg, Sub, SubAssign};

use super::V;

#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
pub enum Num {
    I(i64),
    F(f64),
}

impl Default for Num {
    fn default() -> Num {
        Num::I(0)
    }
}

impl From<i64> for Num {
    fn from(i: i64) -> Num {
        Num::I(i)
    }
}

impl From<f64> for Num {
    fn from(f: f64) -> Num {
        Num::F(f)
    }
}

/// Ruby's Integer `/`: rounds toward negative infinity.
fn floor_div(a: i64, b: i64) -> i64 {
    if b == 0 {
        panic!("divided by 0");
    }
    let q = a / b;
    if (a % b != 0) && ((a < 0) != (b < 0)) {
        q - 1
    } else {
        q
    }
}

impl Num {
    pub fn f(self) -> f64 {
        match self {
            Num::I(i) => i as f64,
            Num::F(f) => f,
        }
    }

    pub fn is_float(self) -> bool {
        matches!(self, Num::F(_))
    }

    /// `to_i` (and what `pack("N")` makes of a Float): truncation.
    pub fn to_i(self) -> i64 {
        match self {
            Num::I(i) => i,
            // Infinity and NaN raise FloatDomainError.
            Num::F(f) => float_to_i(f),
        }
    }

    pub fn v(self) -> V {
        match self {
            Num::I(i) => V::I(i),
            Num::F(f) => V::F(f),
        }
    }

    /// The number in a `V`; anything else is not a number.
    pub fn of(v: &V) -> Num {
        match v {
            V::I(i) => Num::I(*i),
            V::F(f) => Num::F(*f),
            v => panic!("not a number: {v:?}"),
        }
    }

    pub fn max(self, o: impl Into<Num>) -> Num {
        let o = o.into();
        if o > self {
            o
        } else {
            self
        }
    }

    pub fn min(self, o: impl Into<Num>) -> Num {
        let o = o.into();
        if o < self {
            o
        } else {
            self
        }
    }

    /// `abs`.
    pub fn abs(self) -> Num {
        match self {
            Num::I(i) => Num::I(i.abs()),
            Num::F(f) => Num::F(f.abs()),
        }
    }

    /// The Integer this is, where Ruby needs one (`Integer#times`, an
    /// Array index, ...): a Float there raises, with `what` as the message.
    pub fn int_or(self, what: impl FnOnce(f64) -> String) -> i64 {
        match self {
            Num::I(i) => i,
            Num::F(f) => panic!("{}", what(f)),
        }
    }

    /// The count of `self.times { }`: Float has no `times`.
    pub fn times(self) -> i64 {
        self.int_or(|_| format!("undefined method `times' for {self}:Float"))
    }

    /// `(self * f).to_i`.
    pub fn mul_f_to_i(self, f: f64) -> i64 {
        (self.f() * f) as i64
    }
}

/// Ruby's `Float#to_s` for the values the duel produces (`5.5`, `7.0`).
impl std::fmt::Display for Num {
    fn fmt(&self, w: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Num::I(i) => write!(w, "{i}"),
            Num::F(f) => w.write_str(&ruby_float_to_s(*f)),
        }
    }
}

fn bin(a: Num, b: Num, i: impl Fn(i64, i64) -> i64, f: impl Fn(f64, f64) -> f64) -> Num {
    match (a, b) {
        (Num::I(x), Num::I(y)) => Num::I(i(x, y)),
        _ => Num::F(f(a.f(), b.f())),
    }
}

impl<T: Into<Num>> Add<T> for Num {
    type Output = Num;
    fn add(self, o: T) -> Num {
        bin(self, o.into(), |a, b| a + b, |a, b| a + b)
    }
}

impl<T: Into<Num>> Sub<T> for Num {
    type Output = Num;
    fn sub(self, o: T) -> Num {
        bin(self, o.into(), |a, b| a - b, |a, b| a - b)
    }
}

impl<T: Into<Num>> Mul<T> for Num {
    type Output = Num;
    fn mul(self, o: T) -> Num {
        bin(self, o.into(), |a, b| a * b, |a, b| a * b)
    }
}

impl<T: Into<Num>> Div<T> for Num {
    type Output = Num;
    fn div(self, o: T) -> Num {
        bin(self, o.into(), floor_div, |a, b| a / b)
    }
}

impl<T: Into<Num>> std::ops::Rem<T> for Num {
    type Output = Num;
    fn rem(self, o: T) -> Num {
        bin(
            self,
            o.into(),
            |a, b| {
                if b == 0 {
                    panic!("divided by 0");
                }
                let r = a % b;
                if r != 0 && ((r < 0) != (b < 0)) {
                    r + b
                } else {
                    r
                }
            },
            |a, b| a - b * (a / b).floor(),
        )
    }
}

impl<T: Into<Num>> std::ops::DivAssign<T> for Num {
    fn div_assign(&mut self, o: T) {
        *self = *self / o;
    }
}

impl Sub<Num> for i64 {
    type Output = Num;
    fn sub(self, o: Num) -> Num {
        Num::I(self) - o
    }
}

impl Add<Num> for i64 {
    type Output = Num;
    fn add(self, o: Num) -> Num {
        Num::I(self) + o
    }
}

impl Mul<Num> for i64 {
    type Output = Num;
    fn mul(self, o: Num) -> Num {
        Num::I(self) * o
    }
}

impl Div<Num> for i64 {
    type Output = Num;
    fn div(self, o: Num) -> Num {
        Num::I(self) / o
    }
}

impl Neg for Num {
    type Output = Num;
    fn neg(self) -> Num {
        match self {
            Num::I(i) => Num::I(-i),
            Num::F(f) => Num::F(-f),
        }
    }
}

impl<T: Into<Num>> AddAssign<T> for Num {
    fn add_assign(&mut self, o: T) {
        *self = *self + o;
    }
}

impl<T: Into<Num>> SubAssign<T> for Num {
    fn sub_assign(&mut self, o: T) {
        *self = *self - o;
    }
}

impl<T: Into<Num>> MulAssign<T> for Num {
    fn mul_assign(&mut self, o: T) {
        *self = *self * o;
    }
}

impl PartialEq for Num {
    fn eq(&self, o: &Num) -> bool {
        match (*self, *o) {
            (Num::I(a), Num::I(b)) => a == b,
            (a, b) => a.f() == b.f(),
        }
    }
}

impl PartialOrd for Num {
    fn partial_cmp(&self, o: &Num) -> Option<Ordering> {
        match (*self, *o) {
            (Num::I(a), Num::I(b)) => a.partial_cmp(&b),
            (a, b) => a.f().partial_cmp(&b.f()),
        }
    }
}

impl PartialEq<i64> for Num {
    fn eq(&self, o: &i64) -> bool {
        *self == Num::I(*o)
    }
}

impl PartialOrd<i64> for Num {
    fn partial_cmp(&self, o: &i64) -> Option<Ordering> {
        self.partial_cmp(&Num::I(*o))
    }
}

impl PartialEq<Num> for i64 {
    fn eq(&self, o: &Num) -> bool {
        Num::I(*self) == *o
    }
}

impl PartialOrd<Num> for i64 {
    fn partial_cmp(&self, o: &Num) -> Option<Ordering> {
        Num::I(*self).partial_cmp(o)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn float_to_i_huge_keeps_low_bits() {
        // Ruby 2.7.8: `[f].pack("N").unpack1("N")`.
        for (f, want) in [(1e19, 2313682944u32), (1e30, 0), (-1e19, 1981284352), (9223372036854775808.0, 0), (1.5e20, 345505792), (-9223372036854775808.0, 0)] {
            assert_eq!(super::float_to_i(f) as u32, want, "{f}");
        }
    }

    use super::*;

    #[test]
    fn ruby_arithmetic() {
        assert_eq!(Num::I(7) / 2, 3);
        assert_eq!(Num::I(-7) / 2, -4);
        assert_eq!((Num::I(10) - Num::I(3) * 1.5).to_string(), "5.5");
        assert_eq!((Num::I(4) * 1.5).to_string(), "6.0");
        assert_eq!((Num::F(5.5) / 2).to_string(), "2.75");
        assert_eq!(Num::F(5.5).to_i(), 5);
        assert!(Num::F(5.5) > 5 && !(Num::F(5.5) <= 5));
        assert!(Num::F(1.0) - Num::F(0.5) < 1);
        assert_eq!(Num::F(7.0), 7);
    }
}

/// `Float#to_i` / `Float#ceil`: Infinity and NaN raise FloatDomainError.
pub fn float_to_i(f: f64) -> i64 {
    if f.is_nan() {
        panic!("NaN");
    }
    if f.is_infinite() {
        panic!("{}", if f > 0.0 { "Infinity" } else { "-Infinity" });
    }
    if f.abs() < 9223372036854775808.0 {
        return f as i64;
    }
    // Ruby makes an exact Bignum; what reaches an int field (`pack('N')`)
    // is its low bits, so keep the value mod 2^64.
    let bits = f.to_bits();
    let exp = ((bits >> 52) & 0x7ff) as i64 - 1075;
    let m = (bits & ((1u64 << 52) - 1)) | (1u64 << 52);
    let v = if exp >= 64 { 0 } else { m.wrapping_shl(exp as u32) };
    let v = if f < 0.0 { v.wrapping_neg() } else { v };
    v as i64
}

/// `str.gsub(pat, repl)` with a String pattern: every occurrence of `pat`
/// is replaced by `repl` read the way `rb_reg_regsub` reads it
/// (`\0` `\&` the match, `` \` `` the prematch, `\'` the postmatch, `\\` one
/// backslash, `\1`..`\9` an absent group, `\k<name>` an unknown name).
/// `Err` holds the exception Ruby raises.
pub fn ruby_gsub_str(s: &str, pat: &str, repl: &str) -> Result<String, String> {
    if pat.is_empty() {
        return Ok(s.to_string());
    }
    let mut out = String::new();
    let mut last = 0;
    for (beg, m) in s.match_indices(pat) {
        out.push_str(&s[last..beg]);
        let end = beg + m.len();
        let r = repl.as_bytes();
        let mut i = 0;
        let mut lit = 0;
        while i < r.len() {
            if r[i] != b'\\' || i + 1 >= r.len() {
                i += 1;
                continue;
            }
            let c = r[i + 1];
            let piece: Option<&str> = match c {
                b'0' | b'&' => Some(m),
                b'`' => Some(&s[..beg]),
                b'\'' => Some(&s[end..]),
                b'\\' => Some("\\"),
                b'1'..=b'9' => Some(""),
                b'k' if r.get(i + 2) == Some(&b'<') => {
                    let name_start = i + 3;
                    match r[name_start..].iter().position(|&b| b == b'>') {
                        Some(p) => {
                            let name = String::from_utf8_lossy(&r[name_start..name_start + p]);
                            return Err(format!("undefined group name reference: {name}"));
                        }
                        None => return Err("invalid group name reference format".into()),
                    }
                }
                _ => None,
            };
            match piece {
                Some(p) => {
                    out.push_str(&repl[lit..i]);
                    out.push_str(p);
                    i += 2;
                    lit = i;
                }
                // Kept as written, backslash included.
                None => i += 2,
            }
        }
        out.push_str(&repl[lit..]);
        last = end;
    }
    out.push_str(&s[last..]);
    Ok(out)
}

#[cfg(test)]
mod gsub_tests {
    use super::ruby_gsub_str as g;

    #[test]
    fn gsub_replacement_escapes() {
        assert_eq!(g("__NAME__さん", "__NAME__", "a\\0").unwrap(), "a__NAME__さん");
        assert_eq!(g("__NAME__さん", "__NAME__", "a\\&b").unwrap(), "a__NAME__bさん");
        assert_eq!(g("x__NAME__y", "__NAME__", "[\\`|\\']").unwrap(), "x[x|y]y");
        assert_eq!(g("__NAME__", "__NAME__", "a\\\\b\\1c\\qd\\").unwrap(), "a\\bc\\qd\\");
        assert_eq!(g("__NAME__", "__NAME__", "\\k").unwrap(), "\\k");
        assert_eq!(g("__NAME__", "__NAME__", "\\k<>").unwrap_err(), "undefined group name reference: ");
        assert_eq!(g("__NAME__", "__NAME__", "\\k<ab").unwrap_err(), "invalid group name reference format");
        assert_eq!(g("ab", "__NAME__", "\\k<>").unwrap(), "ab");
    }
}

/// Ruby `Float#to_s`: the shortest digits, fixed notation while the decimal
/// exponent is in -3..=15 (`0.0001` .. `999999999999999.9`), else
/// `d.ddde±XX`; `Infinity`, `-Infinity`, `NaN`.
pub fn ruby_float_to_s(f: f64) -> String {
    if f.is_nan() {
        return "NaN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let sign = if f.is_sign_negative() { "-" } else { "" };
    if f == 0.0 {
        return format!("{sign}0.0");
    }
    let e = format!("{:e}", f.abs());
    let (m, x) = e.split_once('e').unwrap();
    let digits: String = m.chars().filter(|c| *c != '.').collect();
    // value = 0.d1d2.. * 10^decpt
    let decpt = x.parse::<i32>().unwrap() + 1;
    if decpt > 0 && decpt <= 15 {
        let d = decpt as usize;
        if digits.len() <= d {
            format!("{sign}{digits}{}.0", "0".repeat(d - digits.len()))
        } else {
            format!("{sign}{}.{}", &digits[..d], &digits[d..])
        }
    } else if decpt <= 0 && decpt > -4 {
        format!("{sign}0.{}{digits}", "0".repeat((-decpt) as usize))
    } else {
        let rest = if digits.len() > 1 { &digits[1..] } else { "0" };
        let ex = decpt - 1;
        format!("{sign}{}.{rest}e{}{:02}", &digits[..1], if ex < 0 { '-' } else { '+' }, ex.abs())
    }
}

#[cfg(test)]
mod float_s_tests {
    use super::ruby_float_to_s as f;

    #[test]
    fn ruby_float_to_s_matches() {
        for (v, s) in [
            (1e15, "1.0e+15"),
            (1.5e15, "1.5e+15"),
            (1e14, "100000000000000.0"),
            (999999999999999.9, "999999999999999.9"),
            (1e-5, "1.0e-05"),
            (1e-4, "0.0001"),
            (0.00012, "0.00012"),
            (5.5, "5.5"),
            (7.0, "7.0"),
            (-2.0, "-2.0"),
            (-0.0, "-0.0"),
            (0.1, "0.1"),
            (1e100, "1.0e+100"),
            (123.456, "123.456"),
            (f64::INFINITY, "Infinity"),
            (f64::NEG_INFINITY, "-Infinity"),
            (f64::NAN, "NaN"),
        ] {
            assert_eq!(f(v), s, "{v:?}");
        }
    }
}
