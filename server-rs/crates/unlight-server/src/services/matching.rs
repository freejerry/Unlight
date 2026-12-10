//! Port of `matching.rb`, `protocol/matchserver.rb`,
//! `controller/match_controller.rb`, `model/match.rb` and the room parts of
//! `model/channel.rb` (`MatchServer`, the duel lobby of one channel).
//!
//! The original keeps the rooms, the quick-match waiting list and every
//! connection's `@match` / `@opponent_player` in one EventMachine process
//! and calls other connections' methods directly. Here they live in one
//! `State` behind an async mutex, so each command, timer and logout runs to
//! completion before the next one like the single Ruby thread; what it sends
//! to other connections goes through their control channel.
//!
//! Quirks kept from the original:
//! - `Match::room_from_player_id` asks `Channel.channel_list[ch]`, a different
//!   Channel object than the server's own, whose room list is always empty,
//!   so it never finds a room.
//! - `OrderHash#reject!` forgets only one of the removed keys, so a removal of
//!   two rooms at once leaves a key whose room is nil; listing or leaving
//!   rooms then fails on it. Its key list is walked like a Ruby `Array#each`
//!   that is modified while walking.
//! - `add_quickmatch_list` always registers the 3 vs 3 rule.
//! - The CPU room timers never create a room (`CPU_POP_TABLE` is all false and
//!   `RADDER_CPU_POP_ENABLE` is false).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use chrono::{NaiveDateTime, Timelike};
use serde_json::json;
use crate::db::sql::DbPool;
use unlight_protocol::r#match::{send, Request};
use unlight_protocol::Inbound;

use crate::db::achievement::{AchEvent, Achievements};
use crate::db::cache;
use crate::db::live_avatar::{ruby_index, LiveAvatar};
use crate::db::match_log::MatchLog;
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};
use crate::time;

const ROLE_ADMIN: i64 = 1;
const AI_PLAYER_ID: i64 = 1;
const PLAYER_MATCH: i64 = 0;
const ROOM_CAP: usize = 2;
const RULE_3VS3: i64 = 1;
const STAGE_GATE: i64 = 14;
const DSS_OK: i64 = 0;
const DSS_DOWN: i64 = 1;
const CRULE_FREE: i64 = 0;
const CRULE_HIGH: i64 = 2;
const CRULE_RADDER: i64 = 4;
const CRULE_COST_A: i64 = 5;
const CRULE_COST_B: i64 = 6;
const CRULE_EVENT: i64 = 10;
const DUEL_AP: [i64; 2] = [2, 5];
const FRIEND_DUEL_AP: [i64; 2] = [1, 3];
const RADDER_DUEL_AP: [i64; 2] = [1, 1];
const DUEL_CARDS_NUM: [i64; 2] = [1, 3];
const DUEL_OPTION_FREE: i64 = 0;
const DUEL_OPTION_FRIEND: i64 = 1;
const ERROR_AP_LACK: u32 = 1;
const ERROR_NO_CURRENT_DECK: u32 = 2;
const ERROR_NO_RULE_MATCH: u32 = 3;
const ERROR_DUEL_CREATE_ROOM: u32 = 25;
const ERROR_DUEL_JOIN_ROOM: u32 = 26;
const ERROR_DUEL_WRONG_ROOM: u32 = 50;
const ERROR_DUEL_ALREADY_START: u32 = 51;
const ERROR_DUEL_RADDER_ERROR: u32 = 53;
const EVENT_DUEL_3VS3_ACHIEVEMENT_ID: i64 = 1183;
const EVENT_DUEL_FRIEND_ACHIEVEMENT_ID: i64 = 264;
/// `DUEL_PENALTY` (locale constants): abort.
const DUEL_PENALTY_TYPE_AI: i64 = 0;
const DUEL_PENALTY: i64 = 1;
const DUEL_RADDER_LIST_CACHE_TIME: i64 = 60 * 60 * 8;
const CPU_MATCHING_TYPE_COST: i64 = 1;
const RADDER_DECK_COST_LIMEN: i64 = 5;
const RADDER_BP_LIMEN: i64 = 300;
const RADDER_WAITING_TIME: i64 = 3;
const RADDER_MATCH_USER_MIN: i64 = 10;
const GAME_CHECK_CONNECT_INTERVAL: u32 = 10;
const GAME_CHECK_CONNECT_TIME_INTERVAL: u64 = 180;
const EMPTY_INFO: &str = "-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1";

#[derive(Debug)]
pub enum Control {
    PushOut(crate::net::Ack),
    /// `check_connection_sec` reached this connection.
    /// `(time_now, ack)`: the timer goes on to the next entry once this one is done.
    CheckSec(chrono::DateTime<chrono::Utc>, tokio::sync::oneshot::Sender<()>),
    /// A frame (encrypted when it was sent) for this client.
    Send(Vec<u8>),
}

// ------------------------------------------------------------------ rooms

#[derive(Debug, Clone)]
struct AvatarSnap {
    /// nil for the `Avatar.new(:name => player.name)` of a player without avatars.
    id: Option<i64>,
    name: Option<String>,
    level: Option<i64>,
    point: Option<i64>,
    win: Option<i64>,
    lose: Option<i64>,
    draw: Option<i64>,
}

/// A `Player[id]` held by a room, with its memoized `current_avatar`.
#[derive(Debug, Clone)]
struct PlayerRef {
    id: i64,
    avatar: Option<Option<AvatarSnap>>,
}

#[derive(Debug, Clone)]
struct Room {
    id: String,
    /// The client's bytes as given (`force_encoding("UTF-8")` keeps invalid sequences).
    name: Vec<u8>,
    /// nil when `cs_create_room` came without it.
    stage: Option<i64>,
    /// nil only from a CpuRoomData row with a NULL rule.
    rule: Option<i64>,
    option: i64,
    level: i64,
    players: Vec<Option<PlayerRef>>,
    /// nil only from a CpuRoomData row with a NULL cpu_card_data_no.
    cpu_card_data_id: Option<i64>,
    dirty: bool,
    info_str: Vec<u8>,
    avatar_ids: Vec<Option<i64>>,
}

impl Room {
    fn is_cpu(&self) -> bool {
        // `@cpu_card_data_id != 0`: nil too.
        self.cpu_card_data_id != Some(0)
    }

    fn include_player(&self, pl_id: i64) -> anyhow::Result<bool> {
        let mut ret = false;
        for p in &self.players {
            let Some(p) = p else { anyhow::bail!("undefined method `id' for nil:NilClass") };
            if p.id == pl_id {
                ret = true;
            }
        }
        Ok(ret)
    }

    /// `delete_player`: true when the room is left empty.
    fn delete_player(&mut self, player_id: i64) -> anyhow::Result<bool> {
        let before = self.players.len();
        let mut kept = Vec::new();
        for p in self.players.drain(..) {
            let Some(pr) = &p else { anyhow::bail!("undefined method `id' for nil:NilClass") };
            if pr.id != player_id {
                kept.push(p);
            }
        }
        let removed = kept.len() != before;
        self.players = kept;
        let player_exist = if removed { false } else { self.players.iter().any(|p| p.is_some()) };
        if !player_exist {
            self.players.clear();
        }
        Ok(!player_exist)
    }
}

/// `OrderHash`: newest key first; `reject!` forgets only the last matching key.
#[derive(Debug, Default)]
struct OrderHash {
    keys: Vec<String>,
    map: HashMap<String, Room>,
}

impl OrderHash {
    fn insert(&mut self, k: String, v: Room) {
        if !self.keys.contains(&k) {
            self.keys.insert(0, k.clone());
        }
        self.map.insert(k, v);
    }

    fn len(&self) -> usize {
        self.map.len()
    }

    /// `reject! { room.player_array.size == 0 }`: the Hash when one was removed.
    fn reject_empty(&mut self) -> bool {
        let mut del: Option<String> = None;
        for k in &self.keys {
            if self.map.get(k).is_some_and(|r| r.players.is_empty()) {
                del = Some(k.clone());
            }
        }
        // `@keys.delete("")` when nothing matched removes nothing (no room id is empty).
        if let Some(d) = del {
            self.keys.retain(|k| *k != d);
        }
        let before = self.map.len();
        self.map.retain(|_, r| !r.players.is_empty());
        self.map.len() != before
    }
}

#[derive(Debug, Clone)]
struct ChannelRow {
    id: i64,
    rule: Option<i64>,
    max: i64,
    state: Option<i64>,
    count: Option<i64>,
    order: i64,
    watch_mode: Option<i64>,
    cpu_matching_type: Option<i64>,
    cpu_matching_condition: String,
    server_type: Option<i64>,
}

impl ChannelRow {
    fn is_radder(&self) -> bool {
        matches!(self.rule, Some(CRULE_HIGH | CRULE_RADDER | CRULE_COST_A | CRULE_COST_B))
    }

