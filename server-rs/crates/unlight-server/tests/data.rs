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
    _dir: tempfile::TempDir,
}

/// Rust Auth + Rust Data on a fresh database. Set `UNLIGHT_TARGET_AUTH` and
/// `UNLIGHT_TARGET_DATA` to run the same checks against other servers (for
/// example the original Ruby ones, or Ruby Auth with Rust Data).
async fn start() -> Stack {
    let dir = tempfile::tempdir().unwrap();
    if let (Ok(auth), Ok(data)) = (std::env::var("UNLIGHT_TARGET_AUTH"), std::env::var("UNLIGHT_TARGET_DATA")) {
        return Stack { auth, data, _dir: dir };
    }
    let path = dir.path().join("game.db");
    std::fs::File::create(&path).unwrap();
    let pool = db::connect(path.to_str().unwrap()).await.unwrap();
    db::create_schema(&pool).await.unwrap();
    let la = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ld = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (auth, data) = (la.local_addr().unwrap().to_string(), ld.local_addr().unwrap().to_string());
    tokio::spawn(serve(AuthServer::new(pool.clone()).await.unwrap(), la));
    tokio::spawn(serve(DataServer::new(pool, ClientKeys::default()), ld));
    Stack { auth, data, _dir: dir }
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
