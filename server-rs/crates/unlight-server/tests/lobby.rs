//! End-to-end tests of the Rust LobbyServer, logged in through the Rust AuthServer.
//!
//! Set `UNLIGHT_TARGET_AUTH`, `UNLIGHT_TARGET_LOBBY` and `UNLIGHT_TARGET_DB`
//! (the database those servers use) to run the same checks against the
//! original Ruby servers.

use std::time::Duration;

use tokio::net::TcpListener;
use unlight_protocol::{auth, lobby, Crypt};
use unlight_server::client::Client;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::services::auth::AuthServer;
use unlight_server::services::lobby::LobbyServer;
use unlight_server::session::ClientKeys;
use unlight_srp::Srp;

const T: Duration = Duration::from_secs(3);

struct Stack {
    auth: String,
    lobby: String,
    pool: unlight_server::db::sql::DbPool,
    _dir: tempfile::TempDir,
}

async fn start() -> Stack {
    let dir = tempfile::tempdir().unwrap();
    if let (Ok(auth), Ok(lobby), Ok(path)) = (
        std::env::var("UNLIGHT_TARGET_AUTH"),
        std::env::var("UNLIGHT_TARGET_LOBBY"),
        std::env::var("UNLIGHT_TARGET_DB"),
    ) {
        // Each test has its own database: keep the cache in it, not in a shared memcached.
        unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
        let pool = db::connect(&path).await.unwrap();
        return Stack { auth, lobby, pool, _dir: dir };
    }
    let path = dir.path().join("game.db");
    std::fs::File::create(&path).unwrap();
    // Each test has its own database: keep the cache in it, not in a shared memcached.
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    let pool = db::fresh_db(path.to_str().unwrap(), 4).await.unwrap();
    db::create_schema(&pool).await.unwrap();
    // The server binary creates the cache table at start (`cache::ensure`).
    db::cache::ensure(&pool).await.unwrap();
    let la = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ll = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (auth, lobby) = (la.local_addr().unwrap().to_string(), ll.local_addr().unwrap().to_string());
    tokio::spawn(serve(AuthServer::new(pool.clone()).await.unwrap(), la));
    tokio::spawn(serve(LobbyServer::new(pool.clone(), ClientKeys::default()), ll));
    Stack { auth, lobby, pool, _dir: dir }
}

fn uniq(base: &str) -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() % 1_000_000_000_000;
    format!("{base}{t}")
}

/// Register and log in; returns (auth connection kept open, uid, strong key).
async fn login(addr: &str, user: &str) -> (Client, u32, String) {
    let srp = Srp::new();
    let salt = "saltsalt";
    let mut c = Client::connect(addr).await.unwrap();
    let x = srp.private_key(user, "pw", salt);
    let reg = auth::Request::Register {
        name: user.as_bytes().to_vec(),
        email: b"qa@example.invalid".to_vec(),
        salt: salt.as_bytes().to_vec(),
        verifire: srp.verifier(&x).into_bytes(),
        server_type: 0,
    };
    c.send(&reg.encode()).await.unwrap();
    c.recv(T).await.unwrap().unwrap();
    let a = srp.rand_hex();
    let a_pub = srp.client_public_key(&a);
    c.send(&auth::Request::AuthStart { name: user.as_bytes().to_vec(), client_pub_key: a_pub.clone().into_bytes() }.encode())
        .await
        .unwrap();
    let f = c.recv(T).await.unwrap().unwrap();
    let auth::Response::AuthReturn { salt, server_pub_key } = auth::Response::decode(f.cmd, &f.body).unwrap() else {
        panic!()
    };
    let (salt, b_pub) = (String::from_utf8(salt).unwrap(), String::from_utf8(server_pub_key).unwrap());
    let strong = srp.strong_key(&srp.client_session_key(&b_pub, &x, &a, &a_pub));
    let m = srp.matcher(&a_pub, &b_pub, user.as_bytes(), &salt, &strong);
    c.send(&auth::Request::AuthGetMatcher { matcher: m.into_bytes() }.encode()).await.unwrap();
    let f = c.recv(T).await.unwrap().unwrap();
    let auth::Response::AuthCert { uid, .. } = auth::Response::decode(f.cmd, &f.body).unwrap() else { panic!() };
    (c, uid, strong)
}

async fn recv(c: &mut Client, t: Duration) -> Option<lobby::Response> {
    let f = c.recv(t).await.unwrap()?;
    Some(lobby::Response::decode(f.cmd, &f.body).unwrap())
}

