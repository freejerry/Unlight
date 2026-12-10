//! Operator scripts of the original server (`app/server/script/*.rb`).

use clap::{Parser, Subcommand};
use unlight_server::{db, scripts};

#[derive(Parser)]
#[command(version)]
struct Args {
    /// The database: a SQLite file (app/server/data/game_dev2.db), or a `sqlite://`, `mysql://`,
    /// `postgres://` or `supabase://` URL.
    #[arg(long, env = "UNLIGHT_DB")]
    db: String,
    #[command(subcommand)]
    script: Script,
}

#[derive(Subcommand)]
enum Script {
    /// `script/update_ranking.rb`: weekly duel, estimation and total event rankings.
    UpdateRanking,
    /// `script/extend_limit.rb`: extend sale, timed part and profound limits by hours.
    ExtendLimit,
    /// `script/extend_parts_limit.rb`.
    ExtendPartsLimit,
    /// `script/extend_sale_limit.rb`.
    ExtendSaleLimit,
    /// `script/delete_rental_card.rb` (stops at the missing `script/sql_create.rb`, like the original).
    DeleteRentalCard,
    /// `script/check_combine_weapons_param.rb` (stops at the missing `script/sql_create.rb`, like the original).
    CheckCombineWeaponsParam,
    /// `script/create_event_profound.rb` (`PRF_AUTO_CREATE_EVENT_FLAG` is false: nothing happens).
    CreateEventProfound,
    /// `script/delete_all_cpu_data.rb`: delete the CPU player's `Monster: n` decks.
    DeleteAllCpuData,
    /// `script/debug_item_ins.rb`: give an avatar a number of items.
    DebugItemIns,
    /// `script/import_csv_data.rb [-n|-r]` (run from the server directory; behaves as the original does on SQLite).
    ImportCsvData {
        #[arg(allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// `script/backup_db.rb [-j] [-s]` (run from the server directory): master tables to `./data/backup`.
    BackupDb {
        #[arg(allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// `script/bp_ranking_reward.rb`: BP ranking rewards and the season resets.
    BpRankingReward,
    /// `script/event_ranking_reward.rb` (ends in the original's exceptions).
    EventRankingReward,
    /// `script/ranking_event_reward.rb`: list the mini raid event rewards reached.
    RankingEventReward,
    /// `script/reset_model.rb <model>`: drop and recreate one model's table.
    ResetModel { model: Option<String> },
    /// `script/update_const_keys.rb`: write new client keys (does not open the database).
    UpdateConstKeys,
    /// Not an original script: copy the SQLite database FROM (tables, rows, indexes, AUTOINCREMENT
    /// counters) into the empty database `--db` (MySQL, PostgreSQL, Supabase or SQLite).
    CopyDb {
        #[arg(long)]
        from: String,
    },
    /// Not an original script: print every table of `--db` in a fixed form, to compare two databases.
    DumpDb {
        /// Tables to leave out.
        #[arg(long)]
        skip: Vec<String>,
    },
    /// Not an original script: run SQLite-dialect statements (JSON lines on stdin) on `--db`.
    SqlBridge,
    /// Not an original script: run one SQLite-dialect statement on `--db`, printing rows as `a|b|c`.
    Sql { statement: String },
    /// Not an original script: overwrite the rows of a SQLite file with the rows of `--db`.
    PullSqlite {
        #[arg(long)]
        into: String,
    },
    /// Not an original script: write the rows of a SQLite file that differ into `--db`.
    PushSqlite {
        #[arg(long)]
        from: String,
    },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let args = Args::parse();
    if let Script::UpdateConstKeys = args.script {
        return scripts::update_const_keys();
    }
    if let Script::CopyDb { from } = &args.script {
        let src = db::connect(from).await?;
        let dst = db::connect(&args.db).await?;
        return db::copy::copy_db(&src, &dst).await;
    }
    if let Script::DumpDb { skip } = &args.script {
        let pool = db::connect(&args.db).await?;
        let skip: Vec<&str> = skip.iter().map(String::as_str).collect();
        let mut out = std::io::BufWriter::new(std::io::stdout().lock());
        return db::copy::dump_db(&pool, &mut out, &skip).await;
    }
    match &args.script {
        Script::SqlBridge => return db::mirror::bridge(&db::connect(&args.db).await?).await,
        Script::Sql { statement } => {
            let pool = db::connect(&args.db).await?;
            let rows = db::sql::query(statement).fetch_all(&pool).await?;
            for r in rows {
                let cells: Vec<String> = r
                    .values()
                    .iter()
                    .map(|v| match v {
                        db::sql::Val::Null => String::new(),
                        db::sql::Val::Int(i) => i.to_string(),
                        db::sql::Val::Real(f) => db::sql::sqlite_real_text(*f),
                        db::sql::Val::Text(b) | db::sql::Val::Blob(b) => String::from_utf8_lossy(b).into_owned(),
                    })
                    .collect();
                println!("{}", cells.join("|"));
            }
            return Ok(());
        }
        Script::PullSqlite { into } => {
            return db::mirror::pull_sqlite(&db::connect(&args.db).await?, &db::connect_with(into, 1).await?).await;
        }
        Script::PushSqlite { from } => {
            let n = db::mirror::push_sqlite(&db::connect_with(from, 1).await?, &db::connect(&args.db).await?).await?;
            eprintln!("{n} rows changed");
            return Ok(());
        }
        _ => {}
    }
    let pool = db::connect(&args.db).await?;
    // Every script requires `unlight`, which loads the models like a server does.
    db::cache::ensure(&pool).await?;
    db::cache::flush_all(&pool).await?;
    // Loading the models creates missing tables and columns.
    db::ensure_models(&pool).await?;
    db::ranking::initialize(&pool).await?;
    match args.script {
        Script::UpdateRanking => db::ranking_update::update_ranking(&pool).await?,
        Script::ExtendLimit => scripts::extend_limit(&pool).await?,
        Script::ExtendPartsLimit => scripts::extend_parts_limit(&pool).await?,
        Script::ExtendSaleLimit => scripts::extend_sale_limit(&pool).await?,
        Script::DeleteRentalCard => scripts::missing_sql_create("delete_rental_card.rb", 4)?,
        Script::CheckCombineWeaponsParam => scripts::missing_sql_create("check_combine_weapons_param.rb", 5)?,
        Script::CreateEventProfound => {}
        Script::DeleteAllCpuData => scripts::delete_all_cpu_data(&pool).await?,
        Script::DebugItemIns => scripts::debug_item_ins(&pool).await?,
        Script::ImportCsvData { args } => scripts::import_csv_data(&pool, &args).await?,
        Script::BackupDb { args } => scripts::backup_db(&pool, &args).await?,
        Script::BpRankingReward => scripts::bp_ranking_reward(&pool).await?,
        Script::EventRankingReward => scripts::event_ranking_reward()?,
        Script::RankingEventReward => scripts::ranking_event_reward(&pool).await?,
        Script::ResetModel { model } => scripts::reset_model(&pool, model.as_deref()).await?,
        Script::UpdateConstKeys
        | Script::CopyDb { .. }
        | Script::DumpDb { .. }
        | Script::SqlBridge
        | Script::Sql { .. }
        | Script::PullSqlite { .. }
        | Script::PushSqlite { .. } => unreachable!(),
    }
    Ok(())
}
