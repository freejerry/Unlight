//! M7: event serials. Rows of `event_serials`, which the original Lobby checks when a player
//! types a serial (`EventSerial::check`): a row in state 0 whose pass matches (or is "pass")
//! is marked 1 and its reward given. The console makes rows, lists them, and voids unused ones
//! by moving them to state 2, which `check` refuses like a used serial (it accepts only 0).
//!
//! The client takes up to 20 characters of 0-9, A-Z, a-z and "-", and a pass of up to 12
//! digits; `check` compares the serial exactly, so the console makes upper case serials
//! without characters that are easy to misread.

use axum::extract::{Path, Query, State as S};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use rand::Rng as _;
use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::model_cache;
use unlight_server::db::sql::{self, Arg, DbPool};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::modules::catalog::{self, Names};
use crate::rows::{count, fetch, int, like_contains, paged, PageQ};
use crate::State;

pub const STATE_OK: i64 = 0;
pub const STATE_DONE: i64 = 1;
/// The console's own state: not 0, so the game treats it as used.
pub const STATE_VOID: i64 = 2;

const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MAX_BATCH: i64 = 1000;

pub fn routes() -> Router<State> {
    Router::new()
        .route("/serials", get(list))
        .route("/serials/generate", post(generate))
        .route("/serials/batches", get(batches))
        .route("/serials/batches/{id}/csv", get(batch_csv))
        .route("/serials/batches/{id}/void", post(batch_void))
        .route("/serials/{id}/void", post(void_one))
        .route("/serials/{id}/restore", post(restore_one))
}

#[derive(Deserialize)]
struct ListQ {
    q: Option<String>,
    state: Option<i64>,
    page: Option<i64>,
    per: Option<i64>,
}

async fn list(st: S<State>, op: Operator, Query(q): Query<ListQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M7", Tier::Read)?;
    let mut cond = vec!["1 = 1".to_string()];
    let mut args = Vec::new();
    if let Some(s) = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        cond.push("serial LIKE ? ESCAPE '!'".into());
        args.push(Arg::Text(like_contains(s)));
    }
    if let Some(s) = q.state {
        cond.push("state = ?".into());
        args.push(Arg::Int(s));
    }
    let cols = ["id", "serial", "pass", "rm_item_type", "item_id", "num", "extra_id", "state", "created_at", "updated_at"];
    let mut t = paged(
        &st.pool,
        &cols.join(", "),
        &format!("FROM event_serials WHERE {}", cond.join(" AND ")),
        "id DESC",
        &args,
        &PageQ { page: q.page, per: q.per },
        &cols,
    )
    .await?;
    // a reward column, named
    let mut names = Names::default();
    let mut labels = Vec::new();
    for row in t["rows"].as_array().cloned().unwrap_or_default() {
        let n = |i: usize| row[i].as_i64().unwrap_or(0);
        labels.push(json!(match catalog::kind_of_rmi(n(3)) {
            Some(k) => names.label(&st.pool, k, n(4), n(5)).await?,
            None => format!("類型 {}", n(3)),
        }));
    }
    t["labels"] = Value::Array(labels);
    Ok(Json(t))
}

#[derive(Deserialize)]
struct GenReq {
    kind: String,
    item_id: i64,
    num: i64,
    count: i64,
    #[serde(default)]
    pass: String,
    #[serde(default)]
    prefix: String,
    #[serde(default)]
    note: String,
}

fn random_serial(prefix: &str) -> String {
    let mut rng = rand::rngs::OsRng;
    let mut s = String::new();
    if !prefix.is_empty() {
        s.push_str(prefix);
        s.push('-');
    }
    for g in 0..3 {
        if g > 0 {
            s.push('-');
        }
        for _ in 0..4 {
            s.push(ALPHABET[rng.gen_range(0..ALPHABET.len())] as char);
        }
    }
    s
}

