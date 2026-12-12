//! M11: master data. Browse the 30 tables the original `data/csv/<lang>/*.csv` files fill, export
//! one as CSV, and replace one from an uploaded CSV through the original import flow: the Rust
//! port of `script/import_csv_data.rb` (`unlight-admin import-csv-data`, answers `sb`, `y`), run
//! in a scratch folder that holds only the uploaded file, so it drops, recreates and fills that
//! one table exactly as the original does. The servers keep master data in memcached and in
//! memory, so an import schedules a restart.
//!
//! The only preparation the console does is optional and on the input: the game database is
//! Traditional Chinese, while the original import only takes the base columns (`name`, ...) and
//! drops the translated ones (`name_tcn`, ...), so "use the _tcn columns" copies each non-empty
//! `X_tcn` value into `X` before the file is handed over.

use axum::extract::{Path, Query, State as S};
use axum::http::header;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Digest as _;
use unlight_server::db::sql::{self, Backend};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::modules::{restarts, scripts};
use crate::rows::{count, fetch, paged, val_json, PageQ};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new()
        .route("/master", get(list))
        .route("/master/{table}", get(rows))
        .route("/master/{table}/csv", get(export))
        .route("/master/{table}/preview", post(preview))
        .route("/master/{table}/import", post(import))
        // a master CSV is up to 16 MB, more once escaped in JSON
        .layer(axum::extract::DefaultBodyLimit::max(48 * 1024 * 1024))
}

/// The CSV files of `app/server/data/csv/ja` (each names its model), with the Chinese title.
const MASTER: &[(&str, &str)] = &[
    ("Achievements", "成就"),
    ("ActionCards", "行動卡"),
    ("AvatarItems", "道具"),
    ("AvatarParts", "外觀部件"),
    ("CharaCardRequirements", "角色卡合成條件"),
    ("CharaCardStories", "角色卡故事"),
    ("CharaCards", "角色卡"),
    ("Charactors", "角色"),
    ("CombineCases", "武器合成"),
    ("CpuCardDatas", "CPU 牌組"),
    ("CpuRoomDatas", "CPU 房間"),
    ("DialogueWeights", "對話權重"),
    ("Dialogues", "對話"),
    ("EventCards", "事件卡"),
    ("FeatInventories", "技能配置"),
    ("Feats", "技能"),
    ("MonsterTreasureInventories", "怪物掉寶"),
    ("PassiveSkillInventories", "被動技能配置"),
    ("PassiveSkills", "被動技能"),
    ("ProfoundDatas", "渦"),
    ("ProfoundTreasureDatas", "渦寶物"),
    ("QuestLands", "任務地區"),
    ("QuestMaps", "任務地圖"),
    ("Quests", "任務"),
    ("RareCardLots", "抽卡池"),
    ("RealMoneyItems", "商城商品"),
    ("RewardDatas", "獎勵"),
    ("Shops", "商店"),
    ("TreasureDatas", "寶物"),
    ("WeaponCards", "武器卡"),
];

