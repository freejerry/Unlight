//! Ruby 2.7's `Marshal.dump` / `Marshal.load` (format 4.8) for the values
//! the servers keep in memcached. Dalli 2.0.5 stores every value as its
//! Marshal dump with flag 1 (no compression is configured), so Ruby and
//! Rust servers can share one memcached only when both write and read it.

use num_bigint::{BigInt, Sign};
use num_traits::{ToPrimitive, Zero};
use std::collections::HashMap;

/// A String's encoding as Marshal records it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Enc {
    /// `E true`.
    Utf8,
    /// `E false`.
    Ascii,
    /// ASCII-8BIT: no encoding ivar.
    Binary,
    /// Another encoding, by name (`encoding` ivar).
    Other(&'static str),
}

/// A Ruby value.
#[derive(Clone, Debug, PartialEq)]
pub enum RVal {
    Nil,
    True,
    False,
    Int(BigInt),
    Float(f64),
    Str(Vec<u8>, Enc),
    Sym(String),
    Array(Vec<RVal>),
    Hash(Vec<(RVal, RVal)>),
    /// A plain object: its class and its ivars (names with `@`).
    Obj(String, Vec<(String, RVal)>),
    /// A Time (UTC, as Sequel loads it with `default_timezone = :utc`).
    Time(crate::rtime::RTime),
    /// One Ruby object met again: every `Shared` with the same tag is the
    /// same object (written once, then linked).
    Shared(u32, Box<RVal>),
    /// An instance of a user subclass of String, Array or Hash (`C`): its
    /// class and the value (read through like `Shared`).
    UClass(String, Box<RVal>),
}

impl RVal {
    pub fn int(i: i64) -> Self {
        RVal::Int(BigInt::from(i))
    }

    pub fn str(s: &str) -> Self {
        RVal::Str(s.as_bytes().to_vec(), Enc::Utf8)
    }

    pub fn sym(s: &str) -> Self {
        RVal::Sym(s.to_string())
    }

    pub fn bool(b: bool) -> Self {
        if b {
            RVal::True
        } else {
            RVal::False
        }
    }

    /// The value behind any `Shared` wrapper.
    pub fn inner(&self) -> &RVal {
        match self {
            RVal::Shared(_, v) | RVal::UClass(_, v) => v.inner(),
            v => v,
        }
    }

    /// A column of a model instance (`@values[col]`).
    pub fn ivar_value(&self, col: &str) -> Option<&RVal> {
        match self.inner() {
            RVal::Obj(_, iv) => iv.iter().find(|(k, _)| k == "@values").and_then(|(_, v)| v.get(col)),
            _ => None,
        }
    }

    /// A Hash entry by Symbol key.
    pub fn get(&self, key: &str) -> Option<&RVal> {
        match self.inner() {
            RVal::Hash(h) => h.iter().find(|(k, _)| matches!(k.inner(), RVal::Sym(s) if s == key)).map(|(_, v)| v),
            _ => None,
        }
    }
}

// ---------------------------------------------------------------- dump

struct Dumper {
    out: Vec<u8>,
    syms: HashMap<String, usize>,
    objs: usize,
    flonums: HashMap<u64, usize>,
    shared: HashMap<u32, usize>,
    utc_zone: Option<usize>,
}

/// `w_long`.
fn w_long(out: &mut Vec<u8>, x: i64) {
    if x == 0 {
        out.push(0);
        return;
    }
    if 0 < x && x < 123 {
        out.push((x + 5) as u8);
        return;
    }
    if -124 < x && x < 0 {
        out.push(((x - 5) & 0xff) as u8);
        return;
    }
    let mut buf = [0u8; 9];
    let mut v = x;
    let mut i = 1;
    while i <= 8 {
        buf[i] = (v & 0xff) as u8;
        v >>= 8;
        if v == 0 && x >= 0 {
            buf[0] = i as u8;
            break;
        }
        if v == -1 && x < 0 {
            buf[0] = (-(i as i64)) as u8;
            break;
        }
        i += 1;
    }
    out.extend_from_slice(&buf[..=i]);
}

