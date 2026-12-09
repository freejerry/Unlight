//! Port of `protocol/watchserver.rb` + `controller/watch_controller.rb`
//! (`WatchServer`, port 12080), with the watching half of
//! `model/watch_duel.rb` and `model/watch_real_duel.rb`.
//!
//! A spectator asks for a match by its uid (`cs_watch_start`). The Game
//! server has cached the players of the match and every command its
//! initiator's controller handled (`db::watch_duel`). `WatchRealDuel` replays
//! those commands to rebuild the board so far, and turns it into a short list
//! of set-up commands. Every second (`all_duel_update`) each spectator that
//! asked for the commands (`cs_watch_command_get_start`) gets up to ten more,
//! which are dispatched to the handler of the same name
//! (`self.send(cmd[:func], cmd[:args])`) and sent as the duel commands of the
//! Game protocol.
//!
//! The cached arguments are Ruby values; here they are JSON
//! (`serde_json::Value`) and converted the way the Ruby code would: `pack`
//! for the wire fields and `to_s`/`join` for the message strings. Where Ruby
//! raises (a missing method, `nil[]`, a wrong type for `pack`) an error is
//! returned and the caller drops the rest of the work, as the `rescue` of the
//! command loop and the timer did.
//!
//! The spectator's own `MultiDuel` never starts (it waits for `start_ok`); it
//! is still built, because it draws random numbers before the start dialogue
//! is chosen, and gives the deck sizes and avatar names.

use std::sync::Arc;
use std::time::Duration;

use anyhow::bail;
use serde_json::{json, Value as J};
use sqlx::SqlitePool;
use unlight_protocol::watch::{send, Request, SEND_TABLE};
use unlight_protocol::wire::{Side, Writer};
use unlight_protocol::Inbound;

use crate::db::cache;
use crate::db::duel_load;
use crate::db::live_avatar::ruby_index;
use crate::db::match_log::MatchLog;
use crate::db::watch_duel::{DUEL_ABORT_FUNC_STR, DUEL_FINISH_FUNC_STR};
use crate::duel_ctrl::{RULE_1VS1, RULE_3VS3};
use crate::net::{ConnCtx, Service};
use crate::rule::chara::{
    STATE_ATK_DOWN, STATE_ATK_UP, STATE_BERSERK, STATE_BIND, STATE_CHAOS, STATE_CONTROL, STATE_CURSE, STATE_DEAD_COUNT, STATE_DEF_DOWN,
    STATE_DEF_UP, STATE_MOVE_DOWN, STATE_MOVE_UP, STATE_PARALYSIS, STATE_POISON, STATE_POISON2, STATE_REGENE, STATE_SEAL,
    STATE_STATE_DOWN, STATE_STIGMATA, STATE_STONE, STATE_STOP, STATE_UNDEAD, STATE_UNDEAD2,
};
use crate::rule::duel::{AiType, DeckIn, DuelParams, BATTLE_TIMEOUT_TURN};
use crate::rule::entrant::Weapon;
use crate::rule::{Master, World};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};
use crate::time;

/// `WATCH_MODE_ON`.
const WATCH_MODE_ON: bool = true;
const PLAYER_MATCH: i64 = 0;
const ROLE_CPU: i64 = 4;
const ERROR_GAME_QUIT: u32 = 4;
const ERROR_GAME_ABORT: u32 = 5;

const DUEL_MSGDLG_WATCH_START: i64 = 1;
const DUEL_MSGDLG_DUEL_START: i64 = 2;
const DUEL_MSGDLG_M_DUEL_START: i64 = 3;
const DUEL_MSGDLG_CHANGE_CHARA: i64 = 6;
const DUEL_MSGDLG_TURN_END: i64 = 9;
const DUEL_MSGDLG_AVOID_DAMAGE: i64 = 21;
const DUEL_NAME_WATCH: &str = crate::duel_ctrl::DUEL_NAME_WATCH;

/// `WatchDuel::UPDATE_COMMAND_MAX`, `COMMAND_WAIT_SET_CNT`, `COMMAND_ACT_WAIT_CNT`.
const UPDATE_COMMAND_MAX: usize = 10;
const COMMAND_WAIT_SET_CNT: usize = 3;
const COMMAND_ACT_WAIT_CNT: i64 = 1;

// ---------------------------------------------------------------- Ruby values

fn nil_method(m: &str, v: &J) -> anyhow::Error {
    anyhow::anyhow!("undefined method `{m}' for {}", class_of(v))
}

fn class_of(v: &J) -> &'static str {
    match v {
        J::Null => "nil:NilClass",
        J::Bool(true) => "true:TrueClass",
        J::Bool(false) => "false:FalseClass",
        J::Number(n) if n.is_f64() => "Float",
        J::Number(_) => "Integer",
        J::String(_) => "String",
        J::Array(_) => "Array",
        J::Object(_) => "Object",
    }
}

/// `v[k]`.
fn ix(v: &J, k: usize) -> anyhow::Result<J> {
    Ok(match v {
        J::Array(a) => a.get(k).cloned().unwrap_or(J::Null),
        J::String(s) => s.chars().nth(k).map(|c| J::String(c.to_string())).unwrap_or(J::Null),
        J::Number(n) if n.is_i64() || n.is_u64() => J::from((n.as_i64().unwrap_or(0) >> k.min(63)) & 1),
        J::Object(_) => J::Null,
        other => return Err(nil_method("[]", other)),
    })
}

fn ix2(v: &J, a: usize, b: usize) -> anyhow::Result<J> {
    ix(&ix(v, a)?, b)
}

fn truthy(v: &J) -> bool {
    !matches!(v, J::Null | J::Bool(false))
}

/// An Integer, as arithmetic and `times` need.
fn int(v: &J) -> anyhow::Result<i64> {
    match v.as_i64() {
        Some(i) => Ok(i),
        None => bail!("no implicit conversion of {} into Integer", class_of(v)),
    }
}

/// `v.length`.
fn length(v: &J) -> anyhow::Result<usize> {
    match v {
        J::Array(a) => Ok(a.len()),
        J::String(s) => Ok(s.chars().count()),
        J::Object(o) => Ok(o.len()),
        other => Err(nil_method("length", other)),
    }
}

/// `str.split(",").size` (trailing empty fields are dropped).
fn split_size(v: &J) -> anyhow::Result<usize> {
    let J::String(s) = v else { return Err(nil_method("split", v)) };
    let mut parts: Vec<&str> = s.split(',').collect();
    while parts.last() == Some(&"") {
        parts.pop();
    }
    Ok(parts.len())
}

/// Ruby `==` between two cached values.
fn eq(a: &J, b: &J) -> bool {
    match (a, b) {
        (J::Number(x), J::Number(y)) => x.as_f64() == y.as_f64(),
        _ => a == b,
    }
}

fn float_s(f: f64) -> String {
    crate::rule::num::ruby_float_to_s(f)
}

/// `to_s` as `Array#join` applies it (arrays are joined recursively).
fn to_s(v: &J) -> String {
    match v {
        J::Null => String::new(),
        J::Bool(b) => b.to_string(),
        J::Number(n) => match n.as_i64() {
            Some(i) => i.to_string(),
            None => float_s(n.as_f64().unwrap_or(0.0)),
        },
        J::String(s) => s.clone(),
        J::Array(a) => a.iter().map(to_s).collect::<Vec<_>>().join(","),
        J::Object(_) => inspect(v),
    }
}

/// `inspect` (what `"#{array}"` gives).
fn inspect(v: &J) -> String {
    match v {
        J::Null => "nil".into(),
        J::String(s) => format!("{s:?}"),
        J::Array(a) => format!("[{}]", a.iter().map(inspect).collect::<Vec<_>>().join(", ")),
        J::Object(o) => match o.get("ActionCard") {
            Some(id) => format!("#<Unlight::ActionCard @values={{:id=>{}}}>", to_s(id)),
            None => format!("{{{}}}", o.iter().map(|(k, x)| format!("{k:?}=>{}", inspect(x))).collect::<Vec<_>>().join(", ")),
        },
        other => to_s(other),
    }
}

/// `"#{v}"`.
fn interp(v: &J) -> String {
    match v {
        J::Array(_) | J::Object(_) => inspect(v),
        other => to_s(other),
    }
}

/// `[v].pack('N')` / `pack('c')`.
fn pack_int(v: &J) -> anyhow::Result<i64> {
    match v {
        // The packers keep the low bits, so an Integer past 64 bits gives its low 64 bits
        // (two's complement), as Ruby's bignum `pack` does.
        J::Number(n) => match (n.as_i64(), n.as_u64()) {
            (Some(i), _) => Ok(i),
            (None, Some(u)) => Ok(u as i64),
            (None, None) => {
                let f = n.as_f64().unwrap_or(0.0);
                if !f.is_finite() {
                    bail!("FloatDomainError: {}", crate::rule::num::ruby_float_to_s(f));
                }
                match <num_bigint::BigInt as num_traits::FromPrimitive>::from_f64(f.trunc()) {
                    Some(b) => {
                        let low = b & num_bigint::BigInt::from(u64::MAX);
                        Ok(<u64 as TryFrom<num_bigint::BigInt>>::try_from(low).unwrap_or(0) as i64)
                    }
                    None => Ok(crate::rule::num::float_to_i(f)),
                }
            }
        },
        other => bail!("no implicit conversion of {} into Integer", class_of(other)),
    }
}

/// `[v.to_i].pack('C')`.
fn pack_bool(v: &J) -> anyhow::Result<i64> {
    match v {
        J::Null | J::Bool(false) => Ok(0),
        J::Bool(true) => Ok(1),
        J::Number(_) => pack_int(v),
        J::String(s) => Ok(crate::db::achievement::ruby_to_i(s)),
        other => Err(nil_method("to_i", other)),
    }
}

/// The generated `sc_*` method of the Watch protocol, from Ruby values.
fn enc(name: &str, vals: &[J]) -> anyhow::Result<Vec<u8>> {
    let c = SEND_TABLE.iter().find(|c| c.name == name).unwrap_or_else(|| panic!("no command {name}"));
    if c.fields.len() != vals.len() {
        bail!("wrong number of arguments (given {}, expected {})", vals.len(), c.fields.len());
    }
    let mut w = Writer::new(c.id, Side::Send, c.compressed);
    for (f, v) in c.fields.iter().zip(vals) {
        use unlight_protocol::wire::FieldType as T;
        match f.ty {
            T::String => match v {
                J::String(s) => w.string(f.size, s.as_bytes()),
                other => return Err(nil_method("bytesize", other)),
            },
            T::Int => w.int(f.size, pack_int(v)? as u32),
            T::Char => w.char(f.size, pack_int(v)? as i8),
            T::Boolean => w.char(f.size, pack_bool(v)? as i8),
        }
    }
    Ok(w.finish())
}

