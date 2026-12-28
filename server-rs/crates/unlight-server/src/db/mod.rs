//! Access to the original SQLite database (`app/server/data/game_dev2.db`).

pub mod achievement;
pub mod ev_chain;
pub mod cache;
pub mod card_cache;
pub mod avatar;
pub mod combine;
pub mod dialogue;
pub mod duel_load;
pub mod live_avatar;
pub mod live_avatar_duel;
pub mod live_avatar_items;
pub mod live_avatar_money;
pub mod live_avatar_parts;
pub mod live_avatar_profound;
pub mod live_avatar_quest;
pub mod rmarshal;
pub mod match_log;
pub mod model;
pub mod model_cache;
pub mod player;
pub mod profound;
pub mod regist;
pub mod scenario;
pub mod ranking;
pub mod ranking_update;
pub mod social;
pub mod watch_duel;
pub mod sql;
pub mod dialect;
pub mod copy;
pub mod mirror;
pub use sql::DbPool;

use crate::db::sql::{Backend, Executor, Val};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::str::FromStr;

/// `--db`: a SQLite file path, or `sqlite://`, `mysql://`, `postgres://` or `supabase://` URL.
pub async fn connect(path: &str) -> anyhow::Result<DbPool> {
    connect_with(path, 4).await
}

/// The servers: one connection, as Sequel keeps on the single reactor
/// thread, so that `DB.transaction` covers every statement of its block.
pub async fn connect_server(path: &str) -> anyhow::Result<DbPool> {
    connect_with(path, 1).await
}

