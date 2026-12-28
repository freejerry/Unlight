//! End-to-end tests of the Rust AuthServer over TCP.

use std::time::Duration;

use unlight_server::db::sql::DbPool;
use tokio::net::TcpListener;
use unlight_protocol::auth::{send, Request, Response};
use unlight_server::client::Client;
use unlight_server::db;
use unlight_server::net::serve;
use unlight_server::services::auth::AuthServer;
use unlight_srp::Srp;

const T: Duration = Duration::from_secs(3);

struct Harness {
    addr: String,
    pool: DbPool,
    _dir: tempfile::TempDir,
}

/// Unique account name so the suite can also run against a shared server.
fn uniq(base: &str) -> String {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_micros() % 1_000_000_000;
    format!("{base}{t}{}", N.fetch_add(1, Ordering::Relaxed))
}

/// Runs against the Rust server by default. Set `UNLIGHT_TARGET_ADDR` and
/// `UNLIGHT_TARGET_DB` to run the same assertions against the original Ruby
/// AuthServer (see tools/legacy-server/run.py serve).
async fn start() -> Harness {
    start_with_web_sessions(false).await
}

async fn start_with_web_sessions(with_web: bool) -> Harness {
    let dir = tempfile::tempdir().unwrap();
    if let (false, Ok(addr), Ok(db_path)) = (with_web, std::env::var("UNLIGHT_TARGET_ADDR"), std::env::var("UNLIGHT_TARGET_DB")) {
        // Each test has its own database: keep the cache in it, not in a shared memcached.
        unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
        let pool = db::connect(&db_path).await.unwrap();
        return Harness { addr, pool, _dir: dir };
    }
    // Each test has its own database: keep the cache in it, not in a shared memcached.
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    let web_test_db = with_web.then(|| std::env::var("UNLIGHT_TEST_WEB_DB").ok()).flatten();
    let pool = if let Some(url) = web_test_db {
        let pool = db::connect(&url).await.unwrap();
        assert_eq!(pool.backend(), db::sql::Backend::Postgres);
        assert!(db::all_columns(&pool).await.unwrap().is_empty(), "expected a disposable, empty database");
        pool
    } else {
        let path = dir.path().join("game.db");
        std::fs::File::create(&path).unwrap();
        db::fresh_db(path.to_str().unwrap(), 4).await.unwrap()
    };
    db::create_schema(&pool).await.unwrap();
    // The server binary creates the cache table at start (`cache::ensure`).
    db::cache::ensure(&pool).await.unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    if with_web {
        unlight_server::web_session::ensure_tables(&pool).await.unwrap();
        if pool.backend() == db::sql::Backend::Postgres {
            let secured: i64 = db::sql::query_scalar("SELECT COUNT(*) FROM pg_class
                WHERE relnamespace = current_schema()::regnamespace AND relrowsecurity
                  AND relname IN ('fluid2_device_sessions', 'fluid2_session_tickets')")
                .fetch_one(&pool).await.unwrap();
            assert_eq!(secured, 2);
        }
    }
    let service = AuthServer::with_web_sessions(pool.clone(), unlight_server::constants::SERVER_USER_LIMIT, with_web).await.unwrap();
    tokio::spawn(serve(service, listener));
    Harness { addr, pool, _dir: dir }
}

#[tokio::test]
async fn srp_enrolment_resume_replay_and_logout() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use unlight_protocol::wire::{Reader, Side, Writer};
    use unlight_server::web_session::{ENROL, RESUME};

    async fn post(address: std::net::SocketAddr, body: serde_json::Value, cookie: &str) -> (String, String) {
        let body = body.to_string();
        let mut stream = tokio::net::TcpStream::connect(address).await.unwrap();
        let request = format!("POST /api/fluid2/session HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\nCookie: {cookie}\r\n\r\n{body}", body.len());
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        tokio::time::timeout(T, stream.read_to_string(&mut response)).await.unwrap().unwrap();
        let (headers, body) = response.split_once("\r\n\r\n").unwrap();
        (headers.to_owned(), body.to_owned())
    }

    async fn resume_frame(address: std::net::SocketAddr, cookie: &str, take_over: bool) -> Vec<u8> {
        let (headers, body) = post(address, serde_json::json!({"action":"resume"}), cookie).await;
        assert!(headers.starts_with("HTTP/1.1 200"));
        let response: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(response["supports_takeover"], true);
        let mut resume = Writer::new(RESUME, Side::Receive, false);
        resume.string(0, response["ticket"].as_str().unwrap().as_bytes());
        if take_over {
            resume.int(4, 1);
        }
        resume.finish()
    }

    let h = start_with_web_sessions(true).await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let pool = h.pool.clone();
    tokio::spawn(async move { axum::serve(listener, unlight_server::web_session::router(pool)).await.unwrap() });

    let name = uniq("device");
    let login = Login::new(&name, "pw");
    let mut client = Client::connect(&h.addr).await.unwrap();
    client.send(&login.register("saltsalt").encode()).await.unwrap();
    assert!(matches!(recv(&mut client).await, Response::RegistResult { result: 0 }));
    client.send(&ENROL.to_be_bytes()).await.unwrap();
    client.send(&Request::CsKeepAlive.encode()).await.unwrap();
    assert!(matches!(recv(&mut client).await, Response::ScKeepAlive));
    let (Response::AuthCert { uid, .. }, _, srp_key) = login.run(&mut client, "pw").await else {
        panic!("expected successful password authentication");
    };
    client.send(&ENROL.to_be_bytes()).await.unwrap();
    let frame = client.recv(T).await.unwrap().unwrap();
    assert_eq!(frame.cmd, ENROL);
    let ticket = String::from_utf8(Reader::new(&frame.body, Side::Send).string(0, "ticket").unwrap()).unwrap();
    let (headers, _) = post(address, serde_json::json!({"action":"enrol", "ticket":ticket}), "").await;
    assert!(headers.starts_with("HTTP/1.1 204"));
    let cookie_header = headers.lines().find_map(|line| line.strip_prefix("set-cookie: ")).unwrap();
    assert!(cookie_header.contains("Secure; HttpOnly; SameSite=Strict"));
    let cookie = cookie_header.split(';').next().unwrap();

    let (duplicate, _) = post(address, serde_json::json!({"action":"enrol", "ticket":ticket}), "").await;
    assert!(duplicate.starts_with("HTTP/1.1 401"));
    let mut recovery = Client::connect(&h.addr).await.unwrap();
    recovery.send(&resume_frame(address, cookie, false).await).await.unwrap();
    let frame = recovery.recv(T).await.unwrap().unwrap();
    assert_eq!(frame.cmd, RESUME);
    assert_eq!(Reader::new(&frame.body, Side::Send).int(4, "status").unwrap(), 2);
    client.send(&Request::CsKeepAlive.encode()).await.unwrap();
    assert!(matches!(recv(&mut client).await, Response::ScKeepAlive));

    let resume = resume_frame(address, cookie, true).await;
    let mut resumed = Client::connect(&h.addr).await.unwrap();
    resumed.send(&resume).await.unwrap();
    let frame = resumed.recv(T).await.unwrap().unwrap();
    assert_eq!(frame.cmd, RESUME);
    let mut reply = Reader::new(&frame.body, Side::Send);
    assert_eq!(reply.int(4, "status").unwrap(), 0);
    assert_eq!(reply.int(4, "player").unwrap(), uid);
    let key = reply.string(0, "key").unwrap();
    assert_eq!(key.len(), 40);
    assert!(key != srp_key.as_bytes());
    assert!(matches!(recv(&mut client).await, Response::ScErrorNo { error_type: 7 }));
    assert!(client.is_closed(T).await);
    let (_, state, _, active_key, _) = player_row(&h.pool, &name).await;
    assert_eq!(state, 1);
    assert_eq!(active_key.as_deref(), std::str::from_utf8(&key).ok());
    let mut replay = Client::connect(&h.addr).await.unwrap();
    replay.send(&resume).await.unwrap();
    let frame = replay.recv(T).await.unwrap().unwrap();
    assert_eq!(frame.cmd, RESUME);
    assert_eq!(Reader::new(&frame.body, Side::Send).int(4, "status").unwrap(), 1);

    // A password login on another device takes over a resumed connection too.
    let mut second_device = Client::connect(&h.addr).await.unwrap();
    assert!(matches!(login.run(&mut second_device, "pw").await.0, Response::AuthCert { .. }));
    assert!(matches!(recv(&mut resumed).await, Response::ScErrorNo { error_type: 7 }));
    assert!(resumed.is_closed(T).await);
    second_device.send(&ENROL.to_be_bytes()).await.unwrap();
    let frame = second_device.recv(T).await.unwrap().unwrap();
    assert_eq!(frame.cmd, ENROL);
    let ticket = String::from_utf8(Reader::new(&frame.body, Side::Send).string(0, "ticket").unwrap()).unwrap();
    let (headers, _) = post(address, serde_json::json!({"action":"enrol", "ticket":ticket}), "").await;
    assert!(headers.starts_with("HTTP/1.1 204"));
    let second_cookie = headers.lines().find_map(|line| line.strip_prefix("set-cookie: ")).unwrap().split(';').next().unwrap();
    assert_ne!(cookie, second_cookie);

    recovery.send(&resume_frame(address, second_cookie, true).await).await.unwrap();
    let frame = recovery.recv(T).await.unwrap().unwrap();
    assert_eq!(frame.cmd, RESUME);
    assert_eq!(Reader::new(&frame.body, Side::Send).int(4, "status").unwrap(), 0);
    assert!(matches!(recv(&mut second_device).await, Response::ScErrorNo { error_type: 7 }));
    assert!(second_device.is_closed(T).await);
    assert_eq!(player_row(&h.pool, &name).await.1, 1);

    let revoked = resume_frame(address, cookie, true).await;
    let (logout, _) = post(address, serde_json::json!({"action":"logout"}), cookie).await;
    assert!(logout.starts_with("HTTP/1.1 204"));
    replay.send(&revoked).await.unwrap();
    let frame = replay.recv(T).await.unwrap().unwrap();
    assert_eq!(Reader::new(&frame.body, Side::Send).int(4, "status").unwrap(), 1);
    let (after, _) = post(address, serde_json::json!({"action":"resume"}), cookie).await;
    assert!(after.starts_with("HTTP/1.1 204"));
}