// ---------------------------------------------------------------- WatchRealDuel

/// One entry of `@pl_state[i]`: `{:id, :value, :turn}`.
#[derive(Clone, Debug)]
struct St {
    id: J,
    value: J,
    turn: J,
}

/// A side's chara cards as `WatchRealDuel` sees them.
#[derive(Clone, Debug, Default)]
struct Party {
    /// Card ids.
    cards: Vec<i64>,
    weapons: Vec<Option<Vec<Weapon>>>,
    card_idx: J,
    hps: Vec<i64>,
    max_hps: Vec<i64>,
    damege: Vec<i64>,
    state: Vec<Vec<St>>,
    /// `@pl_ac` / `@pl_table`: only their sizes matter (every entry is `{id: 0}`).
    ac: usize,
    table: usize,
    stuffed_toy_num: J,
}

impl Party {
    fn new(deck: &DeckIn, rule: i64) -> Self {
        let cards: Vec<_> = if rule == RULE_1VS1 { deck.cards.iter().take(1).collect() } else { deck.cards.iter().collect() };
        Party {
            cards: cards.iter().map(|c| c.id).collect(),
            weapons: deck.weapon_cards.clone(),
            card_idx: J::from(0),
            hps: cards.iter().map(|c| c.hp).collect(),
            max_hps: cards.iter().map(|c| c.hp).collect(),
            damege: cards.iter().map(|_| 0).collect(),
            state: cards.iter().map(|_| Vec::new()).collect(),
            ac: 0,
            table: 0,
            stuffed_toy_num: J::Null,
        }
    }

    fn at(len: usize, i: &J) -> anyhow::Result<Option<usize>> {
        match i.as_i64() {
            Some(i) => Ok(ruby_index(len, i)),
            None => bail!("no implicit conversion from {} to integer", class_of(i)),
        }
    }

    /// `@x_hps[i] -= d; ...` (`damaged` and `party_damaged`).
    fn damage(&mut self, i: &J, d: &J) -> anyhow::Result<()> {
        let Some(k) = Self::at(self.hps.len(), i)? else { return Err(nil_method("-", &J::Null)) };
        let d = int(d)?;
        self.hps[k] -= d;
        if self.hps[k] < 0 {
            self.hps[k] = 0;
        }
        self.damege[k] += d;
        if self.damege[k] > self.max_hps[k] {
            self.damege[k] = self.max_hps[k];
        }
        Ok(())
    }

    /// `healed` / `party_healed`: a heal past the maximum leaves 0 hit points.
    fn heal(&mut self, i: &J, h: &J) -> anyhow::Result<()> {
        let Some(k) = Self::at(self.hps.len(), i)? else { return Err(nil_method("+", &J::Null)) };
        let h = int(h)?;
        self.hps[k] += h;
        if self.hps[k] > self.max_hps[k] {
            self.hps[k] = 0;
        }
        self.damege[k] -= h;
        if self.damege[k] < 0 {
            self.damege[k] = 0;
        }
        Ok(())
    }

    /// `revive` / `hit_point_changed`: `hps[i] = hp; damege[i] = max - hp`.
    fn set_hp(&mut self, i: &J, hp: &J) -> anyhow::Result<()> {
        let Some(k) = Self::at(self.hps.len(), i)? else { return Err(nil_method("-", &J::Null)) };
        let hp = int(hp)?;
        self.hps[k] = hp;
        self.damege[k] = self.max_hps[k] - hp;
        Ok(())
    }

    fn state_at(&mut self, i: &J) -> anyhow::Result<&mut Vec<St>> {
        match Self::at(self.state.len(), i)? {
            Some(k) => Ok(&mut self.state[k]),
            None => Err(nil_method("each", &J::Null)),
        }
    }

    /// The `state.each` of `state_check`.
    fn state_check(&mut self, check: &[usize]) -> anyhow::Result<()> {
        let i = self.card_idx.clone();
        for s in self.state_at(&i)? {
            if check.iter().any(|&c| eq(&s.id, &J::from(c))) {
                let t = int(&s.turn).map_err(|_| nil_method(">", &s.turn))?;
                if t > 0 {
                    s.turn = J::from(t - 1);
                }
            }
        }
        Ok(())
    }

    /// `get_weapon_bonus(pl).join(",")`.
    fn weapon_bonus(&self) -> anyhow::Result<String> {
        let k = Self::at(self.weapons.len(), &self.card_idx)?;
        let mut v = [0i64; 8];
        // A weapon whose WEAPON_EFFECTS entry is nil gives nil, joined as "".
        let mut nil = false;
        if let Some(Some(ws)) = k.map(|k| &self.weapons[k]) {
            for w in ws {
                nil = w.nil_effect;
                v = [
                    w.sword_ap,
                    w.sword_dice_bonus,
                    w.sword_dp,
                    w.sword_deffence_dice_bonus,
                    w.arrow_ap,
                    w.arrow_dice_bonus,
                    w.arrow_dp,
                    w.arrow_deffence_dice_bonus,
                ];
            }
        }
        if nil {
            return Ok(",".repeat(7));
        }
        Ok(v.iter().map(i64::to_string).collect::<Vec<_>>().join(","))
    }

    /// `@x_state.each_with_index`: `"id,value,turn,i"` of every live state.
    fn state_strs(&self) -> anyhow::Result<Vec<String>> {
        let mut out = Vec::new();
        for (i, st) in self.state.iter().enumerate() {
            for s in st {
                if !eq(&s.id, &J::from(0)) && int(&s.turn).map_err(|_| nil_method(">", &s.turn))? > 0 {
                    out.push([to_s(&s.id), to_s(&s.value), to_s(&s.turn), i.to_string()].join(","));
                }
            }
        }
        Ok(out)
    }
}

const FIN_TURN_STATES: &[usize] = &[
    STATE_ATK_UP,
    STATE_ATK_DOWN,
    STATE_DEF_UP,
    STATE_DEF_DOWN,
    STATE_BERSERK,
    STATE_STOP,
    STATE_SEAL,
    STATE_UNDEAD,
    STATE_STONE,
    STATE_MOVE_UP,
    STATE_MOVE_DOWN,
    STATE_BIND,
    STATE_CHAOS,
    STATE_STIGMATA,
    STATE_STATE_DOWN,
    STATE_CURSE,
    STATE_UNDEAD2,
    STATE_CONTROL,
];
/// `@x_stuffed_toy_num && @x_stuffed_toy_num > 0`.
fn stuffed(n: &J) -> anyhow::Result<bool> {
    Ok(truthy(n) && int(n).map_err(|_| nil_method(">", n))? > 0)
}

const MOVE_STATES: &[usize] = &[STATE_POISON, STATE_PARALYSIS, STATE_DEAD_COUNT, STATE_REGENE, STATE_POISON2];

/// `WatchRealDuel`: the board rebuilt from the commands cached so far.
#[derive(Debug)]
struct RealDuel {
    pl: Party,
    foe: Party,
    deck_max: i64,
    deck_num: i64,
    dist: J,
    turn: J,
    /// `@phase`: the name of the last phase method (a Symbol, `""` at first).
    phase: String,
    phase_args: J,
    log_list: Vec<(J, J)>,
    cmd_cnt: usize,
    init_commands: Option<Vec<J>>,
    /// `@override_cards`, in insertion order.
    override_cards: Vec<(J, J, J)>,
}

impl RealDuel {
    /// `WatchRealDuel.new(match_uid, rule, stage, pl_deck, foe_deck)`.
    fn new(commands: Option<&J>, rule: i64, stage: i64, stage_deck: &[Vec<i64>], pl: &DeckIn, foe: &DeckIn) -> anyhow::Result<Self> {
        let d = ruby_index(stage_deck.len(), stage).map(|k| &stage_deck[k]);
        let deck_max = d.unwrap_or(&stage_deck[0]).len() as i64;
        let mut r = RealDuel {
            pl: Party::new(pl, rule),
            foe: Party::new(foe, rule),
            deck_max,
            deck_num: deck_max,
            dist: J::from(2),
            turn: J::from(0),
            phase: String::new(),
            phase_args: json!([]),
            log_list: Vec::new(),
            cmd_cnt: 0,
            init_commands: None,
            override_cards: Vec::new(),
        };
        if let Some(cmds) = commands {
            let J::Array(cmds) = cmds else { return Err(nil_method("each", cmds)) };
            for cmd in cmds {
                if truthy(cmd) {
                    let f = match cmd.get("func") {
                        Some(J::String(f)) => f.replace("_handler", ""),
                        other => return Err(nil_method("gsub", other.unwrap_or(&J::Null))),
                    };
                    let args = cmd.get("args").cloned().unwrap_or(J::Null);
                    r.apply(&f, &args)?;
                    r.cmd_cnt += 1;
                }
            }
            r.init_commands = Some(r.make_init_commands()?);
        }
        Ok(r)
    }

    fn side(&mut self, pl: bool) -> &mut Party {
        if pl {
            &mut self.pl
        } else {
            &mut self.foe
        }
    }

    /// `decre_deck_num(pl_num, foe_num)`.
    fn decre_deck_num(&mut self, n: i64) {
        if n > self.deck_num {
            self.deck_num = self.deck_max;
        }
        self.deck_num -= n;
    }

    fn set_phase(&mut self, f: &str, args: &J) {
        self.phase = f.to_string();
        self.phase_args = args.clone();
    }

    fn log(&mut self, t: J, p: J) {
        self.log_list.push((t, p));
    }