async fn generate(st: S<State>, op: Operator, Json(r): Json<GenReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M7", Tier::Entry)?;
    let k = catalog::kind(&r.kind).filter(|k| k.rmi.is_some()).ok_or_else(|| ApiError::bad("序號不能給這種獎勵"))?;
    let mut names = Names::default();
    if names.get(&st.pool, k, r.item_id).await?.is_none() {
        return Err(ApiError::bad(format!("{} #{} 不存在", k.name, r.item_id)));
    }
    if !(1..=k.max_num).contains(&r.num) {
        return Err(ApiError::bad(format!("數量要在 1 到 {} 之間", k.max_num)));
    }
    if !(1..=MAX_BATCH).contains(&r.count) {
        return Err(ApiError::bad(format!("一次可產生 1 到 {MAX_BATCH} 組")));
    }
    let pass = r.pass.trim();
    if !pass.is_empty() && (pass.len() > 12 || !pass.bytes().all(|b| b.is_ascii_digit())) {
        return Err(ApiError::bad("密碼要是 12 位以內的數字（客戶端只能輸入數字）"));
    }
    // "pass" is the original's "no pass": any typed pass matches it
    let pass = if pass.is_empty() { "pass" } else { pass };
    let prefix = r.prefix.trim().to_ascii_uppercase();
    if prefix.len() > 4 || !prefix.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(ApiError::bad("前綴最多 4 個英文字母或數字"));
    }
    let label = names.label(&st.pool, k, r.item_id, r.num).await?;
    let mut serials: Vec<String> = Vec::new();
    while (serials.len() as i64) < r.count {
        let s = random_serial(&prefix);
        if serials.contains(&s) || count(&st.pool, "SELECT COUNT(*) FROM event_serials WHERE serial = ?", &[Arg::Text(s.clone())]).await? > 0 {
            continue;
        }
        serials.push(s);
    }
    let now = unlight_server::time::format(unlight_server::time::now());
    for s in &serials {
        sql::query(
            "INSERT INTO event_serials (serial, pass, rm_item_type, item_id, num, extra_id, state, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)",
        )
        .bind(s.as_str())
        .bind(pass)
        .bind(k.rmi.unwrap())
        .bind(r.item_id)
        .bind(r.num)
        .bind(STATE_OK)
        .bind(&now)
        .bind(&now)
        .execute(&st.pool)
        .await?;
    }
    sql::query(
        "INSERT INTO admin_serial_batches (at, email, note, kind, item_id, num, pass, count, serials) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(audit::now_text())
    .bind(&op.email)
    .bind(r.note.trim())
    .bind(k.id)
    .bind(r.item_id)
    .bind(r.num)
    .bind(pass)
    .bind(r.count)
    .bind(serials.join("\n"))
    .execute(&st.pool)
    .await?;
    let bid = count(&st.pool, "SELECT MAX(id) FROM admin_serial_batches WHERE email = ?", &[Arg::Text(op.email.clone())]).await?;
    audit::record(
        &st.pool,
        Entry {
            email: &op.email,
            module: "M7",
            action: "generate",
            target: format!("批次 #{bid}"),
            detail: json!({ "label": label, "count": r.count, "pass": pass != "pass", "note": r.note.trim() }),
            result: "ok",
        },
    )
    .await?;
    Ok(Json(json!({ "batch": bid, "label": label, "serials": serials })))
}

async fn batches(st: S<State>, op: Operator, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M7", Tier::Read)?;
    let cols = ["id", "at", "email", "note", "kind", "item_id", "num", "count"];
    let mut t = paged(&st.pool, &cols.join(", "), "FROM admin_serial_batches", "id DESC", &[], &p, &cols).await?;
    let mut names = Names::default();
    let mut extra = Vec::new();
    for row in t["rows"].as_array().cloned().unwrap_or_default() {
        let id = row[0].as_i64().unwrap_or(0);
        let label = match catalog::kind(row[4].as_str().unwrap_or("")) {
            Some(k) => names.label(&st.pool, k, row[5].as_i64().unwrap_or(0), row[6].as_i64().unwrap_or(0)).await?,
            None => String::new(),
        };
        let (used, void) = batch_states(&st.pool, id).await?;
        extra.push(json!({ "label": label, "used": used, "void": void }));
    }
    t["extra"] = Value::Array(extra);
    Ok(Json(t))
}

async fn batch_serials(pool: &DbPool, id: i64) -> ApiResult<Vec<String>> {
    let rows = fetch(pool, "SELECT serials FROM admin_serial_batches WHERE id = ?", &[Arg::Int(id)]).await?;
    let r = rows.first().ok_or_else(|| ApiError::not_found("沒有這個批次"))?;
    let s: String = r.try_get::<Option<String>, _>("serials").ok().flatten().unwrap_or_default();
    Ok(s.lines().map(str::to_string).filter(|s| !s.is_empty()).collect())
}