/// A new, empty database for a test: the SQLite `path` (a file or `:memory:`), or, when
/// `UNLIGHT_TEST_DB` names a MySQL / PostgreSQL server URL, a database made on it for this call.
pub async fn fresh_db(path: &str, max: u32) -> anyhow::Result<DbPool> {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let Ok(base) = std::env::var("UNLIGHT_TEST_DB") else { return connect_with(path, max).await };
    if base.is_empty() || sql::DbUrl::parse(&base).backend == Backend::Sqlite {
        return connect_with(path, max).await;
    }
    let name = format!("ul_t_{}_{}_{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::SeqCst), rand::random::<u32>());
    let admin = connect_with(&base, 1).await?;
    sql::query(&format!("CREATE DATABASE {name}")).execute(&admin).await?;
    admin.close().await;
    // the same URL with the new database as its path
    let (head, tail) = match base.find('?') {
        Some(q) => (&base[..q], &base[q..]),
        None => (base.as_str(), ""),
    };
    let scheme_end = head.find("://").map_or(0, |i| i + 3);
    let path_start = head[scheme_end..].find('/').map_or(head.len(), |i| scheme_end + i);
    connect_with(&format!("{}/{name}{tail}", &head[..path_start]), max).await
}

pub async fn connect_with(path: &str, max: u32) -> anyhow::Result<DbPool> {
    let u = sql::DbUrl::parse(path);
    if u.backend != Backend::Sqlite {
        return sql::connect_url(&u, max).await;
    }
    let path = u.url.as_str();
    if path == ":memory:" || path == "sqlite::memory:" {
        return Ok(DbPool::from_sqlite(
            SqlitePoolOptions::new()
                .max_connections(max)
                .max_lifetime(None)
                .idle_timeout(None)
                .connect_with(SqliteConnectOptions::from_str("sqlite::memory:")?.pragma("case_sensitive_like", "1"))
                .await?,
        ));
    }
    let opts = SqliteConnectOptions::from_str(&format!("sqlite://{path}"))?
        // The SQLite adapter creates a missing database file.
        .create_if_missing(true)
        // Sequel 4.49 sqlite adapter: `db.busy_timeout(opts.fetch(:timeout, 5000))`, and DB.connect gives no :timeout.
        .busy_timeout(std::time::Duration::from_millis(5000))
        // Sequel's SQLite adapter turns this on for every connection: LIKE is case sensitive.
        .pragma("case_sensitive_like", "1");
    Ok(DbPool::from_sqlite(
        SqlitePoolOptions::new()
            .max_connections(max)
            // Sequel keeps its connection for the life of the process: none is closed for its age
            // (which would end an open transaction) or for being idle.
            .max_lifetime(None)
            .idle_timeout(None)
            .connect_with(opts)
            .await?,
    ))
}

/// `DB.transaction do ... end`: `BEGIN` now; `transaction_end` commits
/// (also on a `return` out of the block, as Sequel 4 does) or rolls back on
/// an exception. Only on a one-connection pool (the servers), where every
/// statement of the block runs on the connection that began it; elsewhere
/// the block runs without one.
pub async fn transaction_begin(pool: &DbPool) -> anyhow::Result<bool> {
    if pool.options().get_max_connections() != 1 || pool.in_quest_transaction() {
        return Ok(false);
    }
    crate::db::sql::query("BEGIN").execute(pool).await?;
    Ok(true)
}

pub async fn transaction_end<T>(pool: &DbPool, began: bool, r: anyhow::Result<T>) -> anyhow::Result<T> {
    if began {
        if r.is_ok() {
            // A failed COMMIT: Sequel rolls the transaction back, then raises.
            if let Err(e) = crate::db::sql::query("COMMIT").execute(pool).await {
                let _ = crate::db::sql::query("ROLLBACK").execute(pool).await;
                return Err(e.into());
            }
        } else {
            // Sequel ignores an error of the ROLLBACK itself and raises the block's.
            let _ = crate::db::sql::query("ROLLBACK").execute(pool).await;
        }
    }
    r
}

/// `require_one` for paths that return `crate::db::sql::Result`.
pub fn require_one_sqlx(n: u64, what: &str) -> crate::db::sql::Result<()> {
    require_one(n, what).map_err(|e| crate::db::sql::Error::Protocol(e.to_string()))
}

/// `require_modification` on a statement already run: `n` rows changed.
pub fn require_one(n: u64, what: &str) -> anyhow::Result<()> {
    if n != 1 {
        let verb = if what == "delete" { "Deleted" } else { "Updated" };
        anyhow::bail!("Attempt to {what} object did not result in a single row modification (Rows {verb}: {n})");
    }
    Ok(())
}

/// Sequel's `require_modification` (true on SQLite): a model `save` / `destroy` whose UPDATE
/// or DELETE changed no row raises `Sequel::NoExistingObject`.
pub async fn exec_one(pool: &DbPool, q: crate::db::sql::Query, what: &str) -> anyhow::Result<()> {
    let n = q.execute(pool).await?.rows_affected();
    if n != 1 {
        let verb = if what == "delete" { "Deleted" } else { "Updated" };
        anyhow::bail!("Attempt to {what} object did not result in a single row modification (Rows {verb}: {n})");
    }
    Ok(())
}

/// Create the original schema (as dumped from a database the Ruby models
/// built) in an empty database. Used by tests and fresh installs.
pub async fn create_schema(pool: &DbPool) -> anyhow::Result<()> {
    let sql = include_str!("../../../../fixtures/schema.sql");
    crate::db::sql::raw_sql(sql).execute(pool).await?;
    pool.schema_changed();
    Ok(())
}

/// The columns of `table` with their SQLite declared types (`PRAGMA table_info`): on MySQL and
/// PostgreSQL the declared type is the column comment the DDL translation stored.
pub async fn columns<'e, E: Executor<'e>>(e: E, table: &str) -> crate::db::sql::Result<Vec<(String, String)>> {
    let t = e.target();
    let sql = match t.backend() {
        Backend::Sqlite => "SELECT name, type FROM pragma_table_info(?)",
        Backend::Postgres => {
            "SELECT CAST(a.attname AS TEXT), CAST(COALESCE(col_description(a.attrelid, a.attnum), format_type(a.atttypid, a.atttypmod)) AS TEXT) \
             FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid \
             WHERE c.relname = ? AND c.relnamespace = current_schema()::regnamespace AND a.attnum > 0 AND NOT a.attisdropped \
             ORDER BY a.attnum"
        }
        Backend::MySql => {
            "SELECT CAST(column_name AS CHAR), CAST(COALESCE(NULLIF(column_comment, ''), column_type) AS CHAR) \
             FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position"
        }
    };
    crate::db::sql::query_as(sql).bind(table).fetch_all(t).await
}

/// The column names of every table (relation) of the database, by table name.
pub async fn all_columns<'e, E: Executor<'e>>(e: E) -> crate::db::sql::Result<std::collections::HashMap<String, Vec<String>>> {
    let t = e.target();
    let sql = match t.backend() {
        Backend::Sqlite => "SELECT m.name, p.name FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type IN ('table', 'view')",
        Backend::Postgres => {
            "SELECT CAST(c.relname AS TEXT), CAST(a.attname AS TEXT) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid \
             WHERE c.relnamespace = current_schema()::regnamespace AND a.attnum > 0 AND NOT a.attisdropped"
        }
        Backend::MySql => {
            "SELECT CAST(table_name AS CHAR), CAST(column_name AS CHAR) FROM information_schema.columns WHERE table_schema = DATABASE()"
        }
    };
    let rows: Vec<(String, String)> = crate::db::sql::query_as(sql).fetch_all(t).await?;
    let mut out: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for (table, col) in rows {
        out.entry(table).or_default().push(col);
    }
    Ok(out)
}

/// Whether `ensure_models` would find every loaded model's table and added column present
/// (and so run no statement), judged from `all_columns`.
fn models_complete(cols: &std::collections::HashMap<String, Vec<String>>) -> bool {
    MODEL_MIGRATIONS.as_array().unwrap().iter().filter(|m| m["loaded"] == true).all(|m| {
        let Some(table) = m["table"].as_str() else { return true };
        cols.get(table).is_some_and(|c| !c.is_empty())
            && m["add"].as_array().unwrap().iter().all(|a| {
                cols.get(a["table"].as_str().unwrap()).is_some_and(|c| c.iter().any(|n| n == a["column"].as_str().unwrap()))
            })
    })
}

/// `table_exists?`.
pub async fn table_exists<'e, E: Executor<'e>>(e: E, table: &str) -> crate::db::sql::Result<bool> {
    Ok(!columns(e, table).await?.is_empty())
}

/// Every `src/model/*.rb` file in the load order of `unlight.rb` (the files it does not
/// load come last): the table `create_table` builds from `set_schema`, and the columns the
/// model adds with `DB.alter_table` when they are missing.
pub static MODEL_MIGRATIONS: std::sync::LazyLock<serde_json::Value> =
    std::sync::LazyLock::new(|| serde_json::from_str(include_str!("../../../../protocol/model_migrations.json")).unwrap());

/// What loading the models does to the database: each model creates its table when it is
/// missing and adds the columns later versions introduced.
pub async fn ensure_models(pool: &DbPool) -> anyhow::Result<()> {
    // One connection, so that every statement sees the schema the previous one left.
    let mut conn = pool.acquire().await?;
    // Usually every table and column is already there and loading the models changes nothing:
    // one catalogue read tells so, instead of one `columns` query per check (each a database
    // round trip, which adds up to many seconds when the database is in another region).
    if models_complete(&all_columns(&mut conn).await?) {
        return Ok(());
    }
    for m in MODEL_MIGRATIONS.as_array().unwrap() {
        if m["loaded"] == true {
            // `create_table unless table_exists?` and the `alter_table` adds, each statement on its
            // own (no transaction), one model file after another, as each Ruby process runs them.
            ensure_model(&mut conn, m).await?;
        }
    }
    Ok(())
}

/// The table part of loading one model file (an entry of `MODEL_MIGRATIONS`).
pub async fn ensure_model(conn: &mut crate::db::sql::Conn, m: &serde_json::Value) -> anyhow::Result<()> {
    let Some(table) = m["table"].as_str() else { return Ok(()) };
    let n = columns(&mut *conn, table).await?.len();
    if n == 0 {
        for sql in m["create"].as_array().unwrap() {
            crate::db::sql::query(sql.as_str().unwrap()).execute(&mut *conn).await?;
        }
    }
    for a in m["add"].as_array().unwrap() {
        let col = a["column"].as_str().unwrap();
        let has = columns(&mut *conn, a["table"].as_str().unwrap()).await?.iter().any(|(n, _)| n == col);
        if !has {
            for sql in a["sql"].as_array().unwrap() {
                crate::db::sql::query(sql.as_str().unwrap()).execute(&mut *conn).await?;
            }
        }
    }
    Ok(())
}

/// Client text as the bytes Ruby stored (`unlight_protocol::rawstr`); bind it as `CAST(? AS TEXT)`.
pub fn raw(s: &str) -> Vec<u8> {
    unlight_protocol::rawstr::decode(s.as_bytes()).into_owned()
}

/// A Sequel `Boolean` column read the way the sqlite adapter converts it:
/// false for `0` (also `0.0`) and the strings `0 false f no n` (any case),
/// NULL stays NULL, anything else is true. Use as a select expression.
pub fn sequel_bool(col: &str) -> String {
    format!(
        "(CASE WHEN {col} IS NULL THEN NULL WHEN typeof({col}) IN ('integer', 'real') THEN ({col} <> 0) \
         WHEN lower(CAST({col} AS TEXT)) IN ('0', 'false', 'f', 'no', 'n') THEN 0 ELSE 1 END) AS {col}"
    )
}

/// A `datetime` column as Sequel's sqlite adapter converts it when the row is
/// fetched: text that is not a time (or a number) fails the whole fetch. Use as `#[db(try_from = "DbTime")]` on an
/// `Option<String>` (or decode it directly in a tuple).
pub struct DbTime(pub Option<String>);

impl crate::db::sql::Decode for DbTime {
    fn compatible(_: &Val) -> bool {
        true
    }
    fn type_name() -> &'static str {
        "TEXT"
    }
    fn decode(v: &Val) -> Result<Self, crate::db::sql::error::BoxDynError> {
        let s = match v {
            Val::Null => return Ok(DbTime(None)),
            Val::Text(b) => std::str::from_utf8(b)?.to_string(),
            _ => return Err("Sequel::InvalidValue: a datetime stored as a number".into()),
        };
        match crate::time::parse_wide(&s) {
            Some(_) => Ok(DbTime(Some(s))),
            None => Err(format!("Sequel::InvalidValue: invalid datetime {s:?}").into()),
        }
    }
}

