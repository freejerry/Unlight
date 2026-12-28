//! Reward (rule/reward.rb): the high-low bonus game a duel result offers.
//!
//! Each side of a finished MultiDuel gets one (`@alpha_reward`,
//! `@beta_reward`), with its own event context. What the game gives the
//! avatar (`@avatar.set_exp`, `get_item`, new CardInventory rows, ...) is
//! queued as [`RewardEffect`]s for the server to apply to the database, in
//! order, before the next `update`.

use std::sync::LazyLock;

use serde_json::Value;

use super::{CcRow, Obj, World, V};

pub(crate) static C: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../../../protocol/reward_constants.json")).unwrap());

fn int(name: &str) -> i64 {
    C[name].as_i64().unwrap_or_else(|| panic!("reward constant {name}"))
}

fn pairs(name: &str) -> Vec<[i64; 2]> {
    C[name].as_array().unwrap().iter().map(|p| [p[0].as_i64().unwrap(), p[1].as_i64().unwrap()]).collect()
}

fn odds(name: &str) -> Vec<(String, i64)> {
    C[name].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_i64().unwrap())).collect()
}

// Reward::EXP, GEM, ITEM, OWN_CARD, RANDOM_CARD, RARE_CARD, EVENT_CARD, WEAPON_CARD
pub const EXP: i64 = 0;
pub const GEM: i64 = 1;
pub const ITEM: i64 = 2;
pub const OWN_CARD: i64 = 3;
pub const RANDOM_CARD: i64 = 4;
pub const RARE_CARD: i64 = 5;
pub const EVENT_CARD: i64 = 6;
pub const WEAPON_CARD: i64 = 7;

pub const RESULT_1VS1_LOSE: i64 = 0;
pub const RESULT_1VS1_WIN: i64 = 1;
pub const RESULT_3VS3_LOSE: i64 = 2;
pub const RESULT_3VS3_WIN: i64 = 3;
pub const RESULT_CPU_LOSE: i64 = 4;
pub const RESULT_CPU_WIN: i64 = 5;

/// `RENAME_CHARACTORS`.
const RENAME_CHARACTORS: [i64; 1] = [9];
const HIGH_LOW_RARE_ITEMS: [i64; 6] = [10006, 10007, 10008, 10009, 10010, 10017];

/// A reward_datas row: exps, gems, item_id, item_num, own_card_lv,
/// own_card_num, random_card_rarity, random_card_num, rare_card_lv,
/// event_card_id, event_card_num, weapon_card_id, weapon_card_num.
#[derive(Clone, Copy, Debug, Default)]
pub struct RewardRow {
    pub exps: Option<i64>,
    pub gems: Option<i64>,
    pub item_id: Option<i64>,
    pub item_num: Option<i64>,
    pub own_card_lv: Option<i64>,
    pub own_card_num: Option<i64>,
    pub random_card_rarity: Option<i64>,
    pub random_card_num: Option<i64>,
    pub rare_card_lv: Option<i64>,
    pub event_card_id: Option<i64>,
    pub event_card_num: Option<i64>,
    pub weapon_card_id: Option<i64>,
    pub weapon_card_num: Option<i64>,
}

/// A chara_cards row as `get_search_card_id` filters it.
#[derive(Clone, Debug, Default)]
pub struct CcSearch {
    pub id: i64,
    pub name: Option<String>,
    pub rarity: Option<i64>,
    pub level: Option<i64>,
    pub charactor_id: Option<i64>,
}

/// What a reward does to its avatar (`@avatar.*`), in call order.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum RewardEffect {
    /// `set_exp(i)`.
    Exp(i64),
    /// `set_duel_deck_exp(i)`.
    DeckExp(i64),
    /// `set_gems(i)`.
    Gems(i64),
    /// `get_item(id)`.
    Item(Option<i64>),
    /// `get_slot_card(kind, id)`.
    SlotCard(i64, Option<i64>),
    /// `CardInventory.new` for each card in the binder, then the card
    /// achievement and level record checks; the new inventory ids go to
    /// `final_result.inv_ids`.
    CharaCards(Vec<Option<i64>>),
}

