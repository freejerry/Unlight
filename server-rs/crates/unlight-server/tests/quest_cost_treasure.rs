use std::time::Duration;

use tokio::net::TcpListener;
use unlight_protocol::{lobby, quest, Crypt};
use unlight_server::client::Client;
use unlight_server::net::serve;
use unlight_server::services::{lobby::LobbyServer, quest::QuestServer};
use unlight_server::session::ClientKeys;
use unlight_server::{db, time};

const TIMEOUT: Duration = Duration::from_secs(3);

async fn quest_reply(client: &mut Client) -> anyhow::Result<quest::Response> {
    let frame = client.recv(TIMEOUT).await?.expect("Quest reply");
    Ok(quest::Response::decode(frame.cmd, &frame.body)?)
}

async fn lobby_reply(client: &mut Client) -> anyhow::Result<lobby::Response> {
    let frame = client.recv(TIMEOUT).await?.expect("Lobby reply");
    Ok(lobby::Response::decode(frame.cmd, &frame.body)?)
}

async fn quest_login(address: &str) -> anyhow::Result<Client> {
    let mut client = Client::connect(address).await?;
    client
        .send(&quest::Request::Negotiation { uid: 1 }.encode())
        .await?;
    client.crypt = Crypt::from_hex("1234567890abcdef");
    let quest::Response::NegoCert { ok, crypted_sign } = quest_reply(&mut client).await? else {
        panic!("expected Quest negotiation");
    };
    client
        .send(&quest::Request::Login { ok, crypted_sign }.encode())
        .await?;
    assert!(matches!(
        quest_reply(&mut client).await?,
        quest::Response::LoginCert { .. }
    ));
    assert!(matches!(
        quest_reply(&mut client).await?,
        quest::Response::ScActioncardLength { .. }
    ));
    assert!(matches!(
        quest_reply(&mut client).await?,
        quest::Response::ScGetQuest { inv_id: 1, .. }
    ));
    Ok(client)
}

async fn lobby_set_current_deck(address: &str) -> anyhow::Result<()> {
    let mut client = Client::connect(address).await?;
    client
        .send(&lobby::Request::Negotiation { uid: 1 }.encode())
        .await?;
    client.crypt = Crypt::from_hex("1234567890abcdef");
    let lobby::Response::NegoCert { ok, crypted_sign } = lobby_reply(&mut client).await? else {
        panic!("expected Lobby negotiation");
    };
    client
        .send(&lobby::Request::Login { ok, crypted_sign }.encode())
        .await?;
    assert!(matches!(
        lobby_reply(&mut client).await?,
        lobby::Response::LoginCert { .. }
    ));
    client
        .send(&lobby::Request::CsUpdateCurrentDeckIndex { index: 2 }.encode())
        .await?;
    while !matches!(
        lobby_reply(&mut client).await?,
        lobby::Response::ScUpdateCurrentDeckIndex { index: 2 }
    ) {}
    Ok(())
}

async fn next_land(client: &mut Client, next_no: i8) -> anyhow::Result<()> {
    let req = quest::Request::CsQuestNextLand {
        inv_id: 1,
        deck_index: 1,
        next_no,
    };
    client.send(&req.encode()).await?;
    assert_eq!(
        quest_reply(client).await?,
        quest::Response::ScNextSuccess { next_no }
    );
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Switch {
    BeforeFirstChest,
    BetweenChests,
    BetweenChestsAndReconnect,
}

#[tokio::test]
async fn cost_treasures_follow_the_quest_avatars_refresh_boundary() -> anyhow::Result<()> {
    // This integration test owns its process and database clock.
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    time::set_test_clock(Some(1_700_000_000_000_000));

    for (switch, item, gems) in [
        (Switch::BeforeFirstChest, 2, 50),
        (Switch::BetweenChests, 11, 30),
        (Switch::BetweenChestsAndReconnect, 11, 50),
    ] {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await?;
        db::create_schema(&pool).await?;
        db::cache::ensure(&pool).await?;
        sqlx::raw_sql(include_str!("fixtures/quest-cost-treasure.sql"))
            .execute(&pool)
            .await?;
        db::duel_load::initialize_cpu_decks(&pool).await?;

        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let quest_address = listener.local_addr()?.to_string();
        let quest_server = tokio::spawn(serve(
            QuestServer::new(pool.clone(), ClientKeys::default()),
            listener,
        ));
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let lobby_address = listener.local_addr()?.to_string();
        let lobby_server = tokio::spawn(serve(
            LobbyServer::new(pool.clone(), ClientKeys::default()),
            listener,
        ));

        let mut client = quest_login(&quest_address).await?;
        client
            .send(
                &quest::Request::CsQuestStart {
                    inv_id: 1,
                    deck_index: 1,
                }
                .encode(),
            )
            .await?;
        assert!(matches!(
            quest_reply(&mut client).await?,
            quest::Response::ScEnergyInfo { energy: 4, .. }
        ));
        assert_eq!(
            quest_reply(&mut client).await?,
            quest::Response::ScQuestStateUpdate {
                inv_id: 1,
                state: 2,
                quest_id: 1
            }
        );

        if switch == Switch::BeforeFirstChest {
            lobby_set_current_deck(&lobby_address).await?;
        }
        next_land(&mut client, 0).await?;
        assert_eq!(
            quest_reply(&mut client).await?,
            quest::Response::ScQuestMapProgressUpdate {
                inv_id: 1,
                progress: 1
            }
        );
        assert_eq!(
            quest_reply(&mut client).await?,
            quest::Response::ScGetItem {
                inv_id: 1,
                item_id: item
            }
        );
        assert_eq!(
            quest_reply(&mut client).await?,
            quest::Response::ScGetQuestTreasure {
                r#type: 3,
                c_type: 0,
                value: item
            }
        );

        if switch != Switch::BeforeFirstChest {
            lobby_set_current_deck(&lobby_address).await?;
        }
        if switch == Switch::BetweenChestsAndReconnect {
            client.send(&quest::Request::Logout.encode()).await?;
            assert!(client.is_closed(TIMEOUT).await);
            client = quest_login(&quest_address).await?;
            // Revisit the cleared land to restore the current position after a Quest reconnect.
            next_land(&mut client, 0).await?;
        }

        next_land(&mut client, 3).await?;
        assert_eq!(
            quest_reply(&mut client).await?,
            quest::Response::ScQuestMapProgressUpdate {
                inv_id: 1,
                progress: 9
            }
        );
        assert_eq!(
            quest_reply(&mut client).await?,
            quest::Response::ScUpdateGems { gems },
            "{switch:?}"
        );
        assert_eq!(
            quest_reply(&mut client).await?,
            quest::Response::ScGetQuestTreasure {
                r#type: 5,
                c_type: 0,
                value: gems
            }
        );
        while !matches!(
            quest_reply(&mut client).await?,
            quest::Response::ScQuestFinish { result: 0, id: 1 }
        ) {}

        let result: (i64, i64, i64) =
            sqlx::query_as("SELECT current_deck, gems, quest_point FROM avatars WHERE id = 1")
                .fetch_one(&pool)
                .await?;
        assert_eq!(result, (2, i64::from(gems), 12), "{switch:?}");
        quest_server.abort();
        lobby_server.abort();
    }
    Ok(())
}