/// Give the player an avatar with a binder and one deck, last seen two days ago.
async fn make_avatar(pool: &unlight_server::db::sql::DbPool, uid: u32, name: &str) {
    use unlight_server::db::sql::query;
    // `datetime('now', '-2 days')`, spelled so every backend takes it.
    let two_days_ago = (chrono::Utc::now() - chrono::Duration::days(2)).format("%Y-%m-%d %H:%M:%S").to_string();
    query("UPDATE players SET login_at = ? WHERE id = ?").bind(two_days_ago).bind(uid).execute(pool).await.unwrap();
    let avatar = query(
        "INSERT INTO avatars (name, player_id, server_type, energy, energy_max, current_deck, free_duel_count, friend_max)
           VALUES (?, ?, 0, 5, 5, 1, 0, 10)",
    )
    .bind(name)
    .bind(uid)
    .execute(pool)
    .await
    .unwrap()
    .last_insert_rowid();
    for deck in ["Binder", "Deck 1"] {
        query("INSERT INTO chara_card_decks (avatar_id, name) VALUES (?, ?)").bind(avatar).bind(deck).execute(pool).await.unwrap();
    }
}

/// The weekly records' master rows 288 and 429, kept when they are there already.
async fn weekly_record_rows(pool: &unlight_server::db::sql::DbPool) {
    unlight_server::db::sql::query(
        "INSERT INTO achievements (id) SELECT v FROM (SELECT 288 AS v UNION ALL SELECT 429) t WHERE v NOT IN (SELECT id FROM achievements)",
    )
    .execute(pool)
    .await
    .unwrap();
}

/// Negotiate and log in to the Lobby; returns every reply up to the first quiet moment.
async fn lobby_login(addr: &str, uid: u32, strong: &str) -> (Client, Vec<lobby::Response>) {
    let mut c = Client::connect(addr).await.unwrap();
    c.send(&lobby::Request::Negotiation { uid }.encode()).await.unwrap();
    c.crypt = Crypt::from_hex(strong);
    let Some(lobby::Response::NegoCert { crypted_sign, ok }) = recv(&mut c, T).await else { panic!("nego_cert") };
    c.send(&lobby::Request::Login { ok, crypted_sign }.encode()).await.unwrap();
    let mut got = Vec::new();
    while let Some(r) = recv(&mut c, Duration::from_millis(800)).await {
        got.push(r);
    }
    (c, got)
}

fn names(rs: &[lobby::Response]) -> Vec<&'static str> {
    rs.iter().map(|r| r.name()).collect()
}

/// The first login of a day hands out a login bonus, resets the free duel
/// count, starts the weekly records and ends with `update_check`.
#[tokio::test]
async fn daily_login_bonus_and_update_check() {
    let s = start().await;
    // The weekly records' master rows: `inv.achievement.get_progress` raises without them.
    weekly_record_rows(&s.pool).await;
    let user = uniq("lobby");
    let (_a, uid, strong) = login(&s.auth, &user).await;
    make_avatar(&s.pool, uid, &format!("L{uid}")).await;
    let (_c, got) = lobby_login(&s.lobby, uid, &strong).await;
    let n = names(&got);
    assert_eq!(n[0], "login_cert");
    let bonus = n.iter().position(|x| *x == "sc_login_bonus").expect("login bonus");
    assert_eq!(n[bonus + 1], "sc_free_duel_count_info");
    assert!(matches!(got[bonus + 1], lobby::Response::ScFreeDuelCountInfo { fdc: 3 }));
    let weekly = got.iter().filter(|r| matches!(r, lobby::Response::ScAddNewAchievement { achi_id: 288 | 429 })).count();
    assert_eq!(weekly, 2, "weekly duel and quest records start: {n:?}");
    assert_eq!(&n[n.len() - 4..], ["sc_energy_info", "sc_free_duel_count_info", "sc_get_deck_exp", "sc_deck_level_up"]);

    // A second login the same day gets no bonus.
    drop(_c);
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (_a2, uid2, strong2) = login(&s.auth, &user).await;
    assert_eq!(uid, uid2);
    let (_c2, got2) = lobby_login(&s.lobby, uid2, &strong2).await;
    assert!(!names(&got2).contains(&"sc_login_bonus"), "{:?}", names(&got2));
}

