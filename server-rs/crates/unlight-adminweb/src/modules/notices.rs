//! M6: in-game notices (`avatar_notices.body`, `type:text` joined by `|`), across players and
//! decoded. Read only: every notice type the client shows either names a reward or an event the
//! game itself raised (`LobbyNotice.setNotice`), and the one free type (9, "AD") shows nothing
//! ("未設定" in NoticePanel). A message that comes with items is sent as compensation (M5),
//! whose notice the game writes when it gives them.

use axum::extract::{Query, State as S};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::sql::Arg;

use crate::auth::{Operator, Tier};
use crate::error::ApiResult;
use crate::rows::{like_contains, paged, PageQ};
use crate::State;

/// `NOTICE_TYPE_*` of common_constants.rb.
pub const TYPES: &[&str] = &[
    "登入獎勵",
    "成就達成",
    "新成就",
    "部件到期",
    "好友來訪",
    "道具禮物",
    "任務禮物",
    "卡片歸還",
    "邀請成功",
    "廣告（客戶端未實作）",
    "任務成功",
    "回歸成功",
    "被回歸成功",
    "特賣開始",
    "新手特賣開始",
    "取得渦",
    "渦勝利",
    "渦獎勵",
    "渦排名",
    "渦失敗",
    "三週年",
    "補償",
    "新年",
    "受邀成功",
    "更新消息",
    "通關代碼",
    "可選道具",
];

pub fn type_name(t: i64) -> String {
    usize::try_from(t).ok().and_then(|i| TYPES.get(i)).map_or_else(|| format!("類型 {t}"), |n| n.to_string())
}

/// One body, split as the client splits it.
pub fn decode(body: &str) -> Vec<Value> {
    body.split('|')
        .filter(|s| !s.is_empty())
        .map(|s| {
            let (t, text) = s.split_once(':').unwrap_or((s, ""));
            let t: i64 = t.trim().parse().unwrap_or(-1);
            json!({ "type": t, "type_name": type_name(t), "text": text })
        })
        .collect()
}

pub fn routes() -> Router<State> {
    Router::new().route("/notices", get(list)).route("/notices/types", get(types))
}

async fn types(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M6", Tier::Read)?;
    let list: Vec<Value> = TYPES.iter().enumerate().map(|(i, n)| json!({ "id": i, "name": n })).collect();
    Ok(Json(json!({ "types": list })))
}

#[derive(Deserialize)]
struct ListQ {
    #[serde(rename = "type")]
    kind: Option<i64>,
    avatar: Option<i64>,
    page: Option<i64>,
    per: Option<i64>,
}

async fn list(st: S<State>, op: Operator, Query(q): Query<ListQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M6", Tier::Read)?;
    let mut cond = vec!["n.body <> ''".to_string()];
    let mut args = Vec::new();
    if let Some(a) = q.avatar {
        cond.push("n.avatar_id = ?".into());
        args.push(Arg::Int(a));
    }
    if let Some(t) = q.kind {
        cond.push("(n.body LIKE ? ESCAPE '!' OR n.body LIKE ? ESCAPE '!')".into());
        args.push(Arg::Text(format!("{t}:%")));
        args.push(Arg::Text(like_contains(&format!("|{t}:"))));
    }
    let t = paged(
        &st.pool,
        "n.id, n.avatar_id, a.name, n.body, n.updated_at",
        &format!("FROM avatar_notices n LEFT JOIN avatars a ON a.id = n.avatar_id WHERE {}", cond.join(" AND ")),
        "n.id DESC",
        &args,
        &PageQ { page: q.page, per: q.per },
        &["id", "avatar_id", "name", "body", "updated_at"],
    )
    .await?;
    let rows: Vec<Value> = t["rows"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|r| {
            let body = r[3].as_str().unwrap_or("").to_string();
            json!({ "id": r[0], "avatar_id": r[1], "name": r[2], "updated_at": r[4], "notices": decode(&body) })
        })
        .collect();
    Ok(Json(json!({ "rows": rows, "total": t["total"], "page": t["page"], "per": t["per"] })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn decodes() {
        let d = super::decode("21:2026/12/12,3_1_2_0|24:x|bad");
        assert_eq!(d[0]["type_name"], "補償");
        assert_eq!(d[1]["text"], "x");
        assert_eq!(d[2]["type"], -1);
    }
}
