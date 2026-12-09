//! The memcached entries (`CACHE`) the original servers share across
//! processes: a Match server's MatchLog id for a room, duel penalties, the
//! Watch server's recorded duel commands, the master-data lists.
//!
//! Like the original (`Dalli::Client.new MEMCACHE_CONFIG, namespace: 'unlight'`),
//! the entries live in a memcached server: `UNLIGHT_MEMCACHE` names it
//! (`host:port`, default `localhost:11211`, the `MEMCACHE_CONFIG` of
//! db_config.rb). memcached itself keeps the TTLs, so expiry follows its clock,
//! and every process sees the same entries and the same `flush_all`.
//! `UNLIGHT_MEMCACHE=sqlite` keeps them in a table of the game database
//! (`rs_cache`) instead, for a setup without a memcached server.
//!
//! Values are stored as Dalli 2.0.5 stores them: the Ruby value's
//! `Marshal.dump` with flag 1 (`FLAG_MARSHALLED`; no compression is
//! configured), so Ruby and Rust servers can share one memcached. Callers
//! hand over JSON (Hashes with Symbol keys, UTF-8 Strings, see [`json_to_r`])
//! or the Ruby value itself ([`set_r`]). `set(key, nil)` stores a nil, which
//! reads back as `None` like a memcached miss.

use serde_json::Value;

use super::rmarshal::{self, RVal};
use sqlx::SqlitePool;

fn now() -> f64 {
    crate::time::now_micros() as f64 / 1_000_000.0
}

/// `MEMCACHE_OPTIONS[:namespace]`.
/// MEMCACHE_OPTIONS' namespace. `UNLIGHT_MEMCACHE_NAMESPACE` (a test aid)
/// lets a compare run share the memcached of a Ruby stage that uses another.
fn namespace() -> &'static str {
    static N: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    N.get_or_init(|| std::env::var("UNLIGHT_MEMCACHE_NAMESPACE").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "unlight".into()))
}

/// The memcached server, or None for the SQLite table.
fn server() -> Option<&'static str> {
    static S: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    S.get_or_init(|| match std::env::var("UNLIGHT_MEMCACHE") {
        Ok(v) if v == "sqlite" => None,
        Ok(v) if !v.is_empty() => Some(v),
        _ => Some("localhost:11211".into()),
    })
    .as_deref()
}

/// The memcached binary protocol (what Dalli speaks) over one shared connection,
/// with Dalli 2.0.5's server state: a failed socket operation or connect counts
/// a failure; the second one marks the server down, and for `down_retry_delay`
/// (1 s) after that every operation fails without trying to connect
/// (`Dalli::RingError: No server available`). Only a successful connect
/// (`up!`) clears the count. `Client#perform` retries an operation after a
/// failure until the server is down or the operation succeeds.
mod mc {
    use std::time::{Duration, SystemTime};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::Mutex;

    /// `Dalli::Server` (`@sock`, `@fail_count`, `@last_down_at`).
    struct Server {
        sock: Option<TcpStream>,
        fail_count: u32,
        /// `@last_down_at = Time.now`: the wall clock.
        last_down_at: Option<SystemTime>,
    }

    static SERVER: Mutex<Server> = Mutex::const_new(Server { sock: None, fail_count: 0, last_down_at: None });

    /// `DEFAULTS[:down_retry_delay]`.
    const DOWN_RETRY_DELAY: Duration = Duration::from_secs(1);
    /// `DEFAULTS[:socket_timeout]`.
    const SOCKET_TIMEOUT: Duration = Duration::from_millis(500);
    /// `DEFAULTS[:socket_max_failures]`.
    const SOCKET_MAX_FAILURES: u32 = 2;
    /// `DEFAULTS[:socket_failure_delay]`.
    const SOCKET_FAILURE_DELAY: Duration = Duration::from_millis(10);

    pub struct Reply {
        pub status: u16,
        /// The item's client flags (a get's extras).
        pub flags: u32,
        pub value: Vec<u8>,
    }

