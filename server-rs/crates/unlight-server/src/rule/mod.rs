//! Port of app/server/src/rule/ (the duel engine), in progress.
//!
//! One [`World`] holds a whole MultiDuel: the duel, both entrants, the action
//! card deck, both event decks, every action card, the chara cards and the
//! CPU AI. Ruby objects become [`Obj`] handles, and the generated event
//! methods run through [`World::ev`] (see `event.rs`).

pub mod ai;
pub mod chara;
pub mod deck;
pub mod defs;
pub mod duel;
pub mod entrant;
pub mod event;
pub mod feat;
pub mod num;
pub mod feat_table;
pub mod feats;
pub mod feats1;
pub mod feats2;
pub mod feats3;
pub mod live;
pub mod override_feats;
pub mod passives;
pub mod reward;
pub mod rng;
pub(crate) mod snapshot;
pub mod traps;
pub mod trace;

use std::any::Any;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use defs::Name;
use event::{Chain, EvState};

pub use ai::Ai;
pub use chara::Chara;
pub use deck::{Card, DeckSt};
pub use duel::DuelSt;
pub use entrant::Ent;
pub use rng::RubyRandom;

/// A Ruby object taking part in the duel.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
pub enum Obj {
    Duel,
    Ent(u8),
    Deck,
    EvDeck(u8),
    /// The ActionCardEvent of `World::cards[i]`.
    Card(u16),
    /// The CharaCardEvent of `World::charas[side][i]`.
    Chara(u8, u8),
    Ai,
    /// `MultiDuel#alpha_reward` / `beta_reward`.
    Reward(u8),
}

impl Obj {
    pub fn class_name(self) -> &'static str {
        match self {
            Obj::Duel => "Unlight::MultiDuel",
            Obj::Ent(_) => "Unlight::Entrant",
            Obj::Deck => "Unlight::Deck",
            Obj::EvDeck(_) => "Unlight::EventDeck",
            Obj::Card(_) => "Unlight::ActionCardEvent",
            Obj::Chara(..) => "Unlight::CharaCardEvent",
            Obj::Ai => "Unlight::AI",
            Obj::Reward(_) => "Unlight::Reward",
        }
    }

    pub fn class_key(self) -> &'static str {
        &self.class_name()["Unlight::".len()..]
    }

    /// Index of the object's ContextValue: the AI keeps its own.
    pub fn ctx_index(self, _w: &World) -> usize {
        match self {
            Obj::Ai => 1,
            Obj::Reward(s) => 2 + s as usize,
            _ => 0,
        }
    }
}

/// The message of a caught panic (the Ruby exception message the engine
/// raised, or the Rust panic text).
pub fn panic_message(p: Box<dyn std::any::Any + Send>) -> String {
    match p.downcast::<String>() {
        Ok(s) => *s,
        Err(p) => p.downcast_ref::<&str>().map(|s| s.to_string()).unwrap_or_else(|| "panic".to_string()),
    }
}

/// A Ruby value passed to and returned from events.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum V {
    #[default]
    Nil,
    B(bool),
    I(i64),
    F(f64),
    S(String),
    A(Vec<V>),
    /// An ActionCard (index into `World::cards`).
    Card(usize),
    Obj(Obj),
}

impl V {
    pub fn truthy(&self) -> bool {
        !matches!(self, V::Nil | V::B(false))
    }

    pub fn i(&self) -> i64 {
        match self {
            V::I(i) => *i,
            V::F(f) => *f as i64,
            v => panic!("not an integer: {v:?}"),
        }
    }

    /// The Integer or Float this is.
    pub fn as_num(&self) -> Option<num::Num> {
        match self {
            V::I(i) => Some(num::Num::I(*i)),
            V::F(f) => Some(num::Num::F(*f)),
            _ => None,
        }
    }

    pub fn as_i(&self) -> Option<i64> {
        match self {
            V::I(i) => Some(*i),
            V::F(f) => Some(*f as i64),
            _ => None,
        }
    }

    pub fn arr(&self) -> &[V] {
        match self {
            V::A(a) => a,
            v => panic!("not an array: {v:?}"),
        }
    }

    pub fn cards(&self) -> Vec<usize> {
        self.arr().iter().filter_map(|v| if let V::Card(c) = v { Some(*c) } else { None }).collect()
    }
}

impl From<i64> for V {
    fn from(i: i64) -> V {
        V::I(i)
    }
}

impl From<bool> for V {
    fn from(b: bool) -> V {
        V::B(b)
    }
}

