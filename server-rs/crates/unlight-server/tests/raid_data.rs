use std::time::Duration;

use tokio::net::TcpListener;
use unlight_protocol::raid_data::{Request, Response};
use unlight_protocol::Crypt;
use unlight_server::client::Client;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::rule::rng::kernel_srand;
use unlight_server::services::raid_data::RaidDataServer;
use unlight_server::session::ClientKeys;
use unlight_server::time;

async fn recv(client: &mut Client) -> anyhow::Result<Response> {
    let frame = client.recv(Duration::from_secs(3)).await?.expect("RaidData reply");
    Ok(Response::decode(frame.cmd, &frame.body)?)
}

#[tokio::test]
async fn unavailable_event_detector_preserves_the_next_vortex_draw() -> anyhow::Result<()> {
    // This test owns its process, DB, and RNG.
    unsafe {
        std::env::set_var("UNLIGHT_MEMCACHE", "sqlite");
        std::env::set_var("TZ", "UTC");
    }
    time::set_test_clock(Some(1_700_000_000_000_000));
    let pool = unlight_server::db::fresh_db(":memory:", 1).await?;
    db::create_schema(&pool).await?;
    db::cache::ensure(&pool).await?;
    unlight_server::db::sql::raw_sql(include_str!("fixtures/raid-detectors.sql")).execute(&pool).await?;

    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let mut client = Client::connect(&listener.local_addr()?.to_string()).await?;
    let server = tokio::spawn(serve(RaidDataServer::new(pool.clone(), ClientKeys::default()), listener));
    client.send(&Request::Negotiation { uid: 1 }.encode()).await?;
    client.crypt = Crypt::from_hex("1234567890abcdef");
    let Response::NegoCert { ok, crypted_sign } = recv(&mut client).await? else {
        panic!("expected valid RaidData negotiation")
    };
    client.send(&Request::Login { ok, crypted_sign }.encode()).await?;
    assert!(matches!(recv(&mut client).await?, Response::LoginCert { .. }));
    assert_eq!(recv(&mut client).await?, Response::ScResendProfoundInventoryFinish);

    kernel_srand(7);
    client.send(&Request::CsAvatarUseItem { inv_id: 1 }.encode()).await?;
    assert_eq!(recv(&mut client).await?, Response::ScErrorNo { error_type: 101 });
    client.send(&Request::CsAvatarUseItem { inv_id: 2 }.encode()).await?;
    // The stock Ruby controller selected this boss and coordinate with the same fixture and seed.
    assert_eq!(
        recv(&mut client).await?,
        Response::ScResendProfoundInventory {
            data_id: 1016,
            hash: b"9c7da999027".to_vec(),
            close_at: b"Wed Nov 15 04:13:20 UTC 2023".to_vec(),
            created_at: b"Tue Nov 14 22:13:20 UTC 2023".to_vec(),
            state: 0,
            map_id: 7,
            pos_idx: 8,
            copy_type: 1,
            set_defeat_reward: true,
            now_damage: 0,
            finder_id: 1,
            finder_name: b"Raid player".to_vec(),
            inv_id: 1,
            profound_id: 1,
            deck_id: 0,
            chara_card_dmg_1: 0,
            chara_card_dmg_2: 0,
            chara_card_dmg_3: 0,
            damage_count: 0,
            inv_state: 2,
            deck_status: 0,
        }
    );
    assert_eq!(recv(&mut client).await?, Response::ScResendProfoundInventoryFinish);
    assert_eq!(recv(&mut client).await?, Response::ScUseItem { inv_id: 2 });

    let items: Vec<(i64, i64)> = unlight_server::db::sql::query_as("SELECT id, state FROM item_inventories ORDER BY id").fetch_all(&pool).await?;
    assert_eq!(items, [(1, 0), (2, 2)]);
    let profounds: Vec<(i64, i64, i64, String)> =
        unlight_server::db::sql::query_as("SELECT data_id, map_id, pos_idx, profound_hash FROM profounds ORDER BY id").fetch_all(&pool).await?;
    assert_eq!(profounds, [(1016, 7, 8, "9c7da999027".into())]);
    server.abort();
    Ok(())
}