    fn packet(op: u8, extras: &[u8], key: &[u8], value: &[u8]) -> Vec<u8> {
        let mut req = Vec::with_capacity(24 + extras.len() + key.len() + value.len());
        req.push(0x80);
        req.push(op);
        req.extend_from_slice(&(key.len() as u16).to_be_bytes());
        req.push(extras.len() as u8);
        req.push(0);
        req.extend_from_slice(&0u16.to_be_bytes());
        req.extend_from_slice(&((extras.len() + key.len() + value.len()) as u32).to_be_bytes());
        req.extend_from_slice(&0u32.to_be_bytes());
        req.extend_from_slice(&0u64.to_be_bytes());
        req.extend_from_slice(extras);
        req.extend_from_slice(key);
        req.extend_from_slice(value);
        req
    }

    async fn exchange(s: &mut TcpStream, req: &[u8]) -> anyhow::Result<Reply> {
        tokio::time::timeout(SOCKET_TIMEOUT, s.write_all(req)).await??;
        let mut h = [0u8; 24];
        tokio::time::timeout(SOCKET_TIMEOUT, s.read_exact(&mut h)).await??;
        if h[0] != 0x81 {
            anyhow::bail!("memcached: bad reply magic {}", h[0]);
        }
        let klen = u16::from_be_bytes([h[2], h[3]]) as usize;
        let elen = h[4] as usize;
        let status = u16::from_be_bytes([h[6], h[7]]);
        let total = u32::from_be_bytes([h[8], h[9], h[10], h[11]]) as usize;
        let mut body = vec![0u8; total];
        tokio::time::timeout(SOCKET_TIMEOUT, s.read_exact(&mut body)).await??;
        let value = body.get(elen + klen..).map(<[u8]>::to_vec).unwrap_or_default();
        let flags = if elen >= 4 { u32::from_be_bytes([body[0], body[1], body[2], body[3]]) } else { 0 };
        Ok(Reply { status, flags, value })
    }

    impl Server {
        /// `failure!`, and `down!` from it on the second failure.
        async fn failure(&mut self) {
            self.fail_count += 1;
            self.sock = None;
            if self.fail_count >= SOCKET_MAX_FAILURES {
                self.last_down_at = Some(SystemTime::now());
            } else {
                tokio::time::sleep(SOCKET_FAILURE_DELAY).await;
            }
        }

        /// `alive?`: an open socket, or a connect (with the `version` request
        /// that opens it) once `down_retry_delay` has passed.
        async fn alive(&mut self, addr: &str) -> bool {
            if self.sock.is_some() {
                return true;
            }
            if self.last_down_at.is_some_and(|t| t + DOWN_RETRY_DELAY >= SystemTime::now()) {
                return false;
            }
            let r: anyhow::Result<TcpStream> = async {
                let mut s = tokio::time::timeout(SOCKET_TIMEOUT, TcpStream::connect(addr)).await??;
                let _ = s.set_nodelay(true);
                exchange(&mut s, &packet(0x0b, &[], &[], &[])).await?;
                Ok(s)
            }
            .await;
            match r {
                Ok(s) => {
                    // `up!`
                    self.sock = Some(s);
                    self.fail_count = 0;
                    self.last_down_at = None;
                    true
                }
                Err(_) => {
                    self.failure().await;
                    false
                }
            }
        }
    }

    /// `Client#perform`: one request and its reply.
    /// `Server#request` called directly (as `Client#flush` does): no retry,
    /// a socket failure raises to the caller.
    pub async fn call_once(addr: &str, op: u8, extras: &[u8], key: &[u8], value: &[u8]) -> anyhow::Result<Reply> {
        let req = packet(op, extras, key, value);
        let mut sv = SERVER.lock().await;
        if !sv.alive(addr).await {
            anyhow::bail!("{addr} is down (Dalli::NetworkError)");
        }
        let s = sv.sock.as_mut().unwrap();
        match exchange(s, &req).await {
            Ok(r) => Ok(r),
            Err(e) => {
                sv.failure().await;
                anyhow::bail!("Socket operation failed (Dalli::NetworkError): {e}")
            }
        }
    }

