use std::sync::Arc;

use clap::{Parser, ValueEnum};
use tokio::net::TcpListener;
use unlight_server::constants::ports;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::services::auth::AuthServer;
use unlight_server::services::data::DataServer;
use unlight_server::services::game::GameServer;
use unlight_server::services::chat::ChatServer;
use unlight_server::services::global_chat::GlobalChatServer;
use unlight_server::services::lobby::LobbyServer;
use unlight_server::services::matching::MatchServer;
use unlight_server::services::quest::QuestServer;
use unlight_server::services::raid::RaidServer;
use unlight_server::services::raid_chat::RaidChatServer;
use unlight_server::services::raid_data::RaidDataServer;
use unlight_server::services::raid_rank::RaidRankServer;
use unlight_server::services::watch::WatchServer;
use unlight_server::session::ClientKeys;

#[derive(Clone, Copy, Debug, ValueEnum)]
enum ServiceKind {
    Auth,
    Chat,
    Data,
    Game,
    GlobalChat,
    Lobby,
    Match,
    Quest,
    Raid,
    RaidChat,
    RaidData,
    RaidRank,
    Watch,
}

/// Rust rewrite of the original Unlight servers.
#[derive(Parser, Debug)]
#[command(version)]
struct Args {
    /// Service to run.
    #[arg(long, value_enum)]
    service: ServiceKind,
    /// The database: a SQLite file (the original app/server/data/game_dev2.db), or a URL
    /// `sqlite://PATH`, `mysql://USER:PASS@HOST/DB`, `postgres://USER:PASS@HOST/DB` or
    /// `supabase://USER:PASS@HOST:PORT/DB` (PostgreSQL over TLS without cached statements, for
    /// Supabase's pooler). The URL can also come from `UNLIGHT_DB` so that a password stays out of `ps`.
    #[arg(long, env = "UNLIGHT_DB")]
    db: String,
    /// TCP port; defaults to the original port for the service (`-p` in Ruby).
    #[arg(short = 'p', long)]
    port: Option<u16>,
    /// Address to bind (Ruby listened on 0.0.0.0).
    #[arg(long, default_value = "0.0.0.0")]
    bind: String,
    /// Create the original schema when the database file does not exist yet (MySQL, PostgreSQL:
    /// when the database has no tables).
    #[arg(long)]
    init_schema: bool,
    /// Auth: maximum online players (`SERVER_USER_LIMIT`), 0 for no limit.
    #[arg(long, default_value_t = unlight_server::constants::SERVER_USER_LIMIT)]
    user_limit: usize,
    /// Auth only: loopback address of the Fluid2 device-session HTTP service.
    #[arg(long, env = "UNLIGHT_WEB_SESSION_ADDR")]
    web_session_addr: Option<std::net::SocketAddr>,
    /// Game, Match, Watch: the original `-i` server id. Ruby passes it to `setup` and never reads it.
    #[arg(short = 'i')]
    server_id: Option<String>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let args = Args::parse();
    unlight_server::net::spawn_signal_watch();
    if args.init_schema {
        if db::sql::DbUrl::parse(&args.db).backend == db::sql::Backend::Sqlite {
            let path = db::sql::DbUrl::parse(&args.db).url;
            if !std::path::Path::new(&path).exists() {
                std::fs::File::create(&path)?;
                db::create_schema(&db::connect(&args.db).await?).await?;
            }
        } else {
            let p = db::connect(&args.db).await?;
            if !db::table_exists(&p, "players").await? {
                db::create_schema(&p).await?;
            }
            p.close().await;
        }
    }
    let pool = db::connect_server(&args.db).await?;
    // `EM.set_descriptor_table_size(10000)` before `EM.run` in every server's entry file.
    unlight_server::net::set_rlimit_nofile(10000);
    // The cache every model shares (memcached in the original).
    db::cache::ensure(&pool).await?;
    db::cache::flush_all(&pool).await?;
    // Loading the models creates missing tables and columns.
    db::ensure_models(&pool).await?;
    // Every original server runs `initialize_ranking` while it loads its models.
    db::ranking::initialize(&pool).await?;
    // The duel engine reads cached models while it runs.
    unlight_server::rule::live::set_pool(pool.clone());
    // Loading feat.rb, passive_skill.rb, charactor.rb and event_card.rb builds the feat
    // checkers, pows, attributes and fillers once, from the rows of that moment.
    let master = match args.service {
        ServiceKind::Game | ServiceKind::Quest | ServiceKind::Raid | ServiceKind::Watch => {
            Some(std::sync::Arc::new(db::duel_load::load_master(&pool).await?))
        }
        _ => None,
    };
    // `XServer.setup` runs from here: its first step traps TERM.
    unlight_server::net::install_term_trap();
    match args.service {
        ServiceKind::Auth => {
            let port = args.port.unwrap_or(ports::AUTH);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let web_listener = if let Some(addr) = args.web_session_addr {
                anyhow::ensure!(addr.ip().is_loopback(), "Fluid2 device sessions must listen on loopback");
                unlight_server::web_session::ensure_tables(&pool).await?;
                Some(TcpListener::bind(addr).await?)
            } else {
                None
            };
            let service: Arc<AuthServer> = AuthServer::with_web_sessions(pool.clone(), args.user_limit, web_listener.is_some()).await?;
            service.spawn_timers();
            if let Some(web_listener) = web_listener {
                tokio::select! {
                    result = serve(service, listener) => result?,
                    result = axum::serve(web_listener, unlight_server::web_session::router(pool.clone())) => result?,
                }
            } else {
                serve(service, listener).await?;
            }
        }
        ServiceKind::Data => {
            // login_cert keys come from UNLIGHT_CONSTDATA_ENCRYPTKEY / UNLIGHT_IMAGEFILE_HASHKEY.
            let port = args.port.unwrap_or(ports::DATA);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = DataServer::new(pool.clone(), ClientKeys::from_env());
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("DataServer: [ShutDown!]");
        }
        ServiceKind::Lobby => {
            let port = args.port.unwrap_or(ports::LOBBY);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = LobbyServer::new(pool.clone(), ClientKeys::from_env());
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("LobbyServer: [ShutDown!]");
        }
        ServiceKind::Quest => {
            db::duel_load::initialize_cpu_decks(&pool).await?;
            let port = args.port.unwrap_or(ports::QUEST);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = QuestServer::new(pool.clone(), ClientKeys::from_env());
            if let Some(m) = master.clone() {
                service.set_master(m);
            }
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("QuestServer: [ShutDown!]");
        }
        ServiceKind::Game => {
            // GameServer.setup: CharaCardDeck::initialize_CPU_deck.
            db::cache::ensure(&pool).await?;
            db::duel_load::initialize_cpu_decks(&pool).await?;
            let port = args.port.unwrap_or(ports::GAME);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = GameServer::new(pool.clone(), ClientKeys::from_env()).await?;
            if let Some(m) = master.clone() {
                service.set_master(m);
            }
            service.spawn_timers();
            tracing::info!("GameServer Start: ip[0.0.0.0] port[{port}]");
            serve(service, listener).await?;
            tracing::info!("GameServer: [ShutDown!]");
        }
        ServiceKind::Match => {
            db::cache::ensure(&pool).await?;
            let port = args.port.unwrap_or(ports::MATCH);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = MatchServer::new(pool.clone(), ClientKeys::from_env(), port);
            service.setup().await?;
            serve(service, listener).await?;
            tracing::info!("MatchServer: [ShutDown!]");
        }
        ServiceKind::GlobalChat => {
            let port = args.port.unwrap_or(ports::GLOBAL_CHAT);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = GlobalChatServer::new(pool.clone(), ClientKeys::from_env());
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("GlobalChatServer: [ShutDown!]");
        }
        ServiceKind::Raid => {
            // RaidServer.setup: CharaCardDeck::initialize_CPU_deck.
            db::duel_load::initialize_cpu_decks(&pool).await?;
            let port = args.port.unwrap_or(ports::RAID);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = RaidServer::new(pool.clone(), ClientKeys::from_env());
            if let Some(m) = master.clone() {
                service.set_master(m);
            }
            service.spawn_timers();
            tracing::info!("RaidServer Start: port[{port}]");
            serve(service, listener).await?;
            tracing::info!("RaidServer: [ShutDown!]");
        }
        ServiceKind::RaidRank => {
            let port = args.port.unwrap_or(ports::RAID_RANK);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = RaidRankServer::new(pool.clone(), ClientKeys::from_env());
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("RaidRankServer: [ShutDown!]");
        }
        ServiceKind::Chat => {
            let port = args.port.unwrap_or(ports::CHAT);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = ChatServer::new(pool.clone(), ClientKeys::from_env());
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("ChatServer: [ShutDown!]");
        }
        ServiceKind::RaidChat => {
            let port = args.port.unwrap_or(ports::RAID_CHAT);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = RaidChatServer::new(pool.clone(), ClientKeys::from_env());
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("RaidChatServer: [ShutDown!]");
        }
        ServiceKind::RaidData => {
            let port = args.port.unwrap_or(ports::RAID_DATA);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = RaidDataServer::new(pool.clone(), ClientKeys::from_env());
            service.spawn_timers();
            serve(service, listener).await?;
            tracing::info!("RaidDataServer: [ShutDown!]");
        }
        ServiceKind::Watch => {
            // WatchServer.setup: CharaCardDeck::initialize_CPU_deck.
            db::cache::ensure(&pool).await?;
            db::duel_load::initialize_cpu_decks(&pool).await?;
            let port = args.port.unwrap_or(ports::WATCH);
            let listener = TcpListener::bind((args.bind.as_str(), port)).await?;
            let service = WatchServer::new(pool.clone(), ClientKeys::from_env());
            if let Some(m) = master.clone() {
                service.set_master(m);
            }
            service.spawn_timers();
            tracing::info!("WatchServer Start: ip[0.0.0.0] port[{port}]");
            serve(service, listener).await?;
            tracing::info!("WatchServer: [ShutDown!]");
        }
    }
    Ok(())
}
