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
use crate::modules::catalog::{self, Names};
use crate::rows::{fetch, like_contains, paged, PageQ};
use crate::State;
use unlight_server::db::sql::DbPool;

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

/// Names looked up while describing notices (rewards, achievements, quests).
#[derive(Default)]
pub struct Lookup {
    names: Names,
    other: std::collections::HashMap<(&'static str, i64), Option<String>>,
}

impl Lookup {
    async fn row_name(&mut self, pool: &DbPool, table: &'static str, col: &str, id: i64) -> anyhow::Result<String> {
        if !self.other.contains_key(&(table, id)) {
            let rows = fetch(pool, &format!("SELECT {col} AS n FROM {table} WHERE id = ?"), &[Arg::Int(id)]).await?;
            let n = rows.first().and_then(|r| r.try_get::<Option<String>, _>("n").ok().flatten());
            self.other.insert((table, id), n);
        }
        Ok(match self.other[&(table, id)].as_deref() {
            Some(n) if !n.trim().is_empty() => format!("「{}」", n.trim()),
            _ => format!("#{id}"),
        })
    }

    /// One reward of `get_treasures` genre `tg` (`TG_*`), as the game names it.
    async fn treasure(&mut self, pool: &DbPool, tg: i64, id: i64, num: i64, sct: i64) -> anyhow::Result<String> {
        Ok(match (tg, catalog::kind_of_tg(tg, sct)) {
            (5, _) => format!("寶石 {num}"),
            (_, Some(k)) => self.names.label(pool, k, id, num).await?,
            (6, _) => format!("自訂卡 #{id} ×{num}"),
            (7, _) => format!("獎勵遊戲 ×{num}"),
            (0, _) => "（無）".to_string(),
            _ => format!("類型 {tg} #{id} ×{num}"),
        })
    }

    /// "tg_id_num[_sct]"; None when the token is not one.
    async fn token(&mut self, pool: &DbPool, tok: &str) -> anyhow::Result<Option<String>> {
        let n: Vec<i64> = match tok.split('_').map(|x| x.trim().parse::<i64>()).collect::<Result<Vec<_>, _>>() {
            Ok(n) if (3..=4).contains(&n.len()) => n,
            _ => return Ok(None),
        };
        Ok(Some(self.treasure(pool, n[0], n[1], n[2], n.get(3).copied().unwrap_or(0)).await?))
    }

    async fn tokens(&mut self, pool: &DbPool, toks: &[&str]) -> anyhow::Result<String> {
        let mut out = Vec::new();
        for t in toks.iter().filter(|t| !t.is_empty()) {
            out.push(self.token(pool, t).await?.unwrap_or_else(|| t.to_string()));
        }
        Ok(out.join("、"))
    }

    async fn achievement(&mut self, pool: &DbPool, id: &str) -> anyhow::Result<String> {
        Ok(match id.trim().parse::<i64>() {
            Ok(i) => format!("成就 {}", self.row_name(pool, "achievements", "caption", i).await?),
            Err(_) => format!("成就 {id}"),
        })
    }