/// `flo_to_s`-like text of `w_float`.
pub fn float_text(d: f64) -> String {
    if d.is_infinite() {
        return if d > 0.0 { "inf".into() } else { "-inf".into() };
    }
    if d.is_nan() {
        return "nan".into();
    }
    if d == 0.0 {
        return if d.is_sign_negative() { "-0".into() } else { "0".into() };
    }
    let e = format!("{:e}", d.abs());
    let (m, x) = e.split_once('e').unwrap();
    let p: String = m.chars().filter(|c| *c != '.').collect();
    let digs = p.len() as i64;
    let decpt = x.parse::<i64>().unwrap() + 1;
    let mut s = String::new();
    if d < 0.0 {
        s.push('-');
    }
    if decpt < -3 || decpt > digs {
        s.push_str(&p[..1]);
        if digs > 1 {
            s.push('.');
            s.push_str(&p[1..]);
        }
        s.push_str(&format!("e{}", decpt - 1));
    } else if decpt > 0 {
        s.push_str(&p[..decpt as usize]);
        if digs > decpt {
            s.push('.');
            s.push_str(&p[decpt as usize..]);
        }
    } else {
        s.push_str("0.");
        for _ in 0..(-decpt) {
            s.push('0');
        }
        s.push_str(&p);
    }
    s
}

fn flonum(d: f64) -> bool {
    let bits = d.to_bits();
    if bits == 0 {
        return true;
    }
    let exp = ((bits >> 52) & 0x7ff) as i64;
    (0x381..=0x47e).contains(&exp) || exp == 0x380 && (bits & ((1 << 52) - 1)) != 0 || exp == 0x47f && (bits & ((1 << 52) - 1)) != 0
}

impl Dumper {
    fn long(&mut self, x: i64) {
        w_long(&mut self.out, x);
    }

    fn bytes(&mut self, b: &[u8]) {
        self.long(b.len() as i64);
        self.out.extend_from_slice(b);
    }

    fn symbol(&mut self, s: &str) {
        if let Some(&i) = self.syms.get(s) {
            self.out.push(b';');
            self.long(i as i64);
        } else {
            let i = self.syms.len();
            self.syms.insert(s.to_string(), i);
            if s.is_ascii() {
                self.out.push(b':');
                self.bytes(s.as_bytes());
            } else {
                // a UTF-8 Symbol carries its encoding
                self.out.extend_from_slice(b"I:");
                self.bytes(s.as_bytes());
                self.long(1);
                self.symbol("E");
                self.out.push(b'T');
            }
        }
    }

    fn remember(&mut self) -> usize {
        self.objs += 1;
        self.objs - 1
    }

    fn link(&mut self, i: usize) {
        self.out.push(b'@');
        self.long(i as i64);
    }

    fn bignum(&mut self, v: &BigInt) {
        self.remember();
        self.out.push(b'l');
        self.out.push(if v.sign() == Sign::Minus { b'-' } else { b'+' });
        let mut b = v.magnitude().to_bytes_le();
        if b.len() % 2 == 1 {
            b.push(0);
        }
        self.long((b.len() / 2) as i64);
        self.out.extend_from_slice(&b);
    }

    fn int(&mut self, v: &BigInt) {
        if let Some(i) = v.to_i64() {
            if (-(1i64 << 30)..(1i64 << 30)).contains(&i) {
                self.out.push(b'i');
                self.long(i);
                return;
            }
        }
        self.bignum(v);
    }

    fn float(&mut self, d: f64) {
        if flonum(d) {
            if let Some(&i) = self.flonums.get(&d.to_bits()) {
                self.link(i);
                return;
            }
            let i = self.remember();
            self.flonums.insert(d.to_bits(), i);
        } else {
            self.remember();
        }
        self.out.push(b'f');
        let t = float_text(d);
        self.bytes(t.as_bytes());
    }

    fn string(&mut self, b: &[u8], enc: Enc) {
        self.string_of(None, b, enc)
    }

    /// A String, or an instance of the String subclass `class` (`IC:`: the
    /// ivars come after the string body).
    fn string_of(&mut self, class: Option<&str>, b: &[u8], enc: Enc) {
        self.remember();
        if enc != Enc::Binary {
            self.out.push(b'I');
        }
        if let Some(c) = class {
            self.out.push(b'C');
            self.symbol(c);
        }
        self.out.push(b'"');
        self.bytes(b);
        match enc {
            Enc::Binary => {}
            Enc::Utf8 | Enc::Ascii => {
                self.long(1);
                self.symbol("E");
                self.out.push(if enc == Enc::Utf8 { b'T' } else { b'F' });
            }
            Enc::Other(name) => {
                self.long(1);
                self.symbol("encoding");
                self.remember();
                self.out.push(b'"');
                self.bytes(name.as_bytes());
            }
        }
    }