/// A loaded `datetime` value as `Model#save` writes it back: Sequel's literal
/// of the Time it was read as.
pub fn time_literal(s: &Option<String>) -> Option<String> {
    s.as_deref().and_then(crate::time::parse_wide).map(|t| crate::time::format_wide(&t))
}


/// The `datetime`/`timestamp` columns of a table, as Sequel's sqlite adapter
/// finds them from the declared column types.
async fn time_cols(pool: &crate::db::sql::DbPool, table: &str) -> crate::db::sql::Result<Vec<String>> {
    static CACHE: std::sync::Mutex<Option<std::collections::HashMap<String, Vec<String>>>> = std::sync::Mutex::new(None);
    if let Some(c) = CACHE.lock().unwrap().as_ref().and_then(|m| m.get(table).cloned()) {
        return Ok(c);
    }
    let rows = columns(pool, table).await?;
    let cols: Vec<String> = rows
        .into_iter()
        .filter(|(_, t)| matches!(t.to_ascii_lowercase().as_str(), "datetime" | "timestamp"))
        .map(|(n, _)| n)
        .collect();
    CACHE.lock().unwrap().get_or_insert_with(Default::default).insert(table.to_string(), cols.clone());
    Ok(cols)
}

/// A Ruby whole-row load (`Model[...]`, `.all`, `refresh`, an association)
/// converts every datetime column of every row it returns, and one it cannot
/// read fails the load. For a Rust load that selects only some columns: read
/// the table's datetime columns of the loaded rows (by id).
pub async fn times_ok(pool: &crate::db::sql::DbPool, table: &str, ids: &[i64]) -> crate::db::sql::Result<()> {
    let cols = time_cols(pool, table).await?;
    if cols.is_empty() {
        return Ok(());
    }
    for chunk in ids.chunks(500) {
        let list = chunk.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let sql = format!("SELECT {} FROM {table} WHERE id IN ({list})", cols.join(", "));
        for r in crate::db::sql::query(&sql).fetch_all(pool).await? {
            for i in 0..cols.len() {
                r.try_get::<DbTime, usize>(i)?;
            }
        }
    }
    Ok(())
}

