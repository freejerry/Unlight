//! One database API over SQLite, MySQL and PostgreSQL (Supabase is PostgreSQL).
//!
//! Every query of the server is written once, in the SQLite dialect the port started from
//! (`?` placeholders, `IS ?`, backtick identifiers, `CAST(x AS TEXT)`); `dialect` rewrites it for
//! the other two servers. Rows come back as SQLite storage classes (`Val`: NULL, INTEGER, REAL,
//! TEXT, BLOB) whatever the server, and the `Decode` rules are the ones sqlx's SQLite driver
//! applies (a NULL read as a plain integer is 0, an integer column holding text is a mismatch),
//! so code above this module sees the same values and the same errors on every backend.

use std::borrow::Cow;
use std::sync::Arc;

use sqlx::{Column as _, Row as _, TypeInfo as _, ValueRef as _};

pub use sqlx::Error;
pub use unlight_dbrow::FromRow;
pub mod error {
    pub use sqlx::error::BoxDynError;
}
/// The pool type the server passes around.
pub type DbPool = Pool;
pub type Result<T> = std::result::Result<T, Error>;
type BoxErr = sqlx::error::BoxDynError;
type BoxFut<'a, T> = std::pin::Pin<Box<dyn std::future::Future<Output = T> + Send + 'a>>;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Backend {
    Sqlite,
    MySql,
    Postgres,
}

impl Backend {
    pub fn name(self) -> &'static str {
        match self {
            Backend::Sqlite => "sqlite",
            Backend::MySql => "mysql",
            Backend::Postgres => "postgres",
        }
    }
}

enum Kind {
    Sqlite(sqlx::SqlitePool),
    MySql(sqlx::MySqlPool),
    Pg(sqlx::PgPool),
}

struct Inner {
    kind: Kind,
    max: u32,
    /// Named (cached) prepared statements. Off for a transaction-mode pooler (Supabase 6543),
    /// which hands each transaction to any server connection.
    persistent: bool,
    /// Tables with an `id` column: a PostgreSQL INSERT into one returns it (`last_insert_rowid`).
    id_tables: std::sync::RwLock<Option<std::collections::HashSet<String>>>,
    /// Declared column types per table, as Sequel keeps `db.schema(table)` once loaded.
    decl_types: std::sync::RwLock<std::collections::HashMap<String, Arc<Vec<(String, String)>>>>,
}

/// A connection pool of one of the three servers.
#[derive(Clone)]
pub struct Pool(Arc<Inner>);

impl std::fmt::Debug for Pool {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Pool({})", self.backend().name())
    }
}

pub struct PoolOptions {
    pub max: u32,
}

impl PoolOptions {
    pub fn get_max_connections(&self) -> u32 {
        self.max
    }
}

impl Pool {
    pub fn backend(&self) -> Backend {
        match self.0.kind {
            Kind::Sqlite(_) => Backend::Sqlite,
            Kind::MySql(_) => Backend::MySql,
            Kind::Pg(_) => Backend::Postgres,
        }
    }

    pub fn is_sqlite(&self) -> bool {
        self.backend() == Backend::Sqlite
    }

    pub fn max_connections(&self) -> u32 {
        self.0.max
    }

    /// sqlx's `pool.options().get_max_connections()`.
    pub fn options(&self) -> PoolOptions {
        PoolOptions { max: self.0.max }
    }

    pub fn from_sqlite(p: sqlx::SqlitePool) -> Pool {
        let max = p.options().get_max_connections();
        Pool(Arc::new(Inner { kind: Kind::Sqlite(p), max, persistent: true, id_tables: Default::default(), decl_types: Default::default() }))
    }

    pub fn from_mysql(p: sqlx::MySqlPool) -> Pool {
        let max = p.options().get_max_connections();
        Pool(Arc::new(Inner { kind: Kind::MySql(p), max, persistent: true, id_tables: Default::default(), decl_types: Default::default() }))
    }

    pub fn from_pg(p: sqlx::PgPool, persistent: bool) -> Pool {
        let max = p.options().get_max_connections();
        Pool(Arc::new(Inner { kind: Kind::Pg(p), max, persistent, id_tables: Default::default(), decl_types: Default::default() }))
    }

    pub fn sqlite(&self) -> Option<&sqlx::SqlitePool> {
        match &self.0.kind {
            Kind::Sqlite(p) => Some(p),
            _ => None,
        }
    }

    pub async fn acquire(&self) -> Result<Conn> {
        Ok(Conn {
            backend: self.backend(),
            pool: self.clone(),
            c: match &self.0.kind {
                Kind::Sqlite(p) => C::Sqlite(p.acquire().await?),
                Kind::MySql(p) => C::MySql(p.acquire().await?),
                Kind::Pg(p) => C::Pg(p.acquire().await?),
            },
        })
    }

    /// `pool.begin()`: a connection with an open transaction; dropped without `commit`, it rolls back.
    pub async fn begin(&self) -> Result<Tx> {
        let mut c = self.acquire().await?;
        query("BEGIN").execute(&mut c).await?;
        Ok(Tx { c: Some(c) })
    }

    pub async fn close(&self) {
        match &self.0.kind {
            Kind::Sqlite(p) => p.close().await,
            Kind::MySql(p) => p.close().await,
            Kind::Pg(p) => p.close().await,
        }
    }

    /// Forget the cached table list (after DDL).
    pub fn schema_changed(&self) {
        *self.0.id_tables.write().unwrap() = None;
        self.0.decl_types.write().unwrap().clear();
    }

    /// `crate::db::columns(table)` kept until the next DDL: a model's schema is read once per
    /// process, not at every row conversion (thousands of round trips at a server start).
    pub async fn columns_cached(&self, table: &str) -> Result<Arc<Vec<(String, String)>>> {
        if let Some(c) = self.0.decl_types.read().unwrap().get(table) {
            return Ok(c.clone());
        }
        let cols = Arc::new(crate::db::columns(self, table).await?);
        if !cols.is_empty() {
            self.0.decl_types.write().unwrap().insert(table.to_string(), cols.clone());
        }
        Ok(cols)
    }

    async fn has_id(&self, conn: &mut C, table: &str) -> Result<bool> {
        if let Some(s) = self.0.id_tables.read().unwrap().as_ref() {
            if s.contains(table) {
                return Ok(true);
            }
        }
        // Reload: a table may have been made since.
        let rows = run_fetch(
            conn,
            self.backend(),
            self.0.persistent,
            true,
            // integer ids only: `import_temp` (import_csv_data) has a text `id`, and `RETURNING id`
            // is read as an integer
            "SELECT CAST(table_name AS TEXT) FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id' \
             AND data_type IN ('bigint', 'integer', 'smallint')",
            &[],
        )
        .await?;
        let mut s = std::collections::HashSet::new();
        for r in rows {
            if let Val::Text(b) = &r.vals[0] {
                s.insert(String::from_utf8_lossy(b).into_owned());
            }
        }
        let has = s.contains(table);
        *self.0.id_tables.write().unwrap() = Some(s);
        Ok(has)
    }
}