    /// `Time#_dump` (time.c `time_mdump`) of a UTC Time.
    fn time(&mut self, t: &crate::rtime::RTime) {
        use num_integer::Integer;
        use num_traits::One;
        let v = crate::rtime::gmtimew(&t.secs, &t.frac);
        let max_year = BigInt::from(1900 + 0xffff);
        let (year_bits, ext) = if v.year > max_year {
            (0xffffu64, Some(&v.year - BigInt::from(1900 + 0xffff)))
        } else if v.year < BigInt::from(1900) {
            (0, Some(BigInt::from(1900) - &v.year))
        } else {
            ((&v.year - BigInt::from(1900)).to_u64().unwrap(), None)
        };
        let nsec_all = t.nsec() as u64;
        let usec = nsec_all / 1000;
        let nsec = nsec_all % 1000;
        let p: u64 = (1 << 31) | (1 << 30) | (year_bits << 14) | ((v.mon as u64 - 1) << 10) | ((v.mday as u64) << 5) | v.hour as u64;
        let s: u64 = ((v.min as u64) << 26) | ((v.sec as u64) << 20) | usec;
        let mut data = Vec::with_capacity(8);
        for i in 0..4 {
            data.push((p >> (8 * i)) as u8);
        }
        for i in 0..4 {
            data.push((s >> (8 * i)) as u8);
        }
        if let Some(e) = ext {
            // the year's distance, as a little-endian magnitude after its byte count
            let mut b = e.magnitude().to_bytes_le();
            if e.is_zero() {
                b.clear();
            }
            // its size, always positive: a year field of 0 (1900) means below 1900
            w_long(&mut data, b.len() as i64);
            data.extend_from_slice(&b);
        }
        self.out.extend_from_slice(b"Iu");
        self.symbol("Time");
        self.bytes(&data);
        let (mut num, mut den) = (BigInt::zero(), BigInt::one());
        if t.frac.len() > 9 {
            let extra = &t.frac[9..];
            let n: BigInt = extra.parse().unwrap_or_default();
            let d = BigInt::from(10).pow(extra.len() as u32);
            let g = n.gcd(&d);
            num = n / &g;
            den = d / g;
        }
        let nano_num = BigInt::from(nsec) * &den + num;
        let mut ivars = 1;
        if !nano_num.is_zero() {
            ivars += 2;
        }
        if nsec != 0 {
            ivars += 1;
        }
        self.long(ivars);
        // `w_ivar` writes a String's ivars in String's `iv_index_tbl` order
        // (Ruby 2.3-2.7): the order each name was first set on any String. A
        // booted server dumps model Times (offset, zone) before any Time with
        // nanoseconds, so zone comes first.
        self.symbol("zone");
        match self.utc_zone {
            Some(i) => self.link(i),
            None => {
                self.utc_zone = Some(self.objs);
                self.string(b"UTC", Enc::Ascii);
            }
        }
        if !nano_num.is_zero() {
            self.symbol("nano_num");
            self.int(&nano_num);
            self.symbol("nano_den");
            self.int(&den);
        }
        if nsec != 0 {
            self.symbol("submicro");
            let mut b = vec![(((nsec / 100) << 4) | ((nsec / 10) % 10)) as u8];
            if nsec % 10 != 0 {
                b.push(((nsec % 10) << 4) as u8);
            }
            self.string(&b, Enc::Binary);
        }
        self.remember();
    }

    fn value(&mut self, v: &RVal) {
        match v {
            RVal::Nil => self.out.push(b'0'),
            RVal::True => self.out.push(b'T'),
            RVal::False => self.out.push(b'F'),
            RVal::Int(i) => self.int(i),
            RVal::Float(f) => self.float(*f),
            RVal::Str(b, e) => self.string(b, *e),
            RVal::Sym(s) => self.symbol(s),
            RVal::Array(a) => {
                self.remember();
                self.out.push(b'[');
                self.long(a.len() as i64);
                for x in a {
                    self.value(x);
                }
            }
            RVal::Hash(h) => {
                self.remember();
                self.out.push(b'{');
                self.long(h.len() as i64);
                for (k, x) in h {
                    self.value(k);
                    self.value(x);
                }
            }
            RVal::Obj(class, ivars) => {
                self.remember();
                self.out.push(b'o');
                self.symbol(class);
                self.long(ivars.len() as i64);
                for (k, x) in ivars {
                    self.symbol(k);
                    self.value(x);
                }
            }
            RVal::Time(t) => self.time(t),
            RVal::UClass(class, x) if matches!(&**x, RVal::Str(..)) => {
                let RVal::Str(b, e) = &**x else { unreachable!() };
                self.string_of(Some(class), b, *e);
            }
            RVal::UClass(class, x) => {
                self.out.push(b'C');
                self.symbol(class);
                self.value(x);
            }
            RVal::Shared(tag, x) => match self.shared.get(tag) {
                Some(&i) => self.link(i),
                None => {
                    let i = self.objs;
                    self.value(x);
                    // a Time is remembered after its ivars
                    let i = if matches!(x.inner(), RVal::Time(_)) { self.objs - 1 } else { i };
                    self.shared.insert(*tag, i);
                }
            },
        }
    }
}

