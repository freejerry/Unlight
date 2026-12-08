//! `ULServer.check_connection` walks `@@check_list[t]` with no rescue inside
//! the loop: a connection whose `send_data` raises (a session key that packs
//! to no bytes, after renegotiating to such a player) ends the firing, and
//! the timer's rescue logs it. Later connections of that minute get no
//! keep-alive in that firing.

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



async fn keep_alives(c: &mut Client) -> usize {
    let mut n = 0;
    while let Ok(Some(f)) = c.recv(Duration::from_millis(300)).await {
        if let Ok(Response::ScKeepAlive) = Response::decode(f.cmd, &f.body) {
            n += 1;
        }
    }
    n
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_raising_keep_alive_ends_the_firing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("game.db");
    std::fs::File::create(&path).unwrap();
    unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    let pool = db::connect(path.to_str().unwrap()).await.unwrap();
    db::create_schema(&pool).await.unwrap();
    db::cache::ensure(&pool).await.unwrap();
    let la = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let lc = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (auth_addr, chat_addr) = (la.local_addr().unwrap().to_string(), lc.local_addr().unwrap().to_string());
    tokio::spawn(serve(AuthServer::new(pool.clone()).await.unwrap(), la));
    let chat = ChatServer::new(pool.clone(), ClientKeys::default());
    tokio::spawn(serve(chat.clone(), lc));

    for attempt in 0..3 {
        let minute = || chrono::Local::now().format("%H%M").to_string();
        let m0 = minute();
        let (_a1, u1, k1) = login(&auth_addr, &uniq("ka")).await;
        let (_a2, u2, k2) = login(&auth_addr, &uniq("kb")).await;
        let (_a3, u3, _k3) = login(&auth_addr, &uniq("kc")).await;
        for u in [u1, u2] {
            sqlx::raw_sql(&format!("INSERT INTO avatars (name, player_id, server_type) VALUES ('K{u}', {u}, 0);")).execute(&pool).await.unwrap();
        }
        // a logged-in player whose session key packs to no bytes
        sqlx::query("UPDATE players SET session_key = '' WHERE id = ?").bind(u3).execute(&pool).await.unwrap();
        // Y logs in first (listed first), then X
        let mut y = connect(&chat_addr, u1, &k1).await;
        keep_alives(&mut y).await;
        let mut x = connect(&chat_addr, u2, &k2).await;
        keep_alives(&mut x).await;
        {
            let _r = unlight_server::net::reactor().await;
            chat.check_connection();
        }
        assert_eq!(keep_alives(&mut x).await, 1, "both get one keep-alive");
        assert_eq!(keep_alives(&mut y).await, 1);
        // Y renegotiates to the empty-key player: its nego_cert raises and sends nothing
        y.send(&Request::Negotiation { uid: u3 }.encode()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        {
            let _r = unlight_server::net::reactor().await;
            chat.check_connection();
        }
        let got = keep_alives(&mut x).await;
        if minute() != m0 {
            // the registrations straddled a minute: try again
            assert!(attempt < 2);
            continue;
        }
        assert_eq!(got, 0, "Y's raise skipped X");
        return;
    }
}
