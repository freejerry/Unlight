//! M0: restarting the game, for edits the servers read only when they start (channels, master
//! data). The deployment runs every service in one container whose start script stops when
//! any service exits, and the host then starts the container again (deploy/render/start.sh).
//! So a restart sends TERM to the game's `unlight-server` processes; the whole game is down for
//! the ~20 s the container takes to come back, and every player is disconnected.
//!
//! Restarts are kept in `admin_restarts`; by default one waits for the next 04:00 local time.
//! A loop in this process runs the due one. `ADMIN_RESTART_DRY=1` only logs (local testing).

use std::time::Duration;

use axum::extract::{Path, Query, State as S};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::sql::{self, Arg, DbPool};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{fetch, int, paged, PageQ};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new().route("/restarts", get(list).post(create)).route("/restarts/{id}/cancel", post(cancel))
}

/// The UTC text of the next `hour`:00 local time.
pub fn next_local_hour(tz_offset_hours: i64, hour: u32) -> String {
    let now_local = chrono::Utc::now().naive_utc() + chrono::Duration::hours(tz_offset_hours);
    let mut at = now_local.date().and_hms_opt(hour, 0, 0).unwrap();
    if at <= now_local {
        at += chrono::Duration::days(1);
    }
    (at - chrono::Duration::hours(tz_offset_hours)).format("%Y-%m-%d %H:%M:%S").to_string()
}

fn restart_hour() -> u32 {
    std::env::var("ADMIN_RESTART_HOUR").ok().and_then(|h| h.parse().ok()).filter(|h| *h < 24).unwrap_or(4)
}

/// Asks for a restart at the next scheduled hour unless one is already waiting; returns its time.
pub async fn ensure_scheduled(pool: &DbPool, tz: i64, email: &str, reason: &str) -> sql::Result<String> {
    let rows = fetch(pool, "SELECT due_at FROM admin_restarts WHERE state = 'pending' ORDER BY due_at LIMIT 1", &[]).await?;
    if let Some(r) = rows.first() {
        return Ok(r.try_get::<Option<String>, _>("due_at").ok().flatten().unwrap_or_default());
    }
    let due = next_local_hour(tz, restart_hour());
    sql::query("INSERT INTO admin_restarts (at, email, reason, due_at, state) VALUES (?, ?, ?, ?, 'pending')")
        .bind(audit::now_text())
        .bind(email)
        .bind(reason)
        .bind(&due)
        .execute(pool)
        .await?;
    Ok(due)
}

async fn list(st: S<State>, op: Operator, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M0", Tier::Read)?;
    let cols = ["id", "at", "email", "reason", "due_at", "state", "done_at"];
    let mut t = paged(&st.pool, &cols.join(", "), "FROM admin_restarts", "id DESC", &[], &p, &cols).await?;
    t["hour"] = json!(restart_hour());
    Ok(Json(t))
}

#[derive(Deserialize)]
struct CreateReq {
    /// "now" or "scheduled".
    when: String,
    #[serde(default)]
    reason: String,
    /// "重新啟動" typed again, for "now".
    #[serde(default)]
    confirm: String,
}

async fn create(st: S<State>, op: Operator, Json(r): Json<CreateReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M0", Tier::Direct)?;
    let reason = if r.reason.trim().is_empty() { "手動" } else { r.reason.trim() };
    let due = match r.when.as_str() {
        "now" => {
            if r.confirm.trim() != "重新啟動" {
                return Err(ApiError::bad("立刻重啟會讓所有玩家斷線約 20 秒，請輸入「重新啟動」確認"));
            }
            let now = audit::now_text();
            sql::query("INSERT INTO admin_restarts (at, email, reason, due_at, state) VALUES (?, ?, ?, ?, 'pending')")
                .bind(&now)
                .bind(&op.email)
                .bind(reason)
                .bind(&now)
                .execute(&st.pool)
                .await?;
            now
        }
        "scheduled" => ensure_scheduled(&st.pool, st.cfg.tz_offset_hours, &op.email, reason).await?,
        _ => return Err(ApiError::bad("要選立刻或排程")),
    };
    audit::record(&st.pool, Entry { email: &op.email, module: "M0", action: "restart", target: r.when.clone(), detail: json!({ "due_at": due, "reason": reason }), result: "ok" })
        .await?;
    if r.when == "now" {
        // run it right away instead of waiting for the loop
        let st2 = st.0.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            run_due(&st2.pool).await;
        });
    }
    Ok(Json(json!({ "due_at": due })))
}

async fn cancel(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M0", Tier::Direct)?;
    let n = sql::query("UPDATE admin_restarts SET state = 'cancelled', done_at = ? WHERE id = ? AND state = 'pending'")
        .bind(audit::now_text())
        .bind(id)
        .execute(&st.pool)
        .await?
        .rows_affected();
    if n != 1 {
        return Err(ApiError::bad("只能取消還在等待的重啟"));
    }
    audit::record(&st.pool, Entry { email: &op.email, module: "M0", action: "restart_cancel", target: format!("重啟 #{id}"), detail: json!({}), result: "ok" }).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Runs a due restart, if any. The row is marked done first: after the restart this process
/// starts again and must not restart a second time.
pub async fn run_due(pool: &DbPool) {
    let now = audit::now_text();
    let due = match fetch(pool, "SELECT id FROM admin_restarts WHERE state = 'pending' AND due_at <= ? ORDER BY id", &[Arg::Text(now.clone())]).await {
        Ok(rows) => rows.iter().map(|r| int(r, "id")).collect::<Vec<_>>(),
        Err(e) => {
            tracing::error!("restarts: {e}");
            return;
        }
    };
    if due.is_empty() {
        return;
    }
    // One restart applies every edit made so far, so later pending restarts are covered too.
    let r = sql::query("UPDATE admin_restarts SET state = 'done', done_at = ? WHERE state = 'pending'").bind(&now).execute(pool).await;
    if let Err(e) = r {
        tracing::error!("restarts: {e}");
        return;
    }
    let n = stop_game();
    tracing::warn!("restart {due:?}: sent TERM to {n} game processes");
}

/// TERM to every `unlight-server` process; the number signalled.
fn stop_game() -> usize {
    if std::env::var("ADMIN_RESTART_DRY").is_ok_and(|v| v == "1") {
        tracing::warn!("ADMIN_RESTART_DRY=1: not stopping the game");
        return 0;
    }
    let mut n = 0;
    let Ok(dir) = std::fs::read_dir("/proc") else { return 0 };
    for e in dir.flatten() {
        let Some(pid) = e.file_name().to_str().and_then(|s| s.parse::<i32>().ok()) else { continue };
        let Ok(cmd) = std::fs::read(format!("/proc/{pid}/cmdline")) else { continue };
        let exe = cmd.split(|b| *b == 0).next().unwrap_or(&[]);
        if exe.rsplit(|b| *b == b'/').next() == Some(b"unlight-server".as_slice()) {
            // SAFETY: kill(2) with a pid read from /proc and a valid signal number
            if unsafe { libc::kill(pid, libc::SIGTERM) } == 0 {
                n += 1;
            }
        }
    }
    n
}

/// The loop that runs due restarts, every 30 seconds.
pub fn spawn_loop(st: State) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            run_due(&st.pool).await;
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn next_four_am() {
        let t = super::next_local_hour(8, 4);
        // 04:00 in UTC+8 is 20:00 UTC
        assert!(t.ends_with(" 20:00:00"), "{t}");
    }
}