/// `CharaCardRequirements` → `chara_card_requirements`.
fn table_of(file: &str) -> String {
    let mut out = String::new();
    for (i, c) in file.chars().enumerate() {
        if c.is_ascii_uppercase() {
            if i > 0 {
                out.push('_');
            }
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}

fn find(table: &str) -> Result<(&'static str, &'static str), ApiError> {
    MASTER.iter().copied().find(|(f, _)| table_of(f) == table).ok_or_else(|| ApiError::not_found("不是主資料表"))
}

async fn columns(st: &State, table: &str) -> ApiResult<Vec<String>> {
    let rows = fetch(&st.pool, &format!("SELECT * FROM {table} LIMIT 1"), &[]).await?;
    if let Some(r) = rows.first() {
        return Ok(r.column_names().to_vec());
    }
    Ok(unlight_server::db::columns(&st.pool, table).await?.into_iter().map(|c| c.0).collect())
}

async fn list(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M11", Tier::Read)?;
    let mut out = Vec::new();
    for (file, title) in MASTER {
        let table = table_of(file);
        let rows = count(&st.pool, &format!("SELECT COUNT(*) FROM {table}"), &[]).await.ok();
        let cached = unlight_server::db::model_cache::by_table(&table).is_some();
        out.push(json!({ "table": table, "file": format!("{file}.csv"), "title": title, "rows": rows, "cached": cached }));
    }
    let pending = fetch(&st.pool, "SELECT due_at FROM admin_restarts WHERE state = 'pending' ORDER BY due_at LIMIT 1", &[]).await?;
    let pending = pending.first().and_then(|r| r.try_get::<Option<String>, _>("due_at").ok().flatten());
    Ok(Json(json!({ "tables": out, "pending_restart": pending, "backend": st.pool.backend().name() })))
}

async fn rows(st: S<State>, op: Operator, Path(table): Path<String>, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M11", Tier::Read)?;
    let (file, title) = find(&table)?;
    let cols = columns(&st, &table).await?;
    let quoted: Vec<String> = cols.iter().map(|c| quote_col(c)).collect();
    let names: Vec<&str> = cols.iter().map(|c| c.as_str()).collect();
    let mut t = paged(&st.pool, &quoted.join(", "), &format!("FROM {table}"), "id", &[], &p, &names).await?;
    t["title"] = json!(title);
    t["file"] = json!(format!("{file}.csv"));
    Ok(Json(t))
}

/// Reserved words used as column names by the original schema.
fn quote_col(c: &str) -> String {
    if matches!(c, "order" | "condition" | "loop" | "group" | "key" | "value") {
        format!("\"{c}\"")
    } else {
        c.to_string()
    }
}

/// The table as a CSV the import takes back: every column but the timestamps, which the
/// original import writes itself.
async fn export(st: S<State>, op: Operator, Path(table): Path<String>) -> ApiResult<impl IntoResponse> {
    op.require(&st, "M11", Tier::Read)?;
    let (file, _) = find(&table)?;
    let cols: Vec<String> = columns(&st, &table).await?.into_iter().filter(|c| c != "created_at" && c != "updated_at").collect();
    let quoted: Vec<String> = cols.iter().map(|c| quote_col(c)).collect();
    let data = fetch(&st.pool, &format!("SELECT {} FROM {table} ORDER BY id", quoted.join(", ")), &[]).await?;
    let mut out = String::new();
    out.push_str(&cols.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(","));
    out.push('\n');
    for r in &data {
        let cells: Vec<String> = r
            .values()
            .iter()
            .map(|v| match val_json(v) {
                Value::Null => String::new(),
                Value::String(s) => csv_field(&s, true),
                other => other.to_string(),
            })
            .collect();
        out.push_str(&cells.join(","));
        out.push('\n');
    }
    audit::record(&st.pool, Entry { email: &op.email, module: "M11", action: "export", target: table.clone(), detail: json!({ "rows": data.len() }), result: "ok" })
        .await?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{file}.csv\"")),
        ],
        out,
    ))
}

fn csv_field(s: &str, always: bool) -> String {
    if always || s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// RFC 4180 records (quotes, doubled quotes, line breaks in quotes), as the `sqlite3` import reads them.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    let mut any = false;
    while let Some(c) = chars.next() {
        any = true;
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(c);
            }
            continue;
        }
        match c {
            '"' => quoted = true,
            ',' => row.push(std::mem::take(&mut field)),
            '\r' => {}
            '\n' => {
                row.push(std::mem::take(&mut field));
                out.push(std::mem::take(&mut row));
                any = false;
            }
            _ => field.push(c),
        }
    }
    if any {
        row.push(field);
        out.push(row);
    }
    out
}

const LANG: &[&str] = &["_tcn", "_en", "_scn", "_kr", "_fr", "_ina", "_thai"];

#[derive(Deserialize)]
struct UploadReq {
    /// The file as UTF-8 text (the page decodes Shift_JIS files itself).
    csv: String,
    #[serde(default)]
    use_tcn: bool,
    /// Empty cells of integer columns (not dates) as 0.
    #[serde(default)]
    empty_zero: bool,
    #[serde(default)]
    confirm: String,
    /// "scheduled" (default) or "none".
    #[serde(default)]
    restart: String,
}

struct Checked {
    text: String,
    body: Vec<Vec<String>>,
    zeroed: usize,
    header: Vec<String>,
    records: usize,
    used: Vec<String>,
    dropped: Vec<String>,
    tcn: usize,
    warnings: Vec<String>,
}

