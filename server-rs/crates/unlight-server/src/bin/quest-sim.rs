//! Plays quest duels in process, without sockets or clocks, for the play
//! searches of tools/compare/plans (a found play is then replayed on the real
//! Rust server and on the original Ruby server).
//!
//!   quest-sim <db> <duel.json> <duel seed>   (duel.json = UNLIGHT_DUMP_DUEL of the quest server)
//!
//! One JSON job per stdin line, one JSON result per stdout line:
//!   {"id": .., "script": {"<turn>": {"raw": [..], "raw_attack": [..], "raw_defense": [..], "dir": 0, "dump": [ids]}},
//!    "policy": {"seed": 1, "stay": 100, "defense": 60, "skip": 30, "dump_event": 50, "dump": 0},
//!    "exit_turn": 0, "stop_turn": 0, "keep": ["sc_deck_init_event", ..]}
//! A turn the script lists is played as written (requests in the probe's `name=a,b` form); the others by the random policy.

use std::io::BufRead;
use std::sync::Arc;

use serde_json::{json, Value as J};
use unlight_protocol::quest::{RECEIVE_TABLE, SEND_TABLE};
use unlight_protocol::wire::Value;
use unlight_server::db::{self, duel_load};
use unlight_server::duel_ctrl::{self, MSG_FINISH, RULE_3VS3};
use unlight_server::rule::duel::{AiType, DuelParams, BATTLE_TIMEOUT_TURN};
use unlight_server::rule::{Master, Obj, RubyRandom, World, V};

struct Sim {
    w: Box<World>,
    turn: i64,
    job: J,
    rng: u64,
    dead: i64,
    commands: Vec<J>,
    replies: Vec<J>,
    decks: Vec<Vec<i64>>,
    turns: serde_json::Map<String, J>,
    done: bool,
}

impl Sim {
    fn roll(&mut self, n: u64) -> u64 {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        (self.rng >> 11) % n
    }

    fn knob(&self, k: &str, d: u64) -> u64 {
        self.job["policy"][k].as_u64().unwrap_or(d)
    }

    fn deck_ids(&self) -> Vec<i64> {
        self.w.deck.deck_cards.iter().rev().flatten().map(|c| self.w.cards[*c].id).collect()
    }

    fn hand(&self, e: usize) -> Vec<(i64, bool)> {
        self.w.ents[e].cards.iter().map(|c| (self.w.cards[*c].id, self.w.cards[*c].dir.unwrap_or(true))).collect()
    }

    fn face(&self, id: i64, up: bool) -> i64 {
        let c = self.w.cards.iter().find(|c| c.id == id).unwrap();
        if up { c.u_type } else { c.b_type }
    }

    fn apply(&mut self, spec: &str) {
        let (name, args) = spec.split_once('=').unwrap_or((spec, ""));
        let a: Vec<&str> = if args == ";" || args.is_empty() { vec![] } else { args.split(',').collect() };
        let i = |k: usize| a[k].parse::<i64>().unwrap();
        let b = |k: usize| a[k] == "true";
        let fields: Vec<J> = if args == ";" { vec![json!(";")] } else { a.iter().map(|x| x.parse::<i64>().map(J::from).unwrap_or_else(|_| J::from(*x == "true"))).collect() };
        let op = RECEIVE_TABLE.iter().find(|c| c.name == name).map(|c| c.id).unwrap_or(0);
        self.commands.push(json!({"turn": self.turn, "opcode": op, "name": name, "fields": fields}));
        let e = Obj::Ent(0);
        let ids = |c: i64| V::A(vec![V::I(c)]);
        let dirs = |d: bool| V::A(vec![V::B(d)]);
        let w = &mut self.w;
        match name {
            "cs_start_ok" => w.ents[0].start_ok = true,
            "cs_set_direction" => drop(w.ev(e, "set_direction_action", vec![V::I(i(0))])),
            "cs_move_card_add" => drop(w.ev(e, "move_card_add_action", vec![ids(i(0)), dirs(b(2)), V::I(i(1))])),
            "cs_init_done" => drop(w.ev(e, "init_done_action", vec![])),
            "cs_attack_card_add" => drop(w.ev(e, "attack_card_add_action", vec![ids(i(0)), dirs(b(2))])),
            "cs_deffence_card_add" => drop(w.ev(e, "deffence_card_add_action", vec![ids(i(0)), dirs(b(2))])),
            "cs_attack_done" => drop(w.ev(e, "attack_done_action", vec![])),
            "cs_deffence_done" => drop(w.ev(e, "deffence_done_action", vec![])),
            "cs_card_rotate" => drop(w.ev(e, "card_rotate_action", vec![V::I(i(0)), V::I(i(1)), V::I(i(2)), V::B(b(3))])),
            "cs_chara_change" => drop(w.ev(e, "chara_change_action", vec![V::I(i(0))])),
            other => panic!("unknown request {other}"),
        }
    }