enum C {
    Sqlite(sqlx::pool::PoolConnection<sqlx::Sqlite>),
    MySql(sqlx::pool::PoolConnection<sqlx::MySql>),
    Pg(sqlx::pool::PoolConnection<sqlx::Postgres>),
}

/// A connection taken from the pool (`pool.acquire()`).
pub struct Conn {
    backend: Backend,
    pool: Pool,
    c: C,
}

impl Conn {
    pub fn backend(&self) -> Backend {
        self.backend
    }
    pub fn pool(&self) -> &Pool {
        &self.pool
    }
}

/// An open transaction (`pool.begin()`).
pub struct Tx {
    c: Option<Conn>,
}

impl Tx {
    pub async fn commit(mut self) -> Result<()> {
        let mut c = self.c.take().unwrap();
        if let Err(error) = query("COMMIT").execute(&mut c).await {
            let _ = query("ROLLBACK").execute(&mut c).await;
            return Err(error);
        }
        Ok(())
    }
    pub async fn rollback(mut self) -> Result<()> {
        let mut c = self.c.take().unwrap();
        query("ROLLBACK").execute(&mut c).await?;
        Ok(())
    }
}

impl Drop for Tx {
    fn drop(&mut self) {
        if let Some(mut c) = self.c.take() {
            // As sqlx does: the connection goes back with a ROLLBACK queued.
            if let Ok(h) = tokio::runtime::Handle::try_current() {
                h.spawn(async move {
                    let _ = query("ROLLBACK").execute(&mut c).await;
                });
            }
        }
    }
}

// Quest settles the existing avatar and inventory operations against the
// same connection as its snapshot. Only pool queries in this task and for
// this exact pool join the transaction.
tokio::task_local! {
    static QUEST_TRANSACTION: Arc<tokio::sync::Mutex<Tx>>;
}

impl Pool {
    pub(crate) async fn quest_transaction<T>(&self, operation: impl std::future::Future<Output = anyhow::Result<T>>) -> anyhow::Result<T> {
        let tx = self.begin().await?;
        let mut operation = std::pin::pin!(QUEST_TRANSACTION.scope(Arc::new(tokio::sync::Mutex::new(tx)), operation));
        let result = operation.as_mut().await;
        let scoped = operation.take_value().expect("Quest transaction scope has completed");
        let tx = Arc::into_inner(scoped).expect("Quest queries have completed").into_inner();
        match result {
            Ok(value) => {
                tx.commit().await?;
                Ok(value)
            }
            Err(err) => {
                tx.rollback().await?;
                Err(err)
            }
        }
    }
}

impl Pool {
    pub(crate) fn in_quest_transaction(&self) -> bool {
        QUEST_TRANSACTION.try_with(|tx| {
            let tx = tx.try_lock().expect("recursive Quest database operation");
            Arc::ptr_eq(&tx.pool.0, &self.0)
        }).unwrap_or(false)
    }
}

impl std::ops::Deref for Tx {
    type Target = Conn;
    fn deref(&self) -> &Conn {
        self.c.as_ref().unwrap()
    }
}

impl std::ops::DerefMut for Tx {
    fn deref_mut(&mut self) -> &mut Conn {
        self.c.as_mut().unwrap()
    }
}

/// Where a query runs: the pool, or one connection.
pub enum Target<'a> {
    Pool(&'a Pool),
    Conn(&'a mut Conn),
}

pub trait Executor<'a> {
    fn target(self) -> Target<'a>;
}

impl<'a> Executor<'a> for &'a Pool {
    fn target(self) -> Target<'a> {
        Target::Pool(self)
    }
}

impl<'a> Executor<'a> for &'a mut Conn {
    fn target(self) -> Target<'a> {
        Target::Conn(self)
    }
}

impl Target<'_> {
    pub fn backend(&self) -> Backend {
        match self {
            Target::Pool(p) => p.backend(),
            Target::Conn(c) => c.backend,
        }
    }
}

impl<'a> Executor<'a> for Target<'a> {
    fn target(self) -> Target<'a> {
        self
    }
}

impl<'a> Executor<'a> for &'a mut Tx {
    fn target(self) -> Target<'a> {
        Target::Conn(self.c.as_mut().unwrap())
    }
}

// ---------------------------------------------------------------------------------------------
// Values

/// A value in a row, as one of SQLite's storage classes. Text is kept as bytes: SQLite text
/// may hold invalid UTF-8 (client strings), which a `String` read refuses as SQLite does.
#[derive(Clone, Debug, PartialEq)]
pub enum Val {
    Null,
    Int(i64),
    Real(f64),
    Text(Vec<u8>),
    Blob(Vec<u8>),
}

impl Val {
    pub fn is_null(&self) -> bool {
        matches!(self, Val::Null)
    }
    /// SQLite's name of the storage class (`typeof`, upper case as sqlx reports it).
    pub fn type_name(&self) -> &'static str {
        match self {
            Val::Null => "NULL",
            Val::Int(_) => "INTEGER",
            Val::Real(_) => "REAL",
            Val::Text(_) => "TEXT",
            Val::Blob(_) => "BLOB",
        }
    }
    fn int64(&self) -> i64 {
        // sqlite3_value_int64
        match self {
            Val::Null => 0,
            Val::Int(i) => *i,
            Val::Real(f) => {
                if f.is_nan() {
                    0
                } else {
                    *f as i64
                }
            }
            Val::Text(b) | Val::Blob(b) => text_to_i64(b),
        }
    }
    fn double(&self) -> f64 {
        match self {
            Val::Null => 0.0,
            Val::Int(i) => *i as f64,
            Val::Real(f) => *f,
            Val::Text(b) | Val::Blob(b) => text_to_f64(b),
        }
    }
    fn bytes(&self) -> Cow<'_, [u8]> {
        match self {
            Val::Null => Cow::Borrowed(&[]),
            Val::Int(i) => Cow::Owned(i.to_string().into_bytes()),
            Val::Real(f) => Cow::Owned(sqlite_real_text(*f).into_bytes()),
            Val::Text(b) | Val::Blob(b) => Cow::Borrowed(b),
        }
    }
}

/// The leading integer of a text, as `sqlite3_value_int64` reads it.
fn text_to_i64(b: &[u8]) -> i64 {
    let s = String::from_utf8_lossy(b);
    let t = s.trim_start();
    let mut end = 0;
    let bytes = t.as_bytes();
    if end < bytes.len() && (bytes[end] == b'-' || bytes[end] == b'+') {
        end += 1;
    }
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    t[..end].parse::<i64>().unwrap_or_else(|_| text_to_f64(b) as i64)
}

fn text_to_f64(b: &[u8]) -> f64 {
    let s = String::from_utf8_lossy(b);
    let t = s.trim_start();
    let mut best = 0.0;
    for i in (1..=t.len()).rev() {
        if !t.is_char_boundary(i) {
            continue;
        }
        if let Ok(f) = t[..i].parse::<f64>() {
            best = f;
            break;
        }
    }
    best
}

