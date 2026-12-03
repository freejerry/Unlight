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
    prf_id: u32,
    now_dmg: u32,
    emit: &mut (dyn FnMut(BossHpMsg) + Send),
) -> anyhow::Result<()> {
    let mut prf = Profound::get(pool, prf_id as i64).await?;
    if let Some(p) = prf.as_mut() {
        // view_start_dmg: only the name-view flags used it, and those are always true.
        p.param_view_start_damage(pool).await?;
    }
    let (boss_damage, logs) = ProfoundLog::get_now_damage(pool, avatar_id, prf_id as i64, now_dmg as i64).await?;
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
        let damage = packed(log.damage)?;
        let state = packed(state)?;
        emit(BossHpMsg::Damage(
            prf_id,
            damage as u32,
            format!("{prf_id}:{msg_type}:{}", msg_data.join(",")),
            state as u32,
            false,
        ));
    }
    emit(BossHpMsg::Hp(prf_id, boss_damage as u32));
    Ok(())
}

impl RaidChatServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self { pool, keys, online: OnlineList::default() })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(60));
            // EM::PeriodicTimer reschedules after each run and never bursts.
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            tick.tick().await;
            loop {
                tick.tick().await;
                let Some(s) = me.upgrade() else { break };
                for tx in s.online.due_this_minute() {
                    let _ = tx.send(Control::KeepAlive);
                }
                tracing::info!("RaidChatServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// The comments newer than `last_id`, as `sc_update_comment` sends them.
    async fn send_comments(&self, ctx: &mut ConnCtx<Control>, prf_id: u32, last_id: u32) -> anyhow::Result<()> {
        let (ret, new_last_id) = profound::get_comment(&self.pool, prf_id as i64, last_id as i64).await?;
        let set: Vec<String> = ret
            .iter()
            .map(|pc| format!("{}:{}", pc.a_name.as_deref().unwrap_or(""), pc.comment.as_deref().unwrap_or("")))
            .collect();
        if !set.is_empty() {
            ctx.send(send::sc_update_comment(prf_id, set.join(","), new_last_id as u32));
        }
        Ok(())
    }
}

impl Service for RaidChatServer {
    type Conn = RaidChatConn;
    type Control = Control;

    fn exit_logouts(&self, conn_id: u64) -> usize {
        self.online.entries_of(conn_id)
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
        match Request::decode(cmd.cmd, &cmd.body)? {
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
                tracing::info!("<UID:{uid}>RaidChatServer: [cs_set_comment] prf_id:{prf_id}");
                if let Some(av) = &conn.avatar {
                    let comment = String::from_utf8_lossy(&comment);
                    profound::set_comment(pool, prf_id as i64, av.id, av.name.as_deref(), &comment).await?;
                    self.send_comments(ctx, prf_id, last_id).await?;
                }
            }
            Request::CsRequestComment { prf_id, last_id } => {
                tracing::info!("<UID:{uid}>RaidChatServer: [cs_request_comment] prf_id:{prf_id} last_id:{last_id}");
                self.send_comments(ctx, prf_id, last_id).await?;
            }
            Request::CsUpdateBossHp { prf_id, now_dmg } => {
                if let Some(av) = &conn.avatar {
                    let mut emit = |m: BossHpMsg| match m {
                        BossHpMsg::Damage(p, d, s, st, u) => ctx.send(send::sc_send_boss_damage(p, d, s, st, u)),
                        BossHpMsg::Hp(p, d) => ctx.send(send::sc_update_boss_hp(p, d)),
                    };
                    update_boss_hp(pool, av.id, prf_id, now_dmg, &mut emit).await?;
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
            self.logout(conn, ctx).await;
        }
        tracing::info!("RaidChatServer: Connection unbind >> {}", ctx.ip);
    }
}