    /// `self.send(func, args)`.
    fn apply(&mut self, f: &str, args: &J) -> anyhow::Result<()> {
        let a = |k| ix(args, k);
        match f {
            "one_to_one_duel_start" => self.log(J::from(DUEL_MSGDLG_DUEL_START), J::Null),
            "three_to_three_duel_start" => self.log(J::from(DUEL_MSGDLG_M_DUEL_START), J::Null),
            "duel_start_turn_phase" => {
                self.turn = a(0)?;
                self.set_phase(f, args);
            }
            "duel_refill_card_phase" | "duel_refill_event_card_phase" => {
                let n = split_size(&a(0)?)?;
                self.pl.ac += n;
                let foe = int(&a(2)?)?;
                self.foe.ac += foe.max(0) as usize;
                if f == "duel_refill_card_phase" && (n > 0 || foe > 0) {
                    self.decre_deck_num(n as i64 + foe);
                }
                self.set_phase(f, args);
            }
            "duel_move_card_phase_start"
            | "duel_move_card_phase_finish"
            | "duel_chara_change_phase_start"
            | "duel_attack_card_phase_finish"
            | "duel_deffence_card_phase_finish"
            | "duel_dead_chara_change_phase_start" => self.set_phase(f, args),
            "duel_determine_move_phase" => {
                self.dist = ix2(args, 1, 1)?;
                self.pl.table = 0;
                self.foe.table = 0;
                self.set_phase(f, args);
                self.log(ix2(args, 0, 0)?, json!([ix2(args, 0, 1)?]));
                self.log(ix2(args, 2, 0)?, json!([ix2(args, 2, 1)?]));
                self.pl.state_check(MOVE_STATES)?;
                self.foe.state_check(MOVE_STATES)?;
            }
            "duel_chara_change_phase_finish" => {
                self.pl.card_idx = ix2(args, 1, 0)?;
                self.foe.card_idx = ix2(args, 2, 0)?;
                self.set_phase(f, args);
                self.log(J::from(DUEL_MSGDLG_CHANGE_CHARA), J::Null);
            }
            "duel_attack_card_phase_start" | "duel_deffence_card_phase_start" => {
                // @pl_initi = args[2] (never read).
                a(2)?;
                self.set_phase(f, args);
            }
            "duel_det_battle_point_phase" => {
                self.pl.table = 0;
                self.foe.table = 0;
                self.set_phase(f, args);
                self.log(ix2(args, 0, 0)?, json!([ix2(args, 0, 1)?]));
            }
            "duel_battle_result_phase" => {
                self.set_phase(f, args);
                if !a(0)?.is_null() {
                    self.log(ix2(args, 0, 0)?, json!([ix2(args, 0, 1)?]));
                }
            }
            "duel_dead_chara_change_phase_finish" => {
                self.pl.card_idx = ix2(args, 0, 0)?;
                self.foe.card_idx = ix2(args, 1, 0)?;
                self.set_phase(f, args);
                self.log(J::from(DUEL_MSGDLG_CHANGE_CHARA), J::Null);
            }
            "duel_finish_turn_phase" => {
                self.pl.table = 0;
                self.foe.table = 0;
                self.set_phase(f, args);
                self.log(J::from(DUEL_MSGDLG_TURN_END), json!([a(1)?]));
                self.pl.state_check(FIN_TURN_STATES)?;
                self.foe.state_check(FIN_TURN_STATES)?;
            }
            "pl_entrant_move_card_add_action"
            | "foe_entrant_move_card_add_action"
            | "pl_entrant_battle_card_add_action"
            | "foe_entrant_battle_card_add_action" => {
                if !eq(&a(0)?, &J::from(-1)) {
                    let s = self.side(f.starts_with("pl_"));
                    if s.ac > 0 {
                        s.ac -= 1;
                        s.table += 1;
                    }
                }
            }
            "pl_entrant_move_card_remove_action"
            | "foe_entrant_move_card_remove_action"
            | "pl_entrant_battle_card_remove_action"
            | "foe_entrant_battle_card_remove_action" => {
                if !eq(&a(0)?, &J::from(-1)) {
                    let s = self.side(f.starts_with("pl_"));
                    if s.table > 0 {
                        s.table -= 1;
                        s.ac += 1;
                    }
                }
            }
            "pl_entrant_chara_change_action" => self.pl.card_idx = a(0)?,
            "plEntrant_damaged_event" | "foeEntrant_damaged_event" => {
                let s = self.side(f.starts_with("pl"));
                let i = s.card_idx.clone();
                s.damage(&i, &ix2(args, 0, 0)?)?;
            }
            "plEntrant_party_damaged_event" | "foeEntrant_party_damaged_event" => {
                let (i, d) = (a(0)?, a(1)?);
                self.side(f.starts_with("pl")).damage(&i, &d)?;
            }
            "plEntrant_healed_event" | "foeEntrant_healed_event" => {
                let h = a(0)?;
                let s = self.side(f.starts_with("pl"));
                let i = s.card_idx.clone();
                s.heal(&i, &h)?;
            }
            "plEntrant_party_healed_event" | "foeEntrant_party_healed_event" => {
                let (i, h) = (a(0)?, a(1)?);
                self.side(f.starts_with("pl")).heal(&i, &h)?;
            }
            "plEntrant_revive_event" | "foeEntrant_revive_event" => {
                let (i, h) = (a(0)?, a(1)?);
                self.side(f.starts_with("pl")).set_hp(&i, &h)?;
            }
            "plEntrant_hit_point_changed_event" | "foeEntrant_hit_point_changed_event" => {
                let h = a(0)?;
                let s = self.side(f.starts_with("pl"));
                let i = s.card_idx.clone();
                s.set_hp(&i, &h)?;
            }
            "plEntrant_cured_event" | "foeEntrant_cured_event" => {
                for st in &mut self.side(f.starts_with("pl")).state {
                    st.clear();
                }
            }
            "plEntrant_use_action_card_event"
            | "foeEntrant_use_action_card_event"
            | "plEntrant_discard_table_event"
            | "foeEntrant_discard_table_event" => {
                let s = self.side(f.starts_with("pl"));
                s.table = s.table.saturating_sub(1);
            }
            "plEntrant_discard_event" | "foeEntrant_discard_event" => {
                let s = self.side(f.starts_with("pl"));
                s.ac = s.ac.saturating_sub(1);
            }
            "plEntrant_special_dealed_event" => {
                let n = split_size(&a(0)?)?;
                self.pl.ac += n;
                if n > 0 {
                    self.decre_deck_num(n as i64);
                }
            }
            "foeEntrant_special_dealed_event" => {
                let n = int(&a(2)?)?;
                self.foe.ac += n.max(0) as usize;
                if n > 0 {
                    self.decre_deck_num(n);
                }
            }
            "plEntrant_grave_dealed_event" | "plEntrant_special_event_card_dealed_event" => {
                self.pl.ac += split_size(&a(0)?)?;
            }
            "foeEntrant_grave_dealed_event" | "foeEntrant_special_event_card_dealed_event" => {
                self.foe.ac += int(&a(2)?)?.max(0) as usize;
            }
            "plEntrant_steal_dealed_event" | "foeEntrant_steal_dealed_event" => {
                let pl = f.starts_with("pl");
                let n = split_size(&a(0)?)?;
                let m = int(&a(2)?)?;
                self.side(pl).ac += n;
                let o = self.side(!pl);
                o.ac = o.ac.saturating_sub(m.max(0) as usize);
            }
            "plEntrant_update_card_value_event" | "foeEntrant_update_card_value_event" => {
                let id = a(0)?;
                let pos = self.override_cards.iter().position(|(k, _, _)| eq(k, &id));
                if truthy(&a(3)?) {
                    if let Some(p) = pos {
                        self.override_cards.remove(p);
                    }
                } else {
                    let v = (id, a(1)?, a(2)?);
                    match pos {
                        Some(p) => self.override_cards[p] = v,
                        None => self.override_cards.push(v),
                    }
                }
            }
            "plEntrant_set_turn_event" | "foeEntrant_set_turn_event" => self.turn = a(0)?,
            "deck_init" => self.deck_num += int(&a(0)?)?,
            "action_card_chance_event" => {
                if truthy(&a(0)?) {
                    self.pl.ac += split_size(&a(1)?)?;
                } else {
                    self.foe.ac += int(&a(3)?)?.max(0) as usize;
                }
                let n = int(&a(3)?)?;
                self.deck_num = if self.deck_num < n { 0 } else { self.deck_num - n };
            }
            "pl_entrant_buff_on_event" | "foe_entrant_buff_on_event" => {
                let p = a(0)?;
                let s = St { id: ix(&p, 2)?, value: ix(&p, 3)?, turn: ix(&p, 4)? };
                let side = self.side(truthy(&ix(&p, 0)?));
                side.state_at(&ix(&p, 1)?).map_err(|_| nil_method("<<", &J::Null))?.push(s);
                let m = a(1)?;
                self.log(ix(&m, 0)?, json!([ix(&m, 1)?, ix(&m, 2)?]));
            }
            "pl_entrant_buff_off_event" | "foe_entrant_buff_off_event" => {
                let id = a(2)?;
                let st = self.side(truthy(&a(0)?)).state_at(&a(1)?)?;
                let mut k = 0;
                for (i, s) in st.iter().enumerate() {
                    if eq(&s.id, &id) {
                        k = i;
                    }
                }
                if k < st.len() {
                    st.remove(k);
                }
            }
            "pl_entrant_buff_update_event" | "foe_entrant_buff_update_event" => {
                let (id, v) = (a(1)?, a(2)?);
                let st = self.side(truthy(&a(0)?)).state_at(&a(3)?)?;
                let mut k = 0;
                for (i, s) in st.iter().enumerate() {
                    if eq(&s.id, &id) {
                        k = i;
                    }
                }
                if let Some(s) = st.get_mut(k) {
                    s.id = id;
                    s.value = v;
                }
            }
            "pl_entrant_stuffed_toys_set_event" => self.pl.stuffed_toy_num = a(1)?,
            "foe_entrant_stuffed_toys_set_event" => self.foe.stuffed_toy_num = a(1)?,
            // Methods that only print (debug_puts returns at once).
            "pl_entrant_set_direction_action"
            | "foe_entrant_card_rotate_action"
            | "pl_entrant_card_rotate_action"
            | "foe_entrant_event_card_rotate_action"
            | "pl_entrant_event_card_rotate_action"
            | "foe_entrant_chara_change_action"
            | "foe_entrant_init_done_action"
            | "pl_entrant_init_done_action"
            | "foe_entrant_attack_done_action"
            | "foe_entrant_deffence_done_action"
            | "pl_entrant_attack_done_action"
            | "pl_entrant_deffence_done_action"
            | "pl_entrant_move_action"
            | "plEntrant_constraint_event"
            | "plEntrant_point_update_event"
            | "plEntrant_point_rewrite_event"
            | "foeEntrant_point_rewrite_event"
            | "plEntrant_dice_roll_event"
            | "foeEntrant_dice_roll_event"
            | "plEntrant_update_weapon_event"
            | "plEntrant_cards_max_update_event"
            | "plEntrant_duel_bonus_event"
            | "plEntrant_special_message_event"
            | "foeEntrant_special_message_event"
            | "plEntrant_duel_message_event"
            | "foeEntrant_duel_message_event"
            | "plEntrant_trap_action_event"
            | "foeEntrant_trap_action_event"
            | "plEntrant_trap_update_event"
            | "foeEntrant_trap_update_event"
            | "plEntrant_card_lock_event"
            | "plEntrant_clear_card_locks_event"
            | "action_card_heal_event"
            | "pl_entrant_cat_state_update_event"
            | "foe_entrant_cat_state_update_event"
            | "pl_entrant_feat_on_event"
            | "foe_entrant_feat_on_event"
            | "pl_entrant_feat_off_event"
            | "foe_entrant_feat_off_event"
            | "pl_entrant_change_feat_event"
            | "foe_entrant_change_feat_event"
            | "pl_entrant_use_feat_event"
            | "foe_entrant_use_feat_event"
            | "pl_entrant_use_passive_event"
            | "foe_entrant_use_passive_event"
            | "pl_entrant_on_passive_event"
            | "foe_entrant_on_passive_event"
            | "pl_entrant_off_passive_event"
            | "foe_entrant_off_passive_event"
            | "pl_entrant_change_chara_card_event"
            | "foe_entrant_change_chara_card_event"
            | "pl_entrant_on_transform_event"
            | "foe_entrant_on_transform_event"
            | "pl_entrant_off_transform_event"
            | "foe_entrant_off_transform_event"
            | "pl_entrant_on_lost_in_the_fog_event"
            | "foe_entrant_on_lost_in_the_fog_event"
            | "pl_entrant_off_lost_in_the_fog_event"
            | "foe_entrant_off_lost_in_the_fog_event"
            | "pl_entrant_in_the_fog_event"
            | "foe_entrant_in_the_fog_event"
            | "plEntrant_set_field_status_event"
            | "foeEntrant_set_field_status_event"
            | "pl_entrant_update_feat_condition_event"
            | "foe_entrant_update_feat_condition_event" => {}
            // pl_entrant_hide_move_action, *_attribute_regist_message_event,
            // duel_finish, duel_abort_finish, ...: NoMethodError.
            other => bail!("undefined method `{other}' for #<Unlight::WatchRealDuel>"),
        }
        Ok(())
    }