/// SQLite's text of a REAL (`%!.15g`).
pub fn sqlite_real_text(f: f64) -> String {
    if f.is_nan() {
        return String::new();
    }
    if f.is_infinite() {
        return if f > 0.0 { "Inf".into() } else { "-Inf".into() };
    }
    let s = format!("{:.*e}", 14, f);
    let (m, e) = s.split_once('e').unwrap();
    let exp: i32 = e.parse().unwrap();
    let m = m.trim_end_matches('0').trim_end_matches('.');
    if (-5..15).contains(&exp) {
        let v: f64 = format!("{m}e{exp}").parse().unwrap();
        let mut t = format!("{v}");
        if !t.contains('.') {
            t.push_str(".0");
        }
        t
    } else {
        let mut m = m.to_string();
        if !m.contains('.') {
            m.push_str(".0");
        }
        format!("{m}e{}{:02}", if exp < 0 { '-' } else { '+' }, exp.abs())
    }
}

/// A bound parameter.
#[derive(Clone, Debug, PartialEq)]
pub enum Arg {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}

pub trait Encode {
    fn into_arg(self) -> Arg;
}

macro_rules! enc_int {
    ($($t:ty),*) => {$(
        impl Encode for $t {
            fn into_arg(self) -> Arg {
                Arg::Int(self as i64)
            }
        }
    )*};
}
enc_int!(i8, i16, i32, i64, u8, u16, u32);

impl Encode for bool {
    fn into_arg(self) -> Arg {
        Arg::Int(self as i64)
    }
}
impl Encode for f64 {
    fn into_arg(self) -> Arg {
        Arg::Real(self)
    }
}
impl Encode for f32 {
    fn into_arg(self) -> Arg {
        Arg::Real(self as f64)
    }
}
impl Encode for String {
    fn into_arg(self) -> Arg {
        Arg::Text(self)
    }
}
impl Encode for &str {
    fn into_arg(self) -> Arg {
        Arg::Text(self.to_string())
    }
}
impl Encode for Cow<'_, str> {
    fn into_arg(self) -> Arg {
        Arg::Text(self.into_owned())
    }
}
impl Encode for Vec<u8> {
    fn into_arg(self) -> Arg {
        Arg::Blob(self)
    }
}
impl Encode for &[u8] {
    fn into_arg(self) -> Arg {
        Arg::Blob(self.to_vec())
    }
}
impl Encode for Cow<'_, [u8]> {
    fn into_arg(self) -> Arg {
        Arg::Blob(self.into_owned())
    }
}
impl<T: Encode> Encode for Option<T> {
    fn into_arg(self) -> Arg {
        match self {
            Some(v) => v.into_arg(),
            None => Arg::Null,
        }
    }
}
impl<T: Encode + Clone> Encode for &T {
    fn into_arg(self) -> Arg {
        self.clone().into_arg()
    }
}
impl Encode for Arg {
    fn into_arg(self) -> Arg {
        self
    }
}

/// A column value read into a Rust type, with sqlx's SQLite rules: `compatible` is checked only
/// for a non-NULL value, and `decode` of a NULL gives 0 / "" / empty for non-`Option` types.
pub trait Decode: Sized {
    fn compatible(v: &Val) -> bool;
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr>;
    fn type_name() -> &'static str;
}

macro_rules! dec_int {
    ($($t:ty),*) => {$(
        impl Decode for $t {
            fn compatible(v: &Val) -> bool {
                matches!(v, Val::Int(_))
            }
            fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
                // sqlx: `value.int64().try_into()` for the narrower types, or `int()` (i32 cast)
                Ok(v.int64() as $t)
            }
            fn type_name() -> &'static str {
                "INTEGER"
            }
        }
    )*};
}
dec_int!(i8, i16, i32, i64);

impl Decode for u32 {
    fn compatible(v: &Val) -> bool {
        matches!(v, Val::Int(_))
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        Ok(v.int64().try_into()?)
    }
    fn type_name() -> &'static str {
        "INTEGER"
    }
}

impl Decode for bool {
    fn compatible(v: &Val) -> bool {
        matches!(v, Val::Int(_))
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        Ok(v.int64() != 0)
    }
    fn type_name() -> &'static str {
        "BOOLEAN"
    }
}

impl Decode for f64 {
    fn compatible(v: &Val) -> bool {
        matches!(v, Val::Real(_))
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        Ok(v.double())
    }
    fn type_name() -> &'static str {
        "REAL"
    }
}

impl Decode for f32 {
    fn compatible(v: &Val) -> bool {
        matches!(v, Val::Real(_))
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        Ok(v.double() as f32)
    }
    fn type_name() -> &'static str {
        "REAL"
    }
}

impl Decode for String {
    fn compatible(v: &Val) -> bool {
        matches!(v, Val::Text(_))
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        Ok(std::str::from_utf8(&v.bytes())?.to_string())
    }
    fn type_name() -> &'static str {
        "TEXT"
    }
}

impl Decode for Vec<u8> {
    fn compatible(v: &Val) -> bool {
        matches!(v, Val::Text(_) | Val::Blob(_))
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        Ok(v.bytes().into_owned())
    }
    fn type_name() -> &'static str {
        "BLOB"
    }
}

impl<T: Decode> Decode for Option<T> {
    fn compatible(v: &Val) -> bool {
        T::compatible(v)
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        if v.is_null() {
            Ok(None)
        } else {
            T::decode(v).map(Some)
        }
    }
    fn type_name() -> &'static str {
        T::type_name()
    }
}

impl Decode for Val {
    fn compatible(_: &Val) -> bool {
        true
    }
    fn decode(v: &Val) -> std::result::Result<Self, BoxErr> {
        Ok(v.clone())
    }
    fn type_name() -> &'static str {
        "ANY"
    }
}

// ---------------------------------------------------------------------------------------------
// Rows

#[derive(Clone, Debug)]
pub struct Row {
    cols: Arc<Vec<String>>,
    /// The declared type of each column, as SQLite reports it (`DATETIME`, `INTEGER`, ...); on
    /// MySQL and PostgreSQL only `DATETIME`, known from the column name (every `datetime`
    /// column of the schema has a name no other column has).
    decl: Arc<Vec<String>>,
    vals: Vec<Val>,
}

/// The names of the `datetime` columns of the original schema.
static DATETIME_COLS: std::sync::LazyLock<std::collections::HashSet<String>> = std::sync::LazyLock::new(|| {
    let mut text = include_str!("../../../../fixtures/schema.sql").to_string();
    text.push_str(include_str!("../../../../protocol/model_migrations.json"));
    let re = regex::Regex::new(r"`(\w+)` (?:datetime|timestamp)").unwrap();
    re.captures_iter(&text).map(|c| c[1].to_string()).collect()
});

fn decl_by_name(cols: &[String]) -> Arc<Vec<String>> {
    Arc::new(cols.iter().map(|c| if DATETIME_COLS.contains(c) { "DATETIME".to_string() } else { String::new() }).collect())
}

pub trait ColumnIndex {
    fn index(&self, r: &Row) -> Result<usize>;
}

