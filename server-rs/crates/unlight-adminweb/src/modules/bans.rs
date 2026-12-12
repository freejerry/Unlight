//! M2: blocking players at the wss gateway (decided 2026-12-12: the original never checks its
//! lock flag, and the game's logic stays as it is). The gateway (deploy/render/admin_gateway.py)
//! reads the list from `/admin/internal/bans` every 30 seconds, refuses new sockets from a
//! blocked IP, drops an Auth `auth_start` of a blocked player's name and any socket whose first
//! command is a `negotiation` with a blocked player's id, and closes the open sockets of the ones
//! just blocked. It also reports which IP each player id connected from (`/admin/internal/seen`),
//! since behind the gateway the game itself sees every player at 127.0.0.1.
//!
//! The internal routes answer only with the console's token (the gateway runs in the same
//! container and has it); they are not forwarded from outside.

use axum::extract::{Path, Query, State as S};
use axum::http::HeaderMap;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use subtle::ConstantTimeEq as _;
use unlight_server::db::sql::{self, Arg};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{count, fetch, int, paged, PageQ};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new().route("/bans", get(list).post(create)).route("/bans/{id}/lift", post(lift))
}

/// Outside `/admin/api`: for the gateway only.
pub fn internal_routes() -> Router<State> {
    Router::new().route("/admin/internal/bans", get(internal_bans)).route("/admin/internal/seen", post(internal_seen))
}

#[derive(Deserialize)]
struct ListQ {
    #[serde(default)]
    all: Option<i64>,
    page: Option<i64>,
    per: Option<i64>,
}

async fn list(st: S<State>, op: Operator, Query(q): Query<ListQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M2", Tier::Read)?;
    let cols = ["id", "at", "email", "kind", "value", "name", "reason", "lifted_at"];
    let cond = if q.all == Some(1) { "" } else { "WHERE lifted_at IS NULL" };
    Ok(Json(paged(&st.pool, &cols.join(", "), &format!("FROM admin_bans {cond}"), "id DESC", &[], &PageQ { page: q.page, per: q.per }, &cols).await?))
}

#[derive(Deserialize)]
struct CreateReq {
    /// "player" (value: player id) or "ip".
    kind: String,
    value: String,
    #[serde(default)]
    reason: String,
}

