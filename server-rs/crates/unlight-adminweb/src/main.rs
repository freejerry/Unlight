//! `unlight-adminweb`: the game admin console's API (see `admin-web/README.md`).
//!
//! It reads the game database and, from phase 2 on, writes only through entry points the original
//! server itself reads (compensation, notices, serials, the operator scripts). It never changes
//! how the game behaves. It listens on a loopback address; the deployment's gateway forwards
//! `/admin/api/` to it, and every request must carry the shared token the Cloudflare Pages
//! function adds after Cloudflare Access let the operator in.

use std::sync::Arc;

use clap_lite::Args;

mod audit;
mod auth;
mod clap_lite;
mod error;
mod modules;
mod rows;
mod ui;

pub use error::ApiError;

pub struct AppState {
    pub pool: unlight_server::db::sql::DbPool,
    pub cfg: auth::Config,
    /// The database URL, for the operator scripts (M10).
    pub db_url: String,
}

pub type State = Arc<AppState>;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt().with_env_filter(tracing_subscriber::EnvFilter::from_default_env()).init();
    let args = Args::from_env()?;
    let cfg = auth::Config::from_env(args.insecure_dev)?;
    // Two connections: the console is one operator; the game keeps the rest of the pooler.
    let pool = unlight_server::db::connect_with(&args.db, 2).await?;
    audit::ensure_table(&pool).await?;
    let state: State = Arc::new(AppState { pool, cfg, db_url: args.db.clone() });
    modules::restarts::spawn_loop(state.clone());
    let app = modules::router(state.clone(), args.ui_dir.clone());
    let listener = tokio::net::TcpListener::bind(&args.bind).await?;
    tracing::info!("unlight-adminweb listening on {}", args.bind);
    axum::serve(listener, app).await?;
    Ok(())
}