/// An ActionCard master row.
#[derive(Clone, Copy, Debug, Default)]
pub struct AcRow {
    pub id: i64,
    pub u_type: i64,
    pub u_value: i64,
    pub b_type: i64,
    pub b_value: i64,
    pub event_no: i64,
}

/// An EventCard master row.
#[derive(Clone, Debug, Default)]
pub struct EcRow {
    pub id: i64,
    pub event_no: i64,
    pub max_in_deck: i64,
    pub filler: bool,
}

/// A CharaCard master row with its feats and passives.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct CcRow {
    pub id: i64,
    pub name: String,
    pub level: i64,
    pub hp: i64,
    pub ap: i64,
    pub dp: i64,
    pub rarity: i64,
    /// CharaCard kind (CC_KIND_*).
    pub kind: i64,
    pub deck_cost: i64,
    pub charactor_id: i64,
    /// feat_inventories: (feat_no, feat_id), in inventory order.
    pub feats: Vec<(i64, i64)>,
    /// passive_skill_inventories: (passive_skill_no, passive_skill_id).
    pub passives: Vec<(i64, i64)>,
}

/// Master data the engine reads (ActionCard, EventCard, STAGE_DECK).
#[derive(Clone, Debug, Default)]
pub struct Master {
    pub action_cards: HashMap<i64, AcRow>,
    /// Every event card; fillers in table order.
    pub event_cards: Vec<EcRow>,
    pub stage_deck: Vec<Vec<i64>>,
    pub feats: HashMap<i64, feat::Feat>,
    /// PassiveSkill id -> (passive_skill_no, pow).
    pub passive_skills: HashMap<i64, (i64, i64)>,
    /// Charactor id -> (parent_id, chara_attribute).
    pub charactors: HashMap<i64, (i64, Option<String>)>,
    /// Charactor id -> name.
    pub charactor_names: HashMap<i64, String>,
    /// RewardData by id (step).
    pub reward_datas: HashMap<i64, reward::RewardRow>,
    /// chara_cards with id <= 1000, by id (`get_search_card_id`).
    pub cc_search: Vec<reward::CcSearch>,
    /// The cards a duel can bring in by id (`CharaCard[20011]` of the
    /// creator passive's transformation).
    pub transform_cards: HashMap<i64, CcRow>,
}

impl Master {
    pub fn ac(&self, id: i64) -> AcRow {
        *self.action_cards.get(&id).unwrap_or_else(|| panic!("ActionCard {id} missing"))
    }

    pub fn ec(&self, id: i64) -> &EcRow {
        self.event_cards.iter().find(|e| e.id == id).unwrap_or_else(|| panic!("EventCard {id} missing"))
    }

    pub fn feat(&self, id: i64) -> &feat::Feat {
        self.feats.get(&id).unwrap_or_else(|| panic!("Feat {id} missing"))
    }

    /// `EventCard.filter(:filler => true).all` (+ EventCard[1] when none).
    /// A missing EventCard 1 is a nil entry that fails only when drawn.
    pub fn fillers(&self) -> Vec<Option<EcRow>> {
        let mut f: Vec<Option<EcRow>> = self.event_cards.iter().filter(|e| e.filler).cloned().map(Some).collect();
        if f.is_empty() {
            f.push(self.event_cards.iter().find(|e| e.id == 1).cloned());
        }
        f
    }
}

/// An outside listener: called with the listener number, the object whose
/// event fired, and the event's return value for finish listeners.
/// First `Listener::Ext` id routed to `World::ctrl_ext`.
pub const CTRL_BASE: u32 = 1 << 20;

pub type ExtFn = fn(&mut World, u32, Obj, Option<&V>);

pub struct World {
    pub m: Arc<Master>,
    pub rng: RubyRandom,
    /// `Time.now` in microseconds.
    pub now: i64,
    pub(crate) chains: Vec<Chain>,
    pub(crate) ctxs: [Vec<usize>; 4],
    pub(crate) states: HashMap<(Obj, Name), EvState>,
    pub(crate) resumed: HashSet<Obj>,
    pub ext: Option<ExtFn>,
    pub ext_data: Option<Box<dyn Any + Send>>,
    /// A second listener family (the connection's duel controller), for
    /// `Listener::Ext` ids at or above `CTRL_BASE`.
    pub ctrl_ext: Option<ExtFn>,
    pub ctrl: Option<Box<dyn Any + Send>>,
    /// `ProfoundLog::get_chara_ranking_no_set(profound_id, rank_limit)` for
    /// the rage passive of a raid boss (the Raid server reads the database).
    pub prf_chara_ranking: Option<fn(&mut World, i64, i64) -> Vec<Option<i64>>>,
    pub duel: DuelSt,
    pub ents: [Ent; 2],
    pub deck: DeckSt,
    pub edecks: [DeckSt; 2],
    pub cards: Vec<Card>,
    /// The chara cards of each entrant, then (index `2 + entrant`) the
    /// cards a transformation replaced: Ruby keeps the old CharaCardEvent
    /// alive with its hooks and listeners, so it lives on here at the index
    /// it had in the deck.
    pub charas: [Vec<Chara>; 4],
    /// The object renames of `rekey_obj`, for hook lists being walked.
    pub rekey_log: Vec<(Obj, Obj)>,
    pub ai: Option<Ai>,
    pub rewards: [Option<reward::RewardSt>; 2],
    /// Which MultiDuel this is in the server's update list (`crate::ticks`).
    pub serial: u64,
}