    fn scripted(&self, key: &str) -> Option<Vec<String>> {
        let t = self.job["script"].get(self.turn.to_string())?;
        Some(match t.get(key).and_then(|r| r.as_array()) {
            Some(raw) => raw.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
            None if key == "raw" => {
                let mut out = vec![format!("cs_set_direction={}", t["dir"].as_i64().unwrap_or(0))];
                let dump: Vec<i64> = t["dump"].as_array().map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
                let mut k = 0;
                for (id, up) in self.hand(0) {
                    if dump.contains(&id) {
                        out.push(format!("cs_move_card_add={id},{k},{up}"));
                        k += 1;
                    }
                }
                out.push("cs_init_done=;".into());
                out
            }
            None if key == "raw_attack" => vec!["cs_attack_done=;".into()],
            None => vec!["cs_deffence_done=;".into()],
        })
    }

    fn react(&mut self, name: &str, vals: &[Value]) -> Vec<String> {
        let b0 = matches!(vals.first(), Some(Value::Boolean(true)));
        match name {
            "sc_duel_move_card_drop_phase_start" => {
                if let Some(s) = self.scripted("raw") {
                    return s;
                }
                let stay = self.knob("stay", 100);
                let dir = if self.roll(100) < stay { 0 } else if self.roll(100) < 50 { 1 } else { 2 };
                let mut out = vec![format!("cs_set_direction={dir}")];
                let (de, da) = (self.knob("dump_event", 0), self.knob("dump", 0));
                let mut k = 0;
                for (id, up) in self.hand(0) {
                    if self.roll(100) < if id > 60 { de } else { da } {
                        out.push(format!("cs_move_card_add={id},{k},{up}"));
                        k += 1;
                    }
                }
                out.push("cs_init_done=;".into());
                out
            }
            "sc_duel_attack_card_drop_phase_start" if b0 => {
                if let Some(s) = self.scripted("raw_attack") {
                    return s;
                }
                let mut out = Vec::new();
                let (atk, skip) = (self.knob("attack", 0), self.knob("attack_skip", 50));
                if self.roll(100) < atk {
                    let want = if self.w.ents[0].distance <= 1 { 1 } else { 2 };
                    let hand = self.hand(0);
                    let mut left: Vec<i64> = hand.iter().map(|h| h.0).collect();
                    let mut k = 0;
                    for (id, up) in hand {
                        let face = if self.face(id, up) == want { Some(up) } else if self.face(id, !up) == want { Some(!up) } else { None };
                        let hold = self.roll(100) < skip;
                        let Some(face) = face else { continue };
                        if hold {
                            continue;
                        }
                        let pos = left.iter().position(|i| *i == id).unwrap_or(0);
                        if face != up {
                            out.push(format!("cs_card_rotate={id},0,{pos},{face}"));
                        }
                        out.push(format!("cs_attack_card_add={id},{k},{face}"));
                        left.remove(pos);
                        k += 1;
                    }
                }
                out.push("cs_attack_done=;".into());
                out
            }
            "sc_duel_deffence_card_drop_phase_start" if b0 => {
                if let Some(s) = self.scripted("raw_defense") {
                    return s;
                }
                let mut out = Vec::new();
                let (def, skip) = (self.knob("defense", 100), self.knob("skip", 12));
                if self.roll(100) < def {
                    let hand = self.hand(0);
                    let mut left: Vec<i64> = hand.iter().map(|h| h.0).collect();
                    let mut k = 0;
                    for (id, up) in hand {
                        let face = if self.face(id, up) == 3 { Some(up) } else if self.face(id, !up) == 3 { Some(!up) } else { None };
                        let hold = self.roll(100) < skip;
                        let Some(face) = face else { continue };
                        if hold {
                            continue;
                        }
                        let pos = left.iter().position(|i| *i == id).unwrap_or(0);
                        if face != up {
                            out.push(format!("cs_card_rotate={id},0,{pos},{face}"));
                        }
                        out.push(format!("cs_deffence_card_add={id},{k},{face}"));
                        left.remove(pos);
                        k += 1;
                    }
                }
                out.push("cs_deffence_done=;".into());
                out
            }
            "sc_duel_chara_change_phase_start" if !b0 => vec!["cs_chara_change=0".into()],
            "sc_duel_dead_chara_change_phase_start" if !b0 => {
                self.dead += 1;
                vec![format!("cs_chara_change={}", self.dead)]
            }
            _ => vec![],
        }
    }

