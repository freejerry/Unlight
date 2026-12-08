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
pub mod marshal;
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

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::SqlitePool;
use std::str::FromStr;

pub async fn connect(path: &str) -> anyhow::Result<SqlitePool> {
    connect_with(path, 4).await
}

/// The servers: one connection, as Sequel keeps on the single reactor
/// thread, so that `DB.transaction` covers every statement of its block.
pub async fn connect_server(path: &str) -> anyhow::Result<SqlitePool> {
    connect_with(path, 1).await
}

async fn connect_with(path: &str, max: u32) -> anyhow::Result<SqlitePool> {
    let opts = SqliteConnectOptions::from_str(&format!("sqlite://{path}"))?
        // The SQLite adapter creates a missing database file.
        .create_if_missing(true)
        // Sequel 4.49 sqlite adapter: `db.busy_timeout(opts.fetch(:timeout, 5000))`, and DB.connect gives no :timeout.
        .busy_timeout(std::time::Duration::from_millis(5000))
        // Sequel's SQLite adapter turns this on for every connection: LIKE is case sensitive.
        .pragma("case_sensitive_like", "1");
    Ok(SqlitePoolOptions::new()
        .max_connections(max)
        // Sequel keeps its connection for the life of the process: none is closed for its age
        // (which would end an open transaction) or for being idle.
        .max_lifetime(None)
        .idle_timeout(None)
        .before_acquire(|_, _| Box::pin(async {
            trap_check().await;
            Ok(true)
        }))
        .after_connect(|_, _| Box::pin(async {
            trap_check().await;
            Ok(())
        }))
        .connect_with(opts)
        .await?)
}

/// Set while `Signal.trap(:TERM){exit_server}` runs.
static IN_TRAP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn set_in_trap(on: bool) {
    IN_TRAP.store(on, std::sync::atomic::Ordering::SeqCst);
}

/// Set once a database use inside the trap raised.
static TRAP_RAISED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// True after `ThreadError` left `exit_server`: the exception is on its way out of `EM.run`.
pub fn trap_raised() -> bool {
    TRAP_RAISED.load(std::sync::atomic::Ordering::SeqCst)
}

/// Sequel's connection pool takes a Mutex, which Ruby (2.0 and later) refuses in a trap handler:
/// `ThreadError: can't be called from trap context` is raised at the first database use inside
/// `exit_server` and leaves the trap (the rest of `exit_server` does not run). The exception then
/// leaves `EM.run`, whose teardown unbinds every open connection outside the trap (there the
/// database works again), writes nothing more to the sockets, and the process ends.
async fn trap_check() {
    if IN_TRAP.load(std::sync::atomic::Ordering::SeqCst) {
        if !TRAP_RAISED.swap(true, std::sync::atomic::Ordering::SeqCst) {
            tracing::error!("ThreadError: can't be called from trap context");
        }
        TRAP_NOTIFY.notify_waiters();
        // The code that used the database is abandoned here (`trap_raised_wait` callers drop it).
        std::future::pending::<()>().await;
    }
}

static TRAP_NOTIFY: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// Resolves once a database use inside the trap raised.
pub async fn trap_raised_wait() {
    loop {
        let n = TRAP_NOTIFY.notified();
        if trap_raised() {
            return;
        }
        n.await;
    }
}

/// `DB.transaction do ... end`: `BEGIN` now; `transaction_end` commits
/// (also on a `return` out of the block, as Sequel 4 does) or rolls back on
/// an exception. Only on a one-connection pool (the servers), where every
/// statement of the block runs on the connection that began it; elsewhere
/// the block runs without one.
pub async fn transaction_begin(pool: &SqlitePool) -> anyhow::Result<bool> {
    if pool.options().get_max_connections() != 1 {
        return Ok(false);
    }
    sqlx::query("BEGIN").execute(pool).await?;
    Ok(true)
}