impl ColumnIndex for usize {
    fn index(&self, r: &Row) -> Result<usize> {
        if *self < r.vals.len() {
            Ok(*self)
        } else {
            Err(Error::ColumnIndexOutOfBounds { index: *self, len: r.vals.len() })
        }
    }
}

impl ColumnIndex for &str {
    fn index(&self, r: &Row) -> Result<usize> {
        r.cols.iter().position(|c| c == self).ok_or_else(|| Error::ColumnNotFound(self.to_string()))
    }
}

impl Row {
    pub fn new(cols: Vec<String>, vals: Vec<Val>) -> Row {
        let decl = decl_by_name(&cols);
        Row { cols: Arc::new(cols), decl, vals }
    }
    /// The declared type of column `i` (upper case, empty when unknown).
    pub fn decl_type(&self, i: usize) -> &str {
        self.decl.get(i).map(String::as_str).unwrap_or("")
    }
    pub fn len(&self) -> usize {
        self.vals.len()
    }
    pub fn is_empty(&self) -> bool {
        self.vals.is_empty()
    }
    pub fn column_names(&self) -> &[String] {
        &self.cols
    }
    pub fn raw<I: ColumnIndex>(&self, i: I) -> Result<&Val> {
        Ok(&self.vals[i.index(self)?])
    }
    pub fn values(&self) -> &[Val] {
        &self.vals
    }
    pub fn try_get<T: Decode, I: ColumnIndex>(&self, i: I) -> Result<T> {
        let i = i.index(self)?;
        let v = &self.vals[i];
        if !v.is_null() && !T::compatible(v) {
            return Err(Error::ColumnDecode {
                index: format!("{i:?}"),
                source: format!("mismatched types; Rust type `{}` is not compatible with SQL type `{}`", T::type_name(), v.type_name())
                    .into(),
            });
        }
        T::decode(v).map_err(|e| Error::ColumnDecode { index: format!("{i:?}"), source: e })
    }
    pub fn try_get_unchecked<T: Decode, I: ColumnIndex>(&self, i: I) -> Result<T> {
        let i = i.index(self)?;
        T::decode(&self.vals[i]).map_err(|e| Error::ColumnDecode { index: format!("{i:?}"), source: e })
    }
    pub fn get<T: Decode, I: ColumnIndex>(&self, i: I) -> T {
        self.try_get(i).unwrap()
    }
}

pub trait FromRow: Sized {
    fn from_row(r: &Row) -> Result<Self>;
}

impl FromRow for Row {
    fn from_row(r: &Row) -> Result<Self> {
        Ok(r.clone())
    }
}

macro_rules! tuple_row {
    ($($n:tt $t:ident),*) => {
        impl<$($t: Decode),*> FromRow for ($($t,)*) {
            fn from_row(r: &Row) -> Result<Self> {
                Ok(($(r.try_get::<$t, usize>($n)?,)*))
            }
        }
    };
}
tuple_row!(0 A);
tuple_row!(0 A, 1 B);
tuple_row!(0 A, 1 B, 2 C);
tuple_row!(0 A, 1 B, 2 C, 3 D);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I, 9 J);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I, 9 J, 10 K);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I, 9 J, 10 K, 11 L);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I, 9 J, 10 K, 11 L, 12 M);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I, 9 J, 10 K, 11 L, 12 M, 13 N);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I, 9 J, 10 K, 11 L, 12 M, 13 N, 14 O);
tuple_row!(0 A, 1 B, 2 C, 3 D, 4 E, 5 F, 6 G, 7 H, 8 I, 9 J, 10 K, 11 L, 12 M, 13 N, 14 O, 15 P);

// ---------------------------------------------------------------------------------------------
// Queries

/// What `execute` reports.
#[derive(Debug, Clone, Default)]
pub struct Done {
    rows: u64,
    last_id: i64,
}

impl Done {
    pub fn rows_affected(&self) -> u64 {
        self.rows
    }
    pub fn last_insert_rowid(&self) -> i64 {
        self.last_id
    }
}

#[derive(Clone, Debug)]
pub struct Query {
    sql: String,
    args: Vec<Arg>,
    persistent: bool,
    /// Several statements, no parameters (`raw_sql`).
    multi: bool,
}

pub fn query(sql: &str) -> Query {
    Query { sql: sql.to_string(), args: Vec::new(), persistent: true, multi: false }
}

/// Several `;`-separated statements without parameters.
pub fn raw_sql(sql: &str) -> Query {
    Query { sql: sql.to_string(), args: Vec::new(), persistent: false, multi: true }
}

pub fn query_as<T: FromRow>(sql: &str) -> QueryAs<T> {
    QueryAs { q: query(sql), _t: std::marker::PhantomData }
}

pub fn query_scalar<T: Decode>(sql: &str) -> QueryScalar<T> {
    QueryScalar { q: query(sql), _t: std::marker::PhantomData }
}

impl Query {
    pub fn sql(&self) -> &str {
        &self.sql
    }
    pub fn bind<T: Encode>(mut self, v: T) -> Self {
        self.args.push(v.into_arg());
        self
    }
    pub fn persistent(mut self, p: bool) -> Self {
        self.persistent = p;
        self
    }
    pub async fn execute<'e, E: Executor<'e>>(self, e: E) -> Result<Done> {
        exec(e.target(), self).await
    }
    pub async fn fetch_all<'e, E: Executor<'e>>(self, e: E) -> Result<Vec<Row>> {
        fetch(e.target(), self).await
    }
    pub async fn fetch_one<'e, E: Executor<'e>>(self, e: E) -> Result<Row> {
        fetch(e.target(), self).await?.into_iter().next().ok_or(Error::RowNotFound)
    }
    pub async fn fetch_optional<'e, E: Executor<'e>>(self, e: E) -> Result<Option<Row>> {
        Ok(fetch(e.target(), self).await?.into_iter().next())
    }
}

pub struct QueryAs<T> {
    q: Query,
    _t: std::marker::PhantomData<fn() -> T>,
}

impl<T: FromRow> QueryAs<T> {
    pub fn bind<V: Encode>(mut self, v: V) -> Self {
        self.q = self.q.bind(v);
        self
    }
    pub async fn fetch_all<'e, E: Executor<'e>>(self, e: E) -> Result<Vec<T>> {
        fetch(e.target(), self.q).await?.iter().map(T::from_row).collect()
    }
    pub async fn fetch_one<'e, E: Executor<'e>>(self, e: E) -> Result<T> {
        let rows = fetch(e.target(), self.q).await?;
        T::from_row(rows.first().ok_or(Error::RowNotFound)?)
    }
    pub async fn fetch_optional<'e, E: Executor<'e>>(self, e: E) -> Result<Option<T>> {
        let rows = fetch(e.target(), self.q).await?;
        rows.first().map(T::from_row).transpose()
    }
}

pub struct QueryScalar<T> {
    q: Query,
    _t: std::marker::PhantomData<fn() -> T>,
}

