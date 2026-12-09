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
        let s = match kind.as_str() {
            "INTEGER" => {
                // `Time.at(i).to_s`: local time with a `%z` offset (seconds of an LMT offset dropped)
                let i = <i64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
                let l = crate::rtime::localtimew(&crate::rtime::RTime::new(num_bigint::BigInt::from(i), "")).ok_or("localtime error")?;
                let off = l.utc_offset;
                let a = off.abs();
                format!("{} {}{:02}{:02}", l.ymd_hms(' '), if off < 0 { '-' } else { '+' }, a / 3600, a % 3600 / 60)
            }
            "REAL" => {
                // `DateTime.jd(f).to_s`: chronological JD (Julian calendar before 1582-10-15), whole seconds
                let f = <f64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
                if !f.is_finite() {
                    return Err("FloatDomainError".into());
                }
                // `jd = f.div(1)`, `fr = f % 1`, then `d_lite_plus(fr)`: whole seconds
                // truncated, nanoseconds rounded (carrying into the second)
                let day = f.floor();
                let fr = f - day;
                let x = fr * 86400.0;
                let mut sod = x.trunc() as i64;
                if ((x - x.trunc()) * 1e9).round() >= 1e9 {
                    sod += 1;
                }
                let jd = <num_bigint::BigInt as num_traits::FromPrimitive>::from_f64(day).ok_or("FloatDomainError")? + sod.div_euclid(86400);
                let sod = sod.rem_euclid(86400);
                let (y, m, d) = jd_to_civil(&jd);
                format!("{}-{m:02}-{d:02}T{:02}:{:02}:{:02}+00:00", crate::rtime::ruby_year(&y), sod / 3600, sod % 3600 / 60, sod % 60)
            }
            _ => <String as sqlx::Decode<sqlx::Sqlite>>::decode(v)?,
        };
        match crate::time::parse_wide(&s) {
            Some(_) => Ok(DbTime(Some(s))),
            None => Err(format!("Sequel::InvalidValue: invalid datetime {s:?}").into()),
        }
    }
}

/// date_core.c's civil date of a chronological JD: `decode_jd` splits off
/// whole `CM_PERIOD`s (`nth`), `c_jd_to_civil` converts the rest (the ITALY
/// reform when `nth` is 0, else proleptic Gregorian after and Julian before),
/// and `encode_year` adds the periods' years back.
fn jd_to_civil(jd: &num_bigint::BigInt) -> (num_bigint::BigInt, i64, i64) {
    use num_integer::Integer;
    use num_traits::{Signed, ToPrimitive, Zero};
    const CM_PERIOD: i64 = 0xfffffff / 71149239 * 71149239;
    const CM_PERIOD_JCY: i64 = CM_PERIOD / 1461 * 4;
    const CM_PERIOD_GCY: i64 = CM_PERIOD / 146097 * 400;
    let (nth, rjd) = jd.div_mod_floor(&num_bigint::BigInt::from(CM_PERIOD));
    let rjd = rjd.to_i64().unwrap_or(0);
    let sg = if nth.is_zero() { 2299161.0 } else if nth.is_negative() { f64::INFINITY } else { f64::NEG_INFINITY };
    let (y, m, d) = c_jd_to_civil(rjd, sg);
    let julian = (rjd as f64) < sg;
    let year = nth * if julian { CM_PERIOD_JCY } else { CM_PERIOD_GCY } + y;
    (year, m, d)
}

/// date_core.c `c_jd_to_civil` (double arithmetic).
fn c_jd_to_civil(jd: i64, sg: f64) -> (i64, i64, i64) {
    let a = if (jd as f64) < sg {
        jd as f64
    } else {
        let x = ((jd as f64 - 1867216.25) / 36524.25).floor();
        jd as f64 + 1.0 + x - (x / 4.0).floor()
    };
    let b = a + 1524.0;
    let c = ((b - 122.1) / 365.25).floor();
    let d = (365.25 * c).floor();
    let e = ((b - d) / 30.6001).floor();
    let dom = b - d - (30.6001 * e).floor();
    let (m, y) = if e <= 13.0 { (e - 1.0, c - 4716.0) } else { (e - 13.0, c - 4715.0) };
    (y as i64, m as i64, dom as i64)
}

