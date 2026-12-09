//! Port of `app/server/src/net/srp.rb`.
//!
//! The Ruby code works on lowercase hex strings without leading zeros and
//! hashes them with its own `hex2array`, which turns an odd trailing nibble
//! into a whole byte (`"a"` -> `0x0a`). Values hashed this way are part of the
//! protocol, so every quirk is kept as is.

use num_bigint::{BigInt, Sign};
use num_integer::Integer;
use num_traits::{One, Zero};
use sha1::{Digest, Sha1};

pub const DEFAULT_N_HEX: &str = "115b8b692e0e045692cf280b436735c77a5a9e8a9e7ed56c965f87db5b2a2ece3";

pub struct Srp {
    n: BigInt,
    g: BigInt,
    k: BigInt,
    m: Vec<u8>,
}

impl Default for Srp {
    fn default() -> Self {
        Self::new()
    }
}

/// Ruby `String#hex`: optional sign, optional `0x`, then hex digits and
/// underscores up to the first other character. No digits gives 0.
pub fn ruby_hex(s: &str) -> BigInt {
    let mut b = s.trim_start_matches([' ', '\t', '\n', '\x0b', '\x0c', '\r']).as_bytes();
    let mut neg = false;
    if let Some((&c, rest)) = b.split_first() {
        if c == b'-' || c == b'+' {
            neg = c == b'-';
            b = rest;
        }
    }
    if b.len() >= 2 && b[0] == b'0' && (b[1] == b'x' || b[1] == b'X') {
        b = &b[2..];
    }
    let mut digits = Vec::new();
    let mut last_us = true;
    for &c in b {
        if c.is_ascii_hexdigit() {
            digits.push(c);
            last_us = false;
        } else if c == b'_' && !last_us {
            last_us = true;
        } else {
            break;
        }
    }
    if digits.is_empty() {
        return BigInt::zero();
    }
    let v = BigInt::parse_bytes(&digits, 16).unwrap_or_default();
    if neg {
        -v
    } else {
        v
    }
}

/// Ruby `Integer#to_s(16)`.
pub fn to_hex(v: &BigInt) -> String {
    v.to_str_radix(16)
}

/// `SRP#hex2array`: pairs of characters through `String#hex`.
pub fn hex2array(h: impl AsRef<[u8]>) -> Vec<u8> {
    let b = h.as_ref();
    (0..b.len())
        .step_by(2)
        .map(|i| {
            let end = (i + 2).min(b.len());
            let s = String::from_utf8_lossy(&b[i..end]);
            let v = ruby_hex(&s);
            // Array#pack('C*') keeps the low byte.
            let (sign, bytes) = v.to_bytes_le();
            let lo = bytes.first().copied().unwrap_or(0);
            if sign == Sign::Minus {
                lo.wrapping_neg()
            } else {
                lo
            }
        })
        .collect()
}

/// `SRP#hex2array` on a UTF-8 String: `length` and `[i, 2]` count characters
/// (a byte that does not start a valid character is one character).
pub fn hex2array_utf8(b: &[u8]) -> Vec<u8> {
    let mut chars: Vec<&[u8]> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let want = match b[i] {
            0x00..=0x7f => 1,
            0xc0..=0xdf => 2,
            0xe0..=0xef => 3,
            0xf0..=0xf7 => 4,
            _ => 1,
        };
        let n = if i + want <= b.len() && std::str::from_utf8(&b[i..i + want]).is_ok() { want } else { 1 };
        chars.push(&b[i..i + n]);
        i += n;
    }
    (0..chars.len())
        .step_by(2)
        .map(|k| {
            let mut pair = chars[k].to_vec();
            if let Some(c) = chars.get(k + 1) {
                pair.extend_from_slice(c);
            }
            hex2array(&pair).first().copied().unwrap_or(0)
        })
        .collect()
}

/// `SRP#array2hex`.
pub fn array2hex(a: &[u8]) -> String {
    hex::encode(a)
}

/// `SRP#sha1_hash_hex`.
pub fn sha1_hash_hex(h: impl AsRef<[u8]>) -> String {
    hex::encode(Sha1::digest(hex2array(h)))
}

