//! Moving a database between backends, and a canonical dump to compare two of them.
//!
//! `copy_db` reads a SQLite database (the original `game_dev2.db`) and writes the same tables,
//! rows, indexes and AUTOINCREMENT counters into an empty MySQL or PostgreSQL database (or another
//! SQLite file). `dump_db` prints every table in one fixed form (rows by id, values as SQLite storage
//! classes), so two backends that hold the same data print the same bytes.

use super::sql::{self, Backend, DbPool, Val};
use std::io::Write;

/// The SQLite storage class SQLite gives a value stored in a column of this declared type, as the
/// target column holds it: an integer column holds integers, a float column doubles, other
/// columns text. A value that has no such form (text in an integer column that is not a number)
/// is an error naming the cell; SQLite's empty text in a numeric column (CSV imports leave those)
/// becomes NULL, which reads the same everywhere the server reads numbers (`NULLIF(x, '')`).
pub(crate) fn convert(decl: &str, v: Val, table: &str, col: &str, id: &str) -> anyhow::Result<Val> {
    let base = decl.split('(').next().unwrap_or("").trim().to_ascii_lowercase();
    let int = matches!(
        base.as_str(),
        "integer" | "int" | "bigint" | "smallint" | "mediumint" | "tinyint" | "bignum" | "boolean" | "bool" | "bit" | "numeric"
    );
    let float = matches!(base.as_str(), "float" | "double" | "real" | "double precision" | "decimal");
    Ok(match v {
        Val::Null => Val::Null,
        Val::Int(i) if float => Val::Real(i as f64),
        Val::Int(i) if int => Val::Int(i),
        Val::Int(i) => Val::Text(i.to_string().into_bytes()),
        Val::Real(f) if float => Val::Real(f),
        Val::Real(f) if int && f.fract() == 0.0 && f.abs() < 9.2e18 => Val::Int(f as i64),
        Val::Real(f) if int => anyhow::bail!("{table}.{col} (id {id}): REAL {f} in an integer column"),
        Val::Real(f) => Val::Text(sql::sqlite_real_text(f).into_bytes()),
        Val::Text(b) | Val::Blob(b) if int || float => {
            let s = String::from_utf8_lossy(&b);
            if s.trim().is_empty() {
                Val::Null
            } else if let (true, Ok(i)) = (int, s.trim().parse::<i64>()) {
                Val::Int(i)
            } else if let Ok(f) = s.trim().parse::<f64>() {
                if int && f.fract() == 0.0 {
                    Val::Int(f as i64)
                } else if float {
                    Val::Real(f)
                } else {
                    anyhow::bail!("{table}.{col} (id {id}): text {s:?} in an integer column")
                }
            } else {
                anyhow::bail!("{table}.{col} (id {id}): text {s:?} in a numeric column")
            }
        }
        Val::Text(b) | Val::Blob(b) => Val::Text(b),
    })
}

fn to_arg(v: Val) -> sql::Arg {
    match v {
        Val::Null => sql::Arg::Null,
        Val::Int(i) => sql::Arg::Int(i),
        Val::Real(f) => sql::Arg::Real(f),
        Val::Text(b) => match String::from_utf8(b) {
            Ok(s) => sql::Arg::Text(s),
            Err(e) => sql::Arg::Blob(e.into_bytes()),
        },
        Val::Blob(b) => sql::Arg::Blob(b),
    }
}