/// `Marshal.dump(v)`.
pub fn dump(v: &RVal) -> Vec<u8> {
    let mut d = Dumper { out: vec![4, 8], syms: HashMap::new(), objs: 0, flonums: HashMap::new(), shared: HashMap::new(), utc_zone: None };
    d.value(v);
    d.out
}

// ---------------------------------------------------------------- load

struct Loader<'a> {
    b: &'a [u8],
    pos: usize,
    syms: Vec<String>,
    objs: Vec<RVal>,
}

type R<T> = anyhow::Result<T>;

impl<'a> Loader<'a> {
    fn byte(&mut self) -> R<u8> {
        let c = *self.b.get(self.pos).ok_or_else(|| anyhow::anyhow!("marshal data too short"))?;
        self.pos += 1;
        Ok(c)
    }

    fn long(&mut self) -> R<i64> {
        let c = self.byte()? as i8 as i64;
        if c == 0 {
            return Ok(0);
        }
        if c > 0 {
            if 4 < c && c < 128 {
                return Ok(c - 5);
            }
            let mut x: i64 = 0;
            for i in 0..c {
                x |= (self.byte()? as i64) << (8 * i);
            }
            Ok(x)
        } else {
            if -129 < c && c < -4 {
                return Ok(c + 5);
            }
            let n = -c;
            let mut x: i64 = -1;
            for i in 0..n {
                x &= !(0xff << (8 * i));
                x |= (self.byte()? as i64) << (8 * i);
            }
            Ok(x)
        }
    }

    fn bytes(&mut self) -> R<Vec<u8>> {
        let n = self.long()?;
        if n < 0 || self.pos + n as usize > self.b.len() {
            anyhow::bail!("marshal data too short");
        }
        let v = self.b[self.pos..self.pos + n as usize].to_vec();
        self.pos += n as usize;
        Ok(v)
    }

    fn symbol_body(&mut self, with_ivar: bool) -> R<String> {
        let s = String::from_utf8_lossy(&self.bytes()?).into_owned();
        self.syms.push(s.clone());
        if with_ivar {
            let n = self.long()?;
            for _ in 0..n {
                self.symbol()?;
                self.value()?;
            }
        }
        Ok(s)
    }

    fn symbol(&mut self) -> R<String> {
        match self.byte()? {
            b':' => self.symbol_body(false),
            b';' => {
                let i = self.long()? as usize;
                self.syms.get(i).cloned().ok_or_else(|| anyhow::anyhow!("bad symlink"))
            }
            b'I' => {
                if self.byte()? != b':' {
                    anyhow::bail!("dump format error (symbol)");
                }
                self.symbol_body(true)
            }
            c => anyhow::bail!("dump format error for symbol(0x{c:x})"),
        }
    }

    fn reserve(&mut self) -> usize {
        self.objs.push(RVal::Nil);
        self.objs.len() - 1
    }

    fn value(&mut self) -> R<RVal> {
        let c = self.byte()?;
        self.value_of(c, false)
    }

