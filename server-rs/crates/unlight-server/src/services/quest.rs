//! Port of `protocol/quest_server.rb` + `controller/quest_controller.rb`
//! (`QuestServer`, port 12005).
//!
//! Ported: login, quest maps, getting / confirming / starting / advancing /
//! aborting / deleting / sending quests, quest logs, items, the duels a land
//! with a monster starts (the `rule/` engine with `duel_ctrl`) and their
//! Reward high-low games. Not ported yet: quest item effects.

use std::sync::Arc;
use std::time::Duration;

use crate::db::{quest_resume, sql::DbPool};
use crate::rule::snapshot;
use unlight_protocol::quest::{send, Request};
use unlight_protocol::Inbound;

use unlight_protocol::quest::SEND_TABLE;
use unlight_protocol::wire::encode_named;

use crate::db::achievement::AchEvent;
use crate::db::duel_load;
use crate::duel_ctrl::{self, MSG_FINISH, MSG_REWARD_DONE, RULE_3VS3};
use crate::rule::duel::{AiType, DuelParams, BATTLE_TIMEOUT_TURN, RESULT_WIN};
use crate::rule::{Master, Obj, World, V};
use crate::db::live_avatar::{n, ruby_index, LiveAvatar};
use crate::db::live_avatar_items::{WorldReward, SHOP_ITEM};
use crate::db::live_avatar_quest::{self as q, QuestEvent, QuestInv};
use crate::net::{ConnCtx, Service};
use crate::ticks;
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

const ROLE_ADMIN: i64 = 1;
const CONTINUITY: u16 = 240;
const PAUSE: u16 = 241;
const RESUME: u16 = 242;
const ABANDON: u16 = 243;
const JOURNAL: u16 = 241;
const CLOCK: u16 = 242;
const BATTLE_SEEN: u16 = 244;
const HEARTBEAT: u16 = 245;
const HEARTBEAT_DEADLINE: Duration = Duration::from_secs(30);

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Checkpoint {
    inventory_id: i64,
    quest_id: i64,
    deck_index: i64,
    slot: Option<i64>,
    previous_progress: i64,
}