/// Checks the upload against the table and gives the text to hand to the import.
async fn check(st: &State, table: &str, r: &UploadReq) -> ApiResult<Checked> {
    let text = r.csv.trim_start_matches('\u{feff}');
    if text.len() > 16 * 1024 * 1024 {
        return Err(ApiError::bad("檔案超過 16 MB"));
    }
    let mut recs = parse_csv(text);
    while recs.last().is_some_and(|r| r.iter().all(|c| c.is_empty())) {
        recs.pop();
    }
    if recs.len() < 2 {
        return Err(ApiError::bad("CSV 至少要有標題列和一筆資料"));
    }
    let mut header = recs[0].clone();
    // the import splits the first line on commas and drops trailing empty labels
    while header.last().is_some_and(|h| h.is_empty()) {
        header.pop();
    }
    if header.iter().any(|h| h.contains(',') || h.contains('\n')) {
        return Err(ApiError::bad("標題列的欄位名稱不能含逗號或換行"));
    }
    let cols = columns(st, table).await?;
    let mut used = Vec::new();
    let mut dropped = Vec::new();
    let mut unknown = Vec::new();
    for h in &header {
        if LANG.iter().any(|l| h.ends_with(l)) || h == "created_at" {
            dropped.push(h.clone());
        } else if cols.contains(h) {
            used.push(h.clone());
        } else {
            unknown.push(h.clone());
        }
    }
    if !unknown.is_empty() {
        return Err(ApiError::bad(format!("資料表 {table} 沒有這些欄位：{}", unknown.join("、"))));
    }
    if used.iter().any(|c| c == "updated_at") {
        return Err(ApiError::bad("CSV 不能有 updated_at 欄位（匯入時會自動填上）"));
    }
    if !used.iter().any(|c| c != "id") {
        return Err(ApiError::bad("CSV 沒有可匯入的欄位"));
    }
    let mut warnings = Vec::new();
    if !used.iter().any(|c| c == "id") {
        warnings.push("沒有 id 欄位：匯入後編號會從 1 重新開始（原版的商店等檔案就是如此）。".to_string());
    }
    let short = recs[1..].iter().filter(|r| r.len() < header.len()).count();
    if short > 0 {
        warnings.push(format!("{short} 筆資料的欄位比標題少，缺的欄位會是空值。"));
    }
    let mut tcn = 0;
    let body: Vec<Vec<String>> = if r.use_tcn {
        let pairs: Vec<(usize, usize)> = header
            .iter()
            .enumerate()
            .filter_map(|(i, h)| h.strip_suffix("_tcn").and_then(|base| header.iter().position(|x| x == base)).map(|b| (b, i)))
            .collect();
        recs[1..]
            .iter()
            .map(|row| {
                let mut row = row.clone();
                for &(b, t) in &pairs {
                    // a translation of only spaces (some files have a lone U+3000) is no translation
                    if let Some(v) = row.get(t).filter(|v| !v.trim().is_empty()).cloned() {
                        if b < row.len() {
                            if row[b] != v {
                                tcn += 1;
                            }
                            row[b] = v;
                        }
                    }
                }
                row
            })
            .collect()
    } else {
        recs[1..].to_vec()
    };
    let mut body = body;
    let mut zeroed = 0;
    if r.empty_zero {
        let ints = int_columns(st, table).await?;
        let idx: Vec<usize> = header.iter().enumerate().filter(|(_, h)| ints.contains(h) && !h.ends_with("_at")).map(|(i, _)| i).collect();
        for row in &mut body {
            for &i in &idx {
                if row.len() <= i {
                    row.resize(i + 1, String::new());
                }
                if row[i].trim().is_empty() {
                    row[i] = "0".into();
                    zeroed += 1;
                }
            }
        }
    }
    // Written back as CSV with every value quoted: the `sqlite3` import inserts every field as
    // text either way (the `String` columns of import_temp convert numbers), so quoting changes
    // nothing but keeps commas and line breaks inside their field.
    let mut out = String::new();
    out.push_str(&header.iter().map(|h| format!("\"{h}\"")).collect::<Vec<_>>().join(","));
    out.push('\n');
    for row in &body {
        let cells: Vec<String> = row
            .iter()
            .map(|c| if c.is_empty() { String::new() } else { csv_field(c, true) })
            .collect();
        out.push_str(&cells.join(","));
        out.push('\n');
    }
    Ok(Checked { text: out, records: body.len(), body, zeroed, header, used, dropped, tcn, warnings })
}

