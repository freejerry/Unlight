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
    let frame = client
        .recv(Duration::from_secs(3))
        .await?
        .expect("Quest reply");
    Ok(Response::decode(frame.cmd, &frame.body)?)
}

#[tokio::test]
async fn fallback_quest_preserves_the_following_search_draw() -> anyhow::Result<()> {
    // This integration test owns its process and RNG.
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await?;
    db::create_schema(&pool).await?;
    db::cache::ensure(&pool).await?;
    sqlx::raw_sql(include_str!("fixtures/quest-empty-selection.sql"))
        .execute(&pool)
        .await?;

    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let mut client = Client::connect(&listener.local_addr()?.to_string()).await?;
    let server = tokio::spawn(serve(
        QuestServer::new(pool.clone(), ClientKeys::default()),
        listener,
    ));
    client
        .send(&Request::Negotiation { uid: 1 }.encode())
        .await?;
    client.crypt = Crypt::from_hex("1234567890abcdef");
    let Response::NegoCert { ok, crypted_sign } = recv(&mut client).await? else {
        panic!("expected valid Quest negotiation");
    };
    client
        .send(&Request::Login { ok, crypted_sign }.encode())
        .await?;
    assert!(matches!(
        recv(&mut client).await?,
        Response::LoginCert { .. }
    ));
    assert!(matches!(
        recv(&mut client).await?,
        Response::ScActioncardLength { .. }
    ));

    kernel_srand(1);
    // Stock Ruby returns the fallback for the empty map and quest 3 for the regular map.
    for (map, id, expected, ap) in [(5006, 1, 1, 4), (1, 2, 3, 3)] {
        client
            .send(
                &Request::CsGetQuest {
                    quest_map_id: map,
                    find_time: 0,
                }
                .encode(),
            )
            .await?;
        assert!(
            matches!(recv(&mut client).await?, Response::ScEnergyInfo { energy, .. } if energy == ap)
        );
        assert_eq!(
            recv(&mut client).await?,
            Response::ScGetQuest {
                inv_id: id,
                quest_id: expected,
                find_at: 0,
                pow: 100,
                state: 0,
                ba_name: b"n".to_vec()
            }
        );
    }
    let quests: Vec<(i64, i64)> =
        sqlx::query_as("SELECT id, quest_id FROM avatar_quest_inventories ORDER BY id")
            .fetch_all(&pool)
            .await?;
    assert_eq!(quests, [(1, 1), (2, 3)]);
    server.abort();
    Ok(())
}
