//! Deck and EventDeck (rule/deck.rb, rule/event_deck.rb), ActionCard and
//! ActionCardEvent (model/action_card.rb).

use std::collections::HashMap;

use super::defs::leak;
use super::{AcRow, EcRow, Obj, World, V};

/// A nil stage (`STAGE_DECK[nil]` raises).
pub const STAGE_NIL: i64 = i64::MIN;

pub const BLNK: i64 = 0;
pub const SWD: i64 = 1;
pub const ARW: i64 = 2;
pub const DEF: i64 = 3;
pub const MOVE: i64 = 4;
pub const SPC: i64 = 5;
pub const EVT: i64 = 6;
pub const FCS: i64 = 7;

pub const JOKER_EVENT_CARD: i64 = 105;
pub const JOKER_EVENT_NO: i64 = 19;

/// ACTION_EVENT_NO: the hook event each event_no registers and its power.
pub fn action_event(event_no: i64) -> Option<(&'static str, i64)> {
    Some(match event_no {
        1..=5 => ("occur_chance_event", event_no),
        6..=8 => ("occur_heal_event", event_no - 5),
        9 => ("occur_cure_event", 0),
        10 => ("occur_quick_event", 0),
        11..=15 => ("occur_curse_event", event_no - 10),
        16 => ("occur_chalice_event", 1),
        17 => ("occur_poison_event", 1),
        19 => ("occur_damage_event", 2),
        _ => return None,
    })
}

/// One ActionCard instance (a Sequel model object plus its ActionCardEvent).
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct Card {
    pub id: i64,
    pub u_type: i64,
    pub u_value: i64,
    pub b_type: i64,
    pub b_value: i64,
    pub event_no: i64,
    /// `@dir` (nil until first asked).
    pub dir: Option<bool>,
    /// The deck the card belongs to (Deck or EvDeck).
    pub deck: Obj,
    /// ActionCardEvent's `@owner` (the entrant it was dealt to).
    pub owner: Option<usize>,
    pub rewritten: bool,
    pub has_event: bool,
}

impl Card {
    /// `up?`.
    pub fn up(&mut self) -> bool {
        *self.dir.get_or_insert(true)
    }

    /// `up(a)`.
    pub fn set_up(&mut self, a: Option<bool>) {
        if let Some(a) = a {
            self.dir = Some(a);
        }
    }

    pub fn get_type_value(&self, t: i64, u: bool) -> i64 {
        if u {
            if self.u_type == t {
                return self.u_value;
            }
        } else if self.b_type == t {
            return self.b_value;
        }
        0
    }

    pub fn battle_point(&mut self, t: i64) -> i64 {
        let u = self.up();
        self.get_type_value(t, u)
    }

    pub fn move_point(&mut self) -> i64 {
        self.battle_point(MOVE)
    }

    pub fn get_value_max(&self, t: Option<i64>) -> i64 {
        match t {
            Some(t) => {
                let uv = if self.u_type == t { self.u_value } else { 0 };
                let bv = if self.b_type == t { self.b_value } else { 0 };
                uv.max(bv)
            }
            None => self.u_value.max(self.b_value),
        }
    }

    pub fn get_types(&self) -> Vec<i64> {
        let mut r = vec![self.u_type];
        if r[0] != self.b_type {
            r.push(self.b_type);
        }
        r
    }

    pub fn joker(&self) -> bool {
        self.event_no == JOKER_EVENT_NO
    }
}

/// A nil drawn from the Deck (`append_joker_card` puts one there when no
/// joker is left). It goes into the hand like the original's nil, and any
/// use of it as a card fails, as a method call on nil raises.
pub const NIL_CARD: usize = usize::MAX;

