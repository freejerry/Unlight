//! Port of `game.rb`, `protocol/gameserver.rb` and
//! `controller/game_controller.rb` (`GameServer`, port 12004): the duels a
//! Match server's room starts, between two players or against the CPU,
//! their results, rewards and disconnection penalties.
//!
//! The original runs every connection, MultiDuel and AI in one EventMachine
//! thread and calls the other player's connection directly
//! (`@opponent_player`). Here each connection's controller state (`Side`),
//! the duels and the shared MatchLog objects live in one `State` behind an
//! async mutex, so each command, timer and logout runs to completion before
//! the next one like the single Ruby thread. A connection that logged out
//! stays as a `Side` while a duel still refers to it, like the Ruby object
//! its handlers keep alive; what it is sent then goes nowhere.
//!
//! Quirks kept from the original:
//! - The opponent is `online_list[match_log.b_avatar.player_id]`: in a CPU
//!   match that is the caller itself, so the same-IP check always marks the
//!   player (`PN_SAME_IP`) and the match log (`warn`).
//! - `sc_three_to_three_duel_start` to the opponent uses the caller's
//!   `@no` / `@foe`, so the CPU match's player gets the event deck sizes and
//!   distance of side 0.
//! - Every finished duel with a reward adds one more `slot_card_get`
//!   listener to the avatar, so slot card gets are sent once per such duel
//!   of the login.
//! - `cs_request_actioncard_info` / `ver_info` call `sc_actioncard_info`,
//!   which the Game server does not define.
//!
//! Watch recording: handlers queue `MSG_WATCH` markers (see `duel_ctrl`),
//! stored here in the connection's WatchDuel while it has one.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use chrono::Timelike;
use serde_json::json;
use crate::db::sql::DbPool;
use unlight_protocol::game::{send, Request, SEND_TABLE};
use unlight_protocol::wire::encode_named;
use unlight_protocol::Inbound;

use crate::db::achievement::AchEvent;
use crate::db::cache;
use crate::db::duel_load;
use crate::db::live_avatar::{n, ruby_index, LiveAvatar};
use crate::db::live_avatar_items::WorldReward;
use crate::db::match_log::{self, MatchLog};
use crate::db::player::Player;
use crate::db::watch_duel::WatchDuel;
use crate::duel_ctrl::{self, MSG_FINISH, MSG_REWARD_DONE, MSG_WATCH, RULE_1VS1, RULE_3VS3};
use crate::ticks;
use crate::net::{ConnCtx, Service};
use crate::rule::duel::{AiType, DuelParams, BATTLE_TIMEOUT_TURN, RESULT_LOSE, RESULT_WIN};
use crate::rule::{Master, Obj, World, V};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};
use crate::time;

const ROLE_ADMIN: i64 = 1;
const PLAYER_MATCH: i64 = 0;
const AI_PLAYER_ID: u32 = 1;
const DUEL_AP: [i64; 2] = [2, 5];
const FRIEND_DUEL_AP: [i64; 2] = [1, 3];
const RADDER_DUEL_AP: [i64; 2] = [1, 1];
const DUEL_OPTION_FRIEND: i64 = 1;
const DUEL_PENALTY_TYPE_AI: i64 = 0;
const DUEL_PENALTY_TYPE_ABORT: i64 = 1;
const DUEL_PENALTY_TURN: i64 = 0;
const DUEL_ABORT_PENALTY_TIME: i64 = 60 * 10;
const DUEL_ABORT_CNT_REC_TIME: i64 = 60 * 60 * 24 * 7;
const DUEL_ABORT_CNT_NUM: i64 = 3;
const DUEL_CNT_ABORT_PENALTY_TIME: i64 = 60 * 60 * 24 * 3;
const WATCH_MODE_ON: bool = true;
const DUEL_WATCH_MODE_ON: i64 = 1;
const ERROR_GAME_QUIT: u32 = 4;
const ERROR_GAME_ABORT: u32 = 5;
const ERROR_GAME_NOT_START: u32 = 9;
const ERROR_DUEL_OPPONENT_LOGOUT: u32 = 55;
const DUEL_MSGDLG_START: i64 = 0;
const LOW_AVATAR_DUEL_RECORD_LV: i64 = 20;
const EVENT_DUEL_04: [i64; 3] = [1084, 1085, 1086];
const EVENT_DUEL_05: [i64; 1] = [1087];
const EVENT_CHARA_VOTE_RECORD_IDS: [i64; 10] = [798, 799, 800, 801, 802, 803, 804, 805, 806, 807];
const WEEK_DUEL_ACHIEVEMENT_IDS: [i64; 14] = [288, 289, 290, 291, 292, 293, 294, 295, 296, 297, 298, 299, 300, 301];
const RECORD_OTHER_AVATAR_DUEL_IDS: [i64; 4] = [822, 823, 824, 825];
const GAME_CHECK_CONNECT_INTERVAL: u32 = 10;
const GAME_CHECK_CONNECT_TIME_INTERVAL: u64 = 180;

/// `DUEL_RULE_ACHIEVEMENTS[channel_set_rule]` (`None` for a rule the hash lacks).
fn duel_rule_achievements(rule: Option<i64>) -> Option<Vec<i64>> {
    match rule {
        Some(0..=3) | Some(10) => Some(vec![]),
        Some(4) => Some(vec![1002, 1130, 1146]),
        Some(5) => Some(vec![1001, 1131, 1147]),
        Some(6) => Some(vec![1001]),
        _ => None,
    }
}

#[derive(Debug)]
pub enum Control {
    PushOut(crate::net::Ack),
    /// `check_connection_sec` reached this connection.
    /// `(time_now, ack)`: the timer goes on to the next entry once this one is done.
    CheckSec(chrono::DateTime<chrono::Utc>, tokio::sync::oneshot::Sender<()>),
    /// A frame (encrypted when it was sent) for this client.
    Send(Vec<u8>),
}

/// One connection's controller (`GameServer` instance variables).
struct Side {
    tx: crate::net::ControlTx<Control>,
    /// The connection's crypt: a payload is encrypted when it is sent, with the key of then.
    crypt: unlight_protocol::Crypt,
    uid: i64,
    /// `@player` (the object loaded at negotiation; `None` after logout).
    player: Option<Player>,
    /// `@player.current_avatar`, the object the duel and `@avatar` share.
    avatar: Option<LiveAvatar>,
    /// How many times `regist_avatar_event` added its listeners since
    /// `remove_avatar_event` (a second login on the socket adds them again).
    listeners: usize,
    /// `add_finish_listener_slot_card_get_event` calls.
    slot_listeners: usize,
    duel: Option<u64>,
    no: Option<usize>,
    foe: Option<usize>,
    opponent: Option<u64>,
    match_log: Option<u64>,
    /// `@watch_duel`, shared with the recording side's duel controller.
    watch: crate::db::watch_duel::WatchSlot,
    /// `@reward` (duel, side).
    reward: Option<(u64, usize)>,
    /// `@avatar.get_reward`.
    avatar_reward: Option<(u64, usize)>,
    /// `@last_connect = Time.now`: the wall clock (a clock change moves it, as in Ruby).
    last_connect: Option<chrono::DateTime<chrono::Utc>>,
    closed: bool,
}

struct DuelObj {
    w: Box<World>,
    /// The connection whose `set_duel_handler(no)` installed side `no`.
    handlers: [Option<u64>; 2],
    /// The connections whose avatar objects the MultiDuel holds (`@avatars`).
    avatars: [Option<u64>; 2],
    /// `is_get_bp` as MultiDuel.new got it.
    get_bp: Option<i64>,
    /// In `MultiDuel.@@current_list`.
    alive: bool,
    result_applied: bool,
    /// Both entrants exited: `exit_game` dropped `@alpha`, `@beta` and `@entrants`.
    exited: bool,
    /// A Watch cache write raised inside a handler: the engine's event context
    /// stays `:active` and is never resumed, so the duel no longer moves.
    frozen: bool,
}

/// A `MatchLog` object and the `@before_bp_a` / `_b` `start_match` keeps.
struct MlObj {
    ml: MatchLog,
    before: Option<(Option<i64>, Option<i64>)>,
}

#[derive(Default)]
struct State {
    sides: HashMap<u64, Side>,
    duels: HashMap<u64, DuelObj>,
    logs: HashMap<u64, MlObj>,
    next_id: u64,
    /// Sides whose duel ran in the current callback: after a raise each one's
    /// avatar is the single Ruby object again (a finish handler of either side
    /// may have dropped the links to it).
    touched: Vec<u64>,
    /// A side whose avatar events wait while the packets a reward dice item
    /// generated go out (Ruby sends those inside `it.use`, before `item_use_event`).
    hold: Option<u64>,
}

impl State {
    fn new_id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }
}

pub struct GameServer {
    pool: DbPool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    st: tokio::sync::Mutex<State>,
    /// `Channel.channel_list`: channel id → `penalty_type`, read at start.
    channels: HashMap<i64, Option<i64>>,
    master: tokio::sync::OnceCell<Arc<Master>>,
    /// `MultiDuel`'s and `AI`'s `@@current_list`.
    ticks: ticks::Shared<TickKey>,
}

/// An entry of the update lists: the duel, and the object (the duel's
/// serial, or its AI's).
#[derive(Clone)]
struct TickKey {
    duel: u64,
    serial: u64,
}

impl ticks::Key for TickKey {
    fn owner(&self) -> u64 {
        self.duel
    }
    fn serial(&self) -> u64 {
        self.serial
    }
}

#[derive(Default)]
pub struct GameConn {
    session: Session,
    /// The socket's id once a command ran (its side in the shared state).
    sock: Option<u64>,
}

