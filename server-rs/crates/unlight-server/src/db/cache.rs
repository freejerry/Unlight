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

/// The memcached binary protocol (what Dalli speaks) over one shared connection.
mod mc {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::Mutex;

    static CONN: Mutex<Option<TcpStream>> = Mutex::const_new(None);

    pub struct Reply {
        pub status: u16,
        pub value: Vec<u8>,
    }

    /// One request and its reply; a broken connection is reopened once.
    pub async fn call(addr: &str, op: u8, extras: &[u8], key: &[u8], value: &[u8]) -> anyhow::Result<Reply> {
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
        let mut conn = CONN.lock().await;
        for attempt in 0..2 {
            if conn.is_none() {
                let s = tokio::time::timeout(std::time::Duration::from_secs(1), TcpStream::connect(addr)).await??;
                let _ = s.set_nodelay(true);
                *conn = Some(s);
            }
            let s = conn.as_mut().unwrap();
            let r: anyhow::Result<Reply> = async {
                s.write_all(&req).await?;
                let mut h = [0u8; 24];
                s.read_exact(&mut h).await?;
                if h[0] != 0x81 {
                    anyhow::bail!("memcached: bad reply magic {}", h[0]);
                }
                let klen = u16::from_be_bytes([h[2], h[3]]) as usize;
                let elen = h[4] as usize;
                let status = u16::from_be_bytes([h[6], h[7]]);
                let total = u32::from_be_bytes([h[8], h[9], h[10], h[11]]) as usize;
                let mut body = vec![0u8; total];
                s.read_exact(&mut body).await?;
                let value = body.get(elen + klen..).map(<[u8]>::to_vec).unwrap_or_default();
                Ok(Reply { status, value })
            }
            .await;
            match r {
                Ok(r) => return Ok(r),
                Err(e) => {
                    *conn = None;
                    if attempt == 1 {
                        return Err(e.context("No server available (Dalli::RingError)"));
                    }
                }
            }
        }
        unreachable!()
    }
}

fn ns_key(key: &str) -> Vec<u8> {
    format!("{NAMESPACE}:{key}").into_bytes()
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
        mc::call(addr, 0x08, &[], &[], &[]).await?;
        return Ok(());
    }
    sqlx::query("DELETE FROM rs_cache").execute(pool).await?;
    Ok(())
}

/// `CACHE.get(key)`.
pub async fn get(pool: &SqlitePool, key: &str) -> anyhow::Result<Option<Value>> {
    if let Some(addr) = server() {
        let r = mc::call(addr, 0x00, &[], &ns_key(key), &[]).await?;
        if r.status != 0 {
            return Ok(None);
        }
        return Ok(serde_json::from_slice(&r.value).ok().filter(|v: &Value| !v.is_null()));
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

/// `CACHE.set(key, value, ttl)`; a `ttl` of 0 never expires.
pub async fn set(pool: &SqlitePool, key: &str, value: &Value, ttl: i64) -> anyhow::Result<()> {
    if let Some(addr) = server() {
        let mut extras = Vec::with_capacity(8);
        extras.extend_from_slice(&0u32.to_be_bytes());
        extras.extend_from_slice(&(ttl as u32).to_be_bytes());
        let r = mc::call(addr, 0x01, &extras, &ns_key(key), value.to_string().as_bytes()).await?;
        if r.status != 0 {
            anyhow::bail!("memcached set {key}: status {}", r.status);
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
    if let Some(addr) = server() {
        mc::call(addr, 0x04, &[], &ns_key(key), &[]).await?;
        return Ok(());
    }
    sqlx::query("DELETE FROM rs_cache WHERE key = ?").bind(key).execute(pool).await?;
    Ok(())
}