/// Deck / EventDeck state.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct DeckSt {
    pub event: bool,
    pub cards: Vec<usize>,
    /// `@deck_cards` (EventDeck#freez_event_cards pushes nil).
    pub deck_cards: Vec<Option<usize>>,
    pub using: Vec<usize>,
    pub used: Vec<usize>,
    pub stage: i64,
    pub joker_num: Option<i64>,
    /// EventDeck: `@dir` (true for the first player's deck).
    pub dir: bool,
    /// EventDeck: `@c_num`.
    pub c_num: HashMap<i64, i64>,
    /// EventDeck: `@special_event_cards`.
    pub special: Vec<(i64, usize)>,
}

impl World {
    pub(crate) fn deck_ref(&self, d: Obj) -> &DeckSt {
        match d {
            Obj::Deck => &self.deck,
            Obj::EvDeck(i) => &self.edecks[i as usize],
            _ => panic!("not a deck: {d:?}"),
        }
    }

    pub(crate) fn deck_mut(&mut self, d: Obj) -> &mut DeckSt {
        match d {
            Obj::Deck => &mut self.deck,
            Obj::EvDeck(i) => &mut self.edecks[i as usize],
            _ => panic!("not a deck: {d:?}"),
        }
    }

    /// EventDeck#replace_event_cards(id, n, insert): returns the count.
    pub(crate) fn replace_event_cards(&mut self, d: Obj, id: i64, n: impl Into<super::num::Num>, insert: bool) -> i64 {
        let n: super::num::Num = n.into();
        // `ec = EventCard[id]`; `ec.max_in_deck` raises for nil.
        let ec = super::live::ec(&self.m, id).unwrap_or_else(|| panic!("undefined method `max_in_deck' for nil:NilClass"));
        let c_max = ec.max_in_deck - self.deck_ref(d).c_num.get(&ec.event_no).copied().unwrap_or(0);
        // c_size = c_max < n ? c_max : n; c_size.times
        let c_size = if n > c_max { c_max } else { n.times() };
        let mut new_cards = vec![];
        for _ in 0..c_size {
            let num = self.deck_ref(d).c_num.get(&ec.event_no).copied().unwrap_or(0);
            let mut ac_id = ec.event_no + num;
            if !self.deck_ref(d).dir {
                ac_id += ec.max_in_deck;
            }
            // `ac = ActionCard[ac_id]`: a nil one is left out of
            // `event_deck_with_context`, then `ac.event_no` raises.
            let r = super::live::ac(&self.m, ac_id).unwrap_or_else(|| panic!("undefined method `event_no' for nil:NilClass"));
            let c = self.new_card_row(r, d);
            if (1..=5).contains(&self.cards[c].event_no) {
                self.ev(d, "create_chance_card_event", vec![V::Card(c)]);
            }
            let dk = self.deck_mut(d);
            match dk.special.iter_mut().find(|x| x.0 == ac_id) {
                Some(x) => x.1 = c,
                None => dk.special.push((ac_id, c)),
            }
            new_cards.push(c);
            *dk.c_num.entry(ec.event_no).or_default() += 1;
        }
        for _ in 0..c_size {
            let c = new_cards.pop().expect("replace_event_cards");
            if !insert {
                let first = if self.deck_ref(d).deck_cards.is_empty() { None } else { self.deck_mut(d).deck_cards.remove(0) };
                if let Some(f) = first {
                    self.deck_mut(d).using.push(f);
                }
            }
            self.deck_mut(d).deck_cards.push(Some(c));
        }
        c_size.max(0)
    }

    /// `init_card` / `init_event_card` of a read ActionCard.
    pub(crate) fn new_card_row(&mut self, r: AcRow, deck: Obj) -> usize {
        let id = r.id;
        self.cards.push(Card {
            id,
            u_type: r.u_type,
            u_value: r.u_value,
            b_type: r.b_type,
            b_value: r.b_value,
            event_no: r.event_no,
            dir: None,
            deck,
            owner: None,
            rewritten: false,
            has_event: true,
        });
        let c = self.cards.len() - 1;
        let o = Obj::Card(c as u16);
        self.init_events(o);
        if let Some((ev, _)) = action_event(r.event_no) {
            self.ev(o, leak(ev), vec![]);
        }
        c
    }

