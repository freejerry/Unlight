//! Port of `protocol/quest_server.rb` + `controller/quest_controller.rb`
//! (`QuestServer`, port 12005).
//!
//! Ported: login, quest maps, getting / confirming / starting / advancing /
//! aborting / deleting / sending quests, quest logs, items. Not ported yet:
//! the duels a land with a monster starts (the duel engine of `rule/`) and
//! their rewards; quest item effects.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use sqlx::SqlitePool;
use unlight_protocol::quest::{send, Request};
use unlight_protocol::Inbound;

use crate::db::achievement::AchEvent;
use crate::db::live_avatar::LiveAvatar;
use crate::db::live_avatar_items::SHOP_ITEM;
use crate::db::live_avatar_quest::{self as q, QuestEvent, QuestInv};
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

/// `QUEST_SEND_SAME_IP_LIMIT` (seconds).
const QUEST_SEND_SAME_IP_LIMIT: u64 = 60 * 60 * 24;
const ROLE_ADMIN: i64 = 1;

#[derive(Debug)]
pub enum Control {
    /// `pushout`: close the older connection of the same player.
    PushOut,
    KeepAlive,
}

pub struct QuestServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    /// `CACHE "quest_sent_ip_check:#{a_id}"`.
    ip_sent: Mutex<HashMap<i64, Instant>>,
}

#[derive(Default)]
pub struct QuestConn {
    session: Session,
    avatar: Option<LiveAvatar>,
    /// `@current_inv_id`, `@current_no`, `@current_deck_index`.
    current_inv_id: i64,
    current_no: Option<i64>,
    current_deck_index: Option<i64>,
}

impl QuestConn {
    /// `reset_current_param`.
    fn reset_current_param(&mut self) {
        self.current_inv_id = 0;
        self.current_no = None;
        self.current_deck_index = None;
    }
}