    fn congestion_rate(&self) -> anyhow::Result<i64> {
        // `count / max`: a nil count raises before the division.
        let count = self.count.ok_or_else(|| anyhow::anyhow!("undefined method `/' for nil:NilClass"))?;
        anyhow::ensure!(self.max != 0, "divided by 0");
        // Ruby Integer#/ floors.
        let (q, r) = (count / self.max, count % self.max);
        let q = if r != 0 && ((r < 0) != (self.max < 0)) { q - 1 } else { q };
        Ok(q * 100)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Started {
    No,
    Yes,
    With(i64),
}

#[derive(Debug, Clone)]
struct Waiting {
    /// `avatar.point` (nil stays nil).
    bp: Option<i64>,
    check_val: i64,
    rule: i64,
    started: Started,
    waiting_time: i64,
    time_limit: NaiveDateTime,
}

/// What other code sees of one logged-in connection (`@@online_list[pid]`).
/// Keyed by the player id the socket logged in as: its `@match`,
/// `@opponent_player` and `@match_log` stay with the socket when it later
/// negotiates as another player (`player`, `uid`, `server_type` follow `@player`).
struct ConnShared {
    /// `@player.id`.
    player: Option<i64>,
    tx: crate::net::ControlTx<Control>,
    /// The socket's crypt: a payload is encrypted when it is sent, with the key of then.
    crypt: unlight_protocol::Crypt,
    uid: i64,
    server_type: Option<i64>,
    /// `@match` (its room id, or the room it held after the room went away).
    match_room: Option<Room>,
    /// `@opponent_player` (a player id).
    opponent: Option<i64>,
    match_log: Option<i64>,
    /// `@player.current_avatar.refresh` done while the connection's avatar
    /// is not at hand: the reloaded row, applied before the connection next
    /// uses it.
    av_refresh: Option<Box<crate::db::live_avatar::Row>>,
    /// The `chara_card_decks` list `duel_deck` loaded on that refreshed avatar object.
    av_decks: Option<Vec<crate::db::live_avatar::DeckRow>>,
}

#[derive(Default)]
struct State {
    /// `server_channel`: looked up (and booted) once.
    channel: Option<ChannelRow>,
    channel_looked_up: bool,
    rooms: OrderHash,
    player_list: Vec<i64>,
    waiting: Vec<(i64, Waiting)>,
    /// Each socket's own state (its instance variables), by connection id.
    socks: HashMap<u64, ConnShared>,
    /// `@@online_list` as Match sees it (player id -> socket; a re-login on
    /// the same socket keeps the old id too), plus each socket's own key
    /// `-(conn id)`, which `@opponent_player` holds.
    conns: HashMap<i64, u64>,
    /// `MatchController`'s module-level `@match` used by the CPU quick match.
    cpu_match: Option<String>,
}

impl State {
    fn c(&self, k: i64) -> Option<&ConnShared> {
        self.conns.get(&k).and_then(|id| self.socks.get(id))
    }

    fn c_mut(&mut self, k: i64) -> Option<&mut ConnShared> {
        let id = *self.conns.get(&k)?;
        self.socks.get_mut(&id)
    }

    fn has(&self, k: i64) -> bool {
        self.c(k).is_some()
    }

    /// The socket's own key (what `@opponent_player` refers to).
    fn sock_key(&self, k: i64) -> Option<i64> {
        self.conns.get(&k).filter(|id| self.socks.contains_key(id)).map(|id| -(*id as i64))
    }
}

/// Payloads to deliver, by player id, after the state lock is released.
#[derive(Default)]
struct Out(Vec<(i64, Vec<u8>)>);

impl Out {
    fn to(&mut self, pid: i64, p: Vec<u8>) {
        self.0.push((pid, p));
    }
}

pub struct MatchServer {
    pool: DbPool,
    keys: ClientKeys,
    port: u16,
    online: OnlineList<Control>,
    st: tokio::sync::Mutex<State>,
}

#[derive(Default)]
pub struct MatchConn {
    session: Session,
    /// This socket's connection id once it has state in `State::socks`.
    sock: Option<u64>,
    avatar: Option<LiveAvatar>,
    /// `@last_connect = Time.now`: the wall clock (a clock change moves it, as in Ruby).
    last_connect: Option<chrono::DateTime<chrono::Utc>>,
}

async fn penalty(pool: &DbPool, uid: i64) -> anyhow::Result<bool> {
    Ok(cache::get(pool, &format!("penalty_id:{uid}")).await?.is_some_and(|v| v != json!(false)))
}

/// `@player.current_avatar` (the first avatar).
async fn current_avatar_id(pool: &DbPool, pid: i64) -> anyhow::Result<Option<i64>> {
    Ok(crate::db::sql::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1").bind(pid).fetch_optional(pool).await?)
}

async fn avatar_snap(pool: &DbPool, aid: i64) -> anyhow::Result<Option<AvatarSnap>> {
    let r: Option<(i64, crate::db::RawText, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>)> =
        crate::db::sql::query_as("SELECT id, name, level, point, win, lose, draw FROM avatars WHERE id = ?")
            .bind(aid)
            .fetch_optional(pool)
            .await?;
    Ok(r.map(|(id, name, level, point, win, lose, draw)| AvatarSnap { id: Some(id), name: name.0, level, point, win, lose, draw }))
}

/// `chara_card_decks[current_deck]` of a freshly read avatar.
async fn duel_deck_id(pool: &DbPool, aid: i64) -> anyhow::Result<Option<i64>> {
    let cd: Option<Option<i64>> = crate::db::sql::query_scalar("SELECT current_deck FROM avatars WHERE id = ?").bind(aid).fetch_optional(pool).await?;
    // `chara_card_decks[nil]` raises.
    let cd = match cd {
        Some(c) => c.ok_or_else(|| anyhow::anyhow!("no implicit conversion from nil to integer"))?,
        None => 0,
    };
    let decks: Vec<i64> =
        crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id = ? ORDER BY id").bind(aid).fetch_all(pool).await?;
    Ok(ruby_index(decks.len(), cd).map(|i| decks[i]))
}

/// `deck.cards.size` (inventories whose CharaCard exists).
async fn deck_cards_size(pool: &DbPool, deck: i64) -> anyhow::Result<i64> {
    let rows: Vec<(Option<i64>, Option<i64>)> =
        crate::db::sql::query_as("SELECT ci.position, ci.chara_card_id FROM card_inventories ci WHERE ci.chara_card_deck_id = ?")
            .bind(deck)
            .fetch_all(pool)
            .await?;
    if rows.len() > 1 && rows.iter().any(|r| r.0.is_none()) {
        anyhow::bail!("undefined method `positon=' for CardInventory");
    }
    let mut rows = rows;
    rows.sort_by_key(|r| r.0);
    // `CharaCard[i.chara_card_id]` of each inventory.
    let cards = crate::db::avatar::deck_cards_of(pool, rows.into_iter().map(|r| r.1).collect()).await?;
    Ok(cards.into_iter().flatten().count() as i64)
}

/// `chara_card_decks[current_deck].card_inventories` chara card ids, as `current_cards_ids`.
async fn current_cards_ids(pool: &DbPool, aid: i64) -> anyhow::Result<String> {
    let mut ret: Vec<String> = vec!["-1".into(); 3];
    if let Some(deck) = duel_deck_id(pool, aid).await? {
        let ids: Vec<Option<i64>> = crate::db::sql::query_scalar("SELECT chara_card_id FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY id")
            .bind(deck)
            .fetch_all(pool)
            .await?;
        for (i, c) in ids.into_iter().enumerate() {
            let v = c.map(|c| c.to_string()).unwrap_or_default();
            if i < ret.len() {
                ret[i] = v;
            } else {
                ret.push(v);
            }
        }
    }
    Ok(ret.join(","))
}

/// `CpuCardData#current_cards_ids`.
async fn cpu_current_cards_ids(pool: &DbPool, id: Option<i64>) -> anyhow::Result<String> {
    // `CpuCardData[nil]` is nil.
    let Some(id) = id else { anyhow::bail!("undefined method `current_cards_ids' for nil:NilClass") };
    // `CpuCardData[cpu_card_data_id]`
    let cc: Option<Option<String>> = crate::db::model_cache::col(pool, &crate::db::model_cache::CPU_CARD_DATA, id, "chara_card_id").await?;
    let Some(cc) = cc else { anyhow::bail!("undefined method `current_cards_ids' for nil:NilClass") };
    let Some(cc) = cc else { anyhow::bail!("undefined method `split' for nil:NilClass") };
    let mut ret: Vec<String> = vec!["-1".into(); 3];
    if !cc.is_empty() {
        // The raw split strings, not integers.
        let ids = crate::db::live_avatar::ruby_split(&cc, "+");
        for (i, s) in ids.iter().enumerate() {
            let v = s.to_string();
            if i < ret.len() {
                ret[i] = v;
            } else {
                ret.push(v);
            }
        }
    }
    Ok(ret.join(","))
}

fn ap_of(table: &[i64; 2], rule: i64) -> Option<i64> {
    ruby_index(2, rule).map(|i| table[i])
}

async fn player_role_ip(pool: &DbPool, pid: i64) -> anyhow::Result<Option<(Option<i64>, Option<String>)>> {
    Ok(crate::db::sql::query_as("SELECT role, last_ip FROM players WHERE id = ?").bind(pid).fetch_optional(pool).await?)
}

async fn player_ref(pool: &DbPool, pid: i64) -> anyhow::Result<Option<PlayerRef>> {
    Ok(player_role_ip(pool, pid).await?.map(|_| PlayerRef { id: pid, avatar: None }))
}

impl MatchServer {
    pub fn new(pool: DbPool, keys: ClientKeys, port: u16) -> Arc<Self> {
        Arc::new(Self { pool, keys, port, online: OnlineList::default(), st: tokio::sync::Mutex::new(State::default()) })
    }

    /// `MatchServer.setup` + the EventMachine timers of matching.rb.
    pub async fn setup(self: &Arc<Self>) -> anyhow::Result<()> {
        cache::ensure(&self.pool).await?;
        {
            let mut st = self.st.lock().await;
            self.server_channel(&mut st).await?;
            if st.channel.is_none() {
                tracing::error!("MatchServer: not regist Channel!!");
            }
        }
        let every = |secs: u64, f: fn(Arc<Self>) -> futures_box::BoxFuture| {
            let me = Arc::downgrade(self);
            tokio::spawn(async move {
                // EM::PeriodicTimer: the next run is `interval` after this one ends.
                let period = Duration::from_secs(secs);
                let timer = crate::net::Timer::new();
                loop {
                    timer.sleep(period).await;
                    let Some(s) = me.upgrade() else { break };
                    // A timer callback runs on the reactor like any other.
                    let _reactor = crate::net::timer_reactor(&timer).await;
                    f(s).await;
                }
            });
        };
        every(60, |s| {
            Box::pin(async move {
                if let Err(e) = crate::net::rescued(s.check_boot()).await {
                    tracing::error!("MatchServer [check_connection:] fatal error {e:#}");
                }
            })
        });
        every(60 / GAME_CHECK_CONNECT_INTERVAL as u64, |s| {
            Box::pin(async move {
                s.check_connection_sec().await;
            })
        });
        // The timer's `rescue => e` also catches an exception the deck cost raises
        // (an out-of-range combine param): it logs and runs again next time.
        every(5, |s| {
            Box::pin(async move {
                if let Err(e) = crate::net::rescued(s.radder_match_update()).await {
                    tracing::error!("MatchServer [check_connection:] fatal error {e:#}");
                }
            })
        });
        Ok(())
    }

    /// `server_channel`: `Channel.filter(host: SV_IP, port:)` booted on first use.
    /// `SV_IP` is "0.0.0.0" unless a deployment's optional `server_ip.rb`
    /// redefines it; `UNLIGHT_SV_IP` stands in for that file.
    async fn server_channel(&self, st: &mut State) -> anyhow::Result<()> {
        if st.channel.is_none() {
            let host = std::env::var("UNLIGHT_SV_IP").unwrap_or_else(|_| "0.0.0.0".into());
            let r: Option<(i64, Option<i64>, Option<i64>)> =
                crate::db::sql::query_as("SELECT id, count, state FROM channels WHERE host = ? AND port = ? ORDER BY id LIMIT 1")
                    .bind(host)
                    .bind(self.port as i64)
                    .fetch_optional(&self.pool)
                    .await?;
            if let Some((id, count, state)) = r {
                // boot: count = 0, state = DSS_OK; save_changes writes the changed
                // columns of the loaded row, and a write must hit the row.
                let mut set = Vec::new();
                if count != Some(0) {
                    set.push("count = 0");
                }
                if state != Some(DSS_OK) {
                    set.push("state = 0");
                }
                if !set.is_empty() {
                    let now = time::format(time::now());
                    let sql = format!("UPDATE channels SET {}, updated_at = ? WHERE id = ?", set.join(", "));
                    crate::db::require_one(
                        crate::db::sql::query(&sql).bind(&now).bind(id).execute(&self.pool).await?.rows_affected(),
                        "update",
                    )?;
                }
                st.channel = self.load_channel(id).await?;
            }
            st.channel_looked_up = true;
        }
        Ok(())
    }

    async fn load_channel(&self, id: i64) -> anyhow::Result<Option<ChannelRow>> {
        #[allow(clippy::type_complexity)]
        let r: Option<(i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<String>, Option<i64>)> =
            crate::db::sql::query_as(
                "SELECT id, rule, max, state, count, \"order\", watch_mode, cpu_matching_type, cpu_matching_condition, server_type \
                 FROM channels WHERE id = ?",
            )
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(r.map(|(id, rule, max, state, count, order, watch_mode, cmt, cmc, st)| ChannelRow {
            id,
            rule,
            max: max.unwrap_or(0),
            state,
            count,
            order: order.unwrap_or(0),
            watch_mode,
            cpu_matching_type: cmt,
            cpu_matching_condition: cmc.unwrap_or_default(),
            server_type: st,
        }))
    }

    /// `self.<col> = v; save_changes` on the channel object holding `was`: no write
    /// when unchanged, else a write that must hit the row.
    async fn save_channel(&self, id: i64, col: &str, was: Option<i64>, v: i64) -> anyhow::Result<()> {
        if was == Some(v) {
            return Ok(());
        }
        let now = time::format(time::now());
        crate::db::require_one(
            crate::db::sql::query(&format!("UPDATE channels SET {col} = ?, updated_at = ? WHERE id = ?"))
                .bind(v)
                .bind(now)
                .bind(id)
                .execute(&self.pool)
                .await?
                .rows_affected(),
            "update",
        )
    }

    /// The 60 s timer: `check_boot` then `update_login_count`.
    async fn check_boot(&self) -> anyhow::Result<()> {
        let mut st = self.st.lock().await;
        // `server_channel` retries the lookup (and boot) while it is nil.
        self.server_channel(&mut st).await?;
        if let Some(ch) = st.channel.clone() {
            let Some(ch) = self.load_channel(ch.id).await? else { anyhow::bail!("Record not found") };
            st.channel = Some(ch.clone());
            // before_channel
            let cs: Vec<(i64,)> =
                crate::db::sql::query_as("SELECT id FROM channels WHERE rule IS ? AND server_type IS ? ORDER BY \"order\"")
                    .bind(ch.rule)
                    .bind(ch.server_type)
                    .fetch_all(&self.pool)
                    .await?;
            let mut b = None;
            for (i, (id,)) in cs.iter().enumerate() {
                if *id == ch.id && i > 0 {
                    b = Some(cs[i - 1].0);
                }
            }
            if let Some(b) = b {
                if ch.rule != Some(0) {
                    let Some(b) = self.load_channel(b).await? else { anyhow::bail!("Record not found") };
                    if ch.state == Some(DSS_DOWN) {
                        if b.congestion_rate()? > 90 {
                            // boot(false)
                            self.save_channel(ch.id, "state", ch.state, DSS_OK).await?;
                        }
                    } else if b.congestion_rate()? < 70 && ch.congestion_rate()? < RADDER_MATCH_USER_MIN {
                        self.save_channel(ch.id, "state", ch.state, DSS_DOWN).await?;
                    }
                    st.channel = self.load_channel(ch.id).await?;
                }
            }
        }
        // update_login_count: `@@server_channel.update_count`.
        let n = st.player_list.len() as i64;
        let Some(ch) = st.channel.as_mut() else { anyhow::bail!("undefined method `update_count' for nil:NilClass") };
        let was = ch.count.replace(n);
        let (id, c) = (ch.id, n);
        self.save_channel(id, "count", was, c).await?;
        Ok(())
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
        tracing::info!("MatchServer: [Login Num] {}", self.online.len());
    }

    /// A reply of this socket's own handler: behind what is queued for it
    /// once it has a registered entry, written at once before that.
    fn send_own(st: &mut State, _conn: &MatchConn, ctx: &mut ConnCtx<Control>, p: Vec<u8>) {
        if st.socks.contains_key(&ctx.id) {
            let c = st.socks.get_mut(&ctx.id).unwrap();
            c.crypt = ctx.crypt().clone();
            let _ = c.tx.send(Control::Send(crate::net::encode_frame(&p, &c.crypt)));
        } else {
            ctx.send(p);
        }
    }

    fn deliver(&self, st: &State, out: Out, me: Option<(i64, &mut ConnCtx<Control>)>) {
        // EventMachine writes every `send_data` into the socket buffers in the
        // order the handlers run. Payloads for registered connections go through
        // their queues (the caller's too), so a reply never overtakes a message
        // another connection's handler queued for it earlier.
        let mut me = me;
        for (pid, p) in out.0 {
            if let Some(c) = st.c(pid) {
                let _ = c.tx.send(Control::Send(crate::net::encode_frame(&p, &c.crypt)));
            } else if let Some((_, ctx)) = me.as_mut().filter(|(id, _)| *id == pid) {
                ctx.send(p);
            }
        }
    }

    /// `room_info_str` of a room (recomputed when dirty).
    async fn room_info_str(&self, room: &mut Room) -> anyhow::Result<Vec<u8>> {
        if room.dirty {
            let mut ret: Vec<Vec<u8>> =
                vec![room.id.clone().into_bytes(), unlight_protocol::rawstr::encode(&room.name).into_bytes(), room.stage.map_or(Vec::new(), |v| v.to_string().into_bytes()), room.rule.map_or(Vec::new(), |v| v.to_string().into_bytes())];
            room.avatar_ids.clear();
            let full = room.players.len() == ROOM_CAP;
            let n_players = room.players.len();
            for i in 0..ROOM_CAP {
                let mut av = None;
                let mut pid = None;
                if let Some(Some(p)) = room.players.get_mut(i) {
                    pid = Some(p.id);
                    if p.avatar.is_none() {
                        let a = match current_avatar_id(&self.pool, p.id).await? {
                            Some(a) => avatar_snap(&self.pool, a).await?,
                            // `current_avatar` of a player without avatars: an unsaved
                            // Avatar.new with the player's name; Sequel 4 sets no column defaults, so the rest is nil.
                            None => {
                                let name: Option<Option<String>> = crate::db::sql::query_scalar("SELECT name FROM players WHERE id = ?")
                                    .bind(p.id)
                                    .fetch_optional(&self.pool)
                                    .await?;
                                name.map(|name| AvatarSnap {
                                    id: None,
                                    name,
                                    level: None,
                                    point: None,
                                    win: None,
                                    lose: None,
                                    draw: None,
                                })
                            }
                        };
                        p.avatar = Some(a);
                    }
                    av = p.avatar.clone().flatten();
                }
                match &av {
                    Some(a) => {
                        room.avatar_ids.push(a.id);
                        let s = |v: Option<i64>| v.map_or(String::new(), |v| v.to_string());
                        let Some(name) = a.name.clone() else { anyhow::bail!("undefined method `force_encoding' for nil:NilClass") };
                        ret.extend(
                            [s(a.id), name, s(a.level), s(a.point), s(a.win), s(a.lose), s(a.draw)].map(String::into_bytes),
                        );
                    }
                    None => {
                        room.avatar_ids.push(Some(-1));
                        ret.extend(std::iter::repeat(b"-1".to_vec()).take(7));
                    }
                }
                if i < n_players && full && pid.is_some() {
                    if pid == Some(AI_PLAYER_ID) {
                        ret.push(cpu_current_cards_ids(&self.pool, room.cpu_card_data_id).await?.into_bytes());
                    } else {
                        let Some(a) = av else { anyhow::bail!("undefined method `current_cards_ids' for nil:NilClass") };
                        let Some(aid) = a.id else {
                            // An unsaved avatar has no decks: `chara_card_decks[current_deck]` is nil.
                            anyhow::bail!("undefined method `cards_id' for nil:NilClass")
                        };
                        // current_cards_ids refreshes the memoized avatar.
                        let fresh = avatar_snap(&self.pool, aid).await?;
                        if let Some(Some(p)) = room.players.get_mut(i) {
                            p.avatar = Some(fresh);
                        }
                        ret.push(current_cards_ids(&self.pool, aid).await?.into_bytes());
                    }
                } else {
                    ret.push(b"-1,-1,-1".to_vec());
                }
            }
            room.info_str = ret.join(&b","[..]);
            room.dirty = false;
        }
        Ok(room.info_str.clone())
    }

    /// `Match.create_room` (never finds an older room of the player).
    #[allow(clippy::too_many_arguments)]
    async fn create_room(
        &self,
        st: &mut State,
        player_id: i64,
        name: &[u8],
        stage: Option<i64>,
        rule: Option<i64>,
        option: i64,
        level: i64,
        cpu_card_data_id: Option<i64>,
    ) -> anyhow::Result<String> {
        let seed = time::now().and_utc().timestamp() + crate::rule::rng::kernel_below(1024) as i64;
        let id = format!("{:x}", md5::compute(seed.to_string().as_bytes()))[..11].to_string();
        let room = Room {
            id: id.clone(),
            name: name.to_vec(),
            stage,
            rule,
            option,
            level,
            players: vec![player_ref(&self.pool, player_id).await?],
            cpu_card_data_id,
            dirty: true,
            info_str: Vec::new(),
            avatar_ids: Vec::new(),
        };
        st.rooms.insert(id.clone(), room);
        Ok(id)
    }

    /// `Match::room_join`: the room's player ids, or None.
    async fn room_join(&self, st: &mut State, room_id: &str, player_id: i64) -> anyhow::Result<Option<Vec<i64>>> {
        let pl = player_ref(&self.pool, player_id).await?;
        let Some(room) = st.rooms.map.get_mut(room_id) else { return Ok(None) };
        if room.players.len() < ROOM_CAP {
            room.dirty = true;
            room.players.push(pl);
            let mut ret = Vec::new();
            for p in &room.players {
                let Some(p) = p else { anyhow::bail!("undefined method `id' for nil:NilClass") };
                ret.push(p.id);
            }
            return Ok(Some(ret));
        }
        Ok(None)
    }

    /// `Match::exit_room`.
    fn exit_room(st: &mut State, player_id: i64) -> anyhow::Result<bool> {
        let mut ret = false;
        let mut i = 0;
        while i < st.rooms.keys.len() {
            let k = st.rooms.keys[i].clone();
            let Some(r) = st.rooms.map.get_mut(&k) else { anyhow::bail!("undefined method `delete_player' for nil:NilClass") };
            if r.delete_player(player_id)? {
                ret = st.rooms.reject_empty();
            }
            i += 1;
        }
        Ok(ret)
    }

    async fn broadcast_info(&self, st: &mut State, out: &mut Out, room_id: &str) -> anyhow::Result<Vec<u8>> {
        let mut room = match st.rooms.map.get(room_id) {
            Some(r) => r.clone(),
            None => anyhow::bail!("undefined method `room_info_str' for nil:NilClass"),
        };
        let info = self.room_info_str(&mut room).await?;
        st.rooms.map.insert(room_id.to_string(), room);
        for p in st.player_list.clone() {
            if st.has(p) {
                out.to(p, send::sc_matching_info_update(&info));
            }
        }
        Ok(info)
    }

    /// `@match.room_info_str` for a connection's own `@match` (which may have left the room list).
    async fn own_room_info(&self, st: &mut State, pid: i64) -> anyhow::Result<Vec<u8>> {
        let Some(mut room) = st.c(pid).and_then(|c| c.match_room.clone()) else {
            anyhow::bail!("undefined method `room_info_str' for nil:NilClass")
        };
        let live = st.rooms.map.get(&room.id).cloned();
        if let Some(l) = live {
            room = l;
        }
        let info = self.room_info_str(&mut room).await?;
        if st.rooms.map.contains_key(&room.id) {
            st.rooms.map.insert(room.id.clone(), room.clone());
        }
        if let Some(c) = st.c_mut(pid) {
            c.match_room = Some(room);
        }
        Ok(info)
    }

    fn set_match(st: &mut State, pid: i64, room_id: Option<&str>) {
        let room = room_id.and_then(|r| st.rooms.map.get(r).cloned());
        if let Some(c) = st.c_mut(pid) {
            c.match_room = room;
        }
    }

    /// `@player.id` of the socket keyed `pid`.
    fn me(st: &State, pid: i64) -> i64 {
        st.c(pid).and_then(|c| c.player).unwrap_or(pid)
    }

    /// `@player` of the socket keyed `pid`: a stale key whose socket
    /// lost its player (failed negotiation, or re-login then logout)
    /// has none.
    fn player_of(st: &State, pid: i64) -> Option<i64> {
        st.c(pid).and_then(|c| c.player)
    }

    /// This socket's own key, with `player`, `uid` and `server_type`
    /// brought up to its current `@player`.
    fn own_key(st: &mut State, conn: &MatchConn, ctx: &ConnCtx<Control>) -> Option<i64> {
        let c = st.socks.get_mut(&ctx.id)?;
        c.crypt = ctx.crypt().clone();
        c.player = conn.session.player.as_ref().map(|p| p.id);
        c.uid = conn.session.uid;
        if let Some(p) = conn.session.player.as_ref() {
            c.server_type = p.server_type;
        }
        let k = -(ctx.id as i64);
        st.conns.insert(k, ctx.id);
        Some(k)
    }

    /// This socket's own key; its state starts empty (`@match` and
    /// `@opponent_player` nil).
    fn ensure_key(st: &mut State, conn: &mut MatchConn, ctx: &ConnCtx<Control>) -> i64 {
        conn.sock = Some(ctx.id);
        if let Some(k) = Self::own_key(st, conn, ctx) {
            return k;
        }
        st.socks.insert(
            ctx.id,
            ConnShared {
                player: None,
                tx: ctx.control_sender(),
                crypt: ctx.crypt().clone(),
                uid: 0,
                server_type: None,
                match_room: None,
                opponent: None,
                match_log: None,
                av_refresh: None,
                av_decks: None,
            },
        );
        Self::own_key(st, conn, ctx).unwrap()
    }

    fn match_id(st: &State, pid: i64) -> Option<String> {
        st.c(pid).and_then(|c| c.match_room.as_ref().map(|r| r.id.clone()))
    }

    /// `cs_room_exit` of connection `pid`.
    fn room_exit<'a>(&'a self, st: &'a mut State, out: &'a mut Out, pid: i64) -> futures_box::BoxFutureR<'a> {
        Box::pin(async move {
            let me = st.c(pid).and_then(|c| c.player);
            if let Some(me) = me.filter(|_| st.channel.is_some()) {
                if !Self::exit_room(st, me)? {
                    if let Some(c) = st.c_mut(pid) {
                        c.match_room = None;
                        c.match_log = None;
                    }
                    return Ok(());
                }
                let Some(mid) = Self::match_id(st, pid) else { anyhow::bail!("undefined method `id' for nil:NilClass") };
                MatchLog::delete_cache(&self.pool, &mid).await?;
                for p in st.player_list.clone() {
                    // `online_list[p]`: a player logging out has already left it.
                    if st.has(p) && self.online.get(p).is_some() {
                        out.to(p, send::sc_delete_room_id(&mid));
                    }
                }
                out.to(pid, send::sc_room_exit_success());
                let opp = st.c(pid).and_then(|c| c.opponent);
                if let Some(o) = opp {
                    if let Some(oc) = st.c_mut(o) {
                        oc.opponent = None;
                    }
                    self.room_exit(st, out, o).await?;
                    if let Some(c) = st.c_mut(pid) {
                        c.opponent = None;
                    }
                }
            }
            if let Some(c) = st.c_mut(pid) {
                c.match_room = None;
                c.match_log = None;
            }
            Ok(())
        })
    }

    fn channel(st: &State) -> anyhow::Result<ChannelRow> {
        st.channel.clone().ok_or_else(|| anyhow::anyhow!("undefined method for nil:NilClass (server_channel)"))
    }

    async fn conn_avatar(&self, pid: i64) -> anyhow::Result<i64> {
        current_avatar_id(&self.pool, pid).await?.ok_or_else(|| anyhow::anyhow!("undefined method for nil:NilClass (current_avatar)"))
    }

    /// `@player.current_avatar.refresh` (also the first line of `duel_deck`):
    /// reloads the row and drops the avatar's cached associations.
    async fn refresh_avatar(&self, st: &mut State, pid: i64, aid: i64) -> anyhow::Result<crate::db::live_avatar::Row> {
        let r = LiveAvatar::refreshed_row(&self.pool, aid).await?;
        if let Some(c) = st.c_mut(pid) {
            c.av_refresh = Some(Box::new(r.clone()));
            c.av_decks = None;
        }
        Ok(r)
    }

    /// `@player.current_avatar.duel_deck`: `refresh`, then `chara_card_decks[current_deck]`,
    /// which loads the deck list onto that avatar object.
    async fn duel_deck(&self, st: &mut State, pid: i64, aid: i64) -> anyhow::Result<Option<i64>> {
        self.refresh_avatar(st, pid, aid).await?;
        let list: Vec<crate::db::live_avatar::DeckRow> =
            crate::db::sql::query_as("SELECT id, name, level, exp, status FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
                .bind(aid)
                .fetch_all(&self.pool)
                .await?;
        let d = duel_deck_id(&self.pool, aid).await?;
        if let Some(c) = st.c_mut(pid) {
            c.av_decks = Some(list);
        }
        Ok(d)
    }

    /// Applies a refresh done by `refresh_avatar` to the connection's avatar.
    async fn take_avatar_refresh(&self, conn: &mut MatchConn, cid: u64) {
        // The refresh lands on the socket's entry; `@player.current_avatar`
        // is the socket's `@avatar` only while it is the same avatar.
        let (r, decks) = match self.st.lock().await.socks.get_mut(&cid) {
            Some(c) => (c.av_refresh.take(), c.av_decks.take()),
            None => (None, None),
        };
        let r = r.filter(|r| conn.avatar.as_ref().is_some_and(|av| av.row.id == r.id));
        if let (Some(r), Some(av)) = (r, conn.avatar.as_mut()) {
            av.apply_refresh(*r);
            if decks.is_some() {
                av.decks = decks;
            }
        }
    }

    /// `duel_check_energy(ap)`.
    async fn duel_check_energy(&self, st: &mut State, pid: i64, aid: i64, ap: Option<i64>) -> anyhow::Result<bool> {
        let Some(ap) = ap else { return Ok(false) };
        let r = self.refresh_avatar(st, pid, aid).await?;
        Ok(r.free_duel_count.unwrap_or(0) > 0 || r.energy.unwrap_or(0) >= ap)
    }

    /// The shared deck checks: Some(error) to send.
    async fn deck_error(&self, st: &mut State, pid: i64, aid: i64) -> anyhow::Result<Option<u32>> {
        match self.duel_deck(st, pid, aid).await? {
            None => Ok(Some(ERROR_NO_CURRENT_DECK)),
            Some(d) if deck_cards_size(&self.pool, d).await? < 1 => Ok(Some(ERROR_NO_CURRENT_DECK)),
            _ => Ok(None),
        }
    }

    async fn duel_cards_size(&self, st: &mut State, pid: i64, aid: i64) -> anyhow::Result<i64> {
        match self.duel_deck(st, pid, aid).await? {
            Some(d) => deck_cards_size(&self.pool, d).await,
            None => anyhow::bail!("undefined method `cards' for nil:NilClass"),
        }
    }

    async fn ach_check(&self, aid: i64, ids: Vec<i64>) -> anyhow::Result<()> {
        let mut a = Achievements::new(&self.pool, aid).await?;
        a.no_event = true;
        a.achievement_check(Some(ids), None, 0, true, false).await?;
        Ok(())
    }

    // ------------------------------------------------------------ commands

    async fn cs_add_quickmatch_list(&self, st: &mut State, out: &mut Out, pid: i64, uid: i64, rule: Option<i64>) -> anyhow::Result<()> {
        if penalty(&self.pool, uid).await? {
            out.to(pid, send::sc_error_no(ERROR_DUEL_CREATE_ROOM));
            return Ok(());
        }
        let me = Self::me(st, pid);
        let aid = self.conn_avatar(me).await?;
        if let Some(e) = self.deck_error(st, pid, aid).await? {
            out.to(pid, send::sc_error_no(e));
            return Ok(());
        }
        // `RADDER_DUEL_AP[nil]` raises.
        let Some(rule) = rule else { anyhow::bail!("no implicit conversion from nil to integer") };
        let need_ap = ap_of(&RADDER_DUEL_AP, rule);
        if need_ap.is_none() {
            out.to(pid, send::sc_error_no(ERROR_NO_RULE_MATCH));
            return Ok(());
        }
        if !self.duel_check_energy(st, pid, aid, need_ap).await? {
            out.to(pid, send::sc_error_no(ERROR_AP_LACK));
            return Ok(());
        }
        let ch = Self::channel(st)?;
        if !(self.duel_cards_size(st, pid, aid).await? == DUEL_CARDS_NUM[RULE_3VS3 as usize] || !ch.is_radder()) {
            out.to(pid, send::sc_error_no(ERROR_NO_RULE_MATCH));
            return Ok(());
        }
        // add_quickmatch_list (rule = RULE_3VS3)
        if let Some(i) = st.waiting.iter().position(|(k, _)| *k == me) {
            tracing::info!("<UID:{uid}>MatchServer: [cs_add_quickmatch_list] already add list player:{me}");
            st.waiting.remove(i);
            out.to(pid, send::sc_quickmatch_cancel());
            return Ok(());
        }
        let deck = duel_deck_id(&self.pool, aid).await?.ok_or_else(|| anyhow::anyhow!("undefined method `current_cost' for nil"))?;
        let check_val = crate::db::avatar::deck_current_cost(&self.pool, aid, deck).await?;
        let bp: Option<i64> = crate::db::sql::query_scalar("SELECT point FROM avatars WHERE id = ?").bind(aid).fetch_one(&self.pool).await?;
        // `MATCHING_TIME_LIMIT[rand(MATCHING_TIME_LIMIT.size)]` over (60..120).to_a.
        let limit = 60 + crate::rule::rng::kernel_below(61) as i64;
        st.waiting.push((
            me,
            Waiting {
                bp,
                check_val,
                rule: RULE_3VS3,
                started: Started::No,
                waiting_time: RADDER_WAITING_TIME,
                time_limit: time::now() + chrono::Duration::seconds(limit),
            },
        ));
        let _ = ERROR_DUEL_RADDER_ERROR;
        out.to(pid, send::sc_quickmatch_regist_ok());
        Ok(())
    }

    async fn cs_create_room(
        &self,
        st: &mut State,
        out: &mut Out,
        pid: i64,
        uid: i64,
        name: &[u8],
        (stage, rule, option, level): (Option<i64>, Option<i64>, Option<i64>, i64),
    ) -> anyhow::Result<()> {
        let ch = Self::channel(st)?;
        if ch.is_radder() {
            return Ok(());
        }
        if penalty(&self.pool, uid).await? && DUEL_PENALTY == DUEL_PENALTY_TYPE_AI {
            out.to(pid, send::sc_error_no(ERROR_DUEL_CREATE_ROOM));
            return Ok(());
        }
        let aid = self.conn_avatar(Self::me(st, pid)).await?;
        if let Some(e) = self.deck_error(st, pid, aid).await? {
            out.to(pid, send::sc_error_no(e));
            return Ok(());
        }
        // `DUEL_AP[nil]` raises; a nil option is not DUEL_OPTION_FREE.
        let Some(rule) = rule else { anyhow::bail!("no implicit conversion from nil to integer") };
        let need_ap = if option == Some(DUEL_OPTION_FREE) { ap_of(&DUEL_AP, rule) } else { ap_of(&FRIEND_DUEL_AP, rule) };
        if need_ap.is_none() {
            out.to(pid, send::sc_error_no(ERROR_NO_RULE_MATCH));
            return Ok(());
        }
        if !self.duel_check_energy(st, pid, aid, need_ap).await? {
            out.to(pid, send::sc_error_no(ERROR_AP_LACK));
            return Ok(());
        }
        let cards_num = ruby_index(2, rule).map(|i| DUEL_CARDS_NUM[i]);
        if Some(self.duel_cards_size(st, pid, aid).await?) != cards_num {
            out.to(pid, send::sc_error_no(ERROR_NO_RULE_MATCH));
            return Ok(());
        }
        if Self::match_id(st, pid).is_none() {
            // Match#option is never read.
            let id = self.create_room(st, Self::me(st, pid), name, stage, Some(rule), option.unwrap_or(0), level, Some(PLAYER_MATCH)).await?;
            Self::set_match(st, pid, Some(&id));
            out.to(pid, send::sc_create_room_id(&id));
            let info = self.broadcast_info(st, out, &id).await?;
            Self::set_match(st, pid, Some(&id));
            tracing::info!("<UID:{uid}>GameServer: [create_room] id:{}", String::from_utf8_lossy(&info));
        }
        Ok(())
    }

    /// `normal_join` / `cpu_join` / `cpu_quickmatch_join` share these checks; None when they pass.
    async fn join_checks(&self, st: &mut State, out: &mut Out, pid: i64, need_ap: Option<i64>, rule: i64) -> anyhow::Result<bool> {
        let aid = self.conn_avatar(Self::me(st, pid)).await?;
        if let Some(e) = self.deck_error(st, pid, aid).await? {
            out.to(pid, send::sc_error_no(e));
            Self::set_match(st, pid, None);
            return Ok(false);
        }
        if !self.duel_check_energy(st, pid, aid, need_ap).await? {
            out.to(pid, send::sc_error_no(ERROR_AP_LACK));
            Self::set_match(st, pid, None);
            return Ok(false);
        }
        let cards_num = ruby_index(2, rule).map(|i| DUEL_CARDS_NUM[i]);
        if Some(self.duel_cards_size(st, pid, aid).await?) != cards_num {
            out.to(pid, send::sc_error_no(ERROR_NO_RULE_MATCH));
            Self::set_match(st, pid, None);
            return Ok(false);
        }
        Ok(true)
    }

    async fn join_option(&self, st: &State, pid: i64) -> anyhow::Result<(i64, Option<i64>)> {
        let room = st.c(pid).and_then(|c| c.match_room.clone()).ok_or_else(|| anyhow::anyhow!("no @match"))?;
        let Some(Some(host)) = room.players.first() else { anyhow::bail!("undefined method `id' for nil:NilClass") };
        let stp = st.c(pid).and_then(|c| c.server_type);
        let friend = crate::db::social::is_friend(&self.pool, Self::me(st, pid), Some(host.id), stp).await?;
        Ok((if friend { DUEL_OPTION_FRIEND } else { DUEL_OPTION_FREE }, room.rule))
    }

    async fn create_match_log(&self, st: &mut State, pid: i64, get_bp: i64) -> anyhow::Result<()> {
        let ch = Self::channel(st)?;
        let room = st.c(pid).and_then(|c| c.match_room.clone()).ok_or_else(|| anyhow::anyhow!("no @match"))?;
        let ml = MatchLog::create_room(
            &self.pool,
            ch.id,
            &room.name,
            room.stage,
            &room.avatar_ids,
            room.rule,
            &room.id,
            room.cpu_card_data_id,
            ch.server_type,
            ch.watch_mode,
            get_bp,
            ch.rule,
        )
        .await?;
        if let Some(c) = st.c_mut(pid) {
            c.match_log = Some(ml);
        }
        Ok(())
    }

    async fn normal_join(&self, st: &mut State, out: &mut Out, pid: i64, uid: i64, room_id: &str) -> anyhow::Result<()> {
        if penalty(&self.pool, uid).await? {
            out.to(pid, send::sc_error_no(ERROR_DUEL_JOIN_ROOM));
            Self::set_match(st, pid, None);
            return Ok(());
        }
        let aid = self.conn_avatar(Self::me(st, pid)).await?;
        if let Some(e) = self.deck_error(st, pid, aid).await? {
            out.to(pid, send::sc_error_no(e));
            Self::set_match(st, pid, None);
            return Ok(());
        }
        let (option, rule) = self.join_option(st, pid).await?;
        // `DUEL_AP[nil]`
        let Some(rule) = rule else { anyhow::bail!("no implicit conversion from nil to integer") };
        let need_ap = if option == DUEL_OPTION_FREE { ap_of(&DUEL_AP, rule) } else { ap_of(&FRIEND_DUEL_AP, rule) };
        if !self.join_checks(st, out, pid, need_ap, rule).await? {
            return Ok(());
        }
        let ok = self.room_join(st, room_id, Self::me(st, pid)).await?;
        match ok {
            Some(ok) => {
                let o = ok.first().and_then(|o| st.sock_key(*o));
                st.c_mut(pid).unwrap().opponent = o;
                tracing::info!("<UID:{uid}>GameServer: [room_join] join ok. room_id:{room_id} player_id:{}", Self::me(st, pid));
                Self::set_match(st, pid, Some(room_id));
                self.broadcast_info(st, out, room_id).await?;
                Self::set_match(st, pid, Some(room_id));
                if ok.len() >= ROOM_CAP {
                    let host = ok[0];
                    if st.has(host) {
                        let (hk, pk) = (st.sock_key(host), st.sock_key(pid));
                        st.c_mut(pid).unwrap().opponent = hk;
                        st.c_mut(host).unwrap().opponent = pk;
                        self.create_match_log(st, pid, 0).await?;
                        let room = st.c(pid).unwrap().match_room.clone().unwrap();
                        out.to(host, send::sc_match_join_ok(&room.id));
                        if room.rule == Some(RULE_3VS3) {
                            for a in room.avatar_ids.iter().take(2) {
                                self.ach_check(a.unwrap_or(-1), vec![EVENT_DUEL_3VS3_ACHIEVEMENT_ID]).await?;
                            }
                        }
                        if option == DUEL_OPTION_FRIEND {
                            for a in room.avatar_ids.iter().take(2) {
                                let Some(rule) = room.rule else { anyhow::bail!("nil can't be coerced into Integer") };
                                self.ach_check(a.unwrap_or(-1), vec![EVENT_DUEL_FRIEND_ACHIEVEMENT_ID + rule]).await?;
                            }
                        }
                    } else {
                        out.to(pid, send::sc_error_no(ERROR_DUEL_ALREADY_START));
                        Self::set_match(st, pid, None);
                    }
                } else {
                    out.to(pid, send::sc_error_no(ERROR_DUEL_ALREADY_START));
                    Self::set_match(st, pid, None);
                }
            }
            None => {
                out.to(pid, send::sc_error_no(ERROR_DUEL_ALREADY_START));
                Self::set_match(st, pid, None);
            }
        }
        Ok(())
    }

    async fn cpu_join(&self, st: &mut State, out: &mut Out, pid: i64, uid: i64, room_id: &str) -> anyhow::Result<()> {
        if penalty(&self.pool, uid).await? {
            out.to(pid, send::sc_error_no(ERROR_DUEL_CREATE_ROOM));
            return Ok(());
        }
        let aid = self.conn_avatar(Self::me(st, pid)).await?;
        if let Some(e) = self.deck_error(st, pid, aid).await? {
            out.to(pid, send::sc_error_no(e));
            Self::set_match(st, pid, None);
            return Ok(());
        }
        let (option, rule) = self.join_option(st, pid).await?;
        // `DUEL_AP[nil]`
        let Some(rule) = rule else { anyhow::bail!("no implicit conversion from nil to integer") };
        let need_ap = if option == DUEL_OPTION_FREE { ap_of(&DUEL_AP, rule) } else { ap_of(&FRIEND_DUEL_AP, rule) };
        if !self.join_checks(st, out, pid, need_ap, rule).await? {
            return Ok(());
        }
        if self.room_join(st, room_id, Self::me(st, pid)).await?.is_some() {
            Self::set_match(st, pid, Some(room_id));
            self.broadcast_info(st, out, room_id).await?;
            Self::set_match(st, pid, Some(room_id));
            self.create_match_log(st, pid, 0).await?;
            out.to(pid, send::sc_match_join_ok(room_id));
            tracing::info!("<UID:{uid}>GameServer: [room_join] join ok. room_id:{room_id} player_id:{}", Self::me(st, pid));
        }
        Ok(())
    }

    /// `cpu_quickmatch_join`: true on success.
    async fn cpu_quickmatch_join(&self, st: &mut State, out: &mut Out, pid: i64, room_id: &str) -> anyhow::Result<bool> {
        let has_player = Self::player_of(st, pid).is_some();
        if has_player {
            Self::set_match(st, pid, Some(room_id));
        }
        let uid = st.c(pid).map(|c| c.uid).unwrap_or(pid);
        if penalty(&self.pool, uid).await? {
            out.to(pid, send::sc_error_no(ERROR_DUEL_CREATE_ROOM));
        }
        if !has_player {
            anyhow::bail!("undefined method `current_avatar' for nil:NilClass");
        }
        let rule = st.c(pid).unwrap().match_room.as_ref().map(|r| r.rule).ok_or_else(|| anyhow::anyhow!("no @match"))?;
        // `RADDER_DUEL_AP[nil]` raises after the deck checks.
        let Some(rule) = rule else {
            let aid = self.conn_avatar(Self::me(st, pid)).await?;
            if let Some(e) = self.deck_error(st, pid, aid).await? {
                out.to(pid, send::sc_error_no(e));
                Self::set_match(st, pid, None);
                return Ok(false);
            }
            anyhow::bail!("no implicit conversion from nil to integer")
        };
        if !self.join_checks(st, out, pid, ap_of(&RADDER_DUEL_AP, rule), rule).await? {
            return Ok(false);
        }
        if self.room_join(st, room_id, Self::me(st, pid)).await?.is_some() {
            Self::set_match(st, pid, Some(room_id));
            self.broadcast_info(st, out, room_id).await?;
            Self::set_match(st, pid, Some(room_id));
            self.create_match_log(st, pid, 0).await?;
            out.to(pid, send::sc_quickmatch_join_ok(room_id));
            out.to(pid, send::sc_match_join_ok(room_id));
            tracing::info!("<UID:{uid}>GameServer: [room_join] join ok. room_id:{room_id} player_id:{}", Self::me(st, pid));
            return Ok(true);
        }
        Ok(false)
    }

    /// `create_quickmatch_room(rule)`: the room id.
    async fn create_quickmatch_room(&self, st: &mut State, out: &mut Out, pid: i64, rule: i64) -> anyhow::Result<Option<String>> {
        let ch = Self::channel(st)?;
        if Self::match_id(st, pid).is_none() && ch.is_radder() {
            if Self::player_of(st, pid).is_none() {
                anyhow::bail!("undefined method `id' for nil:NilClass");
            }
            let stage = crate::rule::rng::kernel_below(STAGE_GATE as u64) as i64;
            let id = self.create_room(st, Self::me(st, pid), b"QuickMatch", Some(stage), Some(rule), 0, 0, Some(PLAYER_MATCH)).await?;
            Self::set_match(st, pid, Some(&id));
            out.to(pid, send::sc_create_room_id(&id));
            self.own_room_info(st, pid).await?;
            return Ok(Some(id));
        }
        Ok(None)
    }

    /// `join_quickmatch_room(room_id)`.
    async fn join_quickmatch_room(&self, st: &mut State, out: &mut Out, pid: i64, room_id: &str) -> anyhow::Result<bool> {
        let has_player = Self::player_of(st, pid).is_some();
        if has_player {
            Self::set_match(st, pid, Some(room_id));
        }
        if Self::match_id(st, pid).is_none() {
            Self::set_match(st, pid, None);
            return Ok(false);
        }
        let mut ret = false;
        let joined = match has_player {
            true => self.room_join(st, room_id, Self::me(st, pid)).await?,
            false => None,
        };
        match joined {
            Some(ok) => {
                let o = ok.first().and_then(|o| st.sock_key(*o));
                st.c_mut(pid).unwrap().opponent = o;
                Self::set_match(st, pid, Some(room_id));
                self.broadcast_info(st, out, room_id).await?;
                Self::set_match(st, pid, Some(room_id));
                if ok.len() == ROOM_CAP {
                    let host = ok[0];
                    if st.has(host) {
                        let (hk, pk) = (st.sock_key(host), st.sock_key(pid));
                        st.c_mut(pid).unwrap().opponent = hk;
                        st.c_mut(host).unwrap().opponent = pk;
                        self.create_match_log(st, pid, 1).await?;
                        out.to(pid, send::sc_quickmatch_join_ok(room_id));
                        out.to(host, send::sc_match_join_ok(room_id));
                        let room = st.c(pid).unwrap().match_room.clone().unwrap();
                        for a in room.avatar_ids.iter().take(2) {
                            self.ach_check(a.unwrap_or(-1), vec![EVENT_DUEL_3VS3_ACHIEVEMENT_ID]).await?;
                        }
                        ret = true;
                    } else {
                        out.to(pid, send::sc_error_no(ERROR_DUEL_ALREADY_START));
                        Self::set_match(st, pid, None);
                    }
                } else {
                    out.to(pid, send::sc_error_no(ERROR_DUEL_ALREADY_START));
                    Self::set_match(st, pid, None);
                }
            }
            None => {
                out.to(pid, send::sc_error_no(ERROR_DUEL_ALREADY_START));
                Self::set_match(st, pid, None);
            }
        }
        Ok(ret)
    }

    // ------------------------------------------------------------ quick match

    /// `radder_match_update` (every 5 s).
    async fn radder_match_update(&self) -> anyhow::Result<()> {
        let mut st = self.st.lock().await;
        self.server_channel(&mut st).await?;
        let mut out = Out::default();
        let r = self.radder_match_update_in(&mut st, &mut out).await;
        self.deliver(&st, out, None);
        r
    }

    async fn radder_match_update_in(&self, st: &mut State, out: &mut Out) -> anyhow::Result<()> {
        let ch = Self::channel(st)?;
        if ch.cpu_matching_type == Some(0) {
            if st.waiting.len() < 2 {
                return Ok(());
            }
        } else if st.waiting.is_empty() {
            return Ok(());
        }
        self.radder_matching_check(st, out).await?;
        self.radder_matching_start(st, out).await
    }

    fn waiting_mut(st: &mut State, k: i64) -> Option<&mut Waiting> {
        st.waiting.iter_mut().find(|(p, _)| *p == k).map(|(_, w)| w)
    }

    async fn radder_matching_check(&self, st: &mut State, out: &mut Out) -> anyhow::Result<()> {
        let mut tmp: Vec<(i64, Waiting)> = st.waiting.clone();
        // `nil <=> Integer` is nil: Array#sort raises when a nil and an
        // Integer bp meet (any sort of a mixed list compares such a pair).
        if tmp.iter().any(|w| w.1.bp.is_none()) && tmp.iter().any(|w| w.1.bp.is_some()) {
            anyhow::bail!("comparison of Array with Array failed");
        }
        tmp.sort_by(|a, b| if a.1.bp == b.1.bp { a.1.check_val.cmp(&b.1.check_val) } else { a.1.bp.cmp(&b.1.bp) });
        let limen = RADDER_DECK_COST_LIMEN;
        let ch = Self::channel(st)?;
        for i in 0..tmp.len() {
            let k = tmp[i].0;
            let Some(w) = Self::waiting_mut(st, k) else { anyhow::bail!("undefined method `[]' for nil:NilClass") };
            w.waiting_time -= 1;
            if !(w.started != Started::No || w.waiting_time > 0) {
                for ii in 0..(tmp.len() - 1 - i) {
                    let a = k;
                    let b = tmp[ii + i + 1].0;
                    let pa = player_role_ip(&self.pool, a).await?;
                    let pb = player_role_ip(&self.pool, b).await?;
                    let c1 = cache::get(&self.pool, &format!("quickmatch_pair:{a},{b}")).await?.is_some_and(|v| v != json!(false));
                    let c2 = cache::get(&self.pool, &format!("quickmatch_pair:{b},{a}")).await?.is_some_and(|v| v != json!(false));
                    let a_p = st.waiting.iter().find(|(p, _)| *p == a).map(|(_, w)| w.clone());
                    let b_p = st.waiting.iter().find(|(p, _)| *p == b).map(|(_, w)| w.clone());
                    let role = |p: &Option<(Option<i64>, Option<String>)>| -> anyhow::Result<Option<i64>> {
                        match p {
                            Some((r, _)) => Ok(*r),
                            None => anyhow::bail!("undefined method `role' for nil:NilClass"),
                        }
                    };
                    let cond = (a_p.is_some() && b_p.is_some() && !(c1 || c2)) || role(&pa)? == Some(ROLE_ADMIN) || role(&pb)? == Some(ROLE_ADMIN);
                    if cond {
                        let (Some(ap), Some(bp)) = (a_p, b_p) else { anyhow::bail!("undefined method `[]' for nil:NilClass") };
                        let diff = match (ap.bp, bp.bp) {
                            (Some(x), Some(y)) => x - y,
                            (None, _) => anyhow::bail!("undefined method `-' for nil:NilClass"),
                            (Some(_), None) => anyhow::bail!("nil can't be coerced into Integer"),
                        };
                        if diff.abs() <= RADDER_BP_LIMEN && (ap.check_val - bp.check_val).abs() <= limen {
                            if ap.started == Started::No && bp.started == Started::No {
                                Self::waiting_mut(st, a).unwrap().started = Started::With(b);
                                Self::waiting_mut(st, b).unwrap().started = Started::With(a);
                            }
                            break;
                        }
                    }
                }
                if ch.is_radder() && ch.cpu_matching_type != Some(0) && tmp[i].1.time_limit < time::now() {
                    if let Some(w) = Self::waiting_mut(st, k) {
                        if w.started == Started::No {
                            w.started = Started::With(AI_PLAYER_ID);
                        }
                    }
                }
            }
        }
        self.cpu_radder_matching_start(st, out).await
    }

    async fn radder_matching_start(&self, st: &mut State, out: &mut Out) -> anyhow::Result<()> {
        let keys: Vec<i64> = st.waiting.iter().map(|(k, _)| *k).collect();
        let mut del: Vec<i64> = Vec::new();
        for k in keys {
            // `tmp_list` shares the values with the list.
            let Some(v) = st.waiting.iter().find(|(p, _)| *p == k).map(|(_, w)| w.clone()) else { continue };
            let Started::With(other) = v.started else { continue };
            let mut room_id = None;
            let mut success = false;
            if st.has(k) {
                room_id = self.create_quickmatch_room(st, out, k, v.rule).await?;
            }
            if st.has(other) {
                if let Some(r) = &room_id {
                    success = self.join_quickmatch_room(st, out, other, r).await?;
                }
            }
            del.push(other);
            del.push(k);
            if success {
                cache::set(&self.pool, &format!("quickmatch_pair:{k},{other}"), &json!(true), DUEL_RADDER_LIST_CACHE_TIME).await?;
            } else if room_id.is_some() && st.has(k) {
                self.room_exit(st, out, k).await?;
            }
            if let Some(w) = Self::waiting_mut(st, other) {
                w.started = Started::Yes;
            }
            if let Some(w) = Self::waiting_mut(st, k) {
                w.started = Started::Yes;
            }
        }
        for d in del {
            st.waiting.retain(|(p, _)| *p != d);
        }
        Ok(())
    }

    async fn cpu_radder_matching_start(&self, st: &mut State, out: &mut Out) -> anyhow::Result<()> {
        let ch = Self::channel(st)?;
        let keys: Vec<i64> = st.waiting.iter().map(|(k, _)| *k).collect();
        let mut del = Vec::new();
        for k in keys {
            // `channel.cpu_matching_type? != 0 || rand(RADDER_CPU_CREATE_RAND) == 0` (rand(1) is always 0).
            let Some(v) = st.waiting.iter().find(|(p, _)| *p == k).map(|(_, w)| w.clone()) else { continue };
            let mut success = false;
            if v.started == Started::With(AI_PLAYER_ID) {
                let room = self.get_cpu_room(&ch, k).await?;
                let (level, name, rule, cpu) = room;
                let id = self.create_room(st, AI_PLAYER_ID, format!("R{} {name}", level.map_or(String::new(), |l| l.to_string())).as_bytes(), Some(0), rule, 0, 0, cpu).await?;
                st.cpu_match = Some(id.clone());
                if st.has(k) {
                    success = self.cpu_quickmatch_join(st, out, k, &id).await?;
                } else {
                    anyhow::bail!("undefined method `cpu_quickmatch_join' for nil:NilClass");
                }
                let mut room = st.rooms.map.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("no room"))?;
                let info = self.room_info_str(&mut room).await?;
                st.rooms.map.insert(id.clone(), room);
                for p in st.player_list.clone() {
                    if st.has(p) {
                        out.to(p, send::sc_matching_info_update(&info));
                    }
                }
            }
            if success {
                if let Some(w) = Self::waiting_mut(st, k) {
                    w.started = Started::Yes;
                }
                del.push(k);
            } else if st.cpu_match.is_some() && v.started == Started::With(AI_PLAYER_ID) && st.has(k) {
                self.room_exit(st, out, k).await?;
            }
        }
        for d in del {
            st.waiting.retain(|(p, _)| *p != d);
        }
        Ok(())
    }

    /// `get_cpu_room(0, 99, Player[k])`: (level, name, rule, cpu_card_data_id).
    async fn get_cpu_room(&self, ch: &ChannelRow, pid: i64) -> anyhow::Result<(Option<i64>, String, Option<i64>, Option<i64>)> {
        type Row = (Option<i64>, Option<String>, Option<i64>, Option<i64>);
        let pick = |r: Option<Row>| -> anyhow::Result<(Option<i64>, String, Option<i64>, Option<i64>)> {
            let Some((level, name, rule, cpu)) = r else { anyhow::bail!("undefined method `level' for nil:NilClass") };
            // `cpu_card_data_no != ""` is always true for an Integer: a nil one is used as is.
            Ok((level, name.unwrap_or_default(), rule, cpu))
        };
        // `CpuRoomData[id]`
        let by_id = |id: i64| {
            crate::db::model_cache::cols::<Row>(
                &self.pool,
                &crate::db::model_cache::CPU_ROOM_DATA,
                id,
                &["level", "name", "rule", "cpu_card_data_no"],
            )
        };
        if ch.cpu_matching_type == Some(CPU_MATCHING_TYPE_COST) {
            let aid = self.conn_avatar(pid).await?;
            // `Player[k]` is a new object: its current avatar and decks are read now.
            let deck = duel_deck_id(&self.pool, aid).await?.ok_or_else(|| anyhow::anyhow!("undefined method `current_cost' for nil"))?;
            let cost = crate::db::avatar::deck_current_cost(&self.pool, aid, deck).await?;
            let re = regex::Regex::new(r"([0-9~]+):([0-9+]+)").unwrap();
            for s in crate::db::live_avatar::ruby_split(&ch.cpu_matching_condition, ",") {
                let Some(c) = re.captures(s) else { anyhow::bail!("undefined method `[]' for nil:NilClass") };
                // split("~", 2) keeps a trailing empty field; a range without "~" has no upper bound (nil).
                let mut range = c[1].splitn(2, '~').map(crate::db::achievement::ruby_to_i);
                let (lo, hi) = (range.next().unwrap_or(0), range.next());
                // String#split drops trailing empty fields.
                let ids: Vec<i64> =
                    crate::db::live_avatar::ruby_split(&c[2], "+").into_iter().map(crate::db::achievement::ruby_to_i).collect();
                let ok = match hi {
                    Some(0) => lo < cost,
                    Some(h) => lo <= cost && cost <= h,
                    None if lo <= cost => anyhow::bail!("comparison of Integer with nil failed"),
                    None => false,
                };
                if ok {
                    if ids.is_empty() {
                        // `rand(0)` draws a Float; `[][0.x]` is nil and `CpuRoomData[nil]` too.
                        crate::rule::rng::kernel_float();
                        return pick(None);
                    }
                    let pick_id = ids[crate::rule::rng::kernel_below(ids.len() as u64) as usize];
                    return pick(by_id(pick_id).await?);
                }
            }
            anyhow::bail!("undefined method `level' for Array");
        }
        let rs: Vec<Row> = crate::db::sql::query_as("SELECT level, name, rule, cpu_card_data_no FROM cpu_room_datas WHERE level BETWEEN 1 AND 99")
            .fetch_all(&self.pool)
            .await?;
        if !rs.is_empty() {
            let r = rs[crate::rule::rng::kernel_below(rs.len() as u64) as usize].clone();
            return pick(Some(r));
        }
        // `rs.all[rand(0)]`: a Float draw, then `[][0.x]` is nil.
        crate::rule::rng::kernel_float();
        pick(by_id(1).await?)
    }

    // ------------------------------------------------------------ login

    /// `do_login`.
    async fn do_login(&self, conn: &mut MatchConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let Some(player) = conn.session.player.clone() else { return Ok(()) };
        let mut st = self.st.lock().await;
        // `regist_connection` (before `do_login`): `@@online_list[@player.id] = self`; an id this
        // socket logged in with before stays, and its state is kept. It stays when `do_login` raises.
        Self::ensure_key(&mut st, conn, ctx);
        st.conns.insert(player.id, ctx.id);
        self.server_channel(&mut st).await?;
        let Some(ch) = st.channel.clone() else { anyhow::bail!("undefined method `rule' for nil:NilClass") };
        if ch.rule == Some(CRULE_EVENT) && player.role != Some(ROLE_ADMIN) {
            drop(st);
            Box::pin(self.leave(conn, ctx)).await?;
            return Ok(());
        }
        if !st.player_list.contains(&player.id) {
            st.player_list.push(player.id);
        }
        Self::send_own(&mut st, conn, ctx, send::sc_channel_join_success(ch.id as u32));
        st.waiting.retain(|(p, _)| *p != player.id);
        drop(st);
        if let Some(aid) = current_avatar_id(&self.pool, player.id).await? {
            conn.avatar = LiveAvatar::load(&self.pool, aid).await?;
            if let Some(av) = conn.avatar.as_mut() {
                av.ach.chain.server = crate::db::ev_chain::EvServer::Match;
            }
        }
        let _ = CRULE_FREE;
        Ok(())
    }

    /// The achievement events this controller listens to, as payloads.
    fn event_payloads(av: &mut LiveAvatar) -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        for ev in av.ach.events.drain(..) {
            let u = |v: i64| v as u32;
            out.push(match ev {
                AchEvent::Clear([id, t, i, n, s]) => send::sc_achievement_clear(u(id), u(t), u(i), u(n), u(s)),
                AchEvent::AddNew(id) => send::sc_add_new_achievement(u(id)),
                AchEvent::Delete(id) => send::sc_delete_achievement(u(id)),
                AchEvent::Update(l) => {
                    let [a, b, c, d, e] = l.strings();
                    send::sc_update_achievement_info(a, b, c, d, e)
                }
                _ => continue,
            });
        }
        out
    }