    /// One value of type `c`; `ivar` when an `I` came first.
    fn value_of(&mut self, c: u8, ivar: bool) -> R<RVal> {
        Ok(match c {
            b'0' => RVal::Nil,
            b'T' => RVal::True,
            b'F' => RVal::False,
            b'i' => RVal::Int(BigInt::from(self.long()?)),
            b':' => RVal::Sym(self.symbol_body(false)?),
            b';' => {
                let i = self.long()? as usize;
                RVal::Sym(self.syms.get(i).cloned().ok_or_else(|| anyhow::anyhow!("bad symlink"))?)
            }
            b'@' => {
                let i = self.long()? as usize;
                self.objs.get(i).cloned().ok_or_else(|| anyhow::anyhow!("dump format error (unlinked)"))?
            }
            b'I' => {
                let c = self.byte()?;
                if c == b':' {
                    return Ok(RVal::Sym(self.symbol_body(true)?));
                }
                self.value_of(c, true)?
            }
            b'l' => {
                let i = self.reserve();
                let sign = self.byte()?;
                let n = self.long()? as usize * 2;
                if self.pos + n > self.b.len() {
                    anyhow::bail!("marshal data too short");
                }
                let mag = BigInt::from_bytes_le(Sign::Plus, &self.b[self.pos..self.pos + n]);
                self.pos += n;
                let v = RVal::Int(if sign == b'-' { -mag } else { mag });
                self.objs[i] = v.clone();
                v
            }
            b'f' => {
                let i = self.reserve();
                let t = String::from_utf8_lossy(&self.bytes()?).into_owned();
                let d = match t.as_str() {
                    "inf" => f64::INFINITY,
                    "-inf" => f64::NEG_INFINITY,
                    "nan" => f64::NAN,
                    s => s.parse().unwrap_or(0.0),
                };
                self.objs[i] = RVal::Float(d);
                RVal::Float(d)
            }
            b'"' => {
                let i = self.reserve();
                let b = self.bytes()?;
                let mut enc = Enc::Binary;
                if ivar {
                    let n = self.long()?;
                    for _ in 0..n {
                        let k = self.symbol()?;
                        let v = self.value()?;
                        match (k.as_str(), v) {
                            ("E", RVal::True) => enc = Enc::Utf8,
                            ("E", RVal::False) => enc = Enc::Ascii,
                            ("encoding", _) => enc = Enc::Other("other"),
                            _ => {}
                        }
                    }
                }
                let v = RVal::Str(b, enc);
                self.objs[i] = v.clone();
                v
            }
            b'[' => {
                let i = self.reserve();
                let n = self.long()?;
                let mut a = Vec::new();
                for _ in 0..n {
                    a.push(self.value()?);
                }
                let v = RVal::Array(a);
                self.objs[i] = v.clone();
                v
            }
            b'{' | b'}' => {
                let i = self.reserve();
                let n = self.long()?;
                let mut h = Vec::new();
                for _ in 0..n {
                    let k = self.value()?;
                    let x = self.value()?;
                    h.push((k, x));
                }
                if c == b'}' {
                    self.value()?;
                }
                let v = RVal::Hash(h);
                self.objs[i] = v.clone();
                v
            }
            b'o' => {
                let i = self.reserve();
                let class = self.symbol()?;
                let n = self.long()?;
                let mut iv = Vec::new();
                for _ in 0..n {
                    let k = self.symbol()?;
                    let x = self.value()?;
                    iv.push((k, x));
                }
                let v = RVal::Obj(class, iv);
                self.objs[i] = v.clone();
                v
            }
            b'u' => {
                let class = self.symbol()?;
                let data = self.bytes()?;
                let mut ivs = Vec::new();
                if ivar {
                    let n = self.long()?;
                    for _ in 0..n {
                        let k = self.symbol()?;
                        let x = self.value()?;
                        ivs.push((k, x));
                    }
                }
                let v = if class == "Time" { RVal::Time(time_load(&data, &ivs)?) } else { RVal::Obj(class, vec![]) };
                self.objs.push(v.clone());
                v
            }
            b'S' => {
                let i = self.reserve();
                let class = self.symbol()?;
                let n = self.long()?;
                let mut iv = Vec::new();
                for _ in 0..n {
                    let k = self.symbol()?;
                    let x = self.value()?;
                    iv.push((k, x));
                }
                let v = RVal::Obj(class, iv);
                self.objs[i] = v.clone();
                v
            }
            b'e' => {
                self.symbol()?;
                self.value()?
            }
            b'c' | b'm' | b'M' => {
                let i = self.reserve();
                let v = RVal::Obj(String::from_utf8_lossy(&self.bytes()?).into_owned(), vec![]);
                self.objs[i] = v.clone();
                v
            }
            b'/' => {
                let i = self.reserve();
                let b = self.bytes()?;
                self.byte()?;
                if ivar {
                    let n = self.long()?;
                    for _ in 0..n {
                        self.symbol()?;
                        self.value()?;
                    }
                }
                let v = RVal::Str(b, Enc::Binary);
                self.objs[i] = v.clone();
                v
            }
            b'C' => {
                let class = self.symbol()?;
                // `IC:` (a String subclass with ivars): the ivars follow the inner value.
                let c = self.byte()?;
                // The inner value takes the object's entry: a later link is the subclass object.
                let i = self.objs.len();
                let v = RVal::UClass(class, Box::new(self.value_of(c, ivar)?));
                if i < self.objs.len() {
                    self.objs[i] = v.clone();
                }
                v
            }
            b'U' => {
                let i = self.reserve();
                let class = self.symbol()?;
                let x = self.value()?;
                let v = RVal::Obj(class, vec![("@".into(), x)]);
                self.objs[i] = v.clone();
                v
            }
            c => anyhow::bail!("dump format error(0x{c:x})"),
        })
    }
}

