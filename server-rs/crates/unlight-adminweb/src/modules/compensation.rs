//! M5: compensation (お詫び). Writes entries into `avatar_apologies.body`, which the original
//! Data server reads at the player's next login (`get_apology_items`): it gives the items,
//! writes the "compensation" notice and empties the body. Nothing here gives an item itself.
//!
//! Body format, as `AvatarApology#get_body` reads it: entries joined by `|`, each
//! `YYYY-MM-DD_items`, items joined by `+`, each `genre/id/num/slot type`. The game keys the
//! entries by date, so a second entry of the same date would replace the first: the console
//! adds to the entry of that date instead.
//!
//! The game reads only the first row of an avatar (`ORDER BY id LIMIT 1`), so the console writes
//! there too. Every update names the body it read (`AND body = ?`): when the player logs in
//! between the read and the write, the write misses and is tried again on the emptied body,
//! instead of giving the old entries twice.

use axum::extract::{Path, Query, State as S};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::model_cache;
use unlight_server::db::sql::{self, Arg, DbPool};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::modules::catalog::{self, Names};
use crate::rows::{count, fetch, int, paged, PageQ};
use crate::State;

const ROLE_CPU: i64 = 4;
/// Ids of one list at most; the whole server goes through scope "all".
const MAX_LIST: usize = 1000;

pub fn routes() -> Router<State> {
    Router::new()
        .route("/compensation", get(grants).post(grant))
        .route("/compensation/preview", post(preview))
        .route("/compensation/pending", get(pending))
        .route("/compensation/{id}/revoke", post(revoke))
}

#[derive(Deserialize, Clone)]
struct ItemReq {
    kind: String,
    #[serde(default)]
    id: i64,
    num: i64,
}

#[derive(Deserialize)]
struct GrantReq {
    /// `YYYY-MM-DD`: the date the notice shows.
    date: String,
    items: Vec<ItemReq>,
    /// "list" or "all".
    scope: String,
    /// For "list": avatar ids or exact avatar names, separated by commas, spaces or lines.
    #[serde(default)]
    targets: String,
    #[serde(default)]
    reason: String,
    /// For "all": the count the preview showed, so that a changed count asks again.
    confirm_count: Option<i64>,
}

struct Plan {
    date: String,
    /// `genre/id/num/sct` of each item.
    items: Vec<String>,
    labels: Vec<String>,
    avatars: Vec<i64>,
    missing: Vec<String>,
}

fn check_date(d: &str) -> Result<String, ApiError> {
    let d = d.trim();
    let date = chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| ApiError::bad("日期格式要是 YYYY-MM-DD"))?;
    if !(2000..=2100).contains(&chrono::Datelike::year(&date)) {
        return Err(ApiError::bad("日期超出範圍"));
    }
    // always zero padded, so the console finds its own entries again
    Ok(date.format("%Y-%m-%d").to_string())
}

async fn items(pool: &DbPool, reqs: &[ItemReq]) -> ApiResult<(Vec<String>, Vec<String>)> {
    if reqs.is_empty() {
        return Err(ApiError::bad("至少要選一樣獎勵"));
    }
    if reqs.len() > 20 {
        return Err(ApiError::bad("一次最多 20 樣獎勵"));
    }
    let mut names = Names::default();
    let (mut items, mut labels) = (Vec::new(), Vec::new());
    for r in reqs {
        let k = catalog::kind(&r.kind).ok_or_else(|| ApiError::bad("沒有這種獎勵類型"))?;
        if !(1..=k.max_num).contains(&r.num) {
            return Err(ApiError::bad(format!("{}的數量要在 1 到 {} 之間", k.name, k.max_num)));
        }
        let id = if k.table.is_some() { r.id } else { 0 };
        if k.table.is_some() && names.get(pool, k, id).await?.is_none() {
            return Err(ApiError::bad(format!("{} #{id} 不存在", k.name)));
        }
        // `get_treasures(i[0], i[1], i[3], i[2])`: a gem entry with id 0 gives `num` gems
        items.push(format!("{}/{}/{}/{}", k.tg, id, r.num, k.sct));
        labels.push(names.label(pool, k, id, r.num).await?);
    }
    Ok((items, labels))
}

