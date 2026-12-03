//! The memcached entries (`CACHE`) the original servers share across
//! processes: a Match server's MatchLog id for a room, duel penalties, the
//! Watch server's recorded duel commands. Kept in a table of the same SQLite
//! database (`rs_cache`), so separately started Rust services see each
//! other's entries as the Ruby servers did through memcached.
//!
//! Values are JSON. `set(key, nil)` stores a nil, which reads back as `None`
//! like a memcached miss.

use serde_json::Value;
use sqlx::SqlitePool;

fn now() -> f64 {
    crate::time::now_micros() as f64 / 1_000_000.0
}

/// Create the cache table when it is missing.
pub async fn ensure(pool: &SqlitePool) -> anyhow::Result<()> {
    sqlx::query("CREATE TABLE IF NOT EXISTS rs_cache (key TEXT PRIMARY KEY NOT NULL, value TEXT, expires_at REAL)")
        .execute(pool)
        .await?;
    Ok(())
}

/// `CACHE.flush_all`: constants.rb empties the whole cache every time a process loads
/// ("キャッシュを念のため全削除"), so every server start and every script run does.
pub async fn flush_all(pool: &SqlitePool) -> anyhow::Result<()> {
    sqlx::query("DELETE FROM rs_cache").execute(pool).await?;
    Ok(())
}

/// `CACHE.get(key)`.
pub async fn get(pool: &SqlitePool, key: &str) -> anyhow::Result<Option<Value>> {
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
    sqlx::query("DELETE FROM rs_cache WHERE key = ?").bind(key).execute(pool).await?;
    Ok(())
}
