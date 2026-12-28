//! Port of `controller/duel_controller.rb`: the listeners a Game, Quest or
//! Raid connection puts on its MultiDuel (`set_duel_handler`) and the
//! commands they send. The handlers queue `(command name, values)`; each
//! server encodes them with its own command table (`wire::encode_named`),
//! because the command numbers differ between servers.
//!
//! `set_cache_act_command(*args)` (Watch recording, only on a Game
//! connection that holds `@watch_duel`) queues the marker [`MSG_WATCH`]
//! with the calling handler's name and its args as JSON, in order with the
//! commands; the Game server stores it in the connection's WatchDuel.

use unlight_protocol::wire::Value;

use crate::rule::chara::Chara;
use crate::rule::entrant::POINT_CHECK_BATTLE;
use crate::rule::event::Listener;
use crate::rule::num::Num;
use crate::rule::{Obj, World, CTRL_BASE, V};

pub const RULE_1VS1: i64 = 0;
pub const RULE_3VS3: i64 = 1;

pub const DUEL_MSGDLG_START: i64 = 0;
pub const DUEL_MSGDLG_DUEL_START: i64 = 2;
pub const DUEL_MSGDLG_M_DUEL_START: i64 = 3;
pub const DUEL_MSGDLG_INITIATIVE: i64 = 4;
pub const DUEL_MSGDLG_DISTANCE: i64 = 5;
pub const DUEL_MSGDLG_CHANGE_CHARA: i64 = 6;
pub const DUEL_MSGDLG_BTL_POINT: i64 = 7;
pub const DUEL_MSGDLG_BTL_RESULT: i64 = 8;
pub const DUEL_MSGDLG_STATE: i64 = 11;
pub const DUEL_MSGDLG_TRAP: i64 = 16;
pub const DUEL_MSGDLG_TRAP_ARLE: i64 = 17;
pub const DUEL_MSGDLG_TRAP_INSC: i64 = 18;
pub const DUEL_MSGDLG_AVOID_DAMAGE: i64 = 21;
pub const DUEL_MSGDLG_CONSTRAINT: i64 = 22;
pub const DUEL_MSGDLG_WEAPON_STATUS_UP: i64 = 23;
pub const DUEL_MSGDLG_SWORD_DEF_UP: i64 = 24;
pub const DUEL_MSGDLG_ARROW_DEF_UP: i64 = 25;
const TRAP_ARLE: i64 = 278;
const TRAP_INSC: i64 = 279;
const PASSIVE_CREATOR: i64 = 7;

/// locale_constants.rb_sb.
pub const DUEL_NAME_PL: &str = "あなた";
pub const DUEL_NAME_FOE: &str = "相手";

/// Queued markers (not commands): `duel_finish_handler` runs here, and
/// `reward_finish_handler` cleared `@reward`.
pub const MSG_FINISH: &str = "@finish";
pub const MSG_REWARD_DONE: &str = "@reward_done";
/// `set_cache_act_command`: values are the handler name and the JSON args.
pub const MSG_WATCH: &str = "@watch";

/// `DUEL_NAME_WATCH` (locale_constants.rb_sb).
pub const DUEL_NAME_WATCH: &str = "__NAME__さん";

/// One queued server command.
pub type Msg = (&'static str, Vec<Value>);

/// The controller side of one connection's duel (`@no`, `@foe` and the
/// commands not yet sent).
#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct DuelCtrl {
    pub no: usize,
    pub foe: usize,
    #[serde(skip)]
    pub out: Vec<Msg>,
    /// `duel_finish_handler` was called (the connection reacts after the update).
    pub finished: bool,
    /// The connection records for Watch (`@watch_duel` is set).
    pub watch: bool,
    /// The connection's `@watch_duel`: `set_cache_act_command` writes it at once.
    #[serde(skip)]
    pub watch_slot: Option<crate::db::watch_duel::WatchSlot>,
}

/// The controllers of the connections on one duel, by side (`@no`), and the
/// side whose listener is running.
#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct Ctrls {
    pub cur: usize,
    pub c: [Option<DuelCtrl>; 2],
    /// The Raid controller's overrides of the ten phase handlers: called
    /// before each of them (`send_damage_handler; boss_duel_finish_check; super`).
    #[serde(skip)]
    pub pre_phase: Option<fn(&mut World)>,
}

pub(crate) fn quest_controller(w: &World) -> anyhow::Result<Option<&Ctrls>> {
    let Some(ctrl) = &w.ctrl else { return Ok(None) };
    let ctrl = ctrl.downcast_ref::<Ctrls>().ok_or_else(|| anyhow::anyhow!("unknown duel controller"))?;
    anyhow::ensure!(ctrl.pre_phase.is_none() && ctrl.c.iter().flatten().all(|side|
        side.out.is_empty() && !side.watch && side.watch_slot.is_none()), "quest controller has unsaved work");
    Ok(Some(ctrl))
}

pub(crate) fn restore_quest_controller(w: &mut World, ctrl: Option<Ctrls>) {
    if let Some(ctrl) = ctrl {
        w.ctrl = Some(Box::new(ctrl));
        w.ctrl_ext = Some(on_event);
    }
}

fn ctrls(w: &mut World) -> &mut Ctrls {
    w.ctrl.as_mut().and_then(|d| d.downcast_mut::<Ctrls>()).expect("no DuelCtrl")
}

/// The controller of the side whose listener is running.
pub fn ctrl(w: &mut World) -> &mut DuelCtrl {
    let c = ctrls(w);
    let cur = c.cur;
    c.c[cur].as_mut().expect("no DuelCtrl")
}

/// Installs the Raid controller's phase handler prelude.
pub fn set_pre_phase(w: &mut World, f: fn(&mut World)) {
    ctrls(w).pre_phase = Some(f);
}

/// The controller `set_duel_handler(no, ..)` installed for side `no`.
pub fn ctrl_at(w: &mut World, no: usize) -> Option<&mut DuelCtrl> {
    w.ctrl.as_mut().and_then(|d| d.downcast_mut::<Ctrls>()).and_then(|c| c.c[no].as_mut())
}

// ---------------------------------------------------------------- values

fn b(v: bool) -> Value {
    Value::Boolean(v)
}

fn i(v: i64) -> Value {
    Value::Int(v as u32)
}

fn s(v: impl Into<String>) -> Value {
    Value::String(v.into().into_bytes())
}

/// A Ruby value passed straight to a `sc_` method.
fn val(v: &V) -> Value {
    match v {
        V::B(x) => b(*x),
        V::I(x) => i(*x),
        // `pack('N')` of a Float: `to_i`, so NaN and ±Infinity raise.
        V::F(x) if !x.is_finite() => panic!("FloatDomainError: {}", crate::rule::num::ruby_float_to_s(*x)),
        V::F(x) => i(crate::rule::num::float_to_i(*x)),
        V::S(x) => s(x.clone()),
        // Packed with `to_i` into a Boolean field; any other field raises.
        V::Nil => Value::Nil,
        other => panic!("cannot send {other:?}"),
    }
}

fn at(v: &V, k: usize) -> &V {
    match v {
        V::A(a) => a.get(k).unwrap_or(&V::Nil),
        _ => &V::Nil,
    }
}

/// Ruby `to_s` as used by `Array#join`.
fn to_s(w: &World, v: &V) -> String {
    match v {
        V::Nil => String::new(),
        V::B(x) => x.to_string(),
        V::I(x) => x.to_string(),
        V::F(x) => Num::F(*x).to_string(),
        V::S(x) => x.clone(),
        V::A(a) => a.iter().map(|x| to_s(w, x)).collect::<Vec<_>>().join(","),
        V::Card(c) => format!("#<ActionCard id={}>", w.cards[*c].id),
        V::Obj(o) => format!("{o:?}"),
    }
}

/// `ActionCard.array2str`.
fn array2str(w: &World, cards: &[usize]) -> String {
    cards.iter().map(|&c| w.cards[c].id.to_string()).collect::<Vec<_>>().join(",")
}

/// `ActionCard.array2str_dir`: `ids << (cc.up?)? 0 : 1` pushes the booleans.
fn array2str_dir(w: &mut World, cards: &[usize]) -> String {
    cards.iter().map(|&c| w.cards[c].up().to_string()).collect::<Vec<_>>().join(",")
}

/// `ActionCard.array2int_dir`.
fn array2int_dir(w: &mut World, cards: &[usize]) -> i64 {
    let mut ids = 0i64;
    for (k, &c) in cards.iter().enumerate() {
        if w.cards[c].up() {
            ids += 1 << k;
        }
    }
    ids
}

fn cards_of(v: &V) -> Vec<usize> {
    match v {
        V::A(a) => a.iter().map(|x| if let V::Card(c) = x { *c } else { panic!("not a card: {x:?}") }).collect(),
        V::Nil => vec![],
        other => panic!("not a card list: {other:?}"),
    }
}

impl DuelCtrl {
    fn send(&mut self, name: &'static str, vals: Vec<Value>) {
        // The `sc_` method packs its arguments right here: nil in a Char or
        // Int field raises inside the handler, as `pack` does.
        if vals.iter().any(|v| matches!(v, Value::Nil)) {
            use unlight_protocol::wire::FieldType;
            let def = [unlight_protocol::game::SEND_TABLE, unlight_protocol::quest::SEND_TABLE, unlight_protocol::raid::SEND_TABLE]
                .into_iter()
                .find_map(|t| t.iter().find(|c| c.name == name));
            if let Some(def) = def {
                for (f, v) in def.fields.iter().zip(&vals) {
                    if matches!(v, Value::Nil) && !matches!(f.ty, FieldType::Boolean) {
                        panic!("no implicit conversion of nil into Integer ({name}.{})", f.name);
                    }
                }
            }
        }
        self.out.push((name, vals));
    }