async fn recv(c: &mut Client) -> Response {
    let f = c.recv(T).await.unwrap().expect("response");
    unlight_protocol::auth::Response::decode(f.cmd, &f.body).unwrap()
}

/// Client side of the SRP exchange, as the Flash client performs it.
struct Login {
    srp: Srp,
    user: String,
    pass: String,
}

impl Login {
    fn new(user: &str, pass: &str) -> Self {
        Self { srp: Srp::new(), user: user.into(), pass: pass.into() }
    }

    fn register(&self, salt: &str) -> Request {
        let x = self.srp.private_key(&self.user, &self.pass, salt);
        Request::Register {
            name: self.user.clone().into_bytes(),
            email: b"qa@example.invalid".to_vec(),
            salt: salt.as_bytes().to_vec(),
            verifire: self.srp.verifier(&x).into_bytes(),
            server_type: 0,
        }
    }

    /// Returns (response to the matcher, expected cert, strong key).
    async fn run(&self, c: &mut Client, pass: &str) -> (Response, String, String) {
        let a = self.srp.rand_hex();
        let a_pub = self.srp.client_public_key(&a);
        c.send(&Request::AuthStart { name: self.user.clone().into_bytes(), client_pub_key: a_pub.clone().into_bytes() }.encode())
            .await
            .unwrap();
        let Response::AuthReturn { salt, server_pub_key } = recv(c).await else { panic!("expected auth_return") };
        let (salt, b_pub) = (String::from_utf8(salt).unwrap(), String::from_utf8(server_pub_key).unwrap());
        let x = self.srp.private_key(&self.user, pass, &salt);
        let s = self.srp.client_session_key(&b_pub, &x, &a, &a_pub);
        let strong = self.srp.strong_key(&s);
        let m = self.srp.matcher(&a_pub, &b_pub, self.user.as_bytes(), &salt, &strong);
        c.send(&Request::AuthGetMatcher { matcher: m.clone().into_bytes() }.encode()).await.unwrap();
        let cert = self.srp.cert(&a_pub, &m, &strong);
        (recv(c).await, cert, strong)
    }
}