/// Player avatars (not the CPU's).
const PLAYER_AVATARS: &str = "FROM avatars a WHERE NOT EXISTS (SELECT 1 FROM players p WHERE p.id = a.player_id AND p.role = 4)";

async fn plan(pool: &DbPool, r: &GrantReq) -> ApiResult<Plan> {
    let date = check_date(&r.date)?;
    let (items, labels) = items(pool, &r.items).await?;
    let (mut avatars, mut missing) = (Vec::new(), Vec::new());
    match r.scope.as_str() {
        "all" => {
            for row in fetch(pool, &format!("SELECT a.id {PLAYER_AVATARS} ORDER BY a.id"), &[]).await? {
                avatars.push(int(&row, "id"));
            }
        }
        "list" => {
            let tokens: Vec<&str> = r.targets.split([',', ' ', '\n', '\r', '\t', '，', '、']).map(str::trim).filter(|t| !t.is_empty()).collect();
            if tokens.is_empty() {
                return Err(ApiError::bad("請填角色 ID 或角色名稱"));
            }
            if tokens.len() > MAX_LIST {
                return Err(ApiError::bad(format!("名單最多 {MAX_LIST} 個；全服請選「全部玩家」")));
            }
            for t in tokens {
                let rows = match t.parse::<i64>() {
                    Ok(id) => fetch(pool, "SELECT a.id, p.role FROM avatars a LEFT JOIN players p ON p.id = a.player_id WHERE a.id = ?", &[Arg::Int(id)]).await?,
                    Err(_) => fetch(pool, "SELECT a.id, p.role FROM avatars a LEFT JOIN players p ON p.id = a.player_id WHERE a.name = ?", &[Arg::Text(t.into())]).await?,
                };
                match rows.first() {
                    Some(row) if int(row, "role") != ROLE_CPU => {
                        let id = int(row, "id");
                        if !avatars.contains(&id) {
                            avatars.push(id);
                        }
                    }
                    _ => missing.push(t.to_string()),
                }
            }
        }
        _ => return Err(ApiError::bad("對象要選名單或全部玩家")),
    }
    Ok(Plan { date, items, labels, avatars, missing })
}

async fn preview(st: S<State>, op: Operator, Json(r): Json<GrantReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M5", Tier::Entry)?;
    let p = plan(&st.pool, &r).await?;
    let sample = sample_names(&st.pool, &p.avatars).await?;
    // avatars that already wait for an entry of this date: the items are added to it
    let mut same_date = 0;
    for chunk in p.avatars.chunks(200) {
        let marks = vec!["?"; chunk.len()].join(",");
        let args: Vec<Arg> = chunk.iter().map(|i| Arg::Int(*i)).collect();
        for row in fetch(&st.pool, &format!("SELECT avatar_id, body FROM avatar_apologies WHERE avatar_id IN ({marks}) ORDER BY id"), &args).await? {
            let body: Option<String> = row.try_get::<Option<String>, _>("body").ok().flatten();
            if body.is_some_and(|b| find_entry(&b, &p.date).is_some()) {
                same_date += 1;
            }
        }
    }
    Ok(Json(json!({
        "date": p.date,
        "items": p.items,
        "labels": p.labels,
        "count": p.avatars.len(),
        "sample": sample,
        "missing": p.missing,
        "same_date": same_date,
        "entry": format!("{}_{}", p.date, p.items.join("+")),
    })))
}

async fn sample_names(pool: &DbPool, ids: &[i64]) -> sql::Result<Vec<Value>> {
    let mut out = Vec::new();
    for id in ids.iter().take(10) {
        let rows = fetch(pool, "SELECT id, name FROM avatars WHERE id = ?", &[Arg::Int(*id)]).await?;
        if let Some(r) = rows.first() {
            out.push(json!({ "id": int(r, "id"), "name": r.try_get::<Option<String>, _>("name").ok().flatten() }));
        }
    }
    Ok(out)
}