    pub async fn call(addr: &str, op: u8, extras: &[u8], key: &[u8], value: &[u8]) -> anyhow::Result<Reply> {
        let req = packet(op, extras, key, value);
        let mut sv = SERVER.lock().await;
        loop {
            if !sv.alive(addr).await {
                anyhow::bail!("No server available (Dalli::RingError)");
            }
            let s = sv.sock.as_mut().unwrap();
            match exchange(s, &req).await {
                Ok(r) => return Ok(r),
                Err(_) => sv.failure().await,
            }
        }
    }
}

/// The namespaced key as raw bytes (client text is stored `rawstr`-encoded).
fn ns_key(key: &str) -> Vec<u8> {
    let mut k = format!("{}:", namespace()).into_bytes();
    k.extend_from_slice(&crate::db::raw(key));
    k
}

/// `validate_key`: Dalli raises for a namespaced key over 250 characters, and
/// memcached refuses one over 250 bytes (a raised response error); keys built
/// from client bytes are binary, so both count bytes.
fn check_key(key: &str) -> anyhow::Result<()> {
    let k = ns_key(key);
    if k.len() > 250 {
        anyhow::bail!("key too long {:?} (ArgumentError)", String::from_utf8_lossy(&k));
    }
    Ok(())
}

/// Create the cache table when it is missing (only for the SQLite fallback).
pub async fn ensure(pool: &SqlitePool) -> anyhow::Result<()> {
    if server().is_some() {
        return Ok(());
    }
    sqlx::query("CREATE TABLE IF NOT EXISTS rs_cache (key TEXT PRIMARY KEY NOT NULL, value TEXT, expires_at REAL)")
        .execute(pool)
        .await?;
    Ok(())
}

/// `CACHE.flush_all`: constants.rb empties the whole cache every time a process loads
/// ("キャッシュを念のため全削除"), so every server start and every script run does.
pub async fn flush_all(pool: &SqlitePool) -> anyhow::Result<()> {
    if let Some(addr) = server() {
        mc::call_once(addr, 0x08, &[], &[], &[]).await?;
        return Ok(());
    }
    sqlx::query("DELETE FROM rs_cache").execute(pool).await?;
    Ok(())
}

/// `CACHE.get(key)` as JSON (see [`r_to_json`]).
pub async fn get(pool: &SqlitePool, key: &str) -> anyhow::Result<Option<Value>> {
    Ok(get_r(pool, key).await?.map(|v| r_to_json(&v)).filter(|v| !v.is_null()))
}

/// `CACHE.get(key)`: the Ruby value (None for a miss or a stored nil).
pub async fn get_r(pool: &SqlitePool, key: &str) -> anyhow::Result<Option<RVal>> {
    check_key(key)?;
    let (flags, body) = if let Some(addr) = server() {
        let r = mc::call(addr, 0x00, &[], &ns_key(key), &[]).await?;
        // `generic_response`: 1 is nil, 2 and 5 are false, any other error raises.
        match r.status {
            0 => {}
            1 | 2 | 5 => return Ok(None),
            st => anyhow::bail!("Response error {st} (Dalli::DalliError)"),
        }
        (r.flags, r.value)
    } else {
        let row: Option<(Option<String>, Option<f64>)> =
            sqlx::query_as("SELECT value, expires_at FROM rs_cache WHERE key = ?").bind(key).fetch_optional(pool).await?;
        let Some((v, exp)) = row else { return Ok(None) };
        // memcached's clock counts whole seconds: an entry is gone once
        // `exptime <= current_time`.
        if exp.is_some_and(|e| e <= now().floor()) {
            return Ok(None);
        }
        let hex = v.unwrap_or_default();
        let b = (0..hex.len() / 2).filter_map(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).ok()).collect();
        (FLAG_MARSHALLED, b)
    };
    deserialize(flags, &body).map(|v| Some(v).filter(|v| *v.inner() != RVal::Nil))
}

