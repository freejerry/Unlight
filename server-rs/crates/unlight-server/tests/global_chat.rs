//! End-to-end tests of the Rust GlobalChatServer.
//!
//! Set `UNLIGHT_TARGET_AUTH`, `UNLIGHT_TARGET_GLOBAL_CHAT` and
//! `UNLIGHT_TARGET_DB` (the database those servers use) to run the same
//! checks against the original Ruby servers.

use std::time::Duration;

use tokio::net::TcpListener;
use unlight_protocol::{auth, global_chat, Crypt};
use unlight_server::client::Client;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::services::auth::AuthServer;
use unlight_server::services::global_chat::GlobalChatServer;
use unlight_server::session::ClientKeys;
use unlight_srp::Srp;

const T: Duration = Duration::from_secs(3);

struct Stack {
    auth: String,
    chat: String,
    pool: unlight_server::db::sql::DbPool,
    _dir: tempfile::TempDir,
}

async fn start() -> Stack {
    let dir = tempfile::tempdir().unwrap();
    if let (Ok(auth), Ok(chat), Ok(path)) = (
        std::env::var("UNLIGHT_TARGET_AUTH"),
        std::env::var("UNLIGHT_TARGET_GLOBAL_CHAT"),
        std::env::var("UNLIGHT_TARGET_DB"),
    ) {
        // Each test has its own database: keep the cache in it, not in a shared memcached.
        unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
        let pool = db::connect(&path).await.unwrap();
        return Stack { auth, chat, pool, _dir: dir };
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
    let lc = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (auth, chat) = (la.local_addr().unwrap().to_string(), lc.local_addr().unwrap().to_string());
    tokio::spawn(serve(AuthServer::new(pool.clone()).await.unwrap(), la));
    let gc = GlobalChatServer::new(pool.clone(), ClientKeys::default());
    gc.spawn_timers();
    tokio::spawn(serve(gc, lc));
    Stack { auth, chat, pool, _dir: dir }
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

async fn recv(c: &mut Client, t: Duration) -> Option<global_chat::Response> {
    let f = c.recv(t).await.unwrap()?;
    Some(global_chat::Response::decode(f.cmd, &f.body).unwrap())
}

async fn chat_login(addr: &str, uid: u32, strong: &str) -> Client {
    let mut c = Client::connect(addr).await.unwrap();
    c.send(&global_chat::Request::Negotiation { uid }.encode()).await.unwrap();
    c.crypt = Crypt::from_hex(strong);
    let Some(global_chat::Response::NegoCert { crypted_sign, ok }) = recv(&mut c, T).await else { panic!("nego_cert") };
    c.send(&global_chat::Request::Login { ok, crypted_sign }.encode()).await.unwrap();
    assert!(matches!(recv(&mut c, T).await, Some(global_chat::Response::LoginCert { .. })));
    c
}

/// Wait for the next `sc_send_help`, skipping keep-alives.
async fn next_help(c: &mut Client, within: Duration) -> Option<(String, String, String)> {
    let end = tokio::time::Instant::now() + within;
    while let Some(left) = end.checked_duration_since(tokio::time::Instant::now()) {
        match recv(c, left).await? {
            global_chat::Response::ScSendHelp { key, avatar_name, help } => {
                let s = |v: Vec<u8>| String::from_utf8(v).unwrap();
                return Some((s(key), s(avatar_name), s(help)));
            }
            _ => continue,
        }
    }
    None
}

/// A help request reaches the other online players of the owner's server,
/// with the owner's avatar name, but not the owner nor a player the owner blocked.
#[tokio::test]
async fn help_request_is_broadcast_except_owner_and_blocked() {
    let s = start().await;
    let (owner, other, blocked) = (uniq("owner"), uniq("helper"), uniq("blocked"));
    let (_a1, uid_o, strong_o) = login(&s.auth, &owner).await;
    let (_a2, uid_h, strong_h) = login(&s.auth, &other).await;
    let (_a3, uid_b, strong_b) = login(&s.auth, &blocked).await;
    let hash = uniq("prf");
    let sql = format!(
        "INSERT INTO avatars (name, player_id, server_type) VALUES ('Owner{uid_o}', {uid_o}, 0), ('H{uid_h}', {uid_h}, 0), ('B{uid_b}', {uid_b}, 0);
         INSERT INTO profound_datas (member_limit) VALUES (100);
         INSERT INTO profounds (data_id, profound_hash, state, close_at, server_type)
           VALUES ((SELECT max(id) FROM profound_datas), '{hash}', 1, '2999-01-01 00:00:00.000000', 0);
         INSERT INTO friend_links (relating_player_id, related_player_id, friend_type, server_type) VALUES ({uid_o}, {uid_b}, 2, 0);"
    );
    unlight_server::db::sql::raw_sql(&sql).execute(&s.pool).await.unwrap();
    let mut co = chat_login(&s.chat, uid_o, &strong_o).await;
    let mut ch = chat_login(&s.chat, uid_h, &strong_h).await;
    let mut cb = chat_login(&s.chat, uid_b, &strong_b).await;
    let key = uid_o.to_string();
    co.send(&global_chat::Request::CsAddHelpList { key: key.clone().into_bytes(), help: hash.clone().into_bytes() }.encode())
        .await
        .unwrap();
    let got = next_help(&mut ch, Duration::from_secs(25)).await.expect("helper receives the request");
    assert_eq!(got, (key, format!("Owner{uid_o}"), hash));
    assert_eq!(next_help(&mut co, Duration::from_millis(500)).await, None, "the owner is skipped");
    assert_eq!(next_help(&mut cb, Duration::from_millis(500)).await, None, "a blocked player is skipped");
}