pub async fn transaction_end<T>(pool: &SqlitePool, began: bool, r: anyhow::Result<T>) -> anyhow::Result<T> {
    if began {
        if r.is_ok() {
            // A failed COMMIT: Sequel rolls the transaction back, then raises.
            if let Err(e) = sqlx::query("COMMIT").execute(pool).await {
                let _ = sqlx::query("ROLLBACK").execute(pool).await;
                return Err(e.into());
            }
        } else {
            // Sequel ignores an error of the ROLLBACK itself and raises the block's.
            let _ = sqlx::query("ROLLBACK").execute(pool).await;
        }
    }
    r
}

/// `require_one` for paths that return `sqlx::Result`.
pub fn require_one_sqlx(n: u64, what: &str) -> sqlx::Result<()> {
    require_one(n, what).map_err(|e| sqlx::Error::Protocol(e.to_string()))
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
pub async fn exec_one<'q>(pool: &SqlitePool, q: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>, what: &str) -> anyhow::Result<()> {
    let n = q.execute(pool).await?.rows_affected();
    if n != 1 {
        let verb = if what == "delete" { "Deleted" } else { "Updated" };
        anyhow::bail!("Attempt to {what} object did not result in a single row modification (Rows {verb}: {n})");
    }
    Ok(())
}

/// Create the original schema (as dumped from a database the Ruby models
/// built) in an empty database. Used by tests and fresh installs.
pub async fn create_schema(pool: &SqlitePool) -> anyhow::Result<()> {
    let sql = include_str!("../../../../fixtures/schema.sql");
    sqlx::raw_sql(sql).execute(pool).await?;
    Ok(())
}

/// Every `src/model/*.rb` file in the load order of `unlight.rb` (the files it does not
/// load come last): the table `create_table` builds from `set_schema`, and the columns the
/// model adds with `DB.alter_table` when they are missing.
pub static MODEL_MIGRATIONS: std::sync::LazyLock<serde_json::Value> =
    std::sync::LazyLock::new(|| serde_json::from_str(include_str!("../../../../protocol/model_migrations.json")).unwrap());