impl From<DbTime> for Option<String> {
    fn from(r: DbTime) -> Self {
        r.0
    }
}

/// A text column that may hold invalid UTF-8 (stored from a client string), read into a `String`
/// with `unlight_protocol::rawstr`. Use as `#[db(try_from = "RawText")]` on an `Option<String>`.
pub struct RawText(pub Option<String>);

impl crate::db::sql::Decode for RawText {
    fn compatible(_: &Val) -> bool {
        true
    }
    fn type_name() -> &'static str {
        "TEXT"
    }
    fn decode(v: &Val) -> Result<Self, crate::db::sql::error::BoxDynError> {
        if v.is_null() {
            return Ok(RawText(None));
        }
        let b = <Vec<u8> as crate::db::sql::Decode>::decode(v)?;
        Ok(RawText(Some(unlight_protocol::rawstr::encode(&b))))
    }
}

impl From<RawText> for Option<String> {
    fn from(r: RawText) -> Self {
        r.0
    }
}

/// An Integer column that may hold a Bignum Sequel wrote (SQLite stores a
/// literal past 64 bits as REAL; Sequel reads it back as `Integer`).
pub struct BigInt(pub Option<i128>);

impl crate::db::sql::Decode for BigInt {
    // Any storage class: TEXT and BLOB cells read with `to_i`.
    fn compatible(_: &Val) -> bool {
        true
    }
    fn type_name() -> &'static str {
        "INTEGER"
    }
    fn decode(v: &Val) -> Result<Self, crate::db::sql::error::BoxDynError> {
        Ok(BigInt(match v {
            Val::Null => None,
            Val::Real(f) => Some(*f as i128),
            Val::Text(b) | Val::Blob(b) => {
                let n = crate::db::achievement::ruby_to_big(b);
                let lim = num_bigint::BigInt::from(i128::MAX);
                Some(if n > lim { i128::MAX } else if n < -lim { -i128::MAX } else { i128::try_from(n).unwrap_or(0) })
            }
            Val::Int(i) => Some(*i as i128),
        }))
    }
}

