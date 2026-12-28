//! Port of `protocol/authserver.rb` (`AuthServer`, port 12001).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use chrono::Timelike;
use crate::db::sql::DbPool;
use unlight_protocol::auth::{send, Request};
use unlight_protocol::Inbound;
use unlight_protocol::wire::{Reader, Side, Writer};
use unlight_srp::Srp;

use crate::constants::*;
use crate::db::player::{text, Player};
use crate::net::{ConnCtx, Service};
use crate::web_session;

/// Messages one connection sends another.
#[derive(Debug)]
pub enum Control {
    /// `AuthServer#pushout` run against the older connection of the same player.
    PushOut(crate::net::Ack),
    /// Periodic `sc_keep_alive` (`ULServer.check_connection`).
    KeepAlive,
}

struct Registered {
    conn_id: u64,
    tx: crate::net::ControlTx<Control>,
    /// The player a closed connection still held: its unbind raised before
    /// `delete_connection`, so the entry stays with its player.
    orphan: Option<Player>,
}

#[derive(Default)]
struct Shared {
    /// `@@online_list`: player id -> connection.
    online: HashMap<i64, Registered>,
    /// `@@check_list`: (minute, connection) in `<<` order, a connection
    /// registered twice listed twice.
    check: Vec<(u32, u64, crate::net::ControlTx<Control>)>,
    /// Each connection's `@check_min`.
    check_min: HashMap<u64, u32>,
}

pub struct AuthServer {
    pool: DbPool,
    srp: Srp,
    shared: Mutex<Shared>,
    /// `SERVER_USER_LIMIT`; 0 disables the limit.
    user_limit: usize,
    web_sessions: bool,
}

#[derive(Default)]
pub struct AuthConn {
    player: Option<Player>,
    salt: Option<String>,
    rnd: Option<String>,
    c_pub: Option<String>,
    s_pub: Option<String>,
    strong_key: Option<String>,
    enrolment_available: bool,
}

impl AuthServer {
    /// `AuthServer.setup`: clears auth flags left by a previous run.
    pub async fn new(pool: DbPool) -> anyhow::Result<Arc<Self>> {
        Self::with_user_limit(pool, SERVER_USER_LIMIT).await
    }

    pub async fn with_user_limit(pool: DbPool, user_limit: usize) -> anyhow::Result<Arc<Self>> {
        Self::with_web_sessions(pool, user_limit, false).await
    }

    pub async fn with_web_sessions(pool: DbPool, user_limit: usize, web_sessions: bool) -> anyhow::Result<Arc<Self>> {
        Player::auth_off_all(&pool).await?;
        Ok(Arc::new(Self { pool, srp: Srp::new(), shared: Mutex::new(Shared::default()), user_limit, web_sessions }))
    }

    pub fn online_count(&self) -> usize {
        self.shared.lock().unwrap().online.len()
    }

    /// `ULServer.check_connection`, called once a minute.
    pub fn check_connection(&self) {
        let minute = crate::time::local_of(chrono::Utc::now().naive_utc()).minute(); // `Time.now.min`: local time
        let shared = self.shared.lock().unwrap();
        for (min, _, tx) in &shared.check {
            if *min == minute {
                let _ = tx.send(Control::KeepAlive);
            }
        }
        tracing::info!("AuthServer: [Login Num] {}", shared.online.len());
    }