impl<T: Decode> QueryScalar<T> {
    pub fn bind<V: Encode>(mut self, v: V) -> Self {
        self.q = self.q.bind(v);
        self
    }
    pub async fn fetch_all<'e, E: Executor<'e>>(self, e: E) -> Result<Vec<T>> {
        fetch(e.target(), self.q).await?.iter().map(|r| r.try_get::<T, usize>(0)).collect()
    }
    pub async fn fetch_one<'e, E: Executor<'e>>(self, e: E) -> Result<T> {
        let rows = fetch(e.target(), self.q).await?;
        rows.first().ok_or(Error::RowNotFound)?.try_get::<T, usize>(0)
    }
    pub async fn fetch_optional<'e, E: Executor<'e>>(self, e: E) -> Result<Option<T>> {
        let rows = fetch(e.target(), self.q).await?;
        rows.first().map(|r| r.try_get::<T, usize>(0)).transpose()
    }
}

/// Run a statement written for the connection's own server, without translation.
pub async fn raw_native(c: &mut Conn, sql: &str) -> Result<()> {
    log_sql(sql);
    raw_native_box(&mut c.c, sql).await
}

fn raw_native_box<'a>(c: &'a mut C, sql: &'a str) -> BoxFut<'a, Result<()>> {
    Box::pin(async move {
        match c {
            C::Sqlite(conn) => {
                sqlx::query(sql).persistent(false).execute(&mut **conn).await?;
            }
            C::MySql(conn) => {
                // text protocol: some statements (CREATE TRIGGER ... BEGIN ... END) cannot be prepared
                sqlx::Executor::execute(&mut **conn, sql).await?;
            }
            C::Pg(conn) => {
                sqlx::Executor::fetch_all(&mut **conn, sql).await?;
            }
        }
        Ok(())
    })
}

// ---------------------------------------------------------------------------------------------
// Running statements

static SQL_LOG: std::sync::LazyLock<Option<std::sync::Mutex<std::fs::File>>> = std::sync::LazyLock::new(|| {
    std::env::var("UNLIGHT_SQL_LOG").ok().filter(|p| !p.is_empty()).map(|p| {
        std::sync::Mutex::new(std::fs::OpenOptions::new().create(true).append(true).open(p).expect("UNLIGHT_SQL_LOG"))
    })
});

fn log_sql(sql: &str) {
    if let Some(f) = SQL_LOG.as_ref() {
        use std::io::Write;
        let one = sql.replace('\n', " ");
        let _ = writeln!(f.lock().unwrap(), "{one}");
    }
}

fn log_err<T>(sql: Option<String>, r: &Result<T>) {
    if let (Some(f), Some(sql), Err(e)) = (SQL_LOG.as_ref(), sql, r) {
        use std::io::Write;
        let _ = writeln!(f.lock().unwrap(), "!! ERROR {e} IN {}", sql.replace('\n', " "));
    }
}

async fn exec(t: Target<'_>, q: Query) -> Result<Done> {
    match t {
        Target::Pool(p) if p.in_quest_transaction() => {
            let tx = QUEST_TRANSACTION.with(Arc::clone);
            let mut tx = tx.lock().await;
            exec_conn(&mut tx, q).await
        }
        Target::Pool(p) => {
            let mut c = p.acquire().await?;
            exec_conn(&mut c, q).await
        }
        Target::Conn(c) => exec_conn(c, q).await,
    }
}

async fn fetch(t: Target<'_>, q: Query) -> Result<Vec<Row>> {
    match t {
        Target::Pool(p) if p.in_quest_transaction() => {
            let tx = QUEST_TRANSACTION.with(Arc::clone);
            let mut tx = tx.lock().await;
            fetch_conn(&mut tx, q).await
        }
        Target::Pool(p) => {
            let mut c = p.acquire().await?;
            fetch_conn(&mut c, q).await
        }
        Target::Conn(c) => fetch_conn(c, q).await,
    }
}

fn exec_conn(c: &mut Conn, q: Query) -> BoxFut<'_, Result<Done>> {
    Box::pin(async move {
        log_sql(&q.sql);
        let text = SQL_LOG.as_ref().map(|_| q.sql.clone());
        let r = exec_conn_inner(c, q).await;
        log_err(text, &r);
        r
    })
}

fn exec_conn_inner(c: &mut Conn, q: Query) -> BoxFut<'_, Result<Done>> {
    Box::pin(async move {
    let backend = c.backend;
    let persistent = q.persistent && c.pool.0.persistent;
    if q.multi {
        return run_multi(&mut c.c, backend, &q.sql).await;
    }
    match backend {
        Backend::Sqlite => {
            let C::Sqlite(conn) = &mut c.c else { unreachable!() };
            let mut sq = sqlx::query(&q.sql).persistent(q.persistent);
            for a in &q.args {
                sq = bind_sqlite(sq, a);
            }
            let r = sq.execute(&mut **conn).await?;
            Ok(Done { rows: r.rows_affected(), last_id: r.last_insert_rowid() })
        }
        Backend::MySql => {
            let tr = crate::db::dialect::translate(Backend::MySql, &q.sql);
            if tr.ddl {
                c.pool.schema_changed();
            }
            let C::MySql(conn) = &mut c.c else { unreachable!() };
            if q.args.is_empty() && mysql_text_only(&tr.sql) {
                // BEGIN and friends are refused by the prepared statement protocol (error 1295).
                let r = sqlx::Executor::execute(&mut **conn, tr.sql.as_str()).await?;
                return Ok(Done { rows: r.rows_affected(), last_id: r.last_insert_id() as i64 });
            }
            let mut sq = sqlx::query(&tr.sql).persistent(persistent);
            for a in &q.args {
                sq = bind_mysql(sq, a);
            }
            let r = sq.execute(&mut **conn).await?;
            for a in &tr.after {
                sqlx::query(a).persistent(false).execute(&mut **conn).await?;
            }
            Ok(Done { rows: r.rows_affected(), last_id: r.last_insert_id() as i64 })
        }
        Backend::Postgres => {
            let mut tr = crate::db::dialect::translate(Backend::Postgres, &q.sql);
            if tr.ddl {
                c.pool.schema_changed();
            }
            let returning = match tr.insert_into.clone() {
                Some(t) => {
                    let pool = c.pool.clone();
                    pool.has_id(&mut c.c, &t).await?
                }
                None => false,
            };
            if returning {
                tr.sql = format!("{} RETURNING id", tr.sql.trim_end().trim_end_matches(';'));
            }
            // Always: parameters are written into the statement (see `pg_inline`).
            let inline = true;
            let C::Pg(conn) = &mut c.c else { unreachable!() };
            if inline {
                let text = pg_inline(&tr.sql, &q.args);
                if returning {
                    let rows = sqlx::Executor::fetch_all(&mut **conn, text.as_str()).await?;
                    let last_id = rows.last().map(|r| r.try_get::<i64, usize>(0)).transpose()?.unwrap_or(0);
                    if tr.explicit_id {
                        pg_bump_id(&mut **conn, tr.insert_into.as_deref().unwrap_or_default()).await?;
                    }
                    return Ok(Done { rows: rows.len() as u64, last_id });
                }
                let r = sqlx::Executor::execute(&mut **conn, text.as_str()).await?;
                for a in &tr.after {
                    sqlx::Executor::execute(&mut **conn, a.as_str()).await?;
                }
                return Ok(Done { rows: r.rows_affected(), last_id: 0 });
            }
            let mut sq = sqlx::query(&tr.sql).persistent(persistent);
            for a in &q.args {
                sq = bind_pg(sq, a);
            }
            if returning {
                let rows = sq.fetch_all(&mut **conn).await?;
                let last_id = rows.last().map(|r| r.try_get::<i64, usize>(0)).transpose()?.unwrap_or(0);
                if tr.explicit_id {
                    pg_bump_id(&mut **conn, tr.insert_into.as_deref().unwrap_or_default()).await?;
                }
                Ok(Done { rows: rows.len() as u64, last_id })
            } else {
                let r = sq.execute(&mut **conn).await?;
                for a in &tr.after {
                    sqlx::query(a).persistent(false).execute(&mut **conn).await?;
                }
                Ok(Done { rows: r.rows_affected(), last_id: 0 })
            }
        }
    }
})
}

