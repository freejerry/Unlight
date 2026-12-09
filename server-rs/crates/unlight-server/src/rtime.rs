//! A Time instant (UTC) and the Integer/Float helpers Ruby's arithmetic on it needs.

use chrono::{Datelike, NaiveDateTime, TimeZone, Timelike};
use num_bigint::BigInt;
use num_integer::Integer;
use num_traits::{Signed, ToPrimitive};

/// A UTC Time.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct RTime(pub NaiveDateTime);

impl RTime {
    pub fn from_naive(t: NaiveDateTime) -> RTime {
        RTime(t)
    }

    /// Seconds since the epoch and nanoseconds.
    pub fn from_secs(secs: i64, nsec: u32) -> Option<RTime> {
        chrono::DateTime::from_timestamp(secs, nsec).map(|d| RTime(d.naive_utc()))
    }

    /// The sub-second part in nanoseconds.
    pub fn nsec(&self) -> u32 {
        self.0.nanosecond() % 1_000_000_000
    }

    pub fn to_naive(&self) -> Option<NaiveDateTime> {
        Some(self.0)
    }

    pub fn add_secs(&self, s: i64) -> RTime {
        RTime(self.0 + chrono::Duration::seconds(s))
    }

    /// `Time#-` in seconds.
    pub fn minus(&self, o: &RTime) -> f64 {
        let d = self.0 - o.0;
        match d.num_nanoseconds() {
            Some(n) if n % 1_000_000_000 == 0 => (n / 1_000_000_000) as f64,
            Some(n) => n as f64 / 1e9,
            None => d.num_seconds() as f64,
        }
    }

    /// `Time#to_i`.
    pub fn to_i(&self) -> BigInt {
        BigInt::from(self.0.and_utc().timestamp())
    }

    /// `Time#yday`.
    pub fn yday(&self) -> i32 {
        self.0.ordinal() as i32
    }

    /// `Time#strftime` of a UTC Time (`%Z` is `UTC`).
    pub fn strftime(&self, fmt: &str) -> String {
        self.0.format(&fmt.replace("%Z", "UTC")).to_string()
    }
}

impl From<NaiveDateTime> for RTime {
    fn from(t: NaiveDateTime) -> RTime {
        RTime(t)
    }
}

impl PartialEq<NaiveDateTime> for RTime {
    fn eq(&self, o: &NaiveDateTime) -> bool {
        self.0 == *o
    }
}

impl PartialOrd<NaiveDateTime> for RTime {
    fn partial_cmp(&self, o: &NaiveDateTime) -> Option<std::cmp::Ordering> {
        Some(self.0.cmp(o))
    }
}

impl PartialEq<RTime> for NaiveDateTime {
    fn eq(&self, o: &RTime) -> bool {
        *self == o.0
    }
}

impl PartialOrd<RTime> for NaiveDateTime {
    fn partial_cmp(&self, o: &RTime) -> Option<std::cmp::Ordering> {
        Some(self.cmp(&o.0))
    }
}

impl std::ops::Add<chrono::Duration> for RTime {
    type Output = RTime;
    fn add(self, d: chrono::Duration) -> RTime {
        RTime(self.0 + d)
    }
}

impl std::ops::Sub<chrono::Duration> for RTime {
    type Output = RTime;
    fn sub(self, d: chrono::Duration) -> RTime {
        RTime(self.0 - d)
    }
}

/// The host zone's UTC offset (seconds) at a UTC instant.
pub fn local_offset(t: &RTime) -> i64 {
    use chrono::Offset;
    chrono::Local.offset_from_utc_datetime(&t.0).fix().local_minus_utc() as i64
}

/// The next calendar day's UTC midnight.
pub fn next_day_utc(t: &RTime) -> Option<RTime> {
    Some(RTime(t.0.date().succ_opt()?.and_hms_opt(0, 0, 0)?))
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

