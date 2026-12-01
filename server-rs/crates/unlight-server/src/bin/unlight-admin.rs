//! Operator scripts of the original server (`app/server/script/*.rb`).

use clap::{Parser, Subcommand};
use unlight_server::db;

#[derive(Parser)]
#[command(version)]
struct Args {
    /// Original SQLite database (app/server/data/game_dev2.db).
    #[arg(long)]
    db: String,
    #[command(subcommand)]
    script: Script,
}

#[derive(Subcommand)]
enum Script {
    /// `script/update_ranking.rb`: weekly duel, estimation and total event rankings.
    UpdateRanking,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let args = Args::parse();
    let pool = db::connect(&args.db).await?;
    // Every script requires `unlight`, which loads the models like a server does.
    db::cache::ensure(&pool).await?;
    db::cache::flush_all(&pool).await?;
    db::ranking::initialize(&pool).await?;
    match args.script {
        Script::UpdateRanking => db::ranking_update::update_ranking(&pool).await?,
    }
    Ok(())
}