impl QuestServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self { pool, keys, online: OnlineList::default(), ip_sent: Mutex::new(HashMap::new()) })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(60));
            tick.tick().await;
            loop {
                tick.tick().await;
                let Some(s) = me.upgrade() else { break };
                for tx in s.online.due_this_minute() {
                    let _ = tx.send(Control::KeepAlive);
                }
                tracing::info!("QuestServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// Send the avatar events the Quest controller listens to.
    fn flush(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar) {
        let u = |v: i64| v as u32;
        let c = |v: i64| v as i8;
        for ev in av.ach.events.drain(..) {
            ctx.send(match ev {
                AchEvent::Clear([id, t, i, n, s]) => send::sc_achievement_clear(u(id), u(t), u(i), u(n), u(s)),
                AchEvent::AddNew(id) => send::sc_add_new_achievement(u(id)),
                AchEvent::Delete(id) => send::sc_delete_achievement(u(id)),
                AchEvent::Update(l) => {
                    let [a, b, cc, d, e] = l.strings();
                    send::sc_update_achievement_info(a, b, cc, d, e)
                }
                AchEvent::ItemGet(inv, id) => send::sc_get_item(u(inv), u(id)),
                AchEvent::PartGet(inv, id) => send::sc_get_part(u(inv), u(id)),
                AchEvent::SlotCardGet(inv, k, id) => send::sc_get_slot_card(u(inv), u(k), u(id)),
                AchEvent::CharaCardGet(inv, id) => send::sc_get_chara_card(u(inv), u(id)),
                AchEvent::Gems(g) => send::sc_update_gems(u(g)),
                AchEvent::Energy(e, r) => send::sc_energy_info(u(e), u(r)),
                AchEvent::EnergyMax(m) => send::sc_update_energy_max(u(m)),
                AchEvent::Exp(e) => send::sc_get_exp(u(e)),
                AchEvent::LevelUp(l) => send::sc_level_up(u(l)),
                AchEvent::ItemUse(id) => send::sc_use_item(u(id)),
                AchEvent::CombineWeaponData(d) => send::sc_update_combine_weapon_data(
                    u(d.inv_id),
                    u(d.card_id),
                    c(d.base[0]),
                    c(d.base[1]),
                    c(d.base[2]),
                    c(d.base[3]),
                    u(d.base_max),
                    c(d.add[0]),
                    c(d.add[1]),
                    c(d.add[2]),
                    c(d.add[3]),
                    u(d.add_max),
                    &d.passive_id,
                    &d.restriction,
                    &d.cnt,
                    &d.cnt_max,
                    u(d.level),
                    u(d.exp),
                    c(d.psv_num_max),
                    &d.psv_pass_set,
                    &d.vani_psv_ids,
                ),
                AchEvent::Quest(e) => match e {
                    QuestEvent::Get(inv, qid, t, pow, st, name) => {
                        send::sc_get_quest(u(inv), u(qid), u(t), u(pow), c(st), name)
                    }
                    QuestEvent::StateUpdate(inv, st, qid) => send::sc_quest_state_update(u(inv), c(st), u(qid)),
                    QuestEvent::ProgressUpdate(inv, p) => send::sc_quest_map_progress_update(u(inv), u(p)),
                    QuestEvent::DeckStateUpdate(d, st, a, b, cc) => {
                        send::sc_deck_state_update(c(d), c(st), c(a), c(b), c(cc))
                    }
                    QuestEvent::Deleted(inv) => send::sc_quest_deleted(u(inv)),
                    QuestEvent::FlagUpdate(f) => send::sc_quest_flag_update(u(f)),
                    QuestEvent::ClearNumUpdate(n) => send::sc_quest_clear_num_update(u(n)),
                    QuestEvent::EventFlagUpdate(t, f) => send::sc_event_quest_flag_update(u(t), u(f)),
                    QuestEvent::EventClearNumUpdate(t, n) => send::sc_event_quest_clear_num_update(u(t), u(n)),
                    QuestEvent::Treasure(t, s, v) => send::sc_get_quest_treasure(c(t), u(s), u(v)),
                },
                // Not registered by the Quest controller.
                _ => continue,
            });
        }
    }

    fn reply(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar, msg: Vec<u8>) {
        Self::flush(ctx, av);
        ctx.send(msg);
    }

    /// `do_login`.
    async fn do_login(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let Some(player) = conn.session.player.clone() else { return Ok(()) };
        let first: Option<i64> = sqlx::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(player.id)
            .fetch_optional(&self.pool)
            .await?;
        let Some(avatar_id) = first else { return Ok(()) };
        let Some(av) = LiveAvatar::load(&self.pool, avatar_id).await? else { return Ok(()) };
        conn.reset_current_param();
        let av = conn.avatar.insert(av);
        let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM action_cards").fetch_one(&self.pool).await?;
        ctx.send(send::sc_actioncard_length(count as u32));
        av.resend_quest_inventory().await?;
        Ok(())
    }

    fn ip_sent(&self, a_id: i64, set: bool) -> bool {
        let mut m = self.ip_sent.lock().unwrap();
        if set {
            m.insert(a_id, Instant::now() + Duration::from_secs(QUEST_SEND_SAME_IP_LIMIT));
            true
        } else {
            m.get(&a_id).is_some_and(|t| Instant::now() < *t)
        }
    }

    async fn avatar_command(
        &self,
        conn: &mut QuestConn,
        ctx: &mut ConnCtx<Control>,
        uid: i64,
        req: Request,
    ) -> anyhow::Result<()> {
        let pool = &self.pool;
        let QuestConn { avatar, current_inv_id, current_no, current_deck_index, .. } = conn;
        let Some(av) = avatar.as_mut() else { unreachable!() };
        match req {
            Request::CsAvatarUpdateCheck => av.update_check(true).await?,
            Request::CsGetQuest { .. } => unreachable!(),
            Request::CsAvatarUseItem { inv_id, .. } => {
                let e = av.use_item(inv_id as i64).await?;
                if e > 0 {
                    Self::reply(ctx, av, send::sc_error_no(e as u32));
                } else {
                    let item: Option<Option<i64>> = sqlx::query_scalar("SELECT avatar_item_id FROM item_inventories WHERE id = ?")
                        .bind(inv_id)
                        .fetch_optional(pool)
                        .await?;
                    let Some(item) = item else { anyhow::bail!("undefined method `avatar_item_id' for nil:NilClass") };
                    tracing::info!("<UID:{uid}>QuestServer: [avatar_use_item] use_item_id:{}", item.unwrap_or(0));
                }
            }
            Request::CsAvatarBuyItem { shop_id, inv_id } => {
                av.buy(shop_id as i64, SHOP_ITEM, 0, inv_id as i64, 1).await?;
            }
            Request::CsGetQuestLogPageInfo { page } => {
                tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest_log_page_info] {page}");
                let s = av.get_quest_log(page as i64).await?;
                Self::reply(ctx, av, send::sc_quest_log_page_info(page, s));
            }
            Request::CsQuestConfirm { inv_id, deck_index } => {
                if let Some(mut inv) = QuestInv::load(pool, inv_id as i64).await? {
                    av.update_quest_state(&mut inv, q::QS_UNSOLVE, deck_index as i64).await?;
                }
            }
            Request::CsQuestCheckFind { inv_id } => av.check_find_quest(inv_id as i64).await?,
            Request::CsQuestStart { inv_id, deck_index } => {
                let ret = av.quest_start(inv_id as i64, deck_index as i64).await?;
                if ret > 0 {
                    if ret == q::ERROR_QUEST_INV_IS_NONE {
                        Self::reply(ctx, av, send::sc_quest_deleted(inv_id));
                    }
                    Self::reply(ctx, av, send::sc_error_no(ret as u32));
                    tracing::error!("<UID:{uid}>QuestServer: [cs_quest_start] faild, {inv_id}");
                } else {
                    let cards = av.duel_deck_cards().await?;
                    tracing::info!("<UID:{uid}>QuestServer: [quest_use_cards] quest_id{inv_id},use_cards_id{cards:?}");
                }
            }
            Request::CsQuestNextLand { inv_id, deck_index, next_no } => {
                let (id, di, next) = (inv_id as i64, deck_index as i64, next_no as i64);
                let Some(mut inv) = QuestInv::load(pool, id).await? else {
                    tracing::warn!("<UID:{uid}>QuestServer: [quest_next_land] FAIL!! @avatar is null!! , {next_no}");
                    return Ok(());
                };
                let mut ret = av.next_land(&mut inv, di, *current_no, next).await?;
                // The original then checks the deck's cards, raising without the deck.
                match av.deck_has_chara(di).await? {
                    None => anyhow::bail!("undefined method `cards' for nil:NilClass"),
                    Some(false) => ret = q::ERROR_NOT_EXIST_CHARA,
                    Some(true) => {}
                }
                if ret > 0 {
                    if ret == q::ERROR_QUEST_INV_IS_NONE {
                        Self::reply(ctx, av, send::sc_quest_deleted(inv_id));
                    } else {
                        Self::reply(ctx, av, send::sc_error_no(ret as u32));
                    }
                    return Ok(());
                }
                let Some(quest) = q::Quest::load(pool, q_id(&inv)).await? else {
                    anyhow::bail!("undefined method `get_position_bonus_level' for nil:NilClass")
                };
                let bonus = quest.position_bonus_level(pool, next).await?;
                tracing::info!("<UID:{uid}>QuestServer: [quest_next_land] succsess. inv_id:{id},next_no:{next}, {bonus}");
                Self::reply(ctx, av, send::sc_next_success(next_no));
                let enemy = quest.position_enemy(pool, next).await?;
                *current_no = Some(next);
                *current_inv_id = id;
                *current_deck_index = Some(di);
                if enemy != 0 {
                    anyhow::bail!("quest duel against monster {enemy} is not ported yet");
                }
                av.land_clear(&mut inv, next).await?;
                let error_no = av.check_end_position(&inv, next).await?;
                if error_no == 0 {
                    let mut inv = QuestInv::load(pool, id).await?.unwrap_or(inv);
                    av.quest_all_clear(&mut inv, *current_deck_index, *current_no, true, q::RESULT_WIN).await?;
                    Self::reply(ctx, av, send::sc_quest_finish(q::RESULT_WIN as i8, *current_inv_id as u32));
                    *current_inv_id = 0;
                    *current_no = None;
                    *current_deck_index = None;
                } else if error_no == 1 {
                    tracing::info!("<UID:{uid}>QuestServer: [quest win] challenge_next");
                } else {
                    tracing::info!("<UID:{uid}>QuestServer: [quest error] no {error_no}");
                    if error_no == q::ERROR_QUEST_INV_IS_NONE {
                        Self::reply(ctx, av, send::sc_quest_deleted(*current_inv_id as u32));
                    }
                    Self::reply(ctx, av, send::sc_error_no(error_no as u32));
                }
            }
            Request::CsQuestAbort { inv_id, deck_index } => {
                if let Some(mut inv) = QuestInv::load(pool, inv_id as i64).await? {
                    av.quest_all_clear(&mut inv, Some(deck_index as i64), *current_no, false, q::RESULT_DELETE).await?;
                    tracing::info!("<UID:{uid}>QuestServer: [quest abort] {current_no:?}, {inv_id}");
                    Self::reply(ctx, av, send::sc_quest_finish(q::RESULT_LOSE as i8, inv_id));
                }
            }
            Request::CsQuestDelete { inv_id } => {
                if let Some(mut inv) = QuestInv::load(pool, inv_id as i64).await? {
                    let di = Some(current_deck_index.unwrap_or(0));
                    av.quest_all_clear(&mut inv, di, *current_no, false, q::RESULT_DELETE).await?;
                }
            }
            Request::CsSendQuest { avt_id, inv_id } => {
                let e = av.send_quest(avt_id as i64, inv_id as i64, &mut |a, set| self.ip_sent(a, set)).await?;
                if e > 0 {
                    Self::reply(ctx, av, send::sc_error_no(e as u32));
                }
            }
            other => tracing::warn!("<UID:{uid}>QuestServer: [{}] not ported yet", other.name()),
        }
        Ok(())
    }
}