/// `Digest::SHA1.hexdigest`.
pub fn sha1_hex(data: &[u8]) -> String {
    hex::encode(Sha1::digest(data))
}

fn modpow(b: &BigInt, e: &BigInt, m: &BigInt) -> BigInt {
    // GMP powmod; results are always in [0, m).
    let base = b.mod_floor(m);
    base.modpow(e, m)
}

fn nzero(n: isize) -> String {
    "0".repeat(n.max(0) as usize)
}

impl Srp {
    pub fn new() -> Self {
        let n = ruby_hex(DEFAULT_N_HEX);
        let g = BigInt::from(2);
        let k = Self::compute_k(&n, &g);
        let mut tn = to_hex(&n);
        if tn.len() & 1 == 1 {
            tn.insert(0, '0');
        }
        let a = hex2array(&sha1_hash_hex(&tn));
        let b = hex2array(&sha1_hash_hex(&to_hex(&g)));
        let m = a.iter().enumerate().map(|(i, x)| x ^ b[i % b.len()]).collect();
        Self { n, g, k, m }
    }

    pub fn k(&self) -> &BigInt {
        &self.k
    }

    /// `srp_compute_k` for SRP-6a.
    fn compute_k(n: &BigInt, g: &BigInt) -> BigInt {
        let nhex = to_hex(n);
        let mut hashin = String::new();
        if nhex.len() & 1 == 0 {
            hashin += &nhex;
        } else {
            hashin += "0";
            hashin += &nhex;
        }
        let ghex = to_hex(g);
        hashin += &nzero(nhex.len() as isize - ghex.len() as isize);
        hashin += &ghex;
        let k = ruby_hex(&sha1_hash_hex(&hashin));
        if &k < n {
            k
        } else {
            k.mod_floor(n)
        }
    }

    /// `rand_hex`: `SHA1(Time.now.to_s + rand(1000).to_s + "takuramakuran")`
    /// as 40 hex characters (`Time#to_s` is local time, `%Y-%m-%d %H:%M:%S %z`).
    pub fn rand_hex(&self) -> String {
        let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S %z").to_string();
        self.rand_hex_with(rand::Rng::gen_range(&mut rand::thread_rng(), 0..1000), &now)
    }

    /// `rand_hex` with `rand(1000)` drawn by the caller (the server's `Kernel#rand`) and
    /// `Time.now.to_s` given by it (the server's clock and glibc local zone).
    pub fn rand_hex_with(&self, r: u64, now: &str) -> String {
        sha1_hex(format!("{now}{r}takuramakuran").as_bytes())
    }

    /// `get_private_key` (client side, used by tests and tools).
    pub fn private_key(&self, username: &str, password: &str, salt: &str) -> String {
        let ih = sha1_hex(format!("{username}:{password}").as_bytes());
        let oh = ruby_hex(&sha1_hash_hex(&(salt.to_string() + &ih)));
        let x = if oh < self.n { oh } else { oh.mod_floor(&(&self.n - BigInt::one())) };
        to_hex(&x)
    }

    /// `get_verifier`.
    pub fn verifier(&self, private_key: &str) -> String {
        to_hex(&modpow(&self.g, &ruby_hex(private_key), &self.n))
    }

    /// Client public key `A = g^a mod N` (client side).
    pub fn client_public_key(&self, a: &str) -> String {
        to_hex(&modpow(&self.g, &ruby_hex(a), &self.n))
    }

    /// `get_server_public_key`: `B = g^b + k*v mod N`.
    pub fn server_public_key(&self, rnd: &str, verifier: &str) -> String {
        let tmp = modpow(&self.g, &ruby_hex(rnd), &self.n);
        to_hex(&(tmp + ruby_hex(verifier) * &self.k).mod_floor(&self.n))
    }