/// Friend requests: own limit, the other side's limit, and blocking.
#[tokio::test]
async fn friend_apply_confirm_and_block() {
    let s = start().await;
    let (_a1, me, strong) = login(&s.auth, &uniq("fme")).await;
    let (_a2, other, _) = login(&s.auth, &uniq("fother")).await;
    make_avatar(&s.pool, me, &format!("M{me}")).await;
    make_avatar(&s.pool, other, &format!("O{other}")).await;
    let (mut c, _) = lobby_login(&s.lobby, me, &strong).await;
    c.send(&lobby::Request::CsFriendApply { id: other }.encode()).await.unwrap();
    assert!(matches!(recv(&mut c, T).await, Some(lobby::Response::ScFriendApplySuccess { id }) if id == other));
    c.send(&lobby::Request::CsFriendApply { id: other }.encode()).await.unwrap();
    assert!(matches!(recv(&mut c, T).await, Some(lobby::Response::ScErrorNo { error_type: 60 })));
    c.send(&lobby::Request::CsBlockApply { id: other }.encode()).await.unwrap();
    assert!(matches!(recv(&mut c, T).await, Some(lobby::Response::ScFriendBlockSuccess { id }) if id == other));
    let (kind,): (i64,) = unlight_server::db::sql::query_as(&format!(
        "SELECT friend_type FROM friend_links WHERE relating_player_id = {me} AND related_player_id = {other}"
    ))
    .fetch_one(&s.pool)
    .await
    .unwrap();
    assert_eq!(kind, 2);
    c.send(&lobby::Request::CsCheckAvatarName { name: format!("O{other}").into_bytes() }.encode()).await.unwrap();
    assert!(matches!(recv(&mut c, T).await, Some(lobby::Response::ScCheckAvatarName { code: 1 })));
}

/// The requester's first capacity read is local to its Lobby connection.
/// The recipient's later inventory change is visible without reconnecting it.
#[tokio::test]
async fn friend_capacity_items_refresh_recipient_but_not_warm_requester() {
    async fn apply(client: &mut Client, id: u32) -> lobby::Response {
        client.send(&lobby::Request::CsFriendApply { id }.encode()).await.unwrap();
        recv(client, T).await.unwrap()
    }

    async fn expand(client: &mut Client, inventory_id: u32) {
        client.send(&lobby::Request::CsAvatarUseItem { inv_id: inventory_id }.encode()).await.unwrap();
        assert_eq!(recv(client, T).await, Some(lobby::Response::ScUpdateFriendMax { friend_max: 2 }));
        assert_eq!(recv(client, T).await, Some(lobby::Response::ScUseItem { inv_id: inventory_id }));
    }

    let s = start().await;
    let (_requester_auth, requester, requester_key) = login(&s.auth, &uniq("fslotsender")).await;
    let (_recipient_auth, recipient, recipient_key) = login(&s.auth, &uniq("fslotreceiver")).await;
    let (_contact_auth, contact, _) = login(&s.auth, &uniq("fslotcontact")).await;
    make_avatar(&s.pool, requester, &format!("SlotSender{requester}")).await;
    make_avatar(&s.pool, recipient, &format!("SlotReceiver{recipient}")).await;
    make_avatar(&s.pool, contact, &format!("SlotContact{contact}")).await;
    unlight_server::db::sql::raw_sql(&format!(
        "UPDATE avatars SET friend_max = 1 WHERE player_id IN ({requester}, {recipient});
         INSERT INTO friend_links (relating_player_id, related_player_id, friend_type)
           VALUES ({requester}, {contact}, 0), ({contact}, {recipient}, 0);
         INSERT INTO avatar_items (id, item_no, kind, duration) VALUES (29, 28, 0, 0);
         INSERT INTO item_inventories (id, avatar_id, avatar_item_id, state)
           SELECT 151, id, 29, 0 FROM avatars WHERE player_id = {requester};
         INSERT INTO item_inventories (id, avatar_id, avatar_item_id, state)
           SELECT 152, id, 29, 0 FROM avatars WHERE player_id = {recipient};"
    )).execute(&s.pool).await.unwrap();

    let (mut sender, _) = lobby_login(&s.lobby, requester, &requester_key).await;
    let (mut receiver, _) = lobby_login(&s.lobby, recipient, &recipient_key).await;
    let own_full = lobby::Response::ScErrorNo { error_type: 63 };
    let other_full = lobby::Response::ScErrorNo { error_type: 64 };
    assert_eq!(apply(&mut sender, recipient).await, own_full);
    expand(&mut sender, 151).await;
    assert_eq!(apply(&mut sender, recipient).await, own_full);

    drop(sender);
    let (mut sender, _) = lobby_login(&s.lobby, requester, &requester_key).await;
    assert_eq!(apply(&mut sender, recipient).await, other_full);
    expand(&mut receiver, 152).await;
    assert_eq!(apply(&mut sender, recipient).await, lobby::Response::ScFriendApplySuccess { id: recipient });

    receiver.send(&lobby::Request::CsFriendConfirm { id: requester }.encode()).await.unwrap();
    assert_eq!(recv(&mut receiver, T).await, Some(lobby::Response::ScFriendConfirmSuccess { id: requester }));
    let relation: i64 = unlight_server::db::sql::query_scalar(
        "SELECT friend_type FROM friend_links WHERE relating_player_id = ? AND related_player_id = ?",
    )
    .bind(requester)
    .bind(recipient)
    .fetch_one(&s.pool)
    .await
    .unwrap();
    assert_eq!(relation, 1);
}

