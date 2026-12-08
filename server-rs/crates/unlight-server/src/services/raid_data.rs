//! Port of `protocol/raiddataserver.rb` + `controller/raid_data_controller.rb`
//! (`RaidDataServer`, port 12100): the vortex inventories of the avatar, their
//! notices, rewards, hashes and settings.

use std::sync::Arc;
use std::time::Duration;

use sqlx::SqlitePool;
use unlight_protocol::raid_data::{send, Request};
use unlight_protocol::Inbound;

use crate::db::achievement::{ruby_to_i, AchEvent};
use crate::db::live_avatar::{pk, pk_str, LiveAvatar};
use crate::db::live_avatar_profound::{GetProfound, ERROR_PRF_CANT_HASH_COPY};
use crate::db::profound::{AvatarBrief, Profound, ProfoundInventory, PRF_COPY_TYPE_ALL, PRF_COPY_TYPE_FRIENDS};
use crate::db::social::{existing_links, TYPE_FRIEND};
use crate::net::{ConnCtx, Service};
use crate::services::raid_chat::{update_boss_hp, BossHpMsg};
use crate::services::raid_rank::request_ranking_list;
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

#[derive(Debug)]
pub enum Control {
    /// `pushout`: the player logged in again on another connection.
    PushOut(crate::net::Ack),
    KeepAlive,
}

pub struct RaidDataServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
}

#[derive(Default)]
pub struct RaidDataConn {
    session: Session,
    avatar: Option<LiveAvatar>,
    /// `@rank_prf_inv`
    rank_prf_inv: Option<ProfoundInventory>,
}