async fn create(st: S<State>, op: Operator, Json(r): Json<CreateReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M2", Tier::Direct)?;
    let v = r.value.trim();
    let (value, name) = match r.kind.as_str() {
        "player" => {
            let id: i64 = v.parse().map_err(|_| ApiError::bad("玩家要填玩家 ID"))?;
            let rows = fetch(&st.pool, "SELECT id, name, role FROM players WHERE id = ?", &[Arg::Int(id)]).await?;
            let p = rows.first().ok_or_else(|| ApiError::bad("沒有這個玩家"))?;
            if int(p, "role") == 4 {
                return Err(ApiError::bad("不能封鎖 CPU"));
            }
            (id.to_string(), p.try_get::<Option<String>, _>("name").ok().flatten().unwrap_or_default())
        }
        "ip" => {
            let ip: std::net::IpAddr = v.parse().map_err(|_| ApiError::bad("IP 格式不正確"))?;
            if ip.is_loopback() {
                return Err(ApiError::bad("不能封鎖本機位址"));
            }
            (ip.to_string(), String::new())
        }
        _ => return Err(ApiError::bad("要選玩家或 IP")),
    };
    if count(&st.pool, "SELECT COUNT(*) FROM admin_bans WHERE kind = ? AND value = ? AND lifted_at IS NULL", &[Arg::Text(r.kind.clone()), Arg::Text(value.clone())]).await? > 0 {
        return Err(ApiError::bad("已經在封鎖名單上"));
    }
    if r.reason.trim().is_empty() {
        return Err(ApiError::bad("請填封鎖原因"));
    }
    sql::query("INSERT INTO admin_bans (at, email, kind, value, name, reason) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(audit::now_text())
        .bind(&op.email)
        .bind(&r.kind)
        .bind(&value)
        .bind(&name)
        .bind(r.reason.trim())
        .execute(&st.pool)
        .await?;
    audit::record(
        &st.pool,
        Entry { email: &op.email, module: "M2", action: "ban", target: format!("{} {value} {name}", r.kind), detail: json!({ "reason": r.reason.trim() }), result: "ok" },
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

async fn lift(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M2", Tier::Direct)?;
    let n = sql::query("UPDATE admin_bans SET lifted_at = ? WHERE id = ? AND lifted_at IS NULL")
        .bind(audit::now_text())
        .bind(id)
        .execute(&st.pool)
        .await?
        .rows_affected();
    if n != 1 {
        return Err(ApiError::bad("這筆封鎖已經解除"));
    }
    audit::record(&st.pool, Entry { email: &op.email, module: "M2", action: "unban", target: format!("封鎖 #{id}"), detail: json!({}), result: "ok" }).await?;
    Ok(Json(json!({ "ok": true })))
}

pub fn internal_ok(st: &State, h: &HeaderMap) -> Result<(), ApiError> {
    if st.cfg.insecure_dev.is_some() {
        return Ok(());
    }
    let given = h.get("x-admin-token").and_then(|v| v.to_str().ok()).unwrap_or("");
    match st.cfg.token() {
        Some(t) if bool::from(given.as_bytes().ct_eq(t.as_bytes())) => Ok(()),
        _ => Err(ApiError(axum::http::StatusCode::UNAUTHORIZED, "未授權".into())),
    }
}

async fn internal_bans(st: S<State>, h: HeaderMap) -> ApiResult<Json<Value>> {
    internal_ok(&st, &h)?;
    if !st.cfg.module_on("M2") {
        return Ok(Json(json!({ "ips": [], "players": [] })));
    }
    // the name as it was when blocked (players keep their account names)
    let rows = fetch(&st.pool, "SELECT kind, value, name FROM admin_bans WHERE lifted_at IS NULL", &[]).await?;
    let (mut ips, mut players) = (Vec::new(), Vec::new());
    for r in &rows {
        let text = |c: &str| r.try_get::<Option<String>, _>(c).ok().flatten().unwrap_or_default();
        match text("kind").as_str() {
            "ip" => ips.push(json!(text("value"))),
            "player" => players.push(json!({ "id": text("value").parse::<i64>().unwrap_or(0), "name": text("name") })),
            _ => {}
        }
    }
    Ok(Json(json!({ "ips": ips, "players": players })))
}

#[derive(Deserialize)]
struct Seen {
    player_id: i64,
    ip: String,
}

/// Where players connected from, as the gateway saw it: one row per player and IP.
async fn internal_seen(st: S<State>, h: HeaderMap, Json(list): Json<Vec<Seen>>) -> ApiResult<Json<Value>> {
    internal_ok(&st, &h)?;
    let now = audit::now_text();
    let mut n = 0;
    for s in list.iter().take(5000) {
        if s.player_id <= 0 || s.ip.len() > 64 || s.ip.parse::<std::net::IpAddr>().is_err() {
            continue;
        }
        let up = sql::query("UPDATE admin_seen_ips SET last_at = ?, times = times + 1 WHERE player_id = ? AND ip = ?")
            .bind(&now)
            .bind(s.player_id)
            .bind(&s.ip)
            .execute(&st.pool)
            .await?
            .rows_affected();
        if up == 0 {
            sql::query("INSERT INTO admin_seen_ips (player_id, ip, first_at, last_at, times) VALUES (?, ?, ?, ?, 1)")
                .bind(s.player_id)
                .bind(&s.ip)
                .bind(&now)
                .bind(&now)
                .execute(&st.pool)
                .await?;
        }
        n += 1;
    }
    Ok(Json(json!({ "stored": n })))
}