    /// Spawn the once-a-minute keep-alive timer.
    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            // EM::PeriodicTimer: the next run is `interval` after this one ends.
            let period = std::time::Duration::from_secs(60);
            let timer = crate::net::Timer::new();
            loop {
                timer.sleep(period).await;
                // A timer callback runs on the reactor like any other.
                let _reactor = crate::net::timer_reactor(&timer).await;
                match me.upgrade() {
                    Some(s) => s.check_connection(),
                    None => break,
                }
            }
        });
    }

    /// `ULServer#regist_connection`.
    fn regist_connection(&self, ctx: &ConnCtx<Control>, player_id: i64) {
        let mut shared = self.shared.lock().unwrap();
        let minute = crate::time::local_of(chrono::Utc::now().naive_utc()).minute(); // `Time.now.min`: local time
        shared.check_min.insert(ctx.id, minute);
        shared.check.push((minute, ctx.id, ctx.control_sender()));
        shared.online.insert(player_id, Registered { conn_id: ctx.id, tx: ctx.control_sender(), orphan: None });
    }

    /// `ULServer#delete_connection`.
    fn delete_connection(&self, ctx: &ConnCtx<Control>, player_id: Option<i64>) {
        let mut shared = self.shared.lock().unwrap();
        if let Some(id) = player_id {
            if !self.web_sessions || shared.online.get(&id).is_some_and(|r| r.conn_id == ctx.id) {
                shared.online.remove(&id);
            }
        }
        // `@@check_list[@check_min].delete(self) if @check_min`
        if let Some(&m) = shared.check_min.get(&ctx.id) {
            shared.check.retain(|(em, id, _)| !(*em == m && *id == ctx.id));
        }
    }

    /// Begin SRP for a registered player (shared by `auth_start` and `cs_open_social_auth`).
    async fn begin_auth(
        &self,
        conn: &mut AuthConn,
        ctx: &mut ConnCtx<Control>,
        mut player: Player,
        client_pub_key: String,
        open_social: bool,
    ) -> anyhow::Result<()> {
        conn.enrolment_available = false;
        let name = player.name.clone().unwrap_or_default();
        if player.is_penalty() {
            tracing::error!("AuthServer: [auth_fail] penalty {name}");
            ctx.send(send::sc_error_no(ERROR_LOCK_ACOUNT));
        } else if player.is_auth() {
            tracing::error!("AuthServer: [auth_fail] already Authed {name}");
            ctx.send(send::auth_fail());
            if open_social {
                player.auth_off(&self.pool).await?;
            }
        } else {
            if let Err(e) = player.auth_on(&self.pool).await {
                // ValidationFailed: @player (already ST_AUTH in memory) stays; @salt,
                // @rnd and @pub keep their old values.
                conn.player = Some(player);
                return Err(e.into());
            }
            let salt = player.salt.clone().unwrap_or_default();
            // UNLIGHT_SRP_RAND (comparison runs only): the server secret, in place of `rand_hex`,
            // so the replies can be compared with a Ruby server given the same value.
            let rnd = std::env::var("UNLIGHT_SRP_RAND").unwrap_or_else(|_| {
                let r = crate::rule::rng::kernel_below(1000);
                let now = crate::time::local_fixed(crate::time::now()).format("%Y-%m-%d %H:%M:%S %z").to_string();
                self.srp.rand_hex_with(r, &now)
            });
            let Some(verifier) = player.verifier.clone() else {
                // `get_server_public_key(@rnd, nil)`: nil.hex raises after @salt, @rnd and
                // @c_pub were set; @pub keeps its value and nothing is sent.
                conn.salt = Some(salt);
                conn.rnd = Some(rnd);
                conn.c_pub = Some(client_pub_key);
                conn.player = Some(player);
                anyhow::bail!("undefined method `hex' for nil:NilClass");
            };
            let s_pub = self.srp.server_public_key(&rnd, &verifier);
            tracing::info!("AuthServer: [auth_return] {salt},{s_pub}");
            ctx.send(send::auth_return(&salt, &s_pub));
            conn.salt = Some(salt);
            conn.rnd = Some(rnd);
            conn.c_pub = Some(client_pub_key);
            conn.s_pub = Some(s_pub);
        }
        // Ruby keeps @player even when the attempt is refused.
        conn.player = Some(player);
        Ok(())
    }

    /// `cert(m)`: confirm the client, log the player in and push out an older session.
    async fn cert(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>, m: &str) -> anyhow::Result<()> {
        let strong = conn.strong_key.clone().unwrap_or_default();
        let c_pub = conn.c_pub.clone().unwrap_or_default();
        let Some(player) = conn.player.as_mut() else { return Ok(()) };
        tracing::info!("AuthServer: [auth_cert] {}", player.name.as_deref().unwrap_or(""));
        ctx.send(send::auth_cert(self.srp.cert(crate::db::raw(&c_pub), m, &strong), player.id as u32));
        let logged_in = player.login(&self.pool, &ctx.ip, &strong).await?;
        let id = player.id;
        self.displace_previous(conn, ctx, id).await?;
        if conn.player.is_some() {
            self.regist_connection(ctx, id);
            conn.enrolment_available = logged_in;
        }
        Ok(())
    }

    async fn displace_previous(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>, id: i64) -> anyhow::Result<()> {
        let previous = {
            let shared = self.shared.lock().unwrap();
            shared.online.get(&id).map(|r| (r.conn_id, r.tx.clone()))
        };
        if let Some((conn_id, tx)) = previous {
            tracing::info!("<UID:{id}>AuthServer: [login push out] pushed out");
            if conn_id == ctx.id {
                self.push_out(conn, ctx).await?;
            } else if tx.is_closed() {
                // The entry is a closed connection (Ruby keeps the object): what
                // is sent to it goes nowhere, and its player, if it still has one,
                // is logged out and dropped.
                let orphan = self.shared.lock().unwrap().online.get_mut(&id).and_then(|r| r.orphan.take());
                if self.web_sessions {
                    if let Some(mut player) = orphan {
                        if let Err(error) = player.logout(&self.pool, true).await {
                            tracing::warn!("AuthServer: could not record play time for closed connection: {error}");
                        }
                    }
                } else {
                    let Some(mut p) = orphan else { anyhow::bail!("undefined method `logout' for nil:NilClass") };
                    p.logout(&self.pool, true).await?;
                }
            } else {
                let (ack, done) = crate::net::ack_pair();
                let _ = tx.send(Control::PushOut(ack));
                // An exception in the old connection's part goes on here and
                // skips `regist_connection`.
                if let Some(e) = done.await {
                    anyhow::bail!(e);
                }
            }
        }
        Ok(())
    }

    async fn enrol_web(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        if !std::mem::take(&mut conn.enrolment_available) {
            return Ok(());
        }
        let Some(player) = &conn.player else { return Ok(()) };
        let owns_connection = self.shared.lock().unwrap().online.get(&player.id)
            .is_some_and(|session| session.conn_id == ctx.id);
        if !owns_connection {
            return Ok(());
        }
        let ticket = web_session::issue_enrolment(&self.pool, player).await?;
        let mut reply = Writer::new(web_session::ENROL, Side::Send, false);
        reply.string(0, ticket.as_bytes());
        ctx.send(reply.finish());
        Ok(())
    }

    async fn resume_web(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>, body: &[u8]) -> anyhow::Result<()> {
        if conn.player.is_some() || !matches!(body.len(), 66 | 70) {
            send_web_resume(ctx, web_session::INVALID, 0, "");
            return Ok(());
        }
        let mut request = Reader::new(body, Side::Receive);
        let raw = request.string(0, "ticket")?;
        // Background recovery must never displace a newly authenticated device.
        let take_over = body.len() == 70 && request.int(4, "take_over")? == 1;
        if raw.len() != 64 || (body.len() == 70 && !take_over) {
            send_web_resume(ctx, web_session::INVALID, 0, "");
            return Ok(());
        }
        let ticket = std::str::from_utf8(&raw).unwrap_or_default();
        let Some((id, stamp)) = web_session::redeem_resume(&self.pool, ticket).await? else {
            send_web_resume(ctx, web_session::INVALID, 0, "");
            return Ok(());
        };
        let Some(mut player) = Player::find(&self.pool, id).await? else {
            send_web_resume(ctx, web_session::INVALID, 0, "");
            return Ok(());
        };
        if player.is_penalty() || web_session::credential_stamp(&player).as_deref() != Some(&stamp) {
            send_web_resume(ctx, web_session::INVALID, 0, "");
            return Ok(());
        }
        let registered = self.shared.lock().unwrap().online.contains_key(&id);
        if player.is_auth() || (registered && !take_over) {
            send_web_resume(ctx, web_session::BUSY, 0, "");
            return Ok(());
        }
        if !registered && self.user_limit > 0 && self.online_count() >= self.user_limit {
            send_web_resume(ctx, web_session::BUSY, 0, "");
            return Ok(());
        }
        let key = web_session::random_hex::<20>()?;
        // Auth commands are serialized by the service reactor, including the
        // acknowledgement from an older connection displaced by this command.
        player.auth_on(&self.pool).await?;
        match player.login(&self.pool, &ctx.ip, &key).await {
            Ok(true) => {}
            Ok(false) => {
                ctx.close();
                return Ok(());
            }
            Err(error) => {
                if player.refresh(&self.pool).await.is_ok() {
                    let _ = player.auth_off(&self.pool).await;
                }
                return Err(error);
            }
        }
        conn.player = Some(player);
        self.displace_previous(conn, ctx, id).await?;
        self.regist_connection(ctx, id);
        send_web_resume(ctx, web_session::OK, id as u32, &key);
        Ok(())
    }

    /// Body of `pushout` as it runs on the pushed-out connection.
    async fn push_out(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        ctx.send(send::sc_error_no(ERROR_DOUBLE_LOGIN));
        if self.web_sessions {
            if let Some(mut player) = conn.player.take() {
                // The new login has already rotated the key. Retire the old
                // socket even if recording its play time fails.
                if let Err(error) = player.logout(&self.pool, true).await {
                    tracing::warn!("AuthServer: could not record play time for displaced connection: {error}");
                }
                self.delete_connection(ctx, Some(player.id));
            }
            ctx.deliver_on_close();
            ctx.close();
            return Ok(());
        }
        // `@@online_list[id].player.logout(true)`: a connection already pushed
        // out has no player, and the call raises.
        let Some(p) = conn.player.as_mut() else { anyhow::bail!("undefined method `logout' for nil:NilClass") };
        p.logout(&self.pool, true).await?;
        ctx.send(send::sc_keep_alive());
        conn.player = None;
        Ok(())
    }
}

