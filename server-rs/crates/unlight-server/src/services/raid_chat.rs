//! Port of `protocol/raidchatserver.rb` + `controller/raid_chat_controller.rb`
//! (`RaidChatServer`, port 12090): the comments of a raid vortex and the
//! boss damage other players dealt meanwhile.

use std::sync::Arc;
use std::time::Duration;

use sqlx::SqlitePool;
use unlight_protocol::raid_chat::{send, Request};
use unlight_protocol::Inbound;

use crate::db::profound::{self, AvatarBrief, Profound, ProfoundLog, PRF_MSGDLG_DAMAGE, PRF_MSGDLG_REPAIR};
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

#[derive(Debug)]
pub enum Control {
    /// `pushout`: the player logged in again on another connection.
    PushOut(crate::net::Ack),
    KeepAlive,
}

pub struct RaidChatServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
}

#[derive(Default)]
pub struct RaidChatConn {
    session: Session,
    /// `@avatar` (read once at login).
    avatar: Option<AvatarBrief>,
}

/// What `cs_update_boss_hp` sends.
pub enum BossHpMsg {
    /// `sc_send_boss_damage(prf_id, damage, str_data, state, state_update)`
    Damage(u32, u32, String, u32, bool),
    /// `sc_update_boss_hp(prf_id, damage)`
    Hp(u32, u32),
}

/// `cs_update_boss_hp(prf_id, now_dmg)` of the RaidChat and RaidData controllers.
pub async fn update_boss_hp(
    pool: &SqlitePool,
    avatar_id: i64,
    prf_id: Option<u32>,
    now_dmg: Option<u32>,
    emit: &mut (dyn FnMut(BossHpMsg) + Send),
) -> anyhow::Result<()> {
    // A short command leaves `prf_id` / `now_dmg` nil; `Profound[nil]` is nil.
    let mut prf = match prf_id {
        Some(id) => Profound::get(pool, id as i64).await?,
        None => None,
    };
    if let Some(p) = prf.as_mut() {
        // view_start_dmg: only the name-view flags used it, and those are always true.
        p.param_view_start_damage(pool).await?;
    }
    let (boss_damage, logs) =
        ProfoundLog::get_now_damage_nil(pool, avatar_id, prf_id.map(i64::from), now_dmg.map(i64::from)).await?;
    let nil_int = || anyhow::anyhow!("no implicit conversion of nil into Integer");
    let prf_str = prf_id.map_or(String::new(), |p| p.to_string());
    let nil = |m: &str| anyhow::anyhow!("undefined method `{m}' for nil:NilClass");
    for log in logs {
        let msg_type = if log.avatar_id != Some(0) { PRF_MSGDLG_DAMAGE } else { PRF_MSGDLG_REPAIR };
        let mut msg_data: Vec<String> = Vec::new();
        msg_data.push(log.avatar_name.clone().ok_or_else(|| nil("force_encoding"))?);
        if msg_type == PRF_MSGDLG_DAMAGE {
            msg_data.push(log.boss_name.clone().ok_or_else(|| nil("force_encoding"))?);
        }
        msg_data.push(log.damage.map_or(String::new(), |d| d.to_string()));
        let state = prf.as_ref().ok_or_else(|| nil("state"))?.state;
        // `[nil].pack('N')` in the send method.
        let packed = |v: Option<i64>| v.ok_or_else(|| anyhow::anyhow!("no implicit conversion of nil into Integer"));
        let pid = prf_id.ok_or_else(nil_int)?;
        let damage = packed(log.damage)?;
        let state = packed(state)?;
        emit(BossHpMsg::Damage(
            pid,
            damage as u32,
            format!("{prf_str}:{msg_type}:{}", msg_data.join(",")),
            state as u32,
            false,
        ));
    }
    let pid = prf_id.ok_or_else(nil_int)?;
    let boss_damage = boss_damage.ok_or_else(nil_int)?;
    emit(BossHpMsg::Hp(pid, boss_damage as u32));
    Ok(())
}