/// `Time._load` (time.c `time_mload`) of a dump; the Time's instant.
fn time_load(data: &[u8], ivs: &[(String, RVal)]) -> R<crate::rtime::RTime> {
    if data.len() < 8 {
        anyhow::bail!("marshaled time format differ");
    }
    let p = u32::from_le_bytes(data[0..4].try_into().unwrap()) as u64;
    let s = u32::from_le_bytes(data[4..8].try_into().unwrap()) as u64;
    if p & (1 << 31) == 0 {
        // the old format: seconds and microseconds
        let secs = BigInt::from(p as i64);
        return Ok(crate::rtime::RTime::new(secs, &format!("{:06}", s)));
    }
    let mut year = BigInt::from(((p >> 14) & 0xffff) as i64 + 1900);
    if data.len() > 8 {
        let mut l = Loader { b: &data[8..], pos: 0, syms: vec![], objs: vec![] };
        let n = l.long()?;
        let len = n.unsigned_abs() as usize;
        let mag = BigInt::from_bytes_le(Sign::Plus, data.get(8 + l.pos..8 + l.pos + len).unwrap_or(&[]));
        year = if (p >> 14) & 0xffff == 0 { BigInt::from(1900) - mag } else { year + mag };
    }
    let mon = ((p >> 10) & 0xf) as u32 + 1;
    let mday = ((p >> 5) & 0x1f) as u32;
    let hour = (p & 0x1f) as u32;
    let min = ((s >> 26) & 0x3f) as u32;
    let sec = ((s >> 20) & 0x3f) as u32;
    let usec = s & 0xfffff;
    let mut nano_num = None;
    let mut nano_den = None;
    for (k, v) in ivs {
        match (k.as_str(), v.inner()) {
            ("nano_num", RVal::Int(i)) => nano_num = Some(i.clone()),
            ("nano_den", RVal::Int(i)) => nano_den = Some(i.clone()),
            _ => {}
        }
    }
    // fraction digits: usec, then the nanoseconds (and any exact rest)
    let mut frac = format!("{usec:06}");
    if let (Some(n), Some(d)) = (nano_num, nano_den) {
        // nano = n/d nanoseconds below the microsecond: as decimal digits when exact
        let mut rest = n.clone();
        let mut digits = String::new();
        let ten = BigInt::from(10);
        // three digits for the nanoseconds, then more while it does not terminate
        let whole = &rest / &d;
        rest -= &whole * &d;
        digits.push_str(&format!("{:03}", whole.to_u64().unwrap_or(0)));
        let mut k = 0;
        while !rest.is_zero() && k < 60 {
            rest *= &ten;
            let q = &rest / &d;
            rest -= &q * &d;
            digits.push_str(&q.to_string());
            k += 1;
        }
        frac.push_str(&digits);
    }
    let frac = frac.trim_end_matches('0').to_string();
    let vtm = crate::rtime::Vtm {
        year,
        mon: mon as i32,
        mday: mday as i32,
        hour: hour as i32,
        min: min as i32,
        sec: sec as i32,
        frac: String::new(),
        wday: 0,
        yday: 0,
        isdst: 0,
        utc_offset: 0,
        zone: None,
    };
    let secs = crate::rtime::timegmw(&vtm);
    Ok(crate::rtime::RTime::new(secs, &frac))
}

/// `Marshal.load(b)`.
pub fn load(b: &[u8]) -> R<RVal> {
    if b.len() < 2 {
        anyhow::bail!("marshal data too short");
    }
    if b[0] != 4 || b[1] > 8 {
        anyhow::bail!("incompatible marshal file format (can't be read)");
    }
    let mut l = Loader { b, pos: 2, syms: vec![], objs: vec![] };
    l.value()
}