fn fetch_conn(c: &mut Conn, q: Query) -> BoxFut<'_, Result<Vec<Row>>> {
    Box::pin(async move {
    log_sql(&q.sql);
    let backend = c.backend;
    let persistent = q.persistent && c.pool.0.persistent;
    let r = run_fetch(&mut c.c, backend, persistent, true, &q.sql, &q.args).await;
    log_err(SQL_LOG.as_ref().map(|_| q.sql.clone()), &r);
    r
})
}

/// Statements MySQL runs only through the text protocol: the prepared statement protocol
/// answers error 1295 for transaction control.
fn mysql_text_only(sql: &str) -> bool {
    let w = sql.trim_start().split(|c: char| !c.is_ascii_alphabetic()).next().unwrap_or("").to_ascii_uppercase();
    matches!(w.as_str(), "BEGIN" | "START" | "COMMIT" | "ROLLBACK" | "SAVEPOINT" | "RELEASE")
}

fn run_fetch<'a>(
    c: &'a mut C,
    backend: Backend,
    persistent: bool,
    inline: bool,
    sql: &'a str,
    args: &'a [Arg],
) -> BoxFut<'a, Result<Vec<Row>>> {
    Box::pin(async move {
    match c {
        C::Sqlite(conn) => {
            let mut sq = sqlx::query(sql).persistent(persistent);
            for a in args {
                sq = bind_sqlite(sq, a);
            }
            let rows = sq.fetch_all(&mut **conn).await?;
            rows_from(&rows, sqlite_val)
        }
        C::MySql(conn) => {
            let tr = crate::db::dialect::translate(backend, sql);
            if args.is_empty() && mysql_text_only(&tr.sql) {
                let rows = sqlx::Executor::fetch_all(&mut **conn, tr.sql.as_str()).await?;
                return rows_from(&rows, mysql_val);
            }
            let mut sq = sqlx::query(&tr.sql).persistent(persistent);
            for a in args {
                sq = bind_mysql(sq, a);
            }
            let rows = sq.fetch_all(&mut **conn).await?;
            rows_from(&rows, mysql_val)
        }
        C::Pg(conn) => {
            let tr = crate::db::dialect::translate(backend, sql);
            if inline {
                let text = pg_inline(&tr.sql, args);
                let rows = sqlx::Executor::fetch_all(&mut **conn, text.as_str()).await?;
                return rows_from(&rows, pg_val);
            }
            let mut sq = sqlx::query(&tr.sql).persistent(persistent);
            for a in args {
                sq = bind_pg(sq, a);
            }
            let rows = sq.fetch_all(&mut **conn).await?;
            rows_from(&rows, pg_val)
        }
    }
})
}

/// SQLite AUTOINCREMENT after an INSERT that names its ids: the next generated id is past the
/// largest one in the table. A PostgreSQL identity sequence does not move by itself.
async fn pg_bump_id(conn: &mut sqlx::PgConnection, table: &str) -> Result<()> {
    let t = table.replace('"', "\"\"").replace('\'', "''");
    let q = format!(
        "SELECT setval(pg_get_serial_sequence('\"{t}\"', 'id'), m) FROM (SELECT max(id) AS m FROM \"{t}\") x \
         WHERE m > COALESCE(pg_sequence_last_value(CAST(pg_get_serial_sequence('\"{t}\"', 'id') AS regclass)), 0)"
    );
    sqlx::Executor::execute(conn, q.as_str()).await?;
    Ok(())
}

async fn pg_has_id(conn: &mut sqlx::PgConnection, table: &str) -> Result<bool> {
    let q = format!(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = '{}' AND column_name = 'id'",
        table.replace('\'', "''")
    );
    Ok(!sqlx::Executor::fetch_all(conn, q.as_str()).await?.is_empty())
}

/// A string literal that reads the same whatever `standard_conforming_strings` is.
fn pg_string(s: &str) -> String {
    if s.contains('\\') {
        format!("E'{}'", s.replace('\\', "\\\\").replace('\'', "''"))
    } else {
        format!("'{}'", s.replace('\'', "''"))
    }
}