impl From<BigInt> for Option<i128> {
    fn from(r: BigInt) -> Self {
        r.0
    }
}

/// Binds an Integer column's value (64 bits; larger values are clamped).
pub fn big_bind(v: Option<i128>) -> Option<i64> {
    v.map(|x| x.clamp(i64::MIN as i128, i64::MAX as i128) as i64)
}

/// An Integer column read as Ruby does, unbounded: Sequel wrote a Bignum
/// past 64 bits as a literal SQLite keeps as REAL, which reads back as the
/// Float's exact Integer (Infinity raises FloatDomainError).
pub struct DbBig(pub Option<num_bigint::BigInt>);

impl crate::db::sql::Decode for DbBig {
    // Any storage class: TEXT and BLOB cells read with `to_i`.
    fn compatible(_: &Val) -> bool {
        true
    }
    fn type_name() -> &'static str {
        "INTEGER"
    }
    fn decode(v: &Val) -> Result<Self, crate::db::sql::error::BoxDynError> {
        match v {
            Val::Null => Ok(DbBig(None)),
            Val::Real(f) => match crate::rtime::float_to_i(*f) {
                Some(i) => Ok(DbBig(Some(i))),
                None => Err(if f.is_nan() { "NaN" } else if *f > 0.0 { "Infinity" } else { "-Infinity" }.into()),
            },
            // Sequel's sqlite adapter reads a String cell of an integer column with `to_i`.
            Val::Text(b) | Val::Blob(b) => Ok(DbBig(Some(crate::db::achievement::ruby_to_big(b)))),
            Val::Int(i) => Ok(DbBig(Some((*i).into()))),
        }
    }
}

impl From<DbBig> for Option<num_bigint::BigInt> {
    fn from(r: DbBig) -> Self {
        r.0
    }
}

/// Binds an Integer column's value (64 bits; larger values are clamped).
pub fn bind_big(q: crate::db::sql::Query, v: Option<&num_bigint::BigInt>) -> crate::db::sql::Query {
    use num_traits::{Signed, ToPrimitive};
    q.bind(v.map(|x| x.to_i64().unwrap_or(if x.is_negative() { i64::MIN } else { i64::MAX })))
}

/// `Avatar#save_changes` runs `validates { uniqueness_of :name }`:
/// `where(name:)` finds no row, or only this row.
pub async fn avatar_validate(pool: &crate::db::sql::DbPool, id: i64, name: Option<&str>) -> crate::db::sql::Result<()> {
    let Some(name) = name else { return Ok(()) };
    let ids: Vec<i64> =
        crate::db::sql::query_scalar("SELECT id FROM avatars WHERE name = CAST(? AS TEXT) LIMIT 2").bind(raw(name)).fetch_all(pool).await?;
    let ok = match ids.len() {
        0 => true,
        1 => ids[0] == id,
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(crate::db::sql::Error::Protocol("name is already taken".into()))
    }
}

#[cfg(test)]
mod db_time_tests {
    use super::DbTime;