    /// `srp_compute_u` for SRP-6a; returns hex.
    /// The client key is the packet's bytes (a binary String in Ruby).
    pub fn compute_u(&self, ahex: impl AsRef<[u8]>, bhex: &str) -> String {
        let ahex = ahex.as_ref();
        let nlen = 2 * ((self.n.bits() as isize + 7) >> 3);
        let mut hashin = nzero(nlen - ahex.len() as isize).into_bytes();
        hashin.extend_from_slice(ahex);
        hashin.extend_from_slice((nzero(nlen - bhex.len() as isize) + bhex).as_bytes());
        let u = sha1_hash_hex(&hashin);
        if ruby_hex(&u) < self.n {
            u
        } else {
            // Unreachable with a 160-bit hash and this N; Ruby would return an Integer here.
            to_hex(&ruby_hex(&u).mod_floor(&(&self.n - BigInt::one())))
        }
    }

    /// `get_session_key`: `S = (A * v^u)^b mod N`.
    pub fn session_key(&self, c_pub: impl AsRef<[u8]>, s_pub: &str, verifier: &str, rnd: &str) -> String {
        let c_pub = c_pub.as_ref();
        let u = ruby_hex(&self.compute_u(c_pub, s_pub));
        let x = modpow(&ruby_hex(verifier), &u, &self.n);
        // `String#hex` stops at the first byte that is not a hex digit.
        let y = (x * ruby_hex(&String::from_utf8_lossy(c_pub))).mod_floor(&self.n);
        to_hex(&modpow(&y, &ruby_hex(rnd), &self.n))
    }

    /// Client session key `S = (B - k*g^x)^(a + u*x) mod N` (client side).
    pub fn client_session_key(&self, s_pub: &str, x: &str, a: &str, c_pub: &str) -> String {
        let u = ruby_hex(&self.compute_u(c_pub, s_pub));
        let x = ruby_hex(x);
        let bx = modpow(&self.g, &x, &self.n);
        let btmp = ruby_hex(s_pub) + &self.n * &self.k - (bx * &self.k).mod_floor(&self.n);
        to_hex(&modpow(&btmp, &(x * u + ruby_hex(a)), &self.n))
    }

    /// `get_strong_key`.
    pub fn strong_key(&self, session_key: &str) -> String {
        sha1_hash_hex(session_key)
    }

    /// `get_matcher`.
    pub fn matcher(&self, c_pub: impl AsRef<[u8]>, s_pub: &str, username: &[u8], salt: &str, strong_key: &str) -> String {
        let mut h = (array2hex(&self.m) + &sha1_hex(username) + salt).into_bytes();
        h.extend_from_slice(c_pub.as_ref());
        h.extend_from_slice((s_pub.to_string() + strong_key).as_bytes());
        sha1_hash_hex(h)
    }

    /// `get_matcher` with the stored salt's bytes (a UTF-8 String in Ruby):
    /// a non-ASCII salt makes the string UTF-8, so `hex2array` counts
    /// characters; with a non-ASCII (binary) client key as well, `+` raises.
    pub fn matcher_salt(&self, c_pub: impl AsRef<[u8]>, s_pub: &str, username: &[u8], salt: &[u8], strong_key: &str) -> Result<String, String> {
        let c = c_pub.as_ref();
        if salt.is_ascii() {
            return Ok(self.matcher(c, s_pub, username, std::str::from_utf8(salt).unwrap(), strong_key));
        }
        if !c.is_ascii() {
            return Err("incompatible character encodings: UTF-8 and ASCII-8BIT".into());
        }
        let mut h = (array2hex(&self.m) + &sha1_hex(username)).into_bytes();
        h.extend_from_slice(salt);
        h.extend_from_slice(c);
        h.extend_from_slice((s_pub.to_string() + strong_key).as_bytes());
        Ok(hex::encode(Sha1::digest(hex2array_utf8(&h))))
    }

    /// `get_cert`.
    pub fn cert(&self, c_pub: impl AsRef<[u8]>, matcher: &str, strong_key: &str) -> String {
        let mut h = c_pub.as_ref().to_vec();
        h.extend_from_slice((matcher.to_string() + strong_key).as_bytes());
        sha1_hash_hex(h)
    }
}

#[cfg(test)]
mod tests;
