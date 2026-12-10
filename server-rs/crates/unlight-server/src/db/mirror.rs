//! Tools that let programs written for the SQLite file (the acceptance checkers in Python, the
//! Ruby fixture scripts) work beside a server that runs on MySQL or PostgreSQL.
//!
//! - `bridge`: runs SQLite-dialect statements read as JSON lines from stdin through the same
//!   translation layer as the servers, and prints the rows as JSON lines.
//! - `pull_sqlite`: overwrites the rows of a SQLite file with the rows of the database.
//! - `push_sqlite`: writes the rows that differ in a SQLite file back into the database.
//!
//! Not part of the original: the original only ran on one database file at a time.

use super::sql::{self, Backend, DbPool, Val};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, Write};

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex(s: &str) -> anyhow::Result<Vec<u8>> {
    (0..s.len()).step_by(2).map(|i| Ok(u8::from_str_radix(&s[i..i + 2], 16)?)).collect()
}

fn val_json(v: &Val) -> Value {
    match v {
        Val::Null => Value::Null,
        Val::Int(i) => json!(i),
        Val::Real(f) => json!({ "f": f }),
        Val::Text(b) => match std::str::from_utf8(b) {
            Ok(s) => json!(s),
            Err(_) => json!({ "t": hex(b) }),
        },
        Val::Blob(b) => json!({ "b": hex(b) }),
    }
}