    /// `set_message_str_data(msgId, *args)`.
    fn message(&mut self, id: i64, args: &[String]) {
        self.send("sc_message_str_data", vec![s(format!("{id}:{}", args.join(",")))]);
    }
}

// ---------------------------------------------------------------- watch

type J = serde_json::Value;

fn jb(v: bool) -> J {
    J::Bool(v)
}

fn ji(v: i64) -> J {
    J::from(v)
}

/// A Ruby Integer or Float.
fn jn(v: Num) -> J {
    match v {
        Num::I(i) => J::from(i),
        Num::F(f) => J::from(f),
    }
}

fn js(v: impl Into<String>) -> J {
    J::String(v.into())
}

/// A String the handler also sent.
fn jbin(v: impl Into<String>) -> J {
    js(v)
}

/// A String built by `Array#join`, never sent.
fn jasc(v: impl Into<String>) -> J {
    js(v)
}

/// A Ruby value as cached for Watch, one the handler also sent: its Strings
/// are binary.
fn jv(w: &World, v: &V) -> J {
    match v {
        V::S(x) => jbin(x.clone()),
        V::A(a) => J::Array(a.iter().map(|x| jv(w, x)).collect()),
        v => jv_unsent(w, v),
    }
}

/// A Ruby value as cached for Watch that was never sent.
fn jv_unsent(w: &World, v: &V) -> J {
    match v {
        V::Nil => J::Null,
        V::B(x) => jb(*x),
        V::I(x) => ji(*x),
        V::F(x) => J::from(*x),
        V::S(x) => js(x.clone()),
        V::A(a) => J::Array(a.iter().map(|x| jv_unsent(w, x)).collect()),
        V::Card(c) => serde_json::json!({ "ActionCard": w.cards[*c].id }),
        V::Obj(o) => js(format!("{o:?}")),
    }
}

/// `!v` of a Ruby value.
fn jnot(v: &V) -> J {
    jb(!v.truthy())
}

/// `set_cache_act_command(*args)` from handler `func`.
/// The marker also carries how many messages the other side had queued:
/// when the cache write raises, Ruby has generated nothing after it.
///
/// With the server's pool the write runs here, inside the handler: a failure
/// raises inside the engine, which stops right there like Ruby's handler (the
/// rest of the event and every later phase never run).
fn rec(w: &mut World, func: &'static str, args: Vec<J>) {
    let c = ctrl(w);
    if let Some(slot) = c.watch_slot.clone().filter(|_| c.watch) {
        let args = J::Array(args.clone());
        let r = crate::rule::live::run(move |pool| async move {
            let taken = slot.lock().unwrap().take();
            let Some(mut wd) = taken else { return Ok(()) };
            let r = wd.set_cache_act_command(&pool, func, args).await;
            *slot.lock().unwrap() = Some(wd);
            r
        });
        match r {
            Some(Ok(())) => return,
            Some(Err(e)) => panic!("{e}"),
            // Offline: the controller writes it before sending (the marker).
            None => {}
        }
    }
    let cs = ctrls(w);
    let other = cs.c[1 - cs.cur].as_ref().map_or(0, |o| o.out.len());
    let c = ctrl(w);
    if c.watch {
        c.send(MSG_WATCH, vec![s(func), s(J::Array(args).to_string()), Value::Int(other as u32)]);
    }
}

/// `DUEL_NAME_WATCH.gsub("__NAME__", duel.avatar_names[k])`.
fn watch_name(w: &World, k: usize) -> J {
    // The replacement's backslash sequences are read; `\k<..>` raises IndexError.
    match crate::rule::num::ruby_gsub_str(DUEL_NAME_WATCH, "__NAME__", &w.duel.avatar_names[k]) {
        Ok(t) => js(t),
        Err(e) => panic!("{e}"),
    }
}

/// `[f_on[0], f_on[1], foe_point_check]`.
fn jpoint(p: &(String, i64), pc: Num) -> J {
    J::Array(vec![jbin(p.0.clone()), ji(p.1), jn(pc)])
}

fn jvals(vals: &[Value]) -> J {
    J::Array(
        vals.iter()
            .map(|v| match v {
                Value::Boolean(b) => jb(*b),
                Value::Int(x) => ji(*x as i64),
                Value::Char(x) => ji(*x as i64),
                Value::String(b) => jbin(unlight_protocol::rawstr::encode(b)),
                Value::Nil => J::Null,
            })
            .collect(),
    )
}

// ---------------------------------------------------------------- handlers

/// Every listener of `set_duel_handler`, in registration order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
enum H {
    OneToOneStart,
    ThreeToThreeStart,
    Finish,
    CharaChangeStart,
    CharaChangeFinish,
    DeadCharaChangeStart,
    DeadCharaChangeFinish,
    PlCharaChange,
    FoeCharaChange,
    StartTurn,
    Refill,
    RefillEvent,
    MoveStart,
    MoveFinish,
    DetermineMove,
    AttackStart,
    AttackFinish,
    DeffenceStart,
    DeffenceFinish,
    BattlePoint,
    BattleResult,
    FinishTurn,
    PlSetDirection,
    PlMoveAdd,
    FoeMoveAdd,
    PlMoveRemove,
    FoeMoveRemove,
    FoeInitDone,
    PlInitDone,
    FoeRotate,
    PlRotate,
    FoeEventRotate,
    PlEventRotate,
    PlBattleAdd,
    FoeBattleAdd,
    PlBattleRemove,
    FoeBattleRemove,
    FoeDeffenceDone,
    FoeAttackDone,
    PlDeffenceDone,
    PlAttackDone,
    PlMove,
    PlHideMove,
    // Entrant events: pl / foe pairs where both exist.
    Damaged(bool),
    PartyDamaged(bool),
    Healed(bool),
    PartyHealed(bool),
    Revive(bool),
    PlConstraint,
    HpChanged(bool),
    Cured(bool),
    Sealed(bool),
    UseActionCard(bool),
    Discard(bool),
    DiscardTable(bool),
    PlPointUpdate,
    PointRewrite(bool),
    SpecialDealed(bool),
    GraveDealed(bool),
    StealDealed(bool),
    SpecialEventCardDealed(bool),
    UpdateCardValue(bool),
    DiceRoll(bool),
    PlUpdateWeapon,
    PlCardsMax,
    TrapAction(bool),
    TrapUpdate(bool),
    FieldStatus(bool),
    PlDuelBonus,
    SpecialMessage(bool),
    AttrRegist(bool),
    DuelMessage(bool),
    SetTurn(bool),
    PlCardLock,
    PlClearCardLocks,
    DeckInit,
    Chance,
    ChanceCreate,
    // Chara card events.
    BuffOn(bool),
    BuffOff(bool),
    BuffUpdate(bool),
    CatState(bool),
    PlFeatOn,
    FoeFeatOn,
    PlFeatOff,
    FoeFeatOff,
    ChangeFeat(bool),
    UseFeat(bool),
    UsePassive(bool),
    ChangeCharaCard(bool),
    OnTransform(bool),
    OffTransform(bool),
    OnPassive(bool),
    OffPassive(bool),
    OnFog(bool),
    OffFog(bool),
    InFog(bool),
    UpdateFeatCondition(bool),
    StuffedToys(bool),
    RewardCandidate,
    RewardBottomDice,
    RewardHighLow,
    RewardResultDice,
    RewardFinish,
}