/// Distinct ids for MultiDuel and AI objects, for the server update lists.
pub fn next_serial() -> u64 {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

impl Master {
    /// `Charactor.attribute(id)`: nil for a missing charactor or a NULL
    /// `chara_attribute`, and `.include?` on it raises.
    pub fn chara_attribute_includes(&self, cid: i64, want: &str) -> bool {
        match self.charactors.get(&cid).and_then(|c| c.1.as_deref()) {
            Some(a) => a.split(',').any(|x| x == want),
            None => panic!("undefined method `include?' for nil:NilClass (Charactor {cid})"),
        }
    }
}

impl World {
    /// `dist_get`: resolves a receiver name ("self", "alpha", "owner", ...).
    pub(crate) fn dist_get(&self, obj: Obj, d: &str) -> Obj {
        if d == "self" {
            return obj;
        }
        match (obj, d) {
            (Obj::Duel, "alpha") => Obj::Ent(0),
            (Obj::Duel, "beta") => Obj::Ent(1),
            (Obj::Duel, "first_entrant") => Obj::Ent(self.duel.initi[0] as u8),
            (Obj::Duel, "second_entrant") => Obj::Ent(self.duel.initi[1] as u8),
            (Obj::Ai, "entrant") => Obj::Ent(self.ai.as_ref().unwrap().entrant as u8),
            (Obj::Chara(s, i), "owner") => Obj::Ent(self.charas[s as usize][i as usize].owner as u8),
            (Obj::Chara(s, i), "foe") => Obj::Ent(1 - self.charas[s as usize][i as usize].owner as u8),
            (Obj::Chara(..), "duel") => Obj::Duel,
            _ => panic!("dist_get {d} on {obj:?}"),
        }
    }

    /// Guard and goal predicates (`receiver.send(:method)`).
    pub(crate) fn pred(&mut self, obj: Obj, m: &str) -> bool {
        match obj {
            Obj::Duel => self.duel_pred(m),
            Obj::Ent(e) => self.ent_pred(e as usize, m),
            Obj::Deck | Obj::EvDeck(_) => match m {
                "empty?" => self.deck_ref(obj).deck_cards.is_empty(),
                _ => panic!("deck predicate {m}"),
            },
            Obj::Ai => self.ai_pred(m),
            Obj::Reward(s) => self.reward_pred(s as usize, m),
            Obj::Chara(s, i) => self.chara_pred(s as usize, i as usize, m),
            Obj::Card(_) => panic!("card predicate {m}"),
        }
    }

    /// Calls an event function or hook body of `obj`.
    pub(crate) fn call_func(&mut self, obj: Obj, f: &str, args: Vec<V>) -> V {
        match obj {
            Obj::Duel => self.duel_func(f, args),
            Obj::Ent(e) => self.ent_func(e as usize, f, args),
            Obj::Deck | Obj::EvDeck(_) => self.deck_func(obj, f, args),
            Obj::Card(c) => self.card_func(c as usize, f, args),
            Obj::Chara(s, i) => self.chara_func(s as usize, i as usize, f, args),
            Obj::Ai => self.ai_func(f, args),
            Obj::Reward(s) => self.reward_func(s as usize, f, args),
        }
    }

    /// `rand(n)` where the value is used as a number: `rand(0)` is a Float.
    pub fn rand_num(&mut self, n: i64) -> num::Num {
        if n == 0 {
            return num::Num::F(self.rng.float());
        }
        num::Num::I(self.rng.below(n.unsigned_abs()) as i64)
    }

    /// `rand(n)` (`n > 0`).
    pub fn rand(&mut self, n: i64) -> i64 {
        if n == 0 {
            // Kernel#rand(0) is rand(): a float, which callers use as index 0
            self.rng.float();
            return 0;
        }
        // Kernel#rand(-n) is rand(n).
        self.rng.below(n.unsigned_abs()) as i64
    }
}