/// Dalli's `deserialize`: inflate (flag 2), then `Marshal.load` (flag 1).
fn deserialize(flags: u32, body: &[u8]) -> anyhow::Result<RVal> {
    let body: std::borrow::Cow<[u8]> = if flags & 2 != 0 {
        use std::io::Read;
        let mut out = Vec::new();
        flate2::read::ZlibDecoder::new(body)
            .read_to_end(&mut out)
            .map_err(|e| anyhow::anyhow!("Unable to uncompress value: {e} (Dalli::DalliError)"))?;
        out.into()
    } else {
        body.into()
    };
    if flags & FLAG_MARSHALLED != 0 {
        rmarshal::load(&body).map_err(|e| anyhow::anyhow!("Unable to unmarshal value: {e} (Dalli::DalliError)"))
    } else {
        // a raw value comes back as the String it is
        Ok(RVal::Str(body.into_owned(), rmarshal::Enc::Binary))
    }
}

/// Dalli's `FLAG_MARSHALLED`.
const FLAG_MARSHALLED: u32 = 1;

/// The Ruby value a JSON value stands for: objects are Hashes with Symbol
/// keys (in the JSON's key order), strings UTF-8 Strings of their
/// rawstr-decoded bytes, numbers Integers (or Floats when not whole), each
/// container and String a new object.
pub fn json_to_r(v: &Value) -> RVal {
    match v {
        Value::Null => RVal::Nil,
        Value::Bool(b) => RVal::bool(*b),
        Value::Number(n) => match (n.as_i64(), n.as_u64()) {
            (Some(i), _) => RVal::int(i),
            (_, Some(u)) => RVal::Int(u.into()),
            _ => RVal::Float(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(t) => RVal::Str(unlight_protocol::rawstr::decode(t.as_bytes()).into_owned(), rmarshal::Enc::Utf8),
        Value::Array(a) => RVal::Array(a.iter().map(json_to_r).collect()),
        Value::Object(o) => RVal::Hash(o.iter().map(|(k, x)| (RVal::sym(k), json_to_r(x))).collect()),
    }
}

/// A Ruby value as the JSON the callers read: Hashes (and a model's
/// `@values`) are objects keyed by their keys' text, Strings and Symbols
/// strings (rawstr-encoded bytes), a Time its UTC text, an Integer past 64
/// bits a float.
pub fn r_to_json(v: &RVal) -> Value {
    match v.inner() {
        RVal::Nil => Value::Null,
        RVal::True => Value::Bool(true),
        RVal::False => Value::Bool(false),
        RVal::Int(i) => {
            use num_traits::ToPrimitive;
            match i.to_i64() {
                Some(x) => Value::from(x),
                None => i.to_f64().and_then(serde_json::Number::from_f64).map_or(Value::Null, Value::Number),
            }
        }
        RVal::Float(f) => serde_json::Number::from_f64(*f).map_or(Value::Null, Value::Number),
        RVal::Str(b, _) => Value::String(unlight_protocol::rawstr::encode(b)),
        RVal::Sym(s) => Value::String(s.clone()),
        RVal::Array(a) => Value::Array(a.iter().map(r_to_json).collect()),
        RVal::Hash(h) => Value::Object(h.iter().map(|(k, x)| (key_text(k), r_to_json(x))).collect()),
        RVal::Obj(_, ivars) => match ivars.iter().find(|(k, _)| k == "@values") {
            Some((_, vals)) => r_to_json(vals),
            None => Value::Object(ivars.iter().map(|(k, x)| (k.trim_start_matches('@').to_string(), r_to_json(x))).collect()),
        },
        RVal::Time(t) => Value::String(time_text(t)),
        RVal::Shared(..) | RVal::UClass(..) => unreachable!(),
    }
}

/// Ruby `to_s` of a value inside `Array#join(sep)` (nested Arrays joined
/// too), as rawstr text.
pub fn ruby_join(v: &RVal, sep: &str) -> String {
    match v.inner() {
        RVal::Array(a) => a.iter().map(|x| ruby_join(x, sep)).collect::<Vec<_>>().join(sep),
        RVal::Nil => String::new(),
        RVal::True => "true".into(),
        RVal::False => "false".into(),
        RVal::Int(i) => i.to_string(),
        RVal::Float(f) => crate::rule::num::ruby_float_to_s(*f),
        RVal::Str(b, _) => unlight_protocol::rawstr::encode(b),
        RVal::Sym(s) => s.clone(),
        other => r_to_json(other).to_string(),
    }
}

/// `Array#join(sep)` as a Ruby String: the result takes the encoding of the
/// first element's text, and an ASCII-only result takes that of the first
/// non-ASCII piece appended (`ary_join_1`, `rb_enc_cr_str_buf_cat`).
pub fn join_r(items: &[RVal], sep: &[u8]) -> RVal {
    use rmarshal::Enc;
    fn piece(v: &RVal) -> (Vec<u8>, Enc) {
        match v.inner() {
            RVal::Str(b, e) => (b.clone(), e.clone()),
            RVal::Array(a) => match join_r(a, b",") {
                RVal::Str(b, e) => (b, e),
                _ => unreachable!(),
            },
            RVal::Sym(s) => (s.clone().into_bytes(), Enc::Ascii),
            other => (ruby_join(other, ",").into_bytes(), Enc::Ascii),
        }
    }
    let mut out = Vec::new();
    let mut enc = Enc::Ascii;
    for (i, x) in items.iter().enumerate() {
        if i > 0 {
            out.extend_from_slice(sep);
        }
        let (b, e) = piece(x);
        if i == 0 {
            enc = e;
        } else if out.is_ascii() && !b.is_ascii() {
            enc = e;
        }
        out.extend_from_slice(&b);
    }
    RVal::Str(out, enc)
}

fn key_text(k: &RVal) -> String {
    match r_to_json(k) {
        Value::String(s) => s,
        other => other.to_string(),
    }
}

/// A UTC Time as text: Sequel's literal (`%Y-%m-%d %H:%M:%S.%6N`), with
/// any digits past the microsecond kept.
pub fn time_text(t: &crate::rtime::RTime) -> String {
    let v = crate::rtime::gmtimew(&t.secs, &t.frac);
    let frac = if t.frac.len() > 6 { t.frac.clone() } else { format!("{:0<6}", t.frac) };
    format!("{}.{frac}", v.ymd_hms(' '))
}

/// Dalli 2.0's guard_max_value (value_max_bytes, 1 MB): a serialized value
/// over the limit raises before the server is contacted.
pub fn guard_max_value(key: &str, size: usize) -> anyhow::Result<()> {
    if size > 1024 * 1024 {
        anyhow::bail!(
            "Value too large, memcached can only store {} bytes per key [key: unlight:{key}, size: {size}]",
            1024 * 1024
        );
    }
    Ok(())
}

/// memcached 1.6's `item_size_ok` (`-I 1m`) for the item Dalli would store:
/// the item header (48 bytes), the key and its NUL, the 4-byte client flags
/// (Dalli sets FLAG_SERIALIZED), the value with its CRLF and the 8-byte CAS
/// must fit in 1 MiB, else the set answers status 3, which Dalli raises.
/// The value is Ruby's Marshal dump of `ruby_size` bytes, whatever form
/// this server stores.
fn item_size_ok(key: &str, ruby_size: usize) -> anyhow::Result<()> {
    let total = 48 + ns_key(key).len() + 1 + 4 + ruby_size + 2 + 8;
    if total > 1024 * 1024 {
        anyhow::bail!("Response error 3: Value too large (Dalli::DalliError)");
    }
    Ok(())
}

/// `CACHE.set(key, value, ttl)` of the Ruby value `json_to_r(value)`; a `ttl` of 0 never expires.
pub async fn set(pool: &SqlitePool, key: &str, value: &Value, ttl: i64) -> anyhow::Result<()> {
    set_r(pool, key, &json_to_r(value), ttl, None).await
}

/// `set` where Ruby's value dumps to `ruby_size` bytes, more than the value
/// built here (Ruby shares objects the JSON form repeats, or the reverse).
pub async fn set_sized(pool: &SqlitePool, key: &str, value: &Value, ttl: i64, ruby_size: usize) -> anyhow::Result<()> {
    set_r(pool, key, &json_to_r(value), ttl, Some(ruby_size)).await
}

/// `CACHE.set(key, value, ttl)` of a Ruby value. Dalli checks the dump's
/// size (`ruby_size` when the original's dump differs in size).
pub async fn set_r(pool: &SqlitePool, key: &str, value: &RVal, ttl: i64, ruby_size: Option<usize>) -> anyhow::Result<()> {
    check_key(key)?;
    let body = rmarshal::dump(value);
    let size = ruby_size.unwrap_or(body.len());
    guard_max_value(key, size)?;
    if let Err(e) = item_size_ok(key, size) {
        // memcached unlinks the key's old item when it refuses a set as too
        // large ("avoid stale data persisting"), so a later get is nil.
        delete(pool, key).await?;
        return Err(e);
    }
    if let Some(addr) = server() {
        let mut extras = Vec::with_capacity(8);
        extras.extend_from_slice(&FLAG_MARSHALLED.to_be_bytes());
        extras.extend_from_slice(&(ttl as u32).to_be_bytes());
        let r = mc::call(addr, 0x01, &extras, &ns_key(key), &body).await?;
        // `generic_response`: 2 and 5 return false (not stored), 1 nil; other errors raise.
        if !matches!(r.status, 0 | 1 | 2 | 5) {
            anyhow::bail!("Response error {} (Dalli::DalliError)", r.status);
        }
        return Ok(());
    }
    // memcached stores `current_time + ttl` in whole seconds, so an entry set
    // at r.f seconds expires at r + ttl.
    let exp = if ttl > 0 { Some(now().floor() + ttl as f64) } else { None };
    let hex: String = body.iter().map(|x| format!("{x:02x}")).collect();
    sqlx::query("INSERT OR REPLACE INTO rs_cache (key, value, expires_at) VALUES (?, ?, ?)")
        .bind(key)
        .bind(hex)
        .bind(exp)
        .execute(pool)
        .await?;
    Ok(())
}

/// `CACHE.delete(key)`.
pub async fn delete(pool: &SqlitePool, key: &str) -> anyhow::Result<()> {
    check_key(key)?;
    if let Some(addr) = server() {
        let r = mc::call(addr, 0x04, &[], &ns_key(key), &[]).await?;
        if !matches!(r.status, 0 | 1 | 2 | 5) {
            anyhow::bail!("Response error {} (Dalli::DalliError)", r.status);
        }
        return Ok(());
    }
    sqlx::query("DELETE FROM rs_cache WHERE key = ?").bind(key).execute(pool).await?;
    Ok(())
}

#[cfg(test)]
mod item_size_tests {
    /// Dalli 2.0.5 against memcached 1.6.24 (`-I 1m`): with this key the
    /// largest Marshal dump stored is 1,048,483 bytes.
    #[test]
    fn memcached_refuses_past_the_item_limit() {
        assert!(super::item_size_ok("watch_duel_command:abc", 1_048_483).is_ok());
        assert!(super::item_size_ok("watch_duel_command:abc", 1_048_484).is_err());
    }

    /// A set memcached refuses drops the old value (Dalli 2.0.5 + memcached
    /// 1.6.24: `get` is nil afterwards); one Dalli refuses itself keeps it.
    #[tokio::test]
    async fn a_refused_set_drops_the_old_value() {
        // needs `UNLIGHT_MEMCACHE` (a scratch memcached, or `sqlite`)
        if std::env::var("UNLIGHT_MEMCACHE").is_err() {
            return;
        }
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE rs_cache (key TEXT PRIMARY KEY, value TEXT, expires_at REAL)").execute(&pool).await.unwrap();
        let v = serde_json::json!([1, 2, 3]);
        super::set(&pool, "k", &v, 0).await.unwrap();
        assert!(super::set_sized(&pool, "k", &v, 0, 2 * 1024 * 1024).await.is_err());
        assert_eq!(super::get(&pool, "k").await.unwrap(), Some(v.clone()));
        assert!(super::set_sized(&pool, "k", &v, 0, 1_048_576).await.is_err());
        assert_eq!(super::get(&pool, "k").await.unwrap(), None);
    }
}