async fn player_row(pool: &DbPool, name: &str) -> (i64, i64, i64, Option<String>, Option<String>) {
    unlight_server::db::sql::query_as("SELECT id, state, penalty, session_key, logout_at FROM players WHERE name = ?")
        .bind(name)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn keep_alive_matches_original_bytes() {
    let h = start().await;
    let mut c = Client::connect(&h.addr).await.unwrap();
    c.send(&Request::CsKeepAlive.encode()).await.unwrap();
    let f = c.recv(T).await.unwrap().unwrap();
    assert_eq!(f.cmd, send::SC_KEEP_ALIVE);
    assert!(f.body.is_empty());
}

#[tokio::test]
async fn unregistered_player_is_rejected() {
    // Same request as tools/legacy-server/run.py's smoke check.
    let h = start().await;
    let mut c = Client::connect(&h.addr).await.unwrap();
    c.send(&Request::AuthStart { name: uniq("nobody").into_bytes(), client_pub_key: b"02".to_vec() }.encode()).await.unwrap();
    assert_eq!(recv(&mut c).await, Response::AuthFail);
}

#[tokio::test]
async fn register_validates_like_sequel() {
    let h = start().await;
    let mut c = Client::connect(&h.addr).await.unwrap();
    let user = uniq("テスト");
    let l = Login::new(&user, "pw");
    c.send(&l.register("12345678").encode()).await.unwrap();
    assert_eq!(recv(&mut c).await, Response::RegistResult { result: 0 });
    c.send(&l.register("12345678").encode()).await.unwrap();
    assert_eq!(recv(&mut c).await, Response::RegistResult { result: 0b0001 });
    c.send(&Login::new(&uniq("other"), "pw").register("short").encode()).await.unwrap();
    assert_eq!(recv(&mut c).await, Response::RegistResult { result: 0b0100 });
    c.send(&l.register("short").encode()).await.unwrap();
    assert_eq!(recv(&mut c).await, Response::RegistResult { result: 0b0101 });
}

#[tokio::test]
async fn srp_login_logout_and_wrong_password() {
    let h = start().await;
    let user = uniq("playtest");
    let l = Login::new(&user, "correct horse");
    let mut c = Client::connect(&h.addr).await.unwrap();
    c.send(&l.register("a1b2c3d4e5").encode()).await.unwrap();
    recv(&mut c).await;

    let (resp, cert, strong) = l.run(&mut c, "correct horse").await;
    let (id, state, _, key, _) = player_row(&h.pool, &user).await;
    assert_eq!(resp, Response::AuthCert { cert: cert.into_bytes(), uid: id as u32 });
    assert_eq!(state, 1, "logged in, auth flag cleared");
    assert_eq!(key.as_deref(), Some(strong.as_str()));

    drop(c);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let (_, state, _, _, logout_at) = player_row(&h.pool, &user).await;
    assert_eq!(state, 0);
    assert!(logout_at.is_some());

    let mut c = Client::connect(&h.addr).await.unwrap();
    let (resp, _, _) = l.run(&mut c, "wrong").await;
    assert_eq!(resp, Response::ScRequestReregist);
    let (_, state, penalty, _, _) = player_row(&h.pool, &user).await;
    assert_eq!(penalty & 2, 2, "PN_PASS_FAIL");
    assert_eq!(state, 2, "still authenticating until the socket closes");
    // A second attempt while the first is pending is refused.
    let mut c2 = Client::connect(&h.addr).await.unwrap();
    c2.send(&Request::AuthStart { name: user.clone().into_bytes(), client_pub_key: b"02".to_vec() }.encode()).await.unwrap();
    assert_eq!(recv(&mut c2).await, Response::AuthFail);
}

#[tokio::test]
async fn double_login_pushes_out_the_first_session() {
    let h = start().await;
    let user = uniq("dup");
    let l = Login::new(&user, "pw");
    let mut first = Client::connect(&h.addr).await.unwrap();
    first.send(&l.register("saltsalt").encode()).await.unwrap();
    recv(&mut first).await;
    assert!(matches!(l.run(&mut first, "pw").await.0, Response::AuthCert { .. }));

    let mut second = Client::connect(&h.addr).await.unwrap();
    assert!(matches!(l.run(&mut second, "pw").await.0, Response::AuthCert { .. }));
    assert_eq!(recv(&mut first).await, Response::ScErrorNo { error_type: 7 });
    assert_eq!(recv(&mut first).await, Response::ScKeepAlive);

    // The pushed-out socket no longer owns the player: closing it keeps the new login.
    drop(first);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(player_row(&h.pool, &user).await.1, 1);
}

#[tokio::test]
async fn too_many_invalid_commands_disconnect() {
    let h = start().await;
    let mut c = Client::connect(&h.addr).await.unwrap();
    for _ in 0..4 {
        c.send(&[0x00, 0x63]).await.unwrap();
    }
    c.send(&Request::CsKeepAlive.encode()).await.unwrap();
    assert_eq!(recv(&mut c).await, Response::ScKeepAlive, "four errors are tolerated");
    c.send(&[0x00, 0x63]).await.unwrap();
    assert!(c.is_closed(T).await, "the fifth closes the connection");
}

/// Mixed stack: log in through the Rust AuthServer, then negotiate with the
/// original Ruby LobbyServer, which reads the session key the Rust server
/// stored. Needs `UNLIGHT_MIXED_DB` (the Ruby services' SQLite file) and
/// `UNLIGHT_MIXED_LOBBY` (e.g. 127.0.0.1:13002).
#[tokio::test]
async fn rust_auth_session_is_accepted_by_ruby_lobby() {
    let (Ok(db_path), Ok(lobby)) = (std::env::var("UNLIGHT_MIXED_DB"), std::env::var("UNLIGHT_MIXED_LOBBY")) else {
        eprintln!("skipped: set UNLIGHT_MIXED_DB and UNLIGHT_MIXED_LOBBY");
        return;
    };
    use unlight_protocol::lobby;
    // Each test has its own database: keep the cache in it, not in a shared memcached.
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    let pool = db::connect(&db_path).await.unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    tokio::spawn(serve(AuthServer::new(pool.clone()).await.unwrap(), listener));

    let user = uniq("mixed");
    let l = Login::new(&user, "pw");
    let mut c = Client::connect(&addr).await.unwrap();
    c.send(&l.register("saltsalt").encode()).await.unwrap();
    recv(&mut c).await;
    let (Response::AuthCert { uid, .. }, _, strong) = l.run(&mut c, "pw").await else { panic!("login failed") };

    let mut lc = Client::connect(&lobby).await.unwrap();
    lc.send(&lobby::Request::Negotiation { uid }.encode()).await.unwrap();
    // The Ruby lobby switches to the session key before answering.
    lc.crypt = unlight_protocol::Crypt::from_hex(&strong);
    let f = lc.recv(T).await.unwrap().expect("nego_cert");
    let lobby::Response::NegoCert { crypted_sign, ok } = lobby::Response::decode(f.cmd, &f.body).unwrap() else {
        panic!("expected nego_cert, got {}", f.cmd)
    };
    assert_eq!(ok, b"are you ok");
    lc.send(&lobby::Request::Login { ok, crypted_sign }.encode()).await.unwrap();
    let f = lc.recv(T).await.unwrap().expect("login_cert");
    assert!(matches!(lobby::Response::decode(f.cmd, &f.body).unwrap(), lobby::Response::LoginCert { .. }));
}