const ALL: &[H] = &[
    H::OneToOneStart,
    H::ThreeToThreeStart,
    H::Finish,
    H::CharaChangeStart,
    H::CharaChangeFinish,
    H::DeadCharaChangeStart,
    H::DeadCharaChangeFinish,
    H::PlCharaChange,
    H::FoeCharaChange,
    H::StartTurn,
    H::Refill,
    H::RefillEvent,
    H::MoveStart,
    H::MoveFinish,
    H::DetermineMove,
    H::AttackStart,
    H::AttackFinish,
    H::DeffenceStart,
    H::DeffenceFinish,
    H::BattlePoint,
    H::BattleResult,
    H::FinishTurn,
    H::PlSetDirection,
    H::PlMoveAdd,
    H::FoeMoveAdd,
    H::PlMoveRemove,
    H::FoeMoveRemove,
    H::FoeInitDone,
    H::PlInitDone,
    H::FoeRotate,
    H::PlRotate,
    H::FoeEventRotate,
    H::PlEventRotate,
    H::PlBattleAdd,
    H::FoeBattleAdd,
    H::PlBattleRemove,
    H::FoeBattleRemove,
    H::FoeDeffenceDone,
    H::FoeAttackDone,
    H::PlDeffenceDone,
    H::PlAttackDone,
    H::PlMove,
    H::PlHideMove,
    H::Damaged(true),
    H::Damaged(false),
    H::PartyDamaged(true),
    H::PartyDamaged(false),
    H::Healed(true),
    H::Healed(false),
    H::PartyHealed(true),
    H::PartyHealed(false),
    H::Revive(true),
    H::Revive(false),
    H::PlConstraint,
    H::HpChanged(true),
    H::HpChanged(false),
    H::Cured(true),
    H::Cured(false),
    H::Sealed(true),
    H::Sealed(false),
    H::UseActionCard(true),
    H::UseActionCard(false),
    H::Discard(true),
    H::Discard(false),
    H::DiscardTable(true),
    H::DiscardTable(false),
    H::PlPointUpdate,
    H::PointRewrite(true),
    H::PointRewrite(false),
    H::SpecialDealed(true),
    H::SpecialDealed(false),
    H::GraveDealed(true),
    H::GraveDealed(false),
    H::StealDealed(true),
    H::StealDealed(false),
    H::SpecialEventCardDealed(true),
    H::SpecialEventCardDealed(false),
    H::UpdateCardValue(true),
    H::UpdateCardValue(false),
    H::DiceRoll(true),
    H::DiceRoll(false),
    H::PlUpdateWeapon,
    H::PlCardsMax,
    H::TrapAction(true),
    H::TrapAction(false),
    H::TrapUpdate(true),
    H::TrapUpdate(false),
    H::FieldStatus(true),
    H::FieldStatus(false),
    H::PlDuelBonus,
    H::SpecialMessage(true),
    H::SpecialMessage(false),
    H::AttrRegist(true),
    H::AttrRegist(false),
    H::DuelMessage(true),
    H::DuelMessage(false),
    H::SetTurn(true),
    H::SetTurn(false),
    H::PlCardLock,
    H::PlClearCardLocks,
    H::DeckInit,
    H::Chance,
    H::ChanceCreate,
    H::BuffOn(true),
    H::BuffOn(false),
    H::BuffOff(true),
    H::BuffOff(false),
    H::BuffUpdate(true),
    H::BuffUpdate(false),
    H::CatState(true),
    H::CatState(false),
    H::PlFeatOn,
    H::FoeFeatOn,
    H::PlFeatOff,
    H::FoeFeatOff,
    H::ChangeFeat(true),
    H::ChangeFeat(false),
    H::UseFeat(true),
    H::UseFeat(false),
    H::UsePassive(true),
    H::UsePassive(false),
    H::ChangeCharaCard(true),
    H::ChangeCharaCard(false),
    H::OnTransform(true),
    H::OnTransform(false),
    H::OffTransform(true),
    H::OffTransform(false),
    H::OnPassive(true),
    H::OnPassive(false),
    H::OffPassive(true),
    H::OffPassive(false),
    H::OnFog(true),
    H::OnFog(false),
    H::OffFog(true),
    H::OffFog(false),
    H::InFog(true),
    H::InFog(false),
    H::UpdateFeatCondition(true),
    H::UpdateFeatCondition(false),
    H::StuffedToys(true),
    H::StuffedToys(false),
    H::RewardCandidate,
    H::RewardBottomDice,
    H::RewardHighLow,
    H::RewardResultDice,
    H::RewardFinish,
];

fn lslot(slot: usize, h: H) -> Listener {
    Listener::Ext(CTRL_BASE + (slot * ALL.len() + ALL.iter().position(|x| *x == h).unwrap()) as u32)
}

/// `cs_debug_code(code)` on the connection's duel (`None`: `@duel` is nil).
/// `cs_debug_code`'s code as `debug_code` takes it: a nil code matches no `when`.
pub fn debug_code_arg(code: i64, nil: bool) -> i64 {
    if nil {
        DEBUG_CODE_NIL
    } else {
        code
    }
}

/// The code as the `cs_debug_code` log line writes it ("" for nil).
pub fn debug_code_shown(code: i64) -> String {
    if code == DEBUG_CODE_NIL {
        String::new()
    } else {
        code.to_string()
    }
}

const DEBUG_CODE_NIL: i64 = i64::MIN;

pub fn debug_code(w: Option<&mut World>, slot: usize, code: i64) -> anyhow::Result<()> {
    let no_duel = || anyhow::anyhow!("undefined method `entrants' for nil:NilClass");
    let (no, foe) =
        match w.as_ref().and_then(|w| w.ctrl.as_ref()).and_then(|c| c.downcast_ref::<Ctrls>()).and_then(|c| c.c[slot].as_ref()) {
            Some(c) => (c.no, c.foe),
            None => (0, 1),
        };
    match code {
        0 => {
            if let Some(w) = w {
                w.ev(Obj::Ent(foe as u8), "damaged_event", vec![V::I(10)]);
            }
        }
        1 => {
            if let Some(w) = w {
                w.ev(Obj::Ent(no as u8), "damaged_event", vec![V::I(1)]);
            }
        }
        2 => {
            if let Some(w) = w {
                // set_last_turn
                let t = crate::rule::duel::BATTLE_TIMEOUT_TURN - 1;
                w.duel.turn = t;
                w.st(Obj::Duel, "three_to_three_duel").counter = t;
            }
        }
        3 => {
            let w = w.ok_or_else(no_duel)?;
            for e in [no, foe] {
                for k in 0..w.charas[e].len() {
                    let hp = w.ents[e].hit_points[k];
                    if hp > 1 {
                        w.ev(Obj::Ent(e as u8), "party_damaged_event", vec![V::I(k as i64), (hp - 1).v()]);
                    }
                }
            }
        }
        4 => {
            let w = w.ok_or_else(no_duel)?;
            for k in 0..w.charas[no].len() {
                w.ev(Obj::Ent(no as u8), "party_damaged_event", vec![V::I(k as i64), V::I(1)]);
            }
        }
        _ => {}
    }
    Ok(())
}

/// The reward game listeners of `duel_finish_handler` (Quest, Game) on
/// side `s`'s Reward.
pub fn set_reward_handler(w: &mut World, s: usize) {
    let l = |h| lslot(s, h);
    let r = Obj::Reward(s as u8);
    w.add_finish_listener(r, "candidate_cards_list_phase", l(H::RewardCandidate));
    w.add_finish_listener(r, "bottom_dice_num_phase", l(H::RewardBottomDice));
    w.add_finish_listener(r, "high_low_phase", l(H::RewardHighLow));
    w.add_finish_listener(r, "result_dice_event", l(H::RewardResultDice));
    w.add_finish_listener(r, "reward_event", l(H::RewardFinish));
}

/// `set_duel_handler(no, rule)`: installs a fresh DuelCtrl for side `no`.
pub fn set_duel_handler(w: &mut World, no: usize, rule: i64) {
    w.ctrl_ext = Some(on_event);
    if w.ctrl.as_ref().and_then(|c| c.downcast_ref::<Ctrls>()).is_none() {
        w.ctrl = Some(Box::new(Ctrls::default()));
    }
    ctrls(w).c[no] = Some(DuelCtrl { no, foe: if no == 1 { 0 } else { 1 }, ..Default::default() });
    // The listeners added below for cards and charas belong to side `no`.
    let prev = std::mem::replace(&mut ctrls(w).cur, no);
    set_duel_listeners(w, no, rule);
    ctrls(w).cur = prev;
}

