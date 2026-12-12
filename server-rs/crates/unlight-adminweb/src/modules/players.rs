//! M2: players (accounts). Phase 1 only reads; the secret columns (SRP salt and verifier, the
//! session key) are never returned.

use axum::extract::{Path, Query, State as S};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::sql::Arg;

use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{fetch, int, like_contains, like_prefix, object, paged, table, PageQ};
use crate::State;

use super::dashboard::ROLE_CPU;

/// Every `players` column the console shows (not salt, verifier, session_key).
const PLAYER_COLS: &str = "p.id, p.name, p.email, p.role, p.state, p.penalty, p.last_ip, p.login_at, p.logout_at, \
p.total_time, p.tutorial, p.server_type, p.data_ver, p.created_at, p.updated_at";

pub fn routes() -> Router<State> {
    Router::new().route("/players", get(list)).route("/players/{id}", get(detail))
}

#[derive(Deserialize)]
pub struct ListQ {
    q: Option<String>,
    /// name, id, ip, email; empty: an all-digit query is an id, anything else a name
    by: Option<String>,
    /// 1: include the computer opponents
    cpu: Option<i64>,
    /// 1: only players logged in now
    online: Option<i64>,
    page: Option<i64>,
    per: Option<i64>,
}

async fn list(st: S<State>, op: Operator, Query(q): Query<ListQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M2", Tier::Read)?;
    let mut conds = Vec::new();
    let mut args = Vec::new();
    if q.cpu.unwrap_or(0) != 1 {
        conds.push("p.role <> ?".to_string());
        args.push(Arg::Int(ROLE_CPU));
    }
    if q.online.unwrap_or(0) == 1 {
        conds.push("(p.state & 1) = 1".into());
    }
    let text = q.q.as_deref().map(str::trim).unwrap_or("");
    if !text.is_empty() {
        let by = q.by.as_deref().unwrap_or("");
        let by = if by.is_empty() { if text.chars().all(|c| c.is_ascii_digit()) { "id" } else { "name" } } else { by };
        match by {
            "id" => {
                let id: i64 = text.parse().map_err(|_| ApiError::bad("ID 必須是數字"))?;
                conds.push("(p.id = ? OR p.id IN (SELECT player_id FROM avatars WHERE id = ?))".into());
                args.push(Arg::Int(id));
                args.push(Arg::Int(id));
            }
            "name" => {
                conds.push("(p.name LIKE ? ESCAPE '!' OR p.id IN (SELECT player_id FROM avatars WHERE name LIKE ? ESCAPE '!'))".into());
                args.push(Arg::Text(like_contains(text)));
                args.push(Arg::Text(like_contains(text)));
            }
            "ip" => {
                conds.push("p.last_ip LIKE ? ESCAPE '!'".into());
                args.push(Arg::Text(like_prefix(text)));
            }
            "email" => {
                conds.push("p.email LIKE ? ESCAPE '!'".into());
                args.push(Arg::Text(like_contains(text)));
            }
            _ => return Err(ApiError::bad("搜尋欄位只能是 name、id、ip、email")),
        }
    }
    let wh = if conds.is_empty() { String::new() } else { format!(" WHERE {}", conds.join(" AND ")) };
    let t = paged(
        &st.pool,
        "p.id, p.name, (SELECT MIN(a.name) FROM avatars a WHERE a.player_id = p.id) AS avatar_name, \
         (SELECT MIN(a.level) FROM avatars a WHERE a.player_id = p.id) AS avatar_level, \
         p.role, p.state, p.penalty, p.last_ip, p.login_at, p.created_at",
        &format!("FROM players p{wh}"),
        "p.id DESC",
        &args,
        &PageQ { page: q.page, per: q.per },
        &["id", "name", "avatar_name", "avatar_level", "role", "state", "penalty", "last_ip", "login_at", "created_at"],
    )
    .await?;
    Ok(Json(t))
}

pub fn role_name(role: i64) -> &'static str {
    // ROLE_PLAYER, ROLE_ADMIN, ROLE_GM, ROLE_BLPL, ROLE_CPU, ROLE_RSV1..3 (constants.rb)
    match role {
        0 => "一般玩家",
        1 => "管理員",
        2 => "GM",
        3 => "BLPL",
        4 => "CPU",
        5..=7 => "保留",
        _ => "未知",
    }
}

/// The bits of `players.penalty` the original sets (constants.rb PN_*).
pub fn penalty_flags(p: i64) -> Vec<Value> {
    let mut out = Vec::new();
    for (bit, name, note) in [
        (2, "PN_PASS_FAIL", "密碼驗證失敗"),
        (128, "PN_LOCK", "鎖定（原版登入流程不檢查此旗標）"),
        (256, "PN_SAME_IP", "同 IP 檢查"),
        (16384, "PN_COMEBACK", "回歸玩家"),
    ] {
        if p & bit != 0 {
            out.push(json!({ "bit": bit, "name": name, "note": note }));
        }
    }
    let known = 2 | 128 | 256 | 16384;
    if p & !known != 0 {
        out.push(json!({ "bit": p & !known, "name": "OTHER", "note": "其他（含原版舊版回歸旗標）" }));
    }
    out
}

async fn detail(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M2", Tier::Read)?;
    let rows = fetch(&st.pool, &format!("SELECT {PLAYER_COLS} FROM players p WHERE p.id = ?"), &[Arg::Int(id)]).await?;
    let r = rows.first().ok_or_else(|| ApiError::not_found("找不到這個玩家"))?;
    let mut player = object(r);
    let role = int(r, "role");
    let state = int(r, "state");
    let penalty = int(r, "penalty");
    player.insert("role_name".into(), json!(role_name(role)));
    player.insert("online".into(), json!(state & 1 == 1));
    player.insert("penalty_flags".into(), Value::Array(penalty_flags(penalty)));
    let avatars = fetch(
        &st.pool,
        "SELECT id, name, level, exp, gems, energy, energy_max, point, win, lose, draw, created_at FROM avatars WHERE player_id = ? ORDER BY id",
        &[Arg::Int(id)],
    )
    .await?;
    let friends = crate::rows::count(&st.pool, "SELECT COUNT(*) FROM friend_links WHERE relating_player_id = ?", &[Arg::Int(id)]).await?;
    Ok(Json(json!({
        "player": player,
        "avatars": table(&["id", "name", "level", "exp", "gems", "energy", "energy_max", "point", "win", "lose", "draw", "created_at"], &avatars),
        "friend_links": friends,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags() {
        let f = penalty_flags(128 | 16384 | 4096);
        assert_eq!(f.len(), 3);
        assert_eq!(f[0]["name"], "PN_LOCK");
        assert_eq!(f[2]["bit"], 4096);
    }
}