fn send_web_resume(ctx: &mut ConnCtx<Control>, status: u32, player_id: u32, key: &str) {
    let mut reply = Writer::new(web_session::RESUME, Side::Send, false);
    reply.int(4, status);
    reply.int(4, player_id);
    reply.string(0, key.as_bytes());
    ctx.send(reply.finish());
}

impl Service for AuthServer {
    type Conn = AuthConn;
    type Control = Control;

    fn name(&self) -> &'static str {
        "AuthServer"
    }

    /// `AuthServer.exit_server`: `Player.auth_off_all`, `Player.logout_all`, no `super`.
    async fn exit_server(&self) -> anyhow::Result<()> {
        crate::db::player::Player::auth_off_all(&self.pool).await?;
        crate::db::player::Player::logout_all(&self.pool).await?;
        tracing::info!("AuthServer: ShutDown!");
        Ok(())
    }

    fn exit_logs_out(&self) -> bool {
        false
    }

    fn command_count(&self) -> usize {
        if self.web_sessions { web_session::RESUME as usize } else { Request::COUNT }
    }

    fn new_conn(&self) -> AuthConn {
        AuthConn::default()
    }

    async fn handle(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        if self.web_sessions {
            match cmd.cmd {
                web_session::ENROL if cmd.body.is_empty() => return self.enrol_web(conn, ctx).await,
                web_session::RESUME => return self.resume_web(conn, ctx, &cmd.body).await,
                _ => {}
            }
        }
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        // Only these handlers run with a nil field (the server_type) like the
        // original; for the rest a nil field raises before anything happens.
        let st_nil = nils != 0;
        if st_nil && !matches!(req, Request::Register { .. } | Request::CsOpenSocialRegister { .. } | Request::CsReregister { .. } | Request::CsUpdateTutoPlay { .. }) {
            return Err(unlight_protocol::DecodeError::Truncated("nil field").into());
        }
        match req {
            Request::Register { name, email, salt, verifire, server_type } => {
                let salt_len = salt.len();
                let (name, email, salt, verifier) = (text(&name), text(&email), text(&salt), text(&verifire));
                let server_type = (!st_nil).then_some(server_type as i64);
                let st_s = server_type.map_or(String::new(), |v| v.to_string());
                tracing::info!("AuthServer: [register] {name} ,{salt}, {verifier}, {st_s}");
                let r = Player::regist(&self.pool, &name, &email, &salt, salt_len, &verifier, server_type).await?;
                ctx.send(send::regist_result(r));
            }
            Request::AuthStart { name, client_pub_key } => {
                let (name, c_pub) = (text(&name), text(&client_pub_key));
                if self.user_limit > 0 && self.online_count() >= self.user_limit {
                    tracing::error!("AuthServer: [auth_fail] user limit over");
                    ctx.send(send::auth_user_limit());
                    return Ok(());
                }
                tracing::info!("AuthServer: [auth_start] {name} ,{c_pub} ,{}", self.online_count());
                match Player::find_by_name(&self.pool, &name).await? {
                    Some(p) => self.begin_auth(conn, ctx, p, c_pub, false).await?,
                    None => {
                        tracing::error!("AuthServer: [auth_fail] no registration  {name}");
                        conn.player = None;
                        ctx.send(send::auth_fail());
                    }
                }
            }
            Request::AuthGetMatcher { matcher } => {
                let matcher = text(&matcher);
                let (Some(player), Some(c_pub), Some(s_pub), Some(rnd), Some(salt)) =
                    (conn.player.as_ref(), conn.c_pub.clone(), conn.s_pub.clone(), conn.rnd.clone(), conn.salt.clone())
                else {
                    anyhow::bail!("auth_get_matcher before auth_start");
                };
                let Some(verifier) = player.verifier.clone() else { anyhow::bail!("undefined method `hex' for nil:NilClass") };
                let name = player.name.clone().unwrap_or_default();
                let sess = self.srp.session_key(crate::db::raw(&c_pub), &s_pub, &verifier, &rnd);
                let strong = self.srp.strong_key(&sess);
                conn.strong_key = Some(strong.clone());
                let m = self
                    .srp
                    .matcher_salt(crate::db::raw(&c_pub), &s_pub, &crate::db::raw(&name), &crate::db::raw(&salt), &strong)
                    .map_err(|e| anyhow::anyhow!(e))?;
                if matcher == m {
                    if player.is_auth() {
                        self.cert(conn, ctx, &m).await?;
                    } else {
                        tracing::info!("AuthServer: [auth_fail] no Auth {name}");
                        ctx.send(send::auth_fail());
                    }
                } else {
                    tracing::info!("AuthServer: [auth_fail] wrong pass {name}");
                    if let Some(p) = conn.player.as_mut() {
                        p.pass_failed(&self.pool).await?;
                    }
                    ctx.send(send::sc_request_reregist());
                }
            }
            Request::Logout => self.logout(conn, ctx).await,
            Request::CsOpenSocialAuth { user_id, client_pub_key } => {
                let (name, c_pub) = (text(&user_id), text(&client_pub_key));
                tracing::info!("AuthServer: [cs_os_auth_start] {name} ,{c_pub}");
                match Player::find_by_name(&self.pool, &name).await? {
                    Some(p) => self.begin_auth(conn, ctx, p, c_pub, true).await?,
                    None => {
                        tracing::info!("AuthServer: [sc_open_social_not_regist] {name} ,{c_pub}");
                        conn.player = None;
                        ctx.send(send::sc_open_social_not_regist());
                    }
                }
            }
            Request::CsOpenSocialRegister { use_id, salt, verifire, server_type } => {
                let salt_len = salt.len();
                let (name, salt, verifier) = (text(&use_id), text(&salt), text(&verifire));
                let server_type = (!st_nil).then_some(server_type as i64);
                let st_s = server_type.map_or(String::new(), |v| v.to_string());
                tracing::info!("AuthServer: [cs_os_register] {name} ,{salt}, {verifier}, {st_s}");
                let r = Player::regist(&self.pool, &name, "openplatform@dena.jp", &salt, salt_len, &verifier, server_type)
                    .await?;
                ctx.send(send::regist_result(r));
            }
            Request::CsKeepAlive => {
                ctx.send(send::sc_keep_alive());
                tracing::info!("AuthServer : KeepAlive!");
            }
            Request::CsReregister { use_id, salt, verifire, server_type } => {
                let salt_len = salt.len();
                let (name, salt, verifier) = (text(&use_id), text(&salt), text(&verifire));
                tracing::info!("AuthServer: [cs_os_reregister] {name} ,{salt}, {verifier} ({server_type})");
                Player::reregist(&self.pool, &name, "openplatform@dena.jp", &salt, salt_len, &verifier).await?;
            }
            Request::CsUpdateInvitedUser { users } => {
                // InviteLog.invite checks Player[:name => self.name] first, which
                // always exists, so the original never records anything here.
                if let Some(p) = &conn.player {
                    tracing::info!("<UID:{}>AUTHServer: [cs_update_invited_users] {}", p.id, text(&users));
                }
            }
            Request::CsUpdateTutoPlay { r#type } => {
                if let Some(p) = conn.player.as_mut() {
                    let t = (!st_nil).then_some(r#type as i64);
                    tracing::info!("<UID:{}>AUTHServer: [cs_update_tute_play] {}", p.id, t.map_or(String::new(), |v| v.to_string()));
                    p.update_played_tutorial(&self.pool, t).await?;
                }
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(ack) => {
                if let Err(e) = self.push_out(conn, ctx).await {
                    ack.raise(format!("{e:#}"));
                }
                Ok(())
            }
            Control::KeepAlive => {
                ctx.send(send::sc_keep_alive());
                if let Some(p) = &conn.player {
                    tracing::info!("<UID:{}>AuthServer: [keep alive go]", p.id);
                }
                Ok(())
            }
        }
    }

    /// `ULServer#logout`. AuthServer has no `do_logout`, so the player row is
    /// left as is; only the registration is dropped.
    async fn logout(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>) {
        if let Some(p) = conn.player.take() {
            self.delete_connection(ctx, Some(p.id));
            tracing::info!("<UID:{}>AuthServer: [LogOut] {}", p.id, ctx.ip);
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut AuthConn, ctx: &mut ConnCtx<Control>) {
        if let Some(mut p) = conn.player.take() {
            let r: anyhow::Result<()> = async {
                p.auth_off(&self.pool).await?;
                p.logout(&self.pool, false).await?;
                Ok(())
            }
            .await;
            match r {
                // `rescue => e; puts e.message`: delete_connection is skipped and
                // the connection stays registered with its player.
                Err(e) => {
                    tracing::error!("AuthServer: unbind {e:#}");
                    let mut shared = self.shared.lock().unwrap();
                    if let Some(reg) = shared.online.get_mut(&p.id).filter(|r| r.conn_id == ctx.id) {
                        reg.orphan = Some(p);
                    }
                }
                Ok(()) => {
                    // delete_connection removes whoever is registered under this id,
                    // as in Ruby.
                    self.delete_connection(ctx, Some(p.id));
                    tracing::info!("AuthServer: [online num] {}", self.online_count());
                }
            }
        }
        tracing::info!("AuthServer: Connection unbind >> {}", ctx.ip);
    }
}