impl RaidDataServer {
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
                tracing::info!("RaidDataServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// Send the avatar events `regist_avatar_event` listens to.
    fn flush(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar) {
        let u = |v: i64| v as u32;
        for ev in av.ach.events.drain(..) {
            ctx.send(match ev {
                AchEvent::ProfoundInfo(p) => send::sc_resend_profound_inventory(
                    u(p.data_id),
                    &p.hash,
                    &p.close_at,
                    &p.created_at,
                    u(p.state),
                    u(p.map_id),
                    u(p.pos_idx),
                    u(p.copy_type),
                    p.set_defeat_reward,
                    u(p.now_damage),
                    u(p.finder_id),
                    &p.finder_name,
                    u(p.inv_id),
                    u(p.profound_id),
                    u(p.deck_idx),
                    u(p.chara_card_dmg[0]),
                    u(p.chara_card_dmg[1]),
                    u(p.chara_card_dmg[2]),
                    u(p.damage_count),
                    u(p.inv_state),
                    u(p.deck_status),
                ),
                AchEvent::ProfoundInventoryFinish => send::sc_resend_profound_inventory_finish(),
                AchEvent::ItemUse(id) => send::sc_use_item(u(id)),
                AchEvent::Clear([id, t, i, n, s]) => send::sc_achievement_clear(u(id), u(t), u(i), u(n), u(s)),
                AchEvent::AddNew(id) => send::sc_add_new_achievement(u(id)),
                AchEvent::Delete(id) => send::sc_delete_achievement(u(id)),
                AchEvent::Update(l) => {
                    let [a, b, c, d, e] = l.strings();
                    send::sc_update_achievement_info(a, b, c, d, e)
                }
                // Not registered by the RaidData controller.
                _ => continue,
            });
        }
    }

    fn reply(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar, msg: Vec<u8>) {
        Self::flush(ctx, av);
        ctx.send(msg);
    }

    /// `do_login`.
    async fn do_login(&self, conn: &mut RaidDataConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let Some(player_id) = conn.session.player.as_ref().map(|p| p.id) else { return Ok(()) };
        let first: Option<i64> = sqlx::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(player_id)
            .fetch_optional(&self.pool)
            .await?;
        let Some(avatar_id) = first else { return Ok(()) };
        let Some(av) = LiveAvatar::load(&self.pool, avatar_id).await? else { return Ok(()) };
        let av = conn.avatar.insert(av);
        av.ach.chain.server = crate::db::ev_chain::EvServer::RaidData;
        let r = async {
            av.new_profound_check().await?;
            av.resend_profound_inventory(None, true).await
        }
        .await;
        Self::flush(ctx, av);
        r
    }

    /// The commands that use `@avatar`.
    async fn avatar_command(
        &self,
        av: &mut LiveAvatar,
        ctx: &mut ConnCtx<Control>,
        uid: i64,
        req: Request,
        nils: u32,
    ) -> anyhow::Result<()> {
        let pool = &self.pool;
        let nil0 = nils & 1 != 0;
        let show = |v: u32| if nil0 { String::new() } else { v.to_string() };
        match req {
            Request::CsAvatarUseItem { inv_id } => {
                tracing::info!("<UID:{uid}>RaidServer: [cs_avatar_use_item]");
                let e = av.use_item(inv_id as i64).await?;
                crate::db::live_avatar_items::check_use_item_false(e)?;
                if e > 0 {
                    Self::reply(ctx, av, send::sc_error_no(e as u32));
                } else {
                    let item: Option<Option<i64>> =
                        sqlx::query_scalar("SELECT avatar_item_id FROM item_inventories WHERE id = ?")
                            .bind(inv_id as i64)
                            .fetch_optional(pool)
                            .await?;
                    let Some(item) = item else { anyhow::bail!("undefined method `avatar_item_id' for nil:NilClass") };
                    tracing::info!("<UID:{uid}>RaidServer: [avatar_use_item] use_item_id:{}", item.unwrap_or(0));
                }
            }
            Request::CsRequestNotice => {
                av.new_profound_check().await?;
                av.new_profound_inventory_check().await?;
                let notice = av.get_profound_notice().await?;
                if !notice.is_empty() {
                    Self::reply(ctx, av, send::sc_add_notice(notice));
                }
            }
            Request::CsRequestUpdateInventory { inv_id_list } => {
                let s = crate::db::player::text(&inv_id_list);
                let mut id_list: Vec<i64> = crate::db::live_avatar::ruby_split(&s, ",").into_iter().map(ruby_to_i).collect();
                let new_ids = av.new_profound_check().await?;
                id_list.extend(new_ids);
                av.resend_profound_inventory(Some(&id_list), true).await?;
            }
            Request::CsGiveUpProfound { inv_id } => {
                tracing::info!("<UID:{uid}>RaidServer: [cs_give_up_profound] inv_id:{}", show(inv_id));
                if let Some(mut inv) = ProfoundInventory::get(pool, inv_id as i64).await? {
                    let err = av.profound_duel_finish(&mut inv, true).await?;
                    if err == 0 {
                        av.send_prf_info(&mut inv, true).await?;
                    } else {
                        Self::reply(ctx, av, send::sc_error_no(err as u32));
                    }
                }
            }
            Request::CsCheckVanishProfound { inv_id } => {
                if let Some(mut inv) = ProfoundInventory::get(pool, inv_id as i64).await? {
                    av.profound_vanish_check(&mut inv).await?;
                }
            }
            Request::CsCheckProfoundReward => {
                for mut inv in ProfoundInventory::get_avatar_check_list(pool, av.id()).await? {
                    let vanished = av.is_vanished_profound(&mut inv, 0).await?;
                    let is_reward = av.check_profound_reward(&mut inv, true).await?;
                    if is_reward && !vanished {
                        av.send_prf_info(&mut inv, false).await?;
                    }
                }
            }
            Request::CsUpdateCurrentDeckIndex { index } => {
                if nil0 {
                    // `0 < nil` raises.
                    anyhow::bail!("comparison of Integer with nil failed");
                }
                av.update_current_deck_index(index as i64).await?;
                Self::reply(ctx, av, send::sc_update_current_deck_index(index));
            }
            Request::CsGetProfound { hash } => {
                let hash = crate::db::player::text(&hash);
                tracing::info!("<UID:{uid}>RaidDataServer: [cs_get_profound] hash:{hash}");
                match av.get_profound_from_hash(&hash).await? {
                    GetProfound::Inventory(mut inv) => {
                        tracing::info!("<UID:{uid}>RaidDataServer: [cs_get_profound] success! inv_id:{}", inv.id);
                        av.send_prf_info(&mut inv, false).await?;
                    }
                    GetProfound::Error(e) => {
                        tracing::info!("<UID:{uid}>RaidDataServer: [cs_get_profound] e:{e}");
                        Self::reply(ctx, av, send::sc_error_no(e as u32));
                    }
                }
            }
            Request::CsRequestProfoundHash { id } => {
                tracing::info!("<UID:{uid}>RaidDataServer: [cs_request_profound_hash] prf_id:{}", show(id));
                let mut permission = false;
                let prf = Profound::get(pool, id as i64).await?;
                if let Some(prf) = &prf {
                    if prf.found_avatar_id == Some(av.id()) || prf.copy_type == Some(PRF_COPY_TYPE_ALL) {
                        permission = true;
                    } else if prf.copy_type == Some(PRF_COPY_TYPE_FRIENDS) {
                        if let Some(owner) = AvatarBrief::get(pool, prf.found_avatar_id).await? {
                            let fl =
                                existing_links(pool, owner.player_id, av.row.player_id, av.row.server_type).await?;
                            permission = fl.first().is_some_and(|l| l.1 == Some(TYPE_FRIEND));
                        }
                    }
                }
                match prf.filter(|_| permission) {
                    Some(prf) => {
                        let msg = send::sc_get_profound_hash(
                            id,
                            pk_str(prf.profound_hash.as_deref())?,
                            pk(prf.copy_type)? as u32,
                            prf.set_defeat_reward.unwrap_or(false),
                        );
                        Self::reply(ctx, av, msg)
                    }
                    None => Self::reply(ctx, av, send::sc_error_no(ERROR_PRF_CANT_HASH_COPY as u32)),
                }
            }
            Request::CsSendProfoundFriend { prf_id } => {
                if let Some(prf) = Profound::get(pool, prf_id as i64).await? {
                    av.send_profound_friends(&prf).await?;
                }
            }
            Request::CsProfoundNoticeClear { num } => av.profound_notice_clear((!nil0).then_some(num as i64)).await?,
            Request::CsRequestRankInfo { inv_id } => {
                if let Some((prf_id, rank)) = av.get_profound_rank(inv_id as i64).await? {
                    if prf_id != Some(0) {
                        let msg = send::sc_update_rank(pk(prf_id)? as u32, rank.rank as u32, pk(rank.score)? as u32);
                        Self::reply(ctx, av, msg);
                    }
                }
            }
            _ => unreachable!(),
        }
        Ok(())
    }
}

impl Service for RaidDataServer {
    async fn after_error(&self, conn: &mut Self::Conn, _ctx: &mut ConnCtx<Control>) {
        if let Some(av) = conn.avatar.as_mut() {
            av.sync_after_raise().await;
        }
    }

