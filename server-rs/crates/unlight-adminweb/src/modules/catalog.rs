//! What the console can hand out, named as the game names it: one list of kinds shared by
//! compensation (M5) and serials (M7), and a name search for the pickers. Read only.

use std::collections::HashMap;

use axum::extract::{Query, State as S};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::sql::{Arg, DbPool};

use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{fetch, int, like_contains};
use crate::State;

/// A kind of reward. `tg`/`sct` are the `get_treasures` genre and slot type of a compensation
/// entry (`AvatarApology`), `rmi` the `rm_item_type` of an `EventSerial` (None: serials cannot
/// give it).
pub struct Kind {
    pub id: &'static str,
    pub name: &'static str,
    pub table: Option<&'static str>,
    pub tg: i64,
    pub sct: i64,
    pub rmi: Option<i64>,
    /// Largest count per entry the console accepts.
    pub max_num: i64,
}

pub const KINDS: &[Kind] = &[
    Kind { id: "item", name: "道具", table: Some("avatar_items"), tg: 3, sct: 0, rmi: Some(0), max_num: 99 },
    Kind { id: "part", name: "裝扮部件", table: Some("avatar_parts"), tg: 4, sct: 0, rmi: Some(1), max_num: 1 },
    Kind { id: "chara", name: "角色卡", table: Some("chara_cards"), tg: 1, sct: 0, rmi: Some(4), max_num: 20 },
    Kind { id: "weapon", name: "武器卡", table: Some("weapon_cards"), tg: 2, sct: 0, rmi: Some(3), max_num: 20 },
    Kind { id: "equip", name: "裝備卡", table: Some("equip_cards"), tg: 2, sct: 1, rmi: None, max_num: 20 },
    Kind { id: "event", name: "事件卡", table: Some("event_cards"), tg: 2, sct: 2, rmi: Some(2), max_num: 20 },
    Kind { id: "gem", name: "寶石", table: None, tg: 5, sct: 0, rmi: None, max_num: 100_000 },
];

pub fn kind(id: &str) -> Option<&'static Kind> {
    KINDS.iter().find(|k| k.id == id)
}

pub fn kind_of_tg(tg: i64, sct: i64) -> Option<&'static Kind> {
    KINDS.iter().find(|k| k.tg == tg && (tg != 2 || k.sct == sct))
}

pub fn kind_of_rmi(rmi: i64) -> Option<&'static Kind> {
    KINDS.iter().find(|k| k.rmi == Some(rmi))
}

pub fn routes() -> Router<State> {
    Router::new().route("/catalog/kinds", get(kinds)).route("/catalog/search", get(search))
}

async fn kinds(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M0", Tier::Read)?;
    let list: Vec<Value> = KINDS
        .iter()
        .map(|k| json!({ "id": k.id, "name": k.name, "max_num": k.max_num, "serial": k.rmi.is_some(), "has_id": k.table.is_some() }))
        .collect();
    Ok(Json(json!({ "kinds": list })))
}

#[derive(Deserialize)]
struct SearchQ {
    kind: String,
    q: Option<String>,
}

/// Up to 30 entries of one kind whose id or name matches.
async fn search(st: S<State>, op: Operator, Query(q): Query<SearchQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M0", Tier::Read)?;
    let k = kind(&q.kind).ok_or_else(|| ApiError::bad("沒有這種獎勵類型"))?;
    let Some(table) = k.table else { return Ok(Json(json!({ "rows": [] }))) };
    let text = q.q.unwrap_or_default();
    let text = text.trim();
    let extra = if table == "chara_cards" { ", level, rarity" } else { "" };
    let (cond, args) = match text.parse::<i64>() {
        Ok(id) => ("id = ? OR name LIKE ? ESCAPE '!'".to_string(), vec![Arg::Int(id), Arg::Text(like_contains(text))]),
        Err(_) => ("name LIKE ? ESCAPE '!'".to_string(), vec![Arg::Text(like_contains(text))]),
    };
    let rows = fetch(&st.pool, &format!("SELECT id, name{extra} FROM {table} WHERE {cond} ORDER BY id LIMIT 30"), &args).await?;
    let rows: Vec<Value> = rows.iter().map(|r| json!({ "id": int(r, "id"), "name": display_name(table, r) })).collect();
    Ok(Json(json!({ "rows": rows })))
}

fn display_name(table: &str, r: &unlight_server::db::sql::Row) -> String {
    let name: Option<String> = r.try_get::<Option<String>, _>("name").ok().flatten();
    let name = name.unwrap_or_default();
    if table == "chara_cards" {
        // `"#{cc.name}:LV#{cc.level}#{"R" if cc.rarity>5}"`, as the serial reply names a card
        let rare = if int(r, "rarity") > 5 { "R" } else { "" };
        format!("{name}:LV{}{rare}", int(r, "level"))
    } else {
        name
    }
}

/// Names of rewards, looked up once each.
#[derive(Default)]
pub struct Names(HashMap<(&'static str, i64), Option<String>>);

impl Names {
    /// The name of entry `id` of a kind; None when the row is missing.
    pub async fn get(&mut self, pool: &DbPool, k: &'static Kind, id: i64) -> anyhow::Result<Option<String>> {
        let Some(table) = k.table else { return Ok(Some(k.name.to_string())) };
        if let Some(n) = self.0.get(&(table, id)) {
            return Ok(n.clone());
        }
        let extra = if table == "chara_cards" { ", level, rarity" } else { "" };
        let rows = fetch(pool, &format!("SELECT id, name{extra} FROM {table} WHERE id = ?"), &[Arg::Int(id)]).await?;
        let n = rows.first().map(|r| display_name(table, r));
        self.0.insert((table, id), n.clone());
        Ok(n)
    }

    /// "名稱 ×數量" for one reward, or a note when the row is missing.
    pub async fn label(&mut self, pool: &DbPool, k: &'static Kind, id: i64, num: i64) -> anyhow::Result<String> {
        Ok(match (k.table, self.get(pool, k, id).await?) {
            (None, _) => format!("{} {num}", k.name),
            (Some(_), Some(n)) => format!("{}「{n}」×{num}", k.name),
            (Some(_), None) => format!("{} #{id}（資料不存在）×{num}", k.name),
        })
    }
}
