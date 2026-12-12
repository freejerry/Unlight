//! M1: service health, players, database size against the free plan, memcached.

use std::time::Duration;

use axum::extract::State as S;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use unlight_server::db::sql::{Arg, Backend};

use crate::auth::{Operator, Tier};
use crate::error::ApiResult;
use crate::rows::{count, local_midnight_utc};
use crate::State;

/// `players.role` of the computer opponents (ROLE_CPU).
pub const ROLE_CPU: i64 = 4;

pub fn routes() -> Router<State> {
    Router::new().route("/dashboard", get(dashboard))
}

async fn dashboard(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M1", Tier::Read)?;
    let pool = &st.pool;
    let tz = st.cfg.tz_offset_hours;
    let today = local_midnight_utc(tz, 0);
    let week = local_midnight_utc(tz, 6);
    let cpu = [Arg::Int(ROLE_CPU)];
    let players = count(pool, "SELECT COUNT(*) FROM players WHERE role <> ?", &cpu).await?;
    let online = count(pool, "SELECT COUNT(*) FROM players WHERE role <> ? AND (state & 1) = 1", &cpu).await?;
    let new_today = count(pool, "SELECT COUNT(*) FROM players WHERE role <> ? AND created_at >= ?", &[cpu[0].clone(), Arg::Text(today.clone())]).await?;
    let login_today = count(pool, "SELECT COUNT(*) FROM players WHERE role <> ? AND login_at >= ?", &[cpu[0].clone(), Arg::Text(today)]).await?;
    let active_7d = count(pool, "SELECT COUNT(*) FROM players WHERE role <> ? AND login_at >= ?", &[cpu[0].clone(), Arg::Text(week)]).await?;
    let avatars = count(pool, "SELECT COUNT(*) FROM avatars", &[]).await?;
    let matches_today =
        count(pool, "SELECT COUNT(*) FROM match_logs WHERE created_at >= ?", &[Arg::Text(local_midnight_utc(tz, 0))]).await?;
    let db_bytes = db_size(&st).await.unwrap_or(-1);
    let (services, cache) = tokio::join!(services(&st), memcache_stats(st.cfg.memcache.as_deref()));
    Ok(Json(json!({
        "players": { "total": players, "online": online, "new_today": new_today, "login_today": login_today, "active_7d": active_7d },
        "avatars": avatars,
        "matches_today": matches_today,
        "database": {
            "backend": pool.backend().name(),
            "bytes": db_bytes,
            "quota_mb": st.cfg.db_quota_mb,
        },
        "services": services,
        "memcache": cache,
        "notes": [
            "線上人數依 players.state 的登入旗標計算；伺服器異常結束時可能有殘留。",
            "Render 每月流量請到 Render 主控台的 Metrics 查看（API 無法從容器內取得）。"
        ],
    })))
}

async fn db_size(st: &State) -> anyhow::Result<i64> {
    let pool = &st.pool;
    Ok(match pool.backend() {
        Backend::Sqlite => {
            let pages = count(pool, "PRAGMA page_count", &[]).await?;
            let size = count(pool, "PRAGMA page_size", &[]).await?;
            pages * size
        }
        Backend::Postgres => count(pool, "SELECT pg_database_size(current_database())", &[]).await?,
        Backend::MySql => {
            count(pool, "SELECT CAST(COALESCE(SUM(data_length + index_length), 0) AS SIGNED) FROM information_schema.tables WHERE table_schema = DATABASE()", &[])
                .await?
        }
    })
}

/// Whether each game service accepts a TCP connection (they listen on loopback beside this API).
async fn services(st: &State) -> Value {
    let mut set = tokio::task::JoinSet::new();
    for (i, (name, port)) in st.cfg.service_ports.iter().cloned().enumerate() {
        set.spawn(async move {
            let up = tokio::time::timeout(Duration::from_millis(500), tokio::net::TcpStream::connect(("127.0.0.1", port)))
                .await
                .map(|r| r.is_ok())
                .unwrap_or(false);
            (i, json!({ "name": name, "port": port, "up": up }))
        });
    }
    let mut out: Vec<(usize, Value)> = set.join_all().await;
    out.sort_by_key(|(i, _)| *i);
    Value::Array(out.into_iter().map(|(_, v)| v).collect())
}

/// memcached `stats` (text protocol), or null when the cache is not a memcached server.
async fn memcache_stats(addr: Option<&str>) -> Value {
    let Some(addr) = addr else { return Value::Null };
    let r = tokio::time::timeout(Duration::from_millis(800), async {
        let mut s = tokio::net::TcpStream::connect(addr).await?;
        s.write_all(b"stats\r\n").await?;
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        while !buf.ends_with(b"END\r\n") {
            let n = s.read(&mut chunk).await?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        Ok::<_, std::io::Error>(buf)
    })
    .await;
    let Ok(Ok(buf)) = r else { return json!({ "up": false }) };
    let text = String::from_utf8_lossy(&buf);
    let mut m = serde_json::Map::new();
    m.insert("up".into(), json!(true));
    for line in text.lines() {
        let mut f = line.split_whitespace();
        if let (Some("STAT"), Some(k), Some(v)) = (f.next(), f.next(), f.next()) {
            if ["uptime", "curr_items", "bytes", "limit_maxbytes", "get_hits", "get_misses", "curr_connections"].contains(&k) {
                m.insert(k.into(), json!(v.parse::<i64>().unwrap_or(0)));
            }
        }
    }
    Value::Object(m)
}