impl RaidChatServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self { pool, keys, online: OnlineList::default() })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            // EM::PeriodicTimer: the next run is `interval` after this one ends.
            let period = Duration::from_secs(60);
            let timer = crate::net::Timer::new();
            loop {
                timer.sleep(period).await;
                let Some(s) = me.upgrade() else { break };
                // A timer callback runs on the reactor like any other.
                let _reactor = crate::net::timer_reactor(&timer).await;
                for tx in s.online.due_this_minute() {
                    // a raise ends the firing (the timer's rescue)
                    if tx.send_raises() {
                        break;
                    }
                    let _ = tx.send(Control::KeepAlive);
                }
                tracing::info!("RaidChatServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// The comments newer than `last_id`, as `sc_update_comment` sends them.
    async fn send_comments(&self, ctx: &mut ConnCtx<Control>, prf_id: Option<u32>, last_id: Option<u32>) -> anyhow::Result<()> {
        let (ret, new_last_id) = profound::get_comment(&self.pool, prf_id.map(i64::from), last_id.map(i64::from)).await?;
        let set: Vec<String> = ret
            .iter()
            .map(|pc| format!("{}:{}", pc.a_name.as_deref().unwrap_or(""), pc.comment.as_deref().unwrap_or("")))
            .collect();
        if !set.is_empty() {
            // `[nil].pack('N')` raises for a nil profound id.
            let Some(prf_id) = prf_id else { anyhow::bail!("no implicit conversion of nil into Integer") };
            let Some(new_last_id) = new_last_id else { anyhow::bail!("no implicit conversion of nil into Integer") };
            ctx.send(send::sc_update_comment(prf_id, set.join(","), new_last_id as u32));
        }
        Ok(())
    }
}

impl Service for RaidChatServer {
    type Conn = RaidChatConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "RaidChatServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> RaidChatConn {
        RaidChatConn::default()
    }

    async fn handle(&self, conn: &mut RaidChatConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        let pool = &self.pool;
        // A short command leaves its missing int fields nil (`unpack` past the end).
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        let opt = |k: u32, v: u32| (nils & (1 << k) == 0).then_some(v);
        let show = |v: Option<u32>| v.map_or(String::new(), |v| v.to_string());
        match req {
            Request::Negotiation { uid } => {
                if let Some(sign) = conn.session.negotiation(pool, ctx, uid).await? {
                    ctx.send(send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    let id = conn.session.player.as_ref().unwrap().id;
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{id}>RaidChatServer: [login push out] pushed out");
                        // pushout: online_list[id].player.logout(true), then online_list[id].logout.
                        if is_self {
                            conn.session.player.as_mut().unwrap().logout(pool, true).await?;
                            self.logout(conn, ctx).await;
                            return Ok(());
                        }
                        // Both calls act on the old connection's player; an
                        // exception there goes on in this login.
                        if let Some((_, tx)) = self.online.get(id) {
                            let (ack, done) = crate::net::ack_pair();
                            if tx.send(Control::PushOut(ack)).is_err() {
                                anyhow::bail!("undefined method `logout' for nil:NilClass");
                            }
                            if let Some(e) = done.await {
                                anyhow::bail!(e);
                            }
                        }
                    }
                    self.online.regist(ctx, id);
                    ctx.send(send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey));
                    // do_login
                    if let Some(av) = AvatarBrief::current_of(pool, id).await? {
                        conn.avatar = Some(av);
                    }
                }
                LoginStep::Rejected => {
                    ctx.send(send::login_fail());
                    ctx.close();
                }
                LoginStep::Ignored => {}
            },
            Request::Logout => self.logout(conn, ctx).await,
            Request::CsKeepAlive => {
                ctx.send(send::sc_keep_alive());
                tracing::info!("<UID:{uid}> RaidChatServer : KeepAlive!");
            }
            Request::CsSetComment { prf_id, comment, last_id } => {
                let (prf_id, last_id) = (opt(0, prf_id), opt(2, last_id));
                tracing::info!("<UID:{uid}>RaidChatServer: [cs_set_comment] prf_id:{}", show(prf_id));
                if let Some(av) = &conn.avatar {
                    // comment.force_encoding("UTF-8") then pc.save: the sqlite3 adapter's quote (gsub) raises
                    // ArgumentError on an invalid UTF-8 string, so nothing is stored and nothing is sent.
                    std::str::from_utf8(&comment).map_err(|_| anyhow::anyhow!("invalid byte sequence in UTF-8"))?;
                    // `pc.name = @avatar.name`: a stored name that is not UTF-8 raises too.
                    if let Some(n) = av.name.as_deref() {
                        crate::db::utf8_literal_check(n)?;
                    }
                    let comment = unlight_protocol::rawstr::encode(&comment);
                    profound::set_comment(pool, prf_id.map(i64::from), av.id, av.name.as_deref(), &comment).await?;
                    self.send_comments(ctx, prf_id, last_id).await?;
                }
            }
            Request::CsRequestComment { prf_id, last_id } => {
                let (prf_id, last_id) = (opt(0, prf_id), opt(1, last_id));
                tracing::info!("<UID:{uid}>RaidChatServer: [cs_request_comment] prf_id:{} last_id:{}", show(prf_id), show(last_id));
                self.send_comments(ctx, prf_id, last_id).await?;
            }
            Request::CsUpdateBossHp { prf_id, now_dmg } => {
                if let Some(av) = &conn.avatar {
                    let mut emit = |m: BossHpMsg| match m {
                        BossHpMsg::Damage(p, d, s, st, u) => ctx.send(send::sc_send_boss_damage(p, d, s, st, u)),
                        BossHpMsg::Hp(p, d) => ctx.send(send::sc_update_boss_hp(p, d)),
                    };
                    update_boss_hp(pool, av.id, opt(0, prf_id), opt(1, now_dmg), &mut emit).await?;
                }
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut RaidChatConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(ack) => {
                // pushout: online_list[id].player.logout(true), then online_list[id].logout.
                match conn.session.player.as_mut() {
                    None => ack.raise("undefined method `logout' for nil:NilClass".into()),
                    Some(p) => match p.logout(&self.pool, true).await {
                        Err(e) => ack.raise(e.to_string()),
                        Ok(_) => self.logout(conn, ctx).await,
                    },
                }
            }
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut RaidChatConn, ctx: &mut ConnCtx<Control>) {
        if let Some(p) = conn.session.player.take() {
            self.online.delete(ctx, Some(p.id));
            tracing::info!("<UID:{}>RaidChatServer: [LogOut] {}", p.id, ctx.ip);
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut RaidChatConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // The unbind log line reads @player after logout cleared it, so it never prints.
            self.logout(conn, ctx).await;
        }
    }
}