/// A loaded `datetime` value as `Model#save` writes it back: Sequel's literal
/// of the Time it was read as.
pub fn time_literal(s: &Option<String>) -> Option<String> {
    s.as_deref().and_then(crate::time::parse_wide).map(|t| crate::time::format_wide(&t))
}


/// The `datetime`/`timestamp` columns of a table, as Sequel's sqlite adapter
/// finds them from the declared column types.
async fn time_cols(pool: &sqlx::SqlitePool, table: &str) -> sqlx::Result<Vec<String>> {
    static CACHE: std::sync::Mutex<Option<std::collections::HashMap<String, Vec<String>>>> = std::sync::Mutex::new(None);
    if let Some(c) = CACHE.lock().unwrap().as_ref().and_then(|m| m.get(table).cloned()) {
        return Ok(c);
    }
    let rows: Vec<(String, String)> = sqlx::query_as(&format!("SELECT name, type FROM pragma_table_info('{table}')")).fetch_all(pool).await?;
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
pub async fn times_ok(pool: &sqlx::SqlitePool, table: &str, ids: &[i64]) -> sqlx::Result<()> {
    let cols = time_cols(pool, table).await?;
    if cols.is_empty() {
        return Ok(());
    }
    use sqlx::Row;
    for chunk in ids.chunks(500) {
        let list = chunk.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let sql = format!("SELECT {} FROM {table} WHERE id IN ({list})", cols.join(", "));
        for r in sqlx::query(&sql).fetch_all(pool).await? {
            for i in 0..cols.len() {
                r.try_get::<DbTime, _>(i)?;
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
    // Any storage class: TEXT and BLOB cells read with `to_i`.
    fn compatible(_: &sqlx::sqlite::SqliteTypeInfo) -> bool {
        true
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
        if matches!(v.type_info().name(), "TEXT" | "BLOB") {
            let b = <&[u8] as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
            let n = crate::db::achievement::ruby_to_big(b);
            let lim = num_bigint::BigInt::from(i128::MAX);
            return Ok(BigInt(Some(if n > lim { i128::MAX } else if n < -lim { -i128::MAX } else { i128::try_from(n).unwrap_or(0) })));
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
            Err(_) => BigVal::F(x.to_string()),
        },
    }
}

pub enum BigVal {
    I(Option<i64>),
    /// The decimal digits, which SQLite converts to a REAL as it does a literal.
    F(String),
}

/// An Integer column read as Ruby does, unbounded: Sequel wrote a Bignum
/// past 64 bits as a literal SQLite keeps as REAL, which reads back as the
/// Float's exact Integer (Infinity raises FloatDomainError).
pub struct DbBig(pub Option<num_bigint::BigInt>);

impl sqlx::Type<sqlx::Sqlite> for DbBig {
    fn type_info() -> sqlx::sqlite::SqliteTypeInfo {
        <i64 as sqlx::Type<sqlx::Sqlite>>::type_info()
    }
    // Any storage class: TEXT and BLOB cells read with `to_i`.
    fn compatible(_: &sqlx::sqlite::SqliteTypeInfo) -> bool {
        true
    }
}

impl<'r> sqlx::Decode<'r, sqlx::Sqlite> for DbBig {
    fn decode(v: sqlx::sqlite::SqliteValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        use sqlx::{TypeInfo, ValueRef};
        if v.is_null() {
            return Ok(DbBig(None));
        }
        if v.type_info().name() == "REAL" {
            let f = <f64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
            return match crate::rtime::float_to_i(f) {
                Some(i) => Ok(DbBig(Some(i))),
                None => Err(if f.is_nan() { "NaN" } else if f > 0.0 { "Infinity" } else { "-Infinity" }.into()),
            };
        }
        // Sequel's sqlite adapter reads a String cell of an integer column with `to_i`.
        if matches!(v.type_info().name(), "TEXT" | "BLOB") {
            let b = <&[u8] as sqlx::Decode<sqlx::Sqlite>>::decode(v)?;
            return Ok(DbBig(Some(crate::db::achievement::ruby_to_big(b))));
        }
        Ok(DbBig(Some(<i64 as sqlx::Decode<sqlx::Sqlite>>::decode(v)?.into())))
    }
}

impl From<DbBig> for Option<num_bigint::BigInt> {
    fn from(r: DbBig) -> Self {
        r.0
    }
}

/// Binds an Integer the way Sequel's literal lands in SQLite: INTEGER within
/// 64 bits, otherwise the REAL SQLite reads from the digits.
pub fn bind_big<'q>(
    q: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>,
    v: Option<&num_bigint::BigInt>,
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>> {
    use num_traits::ToPrimitive;
    match v {
        None => q.bind(None::<i64>),
        Some(x) => match x.to_i64() {
            Some(i) => q.bind(i),
            // Sequel writes the Integer's decimal literal and SQLite turns it into a REAL with
            // its own conversion (Infinity near the top of the double range): the digits bound
            // as TEXT get the same conversion from the integer column's affinity.
            None => q.bind(x.to_string()),
        },
    }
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
        assert_eq!(crate::time::parse(&two).unwrap().to_naive().unwrap().to_string(), "2023-11-14 22:13:20");
        let three = get(3).await.unwrap().unwrap();
        assert_eq!(crate::time::parse(&three).unwrap().to_naive().unwrap().to_string(), "1970-01-01 12:00:00");
        assert_eq!(get(4).await.unwrap(), None);
        assert!(get(5).await.is_err());
        // the whole fetch fails, as `Model.all` raises
        assert!(sqlx::query_as::<_, (DbTime,)>("SELECT at FROM t ORDER BY id").fetch_all(&pool).await.is_err());
    }

    /// Whole-row loads (cached models, `times_ok`) check every datetime column.
    #[tokio::test]
    async fn whole_row_loads_check_every_datetime_column() {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE t (id integer, name text, at datetime, updated_at timestamp)").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO t VALUES (1, 'garbage', '2026-01-02 03:04:05', 0), (2, 'x', 'ok', NULL)").execute(&pool).await.unwrap();
        let one = crate::db::model_cache::select_rows(&pool, "SELECT * FROM t WHERE id = 1").await.unwrap();
        assert_eq!(one[0].value("name"), "garbage");
        assert_eq!(one[0].value("at"), "2026-01-02 03:04:05");
        assert_eq!(crate::time::parse(one[0].value("updated_at").as_str().unwrap()).unwrap().to_naive().unwrap().to_string(), "1970-01-01 00:00:00");
        assert!(crate::db::model_cache::select_rows(&pool, "SELECT * FROM t").await.is_err());
        assert!(super::times_ok(&pool, "t", &[1]).await.is_ok());
        assert!(super::times_ok(&pool, "t", &[1, 2]).await.is_err());
        assert!(super::times_ok(&pool, "t", &[3]).await.is_ok());
    }

    /// Integers and floats stored in a `datetime` column, read by Ruby 2.7.8 +
    /// Sequel 4.49 in the zone (tests/fixtures/dst/num-<zone>.tsv: literal,
    /// sqlite storage class, UTC value). Run with `TZ=<zone>`.
    #[tokio::test]
    async fn ruby_reads_numbers() {
        let Ok(tz) = std::env::var("TZ") else { return };
        let f = format!("{}/tests/fixtures/dst/num-{}.tsv", env!("CARGO_MANIFEST_DIR"), tz.replace('/', "_"));
        let Ok(text) = std::fs::read_to_string(&f) else { return };
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE t (id integer, at datetime)").execute(&pool).await.unwrap();
        let mut bad = Vec::new();
        for (i, line) in text.lines().enumerate() {
            let mut it = line.split('\t');
            let (lit, kind, want) = (it.next().unwrap(), it.next().unwrap(), it.next().unwrap());
            sqlx::query(&format!("INSERT INTO t VALUES ({i}, {lit})")).execute(&pool).await.unwrap();
            let (k,): (String,) = sqlx::query_as("SELECT typeof(at) FROM t WHERE id = ?").bind(i as i64).fetch_one(&pool).await.unwrap();
            assert_eq!(k, kind, "{lit}");
            let got = sqlx::query_as::<_, (DbTime,)>("SELECT at FROM t WHERE id = ?").bind(i as i64).fetch_one(&pool).await;
            let got = match got {
                Ok((DbTime(Some(s)),)) => crate::time::parse_wide(&s).map_or("RAISE".to_string(), |t| crate::time::format_wide(&t)),
                Ok(_) => "nil".to_string(),
                Err(_) => "RAISE".to_string(),
            };
            if got != want {
                bad.push(format!("{lit}: {got} != {want}"));
            }
        }
        assert!(bad.is_empty(), "{tz}: {} wrong, e.g. {:?}", bad.len(), &bad[..bad.len().min(6)]);
    }
}

#[cfg(test)]
mod db_big_tests {
    use super::{bind_big, DbBig};
    use num_bigint::BigInt;

    /// tests/fixtures/bigint/ruby.tsv from ruby.rb (Ruby 2.7.8 + Sequel 4.49 +
    /// sqlite3 1.3.13): `S` rows store an Integer (SQLite converts the literal past 64 bits) and read it back with its
    /// storage class; `A` rows typecast `Integer + Float` into the column.
    #[tokio::test]
    async fn bignum_columns_match_ruby() {
        let text = std::fs::read_to_string(format!("{}/tests/fixtures/bigint/ruby.tsv", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE t (id integer, progress integer)").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO t VALUES (1, 1)").execute(&pool).await.unwrap();
        let mut n = 0;
        for line in text.lines() {
            let c: Vec<&str> = line.split('\t').collect();
            match c[0] {
                "S" => {
                    let v: BigInt = c[1].parse().unwrap();
                    bind_big(sqlx::query("UPDATE t SET progress = ? WHERE id = 1"), Some(&v)).execute(&pool).await.unwrap();
                    let kind: String = sqlx::query_scalar("SELECT typeof(progress) FROM t").fetch_one(&pool).await.unwrap();
                    let got = match sqlx::query_as::<_, (DbBig,)>("SELECT progress FROM t").fetch_one(&pool).await {
                        Ok((DbBig(v),)) => v.unwrap().to_string(),
                        Err(_) => "RAISE".into(),
                    };
                    assert_eq!((got, kind.as_str()), (c[2].to_string(), c[3]), "{line}");
                }
                "A" => {
                    let a: BigInt = c[1].parse().unwrap();
                    let (p, q) = c[2].split_once('/').unwrap();
                    let f = p.parse::<f64>().unwrap() / q.parse::<f64>().unwrap();
                    let x = match num_traits::ToPrimitive::to_i64(&a) {
                        Some(i) if crate::rtime::fixnum_i64(i) => i as f64,
                        _ => crate::rtime::big2dbl(&a),
                    } + f;
                    assert_eq!(crate::rtime::float_to_i(x).unwrap().to_string(), c[3], "{line}");
                }
                _ => unreachable!(),
            }
            n += 1;
        }
        assert_eq!(n, 329);
        // a REAL Infinity raises when read (FloatDomainError)
        sqlx::query("UPDATE t SET progress = 1e400").execute(&pool).await.unwrap();
        assert!(sqlx::query_as::<_, (DbBig,)>("SELECT progress FROM t").fetch_one(&pool).await.is_err());
    }
}