fn q_id(inv: &QuestInv) -> i64 {
    inv.quest_id.unwrap_or(0)
}

impl Service for QuestServer {
    type Conn = QuestConn;
    type Control = Control;

    fn name(&self) -> &'static str {
        "QuestServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> QuestConn {
        QuestConn::default()
    }

    async fn handle(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        let req = Request::decode(cmd.cmd, &cmd.body)?;
        let pool = &self.pool;
        match req {
            Request::Negotiation { uid } => {
                if let Some(sign) = conn.session.negotiation(pool, ctx, uid).await? {
                    ctx.send(send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{uid}>QuestServer: [login push out] pushed out");
                        if is_self {
                            ctx.close();
                            conn.session.player = None;
                            return Ok(());
                        }
                        if let Some((_, tx)) = self.online.get(conn.session.player.as_ref().unwrap().id) {
                            let _ = tx.send(Control::PushOut);
                        }
                    }
                    let id = conn.session.player.as_ref().unwrap().id;
                    self.online.regist(ctx, id);
                    ctx.send(send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey));
                    let r = self.do_login(conn, ctx).await;
                    if let Some(av) = conn.avatar.as_mut() {
                        Self::flush(ctx, av);
                    }
                    r?;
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
                tracing::info!("<UID:{uid}> QuestServer : KeepAlive!");
            }
            Request::CsRequestQuestMapInfo { region } => {
                let list: Vec<i64> =
                    sqlx::query_scalar("SELECT id FROM quest_maps WHERE region = ?").bind(region).fetch_all(pool).await?;
                if !list.is_empty() {
                    let s = list.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
                    ctx.send(send::sc_quest_map_info(region, &s));
                    tracing::info!("<UID:{uid}>QuestServer: [sc_quest_map_info] {s}");
                }
            }
            Request::CsGetQuestLogInfo { id } => {
                tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest_log_info] {id}");
                let t = q::quest_log_text(pool, id as i64).await?.unwrap_or_default();
                ctx.send(send::sc_quest_log_info(id, t));
            }
            Request::CsGetQuest { quest_map_id, find_time } => {
                tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest] {quest_map_id} time:{find_time}");
                if conn.session.player.is_some() {
                    let Some(av) = conn.avatar.as_mut() else {
                        anyhow::bail!("undefined method `get_quest' for nil:NilClass")
                    };
                    let r = av.get_quest(quest_map_id as i64, find_time as i64).await;
                    Self::flush(ctx, av);
                    let ret = r?;
                    if ret > 0 {
                        ctx.send(send::sc_error_no(ret as u32));
                    }
                }
            }
            Request::CsSetQuestLog { .. }
            | Request::CsSelectGameSession { .. }
            | Request::CsRequestActioncardInfo { .. }
            | Request::CsRequestActioncardVerInfo { .. } => {
                // The controller defines none of these.
                anyhow::bail!("undefined method `{}'", req.name());
            }
            Request::CsDebugCode { code } => {
                let admin: Option<Option<i64>> = match conn.session.player.as_ref() {
                    Some(p) => sqlx::query_scalar("SELECT role FROM players WHERE id = ?").bind(p.id).fetch_optional(pool).await?,
                    None => None,
                };
                if admin == Some(Some(ROLE_ADMIN)) {
                    tracing::warn!("<UID:{uid}>QuestServer: [cs_debug_code] {code}: duels are not ported yet");
                }
            }
            // Duel and reward commands do nothing without a duel or reward.
            Request::CsStartOk
            | Request::CsSetDirection { .. }
            | Request::CsMoveCardAdd { .. }
            | Request::CsMoveCardRemove { .. }
            | Request::CsInitDone { .. }
            | Request::CsMoveDone { .. }
            | Request::CsAttackCardAdd { .. }
            | Request::CsAttackCardRemove { .. }
            | Request::CsDeffenceCardAdd { .. }
            | Request::CsDeffenceCardRemove { .. }
            | Request::CsCardRotate { .. }
            | Request::CsAttackDone { .. }
            | Request::CsDeffenceDone { .. }
            | Request::CsCharaChange { .. }
            | Request::CsResultUp
            | Request::CsResultDown
            | Request::CsResultCancel
            | Request::CsRetryReward => {}
            other => {
                if conn.avatar.is_none() {
                    return Ok(());
                }
                let name = other.name();
                let r = self.avatar_command(conn, ctx, uid, other).await;
                if let Some(av) = conn.avatar.as_mut() {
                    Self::flush(ctx, av);
                }
                if let Err(e) = r {
                    anyhow::bail!("{name}: {e}");
                }
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut => {
                ctx.close();
                conn.session.player = None;
            }
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            self.online.delete(ctx, conn.session.player.as_ref().map(|p| p.id));
            conn.avatar = None;
            tracing::info!("<UID:{}>QuestServer: [LogOut] {}", conn.session.uid, ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            self.logout(conn, ctx).await;
        } else {
            self.online.delete(ctx, None);
        }
        tracing::info!("QuestServer: Connection unbind >> {}", ctx.ip);
    }
}