/// Avatar events the Game controller listens to (`regist_avatar_event`
/// plus the slot card listeners of finished duels).
fn event_msgs(side: &mut Side) -> Vec<Vec<u8>> {
    let Some(av) = side.avatar.as_mut() else { return Vec::new() };
    let evs: Vec<AchEvent> = av.ach.events.drain(..).collect();
    if side.listeners == 0 {
        return Vec::new();
    }
    let u = |v: i64| v as u32;
    let mut out = Vec::new();
    for ev in evs {
        // Every copy of a listener sends its packet.
        let start = out.len();
        let mut once = true;
        match ev {
            AchEvent::Clear([id, t, i, n, s]) => out.push(send::sc_achievement_clear(u(id), u(t), u(i), u(n), u(s))),
            AchEvent::AddNew(id) => out.push(send::sc_add_new_achievement(u(id))),
            AchEvent::Delete(id) => out.push(send::sc_delete_achievement(u(id))),
            AchEvent::Update(l) => {
                let [a, b, c, d, e] = l.strings();
                out.push(send::sc_update_achievement_info(a, b, c, d, e));
            }
            AchEvent::Drop(id) => out.push(send::sc_drop_achievement(u(id))),
            AchEvent::ItemUse(id) => out.push(send::sc_use_item(u(id))),
            AchEvent::ItemGet(inv, id) => out.push(send::sc_get_item(u(inv), u(id))),
            AchEvent::SlotCardGet(inv, k, id) => {
                once = false;
                for _ in 0..side.slot_listeners {
                    out.push(send::sc_get_slot_card(u(inv), u(k), u(id)));
                }
            }
            _ => {}
        }
        if once && out.len() > start {
            let p = out[start..].to_vec();
            for _ in 1..side.listeners {
                out.extend(p.iter().cloned());
            }
        }
    }
    out
}

/// Sends `p` to connection `c` (its avatar's pending events first).
fn send_to(st: &mut State, c: u64, p: Vec<u8>) {
    let hold = st.hold == Some(c);
    if let Some(s) = st.sides.get_mut(&c) {
        if !hold {
            for m in event_msgs(s) {
                let _ = s.tx.send(Control::Send(crate::net::encode_frame(&m, &s.crypt)));
            }
        }
        let _ = s.tx.send(Control::Send(crate::net::encode_frame(&p, &s.crypt)));
    }
}

/// Sends what connection `c`'s avatar queued.
fn flush(st: &mut State, c: u64) {
    if let Some(s) = st.sides.get_mut(&c) {
        for m in event_msgs(s) {
            let _ = s.tx.send(Control::Send(crate::net::encode_frame(&m, &s.crypt)));
        }
    }
}

fn join(v: &[i64]) -> String {
    v.iter().map(i64::to_string).collect::<Vec<_>>().join(",")
}

/// `chara_card_decks[current_deck]` of an avatar (after `refresh`).
async fn duel_deck_id(pool: &DbPool, av: &mut LiveAvatar) -> anyhow::Result<Option<i64>> {
    av.refresh().await?;
    let decks: Vec<i64> =
        crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id = ? ORDER BY id").bind(av.id()).fetch_all(pool).await?;
    // `chara_card_decks[nil]` raises.
    let cd = av.row.current_deck.ok_or_else(|| anyhow::anyhow!("no implicit conversion from nil to integer"))?;
    Ok(ruby_index(decks.len(), cd).map(|i| decks[i]))
}

/// `mask_cards_id`: the first card's id, then zeros.
fn mask(ids: &[i64]) -> Vec<i64> {
    ids.iter().enumerate().map(|(i, &c)| if i == 0 { c } else { 0 }).collect()
}

/// `current_avatar.duel_deck` of connection `c`: (deck id, avatar name).
async fn side_deck(pool: &DbPool, st: &mut State, c: u64) -> anyhow::Result<(i64, String)> {
    let av = st.sides.get_mut(&c).and_then(|s| s.avatar.as_mut());
    let Some(av) = av else { anyhow::bail!("undefined method `duel_deck' for nil:NilClass") };
    let Some(d) = duel_deck_id(pool, av).await? else { anyhow::bail!("undefined method `cards' for nil:NilClass") };
    Ok((d, av.row.name.clone().unwrap_or_default()))
}

/// `duel_deck.cards_id` (3 vs 3) or `duel_deck_cards_id_str` (1 vs 1) of connection `c`.
async fn side_card_ids(pool: &DbPool, st: &mut State, c: u64, multi: bool) -> anyhow::Result<Vec<i64>> {
    let av = st.sides.get_mut(&c).and_then(|s| s.avatar.as_mut());
    let Some(av) = av else { anyhow::bail!("undefined method `duel_deck' for nil:NilClass") };
    match duel_deck_id(pool, av).await? {
        Some(d) => duel_load::deck_card_ids(pool, d).await,
        None if multi => anyhow::bail!("undefined method `cards_id' for nil:NilClass"),
        None => Ok(vec![]),
    }
}

impl GameServer {
    pub async fn new(pool: DbPool, keys: ClientKeys) -> anyhow::Result<Arc<Self>> {
        let rows: Vec<(i64, Option<i64>)> = crate::db::sql::query_as("SELECT id, penalty_type FROM channels").fetch_all(&pool).await?;
        Ok(Arc::new(Self {
            pool,
            keys,
            online: OnlineList::default(),
            st: tokio::sync::Mutex::new(State::default()),
            channels: rows.into_iter().collect(),
            master: tokio::sync::OnceCell::new(),
            ticks: ticks::shared(),
        }))
    }

