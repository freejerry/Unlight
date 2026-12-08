//! Port of `protocol/raidrankserver.rb` + `controller/raid_rank_controller.rb`
//! (`RaidRankServer`, port 12070): the score rankings of a raid vortex.

use std::sync::Arc;
use std::time::Duration;

use sqlx::SqlitePool;
use unlight_protocol::raid_rank::{send, Request};
use unlight_protocol::Inbound;

use crate::db::profound::{AvatarBrief, Profound, ProfoundInventory, NOTICE_TYPE_FIN_PRF_RANKING};
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

#[derive(Debug)]
pub enum Control {
    /// `pushout`: the player logged in again on another connection.
    PushOut(crate::net::Ack),
    KeepAlive,
}

pub struct RaidRankServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
}

/// `@avatar` as this controller uses it: its id and the cached
/// `profound_inventories` association (never refreshed here).
struct RankAvatar {
    id: i64,
    prf_invs: Option<Vec<ProfoundInventory>>,
}

#[derive(Default)]
pub struct RaidRankConn {
    session: Session,
    avatar: Option<RankAvatar>,
    /// `@rank_prf_inv`
    rank_prf_inv: Option<ProfoundInventory>,
}

impl RaidRankServer {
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
                tracing::info!("RaidRankServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// `do_login`.
    async fn do_login(&self, conn: &mut RaidRankConn) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        tracing::info!("<UID:{uid}>RaidRankServer: [do_login]");
        if let Some(p) = &conn.session.player {
            if let Some(av) = AvatarBrief::current_of(&self.pool, p.id).await? {
                conn.avatar = Some(RankAvatar { id: av.id, prf_invs: None });
            }
        }
        Ok(())
    }
}

/// `cs_request_ranking_list(inv_id, offset, count)` of the RaidRank and
/// RaidData controllers: `[profound_id, ranking string]` to send.
pub async fn request_ranking_list(
    pool: &SqlitePool,
    rank_prf_inv: &mut Option<ProfoundInventory>,
    inv_id: i64,
    offset: Option<i64>,
    count: Option<i64>,
) -> anyhow::Result<Option<(i64, String)>> {
    // A nil inv_id never equals the cached id, and `ProfoundInventory[nil]` is nil.
    if rank_prf_inv.as_ref().is_none_or(|i| i.id != inv_id) {
        *rank_prf_inv = ProfoundInventory::get(pool, inv_id).await?;
    }
    let Some(inv) = rank_prf_inv.as_mut() else { return Ok(None) };
    inv.init_ranking(pool, false).await?;
    // `offset+count-1` raises for a nil offset or count.
    let Some(offset) = offset else { anyhow::bail!("undefined method `+' for nil:NilClass") };
    let Some(count) = count else { anyhow::bail!("nil can't be coerced into Integer") };
    let ret = inv.get_ranking_str(pool, offset, offset + count - 1).await?;
    // `ret.size > 1` counts characters.
    if ret.chars().count() > 1 {
        return Ok(Some((crate::db::live_avatar::pk(inv.profound_id)?, ret)));
    }
    Ok(None)
}

impl Service for RaidRankServer {
    type Conn = RaidRankConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "RaidRankServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> RaidRankConn {
        RaidRankConn::default()
    }

    async fn handle(&self, conn: &mut RaidRankConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        let pool = &self.pool;
        // Missing int/char fields are nil (`unpack` past the end); a nil id finds
        // nothing, as id 0 does, and logs as "".
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        let opt = |k: u32, v: i64| (nils & (1 << k) == 0).then_some(v);
        let show = |v: Option<i64>| v.map_or(String::new(), |v| v.to_string());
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
                        tracing::info!("<UID:{id}>RaidRankServer: [login push out] pushed out");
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
                    self.do_login(conn).await?;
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
                tracing::info!("<UID:{uid}> RaidRankServer : KeepAlive!");
            }
            Request::CsRequestRankingList { inv_id, offset, count } => {
                let (o, c) = (opt(1, offset as i64), opt(2, count as i64));
                tracing::info!(
                    "<UID:{uid}>RaidRankServer: [cs_request_ranking_list] inv_id:{} offset:{} count:{}",
                    show(opt(0, inv_id as i64)),
                    show(o),
                    show(c)
                );
                let r = request_ranking_list(pool, &mut conn.rank_prf_inv, inv_id as i64, o, c).await?;
                if let Some((prf_id, ret)) = r {
                    ctx.send(send::sc_update_ranking_list(prf_id as u32, offset, ret));
                }
            }
            Request::CsRequestRankInfo { inv_id } => {
                tracing::info!("<UID:{uid}>RaidRankServer: [cs_request_rank_info] inv_id:{}", show(opt(0, inv_id as i64)));
                let Some(av) = conn.avatar.as_mut() else { return Ok(()) };
                if av.prf_invs.is_none() {
                    av.prf_invs = Some(ProfoundInventory::of_avatar(pool, av.id).await?);
                }
                if let Some(inv) = av.prf_invs.as_mut().unwrap().iter_mut().find(|i| i.id == inv_id as i64) {
                    let rank = inv.get_profound_rank(pool).await?;
                    if inv.profound_id != Some(0) {
                        let prf_id = crate::db::live_avatar::pk(inv.profound_id)?;
                        let score = crate::db::live_avatar::pk(rank.score)?;
                        ctx.send(send::sc_update_rank(prf_id as u32, rank.rank as u32, score as u32));
                    }
                }
            }
            Request::CsGetProfoundResultRanking { prf_id } => {
                tracing::info!("<UID:{uid}>RaidRankServer: [cs_get_profound_result_ranking] prf_id:{}", show(opt(0, prf_id as i64)));
                let Some(av) = conn.avatar.as_ref() else { return Ok(()) };
                let self_inv = ProfoundInventory::get_avatar_profound_for_id(pool, av.id, prf_id as i64).await?;
                let prf = Profound::get(pool, prf_id as i64).await?;
                if let (Some(mut self_inv), Some(prf)) = (self_inv, prf) {
                    if let Some(defeat_avatar) = AvatarBrief::get(pool, prf.found_avatar_id).await? {
                        let (list, self_rank) = self_inv.get_finish_ranking_notice_str(pool, &defeat_avatar, false).await?;
                        if !list.is_empty() {
                            let set = format!("{prf_id}+{NOTICE_TYPE_FIN_PRF_RANKING}+{self_rank}+{}", list.join(","));
                            ctx.send(send::sc_profound_result_ranking(set));
                        }
                    }
                }
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut RaidRankConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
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

    async fn logout(&self, conn: &mut RaidRankConn, ctx: &mut ConnCtx<Control>) {
        if let Some(p) = conn.session.player.take() {
            self.online.delete(ctx, Some(p.id));
            tracing::info!("<UID:{}>RaidRankServer: [LogOut] {}", p.id, ctx.ip);
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut RaidRankConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // The unbind log line reads @player after logout cleared it, so it never prints.
            self.logout(conn, ctx).await;
        }
    }
}
