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
//! Values are JSON. `set(key, nil)` stores a nil, which reads back as `None`
//! like a memcached miss.

use serde_json::Value;
use sqlx::SqlitePool;

fn now() -> f64 {
    crate::time::now_micros() as f64 / 1_000_000.0
}

/// `MEMCACHE_OPTIONS[:namespace]`.
const NAMESPACE: &str = "unlight";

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
        Ok(Reply { status, value })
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
    let mut k = format!("{NAMESPACE}:").into_bytes();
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

/// `CACHE.get(key)`.
pub async fn get(pool: &SqlitePool, key: &str) -> anyhow::Result<Option<Value>> {
    check_key(key)?;
    if let Some(addr) = server() {
        let r = mc::call(addr, 0x00, &[], &ns_key(key), &[]).await?;
        // `generic_response`: 1 is nil, 2 and 5 are false, any other error raises.
        match r.status {
            0 => {}
            1 | 2 | 5 => return Ok(None),
            st => anyhow::bail!("Response error {st} (Dalli::DalliError)"),
        }
        return Ok(serde_json::from_slice(&unpack_body(&r.value)).ok().filter(|v: &Value| !v.is_null()));
    }
    let row: Option<(Option<String>, Option<f64>)> =
        sqlx::query_as("SELECT value, expires_at FROM rs_cache WHERE key = ?").bind(key).fetch_optional(pool).await?;
    let Some((v, exp)) = row else { return Ok(None) };
    // memcached's clock counts whole seconds: an entry is gone once
    // `exptime <= current_time`.
    if exp.is_some_and(|e| e <= now().floor()) {
        return Ok(None);
    }
    Ok(v.and_then(|s| serde_json::from_str(&s).ok()).filter(|v: &Value| !v.is_null()))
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

/// Marks a value body stored deflated: JSON never starts with a NUL.
const PACKED: &[u8] = b"\0z";

/// A JSON body memcached would refuse (its item limit is 1 MB with the key)
/// is stored deflated: Ruby's Marshal form of the same value can be smaller
/// than Rust's JSON, and the 1 MB check is made on the Ruby size.
fn pack_body(body: String) -> Vec<u8> {
    if body.len() < 1000 * 1000 {
        return body.into_bytes();
    }
    use std::io::Write;
    let mut e = flate2::write::ZlibEncoder::new(PACKED.to_vec(), flate2::Compression::default());
    e.write_all(body.as_bytes()).expect("deflate");
    e.finish().expect("deflate")
}

fn unpack_body(b: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    match b.strip_prefix(PACKED) {
        Some(z) => {
            use std::io::Read;
            let mut out = Vec::new();
            let _ = flate2::read::ZlibDecoder::new(z).read_to_end(&mut out);
            std::borrow::Cow::Owned(out)
        }
        None => std::borrow::Cow::Borrowed(b),
    }
}

/// `CACHE.set(key, value, ttl)`; a `ttl` of 0 never expires.
pub async fn set(pool: &SqlitePool, key: &str, value: &Value, ttl: i64) -> anyhow::Result<()> {
    let body = value.to_string();
    set_sized(pool, key, value, ttl, body.len()).await
}

/// `CACHE.set` of a value whose Ruby Marshal dump is `ruby_size` bytes (Dalli's
/// size check reads that size, not the JSON's).
pub async fn set_sized(pool: &SqlitePool, key: &str, value: &Value, ttl: i64, ruby_size: usize) -> anyhow::Result<()> {
    check_key(key)?;
    guard_max_value(key, ruby_size)?;
    if let Err(e) = item_size_ok(key, ruby_size) {
        // memcached unlinks the key's old item when it refuses a set as too
        // large ("avoid stale data persisting"), so a later get is nil.
        delete(pool, key).await?;
        return Err(e);
    }
    let body = value.to_string();
    if let Some(addr) = server() {
        let mut extras = Vec::with_capacity(8);
        extras.extend_from_slice(&0u32.to_be_bytes());
        extras.extend_from_slice(&(ttl as u32).to_be_bytes());
        let r = mc::call(addr, 0x01, &extras, &ns_key(key), &pack_body(body)).await?;
        // `generic_response`: 2 and 5 return false (not stored), 1 nil; other errors raise.
        if !matches!(r.status, 0 | 1 | 2 | 5) {
            anyhow::bail!("Response error {} (Dalli::DalliError)", r.status);
        }
        return Ok(());
    }
    // memcached stores `current_time + ttl` in whole seconds, so an entry set
    // at r.f seconds expires at r + ttl.
    let exp = if ttl > 0 { Some(now().floor() + ttl as f64) } else { None };
    sqlx::query("INSERT OR REPLACE INTO rs_cache (key, value, expires_at) VALUES (?, ?, ?)")
        .bind(key)
        .bind(value.to_string())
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