    /// Records what the controller queued and answers the prompts, like a client that replies at once.
    fn pump(&mut self) {
        loop {
            let msgs = std::mem::take(&mut duel_ctrl::ctrl(&mut self.w).out);
            if msgs.is_empty() || self.done {
                return;
            }
            for (name, vals) in msgs {
                if name == MSG_FINISH {
                    self.done = true;
                    return;
                }
                let Some(def) = SEND_TABLE.iter().find(|c| c.name == name) else { continue };
                let fields: Vec<J> = vals
                    .iter()
                    .map(|v| match v {
                        Value::String(b) => J::from(String::from_utf8_lossy(b).into_owned()),
                        Value::Int(i) => J::from(*i as i32 as i64),
                        Value::Char(i) => J::from(*i as i64),
                        Value::Boolean(b) => J::from(*b),
                        Value::Nil => J::Null,
                    })
                    .collect();
                // `"keep": [names]` limits the replies in the result (searches only need a few).
                if self.job["keep"].as_array().map_or(true, |k| k.iter().any(|x| x.as_str() == Some(name))) {
                    self.replies.push(json!({"opcode": def.id, "name": name, "fields": fields}));
                }
                match name {
                    "sc_duel_start_turn_phase" => self.turn = fields[0].as_i64().unwrap_or(0),
                    "sc_deck_init_event" => self.decks.push(self.deck_ids()),
                    "sc_duel_move_card_drop_phase_start" => {
                        // Key order of the AI's move values (old entries stay, so it decides the play order).
                        let mvk = self.w.debug_ai_move_keys();
                        let hp = |e: usize| self.w.ents[e].hit_points.iter().map(|h| format!("{h:?}")).collect::<Vec<_>>();
                        let snap = json!({"stock": self.w.deck.deck_cards.len(), "used": self.w.deck.used.len(), "me": self.hand(0), "foe": self.hand(1),
                            "hp": hp(0), "foe_hp": hp(1), "cur": self.w.ents[0].current_chara_card_no.idx(), "dist": self.w.ents[0].distance, "mvk": mvk});
                        self.turns.insert(self.turn.to_string(), snap);
                        let x = self.job["exit_turn"].as_i64().unwrap_or(0);
                        if x > 0 && self.turn >= x {
                            self.done = true;
                            return;
                        }
                    }
                    "sc_duel_determine_move_phase" => {
                        let x = self.job["stop_turn"].as_i64().unwrap_or(0);
                        if x > 0 && self.turn >= x {
                            self.turns.insert(format!("{}m", self.turn), json!({"stock": self.w.deck.deck_cards.len(), "foe": self.hand(1), "me": self.hand(0)}));
                            self.done = true;
                            return;
                        }
                    }
                    _ => {}
                }
                for spec in self.react(name, &vals) {
                    self.w.now += 1000;
                    self.apply(&spec);
                }
            }
        }
    }
}

fn run(m: &Arc<Master>, p: &DuelParams, seed: u64, job: J) -> J {
    let mut w = Box::new(World::new_multi_duel(m.clone(), RubyRandom::new(seed), 1_700_000_000_000_000, p.clone()));
    duel_ctrl::set_duel_handler(&mut w, 0, RULE_3VS3);
    let pseed = job["policy"]["seed"].as_u64().unwrap_or(1).wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut s = Sim { w, turn: 0, job, rng: pseed, dead: 0, commands: vec![], replies: vec![], decks: vec![], turns: Default::default(), done: false };
    s.decks.push(s.deck_ids());
    s.w.ev(Obj::Duel, "three_to_three_duel", vec![]);
    s.pump();
    s.apply("cs_start_ok");
    s.pump();
    let mut tick: u64 = 0;
    while !s.done && tick < 400_000 {
        tick += 1;
        s.w.now += 100_000;
        if tick % 3 == 0 {
            let _ = s.w.duel_update_rescued();
            s.pump();
        }
        if tick % 10 == 0 && !s.done {
            let _ = s.w.ai_update_rescued();
            s.pump();
        }
    }
    json!({"id": s.job["id"], "ticks": tick, "commands": s.commands, "replies": s.replies, "decks": s.decks, "turns": s.turns})
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    // Decks load through the model cache: an offline run keeps it in the database.
    if std::env::var_os("UNLIGHT_MEMCACHE").is_none() {
        unsafe { std::env::set_var("UNLIGHT_MEMCACHE", "sqlite") };
    }
    let pool = db::connect(&args[1]).await?;
    db::cache::ensure(&pool).await?;
    let d: J = serde_json::from_str(&std::fs::read_to_string(&args[2])?)?;
    let seed: u64 = args[3].parse()?;
    let m = Arc::new(duel_load::load_master(&pool).await?);
    let i = |k: &str| d[k].as_i64().unwrap_or(0);
    let arr = |k: &str| -> [i64; 3] { [d[k][0].as_i64().unwrap_or(0), d[k][1].as_i64().unwrap_or(0), d[k][2].as_i64().unwrap_or(0)] };
    let p = DuelParams {
        names: [d["name"].as_str().unwrap_or("").to_string(), "Unlight::AI".into()],
        decks: [duel_load::load_deck(&pool, &m, i("pl_deck"), AiType::QuestAi).await?, duel_load::load_deck(&pool, &m, i("cpu_deck"), AiType::QuestAi).await?],
        rule: RULE_3VS3,
        is_get_bp: true,
        ai: AiType::QuestAi,
        stage: i("stage") as usize,
        hp_sets: [arr("dmg"), arr("foe_dmg")],
        bonus_level: i("bonus"),
        wild_items_id: 0,
        timeout_turn: BATTLE_TIMEOUT_TURN,
        ai_rank: i("ai_rank"),
        ups: arr("ups"),
        wild_items: None,
    };
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let job: J = serde_json::from_str(&line)?;
        // The duel engine reports Ruby exceptions as panics; keep them out of the result stream.
        println!("{}", run(&m, &p, seed, job));
    }
    Ok(())
}