/// `@final_result`: `[nil, card, nil, step_num, inv_id]`.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct FinalResult {
    pub card: Option<Vec<Option<i64>>>,
    pub step_num: i64,
    pub inv_ids: Vec<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum Selected {
    Cancel,
    Retry,
    Reroll,
    Amend,
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct RewardSt {
    pl_deck: Vec<CcRow>,
    pl_cc: usize,
    /// Each deck card's `charactor` association once it has been read.
    pl_charactor_parent: std::collections::HashMap<usize, i64>,
    pub selected: Option<Selected>,
    pub finished: bool,
    pub candidate_list: Vec<Cand>,
    pub win_num: i64,
    pub duel_result: i64,
    win_skip: bool,
    initialized: bool,
    pub has_avatar: bool,
    pub challenged: Option<bool>,
    pub final_result: Option<FinalResult>,
    pub lose: bool,
    pub deck_exp_pow: i64,
    pub card_bonus_pow: i64,
    before_genre: Vec<String>,
    wild_items: Vec<(i64, [Option<i64>; 3])>,
    /// `[true]`, or `[won, got, next, bonus]`.
    high_low_result: (bool, Option<Cand>, Option<Cand>, Option<i64>),
    pub exp: f64,
    pub gems: f64,
    pub add_point: i64,
    pub total_exp: f64,
    pub total_gems: f64,
    first: bool,
    step_num: i64,
    step_min: i64,
    step_cap: i64,
    genre_odds: Vec<(String, i64)>,
    bottom_dice: Option<[i64; 2]>,
    result_dice: Option<[i64; 2]>,
    reroll: Option<bool>,
    pub effects: Vec<RewardEffect>,
}

/// A candidate `[genre, id, num]`; a NULL reward_datas column leaves nil in it.
pub type Cand = [Option<i64>; 3];

fn opt_v(x: Option<i64>) -> V {
    x.map_or(V::Nil, V::I)
}

fn card_v(c: &Cand) -> V {
    V::A(c.iter().map(|&x| opt_v(x)).collect())
}

fn dice_v(d: [i64; 2]) -> V {
    V::A(vec![V::I(d[0]), V::I(d[1])])
}

impl World {
    /// `Reward.new(pl_deck, foe_deck, duel_result, ai_type, duel_bonus, reward_level, wild_items_id)`:
    /// side `s`'s reward (its deck is `charas[s]`).
    pub(crate) fn reward_new(&mut self, s: usize, foe_len: usize, duel_result: i64, reward_level: i64, wild: bool) {
        self.init_events(Obj::Reward(s as u8));
        let pl_deck: Vec<CcRow> = self.charas[s].iter().map(|c| c.row.clone()).collect();
        let pl_cc = self.rand(pl_deck.len() as i64) as usize;
        self.rand(foe_len as i64);
        let mut r = RewardSt {
            pl_deck,
            pl_cc,
            pl_charactor_parent: Default::default(),
            selected: Some(Selected::Cancel),
            duel_result,
            deck_exp_pow: 1,
            card_bonus_pow: 1,
            high_low_result: (true, None, None, None),
            first: true,
            ..Default::default()
        };
        let wild_get = C["WILD_ITEM_GET"][duel_result as usize].as_bool().unwrap_or(false);
        let live = if wild && self.duel.wild_items_id != 0 { super::live::wild_items(self.duel.wild_items_id, wild_get) } else { None };
        if let Some(w) = live {
            if let Some(w) = w {
                r.wild_items = w;
            }
        } else if wild && wild_get && self.duel.wild_items.is_some() {
            r.wild_items = self.duel.wild_items.clone().unwrap();
        }
        let se = pairs("START_END_TABLE");
        let [start, end] = se[duel_result as usize];
        if reward_level == 0 {
            r.step_num = start;
            r.step_min = start;
            r.step_cap = end;
            r.genre_odds = odds("GENRE_ODDS");
        } else {
            let (win, lose) = (pairs("LEVEL_CAP_WIN"), pairs("LEVEL_CAP_LOSE"));
            let mut op = lose[1];
            if duel_result == RESULT_CPU_WIN {
                // LEVEL_CAP_WIN[reward_level]: a negative level counts from the end.
                if let Some(x) = crate::db::live_avatar::ruby_index(win.len(), reward_level).map(|i| win[i]) {
                    op = x;
                }
            } else if let Some(x) = crate::db::live_avatar::ruby_index(lose.len(), reward_level).map(|i| lose[i]) {
                op = x;
            }
            r.step_num = start + op[0];
            r.step_min = r.step_num;
            r.step_cap = if start + op[1] > end { end } else { start + op[1] };
            r.genre_odds = odds("GENRE_ODDS_QUEST");
        }
        self.rewards[s] = Some(r);
    }

    pub fn reward(&mut self, s: usize) -> &mut RewardSt {
        self.rewards[s].as_mut().expect("no reward")
    }

    /// `Avatar#set_reward(r, is_get_bp, channel_rule)`.
    pub fn set_reward(&mut self, s: usize, is_get_bp: i64) {
        let r = self.reward(s);
        r.has_avatar = true;
        if is_get_bp != 0 {
            r.deck_exp_pow = int("RADDER_DUEL_DECK_EXP_POW");
            r.card_bonus_pow = int("RADDER_DUEL_CARD_BONUS_POW");
        }
    }

    /// `Reward#update`.
    pub fn reward_update(&mut self, s: usize) {
        self.event_resume(Obj::Reward(s as u8));
    }

    /// `send_result_to_avatar(gems, exp)`.
    pub fn reward_send_result(&mut self, s: usize, gems: f64, exp: f64) {
        let r = self.reward(s);
        r.gems = gems;
        r.total_gems = gems;
        r.exp = exp;
        r.total_exp = exp;
    }

    pub(crate) fn reward_pred(&mut self, s: usize, m: &str) -> bool {
        let r = self.reward(s);
        match m {
            "finished" => r.finished,
            "challenged" => r.challenged == Some(true),
            "first?" => r.first,
            "exited?" => r.selected.is_some(),
            "not_win_skip" => !r.win_skip,
            "not_reroll?" => r.reroll != Some(true),
            _ => panic!("Reward#{m} is not ported"),
        }
    }

    pub(crate) fn reward_func(&mut self, s: usize, f: &str, args: Vec<V>) -> V {
        match f {
            "start" => self.final_result_v(s),
            "init" => {
                let r = self.reward(s);
                r.selected = None;
                r.finished = false;
                r.challenged = Some(false);
                V::B(false)
            }
            "candidate_cards_list" => {
                let c = self.candidate_cards(s);
                let bonus = self.reward(s).step_num - 3;
                V::A(vec![V::A(c.iter().map(card_v).collect()), V::I(bonus)])
            }
            "bottom_dice_num" => {
                let r = self.reward(s);
                if r.bottom_dice.is_some() && r.result_dice.is_some() {
                    r.bottom_dice = r.result_dice;
                }
                match self.reward(s).bottom_dice {
                    Some(d) => dice_v(d),
                    None => {
                        let d = [self.rand(6) + 1, self.rand(6) + 1];
                        let r = self.reward(s);
                        r.bottom_dice = Some(d);
                        r.result_dice = Some(d);
                        dice_v(d)
                    }
                }
            }
            "high_low" => {
                self.reward(s).reroll = Some(false);
                if self.reward(s).win_skip {
                    self.reward_skip(s);
                }
                self.high_low_v(s)
            }
            "exit" => {
                self.reward(s).first = false;
                V::B(false)
            }
            "up" | "down" => {
                self.ev(Obj::Reward(s as u8), "result_dice_event", vec![]);
                self.reward(s).challenged = Some(true);
                self.challenge(s, f);
                self.high_low_v(s)
            }
            "result_dice_num" => {
                let d = [self.rand(6) + 1, self.rand(6) + 1];
                self.reward(s).result_dice = Some(d);
                dice_v(d)
            }
            "cancel" => self.reward_cancel(s),
            "retry_reward" => {
                if self.reward(s).high_low_result.0 {
                    self.reward(s).selected = Some(Selected::Retry);
                }
                self.reward_update(s);
                V::Nil
            }
            "reroll" => {
                let r = self.reward(s);
                r.reroll = Some(true);
                r.selected = Some(Selected::Reroll);
                self.reward_update(s);
                V::B(true)
            }
            "amend" => {
                let v = args.first().map(V::i).unwrap_or(0);
                let r = self.reward(s);
                let b: i64 = r.bottom_dice.map_or(0, |d| d[0] + d[1]);
                let rr: i64 = r.result_dice.map_or(0, |d| d[0] + d[1]);
                if (b - rr).abs() <= v {
                    r.selected = Some(Selected::Amend);
                    r.win_skip = true;
                    self.reward_update(s);
                    V::B(true)
                } else {
                    V::B(false)
                }
            }
            _ => panic!("Reward#{f} is not ported"),
        }
    }

    fn high_low_v(&mut self, s: usize) -> V {
        let (ok, got, next, bonus) = self.reward(s).high_low_result;
        match bonus {
            None => V::A(vec![V::B(ok)]),
            Some(b) => V::A(vec![
                V::B(ok),
                got.as_ref().map_or(V::Nil, card_v),
                next.as_ref().map_or(V::Nil, card_v),
                V::I(b),
            ]),
        }
    }

    fn final_result_v(&mut self, s: usize) -> V {
        match &self.reward(s).final_result {
            None => V::Nil,
            Some(f) => V::A(vec![
                V::Nil,
                f.card.as_ref().map_or(V::Nil, |c| V::A(c.iter().map(|&x| opt_v(x)).collect())),
                V::Nil,
                V::I(f.step_num),
                V::A(f.inv_ids.iter().map(|&x| V::I(x)).collect()),
            ]),
        }
    }

    /// `skip`.
    fn reward_skip(&mut self, s: usize) {
        let r = self.reward(s);
        r.challenged = Some(true);
        r.win_skip = false;
        self.challenge(s, "skip");
        self.reward_update(s);
    }

    /// `challenge(sym)`.
    fn challenge(&mut self, s: usize, sym: &str) {
        let r = self.reward(s);
        let b: i64 = r.bottom_dice.map_or(0, |d| d[0] + d[1]);
        let rr: i64 = r.result_dice.map_or(0, |d| d[0] + d[1]);
        let won = match sym {
            "up" => b <= rr,
            "down" => b >= rr,
            _ => true,
        };
        let bonus = r.step_num - 3;
        if won {
            r.win_num += 1;
            let got = r.candidate_list.get(r.win_num as usize).copied();
            r.lose = false;
            r.high_low_result = (true, got, r.candidate_list.last().copied(), Some(bonus));
        } else {
            r.lose = true;
            r.high_low_result = (false, None, None, Some(bonus));
        }
    }

    /// `cancel`.
    fn reward_cancel(&mut self, s: usize) -> V {
        let r = self.reward(s);
        if r.lose {
            r.final_result = Some(FinalResult { card: Some(vec![]), step_num: r.step_num, inv_ids: vec![] });
        } else {
            if r.has_avatar {
                let cc = match r.candidate_list.get(r.win_num as usize) {
                    Some(c) => *c,
                    None => *r.candidate_list.last().expect("undefined method `[]' for nil:NilClass"),
                };
                r.add_point = 0;
                // `cc[2] - 100` and `cc[2].times` raise on nil.
                let num = |op: &str| cc[2].unwrap_or_else(|| panic!("undefined method `{op}' for nil:NilClass"));
                match cc[0] {
                    Some(EXP) => {
                        let add = (r.exp * ((num("-") - 100) as f64 * 0.01)).trunc() as i64;
                        r.add_point = add;
                        r.effects.push(RewardEffect::Exp(add));
                        r.effects.push(RewardEffect::DeckExp(add * r.deck_exp_pow));
                        r.total_exp = r.exp + add as f64;
                    }
                    Some(GEM) => {
                        let add = (r.gems * ((num("-") - 100) as f64 * 0.01)).trunc() as i64;
                        r.add_point = add;
                        r.effects.push(RewardEffect::Gems(add));
                        r.total_gems = r.gems + add as f64;
                    }
                    Some(ITEM) => {
                        for _ in 0..num("times") {
                            r.effects.push(RewardEffect::Item(cc[1]));
                        }
                    }
                    Some(EVENT_CARD) => {
                        for _ in 0..num("times") {
                            r.effects.push(RewardEffect::SlotCard(int("SCT_EVENT"), cc[1]));
                        }
                    }
                    Some(WEAPON_CARD) => {
                        for _ in 0..num("times") {
                            r.effects.push(RewardEffect::SlotCard(int("SCT_WEAPON"), cc[1]));
                        }
                    }
                    _ => {
                        let n = num("times").max(0) as usize;
                        r.effects.push(RewardEffect::CharaCards(vec![cc[1]; n]));
                    }
                }
            }
            let card = r.candidate_list.get(r.win_num as usize).map(|c| c.to_vec());
            r.final_result = Some(FinalResult { card, step_num: r.step_num, inv_ids: vec![] });
        }
        let r = self.reward(s);
        r.selected = Some(Selected::Cancel);
        r.finished = true;
        self.final_result_v(s)
    }

    /// `candidate_cards`.
    fn candidate_cards(&mut self, s: usize) -> Vec<Cand> {
        let mut ret = vec![];
        if !self.reward(s).initialized {
            // CHARA_VOTE_EVENT is false in the shipped locale.
            for _ in 0..4 {
                let c = self.get_candidate(s);
                ret.push(c);
            }
            self.reward(s).initialized = true;
        } else {
            let c = self.get_candidate(s);
            ret.push(c);
        }
        self.reward(s).candidate_list.extend(ret.iter().copied());
        ret
    }

    /// `select_genre`.
    fn select_genre(&mut self, s: usize) -> String {
        let r = self.reward(s);
        let mut cur = r.genre_odds.clone();
        for g in &r.before_genre {
            if let Some(p) = cur.iter().position(|x| &x.0 == g) {
                cur.remove(p);
            }
        }
        let num: i64 = cur.iter().map(|x| x.1).sum();
        let rv = self.rand(num);
        let mut b = 0;
        for (k, v) in cur {
            if rv < b + v {
                let r = self.reward(s);
                r.before_genre.push(k.clone());
                if r.before_genre.len() > 2 {
                    r.before_genre.remove(0);
                }
                return k;
            }
            b += v;
        }
        panic!("select_genre found no genre")
    }

    fn reward_data(&self, step: i64) -> RewardRow {
        super::live::reward(&self.m, step)
    }

    /// `get_candidate`.
    fn get_candidate(&mut self, s: usize) -> Cand {
        let mut g = self.select_genre(s);
        let ret = loop {
            let step = self.reward(s).step_num;
            let ret = match g.as_str() {
                "exp" => [Some(EXP), Some(0), self.reward_data(step).exps],
                "gem" => [Some(GEM), Some(0), self.reward_data(step).gems],
                "item" => {
                    [Some(ITEM), self.reward_data(step).item_id, self.reward_data(step).item_num]
                }
                "own_card" => {
                    let lv = self.reward_data(step).own_card_lv;
                    let id = self.get_own_card_id(s, lv);
                    // `own_card_num * @card_bonus_pow`
                    let num = self.reward_data(step).own_card_num.unwrap_or_else(|| panic!("undefined method `*' for nil:NilClass"));
                    [Some(OWN_CARD), Some(id), Some(num * self.reward(s).card_bonus_pow)]
                }
                "random_card" => {
                    let rare = self.reward_data(step).random_card_rarity;
                    let id = self.get_random_card_id(s, rare);
                    [Some(RANDOM_CARD), Some(id), self.reward_data(step).random_card_num]
                }
                "rare_card" => {
                    let id = self.get_own_rare_card_id(s);
                    [Some(RARE_CARD), Some(id), self.reward_data(step).rare_card_lv]
                }
                "event_card" => {
                    [Some(EVENT_CARD), self.reward_data(step).event_card_id, self.reward_data(step).event_card_num]
                }
                "weapon_card" => {
                    [Some(WEAPON_CARD), self.reward_data(step).weapon_card_id, self.reward_data(step).weapon_card_num]
                }
                "wild_item" => {
                    let r = self.reward(s);
                    let mut ret = [Some(0); 3];
                    for (st, item) in &r.wild_items {
                        if st + r.step_min == step {
                            ret = *item;
                        }
                    }
                    ret
                }
                _ => unreachable!(),
            };
            // `ret[2] == 0`: nil is not 0, so a nil count is taken.
            if ret[2] == Some(0) {
                // reselect_genre
                self.reward(s).before_genre.pop();
                g = self.select_genre(s);
            } else {
                break ret;
            }
        };
        let r = self.reward(s);
        if r.step_num < r.step_cap {
            r.step_num += 1;
        }
        ret
    }

    /// `update_chara_card`.
    fn update_chara_card(&mut self, s: usize) {
        let n = self.reward(s).pl_deck.len() as i64;
        let i = self.rand(n) as usize;
        self.reward(s).pl_cc = i;
    }

    fn pl_cc(&mut self, s: usize) -> CcRow {
        let r = self.reward(s);
        r.pl_deck.get(r.pl_cc).cloned().expect("undefined method for nil:NilClass (@pl_cc)")
    }

    /// `CharaCard#parent_id`.
    fn cc_parent_id(&mut self, s: usize, c: &CcRow) -> i64 {
        // `self.charactor` loads the association once per card object.
        let k = self.reward(s).pl_cc;
        let p = match self.reward(s).pl_charactor_parent.get(&k) {
            Some(p) => *p,
            None => {
                let p = super::live::charactor_parent(&self.m, c.charactor_id);
                self.reward(s).pl_charactor_parent.insert(k, p);
                p
            }
        };
        if p == 0 { c.charactor_id } else { p }
    }

    /// `kind == CC_KIND_CHARA ? charactor_id : base_charactor_id`.
    fn search_cid(&mut self, s: usize, c: &CcRow) -> i64 {
        if c.kind == int("CC_KIND_CHARA") {
            c.charactor_id
        } else if c.kind == int("CC_KIND_REBORN_CHARA") {
            let off = int("CHARACTOR_ID_OFFSET_REBORN");
            if c.charactor_id > off { c.charactor_id - off } else { c.charactor_id }
        } else {
            self.cc_parent_id(s, c)
        }
    }

    /// `get_own_card_id(dec)`.
    fn get_own_card_id(&mut self, s: usize, dec: Option<i64>) -> i64 {
        self.update_chara_card(s);
        let c = self.pl_cc(s);
        // `@pl_cc.level + dec`
        let dec = dec.unwrap_or_else(|| panic!("nil can't be coerced into Integer"));
        let level = (c.level + dec).max(1);
        let cid = self.search_cid(s, &c);
        if c.kind == int("CC_KIND_RENTAL") {
            self.rand(5) * 10 + 1
        } else if c.rarity <= 5 || dec != 0 {
            self.get_search_card_id(Some(&c.name), level, Some((1, 5)), cid)
        } else {
            HIGH_LOW_RARE_ITEMS[self.rand(HIGH_LOW_RARE_ITEMS.len() as i64) as usize]
        }
    }

    /// `get_own_rare_card_id`.
    fn get_own_rare_card_id(&mut self, s: usize) -> i64 {
        self.update_chara_card(s);
        let c = self.pl_cc(s);
        if c.kind == int("CC_KIND_RENTAL") {
            self.rand(5) * 10 + 1
        } else {
            let cid = self.search_cid(s, &c);
            self.get_search_card_id(Some(&c.name), 1, Some((6, 8)), cid)
        }
    }

    /// `get_random_card_id(rare)`.
    fn get_random_card_id(&mut self, s: usize, rare: Option<i64>) -> i64 {
        self.update_chara_card(s);
        // `filter(:rarity => nil)` is `rarity IS NULL`.
        self.get_search_card_id(None, 1, rare.map(|r| (r, r)), 0)
    }

    /// `get_search_card_id(n, level, rare, charactor_id)`.
    fn get_search_card_id(&mut self, n: Option<&str>, level: i64, rare: Option<(i64, i64)>, charactor_id: i64) -> i64 {
        let off = int("CHARACTOR_ID_OFFSET_REBORN");
        let cid = if charactor_id > off { charactor_id - off } else { charactor_id };
        let name: Option<String> = match n {
            Some(_) if RENAME_CHARACTORS.contains(&cid) => super::live::charactor_name(&self.m, cid),
            Some(n) => Some(n.to_string()),
            None => None,
        };
        if let Some((all, count)) = super::live::cc_search(name.as_deref(), level, rare, cid) {
            let i = self.rand(count) as usize;
            return all.get(i).copied().unwrap_or(1);
        }
        let cards: Vec<i64> = self
            .m
            .cc_search
            .iter()
            // SQL: a NULL column matches no `=` or range, only `IS NULL`.
            .filter(|c| match rare {
                Some((lo, hi)) => c.rarity.is_some_and(|r| (lo..=hi).contains(&r)),
                None => c.rarity.is_none(),
            } && c.level == Some(level))
            .filter(|c| match &name {
                Some(nm) => (1..=1000).contains(&c.id) && c.name.as_deref() == Some(nm.as_str()) && c.charactor_id == Some(cid),
                None => (1..=200).contains(&c.id),
            })
            .map(|c| c.id)
            .collect();
        let i = self.rand(cards.len() as i64) as usize;
        cards.get(i).copied().unwrap_or(1)
    }
}