#[derive(Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
enum PauseKind {
    Manual,
    Background,
    Restore,
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct BattleSave {
    world: String,
    at: i64,
    journal_end: usize,
    phase: Option<(String, i64)>,
    settlements: u64,
}

#[derive(Default)]
struct Continuity {
    checkpoint: Option<Checkpoint>,
    journal: Vec<Vec<u8>>,
    latest: Option<BattleSave>,
    // Entry to a player phase, or a committed server settlement if the
    // next player phase has not begun yet.
    safe: Option<BattleSave>,
    page: Option<String>,
    offset: i64,
    stopped: Option<(i64, PauseKind)>,
    last_clock: Option<(Option<(&'static str, i64)>, Option<PauseKind>, bool)>,
    dirty: bool,
}

impl Continuity {
    fn now(&self) -> i64 {
        self.stopped.map_or_else(crate::time::now_micros, |(at, _)| at) - self.offset
    }

    fn pause(&mut self, now: i64, kind: PauseKind) {
        if self.stopped.is_none() {
            self.stopped = Some((now, kind));
            self.dirty = true;
        }
    }

    fn resume(&mut self, now: i64) {
        if let Some((stopped, _)) = self.stopped.take() {
            self.offset += (now - stopped).max(0);
            self.dirty = true;
        }
    }

    fn record(&mut self, input: bool, payload: &[u8]) {
        let mut entry = Vec::with_capacity(payload.len() + 1);
        entry.push(u8::from(input));
        entry.extend_from_slice(payload);
        self.journal.push(entry);
        self.dirty = true;
    }

    fn sample(&mut self, world: &World, at: i64) -> anyhow::Result<()> {
        let saved = snapshot::encode(world)?;
        let phase = world.quest_player_phase().map(|(name, start)| (name.to_owned(), start));
        let settlements = world.duel.quest_settlements;
        let changed = self.latest.as_ref().is_none_or(|last| last.world != saved ||
            last.journal_end != self.journal.len());
        if !changed && !self.dirty { return Ok(()) }
        let latest = BattleSave { world: saved, at, journal_end: self.journal.len(), phase, settlements };
        if self.safe.as_ref().is_none_or(|safe| {
            (latest.phase.is_some() && latest.phase != safe.phase) || latest.settlements != safe.settlements
        }) {
            self.safe = Some(latest.clone());
        }
        self.latest = Some(latest);
        self.dirty = true;
        Ok(())
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct StoredRun {
    checkpoint: Checkpoint,
    journal: Vec<Vec<u8>>,
    latest: Option<BattleSave>,
    safe: Option<BattleSave>,
    background_page: Option<String>,
    duel_on: bool,
    no_set: bool,
    reward_on: bool,
    avatar_reward: bool,
    reward_world: Option<String>,
}

fn continuity_reply(ctx: &mut ConnCtx<Control>, command: u16, value: serde_json::Value) {
    let mut packet = command.to_be_bytes().to_vec();
    serde_json::to_writer(&mut packet, &value).expect("quest continuity JSON");
    ctx.send(packet);
}

#[derive(Debug)]
pub enum Control {
    /// `pushout`: close the older connection of the same player.
    PushOut(crate::net::Ack),
    KeepAlive,
    /// `MultiDuel.update` (every 0.3 s) reaching this connection's duel
    /// (by serial); the ack says whether it raised.
    DuelTick(u64, tokio::sync::oneshot::Sender<bool>),
    /// `AI.update` (every second) reaching this connection's AI.
    AiTick(u64, tokio::sync::oneshot::Sender<bool>),
}

pub struct QuestServer {
    pool: DbPool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    /// `CACHE "quest_sent_ip_check:#{a_id}"`.
    /// The duel engine's master data, read on the first duel.
    master: tokio::sync::OnceCell<Arc<Master>>,
    /// `MultiDuel`'s and `AI`'s `@@current_list`.
    ticks: ticks::Shared<ticks::ConnKey<Control>>,
    ticker: std::sync::Once,
    resume_schema: tokio::sync::OnceCell<()>,
}

#[derive(Default)]
pub struct QuestConn {
    session: Session,
    /// Avatar events wait while the packets a reward dice item generated go
    /// out (Ruby sends those inside `it.use`, before `item_use_event`).
    hold_av: bool,
    avatar: Option<LiveAvatar>,
    /// `@avatar` is `@player.current_avatar` (do_login of this `@player` set it).
    avatar_is_current: bool,
    /// `@player.current_avatar` when it is not `@avatar`: the Player object of the
    /// last negotiation caches its own avatar, with no event listeners.
    player_avatar: Option<LiveAvatar>,
    /// `@current_inv_id`, `@current_no`, `@current_deck_index`.
    current_inv_id: i64,
    current_no: Option<i64>,
    current_deck_index: Option<i64>,
    /// The MultiDuel and its Rewards; `duel_on` is `@duel`, `reward_on` is `@reward`.
    world: Option<Box<World>>,
    duel_on: bool,
    /// `set_duel_handler` ran once on this connection: before that `@no` is nil
    /// and `@duel.entrants[@no]` raises.
    no_set: bool,
    reward_on: bool,
    /// `@avatar.get_reward` is the Reward of `world`.
    avatar_reward: bool,
    /// The World holding `@avatar.get_reward` once a later duel replaced it.
    reward_world: Option<Box<World>>,
    continuity: Option<Continuity>,
    saved_revision: Option<i64>,
    last_contact: Option<std::time::Instant>,
    save_failed: bool,
}

/// Loads `@player.current_avatar` of a Player object whose avatar is not
/// `@avatar` (the Player's own cached avatar, with no listeners).
async fn ensure_player_avatar(pool: &DbPool, pid: i64, pa: &mut Option<LiveAvatar>) -> anyhow::Result<()> {
    if pa.is_none() {
        let first: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(pid)
            .fetch_optional(pool)
            .await?;
        if let Some(id) = first {
            *pa = LiveAvatar::load(pool, id).await?.map(|mut av| {
                av.ach.chain.server = crate::db::ev_chain::EvServer::Quest;
                av.events_off = true;
                av.no_event = true;
                av
            });
        }
    }
    Ok(())
}

/// `@player.current_avatar` as the deck-cost source and duel name; `None`
/// without `@player`. A player without avatars gets `Avatar.new(name: player.name)`
/// (no decks, `current_deck` default 1).
async fn current_avatar_info(
    pool: &DbPool,
    player: Option<&crate::db::player::Player>,
    av: &LiveAvatar,
    is_current: bool,
    pa: &mut Option<LiveAvatar>,
) -> anyhow::Result<Option<(duel_load::CostAvatar, Option<String>)>> {
    let Some(player) = player else { return Ok(None) };
    if is_current {
        return Ok(Some((duel_load::CostAvatar { avatar_id: av.id(), current_deck: av.row.current_deck }, av.row.name.clone())));
    }
    ensure_player_avatar(pool, player.id, pa).await?;
    Ok(Some(match pa.as_ref() {
        Some(a) => (duel_load::CostAvatar { avatar_id: a.id(), current_deck: a.row.current_deck }, a.row.name.clone()),
        None => (duel_load::CostAvatar { avatar_id: 0, current_deck: Some(1) }, player.name.clone()),
    }))
}

impl QuestConn {
    fn now(&self) -> i64 {
        self.continuity.as_ref().map_or_else(crate::time::now_micros, Continuity::now)
    }

    fn paused(&self) -> bool {
        self.continuity.as_ref().is_some_and(|run| run.stopped.is_some())
    }

    /// `reset_current_param`.
    fn reset_current_param(&mut self) {
        self.current_inv_id = 0;
        self.current_no = None;
        self.current_deck_index = None;
    }
}

impl QuestServer {
    pub fn new(pool: DbPool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self {
            pool,
            keys,
            online: OnlineList::default(),
            master: tokio::sync::OnceCell::new(),
            ticks: ticks::shared(),
            ticker: std::sync::Once::new(),
            resume_schema: tokio::sync::OnceCell::new(),
        })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        self.start_duel_ticks();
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
                AchEvent::Gems(g) => send::sc_update_gems(g as u32),
                AchEvent::Energy(e, r) => send::sc_energy_info(u(e), u(r)),
                // quest_controller sends `ret[0]` of the Integer energy_max: Integer#[] is bit 0.
                AchEvent::EnergyMax(m) => send::sc_update_energy_max(u(m & 1)),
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
                    QuestEvent::FloorCount(f) => send::sc_floor_count_update(u(f)),
                    QuestEvent::FlagUpdate(f) => send::sc_quest_flag_update(u(f)),
                    QuestEvent::ClearNumUpdate(n) => send::sc_quest_clear_num_update(u(n)),
                    QuestEvent::EventFlagUpdate(t, f) => send::sc_event_quest_flag_update(u(t), u(f)),
                    QuestEvent::EventClearNumUpdate(t, n) => send::sc_event_quest_clear_num_update(u(t), u(n)),
                    QuestEvent::Treasure(t, s, v) => send::sc_get_quest_treasure(c(t), u(s), u(v)),
                    QuestEvent::FindAtUpdate(inv, t) => send::sc_quest_find_at_update(u(inv), u(t)),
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
        let first: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(player.id)
            .fetch_optional(&self.pool)
            .await?;
        let Some(avatar_id) = first else { return Ok(()) };
        // `@player.avatars[0]`: the object `@player.current_avatar` already cached, if any.
        let av = match conn.player_avatar.take() {
            Some(mut av) if av.row.id == avatar_id => {
                av.events_off = false;
                av.no_event = false;
                av
            }
            _ => {
                let Some(av) = LiveAvatar::load(&self.pool, avatar_id).await? else { return Ok(()) };
                av
            }
        };
        conn.avatar_is_current = true;
        conn.reset_current_param();
        let av = conn.avatar.insert(av);
        av.quest_listener = true;
        av.listen = crate::db::live_avatar::listen_quest;
        av.ach.chain.server = crate::db::ev_chain::EvServer::Quest;
        let (count,): (i64,) = crate::db::sql::query_as("SELECT COUNT(*) FROM action_cards").fetch_one(&self.pool).await?;
        ctx.send(send::sc_actioncard_length(count as u32));
        av.resend_quest_inventory().await?;
        Ok(())
    }

    async fn avatar_command(
        &self,
        conn: &mut QuestConn,
        ctx: &mut ConnCtx<Control>,
        uid: i64,
        req: Request,
        nils: u32,
    ) -> anyhow::Result<Option<DuelStart>> {
        let last_nil = nils != 0;
        let pool = &self.pool;
        let QuestConn { session, avatar, avatar_is_current, player_avatar, current_inv_id, current_no, current_deck_index, duel_on, continuity, .. } = conn;
        let Some(av) = avatar.as_mut() else { unreachable!() };
        match req {
            Request::CsAvatarUpdateCheck => av.update_check(true).await?,
            Request::CsGetQuest { .. } => unreachable!(),
            Request::CsAvatarBuyItem { shop_id, .. } if last_nil => {
                // Both fields short: `buy_item(nil, nil)` reads shop type nil.
                av.buy_item_nil((nils & 1 == 0).then_some(shop_id as i64)).await?;
            }
            Request::CsAvatarBuyItem { shop_id, inv_id } => {
                av.buy(shop_id as i64, SHOP_ITEM, 0, inv_id as i64, Some(1)).await?;
            }
            Request::CsGetQuestLogPageInfo { .. } if last_nil => {
                tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest_log_page_info] ");
                // QuestLog::get_page: `page*QUEST_LOG_LIMIT`
                anyhow::bail!("undefined method `*' for nil:NilClass");
            }
            Request::CsGetQuestLogPageInfo { page } => {
                tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest_log_page_info] {page}");
                let s = av.get_quest_log(page as i64).await?;
                Self::reply(ctx, av, send::sc_quest_log_page_info(page, s));
            }
            Request::CsQuestConfirm { inv_id, deck_index } => {
                if let Some(mut inv) = QuestInv::load(pool, inv_id as i64).await? {
                    av.update_quest_state_opt(&mut inv, q::QS_UNSOLVE, (!last_nil).then_some(deck_index as i64)).await?;
                }
            }
            // `AvatarQuestInventory[nil]` is nil: nothing happens.
            Request::CsQuestCheckFind { .. } | Request::CsQuestDelete { .. } if last_nil => {}
            Request::CsQuestCheckFind { inv_id } => av.check_find_quest(inv_id as i64).await?,
            Request::CsQuestStart { inv_id, deck_index } => {
                let ret = av.quest_start(inv_id as i64, (!last_nil).then_some(deck_index as i64)).await?;
                if ret > 0 {
                    if ret == q::ERROR_QUEST_INV_IS_NONE {
                        Self::reply(ctx, av, send::sc_quest_deleted(inv_id));
                    }
                    Self::reply(ctx, av, send::sc_error_no(ret as u32));
                    tracing::error!("<UID:{uid}>QuestServer: [cs_quest_start] faild, {inv_id}");
                } else {
                    if let (Some(run), Some(inv)) = (continuity.as_mut(), QuestInv::load(pool, i64::from(inv_id)).await?) {
                        *run = Continuity { checkpoint: Some(Checkpoint {
                            inventory_id: inv.id, quest_id: q_id(&inv), deck_index: i64::from(deck_index),
                            slot: None, previous_progress: 0,
                        }), page: run.page.take(), dirty: true, ..Continuity::default() };
                        *current_inv_id = inv.id;
                        *current_no = None;
                        *current_deck_index = Some(i64::from(deck_index));
                    }
                    let cards = av.duel_deck_cards().await?;
                    tracing::info!("<UID:{uid}>QuestServer: [quest_use_cards] quest_id{inv_id},use_cards_id{cards:?}");
                }
            }
            Request::CsQuestNextLand { inv_id, deck_index, next_no } => {
                if *duel_on {
                    tracing::warn!("<UID:{uid}>QuestServer: [quest_next_land] FAIL!! @duel is not null!! , {next_no}");
                    return Ok(None);
                }
                let (id, di, next) = (inv_id as i64, deck_index as i64, next_no as i64);
                let Some(mut inv) = QuestInv::load(pool, id).await? else {
                    tracing::warn!("<UID:{uid}>QuestServer: [quest_next_land] FAIL!! @avatar is null!! , {next_no}");
                    return Ok(None);
                };
                let mut ret = av.next_land(&mut inv, di, *current_no, (!last_nil).then_some(next)).await?;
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
                    return Ok(None);
                }
                let Some(quest) = q::Quest::load(pool, q_id(&inv)).await? else {
                    anyhow::bail!("undefined method `get_position_bonus_level' for nil:NilClass")
                };
                let bonus = quest.position_bonus_level(pool, next).await?;
                tracing::info!("<UID:{uid}>QuestServer: [quest_next_land] succsess. inv_id:{id},next_no:{next}, {bonus}");
                if let Some(run) = continuity {
                    *run = Continuity { checkpoint: Some(Checkpoint {
                        inventory_id: id, quest_id: q_id(&inv), deck_index: di,
                        slot: Some(next), previous_progress: inv.progress.unwrap_or(0),
                    }), page: run.page.take(), dirty: true, ..Continuity::default() };
                    ctx.captured_payloads = Some(Vec::new());
                }
                Self::reply(ctx, av, send::sc_next_success(next_no));
                let enemy = quest.position_enemy(pool, next).await?;
                *current_no = Some(next);
                *current_inv_id = id;
                *current_deck_index = Some(di);
                // AI.chara_card_deck(nil): `@@CPU_DECK[nil]`
                duel_load::ai_init(pool).await?;
                let Some(enemy) = enemy else { anyhow::bail!("no implicit conversion from nil to integer") };
                if enemy != 0 {
                    // `AI.chara_card_deck(enemy, @player)`: the deck cost of `@player.current_avatar`,
                    // read only by cost-allocated CPU data.
                    let cur = current_avatar_info(pool, session.player.as_ref(), av, *avatar_is_current, player_avatar).await?;
                    let player = cur.as_ref().map(|c| c.0);
                    let Some(cpu_deck) = duel_load::cpu_deck_id(pool, enemy, player).await? else {
                        anyhow::bail!("undefined method `card_inventories' for nil:NilClass")
                    };
                    // `ai_chara_card_deck.card_inventories.length>0`: raw rows, unfiltered.
                    let inv_n = duel_load::cpu_deck_card_inventories(pool, cpu_deck).await?.len();
                    if inv_n > 0 {
                        return Ok(Some(DuelStart { pl_name: cur.map(|c| c.1), inv, quest, enemy, cpu_deck, deck_index: di, next }));
                    }
                } else {
                    // Ruby calls AI.chara_card_deck before checking enemy != 0.
                    // Looking up the random CPU deck consumes a draw even when there is no duel.
                    let no = crate::rule::rng::kernel_below(4) as i64;
                    let _ = duel_load::cpu_deck_id(pool, no, None).await?;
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
                    // A nil deck_index skips clear_quest_deck's checks, as 0 fails them.
                    av.quest_all_clear(&mut inv, (!last_nil).then_some(deck_index as i64), *current_no, false, q::RESULT_DELETE).await?;
                    tracing::info!("<UID:{uid}>QuestServer: [quest abort] {current_no:?}, {inv_id}");
                    Self::reply(ctx, av, send::sc_quest_finish(q::RESULT_LOSE as i8, inv_id));
                    if let Some(run) = continuity.as_mut() {
                        if run.checkpoint.as_ref().is_some_and(|run| run.inventory_id == i64::from(inv_id)) {
                            *run = Continuity { page: run.page.take(), dirty: true, ..Continuity::default() };
                            *current_inv_id = 0;
                            *current_no = None;
                            *current_deck_index = None;
                        }
                    }
                }
            }
            Request::CsQuestDelete { inv_id } => {
                if let Some(mut inv) = QuestInv::load(pool, inv_id as i64).await? {
                    let di = Some(current_deck_index.unwrap_or(0));
                    av.quest_all_clear(&mut inv, di, *current_no, false, q::RESULT_DELETE).await?;
                }
            }
            Request::CsSendQuest { avt_id, inv_id } => {
                let e = av.send_quest(avt_id as i64, inv_id as i64).await?;
                if e > 0 {
                    Self::reply(ctx, av, send::sc_error_no(e as u32));
                }
            }
            other => tracing::warn!("<UID:{uid}>QuestServer: [{}] not ported yet", other.name()),
        }
        Ok(None)
    }
}

/// What `cs_quest_next_land` needs to start a land's duel.
pub struct DuelStart {
    /// `@player.current_avatar`'s name; `None` without `@player` (MultiDuel.new raises).
    pl_name: Option<Option<String>>,
    inv: QuestInv,
    quest: q::Quest,
    enemy: i64,
    cpu_deck: i64,
    deck_index: i64,
    next: i64,
}

const ERROR_GAME_QUIT: u32 = 4;
const QM_EV_INFINITE_TOWER: i64 = 991;
const LOW_AVATAR_DUEL_RECORD_LV: i64 = 20;
const EVENT_DUEL_05: [i64; 1] = [1087];

impl QuestServer {
    /// The master tables read when the models load, before `setup`.
    pub fn set_master(&self, m: Arc<Master>) {
        let _ = self.master.set(m);
    }