/// The table's integer columns, by their declared type.
async fn int_columns(st: &State, table: &str) -> ApiResult<Vec<String>> {
    Ok(unlight_server::db::columns(&st.pool, table)
        .await?
        .into_iter()
        .filter(|(_, t)| {
            let t = t.to_ascii_lowercase();
            t.contains("int") || t == "boolean" || t == "bool"
        })
        .map(|c| c.0)
        .collect())
}

fn cell_text(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        o => o.to_string(),
    }
}

fn same(a: &str, b: &str) -> bool {
    a == b || matches!((a.trim().parse::<f64>(), b.trim().parse::<f64>()), (Ok(x), Ok(y)) if x == y)
}

/// What the file changes against the table: by id when the file has ids.
async fn diff(st: &State, table: &str, c: &Checked) -> ApiResult<Value> {
    let Some(id_at) = c.header.iter().position(|h| h == "id") else {
        return Ok(json!({ "by_id": false }));
    };
    let cols: Vec<(usize, &String)> = c.header.iter().enumerate().filter(|(_, h)| c.used.contains(h) && h.as_str() != "id").collect();
    let quoted: Vec<String> = cols.iter().map(|(_, h)| quote_col(h)).collect();
    let rows = fetch(&st.pool, &format!("SELECT id, {} FROM {table}", quoted.join(", ")), &[]).await?;
    let mut now: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for r in &rows {
        let v: Vec<String> = r.values().iter().map(|x| cell_text(&val_json(x))).collect();
        now.insert(v[0].clone(), v[1..].to_vec());
    }
    let mut seen = std::collections::HashSet::new();
    let (mut added, mut changed_rows) = (0, 0);
    let mut per: Vec<(String, usize, Vec<Value>)> = cols.iter().map(|(_, h)| ((*h).clone(), 0, Vec::new())).collect();
    for row in &c.body {
        let id = row.get(id_at).cloned().unwrap_or_default();
        let id = id.trim().parse::<f64>().map(|f| (f as i64).to_string()).unwrap_or(id);
        seen.insert(id.clone());
        let Some(old) = now.get(&id) else {
            added += 1;
            continue;
        };
        let mut any = false;
        for (k, (i, _)) in cols.iter().enumerate() {
            let new = row.get(*i).map(String::as_str).unwrap_or("");
            if !same(new, &old[k]) {
                any = true;
                per[k].1 += 1;
                if per[k].2.len() < 3 {
                    per[k].2.push(json!({ "id": id, "before": old[k], "after": new }));
                }
            }
        }
        changed_rows += any as usize;
    }
    let removed = now.keys().filter(|k| !seen.contains(*k)).count();
    let columns: Vec<Value> =
        per.into_iter().filter(|p| p.1 > 0).map(|(c, n, ex)| json!({ "column": c, "rows": n, "examples": ex })).collect();
    Ok(json!({ "by_id": true, "added": added, "removed": removed, "changed": changed_rows, "columns": columns }))
}

async fn preview(st: S<State>, op: Operator, Path(table): Path<String>, Json(r): Json<UploadReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M11", Tier::Read)?;
    let (file, title) = find(&table)?;
    let c = check(&st, &table, &r).await?;
    let before = count(&st.pool, &format!("SELECT COUNT(*) FROM {table}"), &[]).await?;
    let sample: Vec<Vec<String>> = c.body.iter().take(5).cloned().collect();
    let diff = diff(&st, &table, &c).await?;
    Ok(Json(json!({
        "table": table, "title": title, "file": format!("{file}.csv"), "header": c.header, "records": c.records,
        "rows_now": before, "used": c.used, "dropped": c.dropped, "tcn_replaced": c.tcn, "zeroed": c.zeroed, "warnings": c.warnings, "sample": sample, "diff": diff,
    })))
}