fn set_duel_listeners(w: &mut World, no: usize, rule: i64) {
    let l = |h| lslot(no, h);
    let foe = 1 - no;
    let d = Obj::Duel;
    let pe = Obj::Ent(no as u8);
    let fe = Obj::Ent(foe as u8);
    if rule == RULE_1VS1 {
        w.add_start_listener(d, "three_to_three_duel", l(H::OneToOneStart));
        w.add_finish_listener(d, "three_to_three_duel", l(H::Finish));
    } else if rule == RULE_3VS3 {
        w.add_start_listener(d, "three_to_three_duel", l(H::ThreeToThreeStart));
        w.add_finish_listener(d, "three_to_three_duel", l(H::Finish));
        w.add_start_listener(d, "chara_change_phase", l(H::CharaChangeStart));
        w.add_finish_listener(d, "chara_change_phase", l(H::CharaChangeFinish));
        w.add_start_listener(d, "dead_chara_change_phase", l(H::DeadCharaChangeStart));
        w.add_finish_listener(d, "dead_chara_change_phase", l(H::DeadCharaChangeFinish));
        w.add_finish_listener(pe, "chara_change_action", l(H::PlCharaChange));
        w.add_finish_listener(fe, "chara_change_action", l(H::FoeCharaChange));
    }
    w.add_finish_listener(d, "start_turn_phase", l(H::StartTurn));
    w.add_finish_listener(d, "refill_card_phase", l(H::Refill));
    w.add_finish_listener(d, "refill_event_card_phase", l(H::RefillEvent));
    w.add_start_listener(d, "move_card_drop_phase", l(H::MoveStart));
    w.add_finish_listener(d, "move_card_drop_phase", l(H::MoveFinish));
    w.add_finish_listener(d, "determine_move_phase", l(H::DetermineMove));
    w.add_start_listener(d, "attack_card_drop_phase", l(H::AttackStart));
    w.add_finish_listener(d, "attack_card_drop_phase", l(H::AttackFinish));
    w.add_start_listener(d, "deffence_card_drop_phase", l(H::DeffenceStart));
    w.add_finish_listener(d, "deffence_card_drop_phase", l(H::DeffenceFinish));
    w.add_finish_listener(d, "determine_battle_point_phase", l(H::BattlePoint));
    w.add_finish_listener(d, "battle_result_phase", l(H::BattleResult));
    w.add_finish_listener(d, "finish_turn_phase", l(H::FinishTurn));

    w.add_finish_listener(pe, "set_direction_action", l(H::PlSetDirection));
    w.add_finish_listener(pe, "move_card_add_succes_event", l(H::PlMoveAdd));
    w.add_finish_listener(fe, "move_card_add_succes_event", l(H::FoeMoveAdd));
    w.add_finish_listener(pe, "move_card_remove_action", l(H::PlMoveRemove));
    w.add_finish_listener(fe, "move_card_remove_action", l(H::FoeMoveRemove));
    w.add_finish_listener(fe, "init_done_action", l(H::FoeInitDone));
    w.add_finish_listener(pe, "init_done_action", l(H::PlInitDone));
    w.add_finish_listener(fe, "card_rotate_action", l(H::FoeRotate));
    w.add_finish_listener(pe, "card_rotate_action", l(H::PlRotate));
    w.add_finish_listener(fe, "event_card_rotate_action", l(H::FoeEventRotate));
    w.add_finish_listener(pe, "event_card_rotate_action", l(H::PlEventRotate));
    w.add_finish_listener(pe, "battle_card_add_succes_event", l(H::PlBattleAdd));
    w.add_finish_listener(fe, "battle_card_add_succes_event", l(H::FoeBattleAdd));
    w.add_finish_listener(pe, "attack_card_remove_action", l(H::PlBattleRemove));
    w.add_finish_listener(pe, "deffence_card_remove_action", l(H::PlBattleRemove));
    w.add_finish_listener(fe, "attack_card_remove_action", l(H::FoeBattleRemove));
    w.add_finish_listener(fe, "deffence_card_remove_action", l(H::FoeBattleRemove));
    w.add_finish_listener(fe, "deffence_done_action", l(H::FoeDeffenceDone));
    w.add_finish_listener(fe, "attack_done_action", l(H::FoeAttackDone));
    w.add_finish_listener(pe, "deffence_done_action", l(H::PlDeffenceDone));
    w.add_finish_listener(pe, "attack_done_action", l(H::PlAttackDone));
    w.add_finish_listener(pe, "move_action", l(H::PlMove));
    w.add_finish_listener(pe, "hide_move_action", l(H::PlHideMove));

    let pair = |w: &mut World, name: &'static str, h: fn(bool) -> H| {
        w.add_finish_listener(pe, name, l(h(true)));
        w.add_finish_listener(fe, name, l(h(false)));
    };
    pair(w, "damaged_event", H::Damaged);
    pair(w, "party_damaged_event", H::PartyDamaged);
    pair(w, "healed_event", H::Healed);
    pair(w, "party_healed_event", H::PartyHealed);
    pair(w, "revive_event", H::Revive);
    w.add_finish_listener(pe, "constraint_event", l(H::PlConstraint));
    pair(w, "hit_point_changed_event", H::HpChanged);
    pair(w, "cured_event", H::Cured);
    pair(w, "sealed_event", H::Sealed);
    pair(w, "use_action_card_event", H::UseActionCard);
    pair(w, "discard_event", H::Discard);
    pair(w, "discard_table_event", H::DiscardTable);
    w.add_finish_listener(pe, "point_update_event", l(H::PlPointUpdate));
    pair(w, "point_rewrite_event", H::PointRewrite);
    pair(w, "special_dealed_event", H::SpecialDealed);
    pair(w, "grave_dealed_event", H::GraveDealed);
    pair(w, "steal_dealed_event", H::StealDealed);
    pair(w, "special_event_card_dealed_event", H::SpecialEventCardDealed);
    pair(w, "update_card_value_event", H::UpdateCardValue);
    pair(w, "dice_roll_event", H::DiceRoll);
    w.add_finish_listener(pe, "update_weapon_event", l(H::PlUpdateWeapon));
    w.add_finish_listener(pe, "cards_max_update_event", l(H::PlCardsMax));
    pair(w, "trap_action_event", H::TrapAction);
    pair(w, "trap_update_event", H::TrapUpdate);
    pair(w, "set_field_status_event", H::FieldStatus);
    w.add_finish_listener(pe, "duel_bonus_event", l(H::PlDuelBonus));
    pair(w, "special_message_event", H::SpecialMessage);
    pair(w, "duel_message_event", H::DuelMessage);
    pair(w, "attribute_regist_message_event", H::AttrRegist);
    pair(w, "set_turn_event", H::SetTurn);
    w.add_finish_listener(pe, "card_lock_event", l(H::PlCardLock));
    w.add_finish_listener(pe, "clear_card_locks_event", l(H::PlClearCardLocks));

    w.add_finish_listener(Obj::Deck, "deck_init_event", l(H::DeckInit));
    w.add_finish_listener(Obj::Deck, "append_joker_card_event", l(H::DeckInit));

    // `all_cards_add_event_listener(:add_finish_listener_chance_event)`: deck, then each event deck.
    for deck in [Obj::Deck, Obj::EvDeck(0), Obj::EvDeck(1)] {
        for c in deck_all_cards(w, deck) {
            let lh = lslot(ctrls(w).cur, H::Chance);
            w.add_finish_listener(Obj::Card(c as u16), "chance_event", lh);
        }
        if deck != Obj::Deck {
            w.add_finish_listener(deck, "create_chance_card_event", l(H::ChanceCreate));
        }
    }

    for (side, pl) in [(no, true), (foe, false)] {
        for k in 0..w.charas[side].len() {
            let o = Obj::Chara(side as u8, k as u8);
            w.add_finish_listener(o, "on_buff_event", l(H::BuffOn(pl)));
        }
    }
    let chara_pairs: &[(&'static str, fn(bool) -> H)] = &[
        ("off_buff_event", H::BuffOff),
        ("update_buff_event", H::BuffUpdate),
        ("update_cat_state_event", H::CatState),
    ];
    for &(name, h) in chara_pairs {
        for (side, pl) in [(no, true), (foe, false)] {
            for k in 0..w.charas[side].len() {
                w.add_finish_listener(Obj::Chara(side as u8, k as u8), name, l(h(pl)));
            }
        }
    }
    for (name, hp, hf) in [
        ("on_feat_event", H::PlFeatOn, H::FoeFeatOn),
        ("off_feat_event", H::PlFeatOff, H::FoeFeatOff),
    ] {
        for (side, h) in [(no, hp), (foe, hf)] {
            for k in 0..w.charas[side].len() {
                w.add_finish_listener(Obj::Chara(side as u8, k as u8), name, l(h));
            }
        }
    }
    let chara_pairs2: &[(&'static str, fn(bool) -> H)] = &[
        ("change_feat_event", H::ChangeFeat),
        ("use_feat_event", H::UseFeat),
        ("use_passive_event", H::UsePassive),
        ("change_chara_card_event", H::ChangeCharaCard),
        ("on_transform_event", H::OnTransform),
        ("off_transform_event", H::OffTransform),
        ("on_passive_event", H::OnPassive),
        ("off_passive_event", H::OffPassive),
        ("on_lost_in_the_fog_event", H::OnFog),
        ("off_lost_in_the_fog_event", H::OffFog),
        ("in_the_fog_event", H::InFog),
        ("update_feat_condition_event", H::UpdateFeatCondition),
        ("stuffed_toys_set_event", H::StuffedToys),
    ];
    for &(name, h) in chara_pairs2 {
        for (side, pl) in [(no, true), (foe, false)] {
            for k in 0..w.charas[side].len() {
                w.add_finish_listener(Obj::Chara(side as u8, k as u8), name, l(h(pl)));
            }
        }
    }
}

/// `Deck#all_cards_add_event_listener` walks `@cards` (every card of the deck).
fn deck_all_cards(w: &World, deck: Obj) -> Vec<usize> {
    match deck {
        Obj::Deck => w.deck.cards.clone(),
        Obj::EvDeck(k) => w.edecks[k as usize].cards.clone(),
        _ => unreachable!(),
    }
}

fn cur_no(w: &World, e: usize) -> i64 {
    w.ents[e].current_chara_card_no.raw()
}

fn cur_id(w: &World, e: usize) -> i64 {
    let c: &Chara = w.cur_chara(e);
    c.row.id
}

fn wb_str(w: &World, e: usize) -> String {
    let v = w.ents[e].weapon_bonus_at(w.ents[e].current_chara_card_no.raw());
    to_s(w, &v)
}

/// `entrant.current_on_cards` -> (ids, value).
fn on_cards(w: &World, e: usize) -> (String, i64) {
    (array2str(w, &w.ents[e].table), w.ents[e].current_on_card_value())
}

/// `entrant.point_check` (returns `@before_point = tmp_power`).
fn point_check(w: &mut World, e: usize) -> Num {
    w.point_check(e, POINT_CHECK_BATTLE, false);
    w.ents[e].tmp_power
}

/// Returns `[foe_point_update_arg, pl_point_update_arg]` for Watch.
fn point_updates(w: &mut World, no: usize, foe: usize) -> [J; 2] {
    let f_on = on_cards(w, foe);
    let p_on = on_cards(w, no);
    let fpc = point_check(w, foe);
    let ppc = point_check(w, no);
    let r = [jpoint(&f_on, fpc), jpoint(&p_on, ppc)];
    let c = ctrl(w);
    c.send("sc_entrant_point_update_event", vec![b(false), s(f_on.0), i(f_on.1), i(fpc.to_i())]);
    c.send("sc_entrant_point_update_event", vec![b(true), s(p_on.0), i(p_on.1), i(ppc.to_i())]);
    r
}

/// The six table arguments of the drop-phase finish commands.
fn tables(w: &mut World, ret: &V, no: usize, foe: usize) -> Vec<Value> {
    let pc = cards_of(at(ret, no));
    let fc = cards_of(at(ret, foe));
    let a = array2str(w, &pc);
    let b_ = array2str_dir(w, &pc);
    let c = array2str(w, &fc);
    let d = array2str_dir(w, &fc);
    vec![s(a), s(b_), s(c), s(d), b(w.ents[no].table_cards_lock), b(w.ents[foe].table_cards_lock)]
}

fn chara_change_finish(w: &mut World, dead: bool) {
    let (no, foe) = {
        let c = ctrl(w);
        (c.no, c.foe)
    };
    // `duel.entrants.each { |e| e.chara_change_action if e.not_change_done? }`
    for e in 0..2 {
        if !w.ents[e].change_done {
            w.ev(Obj::Ent(e as u8), "chara_change_action", vec![]);
        }
    }
    let (fno, fid, fwb) = (cur_no(w, foe), cur_id(w, foe), wb_str(w, foe));
    let c = ctrl(w);
    c.send("sc_entrant_chara_change_action", vec![b(false), i(fno), i(fid), s(fwb.clone())]);
    c.message(DUEL_MSGDLG_CHANGE_CHARA, &[]);
    c.send(if dead { "sc_duel_dead_chara_change_phase_finish" } else { "sc_duel_chara_change_phase_finish" }, vec![]);
    // The foe's String was sent; the player's `join` was not.
    let pl_cc = J::Array(vec![ji(cur_no(w, no)), ji(cur_id(w, no)), jasc(wb_str(w, no))]);
    let foe_cc = J::Array(vec![ji(fno), ji(fid), jbin(fwb)]);
    if dead {
        rec(w, "duel_dead_chara_change_phase_finish_handler", vec![pl_cc, foe_cc]);
    } else {
        rec(w, "duel_chara_change_phase_finish_handler", vec![jb(false), pl_cc, foe_cc]);
    }
}

fn add_foe_chara_listeners(w: &mut World, foe: usize) {
    let o = Obj::Chara(foe as u8, w.ents[foe].current_chara_card_no.idx() as u8);
    for (name, h) in [
        ("on_buff_event", H::BuffOn(false)),
        ("off_buff_event", H::BuffOff(false)),
        ("update_buff_event", H::BuffUpdate(false)),
        ("on_feat_event", H::FoeFeatOn),
        ("off_feat_event", H::FoeFeatOff),
        ("use_feat_event", H::UseFeat(false)),
        ("use_passive_event", H::UsePassive(false)),
        ("change_chara_card_event", H::ChangeCharaCard(false)),
        ("on_transform_event", H::OnTransform(false)),
        ("stuffed_toys_set_event", H::StuffedToys(false)),
        ("off_transform_event", H::OffTransform(false)),
        ("on_passive_event", H::OnPassive(false)),
        ("off_passive_event", H::OffPassive(false)),
    ] {
        let lh = lslot(ctrls(w).cur, h);
        w.add_finish_listener(o, name, lh);
    }
}

fn on_event(w: &mut World, id: u32, src: Obj, ret: Option<&V>) {
    let h = ALL[id as usize % ALL.len()];
    let slot = id as usize / ALL.len();
    let prev = std::mem::replace(&mut ctrls(w).cur, slot);
    if matches!(
        h,
        H::StartTurn
            | H::Refill
            | H::RefillEvent
            | H::MoveFinish
            | H::DetermineMove
            | H::AttackFinish
            | H::DeffenceFinish
            | H::BattlePoint
            | H::BattleResult
            | H::FinishTurn
    ) {
        if let Some(f) = ctrls(w).pre_phase {
            f(w);
        }
    }
    on_side_event(w, h, src, ret);
    ctrls(w).cur = prev;
}

fn on_side_event(w: &mut World, h: H, src: Obj, ret: Option<&V>) {
    let nil = V::Nil;
    let ret = ret.unwrap_or(&nil).clone();
    let (no, foe) = {
        let c = ctrl(w);
        (c.no, c.foe)
    };
    let side = |pl: bool| if pl { no } else { foe };
    let msg_name = |pl: bool| if pl { DUEL_NAME_PL } else { DUEL_NAME_FOE }.to_string();
    match h {
        H::OneToOneStart | H::ThreeToThreeStart => {
            if w.duel.turn == 0 {
                let m = if h == H::OneToOneStart { DUEL_MSGDLG_DUEL_START } else { DUEL_MSGDLG_M_DUEL_START };
                ctrl(w).message(m, &[]);
                let f = if h == H::OneToOneStart { "one_to_one_duel_start_handler" } else { "three_to_three_duel_start_handler" };
                rec(w, f, vec![]);
            }
        }
        H::Finish => {
            let c = ctrl(w);
            c.finished = true;
            c.send(MSG_FINISH, vec![]);
        }
        H::RewardCandidate => {
            if ret.truthy() {
                let list = at(&ret, 0);
                let j = |k: usize| match at(list, k) {
                    V::Nil => String::new(),
                    x => to_s(w, x),
                };
                let (a, b_, c, d) = (j(0), j(1), j(2), j(3));
                let bonus = val(at(&ret, 1));
                ctrl(w).send("sc_reward_candidate_cards_list", vec![s(a), s(b_), s(c), s(d), bonus]);
            }
        }
        H::RewardBottomDice => {
            if ret.truthy() {
                let d = to_s(w, &ret);
                ctrl(w).send("sc_bottom_dice_num", vec![s(d)]);
            }
        }
        H::RewardHighLow => {
            if ret.truthy() && at(&ret, 3).truthy() {
                let get = to_s(w, at(&ret, 1));
                let next = to_s(w, at(&ret, 2));
                let (win, bonus) = (val(at(&ret, 0)), val(at(&ret, 3)));
                ctrl(w).send("sc_high_low_result", vec![win, s(get), s(next), bonus]);
            }
        }
        H::RewardResultDice => {
            let d = to_s(w, &ret);
            ctrl(w).send("sc_reward_result_dice", vec![s(d)]);
        }
        H::RewardFinish => {
            let Obj::Reward(rs) = src else { unreachable!() };
            let r = w.reward(rs as usize).clone();
            let f = r.final_result.clone().expect("undefined method `[]' for nil:NilClass");
            let c = ctrl(w);
            let get = match &f.card {
                Some(card) => {
                    let get = card.iter().map(|x| x.map_or(String::new(), |v| v.to_string())).collect::<Vec<_>>().join(",");
                    let inv = f.inv_ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
                    c.send("sc_chara_card_inventory_info", vec![s(inv), s(get.clone())]);
                    get
                }
                None => String::new(),
            };
            c.send(
                "sc_reward_final_result",
                vec![s(get), i(r.total_gems.trunc() as i64), i(r.total_exp.trunc() as i64), i(r.add_point)],
            );
            match &f.card {
                // The log line reads `r[1][0]` and raises before `@reward = nil`.
                None => tracing::error!("duel_high_low_finish: undefined method `[]' for nil:NilClass"),
                Some(card) => {
                    tracing::info!(
                        "[duel_high_low_finish] reward_type:{:?} reward_id:{:?} reward_value:{:?} step_num:{} inv_id:{:?}",
                        card.first(),
                        card.get(1),
                        card.get(2),
                        f.step_num,
                        f.inv_ids
                    );
                    c.send(MSG_REWARD_DONE, vec![]);
                }
            }
        }
        H::StartTurn => {
            ctrl(w).send("sc_duel_start_turn_phase", vec![val(&ret)]);
            let a = jv(w, &ret);
            rec(w, "duel_start_turn_phase_handler", vec![a]);
        }
        H::Refill | H::RefillEvent => {
            if ret.truthy() {
                let size = cards_of(at(&ret, foe)).len() as i64;
                let pc = cards_of(at(&ret, no));
                let a = array2str(w, &pc);
                let d = array2int_dir(w, &pc);
                let name = if h == H::Refill { "sc_duel_refill_phase" } else { "sc_duel_refill_event_phase" };
                ctrl(w).send(name, vec![s(a), i(d), i(size)]);
                let zeros = vec!["0"; pc.len()].join(",");
                let f = if h == H::Refill { "duel_refill_card_phase_handler" } else { "duel_refill_event_card_phase_handler" };
                rec(w, f, vec![jasc(zeros), ji(0), ji(size)]);
            }
        }
        H::MoveStart => {
            ctrl(w).send("sc_duel_move_card_drop_phase_start", vec![]);
            rec(w, "duel_move_card_phase_start_handler", vec![]);
        }
        H::MoveFinish => {
            ctrl(w).send("sc_duel_move_card_drop_phase_finish", vec![]);
            rec(w, "duel_move_card_phase_finish_handler", vec![]);
        }
        H::DetermineMove => {
            let first = w.duel.initi[0];
            let fe = w.first_entrant();
            let initi = first == no;
            ctrl(w).message(DUEL_MSGDLG_INITIATIVE, &[msg_name(initi)]);
            let dist = w.distance_appearance(fe);
            let mut args = vec![b(initi), i(dist)];
            let t = tables(w, &ret, no, foe);
            args.extend(t[..4].iter().cloned());
            args.push(val(at(&ret, no + 2)));
            args.push(val(at(&ret, foe + 2)));
            args.extend(t[4..].iter().cloned());
            // Ruby records `ret[@no+2]` / `ret[@foe+2]` themselves (negative
            // when moving forward, a Float for a Float move point), not as packed.
            let mut move_args = jvals(&args);
            if let J::Array(m) = &mut move_args {
                m[6] = jv(w, at(&ret, no + 2));
                m[7] = jv(w, at(&ret, foe + 2));
            }
            let c = ctrl(w);
            c.send("sc_duel_determine_move_phase", args);
            c.message(DUEL_MSGDLG_DISTANCE, &[dist.to_string()]);
            let aud = J::Array(vec![ji(DUEL_MSGDLG_INITIATIVE), watch_name(w, first)]);
            let dista = J::Array(vec![ji(DUEL_MSGDLG_DISTANCE), ji(w.ents[fe].distance)]);
            rec(w, "duel_determine_move_phase_handler", vec![aud, move_args, dista]);
        }
        H::CharaChangeStart => {
            let (p, f) = (w.ents[no].change_done, w.ents[foe].change_done);
            ctrl(w).send("sc_duel_chara_change_phase_start", vec![b(p), b(f)]);
            rec(w, "duel_chara_change_phase_start_handler", vec![jb(p), jb(f)]);
        }
        H::CharaChangeFinish => chara_change_finish(w, false),
        H::DeadCharaChangeStart => {
            let (p, f) = (w.ents[no].change_done, w.ents[foe].change_done);
            let pt = array2str(w, &w.ents[no].table.clone());
            let ft = array2str(w, &w.ents[foe].table.clone());
            ctrl(w).send("sc_duel_dead_chara_change_phase_start", vec![b(p), b(f), s(pt.clone()), s(ft.clone())]);
            rec(w, "duel_dead_chara_change_phase_start_handler", vec![jb(p), jb(f), jbin(pt), jbin(ft)]);
        }
        H::DeadCharaChangeFinish => chara_change_finish(w, true),
        H::AttackStart | H::DeffenceStart => {
            let [fp, pp] = point_updates(w, no, foe);
            let (initi, name) = if h == H::AttackStart {
                (w.duel.initi[0] == no, "sc_duel_attack_card_drop_phase_start")
            } else {
                (w.duel.initi[1] == no, "sc_duel_deffence_card_drop_phase_start")
            };
            ctrl(w).send(name, vec![b(initi)]);
            let f = if h == H::AttackStart { "duel_attack_card_phase_start_handler" } else { "duel_deffence_card_phase_start_handler" };
            rec(w, f, vec![fp, pp, jb(initi)]);
        }
        H::AttackFinish | H::DeffenceFinish => {
            let [fp, pp] = point_updates(w, no, foe);
            let t = tables(w, &ret, no, foe);
            let name = if h == H::AttackFinish { "sc_duel_attack_card_drop_phase_finish" } else { "sc_duel_deffence_card_drop_phase_finish" };
            let tj = jvals(&t);
            ctrl(w).send(name, t);
            let f = if h == H::AttackFinish { "duel_attack_card_phase_finish_handler" } else { "duel_deffence_card_phase_finish_handler" };
            rec(w, f, vec![fp, pp, tj]);
        }
        H::BattlePoint => {
            let p = w.ents[w.duel.initi[0]].tmp_power;
            ctrl(w).message(DUEL_MSGDLG_BTL_POINT, &[p.to_string()]);
            let t = tables(w, &ret, no, foe);
            let tj = jvals(&t);
            ctrl(w).send("sc_duel_determine_battle_point_phase", t);
            rec(w, "duel_det_battle_point_phase_handler", vec![J::Array(vec![ji(DUEL_MSGDLG_BTL_POINT), jn(p)]), tj]);
        }
        H::BattleResult => {
            // The watch name's gsub runs first, whatever the result (it can raise).
            let wn = watch_name(w, w.duel.initi[0]);
            let initi = w.duel.initi[0] == no;
            if at(&ret, 0).arr().is_empty() {
                ctrl(w).message(DUEL_MSGDLG_BTL_RESULT, &[msg_name(initi)]);
            }
            let a = to_s(w, at(&ret, 0));
            let c_ = to_s(w, at(&ret, 1));
            ctrl(w).send("sc_duel_battle_result_phase", vec![b(initi), s(a.clone()), s(c_.clone())]);
            let aud = if at(&ret, 0).arr().is_empty() {
                J::Array(vec![ji(DUEL_MSGDLG_BTL_RESULT), wn])
            } else {
                J::Null
            };
            rec(w, "duel_battle_result_phase_handler", vec![aud, J::Array(vec![jb(initi), jbin(a), jbin(c_)])]);
        }
        H::FinishTurn => {
            let d = w.ents[no].direction;
            // A nil @direction cannot be packed.
            if d == crate::rule::entrant::DIRECTION_NIL {
                panic!("cannot send Nil");
            }
            ctrl(w).send("sc_entrant_set_direction_action", vec![b(true), i(d)]);
            let r = jv(w, &ret);
            rec(w, "duel_finish_turn_phase_handler", vec![ji(d), r]);
        }
        H::PlSetDirection => {
            ctrl(w).send("sc_entrant_set_direction_action", vec![b(true), val(&ret)]);
            let r = jv(w, &ret);
            rec(w, "pl_entrant_set_direction_action_handler", vec![r]);
        }
        H::PlMoveAdd | H::FoeMoveAdd | H::PlBattleAdd | H::FoeBattleAdd => {
            if ret.truthy() {
                let pl = matches!(h, H::PlMoveAdd | H::PlBattleAdd);
                let name = if matches!(h, H::PlMoveAdd | H::FoeMoveAdd) { "sc_entrant_move_card_add_action" } else { "sc_entrant_battle_card_add_action" };
                let second = if pl { val(at(&ret, 1)) } else { i(0) };
                ctrl(w).send(name, vec![b(pl), val(at(&ret, 0)), second]);
                let f = match h {
                    H::PlMoveAdd => "pl_entrant_move_card_add_action_handler",
                    H::FoeMoveAdd => "foe_entrant_move_card_add_action_handler",
                    H::PlBattleAdd => "pl_entrant_battle_card_add_action_handler",
                    _ => "foe_entrant_battle_card_add_action_handler",
                };
                let r0 = jv(w, at(&ret, 0));
                rec(w, f, vec![r0, ji(0)]);
            }
        }
        H::PlMoveRemove | H::FoeMoveRemove | H::PlBattleRemove | H::FoeBattleRemove => {
            let pl = matches!(h, H::PlMoveRemove | H::PlBattleRemove);
            let name = if matches!(h, H::PlMoveRemove | H::FoeMoveRemove) { "sc_entrant_move_card_remove_action" } else { "sc_entrant_battle_card_remove_action" };
            let second = if pl { val(at(&ret, 1)) } else { i(0) };
            ctrl(w).send(name, vec![b(pl), val(at(&ret, 0)), second]);
            let f = match h {
                H::PlMoveRemove => "pl_entrant_move_card_remove_action_handler",
                H::FoeMoveRemove => "foe_entrant_move_card_remove_action_handler",
                H::PlBattleRemove => "pl_entrant_battle_card_remove_action_handler",
                _ => "foe_entrant_battle_card_remove_action_handler",
            };
            let r0 = jv(w, at(&ret, 0));
            rec(w, f, vec![r0, ji(0)]);
        }
        H::PlCharaChange => {
            let wb = to_s(w, at(&ret, 2));
            ctrl(w).send("sc_entrant_chara_change_action", vec![b(true), val(at(&ret, 0)), val(at(&ret, 1)), s(wb.clone())]);
            let (r0, r1) = (jv(w, at(&ret, 0)), jv(w, at(&ret, 1)));
            // The recorded `ret[2].join(",")` is another String than the one sent.
            rec(w, "pl_entrant_chara_change_action_handler", vec![r0, r1, jasc(wb)]);
        }
        H::FoeCharaChange => {}
        H::FoeInitDone | H::PlInitDone | H::FoeAttackDone | H::FoeDeffenceDone | H::PlAttackDone | H::PlDeffenceDone => {
            let (name, pl, f) = match h {
                H::FoeInitDone => ("sc_entrant_init_done_action", false, "foe_entrant_init_done_action_handler"),
                H::PlInitDone => ("sc_entrant_init_done_action", true, "pl_entrant_init_done_action_handler"),
                H::FoeAttackDone => ("sc_entrant_attack_done_action", false, "foe_entrant_attack_done_action_handler"),
                H::FoeDeffenceDone => ("sc_entrant_deffence_done_action", false, "foe_entrant_deffence_done_action_handler"),
                H::PlAttackDone => ("sc_entrant_attack_done_action", true, "pl_entrant_attack_done_action_handler"),
                _ => ("sc_entrant_deffence_done_action", true, "pl_entrant_deffence_done_action_handler"),
            };
            ctrl(w).send(name, vec![b(pl)]);
            rec(w, f, vec![]);
        }
        H::FoeRotate | H::PlRotate | H::FoeEventRotate | H::PlEventRotate => {
            if ret.truthy() {
                let pl = matches!(h, H::PlRotate | H::PlEventRotate);
                let name = if matches!(h, H::FoeRotate | H::PlRotate) { "sc_entrant_card_rotate_action" } else { "sc_entrant_event_card_rotate_action" };
                let third = if h == H::FoeRotate { i(0) } else { val(at(&ret, 2)) };
                ctrl(w).send(name, vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1)), third, val(at(&ret, 3))]);
                let f = match h {
                    H::FoeRotate => "foe_entrant_card_rotate_action_handler",
                    H::PlRotate => "pl_entrant_card_rotate_action_handler",
                    H::FoeEventRotate => "foe_entrant_event_card_rotate_action_handler",
                    _ => "pl_entrant_event_card_rotate_action_handler",
                };
                let r: Vec<J> = (0..4).map(|k| jv(w, at(&ret, k))).collect();
                let third = if matches!(h, H::FoeRotate | H::PlRotate) { ji(0) } else { r[2].clone() };
                rec(w, f, vec![r[0].clone(), r[1].clone(), third, r[3].clone()]);
            }
        }
        H::PlMove => {
            ctrl(w).send("sc_entrant_move_action", vec![val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = ("pl_entrant_move_action_handler", vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::PlHideMove => {
            ctrl(w).send("sc_entrant_hide_move_action", vec![val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = ("pl_entrant_hide_move_action_handler", vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::Damaged(pl) => {
            ctrl(w).send("sc_entrant_damaged_event", vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1))]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_damaged_event_handler" } else { "foeEntrant_damaged_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::Healed(pl) => {
            ctrl(w).send("sc_entrant_healed_event", vec![b(pl), val(first(&ret))]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_healed_event_handler" } else { "foeEntrant_healed_event_handler" }, vec![jv(w, first(&ret))]);
            rec(w, f, a);
        }
        H::PartyHealed(pl) => {
            ctrl(w).send("sc_entrant_party_healed_event", vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1))]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_party_healed_event_handler" } else { "foeEntrant_party_healed_event_handler" }, vec![jv(w, at(&ret, 0)), jv(w, at(&ret, 1))]);
            rec(w, f, a);
        }
        H::Revive(pl) => {
            ctrl(w).send("sc_entrant_revive_event", vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1))]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_revive_event_handler" } else { "foeEntrant_revive_event_handler" }, vec![jv(w, at(&ret, 0)), jv(w, at(&ret, 1))]);
            rec(w, f, a);
        }
        H::PlConstraint => {
            ctrl(w).send("sc_entrant_constraint_event", vec![b(true), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = ("plEntrant_constraint_event_handler", vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::HpChanged(pl) => {
            ctrl(w).send("sc_entrant_hit_point_changed_event", vec![b(pl), val(first(&ret))]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_hit_point_changed_event_handler" } else { "foeEntrant_hit_point_changed_event_handler" }, vec![jv(w, first(&ret))]);
            rec(w, f, a);
        }
        H::PartyDamaged(pl) => {
            ctrl(w).send("sc_entrant_party_damaged_event", vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1)), val(at(&ret, 2))]);
            let a = (0..3).map(|k| jv(w, at(&ret, k))).collect();
            rec(w, if pl { "plEntrant_party_damaged_event_handler" } else { "foeEntrant_party_damaged_event_handler" }, a);
        }
        H::Cured(pl) => {
            ctrl(w).send("sc_entrant_cured_event", vec![b(pl)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_cured_event_handler" } else { "foeEntrant_cured_event_handler" }, vec![]);
            rec(w, f, a);
        }
        H::Sealed(pl) => ctrl(w).send("sc_entrant_sealed_event", vec![b(pl)]),
        H::UseActionCard(pl) => {
            ctrl(w).send("sc_entrant_use_action_card_event", vec![b(pl), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_use_action_card_event_handler" } else { "foeEntrant_use_action_card_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::Discard(pl) => {
            ctrl(w).send("sc_entrant_discard_event", vec![b(pl), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_discard_event_handler" } else { "foeEntrant_discard_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::DiscardTable(pl) => {
            ctrl(w).send("sc_entrant_discard_table_event", vec![b(pl), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_discard_table_event_handler" } else { "foeEntrant_discard_table_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::PlPointUpdate => {
            let p = on_cards(w, no);
            ctrl(w).send("sc_entrant_point_update_event", vec![b(true), s(p.0.clone()), i(p.1), val(&ret)]);
            let r = jv(w, &ret);
            rec(w, "plEntrant_point_update_event_handler", vec![jbin(p.0), ji(p.1), r]);
        }
        H::PointRewrite(pl) => {
            ctrl(w).send("sc_entrant_point_rewrite_event", vec![b(pl), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_point_rewrite_event_handler" } else { "foeEntrant_point_rewrite_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::SpecialDealed(pl) | H::GraveDealed(pl) | H::StealDealed(pl) | H::SpecialEventCardDealed(pl) => {
            let cs = cards_of(&ret);
            let size = cs.len() as i64;
            let (name, show) = match h {
                H::SpecialDealed(_) => ("sc_entrant_special_dealed_event", pl),
                H::GraveDealed(_) => ("sc_entrant_grave_dealed_event", true),
                H::StealDealed(_) => ("sc_entrant_steal_dealed_event", true),
                _ => ("sc_entrant_special_event_card_dealed_event", pl),
            };
            let (a, d) = if show { (array2str(w, &cs), array2int_dir(w, &cs)) } else { (String::new(), 0) };
            let size = if matches!(h, H::SpecialEventCardDealed(true)) { 0 } else { size };
            ctrl(w).send(name, vec![b(pl), s(a.clone()), i(d), i(size)]);
            let f = match (h, pl) {
                (H::SpecialDealed(_), true) => "plEntrant_special_dealed_event_handler",
                (H::SpecialDealed(_), false) => "foeEntrant_special_dealed_event_handler",
                (H::GraveDealed(_), true) => "plEntrant_grave_dealed_event_handler",
                (H::GraveDealed(_), false) => "foeEntrant_grave_dealed_event_handler",
                (H::StealDealed(_), true) => "plEntrant_steal_dealed_event_handler",
                (H::StealDealed(_), false) => "foeEntrant_steal_dealed_event_handler",
                (_, true) => "plEntrant_special_event_card_dealed_event_handler",
                (_, false) => "foeEntrant_special_event_card_dealed_event_handler",
            };
            // `foeEntrant_special_dealed` records another `""` literal than the one sent.
            let a = if matches!(h, H::SpecialDealed(false)) { js(a) } else { jbin(a) };
            rec(w, f, vec![a, ji(d), ji(size)]);
        }
        H::UpdateCardValue(pl) => {
            ctrl(w).send(
                "sc_entrant_update_card_value_event",
                vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1)), val(at(&ret, 2)), val(at(&ret, 3))],
            );
            let a = (0..4).map(|k| jv(w, at(&ret, k))).collect();
            rec(w, if pl { "plEntrant_update_card_value_event_handler" } else { "foeEntrant_update_card_value_event_handler" }, a);
        }
        H::DiceRoll(pl) => {
            let a = to_s(w, at(&ret, 0));
            let c_ = to_s(w, at(&ret, 1));
            ctrl(w).send("sc_duel_battle_result_phase", vec![b(pl), s(a.clone()), s(c_.clone())]);
            rec(w, if pl { "plEntrant_dice_roll_event_handler" } else { "foeEntrant_dice_roll_event_handler" }, vec![jbin(a), jbin(c_)]);
        }
        H::PlUpdateWeapon => {
            let a = to_s(w, at(&ret, 0));
            let c_ = to_s(w, at(&ret, 1));
            ctrl(w).send("sc_entrant_update_weapon_event", vec![b(true), s(a.clone()), s(c_.clone())]);
            rec(w, "plEntrant_update_weapon_event_handler", vec![jbin(a), jbin(c_)]);
        }
        H::PlCardsMax => {
            ctrl(w).send("sc_entrant_cards_max_update_event", vec![b(true), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = ("plEntrant_cards_max_update_event_handler", vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::PlDuelBonus => {
            ctrl(w).send("sc_duel_bonus_event", vec![val(at(&ret, 0)), val(at(&ret, 1))]);
            let (f, a): (&'static str, Vec<J>) = ("plEntrant_duel_bonus_event_handler", vec![jv(w, at(&ret, 0)), jv(w, at(&ret, 1))]);
            rec(w, f, a);
        }
        H::SpecialMessage(_) | H::AttrRegist(_) => {
            ctrl(w).send("sc_message", vec![val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (match h { H::SpecialMessage(true) => "plEntrant_special_message_event_handler", H::SpecialMessage(false) => "foeEntrant_special_message_event_handler", H::AttrRegist(true) => "plEntrant_attribute_regist_message_event_handler", _ => "foeEntrant_attribute_regist_message_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::DuelMessage(pl) => {
            let id = at(&ret, 0).i();
            let name = msg_name(pl);
            let (args, ja) = match id {
                DUEL_MSGDLG_WEAPON_STATUS_UP | DUEL_MSGDLG_SWORD_DEF_UP | DUEL_MSGDLG_ARROW_DEF_UP => {
                    (vec![name.clone()], vec![ji(id), js(name)])
                }
                DUEL_MSGDLG_AVOID_DAMAGE | DUEL_MSGDLG_CONSTRAINT => {
                    (vec![to_s(w, at(&ret, 1)), name.clone()], vec![ji(id), jv_unsent(w, at(&ret, 1)), js(name)])
                }
                _ => (vec![], vec![ji(id)]),
            };
            ctrl(w).message(id, &args);
            rec(w, if pl { "plEntrant_duel_message_event_handler" } else { "foeEntrant_duel_message_event_handler" }, ja);
        }
        H::TrapAction(pl) => {
            let k = at(&ret, 0).i();
            let m = match k {
                TRAP_ARLE => DUEL_MSGDLG_TRAP_ARLE,
                TRAP_INSC => DUEL_MSGDLG_TRAP_INSC,
                _ => DUEL_MSGDLG_TRAP,
            };
            ctrl(w).message(m, &[msg_name(pl)]);
            // The watch name's gsub runs before the event goes out (it can raise).
            let aud = J::Array(vec![ji(m), watch_name(w, side(pl))]);
            ctrl(w).send("sc_entrant_trap_action_event", vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1))]);
            let r = jv(w, &ret);
            rec(w, if pl { "plEntrant_trap_action_event_handler" } else { "foeEntrant_trap_action_event_handler" }, vec![aud, r]);
        }
        H::TrapUpdate(pl) => {
            ctrl(w).send(
                "sc_entrant_trap_update_event",
                vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1)), val(at(&ret, 2)), val(at(&ret, 3))],
            );
            let r = jv(w, &ret);
            rec(w, if pl { "plEntrant_trap_update_event_handler" } else { "foeEntrant_trap_update_event_handler" }, vec![r]);
        }
        H::FieldStatus(pl) => {
            ctrl(w).send("sc_set_field_status_event", vec![val(at(&ret, 0)), val(at(&ret, 1)), val(at(&ret, 2))]);
            let r = jv(w, &ret);
            rec(w, if pl { "plEntrant_set_field_status_event_handler" } else { "foeEntrant_set_field_status_event_handler" }, vec![r]);
        }
        H::SetTurn(pl) => {
            ctrl(w).send("sc_set_turn_event", vec![val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "plEntrant_set_turn_event_handler" } else { "foeEntrant_set_turn_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::PlCardLock => {
            ctrl(w).send("sc_card_lock_event", vec![val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = ("plEntrant_card_lock_event_handler", vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::PlClearCardLocks => {
            ctrl(w).send("sc_clear_card_locks_event", vec![]);
            let (f, a): (&'static str, Vec<J>) = ("plEntrant_clear_card_locks_event_handler", vec![]);
            rec(w, f, a);
        }
        H::DeckInit => {
            ctrl(w).send("sc_deck_init_event", vec![val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = ("deck_init_handler", vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::Chance => {
            let Obj::Card(card) = src else { unreachable!() };
            let cs = cards_of(&ret);
            let size = cs.len() as i64;
            if w.cards[card as usize].owner == Some(no) {
                let a = array2str(w, &cs);
                let d = array2int_dir(w, &cs);
                ctrl(w).send("sc_actioncard_chance_event", vec![b(true), s(a.clone()), i(d), i(size)]);
                rec(w, "action_card_chance_event_handler", vec![jb(true), jbin(a), ji(d), ji(size)]);
            } else {
                ctrl(w).send("sc_actioncard_chance_event", vec![b(false), s(""), i(0), i(size)]);
                rec(w, "action_card_chance_event_handler", vec![jb(false), js(""), ji(0), ji(size)]);
            }
        }
        H::ChanceCreate => {
            let V::Card(c) = ret else { panic!("create_chance_card_event returned {ret:?}") };
            let lh = lslot(ctrls(w).cur, H::Chance);
            w.add_finish_listener(Obj::Card(c as u16), "chance_event", lh);
        }
        H::BuffOn(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            let target = if pl { no } else { foe };
            let c_idx = at(&ret, 1).i();
            ctrl(w).send(
                "sc_buff_on_event",
                vec![b(mine), val(at(&ret, 1)), val(at(&ret, 2)), val(at(&ret, 3)), val(at(&ret, 4))],
            );
            if cur_no(w, target) == c_idx {
                let st = to_s(w, at(&ret, 2));
                ctrl(w).message(DUEL_MSGDLG_STATE, &[st, msg_name(mine)]);
            }
            let mut a = vec![jfirst(w, &ret, pl)];
            a.extend((1..5).map(|k| jv(w, at(&ret, k))));
            let aud = J::Array(vec![ji(DUEL_MSGDLG_STATE), jv(w, at(&ret, 2)), watch_name(w, side(mine))]);
            rec(w, if pl { "pl_entrant_buff_on_event_handler" } else { "foe_entrant_buff_on_event_handler" }, vec![J::Array(a), aud]);
        }
        H::BuffOff(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            ctrl(w).send("sc_buff_off_event", vec![b(mine), val(at(&ret, 1)), val(at(&ret, 2)), val(at(&ret, 3))]);
            let a = rec_args(w, &ret, pl, 4);
            rec(w, if pl { "pl_entrant_buff_off_event_handler" } else { "foe_entrant_buff_off_event_handler" }, a);
        }
        H::BuffUpdate(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            ctrl(w).send(
                "sc_buff_update_event",
                vec![b(mine), val(at(&ret, 1)), val(at(&ret, 2)), val(at(&ret, 3)), val(at(&ret, 4))],
            );
            let a = rec_args(w, &ret, pl, 5);
            rec(w, if pl { "pl_entrant_buff_update_event_handler" } else { "foe_entrant_buff_update_event_handler" }, a);
        }
        H::CatState(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            ctrl(w).send("sc_cat_state_update_event", vec![b(mine), val(at(&ret, 1)), val(at(&ret, 2))]);
            let a = rec_args(w, &ret, pl, 3);
            rec(w, if pl { "pl_entrant_cat_state_update_event_handler" } else { "foe_entrant_cat_state_update_event_handler" }, a);
        }
        H::PlFeatOn => ctrl(w).send("sc_pl_feat_on_event", vec![val(&ret)]),
        H::PlFeatOff => ctrl(w).send("sc_pl_feat_off_event", vec![val(&ret)]),
        H::FoeFeatOn | H::FoeFeatOff => {}
        H::ChangeFeat(pl) => {
            ctrl(w).send(
                "sc_entrant_change_feat_event",
                vec![b(pl), val(at(&ret, 0)), val(at(&ret, 1)), val(at(&ret, 2)), val(at(&ret, 3))],
            );
            let r = jv(w, &ret);
            rec(w, if pl { "pl_entrant_change_feat_event_handler" } else { "foe_entrant_change_feat_event_handler" }, vec![r]);
        }
        H::UseFeat(pl) => {
            ctrl(w).send("sc_entrant_use_feat_event", vec![b(pl), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "pl_entrant_use_feat_event_handler" } else { "foe_entrant_use_feat_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::UsePassive(pl) => {
            ctrl(w).send("sc_entrant_use_passive_event", vec![b(pl), val(&ret)]);
            if !pl && ret.as_i() == Some(PASSIVE_CREATOR) {
                add_foe_chara_listeners(w, foe);
            }
            let r = jv(w, &ret);
            rec(w, if pl { "pl_entrant_use_passive_event_handler" } else { "foe_entrant_use_passive_event_handler" }, vec![r]);
        }
        H::ChangeCharaCard(pl) => {
            ctrl(w).send("sc_entrant_change_chara_card_event", vec![b(pl), val(&ret)]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "pl_entrant_change_chara_card_event_handler" } else { "foe_entrant_change_chara_card_event_handler" }, vec![jv(w, &ret)]);
            rec(w, f, a);
        }
        H::OnTransform(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            ctrl(w).send("sc_entrant_on_transform_event", vec![b(mine), val(at(&ret, 1))]);
            let a = rec_args(w, &ret, pl, 2);
            rec(w, if pl { "pl_entrant_on_transform_event_handler" } else { "foe_entrant_on_transform_event_handler" }, a);
        }
        H::OffTransform(pl) => {
            let mine = ret.truthy() == pl;
            ctrl(w).send("sc_entrant_off_transform_event", vec![b(mine)]);
            let r = if pl { jv(w, &ret) } else { jnot(&ret) };
            rec(w, if pl { "pl_entrant_off_transform_event_handler" } else { "foe_entrant_off_transform_event_handler" }, vec![r]);
        }
        H::OnPassive(pl) => {
            ctrl(w).send("sc_entrant_on_passive_event", vec![b(pl), val(at(&ret, 1))]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "pl_entrant_on_passive_event_handler" } else { "foe_entrant_on_passive_event_handler" }, vec![jb(pl), jv(w, at(&ret, 1))]);
            rec(w, f, a);
        }
        H::OffPassive(pl) => {
            ctrl(w).send("sc_entrant_off_passive_event", vec![b(pl), val(at(&ret, 1))]);
            let (f, a): (&'static str, Vec<J>) = (if pl { "pl_entrant_off_passive_event_handler" } else { "foe_entrant_off_passive_event_handler" }, vec![jb(pl), jv(w, at(&ret, 1))]);
            rec(w, f, a);
        }
        H::OnFog(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            let third = if pl { val(at(&ret, 2)) } else { i(0) };
            ctrl(w).send("sc_entrant_on_lost_in_the_fog_event", vec![b(mine), val(at(&ret, 1)), third]);
            let a = rec_args(w, &ret, pl, if pl { 3 } else { 2 });
            rec(w, if pl { "pl_entrant_on_lost_in_the_fog_event_handler" } else { "foe_entrant_on_lost_in_the_fog_event_handler" }, a);
        }
        H::OffFog(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            ctrl(w).send("sc_entrant_off_lost_in_the_fog_event", vec![b(mine), val(at(&ret, 1))]);
            let a = rec_args(w, &ret, pl, 2);
            rec(w, if pl { "pl_entrant_off_lost_in_the_fog_event_handler" } else { "foe_entrant_off_lost_in_the_fog_event_handler" }, a);
        }
        H::InFog(pl) => {
            if !matches!(at(&ret, 1), V::Nil) {
                let mine = at(&ret, 0).truthy() == pl;
                ctrl(w).send("sc_entrant_in_the_fog_event", vec![b(mine), val(at(&ret, 1))]);
                let a = rec_args(w, &ret, pl, 2);
                rec(w, if pl { "pl_entrant_in_the_fog_event_handler" } else { "foe_entrant_in_the_fog_event_handler" }, a);
            }
        }
        H::UpdateFeatCondition(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            ctrl(w).send(
                "sc_entrant_update_feat_condition_event",
                vec![b(mine), val(at(&ret, 1)), val(at(&ret, 2)), val(at(&ret, 3))],
            );
            let a = rec_args(w, &ret, pl, 4);
            rec(w, if pl { "pl_entrant_update_feat_condition_event_handler" } else { "foe_entrant_update_feat_condition_event_handler" }, a);
        }
        H::StuffedToys(pl) => {
            let mine = at(&ret, 0).truthy() == pl;
            ctrl(w).send("sc_entrant_stuffed_toys_set_event", vec![b(mine), val(at(&ret, 1))]);
            let a = rec_args(w, &ret, pl, 2);
            rec(w, if pl { "pl_entrant_stuffed_toys_set_event_handler" } else { "foe_entrant_stuffed_toys_set_event_handler" }, a);
        }
    }
    let _ = side;
}

/// `ret[0]` on the player side, `!ret[0]` on the foe side.
fn jfirst(w: &World, ret: &V, pl: bool) -> J {
    if pl {
        jv(w, at(ret, 0))
    } else {
        jnot(at(ret, 0))
    }
}

/// `(pl ? ret[0] : !ret[0]), ret[1], .. ret[n - 1]`.
fn rec_args(w: &World, ret: &V, pl: bool, n: usize) -> Vec<J> {
    let mut a = vec![jfirst(w, ret, pl)];
    a.extend((1..n).map(|k| jv(w, at(ret, k))));
    a
}

/// `ret.first`.
fn first(v: &V) -> &V {
    match v {
        V::A(a) => a.first().unwrap_or(&V::Nil),
        other => other,
    }
}
