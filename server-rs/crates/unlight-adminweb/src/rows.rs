//! Rows as JSON tables, paging and dates.

use serde::Deserialize;
use serde_json::{json, Value};
use unlight_server::db::sql::{self, DbPool, Row, Val};

pub fn val_json(v: &Val) -> Value {
    match v {
        Val::Null => Value::Null,
        Val::Int(i) => json!(i),
        Val::Real(f) => json!(f),
        Val::Text(b) | Val::Blob(b) => Value::String(String::from_utf8_lossy(b).into_owned()),
    }
}

/// `{columns, rows}`: rows as arrays in column order. `columns` names the columns even when
/// there are no rows.
pub fn table(columns: &[&str], rows: &[Row]) -> Value {
    let cols: Vec<String> = match rows.first() {
        Some(r) => r.column_names().to_vec(),
        None => columns.iter().map(|c| c.to_string()).collect(),
    };
    let rows: Vec<Value> = rows.iter().map(|r| Value::Array(r.values().iter().map(val_json).collect())).collect();
    json!({ "columns": cols, "rows": rows })
}

/// One row as an object.
pub fn object(r: &Row) -> serde_json::Map<String, Value> {
    r.column_names().iter().cloned().zip(r.values().iter().map(val_json)).collect()
}

pub fn int(r: &Row, col: &str) -> i64 {
    match r.raw(col) {
        Ok(Val::Int(i)) => *i,
        Ok(Val::Real(f)) => *f as i64,
        Ok(Val::Text(t)) => String::from_utf8_lossy(t).trim().parse().unwrap_or(0),
        _ => 0,
    }
}

pub async fn count(pool: &DbPool, sql: &str, args: &[sql::Arg]) -> sql::Result<i64> {
    let mut q = sql::query(sql);
    for a in args {
        q = q.bind(a.clone());
    }
    let r = q.fetch_one(pool).await?;
    Ok(match r.raw(0usize)? {
        Val::Int(i) => *i,
        Val::Real(f) => *f as i64,
        Val::Text(t) => String::from_utf8_lossy(t).parse().unwrap_or(0),
        _ => 0,
    })
}

pub async fn fetch(pool: &DbPool, sql: &str, args: &[sql::Arg]) -> sql::Result<Vec<Row>> {
    let mut q = sql::query(sql);
    for a in args {
        q = q.bind(a.clone());
    }
    q.fetch_all(pool).await
}

#[derive(Deserialize, Default, Clone)]
pub struct PageQ {
    pub page: Option<i64>,
    pub per: Option<i64>,
}

pub const PER_PAGE: i64 = 50;
pub const MAX_PER_PAGE: i64 = 200;

impl PageQ {
    pub fn page(&self) -> i64 {
        self.page.unwrap_or(1).max(1)
    }
    pub fn per(&self) -> i64 {
        self.per.unwrap_or(PER_PAGE).clamp(1, MAX_PER_PAGE)
    }
    pub fn offset(&self) -> i64 {
        (self.page() - 1) * self.per()
    }
}

/// A paged table: the rows of the page, the total and the paging.
pub async fn paged(pool: &DbPool, select: &str, from_where: &str, order: &str, args: &[sql::Arg], p: &PageQ, columns: &[&str]) -> sql::Result<Value> {
    let total = count(pool, &format!("SELECT COUNT(*) {from_where}"), args).await?;
    let mut a = args.to_vec();
    a.push(sql::Arg::Int(p.per()));
    a.push(sql::Arg::Int(p.offset()));
    let rows = fetch(pool, &format!("SELECT {select} {from_where} ORDER BY {order} LIMIT ? OFFSET ?"), &a).await?;
    let mut t = table(columns, &rows);
    t["total"] = json!(total);
    t["page"] = json!(p.page());
    t["per"] = json!(p.per());
    Ok(t)
}

/// The UTC text (as the game stores `created_at`) of local midnight `days_ago` days before today,
/// in the operator's time zone.
pub fn local_midnight_utc(tz_offset_hours: i64, days_ago: i64) -> String {
    let now_local = chrono::Utc::now().naive_utc() + chrono::Duration::hours(tz_offset_hours);
    let midnight = now_local.date().and_hms_opt(0, 0, 0).unwrap() - chrono::Duration::days(days_ago);
    (midnight - chrono::Duration::hours(tz_offset_hours)).format("%Y-%m-%d %H:%M:%S").to_string()
}

/// `YYYY-MM-DD` (local) as UTC text; `end` gives the next local midnight.
pub fn local_date_utc(date: &str, tz_offset_hours: i64, end: bool) -> Option<String> {
    let d = chrono::NaiveDate::parse_from_str(date.trim(), "%Y-%m-%d").ok()?;
    let d = if end { d.succ_opt()? } else { d };
    let t = d.and_hms_opt(0, 0, 0)? - chrono::Duration::hours(tz_offset_hours);
    Some(t.format("%Y-%m-%d %H:%M:%S").to_string())
}

/// A LIKE pattern matching `s` anywhere, with `!` as the escape character.
pub fn like_contains(s: &str) -> String {
    format!("%{}%", like_escape(s))
}

pub fn like_prefix(s: &str) -> String {
    format!("{}%", like_escape(s))
}

fn like_escape(s: &str) -> String {
    s.replace('!', "!!").replace('%', "!%").replace('_', "!_")
}

/// CSV text (RFC 4180, with a BOM so spreadsheet programs read UTF-8).
pub fn csv(columns: &[String], rows: &[Row]) -> String {
    fn cell(v: &Val) -> String {
        let s = match v {
            Val::Null => String::new(),
            Val::Int(i) => i.to_string(),
            Val::Real(f) => sql::sqlite_real_text(*f),
            Val::Text(b) | Val::Blob(b) => String::from_utf8_lossy(b).into_owned(),
        };
        // a leading = + - @ would be a formula in a spreadsheet
        let s = if s.starts_with(['=', '+', '-', '@']) && s.parse::<f64>().is_err() { format!("'{s}") } else { s };
        if s.contains([',', '"', '\n', '\r']) {
            format!("\"{}\"", s.replace('"', "\"\""))
        } else {
            s
        }
    }
    let mut out = String::from("\u{feff}");
    out.push_str(&columns.join(","));
    out.push_str("\r\n");
    for r in rows {
        out.push_str(&r.values().iter().map(cell).collect::<Vec<_>>().join(","));
        out.push_str("\r\n");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(local_date_utc("2026-12-12", 8, false).unwrap(), "2026-12-11 16:00:00");
        assert_eq!(local_date_utc("2026-12-12", 8, true).unwrap(), "2026-12-12 16:00:00");
        assert!(local_date_utc("12/12", 8, false).is_none());
    }

    #[test]
    fn like() {
        assert_eq!(like_contains("a_b%"), "%a!_b!%%");
    }

    #[test]
    fn csv_cells() {
        let r = Row::new(vec!["a".into(), "b".into()], vec![Val::Text(b"x,\"y\"".to_vec()), Val::Text(b"=1+1".to_vec())]);
        assert_eq!(csv(&["a".into(), "b".into()], &[r]), "\u{feff}a,b\r\n\"x,\"\"y\"\"\",'=1+1\r\n");
    }
}