    /// `cs_request_match_list_info`'s reply (None when there is no channel).
    async fn match_list_info(&self, st: &mut State) -> anyhow::Result<Option<Vec<u8>>> {
        self.server_channel(st).await?;
        if st.channel.is_none() {
            return Ok(None);
        }
        if st.rooms.len() == 0 {
            return Ok(Some(EMPTY_INFO.as_bytes().to_vec()));
        }
        let mut infos = Vec::new();
        for k in st.rooms.keys.clone() {
            let Some(mut room) = st.rooms.map.get(&k).cloned() else {
                anyhow::bail!("undefined method `room_info_str' for nil:NilClass")
            };
            infos.push(self.room_info_str(&mut room).await?);
            st.rooms.map.insert(k, room);
        }
        Ok(Some(infos.join(&b","[..])))
    }

    async fn command(&self, conn: &mut MatchConn, ctx: &mut ConnCtx<Control>, req: Request, nils: u32) -> anyhow::Result<()> {
        let Some(player) = conn.session.player.clone() else {
            // Ruby dispatches every command without a login check: the ones
            // that never touch `@player` still answer.
            match req {
                // `@match` / `@opponent_player` stay on the socket after
                // its `@player` went nil (failed renegotiation, or re-login
                // then logout): these still clear them.
                Request::CsRoomJoin { .. } => {
                    let mut st = self.st.lock().await;
                    Self::send_own(&mut st, conn, ctx, send::sc_error_no(ERROR_DUEL_WRONG_ROOM));
                    if let Some(pid) = Self::own_key(&mut st, conn, ctx) {
                        Self::set_match(&mut st, pid, None);
                    }
                }
                Request::CsRoomExit | Request::CsMatchFinish => {
                    let mut st = self.st.lock().await;
                    let Some(pid) = Self::own_key(&mut st, conn, ctx) else { return Ok(()) };
                    let mut out = Out::default();
                    let r = async {
                        if matches!(req, Request::CsMatchFinish) {
                            if let Some(o) = st.c(pid).and_then(|c| c.opponent) {
                                self.server_channel(&mut st).await?;
                                if let Some(oc) = st.c_mut(o) {
                                    oc.opponent = None;
                                }
                                self.room_exit(&mut st, &mut out, o).await?;
                                st.c_mut(pid).unwrap().opponent = None;
                            }
                        }
                        self.room_exit(&mut st, &mut out, pid).await
                    }
                    .await;
                    self.deliver(&st, out, Some((pid, ctx)));
                    r?;
                }
                Request::CsRequestMatchListInfo => {
                    let mut st = self.st.lock().await;
                    if let Some(info) = self.match_list_info(&mut st).await? {
                        Self::send_own(&mut st, conn, ctx, send::sc_matching_info(info));
                    }
                }
                // `nil > 0` raises (or `friend?` on the nil @player first).
                Request::CsRoomFriendCheck { .. } if nils & 0b110 != 0 => anyhow::bail!("undefined method `>' for nil:NilClass"),
                Request::CsRoomFriendCheck { room_id, host_avatar_id: 0, guest_pavatar_id: 0 } => {
                    Self::send_own(&mut *self.st.lock().await, conn, ctx, send::sc_room_friend_info(unlight_protocol::rawstr::encode(&room_id), false, false));
                }
                Request::CsRoomFriendCheck { .. } => anyhow::bail!("undefined method `friend?' for nil:NilClass"),
                _ => {}
            }
            return Ok(());
        };
        let uid = conn.session.uid;
        let mut st = self.st.lock().await;
        // The socket's own state; `player.id` is `@player.id`.
        let pid = Self::ensure_key(&mut st, conn, ctx);
        self.server_channel(&mut st).await?;
        let mut out = Out::default();
        let r = async {
            match req {
                Request::CsRequestMatchListInfo => {
                    if let Some(info) = self.match_list_info(&mut st).await? {
                        out.to(pid, send::sc_matching_info(info));
                    }
                }
                Request::CsAddQuickmatchList { rule } => {
                    self.cs_add_quickmatch_list(&mut st, &mut out, pid, uid, (nils & 1 == 0).then_some(rule as i64)).await?
                }
                Request::CsQuickmatchCancel => {
                    if let Some(i) = st.waiting.iter().position(|(k, w)| *k == player.id && w.started == Started::No) {
                        st.waiting.remove(i);
                        out.to(pid, send::sc_quickmatch_cancel());
                        tracing::info!("<UID:{uid}>MatchServer: [cs_quickmatch_cancel] player:{}", player.id);
                    }
                }
                Request::CsCreateRoom { name, stage, rule, option, level } => {
                    // Missing fields are nil; Match#level is never read.
                    let o = |k: u32, v: i8| (nils & (1 << k) == 0).then_some(v as i64);
                    self.cs_create_room(&mut st, &mut out, pid, uid, &name, (o(1, stage), o(2, rule), o(3, option), level as i64))
                        .await?
                }
                Request::CsRoomJoin { room_id } => {
                    let room_id = crate::db::player::text(&room_id);
                    Self::set_match(&mut st, pid, Some(&room_id));
                    match st.rooms.map.get(&room_id).map(Room::is_cpu) {
                        None => {
                            out.to(pid, send::sc_error_no(ERROR_DUEL_WRONG_ROOM));
                            Self::set_match(&mut st, pid, None);
                        }
                        Some(true) => self.cpu_join(&mut st, &mut out, pid, uid, &room_id).await?,
                        Some(false) => self.normal_join(&mut st, &mut out, pid, uid, &room_id).await?,
                    }
                }
                Request::CsRoomExit => self.room_exit(&mut st, &mut out, pid).await?,
                Request::CsRoomDelete { room_id } => {
                    let room_id = crate::db::player::text(&room_id);
                    tracing::info!("<UID:{uid}>MatchServer: [cs_room_delete] id:{room_id}");
                    if st.channel.is_some() && st.rooms.map.contains_key(&room_id) {
                        if Self::match_id(&st, pid).as_deref() == Some(room_id.as_str()) {
                            self.room_exit(&mut st, &mut out, pid).await?;
                        }
                        st.rooms.reject_empty();
                    }
                }
                Request::CsMatchFinish => {
                    let opp = st.c(pid).and_then(|c| c.opponent);
                    if let Some(o) = opp {
                        if let Some(oc) = st.c_mut(o) {
                            oc.opponent = None;
                        }
                        self.room_exit(&mut st, &mut out, o).await?;
                        st.c_mut(pid).unwrap().opponent = None;
                    }
                    self.room_exit(&mut st, &mut out, pid).await?;
                }
                Request::CsRoomFriendCheck { room_id, host_avatar_id, guest_pavatar_id } => {
                    let stp = player.server_type;
                    let me = player.id;
                    let check = |aid: i64| {
                        let pool = self.pool.clone();
                        async move {
                            if aid > 0 {
                                let p: Option<Option<i64>> =
                                    crate::db::sql::query_scalar("SELECT player_id FROM avatars WHERE id = ?").bind(aid).fetch_optional(&pool).await?;
                                let Some(p) = p else { anyhow::bail!("undefined method `player_id' for nil:NilClass") };
                                Ok(crate::db::social::is_friend(&pool, me, p, stp).await?)
                            } else {
                                Ok(false)
                            }
                        }
                    };
                    // `:int` decodes unsigned, so an id of 2^31 or more stays positive.
                    // `nil > 0` raises.
                    if nils & 0b010 != 0 {
                        anyhow::bail!("undefined method `>' for nil:NilClass");
                    }
                    let h = check(host_avatar_id as i64).await?;
                    if nils & 0b100 != 0 {
                        anyhow::bail!("undefined method `>' for nil:NilClass");
                    }
                    let g = check(guest_pavatar_id as i64).await?;
                    out.to(pid, send::sc_room_friend_info(unlight_protocol::rawstr::encode(&room_id), h, g));
                }
                Request::CsRequestMatchingInfo | Request::CsSelectGameSession { .. } => {
                    anyhow::bail!("undefined method `{}'", req.name());
                }
                _ => {}
            }
            Ok(())
        }
        .await;
        self.deliver(&st, out, Some((pid, ctx)));
        r
    }
}