    /// `GameServer.setup` timers (`CharaCardDeck::initialize_CPU_deck` runs in main).
    pub fn spawn_timers(self: &Arc<Self>) {
        // MultiDuel.update (0.3 s) and AI.update (1 s).
        let me = Arc::downgrade(self);
        ticks::spawn(self.ticks.clone(), Duration::from_millis(300), Duration::from_secs(1), move |kind, k| {
            let me = me.clone();
            async move {
                match me.upgrade() {
                    Some(s) => s.tick(kind, k).await,
                    None => ticks::Ran::Raised,
                }
            }
        });
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            // EM::PeriodicTimer: the next run is `interval` after this one ends.
            let period = Duration::from_secs(60 / GAME_CHECK_CONNECT_INTERVAL as u64);
            let timer = crate::net::Timer::new();
            loop {
                timer.sleep(period).await;
                let Some(s) = me.upgrade() else { break };
                // A timer callback runs on the reactor like any other.
                let _reactor = crate::net::timer_reactor(&timer).await;
                s.check_connection_sec().await;
            }
        });
    }

    /// `check_connection_sec`: keep-alive to the connections registered in the
    /// minutes of this second's slice.
    async fn check_connection_sec(&self) {
        let t = time::now().second();
        let split = 60 / GAME_CHECK_CONNECT_INTERVAL;
        let lo = t / split * split;
        let mins: Vec<u32> = (lo..lo + split).collect();
        // `@@check_list[idx].clone.each`: one connection after the other, with one `time_now`.
        let now = chrono::Utc::now();
        for tx in self.online.due_in_minutes(&mins) {
            // `s.sc_keep_alive` raising ends the firing (the timer's rescue)
            let (ack, done) = tokio::sync::oneshot::channel();
            if tx.send(Control::CheckSec(now, ack)).is_ok() {
                let _ = done.await;
            }
        }
        tracing::info!("GameServer: [Login Num] {}", self.online.len());
    }

    /// The master tables read when the models load, before `setup`.
    pub fn set_master(&self, m: Arc<Master>) {
        let _ = self.master.set(m);
    }

    async fn master(&self) -> anyhow::Result<Arc<Master>> {
        Ok(self.master.get_or_try_init(|| async { duel_load::load_master(&self.pool).await.map(Arc::new) }).await?.clone())
    }

    /// Drops logged-out sides no duel refers to, and duels nothing refers to.
    fn gc(st: &mut State) {
        let mut used: Vec<u64> = Vec::new();
        for d in st.duels.values() {
            used.extend(d.handlers.iter().flatten());
            used.extend(d.avatars.iter().flatten());
        }
        st.sides.retain(|id, s| !s.closed || s.duel.is_some() || used.contains(id));
        let mut refs: Vec<u64> = Vec::new();
        let mut mls: Vec<u64> = Vec::new();
        for s in st.sides.values() {
            refs.extend(s.duel);
            refs.extend(s.reward.map(|r| r.0));
            refs.extend(s.avatar_reward.map(|r| r.0));
            mls.extend(s.match_log);
        }
        st.duels.retain(|id, d| d.alive || refs.contains(id));
        st.logs.retain(|id, _| mls.contains(id));
    }

    // ------------------------------------------------------------ duels

    /// One duel's `update` (or its AI's) in `MultiDuel.update` / `AI.update`.
    async fn tick(&self, kind: ticks::Kind, k: TickKey) -> ticks::Ran {
        let mut st = self.st.lock().await;
        let mut raised = false;
        let id = k.duel;
        if let Some(d) = st.duels.get_mut(&id) {
            d.w.now = time::now_micros();
            let which = match kind {
                ticks::Kind::Ai => "AI",
                ticks::Kind::Duel => "DUEL",
            };
            let r = match kind {
                _ if d.frozen => Ok(()),
                ticks::Kind::Ai if d.w.ai.as_ref().is_some_and(|a| a.serial == k.serial) => d.w.ai_update_rescued(),
                ticks::Kind::Duel if !d.w.duel.finished => d.w.duel_update_rescued(),
                _ => Ok(()),
            };
            if let Err(e) = r {
                tracing::error!("GameServer: [{which}:] fatal error {e}");
                raised = true;
            }
            // `rescue => e` around the whole update: an exception (a panic of
            // the engine code the sends run) is logged, and the next firing
            // walks every duel again.
            if let Err(e) = crate::net::rescued(self.pump(&mut st, id)).await {
                tracing::error!("GameServer: [{which}:] fatal error {e:#}");
                raised = true;
            }
        }
        // The timer's rescue: each side's single @avatar keeps what the finish
        // granted before the raise.
        if raised {
            Self::sync_sides(&mut st, id, None).await;
        }
        st.touched.clear();
        Self::gc(&mut st);
        self.sync_ticks(&st);
        if raised { ticks::Ran::Raised } else { ticks::Ran::Ok }
    }

    /// After a raise: the avatars of a duel's sides (and of `conn` and its
    /// opponent) take what the achievement engine refreshed or changed.
    async fn sync_sides(st: &mut State, duel: u64, conn: Option<u64>) {
        let mut ids: Vec<u64> = st.duels.get(&duel).map(|d| d.handlers.iter().flatten().copied().collect()).unwrap_or_default();
        ids.append(&mut st.touched);
        if let Some(c) = conn {
            ids.push(c);
            if let Some(o) = st.sides.get(&c).and_then(|s| s.opponent) {
                ids.push(o);
            }
        }
        ids.sort_unstable();
        ids.dedup();
        for c in ids {
            if let Some(av) = st.sides.get_mut(&c).and_then(|s| s.avatar.as_mut()) {
                av.sync_after_raise().await;
            }
        }
    }

    /// The update lists take on the duels and AIs created or ended since.
    fn sync_ticks(&self, st: &State) {
        let mut ids: Vec<u64> = st.duels.keys().copied().collect();
        ids.sort_unstable();
        let mut l = self.ticks.lock().unwrap();
        l.retain_owners(|o| st.duels.contains_key(&o));
        for id in ids {
            let d = &st.duels[&id];
            let duel = (d.alive && !d.w.duel.finished).then_some(d.w.serial);
            l.sync(ticks::Kind::Duel, id, duel, |serial| TickKey { duel: id, serial });
            let ai = d.w.ai.as_ref().filter(|a| a.alive).map(|a| a.serial);
            l.sync(ticks::Kind::Ai, id, ai, |serial| TickKey { duel: id, serial });
        }
    }

    /// Sends what the duel's controllers queued; at the finish marker applies
    /// the avatars' results (`finish_game`) and runs each side's
    /// `duel_finish_handler`.
    async fn pump(&self, st: &mut State, id: u64) -> anyhow::Result<()> {
        loop {
            let Some(d) = st.duels.get_mut(&id) else { return Ok(()) };
            if d.w.ctrl.is_none() {
                return Ok(());
            }
            let handlers = d.handlers;
            let mut queued: [Vec<duel_ctrl::Msg>; 2] = [Vec::new(), Vec::new()];
            for (s, q) in queued.iter_mut().enumerate() {
                if let Some(c) = duel_ctrl::ctrl_at(&mut d.w, s) {
                    *q = std::mem::take(&mut c.out);
                }
            }
            if queued.iter().all(Vec::is_empty) {
                return Ok(());
            }
            st.touched.extend(handlers.iter().flatten().copied());
            let text = |v: &unlight_protocol::wire::Value| match v {
                unlight_protocol::wire::Value::String(b) => crate::db::player::text(b),
                _ => String::new(),
            };
            // `set_cache_act_command` runs inside each handler of the recording
            // side, right after its packet: the first write that raises stops
            // the engine there, so nothing either side would have got after it
            // was generated.
            let mut watch_err = None;
            for s in 0..2 {
                let Some(c) = handlers[s] else { continue };
                let mut cut = None;
                for (i, (name, vals)) in queued[s].iter().enumerate() {
                    if *name == MSG_FINISH {
                        break;
                    }
                    if *name != MSG_WATCH {
                        continue;
                    }
                    let Some(slot) = st.sides.get(&c).map(|x| x.watch.clone()) else { continue };
                    let taken = slot.lock().unwrap().take();
                    let Some(mut watch) = taken else { continue };
                    let r = match serde_json::from_str::<serde_json::Value>(&text(&vals[1])) {
                        Ok(args) => watch.set_cache_act_command(&self.pool, &text(&vals[0]), args).await,
                        Err(e) => Err(e.into()),
                    };
                    *slot.lock().unwrap() = Some(watch);
                    if let Err(e) = r {
                        let other = match vals.get(2) {
                            Some(unlight_protocol::wire::Value::Int(n)) => *n as usize,
                            _ => 0,
                        };
                        cut = Some((i, other));
                        watch_err = Some(e);
                        break;
                    }
                }
                if let Some((i, other)) = cut {
                    queued[s].truncate(i);
                    queued[1 - s].truncate(other);
                    break;
                }
            }
            let mut rest: [Vec<duel_ctrl::Msg>; 2] = [Vec::new(), Vec::new()];
            let mut finish = [false; 2];
            for s in 0..2 {
                let msgs = std::mem::take(&mut queued[s]);
                let mut it = msgs.into_iter();
                while let Some((name, vals)) = it.next() {
                    match name {
                        MSG_FINISH => {
                            finish[s] = true;
                            rest[s] = it.by_ref().collect();
                            break;
                        }
                        MSG_REWARD_DONE => {
                            if let Some(side) = handlers[s].and_then(|c| st.sides.get_mut(&c)) {
                                side.reward = None;
                            }
                        }
                        // `set_cache_act_command`: written before the sends above.
                        MSG_WATCH => {}
                        _ => match encode_named(SEND_TABLE, name, &vals) {
                            Some(b) => {
                                if let Some(c) = handlers[s] {
                                    send_to(st, c, b);
                                }
                            }
                            None => tracing::error!("GameServer: undefined method `{name}'"),
                        },
                    }
                }
            }
            if finish.iter().any(|f| *f) {
                self.apply_results(st, id).await?;
                for s in 0..2 {
                    if finish[s] {
                        if let Some(c) = handlers[s] {
                            Box::pin(self.duel_finish_handler(st, id, c)).await?;
                        }
                    }
                }
                if let Some(d) = st.duels.get_mut(&id) {
                    for (s, r) in rest.iter_mut().enumerate() {
                        if let Some(c) = duel_ctrl::ctrl_at(&mut d.w, s) {
                            let mut after = std::mem::take(&mut c.out);
                            let mut all = std::mem::take(r);
                            all.append(&mut after);
                            c.out = all;
                        }
                    }
                }
            }
            if let Some(e) = watch_err {
                if let Some(d) = st.duels.get_mut(&id) {
                    d.frozen = true;
                    // What the engine ran after the raise was never generated.
                    for s in 0..2 {
                        if let Some(c) = duel_ctrl::ctrl_at(&mut d.w, s) {
                            c.out.clear();
                        }
                    }
                }
                return Err(e);
            }
        }
    }

    /// The end of `finish_game`: `avatar.set_result` of both avatars of a
    /// duel between players (`:none` / `:proxy_ai`).
    async fn apply_results(&self, st: &mut State, id: u64) -> anyhow::Result<()> {
        let Some(d) = st.duels.get_mut(&id) else { return Ok(()) };
        if d.result_applied || !d.w.duel.finished {
            return Ok(());
        }
        d.result_applied = true;
        d.alive = false; // destruct
        if !matches!(d.w.duel.ai_type, Some(AiType::None | AiType::ProxyAi)) {
            return Ok(());
        }
        let (t0, t1) = (d.w.ents[0].total_hit_point(), d.w.ents[1].total_hit_point());
        let results: Vec<i64> = d.w.duel.result.iter().map(|r| r.result).collect();
        let avatars = d.avatars;
        let get_bp = d.get_bp;
        let point = |st: &State, i: usize| {
            avatars[i].and_then(|c| st.sides.get(&c)).and_then(|s| s.avatar.as_ref()).map_or(Some(0), |a| a.row.point)
        };
        let (wp, lp) = if t0 == t1 {
            (Some(0), Some(0))
        } else if t0 > t1 {
            (point(st, 0), point(st, 1))
        } else {
            (point(st, 1), point(st, 0))
        };
        // `set_result` starts with `win_bp > 0 && lose_bp > 0`: a nil point raises there.
        let nil_gt = || anyhow::anyhow!("undefined method `>' for nil:NilClass");
        let wp = wp.ok_or_else(nil_gt)?;
        let lp = match lp {
            Some(l) => l,
            None if wp > 0 => return Err(nil_gt()),
            None => 0,
        };
        for (i, a) in avatars.iter().enumerate() {
            let Some(c) = *a else { continue };
            let Some(av) = st.sides.get_mut(&c).and_then(|s| s.avatar.as_mut()) else { continue };
            let r = av.set_result(results[i], wp, lp, get_bp).await;
            flush(st, c);
            r?;
        }
        Ok(())
    }

    fn entrant_exit_game(w: &mut World, e: usize) {
        w.ents[e].exit = true;
        w.remove_all_event_listener(Obj::Ent(e as u8));
        w.remove_all_hook(Obj::Ent(e as u8));
        tracing::info!("Entrant: [exit_game]");
    }

    /// `MultiDuel#exit_game`: destructs once both entrants exited.
    fn duel_exit_game(d: &mut DuelObj) {
        let both = d.w.ents[0].exit && d.w.ents[1].exit;
        tracing::info!("MultiDuel:[exit game]{both}");
        if both {
            if d.w.ai.is_some() {
                d.w.ai_func("finish_ai", vec![]);
            }
            d.alive = false;
            d.exited = true;
        }
    }

    /// `duel_finish_handler(duel, ret)` of connection `c`.
    async fn duel_finish_handler(&self, st: &mut State, id: u64, c: u64) -> anyhow::Result<()> {
        let pool = &self.pool;
        let Some(side) = st.sides.get_mut(&c) else { return Ok(()) };
        let opponent = side.opponent.take();
        side.duel = None;
        let no = side.no.unwrap_or(0);
        let foe = side.foe.unwrap_or(0);
        let uid = side.uid;
        side.reward = Some((id, no));
        let ml_id = side.match_log;
        let has_player = side.player.is_some();
        let ml = ml_id.and_then(|m| st.logs.get(&m)).map(|m| m.ml.clone());
        let Some(d) = st.duels.get_mut(&id) else { return Ok(()) };
        let res = d.w.duel.result.get(no).cloned().ok_or_else(|| anyhow::anyhow!("undefined method `[]' for nil:NilClass"))?;
        let rule = d.w.duel.rule;
        let get_bp = d.get_bp;
        let proxy = d.w.duel.ai_type == Some(AiType::ProxyAi);
        let ai_none = d.w.duel.ai_type == Some(AiType::None);
        if has_player {
            let (base_exp, exp_bonus) = (d.w.ents[no].base_exp, d.w.ents[no].exp_bonus);
            let opp_level = opponent
                .and_then(|o| st.sides.get(&o))
                .filter(|o| o.player.is_some())
                .and_then(|o| o.avatar.as_ref())
                .map(|a| a.row.level);
            let r = self.finish_reward(st, id, c, &res, base_exp, exp_bonus, rule, get_bp, ml.as_ref(), opp_level).await;
            flush(st, c);
            r?;
            // `@avatar.add_finish_listener_slot_card_get_event`
            if let Some(a) = st.sides.get_mut(&c).and_then(|s| s.avatar.as_mut()) {
                a.ach.chain.server = crate::db::ev_chain::EvServer::GameReward;
            }
            let d = st.duels.get_mut(&id).unwrap();
            duel_ctrl::set_reward_handler(&mut d.w, no);
            d.w.ev(Obj::Reward(no as u8), "reward_event", vec![]);
        }
        // Log the match.
        if let Some(m) = ml_id.and_then(|m| st.logs.get_mut(&m)) {
            let state = if proxy { match_log::MATCH_ABORT_END } else { match_log::MATCH_END };
            let result = st.duels.get(&id).map(|d| d.w.duel.result.clone()).unwrap_or_default();
            let turn = st.duels.get(&id).map_or(0, |d| d.w.duel.turn);
            let before = m.before;
            m.ml.set_finish(pool, &result, turn, state, before).await?;
        }
        // The winner in the watch data (0: player a, 1: player b, 2: draw).
        if let Some(mut watch) = st.sides.get_mut(&c).and_then(|s| s.watch.lock().unwrap().take()) {
            let ids = watch.get_cache_duel_data(pool).await?;
            let mut winner = String::new();
            let name_of = |pid: Option<i64>| async move {
                match pid {
                    Some(pid) => {
                        let r: Option<crate::db::RawText> =
                            crate::db::sql::query_scalar("SELECT name FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
                                .bind(pid)
                                .fetch_optional(pool)
                                .await?;
                        anyhow::Ok(r.map(|v| v.0.unwrap_or_default()))
                    }
                    None => Ok(None),
                }
            };
            if res.result == RESULT_WIN {
                let s = st.sides.get(&c).unwrap();
                if s.player.is_some() {
                    winner = s.avatar.as_ref().and_then(|a| a.row.name.clone()).unwrap_or_default();
                } else if let Some(nm) = name_of(ids.and_then(|i| i.0)).await? {
                    winner = nm;
                }
            } else if res.result == RESULT_LOSE {
                let o = opponent.and_then(|o| st.sides.get(&o)).filter(|o| o.player.is_some());
                if let Some(o) = o {
                    winner = o.avatar.as_ref().and_then(|a| a.row.name.clone()).unwrap_or_default();
                } else if let Some(nm) = name_of(ids.and_then(|i| i.1)).await? {
                    winner = nm;
                }
            }
            watch.set_cache_finish_command(pool, &winner).await?;
        }
        // Exit the duel.
        if let Some(d) = st.duels.get_mut(&id) {
            Self::entrant_exit_game(&mut d.w, no);
            if !(ai_none || proxy) {
                Self::entrant_exit_game(&mut d.w, foe);
            }
            Self::duel_exit_game(d);
        }
        if let Some(s) = st.sides.get_mut(&c) {
            s.match_log = None;
        }
        let _ = uid;
        Ok(())
    }

    /// The `if @reward && @player` part of `duel_finish_handler`.
    #[allow(clippy::too_many_arguments)]
    async fn finish_reward(
        &self,
        st: &mut State,
        id: u64,
        c: u64,
        res: &crate::rule::duel::DuelResult,
        base_exp: f64,
        exp_bonus: f64,
        rule: i64,
        get_bp: Option<i64>,
        ml: Option<&MatchLog>,
        opp_level: Option<Option<i64>>,
    ) -> anyhow::Result<()> {
        let pool = &self.pool;
        let State { sides, duels, .. } = st;
        let side = sides.get_mut(&c).unwrap();
        let no = side.no.unwrap_or(0);
        let w = &mut duels.get_mut(&id).unwrap().w;
        let Some(av) = side.avatar.as_mut() else { anyhow::bail!("undefined method `refresh' for nil:NilClass") };
        av.refresh().await?;
        let (exp_pow, gem_pow) = (n(av.row.exp_pow), n(av.row.gem_pow));
        let tmp_exp = res.exp as f64 * exp_pow as f64 * 0.01;
        let tmp_gems = res.gems as f64 * gem_pow as f64 * 0.01;
        let msg = send::sc_one_to_one_duel_finish(
            res.result as i8,
            res.gems as u32,
            base_exp as i64 as u32,
            exp_bonus as i64 as u32,
            gem_pow as u32,
            exp_pow as u32,
            tmp_gems.trunc() as i64 as u32,
            tmp_exp.trunc() as i64 as u32,
            true,
        );
        for m in event_msgs(side) {
            let _ = side.tx.send(Control::Send(crate::net::encode_frame(&m, &side.crypt)));
        }
        let _ = side.tx.send(Control::Send(crate::net::encode_frame(&msg, &side.crypt)));
        let av = side.avatar.as_mut().unwrap();
        let r = rule as usize;
        let ap_at = |t: &[i64; 2]| t.get(r).copied().ok_or_else(|| anyhow::anyhow!("nil can't be coerced into Integer"));
        let mut use_ap = DUEL_AP.get(r).copied();
        if let Some(ml) = ml {
            use_ap = Some(if ml.match_option == Some(DUEL_OPTION_FRIEND) { ap_at(&FRIEND_DUEL_AP)? } else { ap_at(&DUEL_AP)? });
            if get_bp == Some(1) || ml.cpu_card_data_id != Some(PLAYER_MATCH) {
                use_ap = Some(ap_at(&RADDER_DUEL_AP)?);
            }
        }
        let Some(use_ap) = use_ap else { anyhow::bail!("nil can't be coerced into Integer") };
        let is_free = av.duel_energy_use(use_ap).await?;
        if is_free {
            let deck = av.duel_deck().await?;
            let cost = crate::db::avatar::deck_current_chara_cost(pool, av.id(), deck.id).await?;
            av.ach_live().achievement_check(Some(EVENT_CHARA_VOTE_RECORD_IDS.to_vec()), None, cost, true, false).await?;
            av.sync().await?;
        }
        // set_reward(@reward, duel.is_get_bp, @match_log.channel_set_rule)
        let Some(ml) = ml else { anyhow::bail!("undefined method `channel_set_rule' for nil:NilClass") };
        w.set_reward(no, get_bp.map_or(1, |v| if v != 0 { 1 } else { 0 }));
        side.avatar_reward = Some((id, no));
        let cpu = ml.cpu_card_data_id;
        if cpu != Some(0) {
            av.set_special_result(res.result).await?;
        }
        let prev_level = av.row.level;
        av.set_exp(tmp_exp).await?;
        let Some(bp) = get_bp else { anyhow::bail!("nil can't be coerced into Float") };
        av.set_duel_deck_exp(tmp_exp, bp).await?;
        av.set_gems_f(tmp_gems).await?;
        let nil_le = || anyhow::anyhow!("undefined method `<=' for nil:NilClass");
        if cpu == Some(PLAYER_MATCH) && opp_level.map(|l| l.ok_or_else(nil_le)).transpose()?.is_some_and(|l| l <= LOW_AVATAR_DUEL_RECORD_LV) {
            av.ach_live().achievement_check(Some(EVENT_DUEL_04.to_vec()), None, 0, true, false).await?;
            av.sync().await?;
        }
        let level = n(av.row.level);
        if prev_level.ok_or_else(nil_le)? <= LOW_AVATAR_DUEL_RECORD_LV {
            if cpu == Some(PLAYER_MATCH) {
                av.ach_live().achievement_check(Some(EVENT_DUEL_05.to_vec()), None, 0, true, level > LOW_AVATAR_DUEL_RECORD_LV).await?;
                av.sync().await?;
            } else if level > LOW_AVATAR_DUEL_RECORD_LV {
                av.failed_achievement(&EVENT_DUEL_05).await?;
            }
        } else if level > LOW_AVATAR_DUEL_RECORD_LV {
            av.failed_achievement(&EVENT_DUEL_05).await?;
        }
        if cpu == Some(PLAYER_MATCH) {
            av.week_record_clear_check(&WEEK_DUEL_ACHIEVEMENT_IDS).await?;
        }
        let Some(list) = duel_rule_achievements(ml.channel_set_rule) else {
            anyhow::bail!("undefined method `size' for nil:NilClass")
        };
        if !list.is_empty() && cpu == Some(PLAYER_MATCH) {
            av.ach_live().achievement_check(Some(list), None, 0, true, false).await?;
            av.sync().await?;
        }
        av.ach_live().achievement_check(Some(RECORD_OTHER_AVATAR_DUEL_IDS.to_vec()), None, 0, true, false).await?;
        av.sync().await?;
        w.reward_send_result(no, tmp_gems, tmp_exp);
        side.slot_listeners += 1;
        Ok(())
    }

    // ------------------------------------------------------------ match start

    /// `cs_match_start(match_uid)`.
    async fn match_start(&self, st: &mut State, me: u64, uid: &str) -> anyhow::Result<()> {
        let pool = &self.pool;
        let suid = st.sides.get(&me).map_or(0, |s| s.uid);
        tracing::info!("<UID:{suid}>GameServer: [cs_match_start] {uid}");
        let ml = MatchLog::get_cache(pool, uid).await?;
        let ml_id = match ml {
            Some(ml) => {
                let k = st.new_id();
                st.logs.insert(k, MlObj { ml, before: None });
                Some(k)
            }
            None => None,
        };
        let Some(side) = st.sides.get_mut(&me) else { return Ok(()) };
        side.match_log = ml_id;
        let Some(ml_id) = ml_id else { return Ok(()) };
        if side.player.is_none() || side.duel.is_some() {
            return Ok(());
        }
        let ml = st.logs[&ml_id].ml.clone();
        // @match_log.b_avatar.player_id
        let b_pid: Option<Option<i64>> = crate::db::sql::query_scalar("SELECT player_id FROM avatars WHERE id = ?")
            .bind(ml.b_avatar_id)
            .fetch_optional(pool)
            .await?;
        let Some(b_pid) = b_pid else { anyhow::bail!("undefined method `player_id' for nil:NilClass") };
        let opp = b_pid.and_then(|p| self.online.get(p)).map(|(c, _)| c).filter(|c| st.sides.contains_key(c));
        // `@opponent_player = online_list[...]`.
        st.sides.get_mut(&me).unwrap().opponent = opp;
        let Some(opp) = opp else {
            send_to(st, me, send::sc_error_no(ERROR_DUEL_OPPONENT_LOGOUT));
            return Ok(());
        };
        self.oppnent_event_destructor(st, opp, ERROR_GAME_ABORT).await?;
        {
            let o = st.sides.get_mut(&opp).unwrap();
            o.opponent = Some(me);
            o.match_log = Some(ml_id);
            let taken = o.watch.lock().unwrap().take();
            if let Some(w) = taken {
                w.clear_duel_data(pool).await?;
                w.all_clear_add_command(pool).await?;
            }
        }
        // Same IP.
        let my_ip = st.sides[&me].player.as_ref().and_then(|p| p.last_ip.clone());
        let opp_ip = st.sides[&opp].player.as_ref().and_then(|p| p.last_ip.clone());
        if opp_ip == my_ip {
            if let Some(p) = st.sides.get_mut(&opp).and_then(|s| s.player.as_mut()) {
                p.same_ip_check(pool).await?;
            }
            if let Some(p) = st.sides.get_mut(&me).and_then(|s| s.player.as_mut()) {
                p.same_ip_check(pool).await?;
            }
            st.logs.get_mut(&ml_id).unwrap().ml.warn_same_ip(pool).await?;
            tracing::info!("<UID:{suid}>GameServer: [warn] same IP");
        }
        // A nil rule equals neither rule (no duel).
        let rule = ml.match_rule.unwrap_or(i64::MIN);
        let stage_nil = ml.match_stage.is_none();
        let stage = n(ml.match_stage);
        let m = self.master().await?;
        let seed: Option<u64> = std::env::var("UNLIGHT_DUEL_SEED").ok().and_then(|s| s.parse().ok());
        let mut started = None;
        if rule == RULE_1VS1 || rule == RULE_3VS3 {
            let multi = rule == RULE_3VS3;
            if ml.cpu_card_data_id == Some(PLAYER_MATCH) {
                // Each side's current avatar and deck.
                let (my_deck, my_name) = side_deck(pool, st, me).await?;
                let (opp_deck, opp_name) = side_deck(pool, st, opp).await?;
                let pl = duel_load::load_deck(pool, &m, my_deck, AiType::None).await?;
                let foe = duel_load::load_deck(pool, &m, opp_deck, AiType::None).await?;
                let p = DuelParams {
                    names: [my_name.clone(), opp_name.clone()],
                    decks: [pl, foe],
                    rule,
                    is_get_bp: ml.get_bp == Some(1),
                    ai: AiType::None,
                    // A nil stage: the fillers and entrants are made, then `STAGE_DECK[nil]` raises.
                    stage: if stage_nil { crate::rule::deck::STAGE_NIL } else { stage },
                    hp_sets: [[0; 3], [0; 3]],
                    bonus_level: 0,
                    wild_items_id: 0,
                    timeout_turn: BATTLE_TIMEOUT_TURN,
                    ai_rank: crate::rule::ai::CPU_AI_OLD,
                    ups: [0; 3],
                    wild_items: None,
                };
                let w = Box::new(World::new_multi_duel(m, crate::rule::rng::duel_rng(seed), time::now_micros(), p));
                let id = st.new_id();
                st.duels.insert(
                    id,
                    DuelObj {
                        w,
                        handlers: [None, None],
                        avatars: [Some(me), Some(opp)],
                        get_bp: ml.get_bp,
                        alive: true,
                        result_applied: false,
                        exited: false,
                        frozen: false,
                    },
                );
                st.sides.get_mut(&me).unwrap().duel = Some(id);
                st.sides.get_mut(&opp).unwrap().duel = Some(id);
                // The decks are read again for the card strings (`duel_deck` refreshes).
                let my_ids = side_card_ids(pool, st, me, multi).await?;
                let opp_ids = side_card_ids(pool, st, opp, multi).await?;
                let opp_pid = st.sides[&opp].player.as_ref().map_or(0, |p| p.id);
                let my_pid = st.sides[&me].player.as_ref().map_or(0, |p| p.id);
                self.do_determine_session(st, me, id, opp_pid as u32, &opp_name, &join(&my_ids), &join(&mask(&opp_ids))).await?;
                self.do_determine_session(st, opp, id, my_pid as u32, &my_name, &join(&opp_ids), &join(&mask(&my_ids))).await?;
                Self::set_duel_handler(st, me, id, 0, rule);
                Self::set_duel_handler(st, opp, id, 1, rule);
                let (no, foe) = (st.sides[&me].no.unwrap_or(0), st.sides[&me].foe.unwrap_or(0));
                let w = &st.duels[&id].w;
                let ds = w.deck.deck_cards.len() as i8;
                let (en, ef) = (w.edecks[no].deck_cards.len() as i8, w.edecks[foe].deck_cards.len() as i8);
                let (dn, df) = (w.ents[no].distance as i8, w.ents[foe].distance as i8);
                send_to(st, me, send::sc_three_to_three_duel_start(ds, en, ef, dn, multi));
                send_to(st, opp, send::sc_three_to_three_duel_start(ds, ef, en, df, multi));
                started = Some(id);
            } else {
                // A CPU match: the AI plays side 0.
                // `AI.chara_card_deck(nil)`: `@@CPU_DECK[nil]` raises.
                duel_load::ai_init(pool).await?;
                let Some(cpu) = ml.cpu_card_data_id else { anyhow::bail!("no implicit conversion from nil to integer") };
                let Some(cpu_deck) = duel_load::cpu_deck_id(pool, cpu, None).await? else {
                    anyhow::bail!("undefined method `cards' for nil:NilClass")
                };
                let av = st.sides.get_mut(&opp).unwrap().avatar.as_mut();
                let Some(av) = av else { anyhow::bail!("undefined method `duel_deck' for nil:NilClass") };
                let Some(opp_deck) = duel_deck_id(pool, av).await? else { anyhow::bail!("undefined method `cards' for nil:NilClass") };
                let opp_name = av.row.name.clone().unwrap_or_default();
                let pl = duel_load::load_deck(pool, &m, cpu_deck, AiType::DuelAi).await?;
                let foe = duel_load::load_deck(pool, &m, opp_deck, AiType::DuelAi).await?;
                let p = DuelParams {
                    names: ["Unlight::AI".into(), opp_name],
                    decks: [pl, foe],
                    rule,
                    is_get_bp: false,
                    ai: AiType::DuelAi,
                    // A nil stage: the fillers and entrants are made, then `STAGE_DECK[nil]` raises.
                    stage: if stage_nil { crate::rule::deck::STAGE_NIL } else { stage },
                    hp_sets: [[0; 3], [0; 3]],
                    bonus_level: 0,
                    wild_items_id: cpu,
                    timeout_turn: BATTLE_TIMEOUT_TURN,
                    ai_rank: crate::rule::ai::CPU_AI_OLD,
                    ups: [0; 3],
                    wild_items: duel_load::wild_items(pool, cpu).await?,
                };
                let w = Box::new(World::new_multi_duel(m, crate::rule::rng::duel_rng(seed), time::now_micros(), p));
                let id = st.new_id();
                st.duels.insert(
                    id,
                    DuelObj { w, handlers: [None, None], avatars: [None, Some(opp)], get_bp: Some(0), alive: true, result_applied: false, exited: false, frozen: false },
                );
                st.sides.get_mut(&me).unwrap().duel = Some(id);
                st.sides.get_mut(&opp).unwrap().duel = Some(id);
                let av = st.sides.get_mut(&opp).unwrap().avatar.as_mut().unwrap();
                let opp_ids = match duel_deck_id(pool, av).await? {
                    Some(d) => duel_load::deck_card_ids(pool, d).await?,
                    None if multi => anyhow::bail!("undefined method `cards_id' for nil:NilClass"),
                    None => vec![],
                };
                let cpu_ids = duel_load::deck_card_ids(pool, cpu_deck).await?;
                self.do_determine_session(st, opp, id, AI_PLAYER_ID, "CPU", &join(&opp_ids), &join(&mask(&cpu_ids))).await?;
                Self::set_duel_handler(st, opp, id, 1, rule);
                // The caller's @no / @foe.
                let (no, foe) = (st.sides[&me].no, st.sides[&me].foe);
                if !multi || foe.is_some() {
                    let (no, foe) = (no.unwrap_or(0), foe.unwrap_or(0));
                    let w = &st.duels[&id].w;
                    let ds = w.deck.deck_cards.len() as i8;
                    let (ef, en) = (w.edecks[foe].deck_cards.len() as i8, w.edecks[no].deck_cards.len() as i8);
                    let df = w.ents[foe].distance as i8;
                    send_to(st, opp, send::sc_three_to_three_duel_start(ds, ef, en, df, multi));
                }
                started = Some(id);
            }
        }
        if let Some(id) = started {
            let before = st.logs.get_mut(&ml_id).unwrap().ml.start_match(pool).await?;
            st.logs.get_mut(&ml_id).unwrap().before = Some(before);
            let d = st.duels.get_mut(&id).unwrap();
            d.w.now = time::now_micros();
            // Frames queued before an engine raise still go out, as each was sent as it fired.
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| d.w.ev(Obj::Duel, "three_to_three_duel", vec![])));
            self.pump(st, id).await?;
            if let Err(p) = r {
                std::panic::resume_unwind(p);
            }
        }
        // The watch data.
        if WATCH_MODE_ON && ml.watch_mode == Some(DUEL_WATCH_MODE_ON) {
            let pl = st.sides[&me].player.as_ref().map_or(0, |p| p.id);
            let foe = st.sides.get(&opp).and_then(|s| s.player.as_ref()).map_or(0, |p| p.id);
            let w = WatchDuel::new_record(pool, uid, pl, foe).await?;
            let side = st.sides.get_mut(&me).unwrap();
            *side.watch.lock().unwrap() = Some(w);
            let slot = side.watch.clone();
            // This connection's handlers now record for Watch.
            if let (Some(d), Some(no)) = (side.duel.and_then(|d| st.duels.get_mut(&d)), side.no) {
                if let Some(c) = duel_ctrl::ctrl_at(&mut d.w, no) {
                    c.watch = true;
                    c.watch_slot = Some(slot);
                }
            }
        }
        // The decks used, in the log.
        let mut cards = Vec::new();
        for c in [me, opp] {
            let av = st.sides.get_mut(&c).and_then(|s| s.avatar.as_mut());
            let Some(av) = av else { anyhow::bail!("undefined method `duel_deck' for nil:NilClass") };
            let Some(d) = duel_deck_id(pool, av).await? else { anyhow::bail!("undefined method `cards_id' for nil:NilClass") };
            cards.push(duel_load::deck_card_ids(pool, d).await?);
        }
        tracing::info!(
            "<UID:{suid}>GameServer: [duel_use_deck_cards] player_cards{:?},opponent_player_cards{:?}",
            cards[0],
            cards[1]
        );
        Ok(())
    }

    /// `do_determine_session(id, name, player_chara_id, foe_chara_id)` on connection `c`.
    #[allow(clippy::too_many_arguments)]
    async fn do_determine_session(
        &self,
        st: &mut State,
        c: u64,
        duel: u64,
        id: u32,
        name: &str,
        pl: &str,
        foe: &str,
    ) -> anyhow::Result<()> {
        let w = &mut st.duels.get_mut(&duel).unwrap().w;
        let (did, content) = crate::db::dialogue::duel_start_dialogue(&self.pool, w, pl, foe).await?;
        let content = content.ok_or_else(|| anyhow::anyhow!("undefined method `force_encoding' for nil:NilClass"))?;
        send_to(st, c, send::sc_determine_session(id, name, pl, foe, content, did as u32));
        send_to(st, c, send::sc_message_str_data(format!("{DUEL_MSGDLG_START}:{name}")));
        Ok(())
    }

    /// `set_duel_handler(no, rule)` on connection `c`.
    fn set_duel_handler(st: &mut State, c: u64, duel: u64, no: usize, rule: i64) {
        if let Some(s) = st.sides.get_mut(&c) {
            s.no = Some(no);
            s.foe = Some(if no == 1 { 0 } else { 1 });
        }
        let d = st.duels.get_mut(&duel).unwrap();
        d.handlers[no] = Some(c);
        duel_ctrl::set_duel_handler(&mut d.w, no, rule);
    }

    // ------------------------------------------------------------ logout

    /// `oppnent_event_destructor(e)` on connection `c`.
    async fn oppnent_event_destructor(&self, st: &mut State, c: u64, e: u32) -> anyhow::Result<()> {
        let Some(s) = st.sides.get_mut(&c) else { return Ok(()) };
        let Some(d) = s.duel else { return Ok(()) };
        tracing::info!("<UID:{}>GameServer: [Opponent event destrubtor] start(remain_duel) e:{e}", s.uid);
        let no = s.no.unwrap_or(0);
        if let Some(dd) = st.duels.get_mut(&d).filter(|dd| !dd.exited) {
            Self::entrant_exit_game(&mut dd.w, no);
        }
        send_to(st, c, send::sc_error_no(e));
        let s = st.sides.get_mut(&c).unwrap();
        s.duel = None;
        s.match_log = None;
        let taken = s.watch.lock().unwrap().take();
        if let Some(mut w) = taken {
            w.set_cache_abort_command(&self.pool).await?;
            w.clear_duel_data(&self.pool).await?;
        }
        Ok(())
    }

    /// `check_zero_turn_cut`.
    async fn check_zero_turn_cut(&self, uid: i64) -> anyhow::Result<()> {
        let key = format!("zero_turn_cut_cnt_player_id:{uid}");
        let mut cnt = cache::get(&self.pool, &key).await?.and_then(|v| v.as_i64()).unwrap_or(0);
        cnt += 1;
        if cnt >= DUEL_ABORT_CNT_NUM {
            cache::set(&self.pool, &format!("penalty_id:{uid}"), &json!(true), DUEL_CNT_ABORT_PENALTY_TIME).await?;
            cnt = 0;
            tracing::info!("<UID:{uid}>GameServer: [check_zero_turn_cut] set zero turn cut penalty.");
        }
        cache::set(&self.pool, &key, &json!(cnt), DUEL_ABORT_CNT_REC_TIME).await
    }

    /// `do_logout` of connection `me`.
    async fn do_logout(&self, st: &mut State, me: u64) -> anyhow::Result<()> {
        let Some(s) = st.sides.get(&me) else { return Ok(()) };
        tracing::info!("<UID:{}>GameServer: [Logout]", s.uid);
        let r = self.logout_duel(st, me).await;
        flush(st, me);
        // remove_avatar_event, skipped when the duel part raised.
        r?;
        if let Some(s) = st.sides.get_mut(&me) {
            s.listeners = 0;
        }
        Ok(())
    }

    /// The `if @duel` part of `do_logout`: the disconnection penalty.
    async fn logout_duel(&self, st: &mut State, me: u64) -> anyhow::Result<()> {
        let pool = &self.pool;
        let s = &st.sides[&me];
        let Some(id) = s.duel else { return Ok(()) };
        let uid = s.uid;
        let ml_id = s.match_log;
        let no = s.no.unwrap_or(0);
        let foe = s.foe.unwrap_or(0);
        let opponent = s.opponent;
        let admin = s.player.as_ref().is_some_and(|p| p.role == Some(ROLE_ADMIN));
        let has_player = s.player.is_some();
        let Some(ml) = ml_id.and_then(|m| st.logs.get(&m)) else {
            anyhow::bail!("undefined method `channel_id' for nil:NilClass")
        };
        let Some(penalty_type) = ml.ml.channel_id.and_then(|c| self.channels.get(&c)).copied() else {
            anyhow::bail!("undefined method `penalty_type' for nil:NilClass")
        };
        let match_option = ml.ml.match_option;
        let Some(d) = st.duels.get_mut(&id) else { return Ok(()) };
        let turn = d.w.duel.turn;
        let pt = penalty_type.map_or(String::new(), |v| v.to_string());
        tracing::info!("<UID:{uid}>GameServer: [Abort Game] turn {turn} ,PenaltyType:{pt}");
        match penalty_type {
            Some(DUEL_PENALTY_TYPE_ABORT) => {
                if has_player && !admin {
                    cache::set(pool, &format!("penalty_id:{uid}"), &json!(true), DUEL_ABORT_PENALTY_TIME).await?;
                }
                tracing::info!("<UID:{uid}>GameServer: [Set Penalty Memcache UID:{uid}]");
                if let Some(m) = ml_id.and_then(|m| st.logs.get_mut(&m)) {
                    m.ml.abort_match(pool, turn).await?;
                }
                tracing::info!("<UID:{uid}>GameServer: [Duel.destruct]");
                Self::entrant_exit_game(&mut st.duels.get_mut(&id).unwrap().w, no);
                if let Some(o) = opponent {
                    self.oppnent_event_destructor(st, o, ERROR_GAME_ABORT).await?;
                }
                // `@duel.exit_game`: in a CPU match `@opponent_player` is self,
                // whose destructor has just set `@duel = nil`.
                if st.sides.get(&me).is_none_or(|s| s.duel.is_none()) {
                    anyhow::bail!("undefined method `exit_game' for nil:NilClass");
                }
                if let Some(d) = st.duels.get_mut(&id) {
                    Self::duel_exit_game(d);
                }
                let s = st.sides.get_mut(&me).unwrap();
                s.opponent = None;
                s.duel = None;
                s.match_log = None;
                let taken = s.watch.lock().unwrap().take();
                if let Some(mut w) = taken {
                    w.set_cache_abort_command(pool).await?;
                    w.clear_duel_data(pool).await?;
                }
            }
            Some(DUEL_PENALTY_TYPE_AI) => {
                let start_ok = d.w.ents[0].start_ok && d.w.ents[1].start_ok;
                let get_bp = d.get_bp;
                if start_ok && d.w.duel.ai_type == Some(AiType::None) && turn >= DUEL_PENALTY_TURN {
                    if let Some(o) = opponent {
                        if let Some(os) = st.sides.get(&o) {
                            tracing::info!("<UID:{}>GameServer: [Oponet duel out]", os.uid);
                            if os.duel.is_some() {
                                send_to(st, o, send::sc_error_no(ERROR_GAME_QUIT));
                            }
                        }
                    }
                    tracing::info!("<UID:{uid}>GameServer: [Abort Game]");
                    let d = st.duels.get_mut(&id).unwrap();
                    d.w.now = time::now_micros();
                    tracing::info!("MultiDuel: [change_player_to_ai]");
                    d.w.change_player_to_ai(if no == 0 { 1 } else { 0 });
                    let rule = d.w.duel.rule as usize;
                    let ap = |t: &[i64; 2]| t.get(rule).copied();
                    let mut use_ap = ap(&DUEL_AP);
                    if ml_id.is_some() {
                        use_ap = if match_option == Some(DUEL_OPTION_FRIEND) { ap(&FRIEND_DUEL_AP) } else { ap(&DUEL_AP) };
                    }
                    if get_bp == Some(1) {
                        use_ap = ap(&RADDER_DUEL_AP);
                    }
                    let Some(use_ap) = use_ap else { anyhow::bail!("nil can't be coerced into Integer") };
                    let s = st.sides.get_mut(&me).unwrap();
                    let Some(av) = s.avatar.as_mut() else { anyhow::bail!("undefined method `duel_energy_use' for nil:NilClass") };
                    av.duel_energy_use(use_ap).await?;
                    flush(st, me);
                    if has_player && !admin {
                        cache::set(pool, &format!("penalty_id:{uid}"), &json!(true), DUEL_ABORT_PENALTY_TIME).await?;
                    }
                    tracing::info!("<UID:{uid}>GameServer: [Set Penalty Memcache UID:{uid}]");
                    self.pump(st, id).await?;
                } else {
                    if has_player && !admin && get_bp == Some(1) {
                        self.check_zero_turn_cut(uid).await?;
                    }
                    if let Some(m) = ml_id.and_then(|m| st.logs.get_mut(&m)) {
                        m.ml.abort_match(pool, turn).await?;
                    }
                    tracing::info!("<UID:{uid}>GameServer: [Duel.destruct]");
                    let d = st.duels.get_mut(&id).unwrap();
                    Self::entrant_exit_game(&mut d.w, no);
                    Self::entrant_exit_game(&mut d.w, foe);
                    Self::duel_exit_game(d);
                    // `game_start_ok?` after `exit_game`, which may have dropped the entrants.
                    let e = if start_ok && !d.exited { ERROR_GAME_ABORT } else { ERROR_GAME_NOT_START };
                    if let Some(o) = opponent {
                        self.oppnent_event_destructor(st, o, e).await?;
                    }
                    let s = st.sides.get_mut(&me).unwrap();
                    s.duel = None;
                    s.opponent = None;
                    s.match_log = None;
                    let taken = s.watch.lock().unwrap().take();
                    if let Some(mut w) = taken {
                        w.set_cache_abort_command(pool).await?;
                        w.clear_duel_data(pool).await?;
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    // ------------------------------------------------------------ commands

    async fn command(&self, conn: &mut GameConn, ctx: &mut ConnCtx<Control>, req: Request, nils: u32) -> anyhow::Result<()> {
        let me = ctx.id;
        let pool = &self.pool;
        let mut st = self.st.lock().await;
        let st = &mut *st;
        if !st.sides.contains_key(&me) {
            // Not logged in: no @player, @duel, @reward or @avatar.
            return match req {
                Request::CsRequestActioncardInfo { id } | Request::CsRequestActioncardVerInfo { id } => {
                    // `a = ActionCard[id]||ActionCard[1]`, then the call raises.
                    actioncard_lookup(pool, id as i64).await?;
                    anyhow::bail!("undefined method `sc_actioncard_info'")
                }
                _ => Ok(()),
            };
        }
        let r = async {
            match req {
                Request::CsMatchStart { u_id } => {
                    let uid = crate::db::player::text(&u_id);
                    self.match_start(st, me, &uid).await?;
                }
                Request::CsRequestActioncardInfo { id } | Request::CsRequestActioncardVerInfo { id } => {
                    // `a = ActionCard[id]||ActionCard[1]`, then the call raises.
                    actioncard_lookup(pool, id as i64).await?;
                    anyhow::bail!("undefined method `sc_actioncard_info'")
                }
                Request::CsResultUp => self.reward_command(st, me, "up_event").await?,
                Request::CsResultDown => self.reward_command(st, me, "down_event").await?,
                Request::CsResultCancel => self.reward_command(st, me, "cancel_event").await?,
                Request::CsRetryReward => self.reward_command(st, me, "retry_reward_event").await?,
                Request::CsAvatarUseItem { inv_id } => {
                    let s = st.sides.get_mut(&me).unwrap();
                    if s.listeners > 0 {
                        flush(st, me);
                        let State { sides, duels, .. } = &mut *st;
                        let s = sides.get_mut(&me).unwrap();
                        let av = s.avatar.as_mut().unwrap();
                        let held = s.avatar_reward.map(|(d, _)| d);
                        let e = match s.avatar_reward.and_then(|(d, k)| duels.get_mut(&d).map(|d| (d, k))) {
                            Some((d, k)) => {
                                d.w.now = time::now_micros();
                                let mut r = WorldReward(&mut d.w, k);
                                av.use_item_with(inv_id as i64, Some(0), Some(&mut r)).await
                            }
                            None => av.use_item(inv_id as i64).await,
                        };
                        // The reward packets `it.use` sent go out before the item's avatar events.
                        if let Some(d) = held {
                            st.hold = Some(me);
                            let r = self.pump(st, d).await;
                            st.hold = None;
                            r?;
                        }
                        let e = e?;
                        flush(st, me);
                        let s = st.sides.get_mut(&me).unwrap();
                        let reward = s.reward;
                        if let Some((d, k)) = reward {
                            if let Some(dd) = st.duels.get_mut(&d) {
                                if !dd.w.reward(k).finished {
                                    dd.w.reward_update(k);
                                }
                            }
                        }
                        // `@reward.update` sends its packets before `e > 0` is read.
                        let pumps: Vec<u64> = [s_duel(st, me), reward.map(|r| r.0)].into_iter().flatten().collect();
                        for d in pumps {
                            self.pump(st, d).await?;
                        }
                        crate::db::live_avatar_items::check_use_item_false(e)?;
                        if e > 0 {
                            send_to(st, me, send::sc_error_no(e as u32));
                        } else {
                            let item: Option<Option<i64>> =
                                crate::db::sql::query_scalar("SELECT avatar_item_id FROM item_inventories WHERE id = ?")
                                    .bind(inv_id)
                                    .fetch_optional(pool)
                                    .await?;
                            let Some(item) = item else { anyhow::bail!("undefined method `avatar_item_id' for nil:NilClass") };
                            tracing::info!(
                                "<UID:{}>GameServer:[Cl] [cs_use_item_duel_reward] use_item_id:{}",
                                conn.session.uid,
                                item.unwrap_or(0)
                            );
                        }
                    }
                }
                Request::CsDebugCode { code } => {
                    let s = &st.sides[&me];
                    if s.player.as_ref().is_some_and(|p| p.role == Some(ROLE_ADMIN)) {
                        let code = duel_ctrl::debug_code_arg(code as i64, nils & 1 != 0);
                        tracing::info!("<UID:{}>GameServer:[Cl] [cs_debug_code] {}", s.uid, duel_ctrl::debug_code_shown(code));
                        let slot = s.no.unwrap_or(0);
                        let d = s.duel;
                        // `@duel.entrants[@foe]` / `[@no]` with no side yet (the CPU match's initiator).
                        if d.is_some() && s.no.is_none() && matches!(code, 0 | 1 | 3 | 4) {
                            anyhow::bail!("no implicit conversion from nil to integer");
                        }
                        let w = d.and_then(|d| st.duels.get_mut(&d)).map(|d| {
                            d.w.now = time::now_micros();
                            &mut *d.w
                        });
                        duel_ctrl::debug_code(w, slot, code)?;
                        if let Some(d) = d {
                            self.pump(st, d).await?;
                        }
                    }
                }
                other => self.duel_command(st, me, &other, nils).await?,
            }
            anyhow::Ok(())
        }
        .await;
        if r.is_err() {
            // Before any other connection's callback takes the state: the
            // sides this command's duels touched are still listed.
            let duel = st.sides.get(&me).and_then(|s| s.duel).unwrap_or(u64::MAX);
            Self::sync_sides(st, duel, Some(me)).await;
        }
        flush(st, me);
        Self::gc(st);
        r
    }

    /// A duel command (`cs_start_ok` ... `cs_chara_change`): `if @duel`.
    async fn duel_command(&self, st: &mut State, me: u64, req: &Request, nils: u32) -> anyhow::Result<()> {
        let s = &st.sides[&me];
        let Some(id) = s.duel else { return Ok(()) };
        let no = s.no.unwrap_or(0);
        let Some(d) = st.duels.get_mut(&id) else { return Ok(()) };
        let w = &mut d.w;
        w.now = time::now_micros();
        let e = Obj::Ent(no as u8);
        let ids = |c: u32| V::A(vec![V::I(c as i64)]);
        let dirs = |d: bool| V::A(vec![V::B(d)]);
        // A missing int/char field is nil (`unpack` past the end); a nil card id
        // finds no card, as 0 does.
        let n = |k: u32, v: i64| if nils & (1 << k) != 0 { V::Nil } else { V::I(v) };
        // A raise inside the engine (the watch cache write) leaves the frames
        // already sent this turn in EventMachine's buffer: they still go out.
        let handled = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        match req {
            Request::CsStartOk => w.ents[no].start_ok = true,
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
            _ => return false,
        }
        true
        }));
        match handled {
            Ok(false) => Ok(()),
            Ok(true) => self.pump(st, id).await,
            Err(p) => {
                self.pump(st, id).await?;
                std::panic::resume_unwind(p)
            }
        }
    }

    /// `cs_result_up` / `down` / `cancel` / `cs_retry_reward`.
    async fn reward_command(&self, st: &mut State, me: u64, ev: &'static str) -> anyhow::Result<()> {
        let Some((id, k)) = st.sides[&me].reward else { return Ok(()) };
        let Some(d) = st.duels.get_mut(&id) else { return Ok(()) };
        if d.w.reward(k).finished {
            return Ok(());
        }
        d.w.now = time::now_micros();
        d.w.reward_update(k);
        d.w.ev(Obj::Reward(k as u8), ev, vec![]);
        // What the reward did to its avatar (`set_avatar`), before its finish handler.
        let effects = std::mem::take(&mut d.w.reward(k).effects);
        if !effects.is_empty() {
            let owner = st.sides.iter().find(|(_, s)| s.avatar_reward == Some((id, k))).map(|(c, _)| *c).unwrap_or(me);
            let av = st.sides.get_mut(&owner).and_then(|s| s.avatar.as_mut());
            let Some(av) = av else { anyhow::bail!("undefined method for nil:NilClass (reward avatar)") };
            let ids = av.apply_reward_effects(effects).await?;
            flush(st, owner);
            let d = st.duels.get_mut(&id).unwrap();
            if let Some(f) = d.w.reward(k).final_result.as_mut() {
                f.inv_ids = ids;
            }
        }
        self.pump(st, id).await?;
        // The trailing `@reward.update` after reward_finish_handler set `@reward = nil`.
        if st.sides.get(&me).is_none_or(|s| s.reward.is_none()) {
            anyhow::bail!("undefined method `update' for nil:NilClass");
        }
        if let Some(d) = st.duels.get_mut(&id) {
            d.w.reward_update(k);
        }
        self.pump(st, id).await
    }
}

fn s_duel(st: &State, me: u64) -> Option<u64> {
    st.sides.get(&me).and_then(|s| s.duel)
}

impl Service for GameServer {
    async fn after_error(&self, _conn: &mut Self::Conn, ctx: &mut ConnCtx<Control>) {
        let mut st = self.st.lock().await;
        let duel = st.sides.get(&ctx.id).and_then(|s| s.duel).unwrap_or(u64::MAX);
        Self::sync_sides(&mut st, duel, Some(ctx.id)).await;
    }

    type Conn = GameConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    /// `@player = nil`: the side's player is the controller's `@player`.
    async fn negotiation_nil_shared(&self, conn: &mut Self::Conn) {
        let Some(id) = conn.sock else { return };
        if let Some(s) = self.st.lock().await.sides.get_mut(&id) {
            s.player = None;
        }
    }


    fn name(&self) -> &'static str {
        "GameServer"
    }

    /// The connections of `@@online_list` (each logs out when the server stops).
    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> GameConn {
        GameConn::default()
    }

    async fn handle(&self, conn: &mut GameConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        // Missing int/char fields are nil (`unpack` past the end); a nil id finds
        // nothing, as id 0 does.
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        conn.sock = Some(ctx.id);
        match req {
            Request::Negotiation { uid } => {
                let r = conn.session.negotiation(&self.pool, ctx, uid).await;
                // `@player` is the controller's: a live side reads the new one at once.
                let mut st = self.st.lock().await;
                let live = match st.sides.get_mut(&ctx.id) {
                    Some(s) => {
                        s.player = conn.session.player.clone();
                        s.crypt = ctx.crypt().clone();
                        true
                    }
                    None => false,
                };
                if let Some(sign) = r? {
                    // Behind what is already queued for this socket.
                    if live {
                        send_to(&mut st, ctx.id, send::nego_cert(sign, "are you ok"));
                    } else {
                        ctx.send(send::nego_cert(sign, "are you ok"));
                    }
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{uid}>GameServer: [login push out] pushed out");
                        if is_self {
                            Box::pin(self.leave(conn, ctx)).await?;
                            return Ok(());
                        }
                        if let Some((_, tx)) = self.online.get(conn.session.player.as_ref().unwrap().id) {
                            let (ack, done) = crate::net::ack_pair();
                            let _ = tx.send(Control::PushOut(ack));
                            if let Some(e) = done.await {
                                anyhow::bail!("{e}");
                            }
                        }
                    }
                    let player = conn.session.player.clone().unwrap();
                    self.online.regist(ctx, player.id);
                    {
                        let cert = send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey);
                        let mut st = self.st.lock().await;
                        if st.sides.contains_key(&ctx.id) {
                            send_to(&mut st, ctx.id, cert);
                        } else {
                            ctx.send(cert);
                        }
                    }
                    // do_login: regist_avatar_event (`@avatar = @player.current_avatar unless @avatar`).
                    // A second login on a socket whose avatar was not released keeps the
                    // connection's @avatar, duel and the rest, and adds the listeners once more.
                    {
                        let mut st = self.st.lock().await;
                        if let Some(s) = st.sides.get_mut(&ctx.id).filter(|s| s.listeners > 0 && s.avatar.is_some()) {
                            s.player = Some(player);
                            s.listeners += 1;
                            s.last_connect = Some(chrono::Utc::now());
                            return Ok(());
                        }
                    }
                    let first: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
                        .bind(player.id)
                        .fetch_optional(&self.pool)
                        .await?;
                    let avatar = match first {
                        Some(a) => LiveAvatar::load(&self.pool, a).await?.map(|mut av| {
                            av.ach.chain.server = crate::db::ev_chain::EvServer::Game;
                            av
                        }),
                        None => None,
                    };
                    let mut st = self.st.lock().await;
                    st.sides.insert(
                        ctx.id,
                        Side {
                            tx: ctx.control_sender(),
                            crypt: ctx.crypt().clone(),
                            uid: conn.session.uid,
                            player: Some(player),
                            avatar,
                            listeners: 1,
                            slot_listeners: 0,
                            duel: None,
                            no: None,
                            foe: None,
                            opponent: None,
                            match_log: None,
                            watch: Default::default(),
                            reward: None,
                            avatar_reward: None,
                            last_connect: Some(chrono::Utc::now()),
                            closed: false,
                        },
                    );
                }
                LoginStep::Rejected => {
                    let mut st = self.st.lock().await;
                    if st.sides.contains_key(&ctx.id) {
                        send_to(&mut st, ctx.id, send::login_fail());
                    } else {
                        ctx.send(send::login_fail());
                    }
                    drop(st);
                    ctx.close();
                }
                LoginStep::Ignored => {}
            },
            Request::Logout => self.leave(conn, ctx).await?,
            Request::CsKeepAlive => {
                let mut st = self.st.lock().await;
                match st.sides.get_mut(&ctx.id) {
                    Some(s) => {
                        s.last_connect = Some(chrono::Utc::now());
                        send_to(&mut st, ctx.id, send::sc_keep_alive());
                    }
                    None => ctx.send(send::sc_keep_alive()),
                }
                tracing::info!("<UID:{uid}> GameServer : KeepAlive!");
            }
            other => {
                let name = other.name();
                if let Err(e) = self.command(conn, ctx, other, nils).await {
                    anyhow::bail!("{name}: {e:#}");
                }
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut GameConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(ack) => {
                if let Err(e) = Box::pin(self.leave(conn, ctx)).await {
                    ack.raise(format!("{e:#}"));
                }
            }
            Control::Send(f) => ctx.send_frame(f),
            Control::CheckSec(now, ack) => {
                let _ack = ack;
                // A connection closed by its own read is unbound in the same
                // reactor turn: `check_connection_sec` never reaches it.
                if ctx.is_closing() {
                    return Ok(());
                }
                // From a timer: EventMachine still writes what was sent before the close.
                ctx.deliver_on_close();
                let stale = {
                    let mut st = self.st.lock().await;
                    let lc = st.sides.get(&ctx.id).and_then(|s| s.last_connect);
                    match st.sides.get(&ctx.id) {
                        Some(_) => send_to(&mut st, ctx.id, send::sc_keep_alive()),
                        None => ctx.send(send::sc_keep_alive()),
                    }
                    lc.is_none_or(|t| t < now - chrono::Duration::seconds(GAME_CHECK_CONNECT_TIME_INTERVAL as i64))
                };
                if stale {
                    tracing::info!("<UID:{}>GameServer: [unbind] last_connect", conn.session.uid);
                    self.unbind(conn, ctx).await;
                }
            }
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut GameConn, ctx: &mut ConnCtx<Control>) {
        // From do_command's ErrorMAX branch an exception in do_logout leaves EM.run.
        if let Err(e) = self.leave(conn, ctx).await {
            crate::net::log_uncaught("GameServer", &format!("{e:#}"));
        }
    }

    async fn after(&self, _conn: &mut GameConn, _ctx: &mut ConnCtx<Control>) {
        let mut st = self.st.lock().await;
        st.touched.clear();
        self.sync_ticks(&st);
    }

    async fn unbind(&self, conn: &mut GameConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // GameServer#unbind rescues an exception of do_logout (`puts e.message`).
            if let Err(e) = self.leave(conn, ctx).await {
                tracing::error!("{e:#}");
            }
        } else {
            let mut st = self.st.lock().await;
            if let Some(s) = st.sides.get_mut(&ctx.id) {
                s.closed = true;
            }
            GameServer::gc(&mut st);
        }
        tracing::info!("GameServer: Connection unbind >> {}", ctx.ip);
    }
}

impl GameServer {
    /// `ULServer#logout`: an exception in do_logout skips `@player = nil`
    /// and `close_connection`.
    async fn leave(&self, conn: &mut GameConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        if let Some(player) = conn.session.player.clone() {
            self.online.delete(ctx, Some(player.id));
            let mut st = self.st.lock().await;
            self.do_logout(&mut st, ctx.id).await?;
            if let Some(s) = st.sides.get_mut(&ctx.id) {
                s.player = None;
                s.closed = true;
            }
            GameServer::gc(&mut st);
            drop(st);
            tracing::info!("<UID:{}>GameServer: [LogOut] {}", player.id, ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
        Ok(())
    }
}

/// `ActionCard[id]||ActionCard[1]` and the `a.id` the call's arguments read.
async fn actioncard_lookup(pool: &DbPool, id: i64) -> anyhow::Result<()> {
    use crate::db::model_cache as mc;
    if mc::lookup(pool, &mc::ACTION_CARD, id).await?.is_none() && mc::lookup(pool, &mc::ACTION_CARD, 1).await?.is_none() {
        anyhow::bail!("undefined method `id' for nil:NilClass");
    }
    Ok(())
}
