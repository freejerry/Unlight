//! The console's own audit log (`admin_audit_logs`): one row per write or export, never changed
//! or deleted by the console. The game does not know this table.

use serde_json::Value;
use unlight_server::db::sql::{self, Backend, DbPool};

pub async fn ensure_table(pool: &DbPool) -> anyhow::Result<()> {
    // Written in the SQLite dialect like every statement of the server; the database layer
    // rewrites it for MySQL and PostgreSQL (an identity id there).
    sql::query(
        "CREATE TABLE IF NOT EXISTS admin_audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, \
         email TEXT NOT NULL, module TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL, \
         result TEXT NOT NULL)",
    )
    .execute(pool)
    .await?;
    if pool.backend() == Backend::Postgres {
        // Supabase serves the public schema over its REST API: with row level security on and
        // no policy, only the owner (the servers and this console) reads the table.
        sql::query("ALTER TABLE admin_audit_logs ENABLE ROW LEVEL SECURITY").execute(pool).await?;
    }
    pool.schema_changed();
    Ok(())
}

pub struct Entry<'a> {
    pub email: &'a str,
    pub module: &'a str,
    pub action: &'a str,
    pub target: String,
    pub detail: Value,
    pub result: &'a str,
}

pub async fn record(pool: &DbPool, e: Entry<'_>) -> sql::Result<()> {
    let at = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
    sql::query("INSERT INTO admin_audit_logs (at, email, module, action, target, detail, result) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(at)
        .bind(e.email)
        .bind(e.module)
        .bind(e.action)
        .bind(e.target)
        .bind(e.detail.to_string())
        .bind(e.result)
        .execute(pool)
        .await?;
    Ok(())
}