/// Small boxed-future aliases for the recursive and timer closures.
mod futures_box {
    use std::future::Future;
    use std::pin::Pin;
    pub type BoxFuture = Pin<Box<dyn Future<Output = ()> + Send>>;
    pub type BoxFutureR<'a> = Pin<Box<dyn Future<Output = anyhow::Result<()>> + Send + 'a>>;
}

impl Service for MatchServer {
    async fn after_error(&self, conn: &mut Self::Conn, _ctx: &mut ConnCtx<Control>) {
        if let Some(av) = conn.avatar.as_mut() {
            av.sync_after_raise().await;
        }
    }

    type Conn = MatchConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    /// Other sockets see this socket's `@player` nil at once.
    async fn negotiation_nil_shared(&self, conn: &mut Self::Conn) {
        let Some(id) = conn.sock else { return };
        let mut st = self.st.lock().await;
        if let Some(c) = st.socks.get_mut(&id) {
            c.player = None;
        }
    }


    fn name(&self) -> &'static str {
        "MatchServer"
    }

    /// The connections of `@@online_list` (each logs out when the server stops).
    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    /// `MatchServer.exit_server`: `self::server_channel.shut_down`, then `super`.
    async fn exit_server(&self) -> anyhow::Result<()> {
        let mut st = self.st.lock().await;
        self.server_channel(&mut st).await?;
        let Some(ch) = st.channel.as_mut() else { anyhow::bail!("undefined method `shut_down' for nil:NilClass") };
        let was = ch.state.replace(DSS_DOWN);
        let id = ch.id;
        self.save_channel(id, "state", was, DSS_DOWN).await
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> MatchConn {
        MatchConn::default()
    }

    async fn handle(&self, conn: &mut MatchConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        // Missing int/char fields are nil (`unpack` past the end); a nil uid
        // finds no player, as 0 does.
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        self.take_avatar_refresh(conn, ctx.id).await;
        match req {
            Request::Negotiation { uid } => {
                let r = conn.session.negotiation(&self.pool, ctx, uid).await;
                // Other sockets see this socket's new `@player` at once.
                let mut st = self.st.lock().await;
                Self::own_key(&mut st, conn, ctx);
                if let Some(sign) = r? {
                    Self::send_own(&mut st, conn, ctx, send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{uid}>MatchServer: [login push out] pushed out");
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
                    let id = conn.session.player.as_ref().unwrap().id;
                    self.online.regist(ctx, id);
                    conn.last_connect = Some(chrono::Utc::now());
                    let cert = send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey);
                    Self::send_own(&mut *self.st.lock().await, conn, ctx, cert);
                    self.do_login(conn, ctx).await?;
                }
                LoginStep::Rejected => {
                    Self::send_own(&mut *self.st.lock().await, conn, ctx, send::login_fail());
                    ctx.close();
                }
                LoginStep::Ignored => {}
            },
            Request::Logout => self.leave(conn, ctx).await?,
            Request::CsKeepAlive => {
                // Behind the replies already queued for this connection, as EventMachine writes in order.
                let mut st = self.st.lock().await;
                match Self::own_key(&mut st, conn, ctx) {
                    Some(pid) => self.deliver(&st, Out(vec![(pid, send::sc_keep_alive())]), Some((pid, ctx))),
                    None => ctx.send(send::sc_keep_alive()),
                }
                drop(st);
                conn.last_connect = Some(chrono::Utc::now());
                tracing::info!("<UID:{uid}> MatchServer : KeepAlive!");
            }
            Request::CsAchievementClearCheck => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_achievement_clear_check]");
                if conn.avatar.is_some() {
                    let r = conn.avatar.as_mut().unwrap().ach_live().achievement_check(None, None, 0, true, false).await;
                    {
                        let mut st = self.st.lock().await;
                        for p in Self::event_payloads(conn.avatar.as_mut().unwrap()) {
                            Self::send_own(&mut st, conn, ctx, p);
                        }
                    }
                    r?;
                    let av = conn.avatar.as_mut().unwrap();
                    // A refresh inside the check reloads `@avatar` (and its notice).
                    av.sync().await?;
                    let n = av.get_notice().await?;
                    if !n.is_empty() {
                        anyhow::bail!("undefined method `sc_add_notice'");
                    }
                }
            }
            other => self.command(conn, ctx, other, nils).await?,
        }
        Ok(())
    }

    async fn control(&self, conn: &mut MatchConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        self.take_avatar_refresh(conn, ctx.id).await;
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
                ctx.send(send::sc_keep_alive());
                let stale = conn
                    .last_connect
                    .is_none_or(|t| t < now - chrono::Duration::seconds(GAME_CHECK_CONNECT_TIME_INTERVAL as i64));
                if stale {
                    tracing::info!("<UID:{}>MatchServer: [unbind] last_connect", conn.session.uid);
                    self.unbind(conn, ctx).await;
                }
            }
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut MatchConn, ctx: &mut ConnCtx<Control>) {
        // From do_command's ErrorMAX branch an exception in do_logout leaves EM.run.
        if let Err(e) = self.leave(conn, ctx).await {
            crate::net::log_uncaught("MatchServer", &format!("{e:#}"));
        }
    }

    async fn unbind(&self, conn: &mut MatchConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // MatchServer#unbind rescues an exception of do_logout (`puts e.message`).
            if let Err(e) = self.leave(conn, ctx).await {
                tracing::error!("{e:#}");
            }
        }
        tracing::info!("MatchServer: Connection unbind >> {}", ctx.ip);
    }
}