    /// Deck.new(context, stage).
    pub(crate) fn create_deck(&mut self, stage: i64) {
        self.deck = DeckSt { stage, ..Default::default() };
        self.init_events(Obj::Deck);
        // `STAGE_DECK[stage]`: a negative stage counts from the end; nil
        // (`STAGE_NIL`) or one out of range gives nil, whose `each` raises.
        let Some(si) = (stage != STAGE_NIL).then(|| crate::db::live_avatar::ruby_index(self.m.stage_deck.len(), stage)).flatten() else {
            panic!("undefined method `each' for nil:NilClass")
        };
        let ids = self.m.stage_deck[si].clone();
        let mut cards = Vec::new();
        for id in ids {
            // `ac = ActionCard[c]` in a `rescue`, then `if ac`.
            if let Some(r) = super::live::ac_rescued(&self.m, id) {
                cards.push(self.new_card_row(r, Obj::Deck));
            }
        }
        let mut dc = cards.clone();
        self.rng.shuffle(&mut dc);
        self.deck.cards = cards;
        self.deck.deck_cards = dc.into_iter().map(Some).collect();
        self.debug_deck();
    }

    /// EventDeck.create_decks: event cards to action cards
    /// (`check_event_card_max`, then `ActionCard[event_no + n]` for both
    /// sides), then both decks (`event_deck_with_context` leaves out nil).
    pub(crate) fn create_event_decks(&mut self, cards1: Vec<EcRow>, cards2: Vec<EcRow>) {
        let check_max = |cards: Vec<EcRow>| {
            let mut num: HashMap<i64, i64> = HashMap::new();
            cards
                .into_iter()
                .filter(|e| {
                    let n = num.entry(e.event_no).or_default();
                    *n += 1;
                    e.max_in_deck >= *n
                })
                .collect::<Vec<_>>()
        };
        let c1 = check_max(cards1);
        let c2 = check_max(cards2);
        let mut num: HashMap<i64, i64> = HashMap::new();
        let mut to_ac = |m: &super::Master, cards: &[EcRow]| {
            cards
                .iter()
                .map(|c| {
                    let n = num.entry(c.event_no).or_default();
                    let id = c.event_no + *n;
                    *n += 1;
                    super::live::ac(m, id)
                })
                .collect::<Vec<_>>()
        };
        let m = self.m.clone();
        let a1 = to_ac(&m, &c1);
        let a2 = to_ac(&m, &c2);
        for (i, (acs, dir)) in [(a1, true), (a2, false)].into_iter().enumerate() {
            let d = Obj::EvDeck(i as u8);
            self.edecks[i] = DeckSt { event: true, dir, ..Default::default() };
            self.init_events(d);
            let cards: Vec<usize> = acs.into_iter().flatten().map(|r| self.new_card_row(r, d)).collect();
            let mut dc = cards.clone();
            self.rng.shuffle(&mut dc);
            self.edecks[i].cards = cards;
            self.edecks[i].deck_cards = dc.into_iter().map(Some).collect();
        }
    }

    /// `use_card` (Deck: remove from the deck; EventDeck: already popped).
    fn use_card(&mut self, d: Obj, c: usize) {
        let dk = self.deck_mut(d);
        if dk.event {
            dk.using.push(c);
        } else if c == NIL_CARD {
            // `@deck_cards.delete(nil)` drops every nil and keeps nothing.
            dk.deck_cards.retain(|x| x.is_some());
        } else {
            let before = dk.deck_cards.len();
            dk.deck_cards.retain(|x| *x != Some(c));
            if dk.deck_cards.len() != before {
                dk.using.push(c);
            }
        }
    }

