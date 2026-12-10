//! End-to-end test of the Rust ChatServer: one scripted session of four players whose
//! complete transcript was recorded from the original Ruby server.
//!
//! Set `UNLIGHT_TARGET_AUTH`, `UNLIGHT_TARGET_CHAT` and
//! `UNLIGHT_TARGET_DB` (the database those servers use) to run the same
//! checks against the original Ruby servers.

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
    pool: unlight_server::db::sql::DbPool,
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
    let pool = db::fresh_db(path.to_str().unwrap(), 4).await.unwrap();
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

/// Everything the clients received since the last call, one line per message.
async fn drain(
    out: &mut Vec<String>,
    step: &str,
    clients: &mut [(&str, &mut Client)],
    names: &[(String, &str)],
    ids: &[(u32, &str)],
) {
    tokio::time::sleep(Duration::from_millis(400)).await;
    for (who, c) in clients.iter_mut() {
        loop {
            let f = match c.recv(Duration::from_millis(150)).await {
                Ok(Some(f)) => f,
                Ok(None) => break,
                Err(_) => {
                    out.push(format!("{step} {who}: closed"));
                    break;
                }
            };
            let s = |v: &[u8]| {
                let mut s = String::from_utf8_lossy(v).into_owned();
                for (real, alias) in names {
                    s = s.replace(real.as_str(), alias);
                }
                s
            };
            let line = match Response::decode(f.cmd, &f.body).unwrap() {
                Response::LoginCert { .. } => "login_cert".to_string(),
                Response::NegoCert { crypted_sign, ok } => {
                    c.send(&Request::Login { ok, crypted_sign }.encode()).await.unwrap();
                    "nego_cert".to_string()
                }
                Response::ScSendMessage { msg, r#type } => format!("message {:?} {type}", s(&msg)),
                Response::ScSendDuelMessage { avatar_id, msg } => {
                    format!("duel <id{}> {:?}", ids.iter().find(|(i, _)| *i == avatar_id).map_or("?", |(_, n)| n), s(&msg))
                }
                Response::ScSendChannelMessage { channel_id, msg } => format!("channel {channel_id} {:?}", s(&msg)),
                Response::ScSendAudienceMessage { channel_id, msg } => format!("audience {channel_id} {:?}", s(&msg)),
                Response::ScKeepAlive => "keep_alive".to_string(),
                r => format!("{r:?}"),
            };
            out.push(format!("{step} {who}: {line}"));
        }
    }
}

const EXPECTED: &str = include_str!("fixtures/chat_transcript.txt");

#[tokio::test]
async fn scripted_session_matches_the_original_server() {
    let s = start().await;
    let (a, b, c, d) = (uniq("ca"), uniq("cb"), uniq("cc"), uniq("cd"));
    let (_a1, ua, ka) = login(&s.auth, &a).await;
    let (_a2, ub, kb) = login(&s.auth, &b).await;
    let (_a3, uc, kc) = login(&s.auth, &c).await;
    let (_a4, ud, kd) = login(&s.auth, &d).await;
    let sql = format!(
        "INSERT INTO avatars (name, player_id, server_type) VALUES ('NA{ua}', {ua}, 0), ('NB{ub}', {ub}, 0), ('NC{uc}', {uc}, 0);"
    );
    unlight_server::db::sql::raw_sql(&sql).execute(&s.pool).await.unwrap();
    // Longest aliases first: an avatar name contains the player id.
    let names = vec![
        (format!("NA{ua}"), "<A>"),
        (format!("NB{ub}"), "<B>"),
        (format!("NC{uc}"), "<C>"),
    ];
    let ids = [(ua, "a"), (ub, "b"), (uc, "c"), (ud, "d")];
    let mut out = Vec::new();
    let m = |t: &str| t.as_bytes().to_vec();

    let mut ca = connect(&s.chat, ua, &ka).await;
    drain(&mut out, "01 a logs in", &mut [("a", &mut ca)], &names, &ids).await;
    let mut cb = connect(&s.chat, ub, &kb).await;
    let mut cc = connect(&s.chat, uc, &kc).await;
    macro_rules! step {
        ($label:expr, $who:ident, $req:expr) => {{
            $who.send(&$req.encode()).await.unwrap();
            drain(&mut out, $label, &mut [("a", &mut ca), ("b", &mut cb), ("c", &mut cc)], &names, &ids).await;
        }};
    }
    drain(&mut out, "02 b and c log in", &mut [("a", &mut ca), ("b", &mut cb), ("c", &mut cc)], &names, &ids).await;
    step!("03 a message", ca, Request::CsMessage { msg: m("hi") });
    step!("04 a channel 0", ca, Request::CsMessageChannel { msg: m("ch"), channel: 0 });
    step!("05 b enters channel 1", cb, Request::CsChannelIn { channel: 1 });
    step!("06 a channel 0", ca, Request::CsMessageChannel { msg: m("x"), channel: 0 });
    step!("07 b channel 1", cb, Request::CsMessageChannel { msg: m("y"), channel: 1 });
    step!("08 b channel 20", cb, Request::CsMessageChannel { msg: m("z"), channel: 20 });
    step!("09 c enters the duel channel", cc, Request::CsChannelIn { channel: 3 });
    step!("10 a duel message to b", ca, Request::CsMessageDuel { msg: m("d"), room: ub });
    step!("11 a duel message to nobody", ca, Request::CsMessageDuel { msg: m("d"), room: 999_999_999 });
    step!("12 a room message", ca, Request::CsMessageRoom { msg: m("r"), room: 1 });
    step!("13 a keep alive", ca, Request::CsKeepAlive);
    step!("14 a watches room1", ca, Request::CsAudienceChannelIn { room_id: m("room1") });
    step!("15 b watches room1", cb, Request::CsAudienceChannelIn { room_id: m("room1") });
    step!("16 a audience message", ca, Request::CsMessageAudience { msg: m("w") });
    step!("17 c audience message", cc, Request::CsMessageAudience { msg: m("w") });
    step!("18 b leaves the audience", cb, Request::CsAudienceChannelOut);
    step!("19 a audience message", ca, Request::CsMessageAudience { msg: m("w2") });
    step!("20 c enters channel 4", cc, Request::CsChannelIn { channel: 4 });
    step!("21 a channel 4 with a room", ca, Request::CsMessageChannel { msg: m("q"), channel: 4 });
    step!("22 a leaves the audience", ca, Request::CsAudienceChannelOut);
    step!("23 a channel 4", ca, Request::CsMessageChannel { msg: m("q2"), channel: 4 });
    step!("24 a audience message without a room", ca, Request::CsMessageAudience { msg: m("w3") });
    step!("25 b watches room2 then room3", cb, Request::CsAudienceChannelIn { room_id: m("room2") });
    step!("26 b watches room3", cb, Request::CsAudienceChannelIn { room_id: m("room3") });
    step!("27 a watches room2", ca, Request::CsAudienceChannelIn { room_id: m("room2") });
    step!("28 a audience message to room2", ca, Request::CsMessageAudience { msg: m("w4") });
    step!("29 a leaves every channel", ca, Request::CsChannelOut { channel: 0 });
    step!("30 a channel 0 after leaving", ca, Request::CsMessageChannel { msg: m("gone"), channel: 0 });
    step!("31 b message", cb, Request::CsMessage { msg: m("all") });
    step!("32 a enters channel 2", ca, Request::CsChannelIn { channel: 2 });
    step!("33 a enters channel 9", ca, Request::CsChannelIn { channel: 9 });
    step!("34 a enters channel 10", ca, Request::CsChannelIn { channel: 10 });
    step!("35 a channel 9", ca, Request::CsMessageChannel { msg: m("nine"), channel: 9 });

    // a logs in again on a second connection: the first one is pushed out.
    let mut ca2 = connect(&s.chat, ua, &ka).await;
    drain(&mut out, "36 a logs in again", &mut [("a", &mut ca), ("a2", &mut ca2), ("b", &mut cb), ("c", &mut cc)], &names, &ids).await;
    assert!(ca.is_closed(T).await, "the first connection of a is closed");
    // d has no avatar.
    let mut cd = connect(&s.chat, ud, &kd).await;
    drain(&mut out, "37 d logs in", &mut [("d", &mut cd)], &names, &ids).await;
    macro_rules! step2 {
        ($label:expr, $who:ident, $req:expr) => {{
            $who.send(&$req.encode()).await.unwrap();
            drain(&mut out, $label, &mut [("a2", &mut ca2), ("b", &mut cb), ("c", &mut cc), ("d", &mut cd)], &names, &ids).await;
        }};
    }
    step2!("38 d message", cd, Request::CsMessage { msg: m("anon") });
    step2!("39 d enters channel 1", cd, Request::CsChannelIn { channel: 1 });
    step2!("40 b message", cb, Request::CsMessage { msg: m("m") });
    step2!("41 a2 channel 0", ca2, Request::CsMessageChannel { msg: m("zero"), channel: 0 });
    step2!("42 b logs out", cb, Request::Logout);
    step2!("43 a2 message", ca2, Request::CsMessage { msg: m("n") });
    step2!("44 a2 negotiates again", ca2, Request::Negotiation { uid: ua });
    drain(&mut out, "45 a2 logged in twice on one connection", &mut [("a2", &mut ca2), ("c", &mut cc), ("d", &mut cd)], &names, &ids).await;
    step2!("46 c message", cc, Request::CsMessage { msg: m("last") });

    let got = out.join("\n") + "\n";
    if std::env::var("UNLIGHT_CHAT_TRANSCRIPT").is_ok() {
        println!("-----\n{got}-----");
    }
    assert_eq!(got, EXPECTED);
}