    async fn master(&self) -> anyhow::Result<Arc<Master>> {
        Ok(self.master.get_or_try_init(|| async { duel_load::load_master(&self.pool).await.map(Arc::new) }).await?.clone())
    }

    /// The MultiDuel of `cs_quest_next_land` (land with an enemy), then
    /// `do_determine_session`, `set_duel_handler` and `three_to_three_duel`.
    async fn start_quest_duel(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, st: DuelStart) -> anyhow::Result<()> {
        let pool = &self.pool;
        let DuelStart { pl_name, inv, quest, enemy, cpu_deck, deck_index, next } = st;
        let m = self.master().await?;
        let av = conn.avatar.as_mut().unwrap();
        // `CpuCardData[enemy]`
        let ai_rank: Option<Option<i64>> = crate::db::model_cache::col(pool, &crate::db::model_cache::CPU_CARD_DATA, enemy, "ai_rank").await?;
        let ai_rank = ai_rank.flatten().unwrap_or(crate::rule::ai::CPU_AI_OLD);
        let mut ups = [0i64; 3];
        if quest.quest_map_id == QM_EV_INFINITE_TOWER {
            let f = av.floor_count_check()?;
            ups = [(f - 1) - 10, f.div_euclid(5) - 2, f.div_euclid(5) - 2];
        }
        // `MultiDuel.new(@player.current_avatar, ...)`
        let Some(pl_name) = pl_name else { anyhow::bail!("undefined method `current_avatar' for nil:NilClass") };
        // `@avatar.chara_card_decks[deck_index]`: the cached list.
        let decks: Vec<i64> = av.decks().await?.iter().map(|d| d.id).collect();
        let Some(pl_deck) = ruby_index(decks.len(), deck_index).map(|i| decks[i]) else {
            anyhow::bail!("undefined method for nil:NilClass (chara_card_decks[{deck_index}])")
        };
        let stage = quest.position_stage(pool, next).await?;
        let dmg = inv.damage_set();
        // The original passes [0,0,0]; UNLIGHT_QUEST_FOE_DAMAGE ("16,16,21") is the twin of the QA fixtures that patch it.
        let mut foe_dmg = [0i64; 3];
        if let Ok(s) = std::env::var("UNLIGHT_QUEST_FOE_DAMAGE") {
            for (k, v) in s.split(',').take(3).enumerate() {
                foe_dmg[k] = v.trim().parse().unwrap_or(0);
            }
        }
        let bonus = quest.position_bonus_level(pool, next).await?;
        // MultiDuel's `deck.cards` refreshes the cached deck object.
        av.refresh_deck(pl_deck).await?;
        let pl = duel_load::load_deck(pool, &m, pl_deck, AiType::QuestAi).await?;
        let cpu = duel_load::load_deck(pool, &m, cpu_deck, AiType::QuestAi).await?;
        let pl_ids = duel_load::deck_card_ids(pool, pl_deck).await?;
        let cpu_ids = duel_load::deck_card_ids(pool, cpu_deck).await?;
        let pl_one = pl_ids.len() == 1;
        let p = DuelParams {
            names: [pl_name.unwrap_or_default(), "Unlight::AI".into()],
            decks: [pl, cpu],
            rule: RULE_3VS3,
            is_get_bp: false, // quest_controller passes 0
            ai: AiType::QuestAi,
            stage,
            hp_sets: [dmg, foe_dmg],
            bonus_level: bonus,
            wild_items_id: 0,
            timeout_turn: BATTLE_TIMEOUT_TURN,
            ai_rank,
            ups,
            wild_items: None,
        };
        // UNLIGHT_DUMP_DUEL=<file>: the inputs of this duel, for `quest-sim` (tools/compare/plans).
        if let Ok(f) = std::env::var("UNLIGHT_DUMP_DUEL") {
            let j = serde_json::json!({"pl_deck": pl_deck, "cpu_deck": cpu_deck, "ai_rank": ai_rank, "stage": stage, "dmg": dmg, "foe_dmg": foe_dmg,
                "bonus": bonus, "ups": ups, "name": p.names[0]});
            let _ = std::fs::write(f, j.to_string());
        }
        // Ruby's Kernel#rand is seeded at process start; UNLIGHT_DUEL_SEED pins it for comparisons.
        // A comma list gives one seed per quest duel in start order (the last one repeats).
        static SEEDED_DUELS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let seed: Option<u64> = std::env::var("UNLIGHT_DUEL_SEED")
            .ok()
            .and_then(|s| {
                let list: Vec<&str> = s.split(',').collect();
                let n = SEEDED_DUELS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                list.get(n).or(list.last()).and_then(|v| v.trim().parse().ok())
            })
            ;
        // `@duel = MultiDuel.new(...)` (joining MultiDuel's update list) comes before
        // do_determine_session: a raise after it leaves the duel set.
        let now = conn.now();
        let rng = if conn.continuity.is_some() {
            crate::rule::RubyRandom::quest(seed)
        } else {
            crate::rule::rng::duel_rng(seed)
        };
        let w = Box::new(World::new_multi_duel(m, rng, now, p));
        let old = conn.world.replace(w);
        if std::mem::take(&mut conn.avatar_reward) {
            conn.reward_world = old;
        }
        conn.duel_on = true;
        self.start_duel_ticks();
        // do_determine_session
        let join = |v: &[i64]| v.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let map_id = quest.quest_map_id;
        let land_id = quest.land_id(next);
        // `CharaCard[ids.split(",")[0]].parent_id`: an empty list is `CharaCard[nil]`.
        let nil = || anyhow::anyhow!("undefined method `parent_id' for nil:NilClass");
        let pl_id = crate::db::dialogue::chara_card_parent_id(pool, *pl_ids.first().ok_or_else(nil)?).await?;
        let foe_id = crate::db::dialogue::chara_card_parent_id(pool, *cpu_ids.last().ok_or_else(nil)?).await?;
        let pl_dlg = crate::db::dialogue::quest_start_dialogue(pool, pl_id, foe_id, map_id, land_id).await?;
        let foe_dlg = crate::db::dialogue::quest_start_dialogue(pool, foe_id, pl_id, map_id, land_id).await?;
        let (Some(pl_dlg), Some(foe_dlg)) = (pl_dlg, foe_dlg) else { anyhow::bail!("undefined method `force_encoding' for nil:NilClass") };
        let c = |v: i64| v as i8;
        ctx.send(send::sc_determine_session(
            u32::MAX,
            "CPU",
            join(&pl_ids),
            join(&cpu_ids),
            pl_dlg,
            foe_dlg,
            c(stage),
            c(dmg[0]),
            c(dmg[1]),
            c(dmg[2]),
            c(foe_dmg[0]),
            c(foe_dmg[1]),
            c(foe_dmg[2]),
        ));
        conn.no_set = true;
        let w = conn.world.as_mut().unwrap();
        duel_ctrl::set_duel_handler(w, 0, RULE_3VS3);
        let multi = !(pl_one && cpu_ids.is_empty());
        ctx.send(send::sc_three_to_three_duel_start(
            w.deck.deck_cards.len() as i8,
            w.edecks[0].deck_cards.len() as i8,
            w.edecks[1].deck_cards.len() as i8,
            w.ents[0].distance as i8,
            multi,
        ));
        w.now = now;
        // Frames queued before an engine raise still go out, as each was sent as it fired.
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| w.ev(Obj::Duel, "three_to_three_duel", vec![])));
        self.pump(conn, ctx).await?;
        if let Err(p) = r {
            std::panic::resume_unwind(p);
        }
        Ok(())
    }

    /// The MultiDuel.update (0.3 s) and AI.update (1 s) timers, which quest.rb starts with the server.
    fn start_duel_ticks(&self) {
        self.ticker.call_once(|| {
            // UNLIGHT_QUEST_TICK_MS (a tenth of a second by default) shortens them for play searches (tools/compare/plans).
            let tick_ms: u64 = std::env::var("UNLIGHT_QUEST_TICK_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(100);
            ticks::spawn_conn(
                self.ticks.clone(),
                Duration::from_millis(tick_ms * 3),
                Duration::from_millis(tick_ms * 10),
                |kind, serial, ack| match kind {
                    ticks::Kind::Duel => Control::DuelTick(serial, ack),
                    ticks::Kind::Ai => Control::AiTick(serial, ack),
                },
            );
        });
    }

    /// Sends what the duel controller queued; runs `duel_finish_handler` and
    /// the `@reward = nil` of `reward_finish_handler` where they were queued.
    async fn pump(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        loop {
            let Some(w) = conn.world.as_mut() else { return Ok(()) };
            if w.ctrl.is_none() {
                return Ok(());
            }
            let msgs = std::mem::take(&mut duel_ctrl::ctrl(w).out);
            if msgs.is_empty() {
                return Ok(());
            }
            let mut rest = msgs.into_iter();
            while let Some((name, vals)) = rest.next() {
                match name {
                    MSG_FINISH => {
                        // Anything queued after the marker goes out after the handler.
                        let later: Vec<_> = rest.by_ref().collect();
                        Box::pin(self.duel_finish_handler(conn, ctx)).await?;
                        if let Some(w) = conn.world.as_mut() {
                            let c = duel_ctrl::ctrl(w);
                            let mut after = std::mem::take(&mut c.out);
                            let mut all = later;
                            all.append(&mut after);
                            c.out = all;
                        }
                        break;
                    }
                    MSG_REWARD_DONE => conn.reward_on = false,
                    _ => {
                        if let Some(av) = conn.avatar.as_mut().filter(|_| !conn.hold_av) {
                            Self::flush(ctx, av);
                        }
                        match encode_named(SEND_TABLE, name, &vals) {
                            Some(b) => ctx.send(b),
                            None => tracing::error!("QuestServer: undefined method `{name}'"),
                        }
                    }
                }
            }
        }
    }

    fn stop_duel(conn: &mut QuestConn) {
        conn.duel_on = false;
    }

    /// `duel_finish_handler(duel, ret)` (`@no` is 0).
    async fn duel_finish_handler(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let pool = &self.pool;
        let uid = conn.session.uid;
        Self::stop_duel(conn);
        let Some(mut inv) = QuestInv::load(pool, conn.current_inv_id).await? else { return Ok(()) };
        if conn.avatar.is_none() {
            return Ok(());
        }
        let no_ = conn.current_no.unwrap_or(0);
        let mut w = conn.world.take().unwrap();
        let res = w.duel.result[0].clone();
        let (base_exp, exp_bonus) = (w.ents[0].base_exp, w.ents[0].exp_bonus);
        let av = conn.avatar.as_mut().unwrap();
        // `@duel` stays on the connection whatever raises below.
        let bonus_on = match av.land_bonus_on(&inv, no_).await {
            Ok(b) => b,
            Err(e) => {
                conn.world = Some(w);
                return Err(e);
            }
        };
        // The bonus path runs only `if @reward && @player`: after a failed
        // renegotiation (`@player` nil) the lingering duel grants nothing there.
        let give = !bonus_on || conn.session.player.is_some();
        let r = if give {
            Self::duel_result_to_avatar(ctx, av, &mut w, &inv, &res, base_exp, exp_bonus, bonus_on, pool).await
        } else {
            Ok(())
        };
        // `@reward = duel.result[@no][:reward]` only on the bonus path.
        if bonus_on {
            conn.reward_on = true;
        }
        if bonus_on && give {
            // `@avatar.set_reward(@reward)`.
            conn.avatar_reward = true;
            conn.reward_world = None;
        }
        let started = if r.is_ok() && bonus_on && give {
            duel_ctrl::set_reward_handler(&mut w, 0);
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                w.ev(Obj::Reward(0), "reward_event", vec![]);
            }))
        } else {
            Ok(())
        };
        conn.world = Some(w);
        if let Err(p) = started {
            std::panic::resume_unwind(p);
        }
        r?;
        // The reward game's first phases.
        self.pump(conn, ctx).await?;
        let av = conn.avatar.as_mut().unwrap();
        if res.result == RESULT_WIN {
            av.land_clear(&mut inv, no_).await?;
            tracing::info!("<UID:{uid}>QuestServer: [duel land clear] {no_}");
            let dmg = res.damage.clone().ok_or_else(|| anyhow::anyhow!("undefined method `[]' for nil:NilClass"))?;
            // The model setters typecast to the integer columns (`Integer(5.5)` is 5).
            let dmg: Vec<i64> = dmg.iter().map(|d| d.to_i()).collect();
            av.set_damage_set_event(&mut inv, &dmg).await?;
            let error_no = av.check_end_position(&inv, no_).await?;
            if error_no == 0 {
                tracing::info!("<UID:{uid}>QuestServer: [duel finish quest win] {no_}, {}", conn.current_inv_id);
                av.quest_all_clear(&mut inv, conn.current_deck_index, conn.current_no, true, res.result).await?;
                Self::reply(ctx, av, send::sc_quest_finish(q::RESULT_WIN as i8, conn.current_inv_id as u32));
                let quest = q::Quest::load(pool, inv.quest_id.unwrap_or(0)).await?;
                // The `[duel finish quest win]` log line reads `current_inv.quest.kind`.
                let Some(quest) = quest else { anyhow::bail!("undefined method `kind' for nil:NilClass") };
                let story = quest.story_no;
                // `nil != 0` is true too.
                if story != Some(0) {
                    let Some(di) = conn.current_deck_index else { anyhow::bail!("no implicit conversion from nil to integer") };
                    let Some((deck, _)) = av.deck_at(di).await? else {
                        anyhow::bail!("undefined method `cards' for nil:NilClass")
                    };
                    av.refresh_deck(deck).await?;
                    let cards = duel_load::deck_cards(pool, deck).await?;
                    let Some(first) = cards.first() else { anyhow::bail!("undefined method `parent_id' for nil:NilClass") };
                    let parent = first.parent(pool).await?;
                    for (d, id, t) in crate::db::dialogue::quest_clear_dialogue(pool, parent, story).await? {
                        tracing::info!("<UID:{uid}>QuestServer: [sc_dialogue_info_update] {}", d.as_deref().unwrap_or(""));
                        let Some(d) = d else { anyhow::bail!("undefined method `force_encoding' for nil:NilClass") };
                        Self::reply(ctx, av, send::sc_dialogue_info_update(d, id as u32, t as i8));
                    }
                }
                conn.reset_current_param();
            } else if error_no == 1 {
                tracing::warn!("<UID:{uid}>QuestServer: [win next ok] {error_no}");
                // Ruby sends the land clear and damage events as they happen; nothing else follows here to carry them.
                Self::flush(ctx, av);
            } else {
                if error_no == q::ERROR_QUEST_INV_IS_NONE {
                    Self::reply(ctx, av, send::sc_quest_deleted(conn.current_inv_id as u32));
                }
                tracing::error!(
                    "<UID:{uid}>QuestServer: [duel finish quest win. But error] {error_no}, no:{no_}, inv_id:{}",
                    conn.current_inv_id
                );
                Self::reply(ctx, av, send::sc_error_no(error_no as u32));
            }
        } else {
            tracing::info!("<UID:{uid}>QuestServer: [duel lose quest failed] {no_}");
            av.quest_all_clear(&mut inv, conn.current_deck_index, conn.current_no, false, res.result).await?;
            Self::reply(ctx, av, send::sc_quest_finish(q::RESULT_LOSE as i8, conn.current_inv_id as u32));
            conn.reset_current_param();
        }
        Ok(())
    }

    /// The result half of `duel_finish_handler`: `sc_one_to_one_duel_finish`,
    /// exp, gems (and the Reward's copy of them), the infinite tower floor.
    #[allow(clippy::too_many_arguments)]
    async fn duel_result_to_avatar(
        ctx: &mut ConnCtx<Control>,
        av: &mut LiveAvatar,
        w: &mut World,
        inv: &QuestInv,
        res: &crate::rule::duel::DuelResult,
        base_exp: f64,
        exp_bonus: f64,
        bonus_on: bool,
        pool: &DbPool,
    ) -> anyhow::Result<()> {
        if bonus_on {
            w.set_reward(0, 0);
        }
        av.refresh().await?;
        let (exp_pow, gem_pow) = (n(av.row.exp_pow), n(av.row.gem_pow));
        let tmp_exp = res.exp as f64 * (exp_pow as f64 * 0.01);
        let tmp_gems = res.gems as f64 * (gem_pow as f64 * 0.01);
        Self::reply(
            ctx,
            av,
            send::sc_one_to_one_duel_finish(
                res.result as i8,
                res.gems as u32,
                base_exp as i64 as u32,
                exp_bonus as i64 as u32,
                gem_pow as u32,
                exp_pow as u32,
                tmp_gems.trunc() as i64 as u32,
                tmp_exp.trunc() as i64 as u32,
                bonus_on,
            ),
        );
        if !bonus_on && res.result == RESULT_WIN {
            let quest = q::Quest::load(pool, inv.quest_id.unwrap_or(0)).await?;
            let Some(quest) = quest else { anyhow::bail!("undefined method `quest_map_id' for nil:NilClass") };
            if quest.quest_map_id == QM_EV_INFINITE_TOWER {
                av.floor_count_up().await?;
            }
        }
        av.set_exp(tmp_exp).await?;
        av.set_duel_deck_exp(tmp_exp, 0).await?;
        av.set_gems_f(tmp_gems).await?;
        if bonus_on {
            w.reward_send_result(0, tmp_gems, tmp_exp);
        }
        if n(av.row.level) > LOW_AVATAR_DUEL_RECORD_LV {
            av.failed_achievement(&EVENT_DUEL_05).await?;
        }
        Self::flush(ctx, av);
        Ok(())
    }

    /// A duel command (`cs_start_ok` ... `cs_chara_change`): `if @duel`.
    async fn duel_command(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, req: &Request, nils: u32) -> anyhow::Result<()> {
        if !conn.duel_on {
            return Ok(());
        }
        if !conn.no_set {
            anyhow::bail!("no implicit conversion from nil to integer");
        }
        let now = conn.now();
        let w = conn.world.as_mut().unwrap();
        w.now = now;
        let e = Obj::Ent(0);
        let ids = |c: u32| V::A(vec![V::I(c as i64)]);
        let dirs = |d: bool| V::A(vec![V::B(d)]);
        // A missing int/char field is nil (`unpack` past the end); a nil card id
        // finds no card, as 0 does.
        let n = |k: u32, v: i64| if nils & (1 << k) != 0 { V::Nil } else { V::I(v) };
        // A raise inside the engine leaves the frames already sent this turn
        // in EventMachine's buffer: they still go out.
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match req {
            Request::CsStartOk => w.ents[0].start_ok = true,
            Request::CsSetDirection { dir } => {
                w.ev(e, "set_direction_action", vec![n(0, *dir as i64)]);
            }
            Request::CsMoveCardAdd { card, index, dir } => {
                w.ev(e, "move_card_add_action", vec![ids(*card), dirs(*dir), n(1, *index as i64)]);
            }
            Request::CsMoveCardRemove { card, index } => {
                w.ev(e, "move_card_remove_action", vec![ids(*card), n(1, *index as i64)]);
            }
            Request::CsInitDone { .. } => {
                w.ev(e, "init_done_action", vec![]);
            }
            Request::CsMoveDone { r#move, .. } => {
                w.ev(e, "move_action", vec![n(0, *r#move as i64)]);
            }
            Request::CsAttackCardAdd { card, dir, .. } => {
                w.ev(e, "attack_card_add_action", vec![ids(*card), dirs(*dir)]);
            }
            Request::CsAttackCardRemove { card, .. } => {
                w.ev(e, "attack_card_remove_action", vec![ids(*card)]);
            }
            Request::CsDeffenceCardAdd { card, dir, .. } => {
                w.ev(e, "deffence_card_add_action", vec![ids(*card), dirs(*dir)]);
            }
            Request::CsDeffenceCardRemove { card, .. } => {
                w.ev(e, "deffence_card_remove_action", vec![ids(*card)]);
            }
            Request::CsAttackDone { .. } => {
                w.ev(e, "attack_done_action", vec![]);
            }
            Request::CsDeffenceDone { .. } => {
                w.ev(e, "deffence_done_action", vec![]);
            }
            Request::CsCardRotate { card, table, index, up } => {
                w.ev(e, "card_rotate_action", vec![n(0, *card as i64), n(1, *table as i64), n(2, *index as i64), V::B(*up)]);
            }
            Request::CsCharaChange { index } => {
                w.ev(e, "chara_change_action", vec![n(0, *index as i64)]);
            }
            _ => unreachable!(),
        }));
        self.pump(conn, ctx).await?;
        if let Err(p) = r {
            std::panic::resume_unwind(p);
        }
        Ok(())
    }

    /// `cs_avatar_use_item(inv_id, quest_map_no)`.
    async fn avatar_use_item(
        &self,
        conn: &mut QuestConn,
        ctx: &mut ConnCtx<Control>,
        uid: i64,
        inv_id: i64,
        quest_map_no: Option<i64>,
    ) -> anyhow::Result<()> {
        // `@avatar.get_reward`: the Reward of the current World, or of the
        // one a later duel replaced; its listeners still send here.
        let now = conn.now();
        let old = !conn.avatar_reward && conn.reward_world.is_some();
        if old {
            std::mem::swap(&mut conn.world, &mut conn.reward_world);
        }
        let held = conn.avatar_reward || old;
        let av = conn.avatar.as_mut().unwrap();
        Self::flush(ctx, av);
        let e = match conn.world.as_mut().filter(|_| held) {
            Some(w) => {
                w.now = now;
                let mut r = WorldReward(w, 0);
                av.use_item_with(inv_id, quest_map_no, Some(&mut r)).await
            }
            None => av.use_item_with(inv_id, quest_map_no, None).await,
        };
        // The reward packets `it.use` sent go out before the item's avatar events.
        conn.hold_av = held;
        let p = self.pump(conn, ctx).await;
        conn.hold_av = false;
        let e = match (e, p) {
            (Ok(e), Ok(())) => {
                if let Some(av) = conn.avatar.as_mut() {
                    Self::flush(ctx, av);
                }
                Ok(e)
            }
            (Err(e), _) | (_, Err(e)) => Err(e),
        };
        // `@reward.update if @reward && !@reward.finished`: `@reward` is the
        // same Reward as `@avatar.get_reward`, also after a later duel.
        let r = match e {
            Ok(e) => {
                if let Some(w) = conn.world.as_mut().filter(|_| conn.reward_on && held) {
                    if !w.reward(0).finished {
                        w.now = now;
                        w.reward_update(0);
                    }
                }
                self.pump(conn, ctx).await.map(|_| e)
            }
            Err(e) => Err(e),
        };
        if old {
            std::mem::swap(&mut conn.world, &mut conn.reward_world);
        }
        let e = r?;
        let av = conn.avatar.as_mut().unwrap();
        crate::db::live_avatar_items::check_use_item_false(e)?;
        if e > 0 {
            Self::reply(ctx, av, send::sc_error_no(e as u32));
        } else {
            let item: Option<Option<i64>> = crate::db::sql::query_scalar("SELECT avatar_item_id FROM item_inventories WHERE id = ?")
                .bind(inv_id)
                .fetch_optional(&self.pool)
                .await?;
            let Some(item) = item else { anyhow::bail!("undefined method `avatar_item_id' for nil:NilClass") };
            tracing::info!("<UID:{uid}>QuestServer: [avatar_use_item] use_item_id:{}", item.unwrap_or(0));
        }
        Ok(())
    }

    /// `cs_result_up` / `down` / `cancel` / `cs_retry_reward`.
    async fn reward_command(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, ev: &'static str) -> anyhow::Result<()> {
        // `@reward` stays the bonus land's Reward while later duels run.
        let old = !conn.avatar_reward && conn.reward_world.is_some();
        if old {
            std::mem::swap(&mut conn.world, &mut conn.reward_world);
        }
        let r = self.reward_command_in(conn, ctx, ev).await;
        if old {
            std::mem::swap(&mut conn.world, &mut conn.reward_world);
        }
        r
    }

    async fn reward_command_in(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, ev: &'static str) -> anyhow::Result<()> {
        if !conn.reward_on || conn.world.as_mut().is_none_or(|w| w.reward(0).finished) {
            return Ok(());
        }
        let now = conn.now();
        let w = conn.world.as_mut().unwrap();
        w.now = now;
        w.reward_update(0);
        w.ev(Obj::Reward(0), ev, vec![]);
        // What the reward did to the avatar, before its finish handler.
        let effects = std::mem::take(&mut w.reward(0).effects);
        if !effects.is_empty() {
            let av = conn.avatar.as_mut().unwrap();
            let ids = av.apply_reward_effects(effects).await?;
            Self::flush(ctx, av);
            let w = conn.world.as_mut().unwrap();
            if let Some(f) = w.reward(0).final_result.as_mut() {
                f.inv_ids = ids;
            }
        }
        self.pump(conn, ctx).await?;
        // The trailing `@reward.update` after reward_finish_handler set `@reward = nil`.
        if !conn.reward_on {
            anyhow::bail!("undefined method `update' for nil:NilClass");
        }
        conn.world.as_mut().unwrap().reward_update(0);
        self.pump(conn, ctx).await
    }

    /// `cs_debug_code(code)` (admins only).
    async fn debug_code(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, code: i64) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        tracing::info!("<UID:{uid}>GameServer:[Cl] [cs_debug_code] {}", duel_ctrl::debug_code_shown(code));
        let w = conn.world.as_deref_mut().filter(|_| conn.duel_on);
        duel_ctrl::debug_code(w, 0, code)?;
        self.pump(conn, ctx).await
    }

    fn send_clock(conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, request: Option<u16>) {
        let now = conn.now();
        let Some(run) = conn.continuity.as_mut() else { return };
        if run.checkpoint.is_none() { return; }
        let world = conn.world.as_ref().filter(|_| conn.duel_on);
        let countdown = world.and_then(|world| world.quest_countdown(now));
        let player_phase = world.is_some_and(|world| world.quest_player_phase().is_some());
        let kind = run.stopped.map(|(_, kind)| kind);
        let tag = Some((countdown.map(|(phase, since, _)| (phase, since)), kind, player_phase));
        if request.is_none() && tag == run.last_clock { return; }
        run.last_clock = tag;
        continuity_reply(ctx, CLOCK, serde_json::json!({
            "request": request,
            "playerPhase": player_phase,
            "phase": countdown.map(|(phase, _, _)| phase),
            "remainingMs": countdown.map(|(_, _, micros)| (micros + 999) / 1000),
            "paused": kind.is_some(),
            "pauseKind": kind.map(|kind| match kind {
                PauseKind::Manual => "manual",
                PauseKind::Background => "background",
                PauseKind::Restore => "restore",
            }),
        }));
    }

    async fn persist_run(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, sample: bool) -> anyhow::Result<()> {
        let Some(run) = &mut conn.continuity else { return Ok(()) };
        if let Some(packets) = ctx.captured_payloads.take() {
            if run.checkpoint.as_ref().is_some_and(|checkpoint| checkpoint.slot.is_some()) {
                for packet in packets {
                    run.record(false, &packet);
                }
            }
        }
        if sample {
            if let Some(world) = conn.world.as_deref().filter(|w|
                conn.duel_on || conn.reward_on || (run.latest.is_some() && w.duel.finished)
            ) {
                run.sample(world, run.now())?;
            }
        }
        if !run.dirty { return Ok(()) }
        let Some(avatar) = conn.avatar.as_ref() else { return Ok(()) };
        let stored = if let Some(checkpoint) = run.checkpoint.clone() {
            Some(StoredRun {
                checkpoint,
                journal: run.journal.clone(),
                latest: run.latest.clone(),
                safe: run.safe.clone(),
                background_page: run.stopped.filter(|(_, kind)| *kind == PauseKind::Background)
                    .and(run.page.clone()),
                duel_on: conn.duel_on,
                no_set: conn.no_set,
                reward_on: conn.reward_on,
                avatar_reward: conn.avatar_reward,
                reward_world: conn.reward_world.as_deref().map(snapshot::encode).transpose()?,
            })
        } else {
            None
        };
        conn.saved_revision = quest_resume::save(&self.pool, avatar.id(), conn.saved_revision, stored.as_ref()).await?;
        run.dirty = false;
        Ok(())
    }

    async fn load_run(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, avatar_id: i64, page: Option<String>) -> anyhow::Result<bool> {
        let mut run = Continuity { page, ..Continuity::default() };
        let mut exact = false;
        let mut fast_forward = false;
        let stored = quest_resume::load::<StoredRun>(&self.pool, avatar_id).await?.and_then(|row| {
            conn.saved_revision = Some(row.revision);
            row.snapshot
        });
        if let Some(saved) = stored {
            let active = QuestInv::load(&self.pool, saved.checkpoint.inventory_id).await?
                .is_some_and(|inv| inv.avatar_id == Some(avatar_id) && inv.status == Some(q::QS_INPROGRESS));
            // A finished battle can still have a result or reward to show.
            if active || (!saved.duel_on && saved.latest.is_some()) {
                exact = run.page.is_some() && run.page == saved.background_page;
                let chosen = if saved.duel_on && !exact { saved.safe.as_ref() } else { saved.latest.as_ref() };
                if let Some(chosen) = chosen {
                    let m = self.master().await?;
                    let mut world = snapshot::decode(&chosen.world, m.clone(), chosen.at)?;
                    if let Some(source) = &saved.reward_world {
                        conn.reward_world = Some(snapshot::decode(source, m, chosen.at)?);
                    }
                    if saved.duel_on {
                        let now = crate::time::now_micros();
                        run.offset = now - chosen.at;
                        run.pause(now, if exact { PauseKind::Background } else { PauseKind::Restore });
                        if !exact {
                            if let Some((phase, _)) = world.quest_player_phase() {
                                world.reset_quest_countdown(phase);
                            } else {
                                // An opening duel still needs the client's start signal.
                                fast_forward = world.ents[0].start_ok;
                            }
                        }
                    }
                    conn.world = Some(world);
                    run.latest = Some(chosen.clone());
                    run.safe = if exact { saved.safe.clone() } else { Some(chosen.clone()) };
                }
                conn.duel_on = saved.duel_on;
                conn.no_set = saved.no_set;
                conn.reward_on = saved.reward_on;
                conn.avatar_reward = saved.avatar_reward;
                run.checkpoint = Some(saved.checkpoint);
                run.journal = saved.journal;
                if let Some(latest) = &run.latest {
                    anyhow::ensure!(latest.journal_end <= run.journal.len(), "incomplete Quest battle history");
                    run.journal.truncate(latest.journal_end);
                }
            }
            run.dirty = true;
        }
        if run.checkpoint.is_none() {
            // The inventory is authoritative for the mission, even when an
            // older battle snapshot cannot be decoded.
            let id: Option<i64> = crate::db::sql::query_scalar(
                "SELECT id FROM avatar_quest_inventories WHERE avatar_id = ? AND status = ? ORDER BY id DESC LIMIT 1",
            ).bind(avatar_id).bind(q::QS_INPROGRESS).fetch_optional(&self.pool).await?;
            if let Some(id) = id {
                if let Some(inv) = QuestInv::load(&self.pool, id).await? {
                    if let Some(deck_index) = inv.deck_index {
                        let progress = inv.progress.unwrap_or(0);
                        let slot = (0..15).rev().find(|slot| progress & (1 << slot) != 0);
                        run.checkpoint = Some(Checkpoint {
                            inventory_id: id, quest_id: q_id(&inv), deck_index, slot, previous_progress: progress,
                        });
                        run.dirty = true;
                    }
                }
            }
        }
        if let Some(checkpoint) = &run.checkpoint {
            conn.current_inv_id = checkpoint.inventory_id;
            conn.current_deck_index = Some(checkpoint.deck_index);
            conn.current_no = checkpoint.slot;
        }
        conn.continuity = Some(run);
        if fast_forward {
            // A saved settlement may be followed by timed presentation or
            // an AI action. Stop at the first player choice or final result.
            ctx.captured_payloads = Some(Vec::new());
            let at = conn.now();
            for tick in 1..=2400 {
                let w = conn.world.as_mut().unwrap();
                if !conn.duel_on || w.quest_player_phase().is_some() { break; }
                w.now = at + tick * 100_000;
                if tick % 3 == 0 { w.duel_update_rescued().map_err(anyhow::Error::msg)?; }
                if tick % 10 == 0 && w.quest_player_phase().is_none() && !w.duel.finished {
                    w.ai_update_rescued().map_err(anyhow::Error::msg)?;
                }
                // Only the journal goes to a fresh client. Settlement packets
                // are otherwise sent before it subscribes to the restored duel.
                let mark = ctx.pending_mark();
                self.pump(conn, ctx).await?;
                ctx.suppress_since(mark);
            }
            let w = conn.world.as_mut().unwrap();
            if conn.duel_on {
                let (phase, _) = w.quest_player_phase().ok_or_else(|| anyhow::anyhow!("Quest did not reach a player phase"))?;
                w.reset_quest_countdown(phase);
            }
            let run = conn.continuity.as_mut().unwrap();
            let now = crate::time::now_micros();
            run.offset = now - w.now;
            run.stopped = conn.duel_on.then_some((now, PauseKind::Restore));
        }
        self.persist_run(conn, ctx, true).await?;
        Ok(exact)
    }

    async fn continuity_command(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, command: u16, body: &[u8]) -> anyhow::Result<()> {
        let Some(avatar_id) = conn.avatar.as_ref().map(LiveAvatar::id) else { return Ok(()) };
        if conn.session.player.is_none() { return Ok(()); }
        if command == CONTINUITY {
            let page = if body.is_empty() { None } else {
                let [0, 32, page @ ..] = body else { anyhow::bail!("invalid Quest page"); };
                anyhow::ensure!(page.len() == 32 && page.iter().all(u8::is_ascii_hexdigit), "invalid Quest page");
                conn.last_contact = Some(std::time::Instant::now());
                Some(std::str::from_utf8(page)?.to_owned())
            };
            let exact = if conn.continuity.is_none() { Box::pin(self.load_run(conn, ctx, avatar_id, page)).await? } else { false };
            let run = conn.continuity.as_ref().unwrap();
            let inventory = match &run.checkpoint {
                Some(checkpoint) => QuestInv::load(&self.pool, checkpoint.inventory_id).await?,
                None => None,
            }.filter(|inv| inv.avatar_id == Some(avatar_id) && inv.status == Some(q::QS_INPROGRESS));
            for entry in &run.journal {
                let mut packet = JOURNAL.to_be_bytes().to_vec();
                packet.extend_from_slice(entry);
                ctx.send(packet);
            }
            continuity_reply(ctx, CONTINUITY, serde_json::json!({
                "checkpoint": run.checkpoint, "battle": run.latest.is_some(),
                "paused": conn.paused(), "manualPause": run.stopped.is_some_and(|(_, kind)| kind == PauseKind::Manual),
                "backgroundResume": exact, "journalAvailable": true,
                "progress": inventory.as_ref().map(|inv| n(inv.progress)),
                "damage": inventory.as_ref().map(|inv| [n(inv.hp0), n(inv.hp1), n(inv.hp2)]),
            }));
        } else if command == ABANDON && body.is_empty() {
            self.abandon_checkpoint(conn, ctx).await?;
        } else if command == BATTLE_SEEN && body.is_empty() {
            if let Some(run) = conn.continuity.as_mut().filter(|_| !conn.duel_on && !conn.reward_on) {
                run.latest = None;
                run.safe = None;
                run.journal.clear();
                conn.world = None;
                conn.avatar_reward = false;
                conn.reward_world = None;
                if let Some(checkpoint) = &run.checkpoint {
                    let active = QuestInv::load(&self.pool, checkpoint.inventory_id).await?
                        .is_some_and(|inv| inv.avatar_id == Some(avatar_id) && inv.status == Some(q::QS_INPROGRESS));
                    if !active { run.checkpoint = None; }
                }
                run.dirty = true;
                continuity_reply(ctx, BATTLE_SEEN, serde_json::json!({ "seen": true }));
            }
        } else if conn.duel_on {
            let now = crate::time::now_micros();
            let can_pause = conn.world.as_ref().is_some_and(|world| world.quest_countdown(conn.now()).is_some());
            if let Some(run) = conn.continuity.as_mut() {
                let background = body == [1] && run.page.is_some();
                if command == PAUSE && background {
                    run.pause(now, PauseKind::Background);
                } else if command == PAUSE && body.is_empty() && can_pause {
                    run.pause(now, PauseKind::Manual);
                } else if command == RESUME {
                    let allowed = match run.stopped {
                        Some((_, PauseKind::Background)) => background,
                        Some((_, _)) => body.is_empty(),
                        None => false,
                    };
                    if allowed { run.resume(now); }
                }
            }
        }
        self.persist_run(conn, ctx, true).await?;
        Self::send_clock(conn, ctx, Some(command));
        Ok(())
    }

    async fn abandon_checkpoint(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let Some(checkpoint) = conn.continuity.as_ref().and_then(|run| run.checkpoint.as_ref()) else {
            continuity_reply(ctx, ABANDON, serde_json::json!({ "abandoned": false }));
            return Ok(());
        };
        let av = conn.avatar.as_mut().unwrap();
        let id = checkpoint.inventory_id;
        let deck = checkpoint.deck_index;
        if let Some(mut inv) = QuestInv::load(&self.pool, id).await? {
            if inv.avatar_id == Some(av.id()) && inv.status == Some(q::QS_INPROGRESS) {
                av.quest_all_clear(&mut inv, Some(deck), checkpoint.slot, false, q::RESULT_DELETE).await?;
                Self::flush(ctx, av);
            }
        }
        conn.world = None;
        conn.reward_world = None;
        conn.duel_on = false;
        conn.reward_on = false;
        conn.avatar_reward = false;
        conn.reset_current_param();
        let page = conn.continuity.take().and_then(|run| run.page);
        conn.continuity = Some(Continuity { page, dirty: true, ..Continuity::default() });
        continuity_reply(ctx, ABANDON, serde_json::json!({ "abandoned": true, "inventoryId": id, "deckIndex": deck }));
        Ok(())
    }

    /// `logout` of this connection; `pushed`: the connection that pushed it
    /// out already took it off the online list.
    async fn leave(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, pushed: bool) -> anyhow::Result<()> {
        if conn.session.player.is_some() {
            if conn.continuity.take().is_some() {
                Self::stop_duel(conn);
                conn.world = None;
            }
            // do_logout
            conn.avatar = None;
            conn.avatar_reward = false;
            conn.reward_world = None;
            let id = if pushed { None } else { conn.session.player.as_ref().map(|p| p.id) };
            self.online.delete(ctx, id);
            if conn.duel_on {
                tracing::info!("<UID:{}>QuestServer: [Duel.destruct]", conn.session.uid);
                // `@duel.entrants[@no]` with a nil @no raises: the duel, the player and
                // the socket stay.
                if !conn.no_set {
                    anyhow::bail!("no implicit conversion from nil to integer");
                }
                Self::stop_duel(conn);
                conn.world = None;
                ctx.send(send::sc_error_no(ERROR_GAME_QUIT));
            }
            tracing::info!("<UID:{}>QuestServer: [LogOut] {}", conn.session.uid, ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
        Ok(())
    }

    async fn handle_command(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let r: anyhow::Result<()> = Box::pin(async {
            let uid = conn.session.uid;
            // A nil last field (Ruby unpack of a short slice) runs only these
            // handlers the way the original does; elsewhere it raises first.
            let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
            let last_nil = nils != 0;
            if last_nil
                && !matches!(
                    req,
                    Request::Negotiation { .. }
                        | Request::CsGetQuest { .. }
                        | Request::CsGetQuestLogPageInfo { .. }
                        | Request::CsGetQuestLogInfo { .. }
                        | Request::CsRequestQuestMapInfo { .. }
                        | Request::CsAvatarBuyItem { .. }
                        | Request::CsQuestCheckFind { .. }
                        | Request::CsQuestDelete { .. }
                        | Request::CsAvatarUseItem { .. }
                        | Request::CsSendQuest { .. }
                        | Request::CsQuestStart { .. }
                        | Request::CsQuestAbort { .. }
                        | Request::CsQuestConfirm { .. }
                        | Request::CsQuestNextLand { .. }
                        | Request::CsSetDirection { .. }
                        | Request::CsMoveCardAdd { .. }
                        | Request::CsMoveCardRemove { .. }
                        | Request::CsMoveDone { .. }
                        | Request::CsAttackCardAdd { .. }
                        | Request::CsAttackCardRemove { .. }
                        | Request::CsDeffenceCardAdd { .. }
                        | Request::CsDeffenceCardRemove { .. }
                        | Request::CsCardRotate { .. }
                        | Request::CsCharaChange { .. }
                        | Request::CsDebugCode { .. }
                        | Request::CsSelectGameSession { .. }
                        | Request::CsRequestActioncardInfo { .. }
                        | Request::CsRequestActioncardVerInfo { .. }
                )
            {
                return Err(unlight_protocol::DecodeError::Truncated("nil field").into());
            }
            let duel_input = matches!(req, Request::CsStartOk | Request::CsSetDirection { .. }
                | Request::CsMoveCardAdd { .. } | Request::CsMoveCardRemove { .. } | Request::CsInitDone { .. }
                | Request::CsMoveDone { .. } | Request::CsAttackCardAdd { .. } | Request::CsAttackCardRemove { .. }
                | Request::CsDeffenceCardAdd { .. } | Request::CsDeffenceCardRemove { .. } | Request::CsCardRotate { .. }
                | Request::CsAttackDone { .. } | Request::CsDeffenceDone { .. } | Request::CsCharaChange { .. });
            if duel_input && conn.paused() { return Ok(()); }
            let journal_input = duel_input || (conn.reward_on && matches!(req, Request::CsResultUp |
                Request::CsResultDown | Request::CsResultCancel | Request::CsRetryReward | Request::CsAvatarUseItem { .. }));
            if let Some(run) = conn.continuity.as_mut() {
                if journal_input || matches!(req, Request::CsAvatarUseItem { .. } | Request::CsDebugCode { .. }) {
                    ctx.captured_payloads = Some(Vec::new());
                }
                if journal_input && run.checkpoint.is_some() {
                    let mut payload = cmd.cmd.to_be_bytes().to_vec();
                    payload.extend_from_slice(&cmd.body);
                    run.record(true, &payload);
                }
            }
            let pool = &self.pool;
            match req {
                Request::Negotiation { uid } => {
                    // A new Player object: its current_avatar is not `@avatar`.
                    conn.avatar_is_current = false;
                    conn.player_avatar = None;
                    if let Some(sign) = conn.session.negotiation(pool, ctx, uid).await? {
                        ctx.send(send::nego_cert(sign, "are you ok"));
                    }
                }
                Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                    LoginStep::Accepted { previous } => {
                        let id = conn.session.player.as_ref().unwrap().id;
                        if let Some((_, is_self)) = previous {
                            tracing::info!("<UID:{id}>QuestServer: [login push out] pushed out");
                            // pushout: online_list[id].player.logout(true), then online_list[id].logout,
                            // both on the old connection's own @player.
                            if is_self {
                                conn.session.player.as_mut().unwrap().logout(&self.pool, true).await?;
                                self.leave(conn, ctx, false).await?;
                                return Ok(());
                            }
                            if let Some((_, tx)) = self.online.get(id) {
                                let (ack, done) = crate::net::ack_pair();
                                // A connection gone without its logout (a ghost entry) has no @player.
                                if tx.send(Control::PushOut(ack)).is_err() {
                                    anyhow::bail!("undefined method `logout' for nil:NilClass");
                                }
                                if let Some(e) = done.await {
                                    anyhow::bail!("{e}");
                                }
                            }
                        }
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
                Request::Logout => self.leave(conn, ctx, false).await?,
                Request::CsKeepAlive => {
                    ctx.send(send::sc_keep_alive());
                    tracing::info!("<UID:{uid}> QuestServer : KeepAlive!");
                }
                Request::CsRequestQuestMapInfo { .. } if last_nil => {
                    // get_quest_map_list(nil): `filter(region: nil)`, cached under "region:".
                    let key = "region:";
                    let list: Vec<i64> = match crate::db::cache::get(pool, key).await? {
                        Some(v) => v.as_array().map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default(),
                        None => {
                            let l: Vec<i64> =
                                crate::db::sql::query_scalar("SELECT id FROM quest_maps WHERE region IS NULL").fetch_all(pool).await?;
                            crate::db::cache::set(pool, key, &serde_json::json!(l), 0).await?;
                            l
                        }
                    };
                    if !list.is_empty() {
                        // sc_quest_map_info(nil, ..): packing nil raises.
                        anyhow::bail!("no implicit conversion of nil into Integer");
                    }
                }
                Request::CsRequestQuestMapInfo { region } => {
                    // QuestMap::get_quest_map_list: cached under "region:#{reg}" with no expiry.
                    let key = format!("region:{region}");
                    let list: Vec<i64> = match crate::db::cache::get(pool, &key).await? {
                        Some(v) => v.as_array().map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default(),
                        None => {
                            let l: Vec<i64> =
                                crate::db::sql::query_scalar("SELECT id FROM quest_maps WHERE region = ?").bind(region).fetch_all(pool).await?;
                            crate::db::cache::set(pool, &key, &serde_json::json!(l), 0).await?;
                            l
                        }
                    };
                    if !list.is_empty() {
                        let s = list.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
                        ctx.send(send::sc_quest_map_info(region, &s));
                        tracing::info!("<UID:{uid}>QuestServer: [sc_quest_map_info] {s}");
                    }
                }
                Request::CsGetQuestLogInfo { .. } if last_nil => {
                    tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest_log_info] ");
                    // QuestLog[nil] is nil: sc_quest_log_info(nil, "") fails to pack.
                    anyhow::bail!("no implicit conversion of nil into Integer");
                }
                Request::CsGetQuestLogInfo { id } => {
                    tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest_log_info] {id}");
                    let t = q::quest_log_text(pool, id as i64).await?.unwrap_or_default();
                    ctx.send(send::sc_quest_log_info(id, t));
                }
                Request::CsGetQuest { quest_map_id, find_time } => {
                    tracing::info!("<UID:{uid}>QuestServer: [cs_get_quest] {quest_map_id} time:{find_time}");
                    if let Some(pid) = conn.session.player.as_ref().map(|p| p.id) {
                        let time = (!last_nil).then_some(find_time as i64);
                        let r = match conn.avatar.as_mut() {
                            Some(av) if conn.avatar_is_current => {
                                let r = av.get_quest(quest_map_id as i64, time).await;
                                Self::flush(ctx, av);
                                r
                            }
                            _ => {
                                // `@player.current_avatar`: this Player object's own avatar,
                                // whose events reach no listener.
                                ensure_player_avatar(pool, pid, &mut conn.player_avatar).await?;
                                match conn.player_avatar.as_mut() {
                                    Some(av) => {
                                        let r = av.get_quest(quest_map_id as i64, time).await;
                                        av.ach.events.clear();
                                        r
                                    }
                                    None => q::get_quest_without_avatar(pool, quest_map_id as i64).await,
                                }
                            }
                        };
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
                    let admin: Option<Option<i64>> = conn.session.player.as_ref().map(|p| p.role); // `@player.role` as loaded at negotiation
                    if admin == Some(Some(ROLE_ADMIN)) {
                        self.debug_code(conn, ctx, duel_ctrl::debug_code_arg(code as i64, nils & 1 != 0)).await?;
                    }
                }
                Request::CsResultUp => self.reward_command(conn, ctx, "up_event").await?,
                Request::CsResultDown => self.reward_command(conn, ctx, "down_event").await?,
                Request::CsResultCancel => self.reward_command(conn, ctx, "cancel_event").await?,
                Request::CsRetryReward => self.reward_command(conn, ctx, "retry_reward_event").await?,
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
                | Request::CsCharaChange { .. } => self.duel_command(conn, ctx, &req, nils).await?,
                Request::CsAvatarUseItem { inv_id, quest_map_no } => {
                    if conn.avatar.is_none() {
                        return Ok(());
                    }
                    let r = self.avatar_use_item(conn, ctx, uid, inv_id as i64, (!last_nil).then_some(quest_map_no as i64)).await;
                    if let Some(av) = conn.avatar.as_mut() {
                        Self::flush(ctx, av);
                    }
                    if let Err(e) = r {
                        anyhow::bail!("cs_avatar_use_item: {e}");
                    }
                }
                other => {
                    if conn.avatar.is_none() {
                        return Ok(());
                    }
                    let name = other.name();
                    let r = self.avatar_command(conn, ctx, uid, other, nils).await;
                    if let Some(av) = conn.avatar.as_mut() {
                        Self::flush(ctx, av);
                    }
                    let r = match r {
                        Ok(Some(start)) => self.start_quest_duel(conn, ctx, start).await,
                        Ok(None) => Ok(()),
                        Err(e) => Err(e),
                    };
                    if let Some(av) = conn.avatar.as_mut() {
                        Self::flush(ctx, av);
                    }
                    if let Err(e) = r {
                        anyhow::bail!("{name}: {e}");
                    }
                }
            }
            Ok(())
        })
        .await;
        // The original sends each event from its listener as it fires, so the
        // events before a raise went out.
        if r.is_err() {
            if let Some(av) = conn.avatar.as_mut() {
                Self::flush(ctx, av);
            }
        }
        r
    }

    async fn tick(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, serial: u64, ai: bool) -> anyhow::Result<()> {
        if Self::close_idle(conn, ctx) || !conn.duel_on || conn.paused() { return Ok(()) }
        let now = conn.now();
        let Some(world) = conn.world.as_mut().filter(|w| if ai {
            w.ai.as_ref().is_some_and(|a| a.serial == serial)
        } else { w.serial == serial }) else { return Ok(()) };
        world.now = now;
        let result = if ai { world.ai_update_rescued() } else { world.duel_update_rescued() };
        let Some(run) = &mut conn.continuity else {
            let pumped = self.pump(conn, ctx).await;
            return result.map_err(anyhow::Error::msg).and(pumped);
        };
        result.map_err(anyhow::Error::msg)?;
        if duel_ctrl::ctrl_at(world, 0).is_some_and(|ctrl| !ctrl.out.is_empty()) {
            // Pump can award items and settle the land. Commit those writes
            // together with the battle snapshot, before sending any replies.
            ctx.captured_payloads = Some(Vec::new());
            return self.pool.quest_transaction(crate::net::rescued(async {
                self.pump(conn, ctx).await?;
                self.persist_run(conn, ctx, true).await
            })).await;
        }
        run.sample(world, now)?;
        if run.dirty {
            self.pool.quest_transaction(self.persist_run(conn, ctx, false)).await?;
        }
        Ok(())
    }

    fn close_idle(conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) -> bool {
        if conn.last_contact.is_some_and(|last| last.elapsed() >= HEARTBEAT_DEADLINE) {
            Self::stop_duel(conn);
            ctx.close();
            return true;
        }
        false
    }

    fn discard_uncommitted(conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) {
        // Leave the last committed checkpoint intact. The client must
        // reconnect, since this connection may have mutated its local world.
        conn.save_failed = true;
        conn.avatar = None;
        conn.world = None;
        conn.reward_world = None;
        Self::stop_duel(conn);
        ctx.captured_payloads = None;
        ctx.close();
    }
}

fn q_id(inv: &QuestInv) -> i64 {
    inv.quest_id.unwrap_or(0)

}

impl Service for QuestServer {
    async fn after_error(&self, conn: &mut Self::Conn, _ctx: &mut ConnCtx<Control>) {
        if let Some(av) = conn.avatar.as_mut() {
            av.sync_after_raise().await;
        }
    }

    type Conn = QuestConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }


    fn name(&self) -> &'static str {
        "QuestServer"
    }

    /// The connections of `@@online_list` (each logs out when the server stops).
    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn command_count(&self) -> usize {
        usize::from(HEARTBEAT)
    }

    fn new_conn(&self) -> QuestConn {
        QuestConn::default()
    }

    async fn handle(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        if conn.save_failed { return Ok(()) }
        if let Some(last_contact) = &mut conn.last_contact {
            *last_contact = std::time::Instant::now();
        }
        if cmd.cmd == HEARTBEAT {
            if conn.last_contact.is_some() && cmd.body.is_empty() {
                ctx.send(HEARTBEAT.to_be_bytes().to_vec());
            }
            return Ok(());
        }
        let special = matches!(cmd.cmd, CONTINUITY | PAUSE | RESUME | ABANDON | BATTLE_SEEN);
        if special {
            if conn.avatar.is_none() || conn.session.player.is_none() { return Ok(()) }
            self.resume_schema.get_or_try_init(|| quest_resume::ensure_table(&self.pool)).await?;
        } else if conn.continuity.is_none() || cmd.cmd <= 3 {
            return Box::pin(self.handle_command(conn, ctx, cmd)).await;
        }
        let result = self.pool.quest_transaction(Box::pin(crate::net::rescued(async {
            if special {
                Box::pin(self.continuity_command(conn, ctx, cmd.cmd, &cmd.body)).await?;
            } else {
                Box::pin(self.handle_command(conn, ctx, cmd)).await?;
                self.persist_run(conn, ctx, true).await?;
            }
            Ok(())
        }))).await;
        if result.is_err() { Self::discard_uncommitted(conn, ctx); }
        result
    }
    async fn control(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(ack) => {
                let result = match conn.session.player.as_mut() {
                    Some(p) => p.logout(&self.pool, true).await.map(|_| ()).map_err(anyhow::Error::from),
                    None => Err(anyhow::anyhow!("undefined method `logout' for nil:NilClass")),
                };
                let result = match result {
                    Ok(()) => self.leave(conn, ctx, false).await,
                    Err(err) => Err(err),
                };
                if let Err(err) = result { ack.raise(format!("{err:#}")); }
            }
            Control::KeepAlive => {
                if !Self::close_idle(conn, ctx) { ctx.send(send::sc_keep_alive()); }
            }
            tick => {
                let (serial, ack, ai) = match tick {
                    Control::DuelTick(serial, ack) => (serial, ack, false),
                    Control::AiTick(serial, ack) => (serial, ack, true),
                    _ => unreachable!(),
                };
                let result = crate::net::rescued(Box::pin(self.tick(conn, ctx, serial, ai))).await;
                if let Err(err) = &result {
                    tracing::error!("QuestServer: [tick] fatal error {err:#}");
                    if conn.continuity.is_some() { Self::discard_uncommitted(conn, ctx); }
                    else if let Some(av) = conn.avatar.as_mut() { av.sync_after_raise().await; }
                }
                let _ = ack.send(result.is_err());
            }
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) {
        // From do_command's ErrorMAX branch (or the TERM trap) an exception in
        // do_logout leaves EM.run.
        if let Err(e) = self.leave(conn, ctx, false).await {
            crate::net::log_uncaught("QuestServer", &format!("{e:#}"));
        }
    }

    async fn after(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) {
        if !conn.save_failed { Self::send_clock(conn, ctx, None); }
        let w = conn.world.as_deref().filter(|_| conn.duel_on && !conn.paused());
        let duel = w.filter(|w| !w.duel.finished).map(|w| w.serial);
        let ai = w.and_then(|w| w.ai.as_ref()).filter(|a| a.alive).map(|a| a.serial);
        let tx = ctx.control_sender();
        let mut l = self.ticks.lock().unwrap();
        l.sync(ticks::Kind::Duel, ctx.id, duel, |serial| ticks::ConnKey { conn: ctx.id, serial, tx: tx.clone() });
        l.sync(ticks::Kind::Ai, ctx.id, ai, |serial| ticks::ConnKey { conn: ctx.id, serial, tx });
    }

    /// An unbind that skipped do_logout (`@player` nil after a failed
    /// renegotiation) or whose do_logout raised leaves the duel in
    /// `MultiDuel.update`: it plays on by its phase timeouts (the AI acts) and
    /// `duel_finish_handler` writes the result with `@avatar`.
    fn lingers(&self, conn: &QuestConn, ctx: &ConnCtx<Control>) -> bool {
        conn.world.is_some() && self.ticks.lock().unwrap().holds(ctx.id)
    }

    async fn unbind(&self, conn: &mut QuestConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // `rescue => e; puts e.message`
            if let Err(e) = self.leave(conn, ctx, false).await {
                println!("{e}");
            }
        }
        tracing::info!("QuestServer: Connection unbind >> {}", ctx.ip);
    }
}