    /// `throw_card`.
    pub(crate) fn throw_card(&mut self, c: usize) {
        let d = self.cards[c].deck;
        let dk = self.deck_mut(d);
        if dk.event {
            self.ev(Obj::Card(c as u16), "throwed_event", vec![]);
        } else {
            let before = dk.using.len();
            dk.using.retain(|&x| x != c);
            if dk.using.len() != before {
                dk.used.push(c);
                self.ev(Obj::Card(c as u16), "throwed_event", vec![]);
            }
        }
    }

    /// Deck#get_joker_card.
    fn get_joker_card(&mut self) -> Option<usize> {
        let num = *self.deck.joker_num.get_or_insert(0);
        // `j = EventCard[JOKER_EVENT_CARD]`, `ActionCard[j.event_no+num]`.
        let j = super::live::ec(&self.m, JOKER_EVENT_CARD).unwrap_or_else(|| panic!("undefined method `max_in_deck' for nil:NilClass"));
        if num < j.max_in_deck {
            let r = super::live::ac(&self.m, j.event_no + num).unwrap_or_else(|| panic!("undefined method `init_card' for nil:NilClass"));
            let c = self.new_card_row(r, Obj::Deck);
            self.deck.cards.push(c);
            self.deck.joker_num = Some(num + 1);
            Some(c)
        } else {
            let p = self.deck.used.iter().position(|&c| self.cards[c].joker())?;
            Some(self.deck.used.remove(p))
        }
    }

    /// ActionCard#rewrite_u_value / rewrite_b_value.
    pub(crate) fn rewrite_value(&mut self, c: usize, up: bool, v: i64) {
        let k = &mut self.cards[c];
        if up {
            k.u_value = v;
        } else {
            k.b_value = v;
        }
        k.rewritten = true;
        if k.has_event {
            self.update_card_value(c, false);
        }
    }

    /// `UNLIGHT_DEBUG_DECK=1`: print the action deck in drawing order after every shuffle (a search aid, see tools/compare/plans).
    fn debug_deck(&self) {
        if std::env::var_os("UNLIGHT_DEBUG_DECK").is_some() {
            let ids: Vec<i64> = self.deck.deck_cards.iter().rev().flatten().map(|c| self.cards[*c].id).collect();
            eprintln!("DECK {ids:?}");
        }
    }

    /// `draw_cards_event`, returning the drawn cards.
    pub fn draw_cards(&mut self, d: Obj, n: i64) -> Vec<usize> {
        self.ev(d, "draw_cards_event", vec![V::I(n)]).cards()
    }