    type Conn = RaidDataConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "RaidDataServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> RaidDataConn {
        RaidDataConn::default()
    }

    async fn handle(&self, conn: &mut RaidDataConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        let pool = &self.pool;
        // Missing int/char fields are nil (`unpack` past the end); a nil id finds
        // nothing, as id 0 does.
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        let opt = |k: u32, v: i64| (nils & (1 << k) == 0).then_some(v);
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
                        tracing::info!("<UID:{id}>RaidDataServer: [login push out] pushed out");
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
                    self.do_login(conn, ctx).await?;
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
                tracing::info!("<UID:{uid}> RaidDataServer : KeepAlive!");
            }
            Request::CsRequestRankingList { inv_id, offset, count } => {
                let r = request_ranking_list(pool, &mut conn.rank_prf_inv, inv_id as i64, opt(1, offset as i64), opt(2, count as i64))
                    .await?;
                if let Some((prf_id, ret)) = r {
                    ctx.send(send::sc_update_ranking_list(prf_id as u32, offset, ret));
                }
            }
            Request::CsUpdateBossHp { prf_id, now_dmg } => {
                if let Some(av) = &conn.avatar {
                    let mut emit = |m: BossHpMsg| match m {
                        BossHpMsg::Damage(p, d, s, st, u) => ctx.send(send::sc_send_boss_damage(p, d, s, st, u)),
                        BossHpMsg::Hp(p, d) => ctx.send(send::sc_update_boss_hp(p, d)),
                    };
                    update_boss_hp(pool, av.id(), opt(0, prf_id as i64).map(|_| prf_id), opt(1, now_dmg as i64).map(|_| now_dmg), &mut emit)
                        .await?;
                }
            }
            Request::CsChangeProfoundConfig { id, r#type, set_defeat_reward } => {
                let show = |v: Option<i64>| v.map_or(String::new(), |v| v.to_string());
                let t = opt(1, r#type as i64);
                tracing::info!(
                    "<UID:{uid}>RaidDataServer: [cs_change_profound_config] prf_id:{} type:{} set_defeat_reward:{set_defeat_reward}",
                    show(opt(0, id as i64)),
                    show(t)
                );
                if let Some(mut prf) = Profound::get(pool, id as i64).await? {
                    prf.change_copy_type(pool, t).await?;
                    prf.change_set_defeat_reward(pool, set_defeat_reward).await?;
                }
            }
            other => {
                let Some(av) = conn.avatar.as_mut() else { return Ok(()) };
                let r = self.avatar_command(av, ctx, uid, other, nils).await;
                Self::flush(ctx, av);
                r?;
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut RaidDataConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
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

    async fn logout(&self, conn: &mut RaidDataConn, ctx: &mut ConnCtx<Control>) {
        if let Some(p) = conn.session.player.take() {
            // do_logout
            conn.avatar = None;
            conn.rank_prf_inv = None;
            self.online.delete(ctx, Some(p.id));
            tracing::info!("<UID:{}>RaidDataServer: [LogOut] {}", p.id, ctx.ip);
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut RaidDataConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // The unbind log line reads @player after logout cleared it, so it never prints.
            self.logout(conn, ctx).await;
        }
    }
}
