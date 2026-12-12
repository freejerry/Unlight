//! M4: fix an avatar's assets: set the gems, take back cards, weapon/equip/event cards, items
//! and parts that were given by mistake. Adding things goes through compensation (M5), the
//! path the game itself reads.
//!
//! The servers keep a logged-in avatar in memory and save it from there, so a fix is only
//! made while the player is offline: as the WebSocket gateway reports its open connections
//! (`/admin/internal/open`), or, without a recent report (local runs), as `players.state`
//! says. None of these tables is a cached model. Only what the game does not hold in use is
//! taken: cards in the binder (the avatar's first deck), unused items, parts not worn. Every
//! row taken is kept whole in the audit log.

use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::extract::{Path, State as S};
use axum::http::HeaderMap;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::sql::{self, Arg};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{fetch, int, object};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new().route("/avatars/{id}/assets", post(fix))
}

pub fn internal_routes() -> Router<State> {
    Router::new().route("/admin/internal/open", post(report_open))
}

/// The gateway's last report: when, and the player ids with an open game connection.
static OPEN: Mutex<Option<(Instant, HashSet<i64>)>> = Mutex::new(None);
const FRESH: Duration = Duration::from_secs(90);

#[derive(Deserialize)]
struct OpenReport {
    player_ids: Vec<i64>,
}

async fn report_open(st: S<State>, h: HeaderMap, Json(r): Json<OpenReport>) -> ApiResult<Json<Value>> {
    crate::modules::bans::internal_ok(&st, &h)?;
    let n = r.player_ids.len();
    *OPEN.lock().unwrap() = Some((Instant::now(), r.player_ids.into_iter().collect()));
    Ok(Json(json!({ "stored": n })))
}

/// Whether the player is connected: the gateway's view when recent, else the login flag. A
/// login after the gateway's last report counts too (the report comes every 30 seconds).
pub fn online(player_id: i64, state: i64, login_at: Option<&str>) -> (bool, &'static str) {
    if let Some((at, ids)) = OPEN.lock().unwrap().as_ref() {
        if at.elapsed() < FRESH {
            if ids.contains(&player_id) {
                return (true, "gateway");
            }
            let since = chrono::Duration::from_std(at.elapsed() + Duration::from_secs(60)).unwrap_or_default();
            let cutoff = unlight_server::time::format(unlight_server::time::now() - since);
            return (state & 1 == 1 && login_at.is_some_and(|l| l >= cutoff.as_str()), "gateway");
        }
    }
    (state & 1 == 1, "state")
}

#[derive(Deserialize)]
struct FixReq {
    /// "gems", "card", "slot", "item" or "part".
    kind: String,
    /// gems: the new value, and the value the page showed.
    #[serde(default)]
    gems: Option<i64>,
    #[serde(default)]
    expect: Option<i64>,
    /// the others: inventory row ids.
    #[serde(default)]
    ids: Vec<i64>,
    #[serde(default)]
    reason: String,
    /// The avatar's name typed again.
    #[serde(default)]
    confirm: String,
}

/// (table, condition that the row is the avatar's and not in use, label).
fn target(kind: &str) -> Option<(&'static str, &'static str, &'static str)> {
    // `?` is the avatar id; the binder is the avatar's first deck (`chara_card_decks[0]`)
    const BINDER: &str = "chara_card_deck_id = (SELECT MIN(id) FROM chara_card_decks WHERE avatar_id = ?)";
    Some(match kind {
        "card" => ("card_inventories", BINDER, "角色卡"),
        "slot" => ("chara_card_slot_inventories", BINDER, "武器／裝備／事件卡"),
        "item" => ("item_inventories", "avatar_id = ? AND state = 0", "道具"),
        "part" => ("part_inventories", "avatar_id = ? AND (used IS NULL OR used = 0)", "外觀部件"),
        _ => return None,
    })
}