    pub(crate) fn deck_func(&mut self, d: Obj, f: &str, args: Vec<V>) -> V {
        let ev = self.deck_ref(d).event;
        match f {
            "deck_init" => {
                if ev {
                    return V::I(0);
                }
                let mut used = std::mem::take(&mut self.deck.used);
                self.rng.shuffle(&mut used);
                self.deck.deck_cards = used.into_iter().map(Some).collect();
                self.debug_deck();
                V::I(self.deck.deck_cards.len() as i64)
            }
            "draw_cards" => {
                // `while ret_cards.size != num`: a Float with a fraction never matches
                let num = super::num::Num::of(&args[0]);
                let mut ret = Vec::new();
                while super::num::Num::I(ret.len() as i64) != num {
                    if ev {
                        if self.deck_ref(d).deck_cards.is_empty() {
                            break;
                        }
                        let Some(c) = self.deck_mut(d).deck_cards.pop().unwrap() else { break };
                        ret.push(V::Card(c));
                        self.use_card(d, c);
                    } else {
                        if self.deck.deck_cards.is_empty() && self.ev(d, "deck_init_event", vec![]) == V::I(0) {
                            break;
                        }
                        // The nil `append_joker_card` leaves when no joker is left is drawn too.
                        let c = self.deck.deck_cards.last().copied().flatten().unwrap_or(NIL_CARD);
                        ret.push(V::Card(c));
                        self.use_card(d, c);
                    }
                }
                V::A(ret)
            }
            "draw_low_cards" => {
                let num = args[0].i();
                let border = args.get(1).map(|v| v.i()).unwrap_or(0);
                let mut ret = Vec::new();
                while ret.len() as i64 != num {
                    if self.deck.deck_cards.is_empty() && self.ev(d, "deck_init_event", vec![]) == V::I(0) {
                        break;
                    }
                    let c = if border > 0 {
                        // `shuffle.select{..}`: shuffled first, then every card is
                        // read, so a nil raises after the draw.
                        let mut sh = self.deck.deck_cards.clone();
                        self.rng.shuffle(&mut sh);
                        let sh: Vec<usize> = sh.into_iter().map(|c| c.expect("undefined method `event_no' for nil:NilClass")).collect();
                        sh.into_iter().find(|&c| {
                            let k = &self.cards[c];
                            k.event_no == 0 && k.u_value <= border && k.b_value <= border
                        })
                    } else {
                        // sort_by { [u_value, b_value] }.first (a stable sort)
                        let cards: Vec<usize> =
                            self.deck.deck_cards.iter().map(|c| c.expect("undefined method `u_value' for nil:NilClass")).collect();
                        cards.into_iter().min_by_key(|&c| (self.cards[c].u_value, self.cards[c].b_value))
                    };
                    let Some(c) = c else { break };
                    ret.push(V::Card(c));
                    self.use_card(d, c);
                }
                V::A(ret)
            }
            "create_chance_card" => args.into_iter().next().unwrap_or(V::Nil),
            "append_joker_card" => {
                let top = args.first().map(|v| v.truthy()).unwrap_or(false);
                let mut jac = self.get_joker_card();
                if jac.is_none() {
                    // `@deck_cards.find{|c| c.joker?}`: a nil before the first joker raises.
                    if let Some(p) = self
                        .deck
                        .deck_cards
                        .iter()
                        .position(|c| self.cards[c.expect("undefined method `joker?' for nil:NilClass")].joker())
                    {
                        jac = self.deck.deck_cards.remove(p);
                    }
                }
                if top {
                    self.deck.deck_cards.push(jac);
                } else {
                    let mut i = self.rand(6);
                    let len = self.deck.deck_cards.len() as i64;
                    if len < i {
                        i = len - 1;
                    }
                    // insert(-1 - i, jac)
                    let n = -1 - i;
                    let pos = if n >= 0 { n } else { len + 1 + n };
                    self.deck.deck_cards.insert(pos as usize, jac);
                }
                V::I(1)
            }
            _ => panic!("Deck#{f} is not ported yet"),
        }
    }

    // ------------------------------------------------------- ActionCardEvent

    /// `refresh_values` (reload a rewritten card from the master data).
    fn refresh_values(&mut self, c: usize) {
        if self.cards[c].rewritten {
            // `self.refresh`: the row again from the database.
            let r = super::live::ac_refresh(&self.m, self.cards[c].id);
            let k = &mut self.cards[c];
            k.u_type = r.u_type;
            k.u_value = r.u_value;
            k.b_type = r.b_type;
            k.b_value = r.b_value;
            k.event_no = r.event_no;
            k.rewritten = false;
            if k.has_event {
                self.update_card_value(c, true);
            }
        }
    }

    /// ActionCardEvent#update_card_value.
    pub(crate) fn update_card_value(&mut self, c: usize, reset: bool) {
        let o = self.cards[c].owner.expect("card without owner");
        self.ev(Obj::Ent(o as u8), "update_card_value_event", vec![V::Card(c), V::B(reset)]);
        self.ev(Obj::Ent(1 - o as u8), "update_card_value_event", vec![V::Card(c), V::B(reset)]);
    }