impl MatchServer {
    /// `ULServer#logout`: an exception in do_logout skips `@player = nil`
    /// and `close_connection`.
    async fn leave(&self, conn: &mut MatchConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        if let Some(player) = conn.session.player.clone() {
            self.online.delete(ctx, Some(player.id));
            // do_logout
            tracing::info!("<UID:{}>MatchServer: [Logout]", conn.session.uid);
            let mut st = self.st.lock().await;
            // `delete_connection`: `@@online_list.delete(@player.id)`, whichever
            // socket it holds.
            st.conns.remove(&player.id);
            let mut out = Out::default();
            // The socket's own `@opponent_player` and `@match`.
            let k = Self::ensure_key(&mut st, conn, ctx);
            let r: anyhow::Result<()> = async {
                self.server_channel(&mut st).await?;
                let opp = st.c(k).and_then(|c| c.opponent);
                if let Some(o) = opp {
                    if let Some(oc) = st.c_mut(o) {
                        oc.opponent = None;
                    }
                    self.room_exit(&mut st, &mut out, o).await?;
                    if let Some(c) = st.c_mut(k) {
                        c.opponent = None;
                    }
                }
                self.room_exit(&mut st, &mut out, k).await?;
                if st.channel.is_some() {
                    st.player_list.retain(|p| *p != player.id);
                }
                st.waiting.retain(|(p, _)| *p != player.id);
                out.to(k, send::sc_channel_exit_success());
                Ok(())
            }
            .await;
            self.deliver(&st, out, Some((k, ctx)));
            // An id this socket logged in with earlier still reaches it (Ruby's
            // stale `@@online_list` entry); otherwise nothing refers to it any more.
            // When do_logout raised, the connection object keeps `@player`, `@match` and
            // `@opponent_player` for whoever still holds it (an opponent, a room, its next command).
            if r.is_ok() && !st.conns.iter().any(|(key, id)| *key > 0 && *id == ctx.id) {
                st.socks.remove(&ctx.id);
                st.conns.remove(&k);
                conn.sock = None;
            } else if r.is_ok() {
                if let Some(c) = st.socks.get_mut(&ctx.id) {
                    c.player = None;
                }
            }
            drop(st);
            r?;
            conn.avatar = None;
            tracing::info!("<UID:{}>MatchServer: [LogOut] {}", player.id, ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
        Ok(())
    }
}