/// How many serials of a batch were used and voided.
async fn batch_states(pool: &DbPool, id: i64) -> ApiResult<(i64, i64)> {
    let (mut used, mut void) = (0, 0);
    for chunk in batch_serials(pool, id).await?.chunks(200) {
        let marks = vec!["?"; chunk.len()].join(",");
        let args: Vec<Arg> = chunk.iter().map(|s| Arg::Text(s.clone())).collect();
        for r in fetch(pool, &format!("SELECT state, COUNT(*) AS n FROM event_serials WHERE serial IN ({marks}) GROUP BY state"), &args).await? {
            match int(&r, "state") {
                STATE_DONE => used += int(&r, "n"),
                STATE_VOID => void += int(&r, "n"),
                _ => {}
            }
        }
    }
    Ok((used, void))
}

async fn batch_csv(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Response> {
    op.require(&st, "M7", Tier::Read)?;
    let serials = batch_serials(&st.pool, id).await?;
    let mut rows = Vec::new();
    for chunk in serials.chunks(200) {
        let marks = vec!["?"; chunk.len()].join(",");
        let args: Vec<Arg> = chunk.iter().map(|s| Arg::Text(s.clone())).collect();
        rows.extend(fetch(&st.pool, &format!("SELECT serial, pass, state FROM event_serials WHERE serial IN ({marks}) ORDER BY id"), &args).await?);
    }
    let body = crate::rows::csv(&["serial".into(), "pass".into(), "state".into()], &rows);
    audit::record(
        &st.pool,
        Entry { email: &op.email, module: "M7", action: "export_csv", target: format!("批次 #{id}"), detail: json!({ "rows": rows.len() }), result: "ok" },
    )
    .await?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"serials-{id}.csv\"")),
        ],
        body,
    )
        .into_response())
}

/// Moves one row from state `from` to `to` (an instance save: the cached row is deleted first).
async fn set_state(pool: &DbPool, id: i64, from: i64, to: i64) -> anyhow::Result<bool> {
    model_cache::delete(pool, &model_cache::EVENT_SERIAL, id).await?;
    let n = sql::query("UPDATE event_serials SET state = ?, updated_at = ? WHERE id = ? AND state = ?")
        .bind(to)
        .bind(unlight_server::time::format(unlight_server::time::now()))
        .bind(id)
        .bind(from)
        .execute(pool)
        .await?
        .rows_affected();
    Ok(n == 1)
}

async fn void_one(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M7", Tier::Entry)?;
    if !set_state(&st.pool, id, STATE_OK, STATE_VOID).await? {
        return Err(ApiError::bad("只有未使用的序號可以作廢"));
    }
    audit::record(&st.pool, Entry { email: &op.email, module: "M7", action: "void", target: format!("序號 #{id}"), detail: json!({}), result: "ok" }).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn restore_one(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M7", Tier::Entry)?;
    if !set_state(&st.pool, id, STATE_VOID, STATE_OK).await? {
        return Err(ApiError::bad("只有作廢的序號可以恢復"));
    }
    audit::record(&st.pool, Entry { email: &op.email, module: "M7", action: "restore", target: format!("序號 #{id}"), detail: json!({}), result: "ok" }).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn batch_void(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M7", Tier::Entry)?;
    let mut n = 0;
    for chunk in batch_serials(&st.pool, id).await?.chunks(200) {
        let marks = vec!["?"; chunk.len()].join(",");
        let mut args: Vec<Arg> = chunk.iter().map(|s| Arg::Text(s.clone())).collect();
        args.push(Arg::Int(STATE_OK));
        for r in fetch(&st.pool, &format!("SELECT id FROM event_serials WHERE serial IN ({marks}) AND state = ?"), &args).await? {
            if set_state(&st.pool, int(&r, "id"), STATE_OK, STATE_VOID).await? {
                n += 1;
            }
        }
    }
    audit::record(&st.pool, Entry { email: &op.email, module: "M7", action: "void_batch", target: format!("批次 #{id}"), detail: json!({ "voided": n }), result: "ok" }).await?;
    Ok(Json(json!({ "voided": n })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn serial_shape() {
        let s = super::random_serial("XMAS");
        assert_eq!(s.len(), 19);
        assert!(s.starts_with("XMAS-"));
        assert!(s.bytes().all(|b| b == b'-' || super::ALPHABET.contains(&b) || b"XMAS".contains(&b)));
        assert_eq!(super::random_serial("").len(), 14);
    }
}
