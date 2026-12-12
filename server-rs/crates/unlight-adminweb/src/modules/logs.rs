//! M12: the game's own logs (gacha, purchases, quests, duels, raids, invites, comebacks), filtered
//! by player and local date, paged, with a CSV export of at most `EXPORT_MAX` rows that is
//! written to the audit log.

use axum::extract::{Path, Query, State as S};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::sql::Arg;

use crate::audit;
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{csv, fetch, local_date_utc, paged, PageQ};
use crate::State;

pub const EXPORT_MAX: i64 = 10_000;

/// Player id columns the original declared as varchar (schema.sql).
const TEXT_ID_COLS: &[&str] = &["comebacked_player_id"];

/// How a log table names its player: by player id, or by avatar id (one or two columns).
enum Who {
    Player(&'static [&'static str]),
    Avatar(&'static [&'static str]),
}

struct Kind {
    id: &'static str,
    title: &'static str,
    table: &'static str,
    who: Who,
}

const KINDS: &[Kind] = &[
    Kind { id: "lot", title: "抽卡", table: "lot_logs", who: Who::Player(&["player_id"]) },
    Kind { id: "payment", title: "購買", table: "payment_logs", who: Who::Player(&["player_id"]) },
    Kind { id: "quest", title: "任務事件", table: "quest_logs", who: Who::Avatar(&["avatar_id"]) },
    Kind { id: "quest_clear", title: "任務完成", table: "quest_clear_logs", who: Who::Avatar(&["avatar_id"]) },
    Kind { id: "match", title: "對戰", table: "match_logs", who: Who::Avatar(&["a_avatar_id", "b_avatar_id"]) },
    Kind { id: "profound", title: "渦戰鬥", table: "profound_logs", who: Who::Avatar(&["avatar_id"]) },
    Kind { id: "invite", title: "邀請", table: "invite_logs", who: Who::Player(&["invite_player_id"]) },
    Kind { id: "comeback", title: "回歸邀請", table: "comeback_logs", who: Who::Player(&["send_player_id", "comebacked_player_id"]) },
];

pub fn routes() -> Router<State> {
    Router::new().route("/logs", get(kinds)).route("/logs/{kind}", get(list))
}

async fn kinds(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M12", Tier::Read)?;
    Ok(Json(Value::Array(KINDS.iter().map(|k| json!({ "id": k.id, "title": k.title })).collect())))
}

#[derive(Deserialize)]
pub struct ListQ {
    player_id: Option<i64>,
    /// local dates, YYYY-MM-DD, both inclusive
    from: Option<String>,
    to: Option<String>,
    /// csv: the whole filtered list as a file (at most EXPORT_MAX rows)
    format: Option<String>,
    page: Option<i64>,
    per: Option<i64>,
}

async fn list(st: S<State>, op: Operator, Path(kind): Path<String>, Query(q): Query<ListQ>) -> ApiResult<Response> {
    op.require(&st, "M12", Tier::Read)?;
    let k = KINDS.iter().find(|k| k.id == kind).ok_or_else(|| ApiError::not_found("沒有這種紀錄"))?;
    let tz = st.cfg.tz_offset_hours;
    let mut conds = Vec::new();
    let mut args = Vec::new();
    if let Some(pid) = q.player_id {
        let (cols, sub) = match &k.who {
            Who::Player(c) => (*c, "?"),
            Who::Avatar(c) => (*c, "SELECT id FROM avatars WHERE player_id = ?"),
        };
        let parts: Vec<String> = cols.iter().map(|c| format!("{c} IN ({sub})")).collect();
        conds.push(format!("({})", parts.join(" OR ")));
        // comeback_logs.comebacked_player_id is a varchar column holding the id as text
        args.extend(cols.iter().map(|c| if TEXT_ID_COLS.contains(c) { Arg::Text(pid.to_string()) } else { Arg::Int(pid) }));
    }
    for (date, end) in [(&q.from, false), (&q.to, true)] {
        if let Some(d) = date.as_deref().filter(|d| !d.trim().is_empty()) {
            let t = local_date_utc(d, tz, end).ok_or_else(|| ApiError::bad("日期格式要是 YYYY-MM-DD"))?;
            conds.push(if end { "created_at < ?".to_string() } else { "created_at >= ?".to_string() });
            args.push(Arg::Text(t));
        }
    }
    let from_where = if conds.is_empty() { format!("FROM {}", k.table) } else { format!("FROM {} WHERE {}", k.table, conds.join(" AND ")) };
    if q.format.as_deref() == Some("csv") {
        let mut a = args.clone();
        a.push(Arg::Int(EXPORT_MAX));
        let rows = fetch(&st.pool, &format!("SELECT * {from_where} ORDER BY id DESC LIMIT ?"), &a).await?;
        let columns: Vec<String> = match rows.first() {
            Some(r) => r.column_names().to_vec(),
            None => vec!["id".into()],
        };
        audit::record(
            &st.pool,
            audit::Entry {
                email: &op.email,
                module: "M12",
                action: "export_csv",
                target: k.table.into(),
                detail: json!({ "player_id": q.player_id, "from": q.from, "to": q.to, "rows": rows.len() }),
                result: "ok",
            },
        )
        .await?;
        let name = format!("{}-{}.csv", k.table, chrono::Utc::now().format("%Y%m%d%H%M%S"));
        return Ok((
            [
                (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
                (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\"")),
            ],
            csv(&columns, &rows),
        )
            .into_response());
    }
    let cols = st.pool.columns_cached(k.table).await?;
    let names: Vec<&str> = cols.iter().map(|(c, _)| c.as_str()).collect();
    let mut t = paged(&st.pool, "*", &from_where, "id DESC", &args, &PageQ { page: q.page, per: q.per }, &names).await?;
    t["title"] = json!(k.title);
    Ok(Json(t).into_response())
}
