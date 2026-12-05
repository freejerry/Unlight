use std::time::Duration;

use tokio::net::TcpListener;
use unlight_protocol::quest::{Request, Response};
use unlight_protocol::Crypt;
use unlight_server::client::Client;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::rule::rng::kernel_srand;
use unlight_server::services::quest::QuestServer;
use unlight_server::session::ClientKeys;

async fn recv(client: &mut Client) -> anyhow::Result<Response> {
    let frame = client.recv(Duration::from_secs(3)).await?.expect("Quest reply");
    Ok(Response::decode(frame.cmd, &frame.body)?)
}

#[tokio::test]
async fn noncombat_land_preserves_the_next_quest_draw() -> anyhow::Result<()> {
    // This test owns its process and database, including the shared quest RNG.
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    let pool = sqlx::sqlite::SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await?;
    db::create_schema(&pool).await?;
    db::cache::ensure(&pool).await?;
    sqlx::raw_sql(include_str!("fixtures/quest-empty-land.sql")).execute(&pool).await?;
    db::duel_load::initialize_cpu_decks(&pool).await?;

    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let mut client = Client::connect(&listener.local_addr()?.to_string()).await?;
    let server = tokio::spawn(serve(QuestServer::new(pool.clone(), ClientKeys::default()), listener));
    client.send(&Request::Negotiation { uid: 1 }.encode()).await?;
    client.crypt = Crypt::from_hex("1234567890abcdef");
    let Response::NegoCert { ok, crypted_sign } = recv(&mut client).await? else {
        panic!("expected valid Quest negotiation")
    };
    client.send(&Request::Login { ok, crypted_sign }.encode()).await?;
    assert!(matches!(recv(&mut client).await?, Response::LoginCert { .. }));
    assert!(matches!(recv(&mut client).await?, Response::ScActioncardLength { .. }));
    assert!(matches!(recv(&mut client).await?, Response::ScGetQuest { inv_id: 1, .. }));

    // Ruby 015d92e selects quests 2 and 4 for the same commands, fixture, and initial seed.
    kernel_srand(7);
    client.send(&Request::CsQuestNextLand { inv_id: 1, deck_index: 1, next_no: 0 }.encode()).await?;
    assert_eq!(recv(&mut client).await?, Response::ScNextSuccess { next_no: 0 });
    assert_eq!(recv(&mut client).await?, Response::ScQuestMapProgressUpdate { inv_id: 1, progress: 1 });
    client.send(&Request::CsGetQuest { quest_map_id: 1, find_time: 0 }.encode()).await?;
    assert!(matches!(recv(&mut client).await?, Response::ScEnergyInfo { energy: 4, .. }));
    assert_eq!(
        recv(&mut client).await?,
        Response::ScGetQuest { inv_id: 2, quest_id: 2, find_at: 0, pow: 100, state: 0, ba_name: b"n".to_vec() }
    );

    client.send(&Request::CsQuestNextLand { inv_id: 1, deck_index: 1, next_no: 3 }.encode()).await?;
    assert_eq!(recv(&mut client).await?, Response::ScNextSuccess { next_no: 3 });
    assert_eq!(recv(&mut client).await?, Response::ScQuestMapProgressUpdate { inv_id: 1, progress: 9 });
    assert_eq!(recv(&mut client).await?, Response::ScUpdateGems { gems: 7 });
    assert_eq!(recv(&mut client).await?, Response::ScGetQuestTreasure { r#type: 5, c_type: 0, value: 7 });

    client.send(&Request::CsGetQuest { quest_map_id: 1, find_time: 0 }.encode()).await?;
    assert!(matches!(recv(&mut client).await?, Response::ScEnergyInfo { energy: 3, .. }));
    assert_eq!(
        recv(&mut client).await?,
        Response::ScGetQuest { inv_id: 3, quest_id: 4, find_at: 0, pow: 100, state: 0, ba_name: b"n".to_vec() }
    );

    let rows: Vec<(i64, i64, i64, i64)> =
        sqlx::query_as("SELECT id, quest_id, status, progress FROM avatar_quest_inventories ORDER BY id")
            .fetch_all(&pool)
            .await?;
    assert_eq!(rows, [(1, 1, 2, 9), (2, 2, 0, 0), (3, 4, 0, 0)]);
    server.abort();
    Ok(())
}