/// A PostgreSQL statement with its `$n` parameters written in as literals, run by the simple
/// query protocol. Integers are bigint and floats double precision, as bound values would be;
/// text is an untyped literal, so it takes the type of the column it is stored in or compared
/// with, as SQLite's column affinity turns `'12'` into 12 for an INTEGER column (the servers bind
/// some numbers as text, as Sequel hands them over). It also keeps a transaction pooler
/// (Supabase) working: no statement outlives its message.
pub(crate) fn pg_inline(sql: &str, args: &[Arg]) -> String {
    let b = sql.as_bytes();
    let mut out = String::with_capacity(sql.len() + 16 * args.len());
    let mut i = 0;
    let mut start = 0;
    while i < b.len() {
        match b[i] {
            q @ (b'\'' | b'"') => {
                i += 1;
                while i < b.len() {
                    if b[i] == q {
                        if i + 1 < b.len() && b[i + 1] == q {
                            i += 2;
                            continue;
                        }
                        break;
                    }
                    i += 1;
                }
                i += 1;
            }
            b'-' if b.get(i + 1) == Some(&b'-') => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'$' if b.get(i + 1).is_some_and(|c| c.is_ascii_digit()) && (i == 0 || !(b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_')) => {
                let mut j = i + 1;
                while j < b.len() && b[j].is_ascii_digit() {
                    j += 1;
                }
                let n: usize = sql[i + 1..j].parse().unwrap_or(0);
                out.push_str(&sql[start..i]);
                out.push_str(&match args.get(n.wrapping_sub(1)) {
                    None | Some(Arg::Null) => "NULL".to_string(),
                    Some(Arg::Int(v)) => format!("CAST({v} AS BIGINT)"),
                    Some(Arg::Real(f)) if f.is_finite() => format!("CAST('{f:?}' AS DOUBLE PRECISION)"),
                    Some(Arg::Real(f)) => format!("CAST('{}' AS DOUBLE PRECISION)", if f.is_nan() { "NaN" } else if *f > 0.0 { "Infinity" } else { "-Infinity" }),
                    Some(Arg::Text(s)) => pg_string(&store_text(s.as_bytes())),
                    Some(Arg::Blob(v)) => pg_string(&store_text(v)),
                });
                i = j;
                start = j;
            }
            _ => i += 1,
        }
    }
    out.push_str(&sql[start..]);
    out
}

fn run_multi<'a>(c: &'a mut C, backend: Backend, sql: &'a str) -> BoxFut<'a, Result<Done>> {
    Box::pin(async move {
        let mut done = Done::default();
        for st in crate::db::dialect::split_statements(sql) {
            let tr = crate::db::dialect::translate(backend, &st);
            match c {
                C::Sqlite(conn) => {
                    let r = sqlx::query(&tr.sql).persistent(false).execute(&mut **conn).await?;
                    done.rows += r.rows_affected();
                    done.last_id = r.last_insert_rowid();
                }
                C::MySql(conn) => {
                    done.rows += sqlx::query(&tr.sql).persistent(false).execute(&mut **conn).await?.rows_affected();
                    for a in &tr.after {
                        sqlx::query(a).persistent(false).execute(&mut **conn).await?;
                    }
                }
                C::Pg(conn) => {
                    done.rows += sqlx::Executor::execute(&mut **conn, tr.sql.as_str()).await?.rows_affected();
                    if let (true, Some(t)) = (tr.explicit_id, tr.insert_into.as_deref()) {
                        if pg_has_id(&mut **conn, t).await? {
                            pg_bump_id(&mut **conn, t).await?;
                        }
                    }
                    for a in &tr.after {
                        sqlx::Executor::execute(&mut **conn, a.as_str()).await?;
                    }
                }
            }
        }
        Ok(done)
    })
}

fn rows_from<R: sqlx::Row>(rows: &[R], val: fn(&R, usize) -> Result<Val>) -> Result<Vec<Row>> {
    let Some(first) = rows.first() else { return Ok(Vec::new()) };
    let cols: Arc<Vec<String>> = Arc::new(first.columns().iter().map(|c| c.name().to_string()).collect());
    let decl = if std::any::type_name::<R>().contains("Sqlite") {
        Arc::new(first.columns().iter().map(|c| c.type_info().name().to_string()).collect())
    } else {
        decl_by_name(&cols)
    };
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let mut vals = Vec::with_capacity(cols.len());
        for i in 0..cols.len() {
            vals.push(val(r, i)?);
        }
        out.push(Row { cols: cols.clone(), decl: decl.clone(), vals });
    }
    Ok(out)
}

fn sqlite_val(r: &sqlx::sqlite::SqliteRow, i: usize) -> Result<Val> {
    let raw = r.try_get_raw(i)?;
    if raw.is_null() {
        return Ok(Val::Null);
    }
    let name = raw.type_info().name().to_string();
    Ok(match name.as_str() {
        "INTEGER" => Val::Int(r.try_get_unchecked::<i64, usize>(i)?),
        "REAL" => Val::Real(r.try_get_unchecked::<f64, usize>(i)?),
        "BLOB" => Val::Blob(r.try_get_unchecked::<Vec<u8>, usize>(i)?),
        _ => Val::Text(r.try_get_unchecked::<Vec<u8>, usize>(i)?),
    })
}

/// Text from MySQL or PostgreSQL: the bytes SQLite would hold (see `store_text`).
fn text_val(b: Vec<u8>) -> Val {
    match unlight_protocol::rawstr::decode(&b) {
        Cow::Borrowed(_) => Val::Text(b),
        Cow::Owned(o) => Val::Text(o),
    }
}

fn decimal_val(s: &str) -> Val {
    let t = s.trim();
    if let Ok(i) = t.parse::<i64>() {
        return Val::Int(i);
    }
    if let Some((a, f)) = t.split_once('.') {
        if f.bytes().all(|c| c == b'0') {
            if let Ok(i) = a.parse::<i64>() {
                return Val::Int(i);
            }
        }
    }
    Val::Real(t.parse::<f64>().unwrap_or(0.0))
}

fn mysql_val(r: &sqlx::mysql::MySqlRow, i: usize) -> Result<Val> {
    let raw = r.try_get_raw(i)?;
    if raw.is_null() {
        return Ok(Val::Null);
    }
    let name = raw.type_info().name().to_string();
    Ok(match name.as_str() {
        "BOOLEAN" | "TINYINT" | "SMALLINT" | "MEDIUMINT" | "INT" | "BIGINT" | "TINYINT UNSIGNED" | "SMALLINT UNSIGNED"
        | "MEDIUMINT UNSIGNED" | "INT UNSIGNED" | "YEAR" | "BIT" => Val::Int(r.try_get_unchecked::<i64, usize>(i)?),
        "BIGINT UNSIGNED" => Val::Int(r.try_get_unchecked::<u64, usize>(i)? as i64),
        "FLOAT" => Val::Real(r.try_get_unchecked::<f32, usize>(i)? as f64),
        "DOUBLE" => Val::Real(r.try_get_unchecked::<f64, usize>(i)?),
        "DECIMAL" => decimal_val(&r.try_get_unchecked::<String, usize>(i)?),
        _ => text_val(r.try_get_unchecked::<Vec<u8>, usize>(i)?),
    })
}

// MySQL also marks text of a binary collation (`utf8mb4_0900_bin`) BINARY, so text and blob look
// alike; the tables hold no BLOB column, and `Vec<u8>` reads either, so every string is TEXT.

fn pg_val(r: &sqlx::postgres::PgRow, i: usize) -> Result<Val> {
    let raw = r.try_get_raw(i)?;
    if raw.is_null() {
        return Ok(Val::Null);
    }
    let name = raw.type_info().name().to_string();
    Ok(match name.as_str() {
        "INT8" => Val::Int(r.try_get_unchecked::<i64, usize>(i)?),
        "INT4" => Val::Int(r.try_get_unchecked::<i32, usize>(i)? as i64),
        "INT2" => Val::Int(r.try_get_unchecked::<i16, usize>(i)? as i64),
        "OID" => Val::Int(r.try_get_unchecked::<sqlx::postgres::types::Oid, usize>(i)?.0 as i64),
        "BOOL" => Val::Int(r.try_get_unchecked::<bool, usize>(i)? as i64),
        "FLOAT8" => Val::Real(r.try_get_unchecked::<f64, usize>(i)?),
        "FLOAT4" => Val::Real(r.try_get_unchecked::<f32, usize>(i)? as f64),
        "NUMERIC" => decimal_val(&r.try_get_unchecked::<sqlx::types::BigDecimal, usize>(i)?.to_string()),
        "BYTEA" => Val::Blob(r.try_get_unchecked::<Vec<u8>, usize>(i)?),
        _ => text_val(r.try_get_unchecked::<String, usize>(i)?.into_bytes()),
    })
}