    /// `make_init_commands`.
    fn make_init_commands(&self) -> anyhow::Result<Vec<J>> {
        let mut out = Vec::new();
        let mut cmd = |f: &str, args: J| out.push(json!({"func": f, "args": args}));
        let states = self.pl.state_strs()?;
        if !states.is_empty() {
            cmd("set_buff_handler", json!([true, states.join("_")]));
        }
        if stuffed(&self.pl.stuffed_toy_num)? {
            cmd("pl_entrant_stuffed_toys_set_event_handler", json!([true, self.pl.stuffed_toy_num]));
        }
        let states = self.foe.state_strs()?;
        if !states.is_empty() {
            cmd("set_buff_handler", json!([false, states.join("_")]));
        }
        if stuffed(&self.foe.stuffed_toy_num)? {
            cmd("foe_entrant_stuffed_toys_set_event_handler", json!([false, self.foe.stuffed_toy_num]));
        }
        // The chara cards.
        let mut change = Vec::new();
        for (pl, s) in [(true, &self.pl), (false, &self.foe)] {
            if !eq(&s.card_idx, &J::from(0)) {
                let wb = s.weapon_bonus()?;
                let Some(k) = Party::at(s.cards.len(), &s.card_idx)? else { return Err(nil_method("id", &J::Null)) };
                change.push(json!([pl, s.card_idx, s.cards[k], wb]));
            }
        }
        if !change.is_empty() {
            let flags = json!([eq(&self.pl.card_idx, &J::from(0)), eq(&self.foe.card_idx, &J::from(0))]);
            cmd("set_chara_card_idx_handler", json!([flags, change]));
        }
        let func = match self.phase.as_str() {
            "duel_move_card_phase_start" => Some("entrant_move_card_add_action_handler"),
            "duel_attack_card_phase_start" | "duel_deffence_card_phase_start" => Some("entrant_battle_card_add_action_handler"),
            _ => None,
        };
        let (pl_table, foe_table) = if func.is_some() { (self.pl.table, self.foe.table) } else { (0, 0) };
        // The hands (every card id is 0).
        let acs = vec!["0"; self.pl.ac + pl_table].join(",");
        cmd("duel_refill_card_phase_handler", json!([acs, 0, self.foe.ac + foe_table]));
        if let Some(f) = func {
            for _ in 0..pl_table {
                cmd(f, json!([true, 0, 0]));
            }
            for _ in 0..foe_table {
                cmd(f, json!([false, 0, 0]));
            }
        }
        cmd("reset_deck_num_handler", json!([self.deck_num]));
        // `[@initi, @dist]`: @initi is never set.
        cmd("set_initi_and_dist_handler", json!([null, self.dist]));
        cmd("duel_start_turn_phase_handler", json!([self.turn]));
        cmd(&format!("{}_handler", self.phase), self.phase_args.clone());
        for (id, u, b) in &self.override_cards {
            cmd("foeEntrant_update_card_value_event_handler", json!([id, u, b, false]));
        }
        for (t, p) in &self.log_list {
            let p = if p.is_null() { json!([]) } else { p.clone() };
            cmd("set_message_str_data_handler", json!([t, p]));
        }
        Ok(out)
    }
}

// ---------------------------------------------------------------- WatchDuel (reader)

/// `WatchDuel.new(match_uid, true)`: a spectator's cursor in the cached commands.
#[derive(Debug)]
struct Reader {
    key: String,
    act_command: Option<Vec<J>>,
    command_idx: usize,
    wait_count: i64,
    watch_start: bool,
    watch_finish: bool,
    real_duel_data: Option<RealDuel>,
}

async fn get_cache_act_command(pool: &SqlitePool, key: &str) -> anyhow::Result<Option<J>> {
    cache::get(pool, &format!("watch_duel_command:{key}")).await
}

fn func_of(v: &J) -> Option<&str> {
    v.get("func").and_then(J::as_str)
}

impl Reader {
    /// `update_wait_count`.
    fn update_wait_count(&mut self) -> bool {
        if self.wait_count > 0 {
            self.wait_count -= 1;
        }
        self.wait_count > 0
    }

    /// `get_next_act_command(UPDATE_COMMAND_MAX)`.
    async fn get_next_act_command(&mut self, pool: &SqlitePool) -> anyhow::Result<Option<Vec<J>>> {
        self.act_command = match get_cache_act_command(pool, &self.key).await? {
            Some(J::Array(a)) => Some(a),
            Some(other) => bail!("unexpected watch command list {other}"),
            None => None,
        };
        let mut ret = self.get_finish_command();
        if self.real_duel_data.is_some() {
            ret = self.get_init_commands();
        }
        if ret.is_none() {
            if let Some(cmds) = &self.act_command {
                let mut r = Vec::new();
                let mut cnt = 0;
                for _ in 0..UPDATE_COMMAND_MAX {
                    if cmds.len() > self.command_idx {
                        r.push(cmds[self.command_idx].clone());
                        self.command_idx += 1;
                        cnt += 1;
                        if cnt >= COMMAND_WAIT_SET_CNT {
                            self.wait_count += COMMAND_ACT_WAIT_CNT;
                            cnt = 0;
                        }
                    }
                }
                ret = Some(r);
            }
        }
        Ok(ret)
    }

    /// `get_finish_command`: an aborted duel ends the watch.
    fn get_finish_command(&mut self) -> Option<Vec<J>> {
        let first = self.act_command.as_ref()?.first()?;
        if func_of(first) == Some(DUEL_ABORT_FUNC_STR) {
            self.watch_finish = true;
            Some(vec![first.clone()])
        } else {
            None
        }
    }

    /// `get_init_commands`: once, then the rebuilt duel is dropped.
    fn get_init_commands(&mut self) -> Option<Vec<J>> {
        let r = self.real_duel_data.take()?;
        r.init_commands.filter(|c| !c.is_empty())
    }
}

// ---------------------------------------------------------------- server

#[derive(Debug)]
pub enum Control {
    /// The player logged in again elsewhere: drop this connection.
    PushOut(crate::net::Ack),
    KeepAlive,
    /// Frames sent by the update timer.
    Send(Vec<Vec<u8>>),
}

/// The spectator's own `MultiDuel`, as far as the handlers read it.
#[derive(Debug)]
struct LocalDuel {
    avatar_names: [String; 2],
}

/// A connection's controller state (`@player`, `@duel`, `@watch_duel`, `@no`).
struct Viewer {
    player_id: Option<i64>,
    uid: i64,
    tx: crate::net::ControlTx<Control>,
    duel: Option<LocalDuel>,
    watch: Option<Reader>,
    no: usize,
    foe: usize,
    /// `set_duel_handler` ran once: before that `@no` is nil and
    /// `@duel.entrants[@no]` raises.
    no_set: bool,
    /// Unbound while `@player` was nil: Ruby's object stays in `@@audience_list`
    /// (and keeps being updated) until its entry is replaced or deleted.
    gone: bool,
}

#[derive(Default)]
struct State {
    viewers: std::collections::HashMap<u64, Viewer>,
    /// `@@audience_list`: player id → connection, in insertion order.
    audience: Vec<(i64, u64)>,
}

impl State {
    fn set_audience(&mut self, pid: i64, cid: u64) {
        match self.audience.iter_mut().find(|(p, _)| *p == pid) {
            Some(e) => e.1 = cid,
            None => self.audience.push((pid, cid)),
        }
        self.prune_gone();
    }

    /// Drops unbound connections no audience entry refers to any more.
    fn prune_gone(&mut self) {
        let audience = &self.audience;
        self.viewers.retain(|c, v| !v.gone || audience.iter().any(|(_, a)| a == c));
    }

    /// `release_object`.
    fn release_object(&mut self, cid: u64) -> anyhow::Result<()> {
        let Some(v) = self.viewers.get_mut(&cid) else { return Ok(()) };
        tracing::info!("<UID:{}>WatchServer: [release_object]", v.uid);
        let Some(pid) = v.player_id else { bail!("undefined method `id' for nil:NilClass") };
        self.audience.retain(|(p, _)| *p != pid);
        self.prune_gone();
        let Some(v) = self.viewers.get_mut(&cid) else { return Ok(()) };
        v.watch = None;
        // `@duel.entrants[@no]` with a nil @no (no duel handler yet) raises before `@duel = nil`.
        if v.duel.is_some() && !v.no_set {
            bail!("no implicit conversion from nil to integer");
        }
        v.duel = None;
        Ok(())
    }

    /// `set_message_str_data(msgId, *args)`.
    fn message(out: &mut Vec<Vec<u8>>, id: &J, args: &[J]) -> anyhow::Result<()> {
        let s = format!("{}:{}", interp(id), args.iter().map(to_s).collect::<Vec<_>>().join(","));
        out.push(enc("sc_message_str_data", &[J::String(s)])?);
        Ok(())
    }