async fn fix(st: S<State>, op: Operator, Path(id): Path<i64>, Json(r): Json<FixReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M4", Tier::Direct)?;
    let av = fetch(&st.pool, "SELECT a.id, a.name, a.gems, a.player_id, p.state, p.role, p.login_at FROM avatars a LEFT JOIN players p ON p.id = a.player_id WHERE a.id = ?", &[Arg::Int(id)])
        .await?;
    let av = av.first().ok_or_else(|| ApiError::not_found("沒有這個角色"))?;
    let name: String = av.try_get::<Option<String>, _>("name").ok().flatten().unwrap_or_default();
    if int(av, "role") == 4 {
        return Err(ApiError::bad("CPU 角色不能修改"));
    }
    if r.reason.trim().is_empty() {
        return Err(ApiError::bad("請填寫原因"));
    }
    if r.confirm.trim() != name {
        return Err(ApiError::bad(format!("請輸入角色名稱「{name}」確認")));
    }
    let login_at: Option<String> = av.try_get::<Option<String>, _>("login_at").ok().flatten();
    let (on, by) = online(int(av, "player_id"), int(av, "state"), login_at.as_deref());
    if on {
        return Err(ApiError::bad(if by == "gateway" {
            "玩家正在線上：伺服器會用記憶體裡的資料覆蓋修改，請等玩家離線再改"
        } else {
            "玩家顯示在線上：伺服器會用記憶體裡的資料覆蓋修改，請等玩家離線再改"
        }));
    }
    let now = unlight_server::time::format(unlight_server::time::now());
    let (target_label, detail) = if r.kind == "gems" {
        let gems = r.gems.ok_or_else(|| ApiError::bad("請填寫寶石數"))?;
        if !(0..=99_999_999).contains(&gems) {
            return Err(ApiError::bad("寶石數超出範圍"));
        }
        let expect = r.expect.ok_or_else(|| ApiError::bad("缺少目前的寶石數"))?;
        let n = sql::query("UPDATE avatars SET gems = ?, updated_at = ? WHERE id = ? AND gems = ?")
            .bind(gems)
            .bind(&now)
            .bind(id)
            .bind(expect)
            .execute(&st.pool)
            .await?
            .rows_affected();
        if n != 1 {
            return Err(ApiError::bad("寶石數已經變了（玩家可能剛登入過），請重新整理再改"));
        }
        ("寶石".to_string(), json!({ "gems": { "before": expect, "after": gems } }))
    } else {
        let (table, cond, label) = target(&r.kind).ok_or_else(|| ApiError::bad("不支援的修正種類"))?;
        let mut ids: Vec<i64> = r.ids.clone();
        ids.sort_unstable();
        ids.dedup();
        if ids.is_empty() || ids.len() > 500 {
            return Err(ApiError::bad("一次要選 1 到 500 筆"));
        }
        let marks = vec!["?"; ids.len()].join(", ");
        let mut args = vec![Arg::Int(id)];
        args.extend(ids.iter().map(|i| Arg::Int(*i)));
        let rows = fetch(&st.pool, &format!("SELECT * FROM {table} WHERE {cond} AND id IN ({marks}) ORDER BY id"), &args).await?;
        if rows.len() != ids.len() {
            return Err(ApiError::bad(format!(
                "有 {} 筆不能收回：不是這個角色的、已經不在，或正在使用中（{}）",
                ids.len() - rows.len(),
                if r.kind == "item" { "已使用的道具" } else if r.kind == "part" { "穿戴中的部件" } else { "放在牌組裡的卡，要在卡冊裡才能收回" }
            )));
        }
        let taken: Vec<Value> = rows.iter().map(|r| Value::Object(object(r))).collect();
        let mut q = sql::query(&format!("DELETE FROM {table} WHERE {cond} AND id IN ({marks})"));
        for a in args {
            q = q.bind(a);
        }
        let n = q.execute(&st.pool).await?.rows_affected();
        if n as usize != ids.len() {
            tracing::warn!("assets: took {n} of {} rows from {table}", ids.len());
        }
        (format!("{label} {n} 筆"), json!({ "table": table, "taken": taken }))
    };
    audit::record(
        &st.pool,
        Entry {
            email: &op.email,
            module: "M4",
            action: r.kind.as_str(),
            target: format!("角色 #{id} {name}：{target_label}"),
            detail: json!({ "reason": r.reason.trim(), "change": detail }),
            result: "ok",
        },
    )
    .await?;
    Ok(Json(json!({ "ok": true, "done": target_label })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn kinds() {
        assert!(super::target("card").is_some() && super::target("gems").is_none() && super::target("x").is_none());
    }
}
