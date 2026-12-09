//! A player logs in again while the old connection still sends: what runs in
//! the same EventMachine turn as the new login (R50-1, R50-2). EventMachine
//! reads every descriptor of the turn's ready list, also one whose close the
//! new login's `pushout` scheduled, and drops a closed descriptor's unwritten
//! pages when the turn ends.

use std::time::Duration;

use tokio::net::TcpListener;
use unlight_protocol::chat::{Request, Response};
use unlight_protocol::{auth, Crypt};
use unlight_server::client::Client;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::services::auth::AuthServer;
use unlight_server::services::chat::ChatServer;
use unlight_server::session::ClientKeys;
use unlight_srp::Srp;

const T: Duration = Duration::from_secs(3);

struct Stack {
    auth: String,
    chat: String,
    pool: sqlx::SqlitePool,
    _dir: tempfile::TempDir,
}

async fn start() -> Stack {
    let dir = tempfile::tempdir().unwrap();
    if let (Ok(auth), Ok(chat), Ok(path)) = (
        std::env::var("UNLIGHT_TARGET_AUTH"),
        std::env::var("UNLIGHT_TARGET_CHAT"),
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
    let pool = db::connect(path.to_str().unwrap()).await.unwrap();
    db::create_schema(&pool).await.unwrap();
    // The server binary creates the cache table at start (`cache::ensure`).
    db::cache::ensure(&pool).await.unwrap();
    let la = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let lc = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (auth, chat) = (la.local_addr().unwrap().to_string(), lc.local_addr().unwrap().to_string());
    tokio::spawn(serve(AuthServer::new(pool.clone()).await.unwrap(), la));
    let gc = ChatServer::new(pool.clone(), ClientKeys::default());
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


async fn connect(addr: &str, uid: u32, strong: &str) -> Client {
    let mut c = Client::connect(addr).await.unwrap();
    c.send(&Request::Negotiation { uid }.encode()).await.unwrap();
    c.crypt = Crypt::from_hex(strong);
    let f = c.recv(T).await.unwrap().unwrap();
    let Response::NegoCert { crypted_sign, ok } = Response::decode(f.cmd, &f.body).unwrap() else { panic!("nego_cert") };
    c.send(&Request::Login { ok, crypted_sign }.encode()).await.unwrap();
    c
}


/// The tests share one reactor (it is per process): one at a time.
fn serial() -> std::sync::MutexGuard<'static, ()> {
    static S: std::sync::Mutex<()> = std::sync::Mutex::new(());
    S.lock().unwrap_or_else(|e| e.into_inner())
}

async fn messages(c: &mut Client) -> Vec<String> {
    let mut v = Vec::new();
    loop {
        match c.recv(Duration::from_millis(300)).await {
            Ok(Some(f)) => {
                if let Ok(Response::ScSendMessage { msg, .. }) = Response::decode(f.cmd, &f.body) {
                    v.push(String::from_utf8_lossy(&msg).into_owned());
                }
            }
            _ => break,
        }
    }
    v
}

/// Y's login, then X's message, in one turn: X's command still runs (its
/// message reaches the new session).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_old_connection_s_command_in_the_login_turn_still_runs() {
    let _serial = serial();
    let s = start().await;
    let a = uniq("ta");
    let (_auth, ua, ka) = login(&s.auth, &a).await;
    sqlx::raw_sql(&format!("INSERT INTO avatars (name, player_id, server_type) VALUES ('T{ua}', {ua}, 0);")).execute(&s.pool).await.unwrap();
    let mut x = connect(&s.chat, ua, &ka).await;
    messages(&mut x).await;
    let mut y = Client::connect(&s.chat).await.unwrap();
    y.send(&Request::Negotiation { uid: ua }.encode()).await.unwrap();
    y.crypt = Crypt::from_hex(&ka);
    let f = y.recv(T).await.unwrap().unwrap();
    let Response::NegoCert { crypted_sign, ok } = Response::decode(f.cmd, &f.body).unwrap() else { panic!("nego_cert") };
    {
        // another callback holds the reactor while both arrive
        let _busy = unlight_server::net::reactor().await;
        y.send(&Request::Login { ok, crypted_sign }.encode()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        x.send(&Request::CsMessage { msg: b"hello".to_vec() }.encode()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    assert_eq!(messages(&mut y).await, vec![format!("T{ua}:hello")]);
    assert!(messages(&mut x).await.is_empty());
}

/// X's message, then Y's login, in one turn: X's own echo was queued but the
/// pushout closes X before the turn writes it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_reply_queued_in_the_login_turn_is_dropped() {
    let _serial = serial();
    let s = start().await;
    let a = uniq("tb");
    let (_auth, ua, ka) = login(&s.auth, &a).await;
    sqlx::raw_sql(&format!("INSERT INTO avatars (name, player_id, server_type) VALUES ('U{ua}', {ua}, 0);")).execute(&s.pool).await.unwrap();
    let mut x = connect(&s.chat, ua, &ka).await;
    messages(&mut x).await;
    let mut y = Client::connect(&s.chat).await.unwrap();
    y.send(&Request::Negotiation { uid: ua }.encode()).await.unwrap();
    y.crypt = Crypt::from_hex(&ka);
    let f = y.recv(T).await.unwrap().unwrap();
    let Response::NegoCert { crypted_sign, ok } = Response::decode(f.cmd, &f.body).unwrap() else { panic!("nego_cert") };
    {
        let _busy = unlight_server::net::reactor().await;
        x.send(&Request::CsMessage { msg: b"bye".to_vec() }.encode()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        y.send(&Request::Login { ok, crypted_sign }.encode()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    assert!(messages(&mut x).await.is_empty());
    assert!(messages(&mut y).await.is_empty());
}