    /// `self.send(func, args)` on the controller of connection `cid`.
    fn dispatch(&mut self, cid: u64, func: &J, args: &J, out: &mut Vec<Vec<u8>>) -> anyhow::Result<()> {
        let J::String(f) = func else { bail!("{} is not a symbol nor a string", inspect(func)) };
        let f = f.as_str();
        let v = self.viewers.get(&cid).expect("viewer");
        let a = |k| ix(args, k);
        let a2 = |k, l| ix2(args, k, l);
        let t = J::Bool(true);
        let fl = J::Bool(false);
        let pl = f.starts_with("pl");
        let side = J::Bool(pl);
        macro_rules! sc {
            ($name:expr $(, $v:expr)* $(,)?) => {
                out.push(enc($name, &[$($v),*])?)
            };
        }
        let duel = || v.duel.as_ref().ok_or_else(|| nil_method("entrants", &J::Null));
        match f {
            "one_to_one_duel_start_handler" | "three_to_three_duel_start_handler" => {
                // duel.turn is always 0: this duel never starts.
                duel()?;
                let id = if f.starts_with("one") { DUEL_MSGDLG_DUEL_START } else { DUEL_MSGDLG_M_DUEL_START };
                Self::message(out, &J::from(id), &[])?;
            }
            "duel_start_turn_phase_handler" => sc!("sc_duel_start_turn_phase", a(0)?),
            "duel_refill_card_phase_handler" => {
                if truthy(args) {
                    sc!("sc_duel_refill_phase", a(0)?, a(1)?, a(2)?);
                }
            }
            "duel_refill_event_card_phase_handler" => {
                if truthy(args) {
                    sc!("sc_duel_refill_event_phase", a(0)?, a(1)?, a(2)?);
                }
            }
            "duel_move_card_phase_start_handler" => sc!("sc_duel_move_card_drop_phase_start"),
            "duel_move_card_phase_finish_handler" => sc!("sc_duel_move_card_drop_phase_finish"),
            "duel_determine_move_phase_handler" => {
                tracing::info!("<UID:{}>WatchServer: [duel_determine_move_phase_handler] args:{}", v.uid, inspect(args));
                Self::message(out, &a2(0, 0)?, &[a2(0, 1)?])?;
                let m = a(1)?;
                let x = |k| ix(&m, k);
                sc!("sc_duel_determine_move_phase", x(0)?, x(1)?, x(2)?, x(3)?, x(4)?, x(5)?, x(6)?, x(7)?, x(8)?, x(9)?);
                Self::message(out, &a2(2, 0)?, &[a2(2, 1)?])?;
            }
            "duel_chara_change_phase_start_handler" => sc!("sc_duel_chara_change_phase_start", a(0)?, a(1)?),
            "duel_chara_change_phase_finish_handler" => {
                // `e.chara_change_action if e.not_change_done?` on the local duel does nothing.
                duel()?;
                sc!("sc_entrant_chara_change_action", a(0)?, a2(2, 0)?, a2(2, 1)?, a2(2, 2)?);
                Self::message(out, &J::from(DUEL_MSGDLG_CHANGE_CHARA), &[])?;
                sc!("sc_duel_chara_change_phase_finish");
            }
            "duel_attack_card_phase_start_handler" | "duel_deffence_card_phase_start_handler" => {
                sc!("sc_entrant_point_update_event", fl.clone(), a2(0, 0)?, a2(0, 1)?, a2(0, 2)?);
                sc!("sc_entrant_point_update_event", t.clone(), a2(1, 0)?, a2(1, 1)?, a2(1, 2)?);
                if f.starts_with("duel_attack") {
                    sc!("sc_duel_attack_card_drop_phase_start", a(2)?);
                } else {
                    sc!("sc_duel_deffence_card_drop_phase_start", a(2)?);
                }
            }
            "duel_attack_card_phase_finish_handler" | "duel_deffence_card_phase_finish_handler" => {
                sc!("sc_entrant_point_update_event", fl.clone(), a2(0, 0)?, a2(0, 1)?, a2(0, 2)?);
                sc!("sc_entrant_point_update_event", t.clone(), a2(1, 0)?, a2(1, 1)?, a2(1, 2)?);
                let m = a(2)?;
                let x = |k| ix(&m, k);
                let name = if f.starts_with("duel_attack") {
                    "sc_duel_attack_card_drop_phase_finish"
                } else {
                    "sc_duel_deffence_card_drop_phase_finish"
                };
                sc!(name, x(0)?, x(1)?, x(2)?, x(3)?, x(4)?, x(5)?);
            }
            "duel_det_battle_point_phase_handler" => {
                Self::message(out, &a2(0, 0)?, &[a2(0, 1)?])?;
                let m = a(1)?;
                let x = |k| ix(&m, k);
                sc!("sc_duel_determine_battle_point_phase", x(0)?, x(1)?, x(2)?, x(3)?, x(4)?, x(5)?);
            }
            "duel_battle_result_phase_handler" => {
                if !a(0)?.is_null() {
                    Self::message(out, &a2(0, 0)?, &[a2(0, 1)?])?;
                }
                sc!("sc_duel_battle_result_phase", a2(1, 0)?, a2(1, 1)?, a2(1, 2)?);
            }
            "duel_dead_chara_change_phase_start_handler" => {
                sc!("sc_duel_dead_chara_change_phase_start", a(0)?, a(1)?, a(2)?, a(3)?)
            }
            "duel_dead_chara_change_phase_finish_handler" => {
                duel()?;
                sc!("sc_entrant_chara_change_action", fl.clone(), a2(1, 0)?, a2(1, 1)?, a2(1, 2)?);
                Self::message(out, &J::from(DUEL_MSGDLG_CHANGE_CHARA), &[])?;
                sc!("sc_duel_dead_chara_change_phase_finish");
            }
            "duel_finish_turn_phase_handler" | "pl_entrant_set_direction_action_handler" => {
                sc!("sc_entrant_set_direction_action", t.clone(), a(0)?)
            }
            "pl_entrant_move_card_add_action_handler" | "foe_entrant_move_card_add_action_handler" => {
                sc!("sc_entrant_move_card_add_action", side.clone(), a(0)?, a(1)?)
            }
            "pl_entrant_move_card_remove_action_handler" | "foe_entrant_move_card_remove_action_handler" => {
                sc!("sc_entrant_move_card_remove_action", side.clone(), a(0)?, a(1)?)
            }
            "pl_entrant_card_rotate_action_handler" | "foe_entrant_card_rotate_action_handler" => {
                sc!("sc_entrant_card_rotate_action", side.clone(), a(0)?, a(1)?, a(2)?, a(3)?)
            }
            "pl_entrant_event_card_rotate_action_handler" | "foe_entrant_event_card_rotate_action_handler" => {
                sc!("sc_entrant_event_card_rotate_action", side.clone(), a(0)?, a(1)?, a(2)?, a(3)?)
            }
            "pl_entrant_battle_card_add_action_handler" | "foe_entrant_battle_card_add_action_handler" => {
                sc!("sc_entrant_battle_card_add_action", side.clone(), a(0)?, a(1)?)
            }
            "pl_entrant_battle_card_remove_action_handler" | "foe_entrant_battle_card_remove_action_handler" => {
                sc!("sc_entrant_battle_card_remove_action", side.clone(), a(0)?, a(1)?)
            }
            "pl_entrant_chara_change_action_handler" => {
                sc!("sc_entrant_chara_change_action", t.clone(), a(0)?, a(1)?, a(2)?)
            }
            "foe_entrant_chara_change_action_handler" => {}
            "pl_entrant_init_done_action_handler" | "foe_entrant_init_done_action_handler" => {
                sc!("sc_entrant_init_done_action", side.clone())
            }
            "pl_entrant_attack_done_action_handler" | "foe_entrant_attack_done_action_handler" => {
                sc!("sc_entrant_attack_done_action", side.clone())
            }
            "pl_entrant_deffence_done_action_handler" | "foe_entrant_deffence_done_action_handler" => {
                sc!("sc_entrant_deffence_done_action", side.clone())
            }
            "pl_entrant_move_action_handler" => sc!("sc_entrant_move_action", a(0)?),
            "plEntrant_damaged_event_handler" | "foeEntrant_damaged_event_handler" => {
                tracing::info!("<UID:{}>WatchServer: [{f}] args:{} ", v.uid, inspect(args));
                sc!("sc_entrant_damaged_event", side.clone(), a2(0, 0)?, a2(0, 1)?)
            }
            "plEntrant_healed_event_handler" | "foeEntrant_healed_event_handler" => {
                sc!("sc_entrant_healed_event", side.clone(), a(0)?)
            }
            "plEntrant_party_healed_event_handler" | "foeEntrant_party_healed_event_handler" => {
                sc!("sc_entrant_party_healed_event", side.clone(), a(0)?, a(1)?)
            }
            "plEntrant_revive_event_handler" | "foeEntrant_revive_event_handler" => {
                sc!("sc_entrant_revive_event", side.clone(), a(0)?, a(1)?)
            }
            "plEntrant_constraint_event_handler" => sc!("sc_entrant_constraint_event", t.clone(), a(0)?),
            "plEntrant_hit_point_changed_event_handler" | "foeEntrant_hit_point_changed_event_handler" => {
                sc!("sc_entrant_hit_point_changed_event", side.clone(), a(0)?)
            }
            "plEntrant_party_damaged_event_handler" | "foeEntrant_party_damaged_event_handler" => {
                tracing::info!("<UID:{}>WatchServer: [{f}] args:{} ", v.uid, inspect(args));
                sc!("sc_entrant_party_damaged_event", side.clone(), a(0)?, a(1)?, a(2)?)
            }
            "plEntrant_cured_event_handler" | "foeEntrant_cured_event_handler" => sc!("sc_entrant_cured_event", side.clone()),
            "plEntrant_use_action_card_event_handler" | "foeEntrant_use_action_card_event_handler" => {
                sc!("sc_entrant_use_action_card_event", side.clone(), a(0)?)
            }
            "plEntrant_discard_event_handler" | "foeEntrant_discard_event_handler" => {
                sc!("sc_entrant_discard_event", side.clone(), a(0)?)
            }
            "plEntrant_discard_table_event_handler" | "foeEntrant_discard_table_event_handler" => {
                sc!("sc_entrant_discard_table_event", side.clone(), a(0)?)
            }
            "plEntrant_point_update_event_handler" => {
                if length(args)? > 0 {
                    sc!("sc_entrant_point_update_event", t.clone(), a(0)?, a(1)?, a(2)?);
                }
            }
            "plEntrant_point_rewrite_event_handler" | "foeEntrant_point_rewrite_event_handler" => {
                if v.duel.is_some() {
                    sc!("sc_entrant_point_rewrite_event", side.clone(), a(0)?);
                }
            }
            "plEntrant_special_dealed_event_handler" | "foeEntrant_special_dealed_event_handler" => {
                sc!("sc_entrant_special_dealed_event", side.clone(), a(0)?, a(1)?, a(2)?)
            }
            "plEntrant_grave_dealed_event_handler" | "foeEntrant_grave_dealed_event_handler" => {
                sc!("sc_entrant_grave_dealed_event", side.clone(), a(0)?, a(1)?, a(2)?)
            }
            "plEntrant_steal_dealed_event_handler" | "foeEntrant_steal_dealed_event_handler" => {
                sc!("sc_entrant_steal_dealed_event", side.clone(), a(0)?, a(1)?, a(2)?)
            }
            "plEntrant_special_event_card_dealed_event_handler" | "foeEntrant_special_event_card_dealed_event_handler" => {
                sc!("sc_entrant_special_event_card_dealed_event", side.clone(), a(0)?, a(1)?, a(2)?)
            }
            "plEntrant_update_card_value_event_handler" | "foeEntrant_update_card_value_event_handler" => {
                sc!("sc_entrant_update_card_value_event", side.clone(), a(0)?, a(1)?, a(2)?, a(3)?)
            }
            "plEntrant_dice_roll_event_handler" | "foeEntrant_dice_roll_event_handler" => {
                sc!("sc_duel_battle_result_phase", side.clone(), a(0)?, a(1)?)
            }
            "plEntrant_update_weapon_event_handler" => sc!("sc_entrant_update_weapon_event", t.clone(), a(0)?, a(1)?),
            "plEntrant_cards_max_update_event_handler" => sc!("sc_entrant_cards_max_update_event", t.clone(), a(0)?),
            "plEntrant_duel_bonus_event_handler" => sc!("sc_duel_bonus_event", a(0)?, a(1)?),
            "plEntrant_special_message_event_handler"
            | "foeEntrant_special_message_event_handler"
            | "plEntrant_attribute_regist_message_event_handler"
            | "foeEntrant_attribute_regist_message_event_handler" => {
                let m = a(0)?;
                if !m.is_string() {
                    return Err(nil_method("force_encoding", &m));
                }
                sc!("sc_message", m);
            }
            "plEntrant_duel_message_event_handler" | "foeEntrant_duel_message_event_handler" => {
                let id = a(0)?;
                if eq(&id, &J::from(DUEL_MSGDLG_AVOID_DAMAGE)) {
                    let k = if pl { v.no } else { v.foe };
                    let name = &duel()?.avatar_names[k];
                    Self::message(out, &id, &[a(1)?, J::String(crate::rule::num::ruby_gsub_str(DUEL_NAME_WATCH, "__NAME__", name).map_err(|e| anyhow::anyhow!(e))?)])?;
                } else {
                    Self::message(out, &id, &[])?;
                }
            }
            "plEntrant_trap_action_event_handler" | "foeEntrant_trap_action_event_handler" => {
                Self::message(out, &a2(0, 0)?, &[a2(0, 1)?])?;
                sc!("sc_entrant_trap_action_event", side.clone(), a2(1, 0)?, a2(1, 1)?);
            }
            "plEntrant_trap_update_event_handler" | "foeEntrant_trap_update_event_handler" => {
                if truthy(&a2(0, 3)?) {
                    sc!("sc_entrant_trap_update_event", side.clone(), a2(0, 0)?, a2(0, 1)?, a2(0, 2)?, a2(0, 3)?);
                }
            }
            "plEntrant_set_field_status_event_handler" | "foeEntrant_set_field_status_event_handler" => {
                sc!("sc_set_field_status_event", a2(0, 0)?, a2(0, 1)?, a2(0, 2)?)
            }
            "plEntrant_set_turn_event_handler" | "foeEntrant_set_turn_event_handler" => sc!("sc_set_turn_event", a(0)?),
            "plEntrant_card_lock_event_handler" | "plEntrant_clear_card_locks_event_handler" => {}
            "deck_init_handler" => sc!("sc_deck_init_event", a(0)?),
            "action_card_chance_event_handler" => {
                if length(args)? > 0 {
                    sc!("sc_actioncard_chance_event", a(0)?, a(1)?, a(2)?, a(3)?);
                }
            }
            "action_card_heal_event_handler" => {}
            "pl_entrant_buff_on_event_handler" | "foe_entrant_buff_on_event_handler" => {
                sc!("sc_buff_on_event", a2(0, 0)?, a2(0, 1)?, a2(0, 2)?, a2(0, 3)?, a2(0, 4)?);
                // duel.entrants[k].current_chara_card_no: always 0 here.
                duel()?;
                if eq(&J::from(0), &a2(0, 1)?) {
                    Self::message(out, &a2(1, 0)?, &[a2(1, 1)?, a2(1, 2)?])?;
                }
            }
            "pl_entrant_buff_off_event_handler" | "foe_entrant_buff_off_event_handler" => {
                sc!("sc_buff_off_event", a(0)?, a(1)?, a(2)?, a(3)?)
            }
            "pl_entrant_buff_update_event_handler" | "foe_entrant_buff_update_event_handler" => {
                sc!("sc_buff_update_event", a(0)?, a(1)?, a(2)?, a(3)?, a(4)?)
            }
            "pl_entrant_cat_state_update_event_handler" | "foe_entrant_cat_state_update_event_handler" => {
                sc!("sc_cat_state_update_event", a(0)?, a(1)?, a(2)?)
            }
            "pl_entrant_feat_on_event_handler"
            | "foe_entrant_feat_on_event_handler"
            | "pl_entrant_feat_off_event_handler"
            | "foe_entrant_feat_off_event_handler" => {}
            "pl_entrant_change_feat_event_handler" | "foe_entrant_change_feat_event_handler" => {
                sc!("sc_entrant_change_feat_event", side.clone(), a2(0, 0)?, a2(0, 1)?, a2(0, 2)?, a2(0, 3)?)
            }
            "pl_entrant_use_feat_event_handler" | "foe_entrant_use_feat_event_handler" => {
                sc!("sc_entrant_use_feat_event", side.clone(), a(0)?)
            }
            "pl_entrant_use_passive_event_handler" | "foe_entrant_use_passive_event_handler" => {
                sc!("sc_entrant_use_passive_event", side.clone(), a(0)?)
            }
            "pl_entrant_on_passive_event_handler" | "foe_entrant_on_passive_event_handler" => {
                sc!("sc_entrant_on_passive_event", side.clone(), a(1)?)
            }
            "pl_entrant_off_passive_event_handler" | "foe_entrant_off_passive_event_handler" => {
                sc!("sc_entrant_off_passive_event", side.clone(), a(1)?)
            }
            "pl_entrant_change_chara_card_event_handler" | "foe_entrant_change_chara_card_event_handler" => {
                sc!("sc_entrant_change_chara_card_event", side.clone(), a(0)?)
            }
            "pl_entrant_on_transform_event_handler" | "foe_entrant_on_transform_event_handler" => {
                sc!("sc_entrant_on_transform_event", a(0)?, a(1)?)
            }
            "pl_entrant_off_transform_event_handler" | "foe_entrant_off_transform_event_handler" => {
                sc!("sc_entrant_off_transform_event", a(0)?)
            }
            "pl_entrant_on_lost_in_the_fog_event_handler" | "foe_entrant_on_lost_in_the_fog_event_handler" => {
                sc!("sc_entrant_on_lost_in_the_fog_event", a(0)?, a(1)?, J::from(0))
            }
            "pl_entrant_off_lost_in_the_fog_event_handler" | "foe_entrant_off_lost_in_the_fog_event_handler" => {
                sc!("sc_entrant_off_lost_in_the_fog_event", a(0)?, a(1)?)
            }
            "pl_entrant_in_the_fog_event_handler" | "foe_entrant_in_the_fog_event_handler" => {
                if !a(1)?.is_null() {
                    sc!("sc_entrant_in_the_fog_event", a(0)?, a(1)?);
                }
            }
            "pl_entrant_update_feat_condition_event_handler" | "foe_entrant_update_feat_condition_event_handler" => {
                sc!("sc_entrant_update_feat_condition_event", a(0)?, a(1)?, a(2)?, a(3)?)
            }
            "pl_entrant_stuffed_toys_set_event_handler" | "foe_entrant_stuffed_toys_set_event_handler" => {
                sc!("sc_entrant_stuffed_toys_set_event", a(0)?, a(1)?)
            }
            DUEL_FINISH_FUNC_STR => {
                tracing::info!("<UID:{}>WatchServer: [duel_finish_handler] args:{} ", v.uid, inspect(args));
                sc!("sc_watch_duel_finish_event", t.clone(), a(0)?);
                self.release_object(cid)?;
            }
            DUEL_ABORT_FUNC_STR => {
                tracing::info!("<UID:{}>WatchServer: [duel_abort_finish] args:{} ", v.uid, inspect(args));
                self.release_object(cid)?;
                out.push(send::sc_error_no(ERROR_GAME_ABORT));
            }
            "set_buff_handler" => sc!("sc_set_chara_buff_event", a(0)?, a(1)?),
            "entrant_move_card_add_action_handler" => sc!("sc_entrant_move_card_add_action", a(0)?, a(1)?, a(2)?),
            "entrant_battle_card_add_action_handler" => sc!("sc_entrant_battle_card_add_action", a(0)?, a(1)?, a(2)?),
            "set_chara_card_idx_handler" => {
                sc!("sc_duel_chara_change_phase_start", a2(0, 0)?, a2(0, 1)?);
                let list = a(1)?;
                let J::Array(list) = &list else { return Err(nil_method("each", &list)) };
                for p in list {
                    let x = |k| ix(p, k);
                    sc!("sc_entrant_chara_change_action", x(0)?, x(1)?, x(2)?, x(3)?);
                }
                sc!("sc_duel_chara_change_phase_finish");
            }
            "reset_deck_num_handler" => sc!("sc_reset_deck_num_event", a(0)?),
            "set_initi_and_dist_handler" => sc!("sc_set_initi_and_dist_event", a(0)?, a(1)?),
            "set_message_str_data_handler" => Self::message(out, &a(0)?, &[a(1)?])?,
            // `ULServer#method_missing` only warns; the batch goes on.
            other => tracing::warn!("WatchServer:Command [{other}] is Undefined"),
        }
        Ok(())
    }