/// A deck acquired through its inventory item can be selected and named on the same connection.
#[tokio::test]
async fn newly_acquired_deck_can_be_selected_and_renamed() {
    let s = start().await;
    weekly_record_rows(&s.pool).await;
    let (_auth, uid, strong) = login(&s.auth, &uniq("deck")).await;
    make_avatar(&s.pool, uid, &format!("D{uid}")).await;
    let avatar_id: i64 = unlight_server::db::sql::query_scalar("SELECT id FROM avatars WHERE player_id = ?")
        .bind(uid)
        .fetch_one(&s.pool)
        .await
        .unwrap();
    // The shipped Book of Cards Lv1 has inventory item id 85 and effect number 84.
    unlight_server::db::sql::query("INSERT INTO avatar_items (id, item_no, duration) SELECT 85, 84, 0 WHERE NOT EXISTS (SELECT 1 FROM avatar_items WHERE id = 85)")
        .execute(&s.pool)
        .await
        .unwrap();
    let inventory_id = unlight_server::db::sql::query("INSERT INTO item_inventories (avatar_id, avatar_item_id) VALUES (?, 85)")
        .bind(avatar_id)
        .execute(&s.pool)
        .await
        .unwrap()
        .last_insert_rowid() as u32;
    let (mut c, _) = lobby_login(&s.lobby, uid, &strong).await;

    c.send(&lobby::Request::CsAvatarUseItem { inv_id: inventory_id }.encode()).await.unwrap();
    let created = recv(&mut c, T).await;
    assert_eq!(
        created,
        Some(lobby::Response::ScCreateDeckSuccess {
            deck_name: b"Deck 2".to_vec(),
            deck_kind: 0,
            deck_level: 1,
            deck_exp: 0,
            deck_status: 0,
            deck_cost: 0,
            deck_max_cost: 45,
            card_set: vec![],
        })
    );
    assert_eq!(recv(&mut c, T).await, Some(lobby::Response::ScUseItem { inv_id: inventory_id }));

    let select = lobby::Request::CsUpdateCurrentDeckIndex { index: 2 }.encode();
    c.send(&select).await.unwrap();
    assert_eq!(recv(&mut c, T).await, Some(lobby::Response::ScUpdateCurrentDeckIndex { index: 2 }));
    c.send(&lobby::Request::CsUpdateDeckName { index: 2, name: b"New deck".to_vec() }.encode()).await.unwrap();
    c.send(&select).await.unwrap();
    assert_eq!(recv(&mut c, T).await, Some(lobby::Response::ScUpdateCurrentDeckIndex { index: 2 }));

    let decks: Vec<String> = unlight_server::db::sql::query_scalar("SELECT name FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
        .bind(avatar_id)
        .fetch_all(&s.pool)
        .await
        .unwrap();
    assert_eq!(decks, ["Binder", "Deck 1", "New deck"]);
    let (current, item_state): (i64, i64) =
        unlight_server::db::sql::query_as("SELECT a.current_deck, i.state FROM avatars a JOIN item_inventories i ON i.avatar_id = a.id WHERE i.id = ?")
            .bind(inventory_id)
            .fetch_one(&s.pool)
            .await
            .unwrap();
    assert_eq!((current, item_state), (2, 2));
}