/// Client text as MySQL and PostgreSQL can hold it: valid UTF-8 without NUL. Other bytes (and
/// characters in the private range `rawstr` uses) are mapped as `rawstr` maps them, and
/// `text_val` maps them back, so every backend returns SQLite's bytes.
pub fn store_text(b: &[u8]) -> String {
    match std::str::from_utf8(b) {
        Ok(s) if !s.contains('\0') && !s.chars().any(|c| c as u32 >= 0x10FF00) => s.to_string(),
        _ => {
            let e = unlight_protocol::rawstr::encode(b);
            if e.contains('\0') {
                e.replace('\0', "\u{10FF00}")
            } else {
                e
            }
        }
    }
}

fn bind_sqlite<'q>(
    q: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>,
    a: &Arg,
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>> {
    match a {
        Arg::Null => q.bind(None::<i64>),
        Arg::Int(i) => q.bind(*i),
        Arg::Real(f) => q.bind(*f),
        Arg::Text(s) => q.bind(s.clone()),
        Arg::Blob(b) => q.bind(b.clone()),
    }
}

fn bind_mysql<'q>(
    q: sqlx::query::Query<'q, sqlx::MySql, sqlx::mysql::MySqlArguments>,
    a: &Arg,
) -> sqlx::query::Query<'q, sqlx::MySql, sqlx::mysql::MySqlArguments> {
    match a {
        Arg::Null => q.bind(None::<i64>),
        Arg::Int(i) => q.bind(*i),
        Arg::Real(f) => q.bind(*f),
        Arg::Text(s) => q.bind(store_text(s.as_bytes())),
        Arg::Blob(b) => q.bind(store_text(b)),
    }
}

/// A NULL parameter of type `unknown`: PostgreSQL takes the type from where it is used.
struct PgNull;

impl sqlx::Type<sqlx::Postgres> for PgNull {
    fn type_info() -> sqlx::postgres::PgTypeInfo {
        sqlx::postgres::PgTypeInfo::with_oid(sqlx::postgres::types::Oid(705))
    }
}

impl sqlx::Encode<'_, sqlx::Postgres> for PgNull {
    fn encode_by_ref(&self, _: &mut sqlx::postgres::PgArgumentBuffer) -> std::result::Result<sqlx::encode::IsNull, BoxErr> {
        Ok(sqlx::encode::IsNull::Yes)
    }
}

fn bind_pg<'q>(
    q: sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>,
    a: &Arg,
) -> sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments> {
    match a {
        Arg::Null => q.bind(PgNull),
        Arg::Int(i) => q.bind(*i),
        Arg::Real(f) => q.bind(*f),
        Arg::Text(s) => q.bind(store_text(s.as_bytes())),
        Arg::Blob(b) => q.bind(store_text(b)),
    }
}

// ---------------------------------------------------------------------------------------------
// Connecting

/// How a database is named on the command line: a path (SQLite), or a URL
/// `sqlite://`, `mysql://`, `postgres://` / `postgresql://`, `supabase://`.
#[derive(Clone, Debug)]
pub struct DbUrl {
    pub backend: Backend,
    pub url: String,
    /// Supabase: TLS required, and no named prepared statements (its transaction pooler).
    pub supabase: bool,
}

impl DbUrl {
    pub fn parse(s: &str) -> DbUrl {
        let lower = s.to_ascii_lowercase();
        if lower.starts_with("mysql://") || lower.starts_with("mariadb://") {
            DbUrl { backend: Backend::MySql, url: s.to_string(), supabase: false }
        } else if lower.starts_with("postgres://") || lower.starts_with("postgresql://") {
            DbUrl { backend: Backend::Postgres, url: s.to_string(), supabase: false }
        } else if lower.starts_with("supabase://") {
            DbUrl { backend: Backend::Postgres, url: format!("postgres://{}", &s["supabase://".len()..]), supabase: true }
        } else if let Some(p) = s.strip_prefix("sqlite://") {
            DbUrl { backend: Backend::Sqlite, url: p.to_string(), supabase: false }
        } else {
            DbUrl { backend: Backend::Sqlite, url: s.to_string(), supabase: false }
        }
    }
}

pub async fn connect_url(u: &DbUrl, max: u32) -> anyhow::Result<Pool> {
    use std::str::FromStr;
    match u.backend {
        Backend::Sqlite => unreachable!("SQLite is opened by db::connect_with"),
        Backend::MySql => {
            let opts = sqlx::mysql::MySqlConnectOptions::from_str(&u.url)?
                .charset("utf8mb4")
                // sqlx does not know utf8mb4_0900_bin by name: the session switches to it below
                .collation("utf8mb4_bin")
                .pipes_as_concat(true)
                .no_engine_substitution(true)
                .timezone(Some("+00:00".into()));
            let pool = sqlx::mysql::MySqlPoolOptions::new()
                .max_connections(max)
                .max_lifetime(None)
                .idle_timeout(None)
                .after_connect(|c, _| {
                    Box::pin(async move {
                        use sqlx::Executor as _;
                        // SQLite: `'\'` is a backslash, `||` concatenates, any value can be stored
                        // but a wrong one fails loudly here instead of being changed.
                        c.execute(
                            "SET SESSION sql_mode = 'PIPES_AS_CONCAT,NO_BACKSLASH_ESCAPES,STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,ONLY_FULL_GROUP_BY'",
                        )
                        .await?;
                        // byte order, and no padding: 'a' and 'a ' differ as in SQLite
                        c.execute("SET NAMES utf8mb4 COLLATE utf8mb4_0900_bin").await?;
                        c.execute("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED").await?;
                        Ok(())
                    })
                })
                .connect_with(opts)
                .await?;
            Ok(Pool::from_mysql(pool))
        }
        Backend::Postgres => {
            let mut opts = sqlx::postgres::PgConnectOptions::from_str(&u.url)?;
            if u.supabase {
                if !u.url.contains("sslmode=") {
                    opts = opts.ssl_mode(sqlx::postgres::PgSslMode::Require);
                }
                opts = opts.statement_cache_capacity(0);
            }
            let pool = sqlx::postgres::PgPoolOptions::new()
                .max_connections(max)
                .max_lifetime(None)
                .idle_timeout(None)
                .after_connect(|c, _| {
                    Box::pin(async move {
                        use sqlx::Executor as _;
                        c.execute("SET client_min_messages = warning").await?;
                        Ok(())
                    })
                })
                .connect_with(opts)
                .await?;
            Ok(Pool::from_pg(pool, !u.supabase))
        }
    }
}

#[cfg(test)]
mod inline_tests {
    use super::{pg_inline, Arg};

    #[test]
    fn literals() {
        let q = "SELECT '$1', \"a$1\", $1, $2, $3, $4 -- $1\n, $10";
        let args = [Arg::Text("it's \\ok".into()), Arg::Int(-5), Arg::Real(1.5), Arg::Null];
        assert_eq!(
            pg_inline(q, &args),
            "SELECT '$1', \"a$1\", E'it''s \\\\ok', CAST(-5 AS BIGINT), CAST('1.5' AS DOUBLE PRECISION), NULL -- $1\n, NULL"
        );
    }
}