    /// `duel_update` of connection `cid`.
    async fn duel_update(&mut self, pool: &SqlitePool, cid: u64, out: &mut Vec<Vec<u8>>) -> anyhow::Result<()> {
        let Some(v) = self.viewers.get_mut(&cid) else { return Ok(()) };
        let Some(w) = v.watch.as_mut() else { return Ok(()) };
        if !(w.watch_start && !w.watch_finish && !w.update_wait_count()) {
            return Ok(());
        }
        let Some(cmds) = w.get_next_act_command(pool).await? else { return Ok(()) };
        for cmd in &cmds {
            if truthy(cmd) {
                let func = match cmd {
                    J::Object(o) => o.get("func").cloned().unwrap_or(J::Null),
                    other => return Err(nil_method("[]", other)),
                };
                let args = cmd.get("args").cloned().unwrap_or(J::Null);
                self.dispatch(cid, &func, &args, out)?;
            }
            match self.viewers.get(&cid).and_then(|v| v.watch.as_ref()) {
                Some(w) if !w.watch_finish => {}
                _ => break,
            }
        }
        Ok(())
    }
}

pub struct WatchServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    st: tokio::sync::Mutex<State>,
    master: tokio::sync::OnceCell<Arc<Master>>,
}

#[derive(Default)]
pub struct WatchConn {
    session: Session,
    /// The socket's id once a command ran (its viewer in the shared state).
    sock: Option<u64>,
}

