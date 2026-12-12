//! M13: support and backup. Account reissue requests (`reissue_requests`, written by the
//! original's account web pages, which the new deployment does not run, so usually empty), a
//! fingerprint of the whole database (the `dump-db` text of each table, hashed: two databases
//! with equal fingerprints hold the same rows), and a backup to download: every table copied into
//! a fresh SQLite file in the original schema (`pull-sqlite`), which the servers can run on
//! directly (`--db backup.db`).

use std::io::Write as _;

use axum::extract::{Query, State as S};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use sha2::Digest as _;

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{paged, PageQ};
use crate::State;

static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub fn routes() -> Router<State> {
    Router::new()
        .route("/support/reissue", get(reissue))
        .route("/backup/fingerprint", get(fingerprint))
        .route("/backup/download", get(download))
}

async fn reissue(st: S<State>, op: Operator, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M13", Tier::Read)?;
    let cols = ["id", "email", "player_id", "status", "limit_at", "created_at", "updated_at"];
    Ok(Json(paged(&st.pool, &cols.join(", "), "FROM reissue_requests", "id DESC", &[], &p, &cols).await?))
}

/// Splits the `dump-db` text by table and hashes each.
struct Hasher {
    tables: Vec<(String, u64, sha2::Sha256)>,
    all: sha2::Sha256,
    line: Vec<u8>,
}

impl Hasher {
    fn take_line(&mut self) {
        let line = std::mem::take(&mut self.line);
        if let Some(rest) = line.strip_prefix(b"## ") {
            let name = String::from_utf8_lossy(rest.split(|b| *b == b' ').next().unwrap_or(b"")).into_owned();
            self.tables.push((name, 0, sha2::Sha256::new()));
        }
        if let Some(t) = self.tables.last_mut() {
            if !line.starts_with(b"## ") {
                t.1 += 1;
            }
            t.2.update(&line);
            t.2.update(b"\n");
        }
        self.all.update(&line);
        self.all.update(b"\n");
    }
}

impl std::io::Write for Hasher {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        for &b in buf {
            if b == b'\n' {
                self.take_line();
            } else {
                self.line.push(b);
            }
        }
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn hex(d: impl AsRef<[u8]>) -> String {
    d.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

async fn fingerprint(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M13", Tier::Read)?;
    let _busy = BUSY.try_lock().map_err(|_| ApiError::bad("備份或指紋正在進行，請稍候"))?;
    // the console's own tables and the cache table are not game data
    let skip = ["admin_audit_logs", "admin_grants", "admin_serial_batches", "admin_script_runs", "admin_news", "admin_restarts", "admin_bans", "admin_seen_ips", "rs_cache"];
    // dump_db writes to a `dyn Write`, which a request's future cannot hold: run it on its own thread
    let pool = st.pool.clone();
    let handle = tokio::runtime::Handle::current();
    let h = tokio::task::spawn_blocking(move || -> anyhow::Result<Hasher> {
        let mut h = Hasher { tables: Vec::new(), all: sha2::Sha256::new(), line: Vec::new() };
        handle.block_on(unlight_server::db::copy::dump_db(&pool, &mut h, &skip))?;
        Ok(h)
    })
    .await
    .map_err(|e| anyhow::anyhow!(e))??;
    let tables: Vec<Value> = h.tables.iter().map(|(n, rows, d)| json!({ "table": n, "rows": rows, "sha256": hex(d.clone().finalize()) })).collect();
    Ok(Json(json!({ "sha256": hex(h.all.finalize()), "tables": tables, "backend": st.pool.backend().name() })))
}

async fn download(st: S<State>, op: Operator) -> ApiResult<Response> {
    op.require(&st, "M13", Tier::Read)?;
    let _busy = BUSY.try_lock().map_err(|_| ApiError::bad("備份或指紋正在進行，請稍候"))?;
    let stamp = chrono::Utc::now() + chrono::Duration::hours(st.cfg.tz_offset_hours);
    let name = format!("unlight-backup-{}.db", stamp.format("%Y%m%d-%H%M"));
    let path = std::env::temp_dir().join(format!("{}-{}", std::process::id(), name));
    let path_s = path.to_string_lossy().into_owned();
    let result: anyhow::Result<Vec<u8>> = async {
        let file = unlight_server::db::connect_with(&path_s, 1).await?;
        unlight_server::db::create_schema(&file).await?;
        unlight_server::db::mirror::pull_sqlite(&st.pool, &file).await?;
        file.close().await;
        let raw = std::fs::read(&path)?;
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        gz.write_all(&raw)?;
        Ok(gz.finish()?)
    }
    .await;
    let _ = std::fs::remove_file(&path);
    let body = result?;
    audit::record(&st.pool, Entry { email: &op.email, module: "M13", action: "backup", target: name.clone(), detail: json!({ "bytes": body.len() }), result: "ok" })
        .await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/gzip".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}.gz\"")),
        ],
        body,
    )
        .into_response())
}
