//! End-to-end tests of the Rust DataServer, logged in through the Rust AuthServer.

use std::time::Duration;

use tokio::net::TcpListener;
use unlight_protocol::{auth, data, Crypt};
use unlight_server::client::Client;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::services::auth::AuthServer;
use unlight_server::services::data::DataServer;
use unlight_server::session::ClientKeys;
use unlight_srp::Srp;

const T: Duration = Duration::from_secs(3);

struct Stack {
    auth: String,
    data: String,
    pool: Option<unlight_server::db::sql::DbPool>,
    _dir: tempfile::TempDir,
}

/// Rust Auth + Rust Data on a fresh database. Set `UNLIGHT_TARGET_AUTH` and
/// `UNLIGHT_TARGET_DATA` to run the same checks against other servers (for
/// example the original Ruby ones, or Ruby Auth with Rust Data).
async fn start() -> Stack {
    let dir = tempfile::tempdir().unwrap();
    if let (Ok(auth), Ok(data)) = (std::env::var("UNLIGHT_TARGET_AUTH"), std::env::var("UNLIGHT_TARGET_DATA")) {
        return Stack { auth, data, pool: None, _dir: dir };
    }
    let path = dir.path().join("game.db");
    std::fs::File::create(&path).unwrap();
    // Each test has its own database: keep the cache in it, not in a shared memcached.
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    let pool = db::fresh_db(path.to_str().unwrap(), 4).await.unwrap();
    db::create_schema(&pool).await.unwrap();
    // The server binary creates the cache table at start (`cache::ensure`).
    db::cache::ensure(&pool).await.unwrap();
    db::cache::ensure(&pool).await.unwrap();
    let la = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ld = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (auth, data) = (la.local_addr().unwrap().to_string(), ld.local_addr().unwrap().to_string());
    tokio::spawn(serve(AuthServer::new(pool.clone()).await.unwrap(), la));
    tokio::spawn(serve(DataServer::new(pool.clone(), ClientKeys::default()), ld));
    Stack { auth, data, pool: Some(pool), _dir: dir }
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
    c.send(
        &auth::Request::Register {
            name: user.as_bytes().to_vec(),
            email: b"qa@example.invalid".to_vec(),
            salt: salt.as_bytes().to_vec(),
            verifire: srp.verifier(&x).into_bytes(),
            server_type: 0,
        }
        .encode(),
    )
    .await
    .unwrap();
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

async fn recv(c: &mut Client) -> data::Response {
    let f = c.recv(T).await.unwrap().expect("data response");
    data::Response::decode(f.cmd, &f.body).unwrap()
}

/// Negotiate and log in to Data; returns the connection after `login_cert`.
async fn data_login(addr: &str, uid: u32, strong: &str) -> Client {
    let mut d = Client::connect(addr).await.unwrap();
    d.send(&data::Request::Negotiation { uid }.encode()).await.unwrap();
    d.crypt = Crypt::from_hex(strong);
    let data::Response::NegoCert { crypted_sign, ok } = recv(&mut d).await else { panic!("nego_cert") };
    assert_eq!(ok, b"are you ok");
    d.send(&data::Request::Login { ok, crypted_sign }.encode()).await.unwrap();
    assert!(matches!(recv(&mut d).await, data::Response::LoginCert { .. }));
    d
}

#[tokio::test]
async fn new_player_gets_registration_choices() {
    let s = start().await;
    let (_auth, uid, strong) = login(&s.auth, &uniq("newbie")).await;
    let mut d = data_login(&s.data, uid, &strong).await;
    assert!(matches!(recv(&mut d).await, data::Response::ScDataVersionInfo { action_card: 0, chara_card: 0, feat: 0, .. }));
    assert_eq!(
        recv(&mut d).await,
        data::Response::ScRegistInfo {
            parts: b"1,2,3,5,6,7,10,11,12,15,16,17,24,25,26,27,28,29,32,33,34,37,38,39".to_vec(),
            cards: b"1,21,31,101,111".to_vec(),
        }
    );
    d.send(&data::Request::CsKeepAlive.encode()).await.unwrap();
    assert_eq!(recv(&mut d).await, data::Response::ScKeepAlive);
}

#[tokio::test]
async fn negotiation_without_login_closes() {
    let s = start().await;
    let mut d = Client::connect(&s.data).await.unwrap();
    d.send(&data::Request::Negotiation { uid: 999_999_999 }.encode()).await.unwrap();
    assert!(d.is_closed(T).await);
}

#[tokio::test]
async fn wrong_sign_is_rejected() {
    let s = start().await;
    let (_auth, uid, strong) = login(&s.auth, &uniq("signer")).await;
    let mut d = Client::connect(&s.data).await.unwrap();
    d.send(&data::Request::Negotiation { uid }.encode()).await.unwrap();
    d.crypt = Crypt::from_hex(&strong);
    let data::Response::NegoCert { ok, .. } = recv(&mut d).await else { panic!() };
    d.send(&data::Request::Login { ok, crypted_sign: b"wrong".to_vec() }.encode()).await.unwrap();
    // Ruby queues login_fail and then calls close_connection, which drops it.
    assert!(d.recv(T).await.unwrap().is_none());
}

#[tokio::test]
async fn second_data_login_closes_the_first() {
    let s = start().await;
    let (_auth, uid, strong) = login(&s.auth, &uniq("twice")).await;
    let mut first = data_login(&s.data, uid, &strong).await;
    let _second = data_login(&s.data, uid, &strong).await;
    // Drain the first connection's login replies, then expect the close.
    let mut closed = false;
    for _ in 0..4 {
        match first.recv(T).await.unwrap() {
            Some(_) => continue,
            None => {
                closed = true;
                break;
            }
        }
    }
    assert!(closed);
}

#[tokio::test]
async fn unknown_player_lookup_is_silent_and_search_excludes_self() {
    let s = start().await;
    let (_auth, uid, strong) = login(&s.auth, &uniq("finder")).await;
    let mut d = data_login(&s.data, uid, &strong).await;
    recv(&mut d).await;
    recv(&mut d).await;
    d.send(&data::Request::CsCheckExistPlayer { uid: b"nobody-here".to_vec() }.encode()).await.unwrap();
    d.send(&data::Request::CsFindAvatar { avatar_name: b"zz-no-such-avatar".to_vec() }.encode()).await.unwrap();
    assert_eq!(recv(&mut d).await, data::Response::ScResultAvatarsList { avatars: Vec::new() });
}

/// Avatar info for an existing avatar, built directly in the database.
/// The values follow `Avatar#get_avatar_info_set` (deck cost correction,
/// deck index lists, event flag inventories created on first read).
#[tokio::test]
async fn existing_avatar_gets_avatar_info() {
    let s = start().await;
    let Some(pool) = s.pool.clone() else { return };
    let user = uniq("veteran");
    let (_auth, uid, strong) = login(&s.auth, &user).await;
    let sql = format!(
        "INSERT INTO charactors (id, name, parent_id) VALUES (1, 'A', 0), (2, 'B', 0), (3, 'C', 0);
         INSERT INTO chara_cards (id, name, kind, deck_cost, charactor_id) VALUES (1, 'a', 0, 10, 1), (21, 'b', 0, 3, 2), (31, 'c', 0, 17, 3);
         INSERT INTO avatars (id, name, player_id, gems, energy, energy_max) VALUES (7, '{user}', {uid}, 100, 5, 5);
         INSERT INTO chara_card_decks (id, name, avatar_id) VALUES (10, 'Binder', 7), (11, 'Deck 1', 7);
         INSERT INTO card_inventories (id, chara_card_deck_id, chara_card_id, position) VALUES (100, 11, 1, 0), (101, 11, 21, 1), (102, 11, 31, 2), (103, 10, 1, 0);
         INSERT INTO part_inventories (id, avatar_id, avatar_part_id, used) VALUES (5, 7, 1, 1);
         INSERT INTO avatar_parts (id, name, power_type, power) VALUES (1, 'p', 3, 20);"
    );
    unlight_server::db::sql::raw_sql(&sql).execute(&pool).await.unwrap();
    let mut d = data_login(&s.data, uid, &strong).await;
    recv(&mut d).await;
    // With no achievement master rows the record checks still report two empty updates.
    for _ in 0..2 {
        assert!(matches!(recv(&mut d).await, data::Response::ScUpdateAchievementInfo { achievements, .. } if achievements.is_empty()));
    }
    let data::Response::ScAvatarInfo { id, deck_num, deck_cost, card_inv_id, deck_index, deck_position, exp_pow, part_used, event_quest_flag, tutorial_quest_flag, chara_vote_quest_flag, quest_ba_name, .. } = recv(&mut d).await else {
        panic!("expected sc_avatar_info")
    };
    assert_eq!(id, 7);
    assert_eq!(deck_num, 2);
    // costs 10, 3, 17: max 17, corrections (7/7)*5, (14/7)*5, 0 -> 15 + 13 + 17
    assert_eq!(deck_cost, b"10,45".to_vec());
    assert_eq!(card_inv_id, b"103,100,101,102".to_vec());
    assert_eq!(deck_index, b"0,1,1,1".to_vec());
    assert_eq!(deck_position, b"0,0,1,2".to_vec());
    assert_eq!(exp_pow, 120, "equipped part raises exp_pow");
    assert_eq!(part_used, b"1".to_vec());
    assert_eq!((event_quest_flag, tutorial_quest_flag, chara_vote_quest_flag), (3026, 2008, 5006));
    assert_eq!(quest_ba_name, Vec::<u8>::new());
    let n: (i64,) = unlight_server::db::sql::query_as("SELECT count(*) FROM event_quest_flag_inventories WHERE avatar_id = 7").fetch_one(&pool).await.unwrap();
    assert_eq!(n.0, 3);
}

/// First login of a new avatar with the real records 1 ("create an avatar",
/// cleared at once with 3 x item 9) and 2 ("reach level 3", unlocked by 1).
/// The order and the stale values follow the original server's output.
#[tokio::test]
async fn first_login_clears_and_unlocks_records() {
    let s = start().await;
    let Some(pool) = s.pool.clone() else { return };
    let user = uniq("rookie");
    let (_auth, uid, strong) = login(&s.auth, &user).await;
    let sql = format!(
        "INSERT INTO achievements (id, kind, cond, items, prerequisite, success_cond, event_start_at) VALUES
           (1, 0, 1, '3/9/3/0', 0, 0, '2011-09-14 05:31:00.000000'),
           (2, 0, 2, '3/9/1/0+S1/51/1/0|1/61/1/0', 1, 3, '2011-09-14 05:31:00.000000');
         INSERT INTO avatar_items (id, name) VALUES (9, 'ticket');
         INSERT INTO avatars (id, name, player_id, gems, level, energy, energy_max) VALUES (8, '{user}', {uid}, 100, 1, 5, 5);
         INSERT INTO chara_card_decks (id, name, avatar_id) VALUES (20, 'Binder', 8), (21, 'Deck 1', 8);"
    );
    unlight_server::db::sql::raw_sql(&sql).execute(&pool).await.unwrap();
    let mut d = data_login(&s.data, uid, &strong).await;
    assert!(matches!(recv(&mut d).await, data::Response::ScDataVersionInfo { .. }));
    use data::Response::*;
    let update = |r: data::Response| match r {
        ScUpdateAchievementInfo { achievements, achievements_state, achievements_progress, .. } => [
            String::from_utf8(achievements).unwrap(),
            String::from_utf8(achievements_state).unwrap(),
            String::from_utf8(achievements_progress).unwrap(),
        ],
        other => panic!("expected sc_update_achievement_info, got {other:?}"),
    };
    assert!(matches!(recv(&mut d).await, ScAddNewAchievement { achi_id: 1 }));
    assert!(matches!(
        recv(&mut d).await,
        ScAchievementClear { achi_id: 1, item_type: 3, item_id: 9, item_num: 3, slot_type: 0 }
    ));
    assert!(matches!(recv(&mut d).await, ScAddNewAchievement { achi_id: 2 }));
    assert_eq!(update(recv(&mut d).await), ["2", "0", "1"], "record 2 checked: progress is the level");
    assert_eq!(update(recv(&mut d).await), ["2", "0", "0"], "check_new_achievement reports its stale object");
    assert_eq!(update(recv(&mut d).await), ["1", "1", "1"]);
    assert_eq!(update(recv(&mut d).await), ["1", "0", "0"], "outer check_new_achievement is stale too");
    assert_eq!(update(recv(&mut d).await), ["", "", ""], "card records");
    let ScAvatarInfo { item_num, .. } = recv(&mut d).await else { panic!("expected sc_avatar_info") };
    assert_eq!(item_num, 0, "the avatar info is built before the rewards");
    let ScAchievementInfo { achievements, achievements_state, achievements_progress, .. } = recv(&mut d).await else {
        panic!("expected sc_achievement_info")
    };
    assert_eq!((achievements, achievements_state, achievements_progress), (b"1,2".to_vec(), b"1,0".to_vec(), b"1_1".to_vec()));
    let (items,): (i64,) = unlight_server::db::sql::query_as("SELECT count(*) FROM item_inventories WHERE avatar_id = 8 AND avatar_item_id = 9")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(items, 3);
}

/// Friend list statuses and counts, and the weekly duel ranking, whose
/// original query compares ids as strings on SQLite (only ids 1, 10 and 100
/// pass `CAST(id AS varchar(255)) <= 100`).
#[tokio::test]
async fn friend_list_and_weekly_ranking() {
    let s = start().await;
    let Some(pool) = s.pool.clone() else { return };
    let user = uniq("social");
    let (_auth, uid, strong) = login(&s.auth, &user).await;
    let sql = format!(
        "INSERT INTO players (id, name, state, server_type) VALUES (900, 'alice', 1, 0), (901, 'bob', 0, 0), (902, 'carol', 0, 0);
         INSERT INTO avatars (id, name, player_id, server_type) VALUES (9, '{user}', {uid}, 0), (900, 'A', 900, 0), (901, 'B', 901, 0), (903, 'B2', 901, 0), (902, 'C', 902, 0);
         INSERT INTO chara_card_decks (id, name, avatar_id) VALUES (30, 'Binder', 9);
         INSERT INTO friend_links (relating_player_id, related_player_id, friend_type, server_type) VALUES
           ({uid}, 900, 1, 0), (901, {uid}, 1, 0), ({uid}, 902, 0, 0), (902, {uid}, 2, 0), ({uid}, 999, 1, 0);
         INSERT INTO weekly_duel_rankings (avatar_id, name, point, arrow, server_type) VALUES
           (900,'A',30,3,0),(902,'C',20,1,0),(9,'me',10,0,0),(0,'',0,0,0),(0,'',0,0,0),(0,'',0,0,0),(0,'',0,0,0),(0,'',0,0,0),(0,'',0,0,0),(901,'B',5,2,0),(0,'',0,0,0);"
    );
    unlight_server::db::sql::raw_sql(&sql).execute(&pool).await.unwrap();
    let mut d = data_login(&s.data, uid, &strong).await;
    // Skip the login replies up to sc_achievement_info.
    while !matches!(recv(&mut d).await, data::Response::ScAchievementInfo { .. }) {}
    d.send(&data::Request::CsRequestFriendList { r#type: 1, offset: 0, count: 10 }.encode()).await.unwrap();
    let data::Response::ScFriendList { id, avatar_ids, status, sns_ids, fl_num, bl_num, rq_num, .. } = recv(&mut d).await
    else {
        panic!("expected sc_friend_list")
    };
    // Player 999 does not exist and is left out; alice is online (FR_ST_LOGIN),
    // bob's last avatar is listed.
    assert_eq!((id, avatar_ids, status, sns_ids), (b"900,901".to_vec(), b"900,903".to_vec(), b"6,2".to_vec(), b"alice,bob".to_vec()));
    assert_eq!((fl_num, bl_num, rq_num), (3, 0, 1));
    d.send(&data::Request::CsRequestFriendList { r#type: 0, offset: 0, count: 10 }.encode()).await.unwrap();
    let data::Response::ScFriendList { status, .. } = recv(&mut d).await else { panic!() };
    assert_eq!(status, b"0".to_vec(), "a request I sent waits for the other side");
    d.send(&data::Request::CsRequestRankingList { kind: 0, offset: 0, count: 10, server_type: 0 }.encode()).await.unwrap();
    let data::Response::ScUpdateWeeklyDuelRankingList { start, name_list } = recv(&mut d).await else { panic!() };
    assert_eq!((start, name_list), (0, b"A,3,30,B,2,5".to_vec()));
    d.send(&data::Request::CsRequestRankInfo { kind: 0, server_type: 0 }.encode()).await.unwrap();
    let data::Response::ScUpdateRank { r#type, rank, point } = recv(&mut d).await else { panic!() };
    assert_eq!((r#type, rank, point), (0, 3, 10), "weekly rank is the row id");
}
