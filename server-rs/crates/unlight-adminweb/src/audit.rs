//! The console's own audit log (`admin_audit_logs`): one row per write or export, never changed
//! or deleted by the console. The game does not know this table.

use serde_json::Value;
use unlight_server::db::sql::{self, Backend, DbPool};

/// The console's own tables, in the SQLite dialect like every statement of the server; the
/// database layer rewrites them for MySQL and PostgreSQL (an identity id there). The game
/// never reads them.
const TABLES: &[(&str, &str)] = &[
    (
        "admin_audit_logs",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, email TEXT NOT NULL, module TEXT NOT NULL, \
         action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL, result TEXT NOT NULL",
    ),
    // M5: one row per compensation sent; `targets` lists the avatar ids it was written to.
    (
        "admin_grants",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, email TEXT NOT NULL, reason TEXT NOT NULL, \
         date TEXT NOT NULL, items TEXT NOT NULL, labels TEXT NOT NULL, scope TEXT NOT NULL, targets TEXT NOT NULL, \
         target_count INTEGER NOT NULL, applied INTEGER NOT NULL, revoked_at TEXT, revoked INTEGER",
    ),
    // M7: one row per batch of serials made, with the serials.
    (
        "admin_serial_batches",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, email TEXT NOT NULL, note TEXT NOT NULL, \
         kind TEXT NOT NULL, item_id INTEGER NOT NULL, num INTEGER NOT NULL, pass TEXT NOT NULL, \
         count INTEGER NOT NULL, serials TEXT NOT NULL",
    ),
    // M10: one row per script run, with its whole output.
    (
        "admin_script_runs",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, email TEXT NOT NULL, script TEXT NOT NULL, \
         input TEXT NOT NULL, status TEXT NOT NULL, exit_code INTEGER, output TEXT NOT NULL, finished_at TEXT",
    ),
    // M8: every saved news.xml; the newest published one is served.
    (
        "admin_news",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, email TEXT NOT NULL, note TEXT NOT NULL, \
         fields TEXT NOT NULL, xml TEXT NOT NULL, published INTEGER NOT NULL",
    ),
    // M0: restarts of the game (channels, master data), due at a local hour or at once.
    (
        "admin_restarts",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, email TEXT NOT NULL, reason TEXT NOT NULL, \
         due_at TEXT NOT NULL, state TEXT NOT NULL, done_at TEXT",
    ),
    // M2: players and IPs the gateway refuses.
    (
        "admin_bans",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, email TEXT NOT NULL, kind TEXT NOT NULL, \
         value TEXT NOT NULL, name TEXT NOT NULL, reason TEXT NOT NULL, lifted_at TEXT",
    ),
    // M2: where each player connected from, as the gateway saw it.
    (
        "admin_seen_ips",
        "id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, ip TEXT NOT NULL, \
         first_at TEXT NOT NULL, last_at TEXT NOT NULL, times INTEGER NOT NULL",
    ),
];

pub async fn ensure_table(pool: &DbPool) -> anyhow::Result<()> {
    for (name, cols) in TABLES {
        sql::query(&format!("CREATE TABLE IF NOT EXISTS {name} ({cols})")).execute(pool).await?;
        if pool.backend() == Backend::Postgres {
            // Supabase serves the public schema over its REST API: with row level security on
            // and no policy, only the owner (the servers and this console) reads the table.
            sql::query(&format!("ALTER TABLE {name} ENABLE ROW LEVEL SECURITY")).execute(pool).await?;
        }
    }
    pool.schema_changed();
    Ok(())
}

/// The time as the game stores it (UTC text).
pub fn now_text() -> String {
    chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()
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
    let at = now_text();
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