async fn grant(st: S<State>, op: Operator, Json(r): Json<GrantReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M5", Tier::Entry)?;
    let p = plan(&st.pool, &r).await?;
    if p.avatars.is_empty() {
        return Err(ApiError::bad("沒有可發放的角色"));
    }
    if r.scope == "all" && r.confirm_count != Some(p.avatars.len() as i64) {
        return Err(ApiError::bad(format!("對象人數已變成 {} 人，請重新預覽後再確認", p.avatars.len())));
    }
    if r.reason.trim().is_empty() {
        return Err(ApiError::bad("請填寫發放原因（會留在紀錄裡，玩家看不到）"));
    }
    let items = p.items.join("+");
    let mut applied = 0;
    let mut failed = Vec::new();
    for id in &p.avatars {
        match add_entry(&st.pool, *id, &p.date, &items).await {
            Ok(()) => applied += 1,
            Err(e) => {
                tracing::error!("compensation for avatar {id}: {e:#}");
                failed.push(*id);
            }
        }
    }
    let targets = p.avatars.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
    sql::query(
        "INSERT INTO admin_grants (at, email, reason, date, items, labels, scope, targets, target_count, applied) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(audit::now_text())
    .bind(&op.email)
    .bind(r.reason.trim())
    .bind(&p.date)
    .bind(&items)
    .bind(p.labels.join("、"))
    .bind(&r.scope)
    .bind(&targets)
    .bind(p.avatars.len() as i64)
    .bind(applied)
    .execute(&st.pool)
    .await?;
    let gid = count(&st.pool, "SELECT MAX(id) FROM admin_grants WHERE email = ?", &[Arg::Text(op.email.clone())]).await?;
    audit::record(
        &st.pool,
        Entry {
            email: &op.email,
            module: "M5",
            action: "grant",
            target: if r.scope == "all" { format!("全部玩家 {} 人", p.avatars.len()) } else { format!("角色 {targets}") },
            detail: json!({ "grant": gid, "date": p.date, "items": items, "labels": p.labels, "reason": r.reason.trim(), "failed": failed }),
            result: if failed.is_empty() { "ok" } else { "partial" },
        },
    )
    .await?;
    Ok(Json(json!({ "id": gid, "applied": applied, "failed": failed, "missing": p.missing })))
}

/// The index of the entry of `date` in a body split by `|`, compared as the game keys it
/// (`Time.new(y, m, d)` of the numbers).
fn find_entry(body: &str, date: &str) -> Option<usize> {
    let key = date_key(date)?;
    body.split('|').position(|e| !e.is_empty() && e.split('_').next().and_then(date_key) == Some(key))
}

fn date_key(d: &str) -> Option<(i64, i64, i64)> {
    let mut f = d.split('-').map(|x| x.trim().parse::<i64>().ok());
    Some((f.next()??, f.next()??, f.next()??))
}

/// `body` with `items` added to the entry of `date`, or a new entry at the end.
fn merged(body: &str, date: &str, items: &str) -> String {
    let mut entries: Vec<String> = body.split('|').map(str::to_string).collect();
    match find_entry(body, date) {
        Some(i) => {
            let e = &mut entries[i];
            let has_items = e.split_once('_').is_some_and(|(_, it)| !it.is_empty());
            e.push_str(if has_items { "+" } else if e.contains('_') { "" } else { "_" });
            e.push_str(items);
        }
        None => entries.push(format!("{date}_{items}")),
    }
    entries.retain(|e| !e.is_empty());
    entries.join("|")
}

/// `body` without one copy of each of `items` in the entry of `date`; None when none was there.
fn without(body: &str, date: &str, items: &[&str]) -> Option<String> {
    let i = find_entry(body, date)?;
    let mut entries: Vec<String> = body.split('|').map(str::to_string).collect();
    let (d, list) = entries[i].split_once('_').map(|(d, l)| (d.to_string(), l.to_string()))?;
    let mut list: Vec<&str> = list.split('+').collect();
    let mut removed = false;
    for it in items {
        if let Some(p) = list.iter().position(|x| x == it) {
            list.remove(p);
            removed = true;
        }
    }
    if !removed {
        return None;
    }
    if list.is_empty() {
        entries.remove(i);
    } else {
        entries[i] = format!("{d}_{}", list.join("+"));
    }
    entries.retain(|e| !e.is_empty());
    Some(entries.join("|"))
}

async fn first_row(pool: &DbPool, avatar: i64) -> sql::Result<Option<(i64, Option<String>)>> {
    let rows = fetch(pool, "SELECT id, body FROM avatar_apologies WHERE avatar_id = ? ORDER BY id LIMIT 1", &[Arg::Int(avatar)]).await?;
    Ok(rows.first().map(|r| (int(r, "id"), r.try_get::<Option<String>, _>("body").ok().flatten())))
}

/// Writes `new` over the body read as `old`; false when the row changed in between.
async fn swap(pool: &DbPool, id: i64, old: &Option<String>, new: &str) -> anyhow::Result<bool> {
    // an instance save: `before_update` deletes the cached row (the plugin ignores errors)
    model_cache::delete(pool, &model_cache::AVATAR_APOLOGY, id).await?;
    let now = unlight_server::time::format(unlight_server::time::now());
    let n = match old {
        Some(b) => sql::query("UPDATE avatar_apologies SET body = ?, updated_at = ? WHERE id = ? AND body = ?")
            .bind(new)
            .bind(now)
            .bind(id)
            .bind(b.as_str())
            .execute(pool)
            .await?
            .rows_affected(),
        None => sql::query("UPDATE avatar_apologies SET body = ?, updated_at = ? WHERE id = ? AND body IS NULL")
            .bind(new)
            .bind(now)
            .bind(id)
            .execute(pool)
            .await?
            .rows_affected(),
    };
    Ok(n == 1)
}

async fn add_entry(pool: &DbPool, avatar: i64, date: &str, items: &str) -> anyhow::Result<()> {
    for _ in 0..5 {
        match first_row(pool, avatar).await? {
            None => {
                let now = unlight_server::time::format(unlight_server::time::now());
                sql::query("INSERT INTO avatar_apologies (avatar_id, body, created_at, updated_at) VALUES (?, ?, ?, ?)")
                    .bind(avatar)
                    .bind(format!("{date}_{items}"))
                    .bind(&now)
                    .bind(&now)
                    .execute(pool)
                    .await?;
                return Ok(());
            }
            Some((id, body)) => {
                let new = merged(body.as_deref().unwrap_or(""), date, items);
                if swap(pool, id, &body, &new).await? {
                    return Ok(());
                }
            }
        }
    }
    anyhow::bail!("avatar_apologies of avatar {avatar} kept changing")
}

/// Takes the items of a grant back from the avatars that have not logged in since.
async fn revoke(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M5", Tier::Entry)?;
    let rows = fetch(&st.pool, "SELECT date, items, targets, revoked_at FROM admin_grants WHERE id = ?", &[Arg::Int(id)]).await?;
    let g = rows.first().ok_or_else(|| ApiError::not_found("沒有這筆發放"))?;
    let text = |c: &str| g.try_get::<Option<String>, _>(c).ok().flatten().unwrap_or_default();
    if !text("revoked_at").is_empty() {
        return Err(ApiError::bad("這筆發放已經撤回過了"));
    }
    let (date, items) = (text("date"), text("items"));
    let items: Vec<&str> = items.split('+').collect();
    let mut revoked = 0;
    for a in text("targets").split(',').filter_map(|t| t.parse::<i64>().ok()) {
        for _ in 0..5 {
            let Some((rid, body)) = first_row(&st.pool, a).await? else { break };
            let Some(new) = without(body.as_deref().unwrap_or(""), &date, &items) else { break };
            if swap(&st.pool, rid, &body, &new).await? {
                revoked += 1;
                break;
            }
        }
    }
    sql::query("UPDATE admin_grants SET revoked_at = ?, revoked = ? WHERE id = ?")
        .bind(audit::now_text())
        .bind(revoked)
        .bind(id)
        .execute(&st.pool)
        .await?;
    audit::record(
        &st.pool,
        Entry { email: &op.email, module: "M5", action: "revoke", target: format!("發放 #{id}"), detail: json!({ "revoked": revoked }), result: "ok" },
    )
    .await?;
    Ok(Json(json!({ "revoked": revoked })))
}

async fn grants(st: S<State>, op: Operator, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M5", Tier::Read)?;
    let cols = ["id", "at", "email", "reason", "date", "labels", "scope", "target_count", "applied", "revoked_at", "revoked"];
    Ok(Json(paged(&st.pool, &cols.join(", "), "FROM admin_grants", "id DESC", &[], &p, &cols).await?))
}

#[derive(Deserialize)]
struct PendingQ {
    avatar: Option<i64>,
    #[serde(default)]
    page: Option<i64>,
    #[serde(default)]
    per: Option<i64>,
}

/// Compensation not yet received, decoded.
async fn pending(st: S<State>, op: Operator, Query(q): Query<PendingQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M5", Tier::Read)?;
    let p = PageQ { page: q.page, per: q.per };
    let (cond, args) = match q.avatar {
        Some(a) => ("AND ap.avatar_id = ?", vec![Arg::Int(a)]),
        None => ("", vec![]),
    };
    let t = paged(
        &st.pool,
        "ap.id, ap.avatar_id, a.name, ap.body, ap.updated_at",
        &format!("FROM avatar_apologies ap LEFT JOIN avatars a ON a.id = ap.avatar_id WHERE ap.body <> '' {cond}"),
        "ap.id DESC",
        &args,
        &p,
        &["id", "avatar_id", "name", "body", "updated_at"],
    )
    .await?;
    let mut names = Names::default();
    let mut out = Vec::new();
    let body_at = t["columns"].as_array().and_then(|c| c.iter().position(|x| x == "body")).unwrap_or(3);
    for row in t["rows"].as_array().cloned().unwrap_or_default() {
        let body = row[body_at].as_str().unwrap_or("").to_string();
        out.push(json!({
            "id": row[0], "avatar_id": row[1], "name": row[2], "updated_at": row[4],
            "body": body, "entries": decode(&st.pool, &mut names, &body).await?,
        }));
    }
    Ok(Json(json!({ "rows": out, "total": t["total"], "page": t["page"], "per": t["per"] })))
}

/// A body as the game will read it: `{date, items: [label]}` per entry.
pub async fn decode(pool: &DbPool, names: &mut Names, body: &str) -> anyhow::Result<Vec<Value>> {
    let mut out = Vec::new();
    for e in body.split('|').filter(|e| !e.is_empty()) {
        let (date, list) = e.split_once('_').unwrap_or((e, ""));
        let mut labels = Vec::new();
        for it in list.split('+').filter(|x| !x.is_empty()) {
            let f: Vec<i64> = it.split('/').map(|x| x.trim().parse().unwrap_or(0)).collect();
            let g = |i: usize| f.get(i).copied().unwrap_or(0);
            labels.push(match catalog::kind_of_tg(g(0), g(3)) {
                Some(k) if k.table.is_none() => format!("{} {}", k.name, if g(1) == 0 { g(2) } else { g(1) }),
                Some(k) => names.label(pool, k, g(1), g(2)).await?,
                None => format!("其他獎勵 {it}"),
            });
        }
        out.push(json!({ "date": date.replace('-', "/"), "items": labels }));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_same_date() {
        assert_eq!(merged("", "2026-12-12", "3/1/2/0"), "2026-12-12_3/1/2/0");
        assert_eq!(merged("2026-12-12_1/5/1/0", "2026-12-12", "3/1/2/0"), "2026-12-12_1/5/1/0+3/1/2/0");
        // the game keys `Time.new(2026, 12, 1)` for both
        assert_eq!(merged("2026-12-1_1/5/1/0|2026-11-30_5/0/9/0", "2026-12-01", "3/1/2/0"), "2026-12-1_1/5/1/0+3/1/2/0|2026-11-30_5/0/9/0");
        assert_eq!(merged("2026-11-30_5/0/9/0", "2026-12-01", "3/1/2/0"), "2026-11-30_5/0/9/0|2026-12-01_3/1/2/0");
    }

    #[test]
    fn takes_back_once() {
        let b = "2026-12-12_1/5/1/0+3/1/2/0+3/1/2/0|2026-11-30_5/0/9/0";
        assert_eq!(without(b, "2026-12-12", &["3/1/2/0"]).unwrap(), "2026-12-12_1/5/1/0+3/1/2/0|2026-11-30_5/0/9/0");
        assert_eq!(without("2026-12-12_3/1/2/0|x_1", "2026-12-12", &["3/1/2/0"]).unwrap(), "x_1");
        assert!(without(b, "2026-12-13", &["3/1/2/0"]).is_none());
        assert!(without(b, "2026-12-12", &["4/1/1/0"]).is_none());
    }
}