/// `Player[id].current_avatar`: (avatar id, name, current_deck).
async fn current_avatar(pool: &SqlitePool, pid: i64) -> anyhow::Result<Option<(i64, String, Option<i64>)>> {
    let r: Option<(i64, crate::db::RawText, Option<i64>)> =
        sqlx::query_as("SELECT id, name, current_deck FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(pid)
            .fetch_optional(pool)
            .await?;
    Ok(r.map(|(id, name, d)| (id, name.0.unwrap_or_default(), d)))
}

/// `avatar.duel_deck`: `chara_card_decks[current_deck]`.
async fn duel_deck(pool: &SqlitePool, avatar_id: i64, current_deck: Option<i64>) -> anyhow::Result<Option<i64>> {
    let decks: Vec<i64> =
        sqlx::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id = ? ORDER BY id").bind(avatar_id).fetch_all(pool).await?;
    let Some(i) = current_deck else { bail!("no implicit conversion from nil to integer") };
    Ok(ruby_index(decks.len(), i).map(|k| decks[k]))
}

/// `mask_cards_id.join(",")`.
async fn mask_str(pool: &SqlitePool, deck: i64) -> anyhow::Result<String> {
    let ids = duel_load::deck_card_ids(pool, deck).await?;
    Ok(ids.iter().enumerate().map(|(i, &c)| if i == 0 { c } else { 0 }.to_string()).collect::<Vec<_>>().join(","))
}

impl WatchServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self {
            pool,
            keys,
            online: OnlineList::default(),
            st: tokio::sync::Mutex::new(State::default()),
            master: tokio::sync::OnceCell::new(),
        })
    }

    /// The master tables read when the models load, before `setup`.
    pub fn set_master(&self, m: Arc<Master>) {
        let _ = self.master.set(m);
    }

    async fn master(&self) -> anyhow::Result<Arc<Master>> {
        Ok(self.master.get_or_try_init(|| async { duel_load::load_master(&self.pool).await.map(Arc::new) }).await?.clone())
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            // EM::PeriodicTimer: the next run is `interval` after this one ends.
            let period = Duration::from_secs(1);
            let timer = crate::net::Timer::new();
            loop {
                timer.sleep(period).await;
                let Some(s) = me.upgrade() else { break };
                // A timer callback runs on the reactor like any other.
                let _reactor = crate::net::timer_reactor(&timer).await;
                if let Err(e) = s.all_duel_update().await {
                    tracing::error!("WatchServer: [DUEL:] fatal error {e}");
                }
            }
        });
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
                tracing::info!("WatchServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// `WatchController.all_duel_update`: one exception ends the tick.
    async fn all_duel_update(&self) -> anyhow::Result<()> {
        if !WATCH_MODE_ON {
            return Ok(());
        }
        let mut st = self.st.lock().await;
        for (_, cid) in st.audience.clone() {
            if !st.audience.iter().any(|(_, c)| *c == cid) {
                continue;
            }
            let mut out = Vec::new();
            let r = st.duel_update(&self.pool, cid, &mut out).await;
            if !out.is_empty() {
                if let Some(v) = st.viewers.get(&cid) {
                    let _ = v.tx.send(Control::Send(out));
                }
            }
            r?;
        }
        Ok(())
    }

    /// `cs_watch_start(match_uid)`.
    async fn cs_watch_start(&self, cid: u64, uid: i64, match_uid: &str, out: &mut Vec<Vec<u8>>) -> anyhow::Result<()> {
        let pool = &self.pool;
        let match_log = MatchLog::get_cache(pool, match_uid).await?;
        let watch_data = cache::get(pool, &format!("watch_duel:{match_uid}")).await?;
        tracing::info!(
            "<UID:{uid}>WatchServer: [cs_watch_start] match_uid:{match_uid} watch_data:{}",
            watch_data.as_ref().map(|d| d.to_string()).unwrap_or_default()
        );
        let pl_id = watch_data.as_ref().and_then(|d| d.get("pl_id")).and_then(J::as_i64);
        let foe_id = watch_data.as_ref().and_then(|d| d.get("foe_id")).and_then(J::as_i64);
        let player_a = match pl_id {
            Some(id) => sqlx::query_scalar::<_, i64>("SELECT id FROM players WHERE id = ?").bind(id).fetch_optional(pool).await?,
            None => None,
        };
        let (Some(player_a), Some(ml)) = (player_a, match_log) else { return Ok(()) };
        let mut st = self.st.lock().await;
        // A duel left from the last watch is cleared (`entrants[@no]` raises while @no is nil).
        if let Some(v) = st.viewers.get_mut(&cid) {
            if v.duel.is_some() && !v.no_set {
                bail!("no implicit conversion from nil to integer");
            }
            v.duel = None;
        }
        let player_b = match foe_id {
            Some(id) => sqlx::query_scalar::<_, i64>("SELECT id FROM players WHERE id = ?").bind(id).fetch_optional(pool).await?,
            None => None,
        };
        tracing::info!("<UID:{uid}>WatchServer: [cs_match_start] player_a:{player_a} player_b:{player_b:?}");
        let Some(player_b) = player_b else {
            out.push(send::sc_error_no(ERROR_GAME_QUIT));
            return Ok(());
        };
        let Some((a_av, a_name, a_cur)) = current_avatar(pool, player_a).await? else {
            bail!("undefined method `duel_deck' for nil:NilClass")
        };
        let Some((b_av, b_name, b_cur)) = current_avatar(pool, player_b).await? else {
            bail!("undefined method `duel_deck' for nil:NilClass")
        };
        let a_deck = duel_deck(pool, a_av, a_cur).await?;
        let b_deck = duel_deck(pool, b_av, b_cur).await?;
        let m = self.master().await?;
        let (Some(a_deck), Some(b_deck)) = (a_deck, b_deck) else { bail!("undefined method `cards' for nil:NilClass") };
        let a_in = duel_load::load_deck(pool, &m, a_deck, AiType::None).await?;
        let b_in = duel_load::load_deck(pool, &m, b_deck, AiType::None).await?;
        // A nil rule equals neither RULE_1VS1 nor RULE_3VS3; a nil stage fails at `STAGE_DECK[@stage]`.
        let rule = ml.match_rule.unwrap_or(i64::MIN);
        let commands = get_cache_act_command(pool, match_uid).await?;
        let Some(stage) = ml.match_stage else { bail!("no implicit conversion from nil to integer") };
        let real = RealDuel::new(commands.as_ref(), rule, stage, &m.stage_deck, &a_in, &b_in)?;
        let cpu = ml.cpu_card_data_id;
        // The CPU match: the AI's player and deck (the rebuilt duel keeps player a's deck as the foe's).
        let (b_pid, b_name, b_av, b_cur, b_deck, b_in) = if cpu == Some(PLAYER_MATCH) {
            (player_b, b_name, b_av, b_cur, b_deck, b_in)
        } else {
            // `AI.player`: the CPU player cached in `cpu_player`.
            let cpu_pid = duel_load::cpu_player_id(pool).await?;
            let (c_av, c_name, c_cur) = match current_avatar(pool, cpu_pid).await? {
                Some(a) => a,
                None => {
                    // `current_avatar` without avatars: `Avatar.new(:name => self.name, ..)`,
                    // unsaved, so no id and a nil current_deck.
                    let name: Option<(crate::db::RawText,)> =
                        sqlx::query_as("SELECT name FROM players WHERE id = ?").bind(cpu_pid).fetch_optional(pool).await?;
                    let Some((name,)) = name else { bail!("undefined method `current_avatar' for nil:NilClass") };
                    (0, name.0.unwrap_or_default(), None)
                }
            };
            // AI.chara_card_deck(nil): `@@CPU_DECK[nil]`
            duel_load::ai_init(pool).await?;
            let Some(cpu) = cpu else { bail!("no implicit conversion from nil to integer") };
            let Some(d) = duel_load::cpu_deck_id(pool, cpu, None).await? else { bail!("undefined method `cards' for nil:NilClass") };
            let din = duel_load::load_deck(pool, &m, d, AiType::None).await?;
            (cpu_pid, c_name, c_av, c_cur, d, din)
        };
        if rule == RULE_1VS1 || rule == RULE_3VS3 {
            let multi = rule == RULE_3VS3;
            let hp = |s: &Party| {
                let mut h = [0i64; 3];
                for (k, d) in s.damege.iter().take(3).enumerate() {
                    h[k] = *d;
                }
                h
            };
            let p = DuelParams {
                names: [a_name.clone(), b_name.clone()],
                decks: [a_in, b_in],
                rule,
                is_get_bp: ml.get_bp == Some(1),
                ai: AiType::None,
                stage,
                hp_sets: [hp(&real.pl), hp(&real.foe)],
                bonus_level: 0,
                wild_items_id: 0,
                timeout_turn: BATTLE_TIMEOUT_TURN,
                ai_rank: crate::rule::ai::CPU_AI_OLD,
                ups: [0; 3],
                wild_items: None,
            };
            let seed: Option<u64> = std::env::var("UNLIGHT_WATCH_SEED").ok().and_then(|s| s.parse().ok());
            let mut w = World::new_multi_duel(m.clone(), crate::rule::rng::duel_rng(seed), time::now_micros(), p);
            // `@duel = MultiDuel.new(...)` comes before do_determine_session: a raise
            // after it leaves the viewer's duel set.
            st.viewers.get_mut(&cid).expect("viewer").duel = Some(LocalDuel { avatar_names: w.duel.avatar_names.clone() });
            // do_determine_session
            let (pl_str, foe_str) = if multi {
                (mask_str(pool, a_deck).await?, mask_str(pool, b_deck).await?)
            } else {
                // duel_deck_mask_cards_id_str: each avatar's own current deck.
                let a = match duel_deck(pool, a_av, a_cur).await? {
                    Some(d) => mask_str(pool, d).await?,
                    None => String::new(),
                };
                let b = match duel_deck(pool, b_av, b_cur).await? {
                    Some(d) => mask_str(pool, d).await?,
                    None => String::new(),
                };
                (a, b)
            };
            let (did, content) = crate::db::dialogue::duel_start_dialogue(pool, &mut w, &pl_str, &foe_str).await?;
            let content = content.ok_or_else(|| anyhow::anyhow!("undefined method `force_encoding' for nil:NilClass"))?;
            let join = |v: &[i64]| v.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
            out.push(send::sc_determine_session(
                b_pid as u32,
                &b_name,
                &pl_str,
                &foe_str,
                content,
                did as u32,
                stage as i8,
                join(&real.pl.damege),
                join(&real.foe.damege),
            ));
            State::message(out, &J::from(DUEL_MSGDLG_WATCH_START), &[J::String(a_name.clone()), J::String(b_name.clone())])?;
            let v = st.viewers.get_mut(&cid).expect("viewer");
            // set_duel_handler(0, rule)
            v.no = 0;
            v.foe = 1;
            v.no_set = true;
            let ds = w.deck.deck_cards.len() as i8;
            let (e0, e1) = (w.edecks[0].deck_cards.len() as i8, w.edecks[1].deck_cards.len() as i8);
            out.push(enc(
                "sc_three_to_three_duel_start",
                &[J::from(ds), J::from(e0), J::from(e1), real.dist.clone(), J::Bool(multi)],
            )?);
            v.duel = Some(LocalDuel { avatar_names: w.duel.avatar_names.clone() });
            // @duel.three_to_three_duel: its start listener fires at once (turn 0);
            // the duel then waits for start_ok, which never comes.
            let id = if multi { DUEL_MSGDLG_M_DUEL_START } else { DUEL_MSGDLG_DUEL_START };
            State::message(out, &J::from(id), &[])?;
        }
        let v = st.viewers.get_mut(&cid).expect("viewer");
        tracing::info!("WatchServer: [WatchDuel.initialize] key:{match_uid}");
        let cmd_cnt = real.cmd_cnt;
        v.watch = Some(Reader {
            key: match_uid.to_string(),
            act_command: match get_cache_act_command(pool, match_uid).await? {
                Some(J::Array(a)) => Some(a),
                _ => None,
            },
            command_idx: cmd_cnt,
            wait_count: 0,
            watch_start: false,
            watch_finish: false,
            real_duel_data: Some(real),
        });
        let a_cards = duel_load::deck_card_ids(pool, a_deck).await?;
        let b_cards = duel_load::deck_card_ids(pool, b_deck).await?;
        tracing::info!(
            "<UID:{uid}>WatchServer: [duel_use_deck_cards] player_cards{a_cards:?},opponent_player_cards{b_cards:?}"
        );
        let _ = b_av;
        let Some(pid) = v.player_id else { bail!("undefined method `id' for nil:NilClass") };
        st.set_audience(pid, cid);
        Ok(())
    }

    fn viewer<'a>(st: &'a mut State, ctx: &ConnCtx<Control>, conn: &WatchConn) -> &'a mut Viewer {
        st.viewers.entry(ctx.id).or_insert_with(|| Viewer {
            player_id: None,
            uid: conn.session.uid,
            tx: ctx.control_sender(),
            duel: None,
            watch: None,
            no: 0,
            foe: 1,
            no_set: false,
            gone: false,
        })
    }

    /// `logout` of this connection (`delete_connection`, `do_logout`). A raise in
    /// `release_object` skips the rest: the player stays and the socket stays open.
    async fn do_logout(&self, conn: &mut WatchConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        if let Some(p) = &conn.session.player {
            let id = p.id;
            self.online.delete(ctx, Some(id));
            let mut st = self.st.lock().await;
            st.release_object(ctx.id)?;
            if let Some(v) = st.viewers.get_mut(&ctx.id) {
                v.player_id = None;
            }
            tracing::info!("<UID:{id}>WatchServer: [LogOut] {}", ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
        Ok(())
    }
}

impl Service for WatchServer {
    type Conn = WatchConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    /// `@player = nil`: `release_object` reads the controller's `@player`.
    async fn negotiation_nil_shared(&self, conn: &mut Self::Conn) {
        let Some(id) = conn.sock else { return };
        if let Some(v) = self.st.lock().await.viewers.get_mut(&id) {
            v.player_id = None;
        }
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "WatchServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> WatchConn {
        WatchConn::default()
    }

    async fn handle(&self, conn: &mut WatchConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        conn.sock = Some(ctx.id);
        Self::viewer(&mut *self.st.lock().await, ctx, conn);
        // A nil uid (`unpack` past the end) finds no player, as 0 does.
        match Request::decode_nils(cmd.cmd, &cmd.body)?.0 {
            Request::Negotiation { uid } => {
                let r = conn.session.negotiation(&self.pool, ctx, uid).await?;
                {
                    let mut st = self.st.lock().await;
                    let v = Self::viewer(&mut st, ctx, conn);
                    v.player_id = conn.session.player.as_ref().map(|p| p.id);
                    v.uid = conn.session.uid;
                }
                if let Some(sign) = r {
                    ctx.send(send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    let id = conn.session.player.as_ref().unwrap().id;
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{id}>WatchServer: [login push out] pushed out");
                        // pushout: online_list[id].logout
                        if is_self {
                            self.do_logout(conn, ctx).await?;
                            return Ok(());
                        }
                        // The old connection's `logout` acts on its own @player.
                        if let Some((_, tx)) = self.online.get(id) {
                            let (ack, done) = crate::net::ack_pair();
                            let _ = tx.send(Control::PushOut(ack));
                            if let Some(e) = done.await {
                                anyhow::bail!("{e}");
                            }
                        }
                    }
                    self.online.regist(ctx, id);
                    ctx.send(send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey));
                }
                LoginStep::Rejected => {
                    ctx.send(send::login_fail());
                    ctx.close();
                }
                LoginStep::Ignored => {}
            },
            Request::Logout => self.do_logout(conn, ctx).await?,
            Request::CsKeepAlive => {
                ctx.send(send::sc_keep_alive());
                tracing::info!("<UID:{uid}> WatchServer : KeepAlive!");
            }
            Request::CsWatchStart { u_id } => {
                let u = crate::db::player::text(&u_id);
                let mut out = Vec::new();
                let r = self.cs_watch_start(ctx.id, uid, &u, &mut out).await;
                for f in out {
                    ctx.send(f);
                }
                r?;
            }
            Request::CsWatchCancel => {
                tracing::info!("<UID:{uid}>WatchServer: [cs_watch_cancel]");
                let st = self.st.lock().await;
                if st.viewers.get(&ctx.id).is_some_and(|v| v.duel.is_none()) {
                    ctx.send(send::sc_watch_cancel());
                }
            }
            Request::CsWatchCommandGetStart => {
                tracing::info!("<UID:{uid}>WatchServer: [cs_watch_command_get_start]");
                let mut st = self.st.lock().await;
                if let Some(w) = st.viewers.get_mut(&ctx.id).and_then(|v| v.watch.as_mut()) {
                    w.watch_start = true;
                }
            }
            Request::CsWatchFinish => {
                tracing::info!("<UID:{uid}>WatchServer: [cs_watch_finish]");
                ctx.send(send::sc_watch_duel_room_out());
                self.st.lock().await.release_object(ctx.id)?;
            }
            Request::CsStartOk => tracing::warn!("WatchServer:Command [cs_start_ok] is Undefined"),
            Request::CsAvatarUseItem { .. } => tracing::warn!("WatchServer:Command [cs_avatar_use_item] is Undefined"),
        }
        Ok(())
    }

    async fn control(&self, conn: &mut WatchConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(ack) => {
                // `logout` with this connection's @player: a raise in release_object goes
                // on in the pushing login and leaves this connection as it is.
                if let Some(id) = conn.session.player.as_ref().map(|p| p.id) {
                    self.online.delete(ctx, Some(id));
                    let mut st = self.st.lock().await;
                    if let Err(e) = st.release_object(ctx.id) {
                        ack.raise(format!("{e:#}"));
                        return Ok(());
                    }
                    if let Some(v) = st.viewers.get_mut(&ctx.id) {
                        v.player_id = None;
                    }
                    tracing::info!("<UID:{id}>WatchServer: [LogOut] {}", ctx.ip);
                    conn.session.player = None;
                }
                ctx.close();
            }
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
            Control::Send(frames) => {
                for f in frames {
                    ctx.send(f);
                }
            }
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut WatchConn, ctx: &mut ConnCtx<Control>) {
        // From do_command's ErrorMAX branch (or the TERM trap) an exception in
        // do_logout leaves EM.run.
        if let Err(e) = self.do_logout(conn, ctx).await {
            crate::net::reactor_crash("WatchServer", &format!("{e:#}"));
        }
    }

    async fn unbind(&self, conn: &mut WatchConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // `rescue => e; puts e.message`
            if let Err(e) = self.do_logout(conn, ctx).await {
                println!("{e}");
            }
        }
        {
            // Without `@player` no logout runs: an audience entry still holding this
            // connection keeps it (its sends go nowhere).
            let mut st = self.st.lock().await;
            if st.audience.iter().any(|(_, c)| *c == ctx.id) {
                if let Some(v) = st.viewers.get_mut(&ctx.id) {
                    v.gone = true;
                }
            } else {
                st.viewers.remove(&ctx.id);
            }
        }
        tracing::info!("WatchServer: Connection unbind >> {}", ctx.ip);
    }
}

#[cfg(test)]
mod pack_tests {
    use serde_json::json;

    /// Ruby 2.7 `[v].pack('N')` / `pack('c')` of values past 64 bits.
    #[test]
    fn pack_int_keeps_the_low_bits() {
        for (v, n, c) in [
            (json!(9223372036854775813u64), 0x00000005u32, 0x05u8),
            (json!(18446744073709551615u64), 0xffffffff, 0xff),
            (json!(1.5e20), 0x14980000, 0x00),
            (json!(-1.5e20), 0xeb680000, 0x00),
        ] {
            let i = super::pack_int(&v).unwrap();
            assert_eq!((i as u32, i as i8 as u8), (n, c), "{v}");
        }
    }
}