/// Copy every table of the SQLite database `src` into the empty database `dst`.
pub async fn copy_db(src: &DbPool, dst: &DbPool) -> anyhow::Result<()> {
    anyhow::ensure!(src.is_sqlite(), "the source must be a SQLite database");
    let tables: Vec<(String, String)> = sql::query_as(
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY rowid",
    )
    .fetch_all(src)
    .await?;
    let indexes: Vec<(String,)> =
        sql::query_as("SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY rowid").fetch_all(src).await?;
    let seqs: Vec<(String, i64)> = if super::table_exists(src, "sqlite_sequence").await.unwrap_or(false)
        || sql::query("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").fetch_optional(src).await?.is_some()
    {
        sql::query_as("SELECT name, seq FROM sqlite_sequence").fetch_all(src).await?
    } else {
        Vec::new()
    };
    // A table that is there already (a schema built beforehand, for example on Supabase from its
    // SQL editor) must be empty and is filled as it is; its indexes are taken as built too.
    let mut existing = Vec::new();
    for (t, _) in &tables {
        if super::table_exists(dst, t).await? {
            let n: i64 = sql::query_scalar(&format!("SELECT count(*) FROM `{t}`")).fetch_one(dst).await?;
            anyhow::ensure!(n == 0, "table {t} already exists in the target database and has rows");
            existing.push(t.clone());
        }
    }
    let mut conn = dst.acquire().await?;
    for (table, ddl) in &tables {
        if !existing.contains(table) {
            sql::query(ddl).execute(&mut conn).await?;
        }
        let n = copy_rows(src, &mut conn, table).await?;
        println!("{table}: {n} rows");
    }
    let on_table = regex::Regex::new(r#"(?i)\sON\s+[`"]?(\w+)"#).unwrap();
    for (idx,) in &indexes {
        let t = on_table.captures(idx).map(|c| c[1].to_string()).unwrap_or_default();
        if !existing.contains(&t) {
            sql::query(idx).execute(&mut conn).await?;
        }
    }
    // AUTOINCREMENT: the next id is one past the largest ever used (sqlite_sequence), not past
    // the largest left, so a deleted last row's id is not used again.
    for (table, _) in &tables {
        if !super::columns(dst, table).await?.iter().any(|(n, _)| n == "id") {
            continue;
        }
        let seq = seqs.iter().find(|(n, _)| n == table).map(|s| s.1).unwrap_or(0);
        set_next_id(&mut conn, dst.backend(), table, seq).await?;
    }
    dst.schema_changed();
    Ok(())
}

/// Copy every row of `table` from the SQLite database `src` into the same (empty) table of `conn`.
pub async fn copy_rows(src: &DbPool, conn: &mut sql::Conn, table: &str) -> anyhow::Result<usize> {
    let cols = super::columns(src, table).await?;
    let names: Vec<String> = cols.iter().map(|(n, _)| format!("`{n}`")).collect();
    let order = if cols.iter().any(|(n, _)| n == "id") { " ORDER BY id" } else { "" };
    let rows = sql::query(&format!("SELECT * FROM `{table}`{order}")).fetch_all(src).await?;
    let id_at = cols.iter().position(|(n, _)| n == "id");
    // MySQL and PostgreSQL take up to 65535 parameters in one statement.
    let per = (60000 / cols.len().max(1)).clamp(1, 500);
    for chunk in rows.chunks(per) {
        let one = format!("({})", vec!["?"; cols.len()].join(", "));
        let sqltext = format!("INSERT INTO `{table}` ({}) VALUES {}", names.join(", "), vec![one; chunk.len()].join(", "));
        let mut q = sql::query(&sqltext);
        for r in chunk {
            let id = id_at.map(|i| format!("{:?}", r.values()[i])).unwrap_or_default();
            for (i, (c, decl)) in cols.iter().enumerate() {
                q = q.bind(to_arg(convert(decl, r.values()[i].clone(), table, c, &id)?));
            }
        }
        q.execute(&mut *conn).await?;
    }
    Ok(rows.len())
}

/// Make the next generated id of `table` one past `seq` (SQLite's `sqlite_sequence` value).
pub async fn set_next_id(conn: &mut sql::Conn, backend: Backend, table: &str, seq: i64) -> anyhow::Result<()> {
    match backend {
        Backend::Postgres => {
            let q = if seq > 0 {
                format!("SELECT setval(pg_get_serial_sequence('\"{table}\"', 'id'), {seq}, true)")
            } else {
                format!("SELECT setval(pg_get_serial_sequence('\"{table}\"', 'id'), 1, false)")
            };
            sqlx_raw(conn, &q).await?;
        }
        Backend::MySql => {
            sqlx_raw(conn, &format!("ALTER TABLE `{table}` AUTO_INCREMENT = {}", seq + 1)).await?;
        }
        Backend::Sqlite => {
            if seq > 0 {
                sql::query("INSERT OR REPLACE INTO sqlite_sequence (name, seq) VALUES (?, ?)").bind(table).bind(seq).execute(&mut *conn).await?;
            }
        }
    }
    Ok(())
}

/// A statement the translation must not touch (it is written for the target already).
async fn sqlx_raw(conn: &mut sql::Conn, q: &str) -> anyhow::Result<()> {
    sql::raw_native(conn, q).await?;
    Ok(())
}

/// Every table, in name order, as lines `table|col=value|...` with rows by id. Values print
/// as their storage class: `i:5`, `r:<f64 bits>`, `t:<text>` (bytes escaped), `n`.
pub async fn dump_db(pool: &DbPool, out: &mut dyn Write, skip: &[&str]) -> anyhow::Result<()> {
    let names: Vec<(String,)> = match pool.backend() {
        Backend::Sqlite => {
            sql::query_as("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetch_all(pool).await?
        }
        Backend::Postgres => {
            sql::query_as("SELECT CAST(tablename AS TEXT) FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename").fetch_all(pool).await?
        }
        Backend::MySql => {
            sql::query_as("SELECT CAST(table_name AS CHAR) FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name")
                .fetch_all(pool)
                .await?
        }
    };
    let mut names: Vec<String> = names.into_iter().map(|n| n.0).filter(|n| !skip.contains(&n.as_str())).collect();
    names.sort();
    for t in names {
        let cols = super::columns(pool, &t).await?;
        let order = if cols.iter().any(|(n, _)| n == "id") { "id".to_string() } else { cols.iter().map(|(n, _)| format!("`{n}`")).collect::<Vec<_>>().join(", ") };
        let list = cols.iter().map(|(n, _)| format!("`{n}`")).collect::<Vec<_>>().join(", ");
        writeln!(out, "## {t} ({})", cols.iter().map(|(n, d)| format!("{n} {}", d.to_ascii_lowercase())).collect::<Vec<_>>().join(", "))?;
        for r in sql::query(&format!("SELECT {list} FROM `{t}` ORDER BY {order}")).fetch_all(pool).await? {
            let mut line = t.clone();
            for (i, (c, _)) in cols.iter().enumerate() {
                let v = match &r.values()[i] {
                    Val::Null => "n".to_string(),
                    Val::Int(x) => format!("i:{x}"),
                    Val::Real(f) => format!("r:{f:?}"),
                    Val::Text(b) | Val::Blob(b) => format!("t:{}", String::from_utf8_lossy(b).escape_debug()),
                };
                line.push_str(&format!("|{c}={v}"));
            }
            writeln!(out, "{line}")?;
        }
    }
    Ok(())
}