#[cfg(test)]
mod tests {
    /// A link to a String subclass object loads the subclass object (N55-2).
    #[test]
    fn a_link_to_a_string_subclass_is_the_subclass() {
        // `s = S.new("zz"); Marshal.dump([s, s])` (Ruby 2.7.8)
        let b = [4u8, 8, 91, 7, 73, 67, 58, 6, 83, 34, 7, 122, 122, 6, 58, 6, 69, 70, 64, 6];
        let RVal::Array(a) = load(&b).unwrap() else { panic!() };
        assert!(matches!(&a[1], RVal::UClass(c, _) if c == "S"), "{:?}", a[1]);
    }

    /// A Time with nanoseconds, dumped by a process that dumped model Times
    /// first (Ruby 2.7): `zone` comes before `nano_num` (N55-1).
    #[test]
    fn a_nanosecond_time_writes_zone_first() {
        let ruby: &[u8] = &[
            4, 8, 91, 7, 73, 117, 58, 9, 84, 105, 109, 101, 13, 36, 173, 31, 192, 212, 73, 204, 141, 9, 58, 9, 122, 111, 110, 101,
            73, 34, 8, 85, 84, 67, 6, 58, 6, 69, 70, 58, 13, 110, 97, 110, 111, 95, 110, 117, 109, 105, 2, 92, 2, 58, 13, 110, 97,
            110, 111, 95, 100, 101, 110, 105, 6, 58, 13, 115, 117, 98, 109, 105, 99, 114, 111, 34, 7, 96, 64, 73, 117, 59, 0, 13,
            32, 128, 17, 192, 0, 0, 80, 0, 6, 59, 6, 64, 6,
        ];
        assert_eq!(dump(&load(ruby).unwrap()), ruby);
    }

    /// `IC:` (a String subclass with an encoding ivar) is read with its ivars.
    #[test]
    fn loads_a_string_subclass_with_ivars() {
        // `class S < String; end; Marshal.dump([S.new("ab"), "cd"])` (Ruby 2.7.8)
        let b = [
            0x04, 0x08, 0x5b, 0x07, 0x49, 0x43, 0x3a, 0x06, 0x53, 0x22, 0x07, 0x61, 0x62, 0x06, 0x3a, 0x06, 0x45, 0x46, 0x49, 0x22,
            0x07, 0x63, 0x64, 0x06, 0x3b, 0x06, 0x46,
        ];
        let v = super::load(&b).unwrap();
        let RVal::Array(a) = v else { panic!("{v:?}") };
        assert!(matches!(&a[0], RVal::UClass(c, x) if c == "S" && matches!(&**x, RVal::Str(s, _) if s == b"ab")), "{:?}", a[0]);
        assert!(matches!(&a[1], RVal::Str(s, _) if s == b"cd"), "{:?}", a[1]);
        assert_eq!(super::dump(&RVal::Array(a)), b);
    }

    use super::*;
    use crate::rtime::RTime;

    fn t(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32, frac: &str) -> RVal {
        let secs = chrono::NaiveDate::from_ymd_opt(y, mo, d).unwrap().and_hms_opt(h, mi, s).unwrap().and_utc().timestamp();
        RVal::Time(RTime::new(BigInt::from(secs), frac))
    }

    fn tw(year: i64, mon: i32, mday: i32, hour: i32, min: i32, sec: i32) -> RVal {
        let vtm = crate::rtime::Vtm {
            year: BigInt::from(year),
            mon,
            mday,
            hour,
            min,
            sec,
            frac: String::new(),
            wday: 0,
            yday: 0,
            isdst: 0,
            utc_offset: 0,
            zone: None,
        };
        RVal::Time(RTime::new(crate::rtime::timegmw(&vtm), ""))
    }

    fn ints(v: &[i128]) -> Vec<RVal> {
        v.iter().map(|i| RVal::Int(BigInt::from(*i))).collect()
    }