    pub(crate) fn card_func(&mut self, c: usize, f: &str, args: Vec<V>) -> V {
        let o = Obj::Card(c as u16);
        let pow = action_event(self.cards[c].event_no).map(|e| e.1).unwrap_or(0);
        match f {
            "dealed" => {
                let V::Obj(Obj::Ent(e)) = args[0] else { panic!("dealed to {:?}", args[0]) };
                self.cards[c].owner = Some(e as usize);
                V::Obj(Obj::Ent(e))
            }
            "throwed" => {
                self.refresh_values(c);
                V::Nil
            }
            "droped" | "occur_defeat" | "idea" => V::Nil,
            "occur_chance" => {
                let p = pow;
                self.ev(o, "chance_event", vec![V::I(p)])
            }
            "occur_heal" => {
                let p = pow;
                self.ev(o, "heal_event", vec![V::I(p)])
            }
            "occur_damage" => {
                let p = pow;
                self.ev(o, "damage_event", vec![V::I(p)])
            }
            "occur_cure" => self.ev(o, "cure_event", vec![]),
            "occur_curse" => {
                let p = pow;
                self.ev(o, "curse_event", vec![V::I(p)])
            }
            "occur_chalice" => {
                self.ev(o, "chalice_event", vec![]);
                let p = pow;
                self.ev(o, "chance_event", vec![V::I(p)])
            }
            "occur_poison" => {
                self.ev(o, "poison_event", vec![]);
                let p = pow;
                self.ev(o, "curse_event", vec![V::I(p)])
            }
            "chance" => {
                let owner = self.cards[c].owner.unwrap();
                let drawn = self.draw_cards(Obj::Deck, args[0].i());
                for &d in &drawn {
                    self.ev(Obj::Ent(owner as u8), "dealed_event", vec![V::Card(d)]);
                }
                self.ev(Obj::Ent(owner as u8), "use_action_card_event", vec![V::Card(c)]);
                V::A(drawn.into_iter().map(V::Card).collect())
            }
            "curse" => {
                let owner = self.cards[c].owner.unwrap();
                let foe = 1 - owner;
                let mut aca = self.ents[foe].cards.clone();
                self.rng.shuffle(&mut aca);
                let v = args[0].i();
                for a in 0..v as usize {
                    if let Some(&k) = aca.get(a) {
                        let cur = self.ents[foe].current_chara_card_no;
                        self.chara_discard(foe, cur.idx(), foe, k);
                    }
                }
                self.ev(Obj::Ent(owner as u8), "use_action_card_event", vec![V::Card(c)]);
                V::I(v)
            }
            "heal" => {
                let owner = self.cards[c].owner.unwrap();
                let mut ret = V::Nil;
                if self.ents[owner].current_hit_point() < self.ents[owner].current_hit_point_max() {
                    ret = self.ev(Obj::Ent(owner as u8), "healed_event", vec![args[0].clone()]);
                }
                self.ev(Obj::Ent(owner as u8), "use_action_card_event", vec![V::Card(c)]);
                ret
            }
            "damage" => {
                let owner = self.cards[c].owner.unwrap();
                let cid = self.cur_chara(owner).row.charactor_id;
                if [71, 2171].contains(&cid) {
                    V::I(0)
                } else {
                    let ret = self.ev(Obj::Ent(owner as u8), "damaged_event", vec![args[0].clone()]);
                    self.ev(Obj::Ent(owner as u8), "use_action_card_event", vec![V::Card(c)]);
                    ret
                }
            }
            "cure" => {
                let owner = self.cards[c].owner.unwrap();
                let ret = self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                self.ev(Obj::Ent(owner as u8), "use_action_card_event", vec![V::Card(c)]);
                ret
            }
            "chalice" => {
                let owner = self.cards[c].owner.unwrap();
                self.ev(Obj::Ent(owner as u8), "cured_event", vec![])
            }
            "poison" => {
                let owner = self.cards[c].owner.unwrap();
                self.ev(Obj::Ent(1 - owner as u8), "cured_event", vec![])
            }
            _ => panic!("ActionCardEvent#{f} is not ported yet"),
        }
    }
}