fn json_arg(v: &Value) -> anyhow::Result<sql::Arg> {
    Ok(match v {
        Value::Null => sql::Arg::Null,
        Value::Bool(b) => sql::Arg::Int(*b as i64),
        Value::Number(n) => match n.as_i64() {
            Some(i) => sql::Arg::Int(i),
            None => sql::Arg::Real(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(s) => sql::Arg::Text(s.clone()),
        Value::Object(o) => match (o.get("f"), o.get("b"), o.get("t")) {
            (Some(f), _, _) => sql::Arg::Real(f.as_f64().unwrap_or(0.0)),
            (_, Some(b), _) => sql::Arg::Blob(unhex(b.as_str().unwrap_or(""))?),
            (_, _, Some(t)) => match String::from_utf8(unhex(t.as_str().unwrap_or(""))?) {
                Ok(s) => sql::Arg::Text(s),
                Err(e) => sql::Arg::Blob(e.into_bytes()),
            },
            _ => anyhow::bail!("unknown value {v}"),
        },
        Value::Array(_) => anyhow::bail!("unknown value {v}"),
    })
}

fn returns_rows(stmt: &str) -> bool {
    let w = stmt.trim_start().split(|c: char| !c.is_ascii_alphabetic()).next().unwrap_or("").to_ascii_uppercase();
    matches!(w.as_str(), "SELECT" | "WITH" | "PRAGMA" | "VALUES" | "EXPLAIN")
}

/// `{"sql": "...", "params": [...]}` per line in, `{"cols", "rows", "rowcount", "lastrowid"}` or
/// `{"error"}` per line out. Integers are JSON numbers, floats `{"f": x}`, blobs `{"b": hex}`.
pub async fn bridge(pool: &DbPool) -> anyhow::Result<()> {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let reply = match one(pool, &line).await {
            Ok(v) => v,
            Err(e) => json!({ "error": e.to_string() }),
        };
        writeln!(out, "{reply}")?;
        out.flush()?;
    }
    Ok(())
}

async fn one(pool: &DbPool, line: &str) -> anyhow::Result<Value> {
    let req: Value = serde_json::from_str(line)?;
    let stmt = req["sql"].as_str().ok_or_else(|| anyhow::anyhow!("no sql"))?;
    let mut q = sql::query(stmt);
    for p in req["params"].as_array().cloned().unwrap_or_default() {
        q = q.bind(json_arg(&p)?);
    }
    if returns_rows(stmt) {
        let rows = q.fetch_all(pool).await?;
        let cols: Vec<String> = rows.first().map(|r| r.column_names().to_vec()).unwrap_or_default();
        let data: Vec<Value> = rows.iter().map(|r| Value::Array(r.values().iter().map(val_json).collect())).collect();
        Ok(json!({ "cols": cols, "rows": data, "rowcount": -1, "lastrowid": Value::Null }))
    } else {
        let d = q.execute(pool).await?;
        Ok(json!({ "cols": [], "rows": [], "rowcount": d.rows_affected(), "lastrowid": d.last_insert_rowid() }))
    }
}

/// The id the next insert of `table` would get, minus one (SQLite's `sqlite_sequence.seq`).
async fn backend_seq(pool: &DbPool, table: &str) -> anyhow::Result<i64> {
    Ok(match pool.backend() {
        Backend::Sqlite => sql::query_as::<(i64,)>("SELECT seq FROM sqlite_sequence WHERE name = ?")
            .bind(table)
            .fetch_optional(pool)
            .await
            .unwrap_or(None)
            .map_or(0, |r| r.0),
        Backend::Postgres => sql::query_as::<(Option<i64>,)>(&format!(
            "SELECT pg_sequence_last_value(CAST(pg_get_serial_sequence('\"{table}\"', 'id') AS regclass))"
        ))
        .fetch_optional(pool)
        .await?
        .and_then(|r| r.0)
        .unwrap_or(0),
        Backend::MySql => sql::query_as::<(Option<i64>,)>(
            "SELECT CAST(auto_increment AS SIGNED) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?",
        )
        .bind(table)
        .fetch_optional(pool)
        .await?
        .and_then(|r| r.0)
        .map_or(0, |n| n - 1),
    })
}

async fn sqlite_tables(file: &DbPool) -> anyhow::Result<Vec<String>> {
    Ok(sql::query_as::<(String,)>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .fetch_all(file)
        .await?
        .into_iter()
        .map(|r| r.0)
        .collect())
}

/// Replace the rows of every table of the SQLite file `file` with the database's rows.
pub async fn pull_sqlite(pool: &DbPool, file: &DbPool) -> anyhow::Result<()> {
    let tables = sqlite_tables(file).await?;
    let mut mine_cols = Vec::new();
    for t in &tables {
        mine_cols.push(super::columns(file, t).await?);
    }
    let mut fc = file.acquire().await?;
    sql::query("BEGIN").execute(&mut fc).await?;
    for (t, mine) in tables.into_iter().zip(mine_cols) {
        let theirs = super::columns(pool, &t).await?;
        if theirs.is_empty() {
            continue;
        }
        let cols: Vec<&String> = mine.iter().map(|c| &c.0).filter(|c| theirs.iter().any(|t| &t.0 == *c)).collect();
        sql::query(&format!("DELETE FROM `{t}`")).execute(&mut fc).await?;
        let names = cols.iter().map(|c| format!("`{c}`")).collect::<Vec<_>>().join(", ");
        let rows = sql::query(&format!("SELECT {names} FROM `{t}`")).fetch_all(pool).await?;
        let one = format!("({})", vec!["?"; cols.len()].join(", "));
        for chunk in rows.chunks(200) {
            let mut q = sql::query(&format!("INSERT INTO `{t}` ({names}) VALUES {}", vec![one.clone(); chunk.len()].join(", ")));
            for r in chunk {
                for v in r.values() {
                    q = q.bind(arg(v.clone()));
                }
            }
            q.execute(&mut fc).await?;
        }
        if theirs.iter().any(|c| c.0 == "id") {
            let seq = backend_seq(pool, &t).await?;
            sql::query("DELETE FROM sqlite_sequence WHERE name = ?").bind(t.as_str()).execute(&mut fc).await.ok();
            if seq > 0 {
                sql::query("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)").bind(t.as_str()).bind(seq).execute(&mut fc).await.ok();
            }
        }
    }
    sql::query("COMMIT").execute(&mut fc).await?;
    Ok(())
}

fn arg(v: Val) -> sql::Arg {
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

fn key(v: &Val) -> String {
    format!("{v:?}")
}

/// Write the rows of the SQLite file `file` that differ from the database into the database
/// (inserted, changed and deleted rows by id; a table without `id` is replaced when it differs).
pub async fn push_sqlite(file: &DbPool, pool: &DbPool) -> anyhow::Result<usize> {
    let mut conn = pool.acquire().await?;
    let mut changed = 0;
    for t in sqlite_tables(file).await? {
        let theirs = super::columns(&mut conn, &t).await?;
        if theirs.is_empty() {
            continue;
        }
        let mine = super::columns(file, &t).await?;
        let cols: Vec<(String, String)> = theirs.iter().filter(|c| mine.iter().any(|m| m.0 == c.0)).cloned().collect();
        let names = cols.iter().map(|c| format!("`{}`", c.0)).collect::<Vec<_>>().join(", ");
        let id_at = cols.iter().position(|c| c.0 == "id");
        let conv = |r: &sql::Row| -> anyhow::Result<Vec<Val>> {
            let id = id_at.map(|i| key(&r.values()[i])).unwrap_or_default();
            cols.iter()
                .enumerate()
                .map(|(i, (c, decl))| super::copy::convert(decl, r.values()[i].clone(), &t, c, &id))
                .collect()
        };
        let new_rows: Vec<Vec<Val>> =
            sql::query(&format!("SELECT {names} FROM `{t}`")).fetch_all(file).await?.iter().map(conv).collect::<anyhow::Result<_>>()?;
        let old_rows: Vec<Vec<Val>> =
            sql::query(&format!("SELECT {names} FROM `{t}`")).fetch_all(&mut conn).await?.iter().map(|r| r.values().to_vec()).collect();
        let insert = |row: &Vec<Val>| {
            let mut q = sql::query(&format!("INSERT INTO `{t}` ({names}) VALUES ({})", vec!["?"; cols.len()].join(", ")));
            for v in row {
                q = q.bind(arg(v.clone()));
            }
            q
        };
        match id_at {
            Some(ix) => {
                let old: HashMap<String, &Vec<Val>> = old_rows.iter().map(|r| (key(&r[ix]), r)).collect();
                let new: HashMap<String, &Vec<Val>> = new_rows.iter().map(|r| (key(&r[ix]), r)).collect();
                for (k, r) in &old {
                    if !new.contains_key(k) {
                        sql::query(&format!("DELETE FROM `{t}` WHERE id = ?")).bind(arg(r[ix].clone())).execute(&mut conn).await?;
                        changed += 1;
                    }
                }
                for r in &new_rows {
                    match old.get(&key(&r[ix])) {
                        None => {
                            insert(r).execute(&mut conn).await?;
                            changed += 1;
                        }
                        Some(o) if o.iter().map(key).ne(r.iter().map(key)) => {
                            let set = cols.iter().map(|c| format!("`{}` = ?", c.0)).collect::<Vec<_>>().join(", ");
                            let mut q = sql::query(&format!("UPDATE `{t}` SET {set} WHERE id = ?"));
                            for v in r.iter() {
                                q = q.bind(arg(v.clone()));
                            }
                            q.bind(arg(r[ix].clone())).execute(&mut conn).await?;
                            changed += 1;
                        }
                        Some(_) => {}
                    }
                }
                let seq = backend_seq(file, &t).await?.max(backend_seq(pool, &t).await?);
                super::copy::set_next_id(&mut conn, pool.backend(), &t, seq).await?;
            }
            None => {
                let mut a: Vec<String> = old_rows.iter().map(|r| format!("{r:?}")).collect();
                let mut b: Vec<String> = new_rows.iter().map(|r| format!("{r:?}")).collect();
                a.sort();
                b.sort();
                if a != b {
                    sql::query(&format!("DELETE FROM `{t}`")).execute(&mut conn).await?;
                    for r in &new_rows {
                        insert(r).execute(&mut conn).await?;
                    }
                    changed += 1;
                }
            }
        }
    }
    Ok(changed)
}