    /// Ruby 2.7.8 + Sequel 4.49 reading a `datetime` column (TZ=UTC): text it
    /// parses, an Integer as `Time.at`, a Float as `DateTime.jd`; other text raises.
    #[tokio::test]
    async fn fetch_converts_or_fails() {
        let pool = crate::db::connect_with(":memory:", 1).await.unwrap();
        crate::db::sql::query("CREATE TABLE t (id integer, at datetime)").execute(&pool).await.unwrap();
        crate::db::sql::query("INSERT INTO t VALUES (1, '2026-01-02 03:04:05'), (2, 1700000000), (3, 2440588.5), (4, NULL), (5, 'garbage')")
            .execute(&pool)
            .await
            .unwrap();
        let get = |id: i64| {
            let pool = pool.clone();
            async move {
                crate::db::sql::query_as::<(DbTime,)>("SELECT at FROM t WHERE id = ?").bind(id).fetch_one(&pool).await.map(|r| r.0 .0)
            }
        };
        assert_eq!(get(1).await.unwrap().as_deref(), Some("2026-01-02 03:04:05"));
        assert!(get(2).await.is_err());
        assert!(get(3).await.is_err());
        assert_eq!(get(4).await.unwrap(), None);
        assert!(get(5).await.is_err());
        // the whole fetch fails, as `Model.all` raises
        assert!(crate::db::sql::query_as::<(DbTime,)>("SELECT at FROM t ORDER BY id").fetch_all(&pool).await.is_err());
    }

    /// Whole-row loads (cached models, `times_ok`) check every datetime column.
    #[tokio::test]
    async fn whole_row_loads_check_every_datetime_column() {
        let pool = crate::db::connect_with(":memory:", 1).await.unwrap();
        crate::db::sql::query("CREATE TABLE t (id integer, name text, at datetime, updated_at timestamp)").execute(&pool).await.unwrap();
        crate::db::sql::query("INSERT INTO t VALUES (1, 'garbage', '2026-01-02 03:04:05', '1970-01-01 00:00:00'), (2, 'x', 'ok', NULL)").execute(&pool).await.unwrap();
        let one = crate::db::model_cache::select_rows(&pool, "SELECT * FROM t WHERE id = 1").await.unwrap();
        assert_eq!(one[0].value("name"), "garbage");
        assert_eq!(one[0].value("at"), "2026-01-02 03:04:05");
        assert_eq!(crate::time::parse(one[0].value("updated_at").as_str().unwrap()).unwrap().to_naive().unwrap().to_string(), "1970-01-01 00:00:00");
        assert!(crate::db::model_cache::select_rows(&pool, "SELECT * FROM t").await.is_err());
        assert!(super::times_ok(&pool, "t", &[1]).await.is_ok());
        assert!(super::times_ok(&pool, "t", &[1, 2]).await.is_err());
        assert!(super::times_ok(&pool, "t", &[3]).await.is_ok());
    }
}

/// The integer a text compared with an INTEGER column stands for in SQLite (numeric affinity):
/// a well-formed integer or real literal, spaces around it allowed, whose value is a whole number
/// in range. Any other text equals no integer.
pub fn sqlite_integer_key(s: &str) -> Option<i64> {
    let t = s.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c' | '\x0b'));
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    if body.is_empty() || !body.bytes().all(|c| c.is_ascii_digit() || matches!(c, b'.' | b'e' | b'E' | b'+' | b'-')) {
        return None;
    }
    if body.bytes().all(|c| c.is_ascii_digit()) {
        if let Ok(i) = t.parse::<i64>() {
            return Some(i);
        }
    }
    let f: f64 = t.parse().ok()?;
    (f.is_finite() && f.fract() == 0.0 && f >= -9.223372036854776e18 && f < 9.223372036854776e18).then_some(f as i64)
}

#[cfg(test)]
mod integer_key_tests {
    #[test]
    fn like_sqlite() {
        use super::sqlite_integer_key as k;
        assert_eq!(k("12"), Some(12));
        assert_eq!(k(" 12 "), Some(12));
        assert_eq!(k("12.0"), Some(12));
        assert_eq!(k("1.2e1"), Some(12));
        assert_eq!(k("+7"), Some(7));
        assert_eq!(k("12.5"), None);
        assert_eq!(k("12abc"), None);
        assert_eq!(k("inf"), None);
        assert_eq!(k(""), None);
        assert_eq!(k("0x10"), None);
        assert_eq!(k(".12e2"), Some(12));
        assert_eq!(k("12."), Some(12));
    }
}

pub(crate) mod quest_resume;