/// What loading the models does to the database: each model creates its table when it is
/// missing and adds the columns later versions introduced.
pub async fn ensure_models(pool: &SqlitePool) -> anyhow::Result<()> {
    // One connection, so that every statement sees the schema the previous one left.
    let mut conn = pool.acquire().await?;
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
pub async fn ensure_model(conn: &mut sqlx::SqliteConnection, m: &serde_json::Value) -> anyhow::Result<()> {
    let Some(table) = m["table"].as_str() else { return Ok(()) };
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM pragma_table_info(?)").bind(table).fetch_one(&mut *conn).await?;
    if n == 0 {
        for sql in m["create"].as_array().unwrap() {
            sqlx::query(sql.as_str().unwrap()).execute(&mut *conn).await?;
        }
    }
    for a in m["add"].as_array().unwrap() {
        let has: i64 = sqlx::query_scalar("SELECT count(*) FROM pragma_table_info(?) WHERE name = ?")
            .bind(a["table"].as_str().unwrap())
            .bind(a["column"].as_str().unwrap())
            .fetch_one(&mut *conn)
            .await?;
        if has == 0 {
            for sql in a["sql"].as_array().unwrap() {
                sqlx::query(sql.as_str().unwrap()).execute(&mut *conn).await?;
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
/// fetched (`to_application_timestamp`): text goes through
/// `Sequel.string_to_datetime`, an Integer through `Time.at(i).to_s`, a Float
/// through `DateTime.jd(f).to_s`. A value Ruby cannot read raises there, so
/// the whole fetch fails. Use as `#[sqlx(try_from = "DbTime")]` on an
/// `Option<String>` (or decode it directly in a tuple).
pub struct DbTime(pub Option<String>);

impl sqlx::Type<sqlx::Sqlite> for DbTime {
    fn type_info() -> sqlx::sqlite::SqliteTypeInfo {
        <String as sqlx::Type<sqlx::Sqlite>>::type_info()
    }
    fn compatible(_: &sqlx::sqlite::SqliteTypeInfo) -> bool {
        true
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Sqlite> for DbTime {
    fn decode(v: sqlx::sqlite::SqliteValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        use sqlx::{TypeInfo, ValueRef};
        if v.is_null() {
            return Ok(DbTime(None));
        }
        let kind = v.type_info().name().to_string();
        let utc = |t: chrono::NaiveDateTime| t.format("%Y-%m-%d %H:%M:%S+00:00").to_string().trim_start_matches('+').to_string();
        match kind.as_str() {
            "INTEGER" => {
                let i = <i64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
                let t = chrono::DateTime::from_timestamp(i, 0).ok_or("argument out of range")?;
                Ok(DbTime(Some(utc(t.naive_utc()))))
            }
            "REAL" => {
                // chronological JD 2440588 is 1970-01-01; `to_s` drops the fraction of a second
                let f = <f64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
                let secs = ((f - 2440588.0) * 86400.0).floor() as i64;
                let t = chrono::DateTime::from_timestamp(secs, 0).ok_or("invalid date")?;
                Ok(DbTime(Some(utc(t.naive_utc()))))
            }
            _ => {
                let s = <String as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
                match crate::time::parse(&s) {
                    Some(_) => Ok(DbTime(Some(s))),
                    None => Err(format!("Sequel::InvalidValue: invalid datetime {s:?}").into()),
                }
            }
        }
    }
}

impl From<DbTime> for Option<String> {
    fn from(r: DbTime) -> Self {
        r.0
    }
}

/// A text column that may hold invalid UTF-8 (stored from a client string), read into a `String`
/// with `unlight_protocol::rawstr`. Use as `#[sqlx(try_from = "RawText")]` on an `Option<String>`.
pub struct RawText(pub Option<String>);

impl sqlx::Type<sqlx::Sqlite> for RawText {
    fn type_info() -> sqlx::sqlite::SqliteTypeInfo {
        <String as sqlx::Type<sqlx::Sqlite>>::type_info()
    }
    fn compatible(_: &sqlx::sqlite::SqliteTypeInfo) -> bool {
        true
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Sqlite> for RawText {
    fn decode(v: sqlx::sqlite::SqliteValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        if sqlx::ValueRef::is_null(&v) {
            return Ok(RawText(None));
        }
        let b = <&[u8] as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
        Ok(RawText(Some(unlight_protocol::rawstr::encode(b))))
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

impl sqlx::Type<sqlx::Sqlite> for BigInt {
    fn type_info() -> sqlx::sqlite::SqliteTypeInfo {
        <i64 as sqlx::Type<sqlx::Sqlite>>::type_info()
    }
    fn compatible(t: &sqlx::sqlite::SqliteTypeInfo) -> bool {
        <i64 as sqlx::Type<sqlx::Sqlite>>::compatible(t) || <f64 as sqlx::Type<sqlx::Sqlite>>::compatible(t)
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Sqlite> for BigInt {
    fn decode(v: sqlx::sqlite::SqliteValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        use sqlx::{TypeInfo, ValueRef};
        if v.is_null() {
            return Ok(BigInt(None));
        }
        if v.type_info().name() == "REAL" {
            let f = <f64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
            return Ok(BigInt(Some(f as i128)));
        }
        Ok(BigInt(Some(<i64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)? as i128)))
    }
}

impl From<BigInt> for Option<i128> {
    fn from(r: BigInt) -> Self {
        r.0
    }
}

/// Binds an Integer Sequel writes: past 64 bits its literal becomes a REAL in SQLite.
pub fn big_bind(v: Option<i128>) -> BigVal {
    match v {
        None => BigVal::I(None),
        Some(x) => match i64::try_from(x) {
            Ok(i) => BigVal::I(Some(i)),
            Err(_) => BigVal::F(x as f64),
        },
    }
}

pub enum BigVal {
    I(Option<i64>),
    F(f64),
}

/// `Avatar#save_changes` validates `uniqueness_of :name`, writing the name read from the database
/// (tagged UTF-8) into the SQL; the sqlite3 adapter's quote raises on invalid UTF-8.
pub fn avatar_name_check(name: Option<&str>) -> sqlx::Result<()> {
    if let Some(n) = name {
        if std::str::from_utf8(&raw(n)).is_err() {
            return Err(sqlx::Error::Protocol("invalid byte sequence in UTF-8".into()));
        }
    }
    Ok(())
}

/// `Avatar#save_changes` runs `validates { uniqueness_of :name }`: the UTF-8
/// check of the quoted name, then `where(name:)`: no row, or only this row, passes.
pub async fn avatar_validate(pool: &sqlx::SqlitePool, id: i64, name: Option<&str>) -> sqlx::Result<()> {
    avatar_name_check(name)?;
    let Some(name) = name else { return Ok(()) };
    let ids: Vec<i64> =
        sqlx::query_scalar("SELECT id FROM avatars WHERE name = CAST(? AS TEXT) LIMIT 2").bind(raw(name)).fetch_all(pool).await?;
    let ok = match ids.len() {
        0 => true,
        1 => ids[0] == id,
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(sqlx::Error::Protocol("name is already taken".into()))
    }
}

/// A string read from the database is tagged UTF-8 in Ruby: Sequel's literal
/// (`gsub`) of one that holds invalid bytes raises. Call this where the
/// original first writes such a value into a query.
pub fn utf8_literal_check(s: &str) -> anyhow::Result<()> {
    if unlight_protocol::rawstr::decode(s.as_bytes()).as_ref() != s.as_bytes() {
        anyhow::bail!("invalid byte sequence in UTF-8");
    }
    Ok(())
}

/// Sequel writes strings into the SQL as literals; SQLite stops reading the
/// statement at a NUL byte and raises `unrecognized token: "'"`. Call this
/// where the original's first query carrying `s` runs.
pub fn sql_literal_check(s: &str) -> sqlx::Result<()> {
    if s.contains('\0') {
        return Err(sqlx::Error::Protocol("unrecognized token: \"'\"".into()));
    }
    Ok(())
}

#[cfg(test)]
mod db_time_tests {
    use super::DbTime;

    /// Ruby 2.7.8 + Sequel 4.49 reading a `datetime` column (TZ=UTC): text it
    /// parses, an Integer as `Time.at`, a Float as `DateTime.jd`; other text raises.
    #[tokio::test]
    async fn fetch_converts_or_fails() {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE t (id integer, at datetime)").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO t VALUES (1, '2026-01-02 03:04:05'), (2, 1700000000), (3, 2440588.5), (4, NULL), (5, 'garbage')")
            .execute(&pool)
            .await
            .unwrap();
        let get = |id: i64| {
            let pool = pool.clone();
            async move {
                sqlx::query_as::<_, (DbTime,)>("SELECT at FROM t WHERE id = ?").bind(id).fetch_one(&pool).await.map(|r| r.0 .0)
            }
        };
        assert_eq!(get(1).await.unwrap().as_deref(), Some("2026-01-02 03:04:05"));
        let two = get(2).await.unwrap().unwrap();
        assert_eq!(crate::time::parse(&two).unwrap().to_string(), "2023-11-14 22:13:20");
        let three = get(3).await.unwrap().unwrap();
        assert_eq!(crate::time::parse(&three).unwrap().to_string(), "1970-01-01 12:00:00");
        assert_eq!(get(4).await.unwrap(), None);
        assert!(get(5).await.is_err());
        // the whole fetch fails, as `Model.all` raises
        assert!(sqlx::query_as::<_, (DbTime,)>("SELECT at FROM t ORDER BY id").fetch_all(&pool).await.is_err());
    }
}