/// Rows and a SHA-256 of the table's contents but the import's timestamps.
async fn table_print(st: &State, table: &str) -> ApiResult<(i64, String)> {
    let cols: Vec<String> = columns(st, table).await?.into_iter().filter(|c| c != "created_at" && c != "updated_at").collect();
    let quoted: Vec<String> = cols.iter().map(|c| quote_col(c)).collect();
    let data = fetch(&st.pool, &format!("SELECT {} FROM {table} ORDER BY id", quoted.join(", ")), &[]).await?;
    let mut h = sha2::Sha256::new();
    for r in &data {
        h.update(Value::Array(r.values().iter().map(val_json).collect()).to_string().as_bytes());
        h.update(b"\n");
    }
    Ok((data.len() as i64, h.finalize().iter().map(|b| format!("{b:02x}")).collect()))
}

async fn import(st: S<State>, op: Operator, Path(table): Path<String>, Json(r): Json<UploadReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M11", Tier::Direct)?;
    let (file, _) = find(&table)?;
    if r.confirm.trim() != table {
        return Err(ApiError::bad(format!("請輸入資料表名稱「{table}」確認")));
    }
    let c = check(&st, &table, &r).await?;
    let _lock = scripts::lock().ok_or_else(|| ApiError::bad("已有腳本或匯入在執行，請等它結束"))?;
    let before = table_print(&st, &table).await?;

    // A folder that looks like the server directory with one file in data/csv/sb.
    let dir = std::env::temp_dir().join(format!("unlight-import-{}-{}", std::process::id(), audit::now_text().replace([' ', ':', '.'], "")));
    let csv_dir = dir.join("data/csv/sb");
    std::fs::create_dir_all(&csv_dir).map_err(ApiError::internal)?;
    std::fs::write(csv_dir.join(format!("{file}.csv")), c.text.as_bytes()).map_err(ApiError::internal)?;
    if st.pool.backend() == Backend::Sqlite {
        // the original hands the CSV to `sqlite3 ./data/game_dev2.db`
        let path = std::fs::canonicalize(st.db_url.trim_start_matches("sqlite://")).map_err(|_| ApiError::bad("找不到 SQLite 資料庫檔"))?;
        std::os::unix::fs::symlink(path, dir.join("data/game_dev2.db")).map_err(ApiError::internal)?;
    }
    let (status, code, output) = scripts::run_admin(&st.db_url, "import-csv-data", "sb\ny\n", Some(&dir)).await;
    let _ = std::fs::remove_dir_all(&dir);
    if st.pool.backend() == Backend::Postgres {
        // the table was dropped and created again: keep Supabase's REST API locked out of it
        sql::raw_sql(&format!("ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")).execute(&st.pool).await?;
    }
    let after = table_print(&st, &table).await.ok();
    let ok = status == "ok";
    let due = if ok && r.restart != "none" {
        Some(restarts::ensure_scheduled(&st.pool, st.cfg.tz_offset_hours, &op.email, &format!("主資料 {table} 匯入")).await?)
    } else {
        None
    };
    audit::record(
        &st.pool,
        Entry {
            email: &op.email,
            module: "M11",
            action: "import",
            target: table.clone(),
            detail: json!({
                "file": format!("{file}.csv"), "records": c.records, "use_tcn": r.use_tcn, "tcn_replaced": c.tcn, "empty_zero": r.empty_zero, "zeroed": c.zeroed,
                "before": { "rows": before.0, "sha256": before.1 },
                "after": after.as_ref().map(|a| json!({ "rows": a.0, "sha256": a.1 })),
                "exit_code": code, "restart_at": due,
            }),
            result: status,
        },
    )
    .await?;
    if !ok {
        return Err(ApiError::bad(format!("匯入失敗（{status}）：\n{output}")));
    }
    Ok(Json(json!({
        "rows_before": before.0, "rows_after": after.as_ref().map(|a| a.0), "sha256": after.map(|a| a.1),
        "restart_at": due, "output": output,
    })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn csv_and_tables() {
        assert_eq!(super::table_of("CharaCardRequirements"), "chara_card_requirements");
        let r = super::parse_csv("\"a\",b\n1,\"x,\"\"y\"\"\nz\"\n2,\n");
        assert_eq!(r, vec![vec!["a", "b"], vec!["1", "x,\"y\"\nz"], vec!["2", ""]]);
        assert_eq!(super::parse_csv("a\r\n1"), vec![vec!["a"], vec!["1"]]);
    }
}