    /// What one notice says, read the way the client reads it (`LobbyNotice.setNotice`,
    /// `ProfoundNotice`).
    pub async fn describe(&mut self, pool: &DbPool, t: i64, text: &str) -> anyhow::Result<String> {
        let p: Vec<&str> = text.split(',').collect();
        let rest = |i: usize| if p.len() > i { &p[i..] } else { &[][..] };
        let first = p.first().copied().unwrap_or("");
        Ok(match t {
            1 => format!("{}，獲得：{}", self.achievement(pool, first).await?, self.tokens(pool, rest(1)).await?),
            2 | 25 => self.achievement(pool, first).await?,
            26 => format!("{} 的可選道具", self.achievement(pool, first).await?),
            3 => match first.trim().parse::<i64>() {
                Ok(id) => match catalog::kind_of_tg(4, 0) {
                    Some(k) => format!("{} 已到期", self.names.label(pool, k, id, 1).await?.trim_end_matches(" ×1").to_string()),
                    None => format!("部件 #{id} 已到期"),
                },
                Err(_) => text.to_string(),
            },
            6 => {
                let q = match p.get(1).and_then(|x| x.trim().parse::<i64>().ok()) {
                    Some(i) => self.row_name(pool, "quests", "name", i).await?,
                    None => p.get(1).unwrap_or(&"").to_string(),
                };
                format!("{first} 送來任務 {q}")
            }
            8 => {
                let mut items = Vec::new();
                for tok in rest(1) {
                    let n: Vec<i64> = tok.split('_').filter_map(|x| x.trim().parse().ok()).collect();
                    items.push(if n.len() == 2 { self.treasure(pool, 3, n[0], n[1], 0).await? } else { tok.to_string() });
                }
                format!("邀請的 {first} 已加入，獲得：{}", items.join("、"))
            }
            10 => {
                let mut items = Vec::new();
                for c in rest(1).chunks(3) {
                    let n: Vec<i64> = c.iter().filter_map(|x| x.trim().parse().ok()).collect();
                    items.push(if n.len() == 3 { self.treasure(pool, n[0], n[1], n[2], 0).await? } else { c.join(",") });
                }
                format!("{first} 完成了你送的任務，獲得：{}", items.join("、"))
            }
            11 => {
                let mut items = Vec::new();
                for tok in rest(1) {
                    items.push(match tok.trim().parse::<i64>() {
                        Ok(id) => self.treasure(pool, 3, id, 1, 0).await?,
                        Err(_) => tok.to_string(),
                    });
                }
                format!("{first} 回歸了，獲得：{}", items.join("、"))
            }
            12 => format!("由 {first} 召回，獲得：{}", self.tokens(pool, rest(1)).await?),
            13 => {
                let kind = match first.trim() {
                    "0" => "新手特賣".to_string(),
                    "1" => "10% 特賣".to_string(),
                    "2" => "15% 特賣".to_string(),
                    "3" => "20% 特賣".to_string(),
                    "4" => "30% 特賣".to_string(),
                    "5" => "40% 特賣".to_string(),
                    "6" => "活動特賣".to_string(),
                    k => format!("特賣類型 {k}"),
                };
                let mins = p.get(1).and_then(|x| x.trim().parse::<f64>().ok()).map(|s| (s / 60.0) as i64);
                match mins {
                    Some(m) => format!("{kind}開始，持續 {} 小時 {} 分", m / 60, m % 60),
                    None => format!("{kind}開始"),
                }
            }
            14 | 20 | 23 => format!("獲得：{}", self.tokens(pool, &p).await?),
            15 => format!(
                "{} 發現了渦「{}」（頭目 {}，HP {}）",
                p.get(1).unwrap_or(&""),
                p.get(2).unwrap_or(&""),
                p.get(3).unwrap_or(&""),
                p.get(4).unwrap_or(&"")
            ),
            16 => {
                let d: Vec<&str> = p.get(1).unwrap_or(&"").split('_').collect();
                format!(
                    "渦「{}」的頭目 {} 已被擊敗（發現者 {}）",
                    d.first().unwrap_or(&""),
                    d.get(1).unwrap_or(&""),
                    d.get(2).unwrap_or(&"")
                )
            }
            17 => {
                // all-rank-defeat-found, each "+"-joined
                let labels = ["全員", "排名", "擊敗", "發現"];
                let mut parts = Vec::new();
                for (i, grp) in p.get(1).unwrap_or(&"").split('-').enumerate() {
                    let toks: Vec<&str> = grp.split('+').filter(|t| !t.starts_with("0_") && !t.is_empty()).collect();
                    if !toks.is_empty() {
                        parts.push(format!("{}：{}", labels.get(i).unwrap_or(&"其他"), self.tokens(pool, &toks).await?));
                    }
                }
                format!("渦 #{first} 的獎勵　{}", parts.join("；"))
            }
            18 => {
                let d: Vec<&str> = first.split('_').collect();
                let mine: Vec<&str> = d.get(4).unwrap_or(&"").split('-').collect();
                let top: Vec<String> = rest(1)
                    .iter()
                    .map(|e| {
                        let f: Vec<&str> = e.split('&').collect();
                        format!("{}. {}（{}）", f.first().unwrap_or(&""), f.get(1).unwrap_or(&""), f.get(2).unwrap_or(&""))
                    })
                    .collect();
                format!(
                    "渦「{}」排名：自己第 {} 名（{} 分）；{}",
                    d.get(1).unwrap_or(&""),
                    mine.first().unwrap_or(&""),
                    mine.get(1).unwrap_or(&""),
                    top.join("、")
                )
            }
            19 => format!("渦「{}」（頭目 {}）未能擊敗", p.get(1).unwrap_or(&""), p.get(2).unwrap_or(&"")),
            21 => format!("{first} 的補償：{}", self.tokens(pool, rest(1)).await?),
            _ => {
                let s = self.tokens(pool, &p).await?;
                if s.is_empty() { text.to_string() } else { s }
            }
        })
    }

    /// `decode` plus a readable `summary` for each notice.
    pub async fn decode_described(&mut self, pool: &DbPool, body: &str) -> anyhow::Result<Vec<Value>> {
        let mut out = decode(body);
        for n in out.iter_mut() {
            let t = n["type"].as_i64().unwrap_or(-1);
            let text = n["text"].as_str().unwrap_or("").to_string();
            n["summary"] = json!(self.describe(pool, t, &text).await?);
        }
        Ok(out)
    }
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
        "n.id, n.avatar_id, a.name, n.body, n.updated_at, a.player_id, p.name AS player_name",
        &format!(
            "FROM avatar_notices n LEFT JOIN avatars a ON a.id = n.avatar_id LEFT JOIN players p ON p.id = a.player_id WHERE {}",
            cond.join(" AND ")
        ),
        "n.id DESC",
        &args,
        &PageQ { page: q.page, per: q.per },
        &["id", "avatar_id", "name", "body", "updated_at", "player_id", "player_name"],
    )
    .await?;
    let mut look = Lookup::default();
    let mut rows = Vec::new();
    for r in t["rows"].as_array().cloned().unwrap_or_default() {
        let body = r[3].as_str().unwrap_or("").to_string();
        rows.push(json!({
            "id": r[0], "avatar_id": r[1], "name": r[2], "updated_at": r[4],
            "player_id": r[5], "player_name": r[6],
            "notices": look.decode_described(&st.pool, &body).await?,
        }));
    }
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