    /// The values gen.rb dumps, built here (all but Rational times).
    fn built(name: &str) -> Option<RVal> {
        let s = RVal::str;
        let t1 = || RVal::Shared(1, Box::new(t(2026, 12, 9, 1, 2, 3, "")));
        Some(match name {
            "nil" => RVal::Nil,
            "true" => RVal::True,
            "false" => RVal::False,
            "ints" => RVal::Array({
                let mut v = ints(&[0, 1, -1, 122, 123, -123, -124, 255, 256, -256, 65535, (1 << 30) - 1, 1 << 30, -(1 << 30), -(1 << 30) - 1, 1 << 62, (1 << 64) + 5]);
                v.push(RVal::Int(-(BigInt::from(1) << 70usize)));
                v
            }),
            "floats" => RVal::Array(
                [1.5, 0.1, 1e20, 1e-5, 123456789.123, -2.5, 1e100, 0.0, -0.0, 1.5, 1e16, 0.001, 0.0001, 2f64.powf(-1030.0), f64::INFINITY, f64::NEG_INFINITY]
                    .iter()
                    .map(|f| RVal::Float(*f))
                    .collect(),
            ),
            "strings" => RVal::Array(vec![
                s("abc"),
                s("日本語"),
                RVal::Str(vec![0xff, 0], Enc::Binary),
                s("x"),
                s("x"),
                RVal::Str(vec![], Enc::Ascii),
            ]),
            "symbols" => RVal::Array(vec![RVal::sym("a"), RVal::sym("b"), RVal::sym("a"), RVal::sym("名前")]),
            "hash" => RVal::Hash(vec![
                (RVal::sym("a"), RVal::int(1)),
                (RVal::sym("b"), s("x")),
                (RVal::sym("c"), RVal::Array(vec![RVal::Nil, RVal::True])),
            ]),
            "strhash" => RVal::Hash(vec![(s("k"), RVal::int(1)), (RVal::int(2), RVal::sym("v"))]),
            "wide" => RVal::Array(vec![
                t(1800, 1, 1, 0, 0, 0, ""),
                tw(70000, 1, 1, 0, 0, 0),
                tw(4826552, 3, 4, 5, 6, 7),
            ]),
            "joins" => {
                let j = |items: Vec<RVal>| crate::db::cache::join_r(&items, b",");
                RVal::Array(vec![
                    j(vec![RVal::int(1), RVal::int(2)]),
                    j(vec![s("a"), RVal::int(1)]),
                    j(vec![RVal::Nil, s("あ")]),
                    j(vec![]),
                    j(vec![RVal::int(1), s("あ")]),
                    j(vec![RVal::int(1), s("a")]),
                ])
            }
            "uclass" => RVal::Obj(
                "Unlight::CharaCard".into(),
                vec![
                    ("@values".into(), RVal::Hash(vec![(RVal::sym("id"), RVal::int(1))])),
                    ("@errors".into(), RVal::UClass("Sequel::Model::Errors".into(), Box::new(RVal::Hash(vec![])))),
                    ("@this".into(), RVal::Nil),
                ],
            ),
            "model" => {
                let o = |id: i64, name: &str, flag: bool, at: RVal| {
                    RVal::Obj(
                        "Unlight::CharaCard".into(),
                        vec![(
                            "@values".into(),
                            RVal::Hash(vec![
                                (RVal::sym("id"), RVal::int(id)),
                                (RVal::sym("name"), s(name)),
                                (RVal::sym("flag"), RVal::bool(flag)),
                                (RVal::sym("at"), at),
                                (RVal::sym("f"), RVal::Float(2.5)),
                            ]),
                        )],
                    )
                };
                RVal::Array(vec![o(1, "カード", false, t1()), o(2, "x", true, t(2020, 1, 1, 0, 0, 0, ""))])
            }
            _ => return None,
        })
    }

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn dumps_and_loads_like_ruby() {
        let tsv = include_str!("../../tests/fixtures/marshal/ruby.tsv");
        let mut n = 0;
        for line in tsv.lines() {
            let (name, want) = line.split_once('\t').unwrap();
            let bytes: Vec<u8> = (0..want.len()).step_by(2).map(|i| u8::from_str_radix(&want[i..i + 2], 16).unwrap()).collect();
            let loaded = load(&bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
            if let Some(v) = built(name) {
                assert_eq!(hex(&dump(&v)), want, "{name}: dump");
                n += 1;
            }
            // values with no shared objects dump back to the same bytes
            if !["times", "model"].contains(&name) {
                assert_eq!(hex(&dump(&loaded)), want, "{name}: load and dump");
            }
            // what was loaded reads back as the same values
            let again = load(&dump(&loaded)).unwrap();
            assert_eq!(format!("{again:?}"), format!("{loaded:?}"), "{name}: load");
        }
        assert_eq!(n, 13);
    }
}
