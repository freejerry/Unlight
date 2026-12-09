//! Port of `protocol/raid_server.rb` + `controller/raid_controller.rb`
//! (`RaidServer`, port 12050): the duel against the boss of a raid vortex.
//!
//! The Raid controller's listeners read and write the database while the
//! duel runs (the damage other players dealt meanwhile, the boss's buffs,
//! the score), and what they find changes the duel at once. The duel engine
//! is synchronous, so those listeners block on their queries
//! (`block_in_place`); the controller's state lives in the World's
//! `ext_data` while the World runs. What the listeners send is queued with
//! the duel controller's own commands, in order.

use crate::rule::num::Num;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use sqlx::SqlitePool;
use unlight_protocol::raid::{send, Request, SEND_TABLE};
use unlight_protocol::wire::{encode_named, Value};
use unlight_protocol::Inbound;

use crate::db::achievement::{ruby_to_i, AchEvent};
use crate::db::duel_load;
use crate::db::live_avatar::{n, LiveAvatar};
use crate::db::live_avatar_profound::{StartSetUp, ERROR_PRF_NOT_FINISHED, EVENT_PRF_SET_01};
use crate::db::profound::{Profound, ProfoundInventory, ProfoundLog, NOTICE_TYPE_FIN_PRF_FAILED, PRF_ST_UNKNOWN};
use crate::duel_ctrl::{self, MSG_FINISH, RULE_3VS3};
use crate::net::{ConnCtx, Service};
use crate::ticks;
use crate::rule::duel::{AiType, DuelParams, RESULT_LOSE, RESULT_WIN};
use crate::rule::event::Listener;
use crate::rule::{Master, Obj, World, V};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};
use crate::time;

const PRF_FINISHED_NONE: i64 = 0;
const PRF_FINISHED_DEFEAT: i64 = 1;
const PRF_FINISHED_TIME_UP: i64 = 2;
const RAID_BONUS_SCORE_RATIO: i64 = 5;
const DUEL_MSGDLG_HEAL_BOSS: i64 = 13;
const DUEL_MSGDLG_SUM_DMG_FOR_BOSS: i64 = 14;
/// `RESULT_TIMEUP`: the raid duel ran its turns out.
const RESULT_TIMEUP: i64 = 6;
const ERROR_GAME_QUIT: u32 = 4;
const ROLE_ADMIN: i64 = 1;
const LOW_AVATAR_DUEL_RECORD_LV: i64 = 20;
const EVENT_DUEL_05: [i64; 1] = [1087];
const PRF_ALL_DMG_CHECK_IDS: [i64; 5] = [890, 891, 892, 986, 1090];
const PRF_OTHER_RAID_BTL_CHECK_ID: [i64; 1] = [782];
const PRF_SELF_PRF_CLEAR_CHECK_ID: [i64; 2] = [943, 985];

/// A queued frame that is already encoded (the raid listeners' commands).
const MSG_RAW: &str = "@raw";

// The listeners of `regist_raid_event`.
const R_BOSS_BUFF: u32 = 1;
const R_RESET_BUFF: u32 = 2;
const R_DAMAGE: u32 = 3;
const R_PARTY_DAMAGE: u32 = 4;
const R_HEAL: u32 = 5;
const R_PARTY_HEAL: u32 = 6;
const R_CURED: u32 = 7;
const R_ON_BUFF: u32 = 8;
const R_OFF_BUFF: u32 = 9;
const R_BONUS: u32 = 10;
const R_RAGE: u32 = 11;

#[derive(Debug)]
pub enum Control {
    /// `pushout`: the player logged in again on another connection.
    PushOut(crate::net::Ack),
    KeepAlive,
    /// `MultiDuel.update` (every 0.3 s) reaching this connection's duel
    /// (by serial); the ack says whether it raised.
    DuelTick(u64, tokio::sync::oneshot::Sender<bool>),
    /// `AI.update` (every second) reaching this connection's AI.
    AiTick(u64, tokio::sync::oneshot::Sender<bool>),
}

pub struct RaidServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    /// The duel engine's master data, read on the first duel.
    master: tokio::sync::OnceCell<Arc<Master>>,
    /// `MultiDuel`'s and `AI`'s `@@current_list`.
    ticks: ticks::Shared<ticks::ConnKey<Control>>,
    ticker: std::sync::Once,
}

/// The controller's instance variables the raid listeners use. It moves
/// into the World (`ext_data`) while the World runs.
struct RaidSt {
    pool: SqlitePool,
    /// `@avatar`, only while the World runs.
    av: Option<LiveAvatar>,
    /// `@prf_inv`
    prf_inv: Option<ProfoundInventory>,
    /// `@boss_name`
    boss_name: Option<Vec<Option<String>>>,
    /// `@get_log_id`
    get_log_id: i64,
    /// `@set_heal_log_ids`
    set_heal_log_ids: Option<Vec<i64>>,
    /// `@finished_duel_type`
    finished_duel_type: Option<i64>,
    /// The first exception a listener raised during this run.
    err: Option<anyhow::Error>,
}

pub struct RaidConn {
    session: Session,
    avatar: Option<LiveAvatar>,
    /// `@duel`
    world: Option<Box<World>>,
    st: Option<Box<RaidSt>>,
}

fn nil(what: &str) -> anyhow::Error {
    anyhow::anyhow!("undefined method `{what}' for nil:NilClass")
}

/// Runs a query from inside the synchronous duel engine.
fn block<F: Future>(f: F) -> F::Output {
    tokio::task::block_in_place(|| tokio::runtime::Handle::current().block_on(f))
}

/// Queues an encoded command behind what the duel controller queued.
fn raw(w: &mut World, frame: Vec<u8>) {
    if let Some(c) = duel_ctrl::ctrl_at(w, 0) {
        c.out.push((MSG_RAW, vec![Value::String(frame)]));
    }
}

/// `set_message_str_data(msgId, *args)`.
fn message(w: &mut World, id: i64, args: &[String]) {
    raw(w, send::sc_message_str_data(format!("{id}:{}", args.join(","))));
}

/// The avatar events `regist_avatar_event` listens to, as commands.
fn ach_frame(ev: AchEvent) -> Option<Vec<u8>> {
    let u = |v: i64| v as u32;
    let c = |v: i64| v as i8;
    Some(match ev {
        AchEvent::ProfoundInfo(p) => send::sc_resend_profound_inventory(
            u(p.data_id),
            &p.hash,
            &p.close_at,
            &p.created_at,
            u(p.state),
            u(p.map_id),
            u(p.pos_idx),
            u(p.copy_type),
            p.set_defeat_reward,
            u(p.now_damage),
            u(p.finder_id),
            &p.finder_name,
            u(p.inv_id),
            u(p.profound_id),
            u(p.deck_idx),
            u(p.chara_card_dmg[0]),
            u(p.chara_card_dmg[1]),
            u(p.chara_card_dmg[2]),
            u(p.damage_count),
            u(p.inv_state),
            u(p.deck_status),
        ),
        AchEvent::ProfoundInventoryFinish => send::sc_resend_profound_inventory_finish(),
        AchEvent::ItemUse(id) => send::sc_use_item(u(id)),
        AchEvent::Clear([id, t, i, n, s]) => send::sc_achievement_clear(u(id), u(t), u(i), u(n), u(s)),
        AchEvent::AddNew(id) => send::sc_add_new_achievement(u(id)),
        AchEvent::Delete(id) => send::sc_delete_achievement(u(id)),
        AchEvent::Update(l) => {
            let [a, b, cc, d, e] = l.strings();
            send::sc_update_achievement_info(a, b, cc, d, e)
        }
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
        // Not registered by the Raid controller.
        _ => return None,
    })
}

/// Queues what the avatar's events send.
fn flush_av(w: &mut World, av: &mut LiveAvatar) {
    if av.events_off {
        av.ach.events.clear();
    }
    for ev in av.ach.events.drain(..) {
        if let Some(b) = ach_frame(ev) {
            raw(w, b);
        }
    }
}

/// One listener body, with the controller state taken out of the World (so
/// `f` must not fire duel events). Returns whether `f` ran through.
///
/// An error is a Ruby exception inside the listener: it leaves the engine
/// mid-event (the phase handler's `super` and everything after it never run,
/// and the event chain stays active), so it unwinds the engine like the
/// engine's own raises; `run` hands the error back.
fn step(w: &mut World, f: impl FnOnce(&mut World, &mut RaidSt) -> anyhow::Result<()>) -> bool {
    let Some(mut st) = w.ext_data.take().and_then(|b| b.downcast::<RaidSt>().ok()) else { return false };
    let mut ok = false;
    let mut raised = false;
    if st.err.is_none() {
        match f(w, &mut st) {
            Ok(()) => ok = true,
            Err(e) => {
                st.err = Some(e);
                raised = true;
            }
        }
        if let Some(av) = st.av.as_mut() {
            flush_av(w, av);
        }
    }
    w.ext_data = Some(st);
    if raised {
        std::panic::panic_any(ListenerRaised);
    }
    ok
}

/// The unwind `step` starts for a listener's exception.
struct ListenerRaised;

/// `send_score`.
fn send_score(w: &mut World, inv: &ProfoundInventory) -> anyhow::Result<()> {
    tracing::info!("RaidServer:send_score {}", inv.score.map_or(String::new(), |s| s.to_string()));
    raw(w, send::sc_raid_score_update(crate::db::live_avatar::pk(inv.score)? as u32));
    Ok(())
}

/// `send_boss_buff_handler` (`initial`) and the buff half of
/// `reset_buff_data_handler`: the boss's buffs every player shares.
fn boss_buffs(w: &mut World, initial: bool) {
    step(w, |w, st| {
        let RaidSt { pool, prf_inv, .. } = st;
        let Some(inv) = prf_inv.as_mut() else { return Ok(()) };
        let buffs = block(async { inv.need_profound(pool, "get_boss_buff").await?.get_boss_buff(pool).await })?;
        let Some(buffs) = buffs else { return Ok(()) };
        let cur = w.ents[1].current_chara_card_no;
        let now = time::now_nanos();
        for b in buffs {
            let limit = b.limit.ok_or_else(|| anyhow::anyhow!("comparison of Time with nil failed"))?;
            if Profound::check_non_limit_buff(b.id) || now <= limit {
                w.chara_set_state_raid(1, cur.idx(), b.id as usize, b.value, b.turn);
                raw(w, send::sc_buff_on_event(false, 0, b.id as u32, b.value as u32, b.turn as u32));
                let limit_time = (limit - now) / 1_000_000_000;
                raw(w, send::sc_add_buff_limit(b.id as u32, b.value as u32, b.turn as u32, limit_time as u32));
            } else {
                // A raid buff does not run out by itself.
                w.chara_set_state_raid(1, cur.idx(), b.id as usize, b.value, 0);
                // `reset_buff_data_handler` passes `v[0]` (nil), which removes nothing.
                let value = initial.then_some(b.value);
                block(async {
                    inv.need_profound(pool, "unset_boss_buff").await?.unset_boss_buff(pool, b.id, value).await
                })?;
            }
        }
        Ok(())
    });
}

/// `reset_buff_data_handler`: the start of every turn.
fn reset_buff_data_handler(w: &mut World) {
    let active = w
        .ext_data
        .as_ref()
        .and_then(|b| b.downcast_ref::<RaidSt>())
        .is_some_and(|st| st.err.is_none() && st.av.is_some() && st.prf_inv.is_some());
    if !active {
        return;
    }
    let cur = w.ents[1].current_chara_card_no;
    w.chara_cure_status(1, cur.idx());
    raw(w, send::sc_entrant_cured_event(false));
    boss_buffs(w, false);
}

/// `set_damage_log(ret)`: the damage this player dealt to the boss.
fn set_damage_log(w: &mut World, ret: Num) {
    step(w, |w, st| {
        let RaidSt { pool, av, prf_inv, boss_name, finished_duel_type, .. } = st;
        let (Some(av), Some(inv)) = (av.as_mut(), prf_inv.as_mut()) else { return Ok(()) };
        if !(ret > 0 && *finished_duel_type == Some(PRF_FINISHED_NONE)) {
            return Ok(());
        }
        let prf_id = n(inv.profound_id);
        tracing::info!("RaidServer: [set_damage_log] prf_id:{prf_id}");
        let chara_no = w.ents[1].current_chara_card_no;
        let boss_hp = w.charas[1][chara_no.idx()].row.hp;
        let atk_chara = w.cur_chara(0).row.charactor_id;
        let turn = w.duel.turn;
        let total_hp = w.ents[1].total_hit_point();
        block(async {
            let now_all_damage = ProfoundLog::get_all_damage(pool, prf_id).await?;
            let defeated = inv.need_profound(pool, "is_defeat?").await?.is_defeat(pool, true).await?;
            if !defeated && now_all_damage + ret >= boss_hp {
                tracing::info!("RaidServer: [set_damage_log] defeat_update!!!!!!!");
                // The vortex finishes first.
                inv.need_profound(pool, "finish").await?.finish(pool).await?;
                inv.update_defeat(pool, ret, turn, &mut |k| w.rand(k)).await?;
                inv.need_profound(pool, "set_defeat_avatar_id").await?.set_defeat_avatar_id(pool, av.id()).await?;
                send_score(w, inv)?;
                let data_id = inv.need_data(pool, "id").await?.id;
                if EVENT_PRF_SET_01.0.contains(&data_id) && crate::db::profound::nil_num(inv.score, ">")? > 0 {
                    av.check(&EVENT_PRF_SET_01.1).await?;
                }
            } else {
                inv.update_damage_count(pool, ret, turn, true, &mut |k| w.rand(k)).await?;
                send_score(w, inv)?;
            }
            let boss = boss_name.as_ref().ok_or_else(|| nil("[]"))?.get(chara_no.idx()).cloned().flatten();
            ProfoundLog::set_damage(
                pool,
                prf_id,
                av.id(),
                av.row.name.as_deref(),
                chara_no.raw(),
                // `pl.damage = dmg` typecasts to the integer column.
                ret.to_i(),
                boss.as_deref(),
                Some(atk_chara),
            )
            .await?;
            // The boss's parameters show once it is hurt enough.
            let prf = inv.need_profound(pool, "state").await?;
            if prf.state == Some(PRF_ST_UNKNOWN) && total_hp <= prf.param_view_start_damage(pool).await? {
                prf.battle(pool).await?;
            }
            Ok::<(), anyhow::Error>(())
        })
    });
}

/// `set_heal_log(ret)`: the boss healed itself.
fn set_heal_log(w: &mut World, ret: Num) {
    step(w, |w, st| {
        let RaidSt { pool, av, prf_inv, boss_name, set_heal_log_ids, .. } = st;
        let (Some(_), Some(inv)) = (av.as_ref(), prf_inv.as_ref()) else { return Ok(()) };
        if ret <= 0 {
            return Ok(());
        }
        let no = w.ents[1].current_chara_card_no;
        let boss = boss_name.as_ref().ok_or_else(|| nil("[]"))?.get(no.idx()).cloned().flatten();
        let id = block(ProfoundLog::set_damage(
            pool,
            n(inv.profound_id),
            0,
            boss.as_deref(),
            no.raw(),
            ret.to_i(),
            Some(""),
            Some(0),
        ))?;
        set_heal_log_ids.get_or_insert_with(Vec::new).push(id);
        Ok(())
    });
}

/// `send_damage_handler`: what the other players did to the boss meanwhile.
fn send_damage_handler(w: &mut World) {
    let mut act: Option<(i64, String)> = None;
    let ok = step(w, |w, st| {
        let RaidSt { pool, av, prf_inv, boss_name, get_log_id, set_heal_log_ids, .. } = st;
        let (Some(av), Some(inv)) = (av.as_ref(), prf_inv.as_ref()) else { return Ok(()) };
        let logs = block(ProfoundLog::get_profound_damage_log(pool, n(inv.profound_id), av.id(), *get_log_id))?;
        if logs.is_empty() {
            return Ok(());
        }
        let mut add_damage = 0;
        let no = w.ents[1].current_chara_card_no;
        let b_name = boss_name
            .as_ref()
            .ok_or_else(|| nil("[]"))?
            .get(no.idx())
            .cloned()
            .flatten()
            .ok_or_else(|| nil("force_encoding"))?;
        for pl in logs {
            if pl.avatar_id.ok_or_else(|| nil(">"))? > 0 {
                pl.avatar_name.as_ref().ok_or_else(|| nil("force_encoding"))?;
                add_damage += pl.damage.ok_or_else(|| anyhow::anyhow!("nil can't be coerced into Integer"))?;
            } else if set_heal_log_ids.as_ref().is_none_or(|l| !l.contains(&pl.id)) {
                add_damage -= pl.damage.ok_or_else(|| anyhow::anyhow!("nil can't be coerced into Integer"))?;
            }
            *get_log_id = pl.id;
        }
        act = Some((add_damage, b_name));
        Ok(())
    });
    if !ok {
        return;
    }
    if let Some((add_damage, b_name)) = act {
        if add_damage > 0 {
            w.ev(Obj::Ent(1), "damaged_event", vec![V::I(add_damage), V::B(false), V::B(false)]);
            message(w, DUEL_MSGDLG_SUM_DMG_FOR_BOSS, &[b_name, add_damage.to_string()]);
        } else if add_damage < 0 {
            let add_heal = -add_damage;
            w.ev(Obj::Ent(1), "healed_event", vec![V::I(add_heal), V::B(false)]);
            message(w, DUEL_MSGDLG_HEAL_BOSS, &[b_name, add_heal.to_string()]);
        }
    }
}

/// `boss_duel_finish_check`: another player defeated the boss, or the
/// vortex closed.
fn boss_duel_finish_check(w: &mut World) {
    step(w, |w, st| {
        let RaidSt { pool, av, prf_inv, finished_duel_type, .. } = st;
        let Some(av) = av.as_mut() else { return Ok(()) };
        match prf_inv.as_mut() {
            Some(inv) => {
                let (defeat, vanished) = block(async {
                    if inv.need_profound(pool, "is_defeat?").await?.is_defeat(pool, true).await? {
                        Ok::<_, anyhow::Error>((true, false))
                    } else {
                        Ok((false, av.is_vanished_profound(inv, 0).await?))
                    }
                })?;
                flush_av(w, av);
                if defeat {
                    *finished_duel_type = Some(PRF_FINISHED_DEFEAT);
                } else if vanished {
                    *finished_duel_type = Some(PRF_FINISHED_TIME_UP);
                }
            }
            None => *finished_duel_type = Some(PRF_FINISHED_TIME_UP),
        }
        if *finished_duel_type != Some(PRF_FINISHED_NONE) {
            w.set_over_turn();
            let cur = w.ents[1].current_chara_card_no;
            w.ents[1].hit_points[cur.idx()] = Num::I(0);
            if *finished_duel_type == Some(PRF_FINISHED_TIME_UP) {
                if let Some(inv) = prf_inv.as_mut() {
                    block(async {
                        let data = inv.need_data(pool, "name").await?;
                        let prf_name = data.name.clone().ok_or_else(|| nil("force_encoding"))?;
                        let boss_name = data.get_boss_name(pool).await?;
                        let id = inv.need_profound(pool, "id").await?.id;
                        av.write_notice(NOTICE_TYPE_FIN_PRF_FAILED, &format!("{id},{prf_name},{boss_name}")).await
                    })?;
                }
            }
        }
        Ok(())
    });
}

/// The prelude of the Raid controller's ten phase handlers.
fn pre_phase(w: &mut World) {
    send_damage_handler(w);
    boss_duel_finish_check(w);
}

/// `ProfoundLog::get_chara_ranking_no_set` for the boss's rage passive.
fn chara_ranking(w: &mut World, prf_id: i64, limit: i64) -> Vec<Option<i64>> {
    let mut out = Vec::new();
    step(w, |_, st| {
        out = block(ProfoundLog::get_chara_ranking_no_set(&st.pool, prf_id, limit))?;
        Ok(())
    });
    out
}

fn at(v: &V, k: usize) -> V {
    match v {
        V::A(a) => a.get(k).cloned().unwrap_or(V::Nil),
        _ => V::Nil,
    }
}

fn last(v: &V) -> V {
    match v {
        V::A(a) => a.last().cloned().unwrap_or(V::Nil),
        _ => V::Nil,
    }
}

/// The listeners of `regist_raid_event`.
fn raid_event(w: &mut World, id: u32, _src: Obj, ret: Option<&V>) {
    let ret = ret.cloned().unwrap_or(V::Nil);
    match id {
        R_BOSS_BUFF => boss_buffs(w, true),
        R_RESET_BUFF => reset_buff_data_handler(w),
        // damage_log_handler: the last value is the "save a log" flag.
        R_DAMAGE => {
            if last(&ret).truthy() {
                set_damage_log(w, Num::of(&at(&ret, 0)));
            }
        }
        R_PARTY_DAMAGE => {
            if at(&ret, 0) == V::I(0) && last(&ret).truthy() {
                set_damage_log(w, Num::of(&at(&ret, 1)));
            }
        }
        R_HEAL => {
            if last(&ret).truthy() {
                set_heal_log(w, Num::of(&at(&ret, 0)));
            }
        }
        R_PARTY_HEAL => {
            if at(&ret, 0) == V::I(0) && last(&ret).truthy() {
                set_heal_log(w, Num::of(&at(&ret, 1)));
            }
        }
        // reset_boss_buff_handler
        R_CURED => {
            step(w, |_, st| {
                let RaidSt { pool, prf_inv, .. } = st;
                if let Some(inv) = prf_inv.as_mut() {
                    block(async { inv.need_profound(pool, "reset_boss_buff").await?.reset_boss_buff(pool).await })?;
                }
                Ok(())
            });
        }
        // set_boss_buff_handler: a buff a player's chara put on the boss.
        R_ON_BUFF => {
            if at(&ret, 0) != V::B(false) {
                return;
            }
            step(w, |w, st| {
                let RaidSt { pool, prf_inv, .. } = st;
                let Some(inv) = prf_inv.as_mut() else { return Ok(()) };
                let (id, value, turn) = (at(&ret, 2).i(), at(&ret, 3).i(), at(&ret, 4).i());
                let set = block(async {
                    inv.need_profound(pool, "set_boss_buff").await?.set_boss_buff(pool, id, value, turn, false).await
                })?;
                let (b_id, buff) = set.ok_or_else(|| nil("[]"))?;
                let buff = buff.ok_or_else(|| nil("[]"))?;
                let limit = buff.limit.ok_or_else(|| nil("-"))?;
                let limit_time = (limit - time::now_nanos()) / 1_000_000_000;
                raw(w, send::sc_add_buff_limit(b_id as u32, buff.value as u32, buff.turn as u32, limit_time as u32));
                Ok(())
            });
        }
        // unset_boss_buff_handler: `unset_boss_buff(ret[1])` passes the
        // chara index as the buff id, and the value defaults to 0.
        R_OFF_BUFF => {
            step(w, |_, st| {
                let RaidSt { pool, prf_inv, .. } = st;
                let Some(inv) = prf_inv.as_mut() else { return Ok(()) };
                let id = at(&ret, 1).as_i().unwrap_or(0);
                block(async { inv.need_profound(pool, "unset_boss_buff").await?.unset_boss_buff(pool, id, Some(0)).await })
            });
        }
        // duel_bonus_handler: the last value is the bonus.
        R_BONUS => {
            step(w, |w, st| {
                let RaidSt { pool, av, prf_inv, .. } = st;
                let (Some(_), Some(inv)) = (av.as_ref(), prf_inv.as_mut()) else { return Ok(()) };
                let s = last(&ret).i() * RAID_BONUS_SCORE_RATIO;
                block(inv.update_score(pool, s, true, &mut |k| w.rand(k)))?;
                send_score(w, inv)?;
                Ok(())
            });
        }
        // boss_on_rage_against_event_handler
        R_RAGE => {
            let set: Vec<String> = match &ret {
                V::A(a) => a.iter().map(|v| v.as_i().map_or(String::new(), |i| i.to_string())).collect(),
                _ => Vec::new(),
            };
            raw(w, send::sc_raid_rage_info(set.join(",")));
        }
        _ => {}
    }
}

/// `regist_raid_event` (and the overridden phase handlers).
fn regist_raid_event(w: &mut World) {
    w.ext = Some(raid_event);
    w.prf_chara_ranking = Some(chara_ranking);
    duel_ctrl::set_pre_phase(w, pre_phase);
    let l = Listener::Ext;
    w.add_start_listener(Obj::Duel, "three_to_three_duel", l(R_BOSS_BUFF));
    w.add_start_listener(Obj::Duel, "start_turn_phase", l(R_RESET_BUFF));
    let beta = Obj::Ent(1);
    w.add_finish_listener(beta, "damaged_event", l(R_DAMAGE));
    w.add_finish_listener(beta, "party_damaged_event", l(R_PARTY_DAMAGE));
    w.add_finish_listener(beta, "healed_event", l(R_HEAL));
    w.add_finish_listener(beta, "party_healed_event", l(R_PARTY_HEAL));
    w.add_finish_listener(beta, "cured_event", l(R_CURED));
    for k in 0..w.charas[0].len() {
        w.add_finish_listener(Obj::Chara(0, k as u8), "on_buff_event", l(R_ON_BUFF));
    }
    for k in 0..w.charas[1].len() {
        w.add_finish_listener(Obj::Chara(1, k as u8), "off_buff_event", l(R_OFF_BUFF));
    }
    w.add_finish_listener(Obj::Ent(0), "duel_bonus_event", l(R_BONUS));
    for k in 0..w.charas[1].len() {
        w.add_finish_listener(Obj::Chara(1, k as u8), "on_rage_against_event", l(R_RAGE));
    }
}

/// Runs `f` on the duel with the controller state inside the World; the
/// first exception a raid listener raised comes back as the error.
fn run(conn: &mut RaidConn, f: impl FnOnce(&mut World)) -> anyhow::Result<()> {
    let (r, p) = run_held(conn, f);
    if let Some(p) = p {
        std::panic::resume_unwind(p);
    }
    r
}

/// `run`, with an exception that is not a listener's handed back instead of
/// rethrown, so the caller can first send the frames queued before it.
fn run_held(conn: &mut RaidConn, f: impl FnOnce(&mut World)) -> (anyhow::Result<()>, Option<Box<dyn std::any::Any + Send>>) {
    let Some(w) = conn.world.as_mut() else { return (Ok(()), None) };
    let mut st = conn.st.take().expect("raid state");
    st.av = conn.avatar.take();
    w.ext_data = Some(st);
    w.now = time::now_micros();
    // The controller state goes back even when the duel raised.
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(w)));
    let mut st = w.ext_data.take().and_then(|b| b.downcast::<RaidSt>().ok()).expect("raid state");
    conn.avatar = st.av.take();
    let err = st.err.take();
    conn.st = Some(st);
    if let Err(p) = r {
        if let Some(e) = err.filter(|_| p.is::<ListenerRaised>()) {
            return (Err(e), None);
        }
        return (Ok(()), Some(p));
    }
    (err.map_or(Ok(()), Err), None)
}

impl RaidServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self { pool, keys, online: OnlineList::default(), master: tokio::sync::OnceCell::new(), ticks: ticks::shared(), ticker: std::sync::Once::new() })
    }

    /// The MultiDuel.update (0.3 s) and AI.update (1 s) timers, which raid.rb starts with the server.
    fn start_duel_ticks(&self) {
        self.ticker.call_once(|| {
            ticks::spawn_conn(self.ticks.clone(), Duration::from_millis(300), Duration::from_secs(1), |kind, serial, ack| match kind {
                ticks::Kind::Duel => Control::DuelTick(serial, ack),
                ticks::Kind::Ai => Control::AiTick(serial, ack),
            });
        });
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
                    // a raise ends the firing (the timer's rescue)
                    if tx.send_raises() {
                        break;
                    }
                    let _ = tx.send(Control::KeepAlive);
                }
                tracing::info!("RaidServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// The master tables read when the models load, before `setup`.
    pub fn set_master(&self, m: Arc<Master>) {
        let _ = self.master.set(m);
    }

    async fn master(&self) -> anyhow::Result<Arc<Master>> {
        Ok(self.master.get_or_try_init(|| async { duel_load::load_master(&self.pool).await.map(Arc::new) }).await?.clone())
    }

    /// Send the avatar events the Raid controller listens to.
    fn flush(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar) {
        if av.events_off {
            av.ach.events.clear();
        }
        for ev in av.ach.events.drain(..) {
            if let Some(b) = ach_frame(ev) {
                ctx.send(b);
            }
        }
    }

    fn reply(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar, msg: Vec<u8>) {
        Self::flush(ctx, av);
        ctx.send(msg);
    }

    fn send_msg(ctx: &mut ConnCtx<Control>, name: &'static str, vals: Vec<Value>) {
        if name == MSG_RAW {
            if let Some(Value::String(b)) = vals.into_iter().next() {
                ctx.send(b);
            }
            return;
        }
        match encode_named(SEND_TABLE, name, &vals) {
            Some(b) => ctx.send(b),
            None => tracing::error!("RaidServer: undefined method `{name}'"),
        }
    }

    /// Sends what the duel controller and the raid listeners queued; runs
    /// `duel_finish_handler` where it was queued.
    async fn pump(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        loop {
            let Some(w) = conn.world.as_mut() else { return Ok(()) };
            let Some(c) = duel_ctrl::ctrl_at(w, 0) else { return Ok(()) };
            let msgs = std::mem::take(&mut c.out);
            if msgs.is_empty() {
                return Ok(());
            }
            let mut rest = msgs.into_iter();
            while let Some((name, vals)) = rest.next() {
                if name == MSG_FINISH {
                    let later: Vec<_> = rest.by_ref().collect();
                    let r = self.duel_finish_handler(conn, ctx).await;
                    for (name, vals) in later {
                        Self::send_msg(ctx, name, vals);
                    }
                    return r;
                }
                Self::send_msg(ctx, name, vals);
            }
        }
    }

    /// `cs_boss_duel_start(inv_id, turn, use_ap)`.
    async fn boss_duel_start(
        &self,
        conn: &mut RaidConn,
        ctx: &mut ConnCtx<Control>,
        inv_id: i64,
        turn: i64,
        use_ap: Option<i64>,
    ) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        let pool = &self.pool;
        if conn.session.player.is_none() || conn.avatar.is_none() || conn.world.is_some() {
            tracing::info!("<UID:{uid}>RaidServer: [cs_boss_duel_start] not finished duel.");
            ctx.send(send::sc_error_no(ERROR_PRF_NOT_FINISHED as u32));
            return Ok(());
        }
        let av = conn.avatar.as_mut().unwrap();
        let set = av.profound_start_set_up(inv_id, use_ap).await;
        Self::flush(ctx, av);
        let StartSetUp { inv, boss_deck, avatar_deck, stage, boss_name, .. } = match set? {
            Ok(s) => s,
            Err(err) => {
                tracing::info!("<UID:{uid}>RaidServer: [cs_boss_duel_start] boss duel failed. error code:{err}");
                ctx.send(send::sc_error_no(err as u32));
                return Ok(());
            }
        };
        let name = av.row.name.clone().unwrap_or_default();
        let st = conn.st.as_mut().unwrap();
        let deck_damages = inv.get_chara_cards_damages().map(n);
        let prf_id = inv.profound_id;
        st.prf_inv = Some(inv);
        st.boss_name = Some(boss_name);
        let (boss_damage, get_log_id) = ProfoundLog::get_start_boss_damage(pool, n(prf_id)).await?;
        st.get_log_id = get_log_id;
        st.set_heal_log_ids = None;

        let m = self.master().await?;
        let pl = duel_load::load_deck(pool, &m, avatar_deck, AiType::ProfoundAi).await?;
        let boss = duel_load::load_deck(pool, &m, boss_deck, AiType::ProfoundAi).await?;
        let pl_ids = duel_load::deck_card_ids(pool, avatar_deck).await?;
        let boss_ids = duel_load::deck_card_ids(pool, boss_deck).await?;
        let p = DuelParams {
            names: [name, "Unlight::AI".into()],
            decks: [pl, boss],
            rule: RULE_3VS3,
            is_get_bp: false,
            ai: AiType::ProfoundAi,
            stage,
            hp_sets: [deck_damages, boss_damage],
            bonus_level: 0,
            wild_items_id: 0,
            timeout_turn: turn,
            ai_rank: crate::rule::ai::CPU_AI_OLD,
            ups: [0; 3],
            wild_items: None,
        };
        // Ruby's Kernel#rand is seeded at process start; UNLIGHT_DUEL_SEED pins it for comparisons.
        let seed: Option<u64> = std::env::var("UNLIGHT_DUEL_SEED").ok().and_then(|s| s.parse().ok());
        let mut w = Box::new(World::new_multi_duel(m, crate::rule::rng::duel_rng(seed), time::now_micros(), p));
        // The boss's states run by the clock, not by the turn.
        for c in &mut w.charas[1] {
            c.status_update = false;
        }
        // do_determine_session(-1, "Boss", ...)
        let join = |v: &[i64]| v.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        ctx.send(send::sc_determine_session(
            u32::MAX,
            "Boss",
            join(&pl_ids),
            join(&boss_ids),
            "",
            stage as i8,
            deck_damages[0] as u32,
            deck_damages[1] as u32,
            deck_damages[2] as u32,
            boss_damage[0] as u32,
            boss_damage[1] as u32,
            boss_damage[2] as u32,
        ));
        w.duel.profound_id = prf_id;
        duel_ctrl::set_duel_handler(&mut w, 0, RULE_3VS3);
        regist_raid_event(&mut w);
        // A one-chara deck against no boss card hides the chara change button.
        let multi = !(pl_ids.len() == 1 && boss_ids.is_empty());
        ctx.send(send::sc_three_to_three_duel_start(
            w.deck.deck_cards.len() as i8,
            w.edecks[0].deck_cards.len() as i8,
            w.edecks[1].deck_cards.len() as i8,
            w.ents[0].distance as i8,
            multi,
        ));
        conn.world = Some(w);
        self.start_duel_ticks();
        // Frames queued before an engine raise still go out, as each was sent as it fired.
        let (r, raised) = run_held(conn, |w| {
            w.ev(Obj::Duel, "three_to_three_duel", vec![]);
        });
        self.pump(conn, ctx).await?;
        if let Some(p) = raised {
            std::panic::resume_unwind(p);
        }
        r?;

        let RaidConn { avatar, world, st, .. } = conn;
        let st = st.as_mut().unwrap();
        st.finished_duel_type = Some(PRF_FINISHED_NONE);
        let Some(av) = avatar.as_mut() else { anyhow::bail!("undefined method `profound_duel_start' for nil:NilClass") };
        let Some(inv) = st.prf_inv.as_mut() else { anyhow::bail!("undefined method `btl_count' for nil:NilClass") };
        let mut rand = |k: i64| match world.as_mut() {
            Some(w) => w.rand(k),
            None => crate::rule::rng::kernel_below(k.max(1) as u64) as i64,
        };
        // A nil use_ap failed `check_energy` in the set-up.
        let r = av.profound_duel_start(inv, use_ap.unwrap_or(0), &mut rand).await;
        Self::flush(ctx, av);
        r?;
        tracing::info!("<UID:{uid}>RaidServer: [cs_boss_duel_start] inv_id:{inv_id} turn:{turn} use_ap:{}", use_ap.unwrap_or(0));
        // send_score
        tracing::info!("<UID:{uid}>RaidServer:send_score {}", inv.score.map_or(String::new(), |s| s.to_string()));
        ctx.send(send::sc_raid_score_update(crate::db::live_avatar::pk(inv.score)? as u32));
        Ok(())
    }

    /// `duel_finish_handler(duel, ret)` (`@no` is 0).
    async fn duel_finish_handler(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        // `@duel = nil`
        let Some(mut w) = conn.world.take() else { return Ok(()) };
        // The boss's states go back to running by the turn.
        for c in &mut w.charas[1] {
            c.status_update = true;
        }
        let r = self.duel_finish_body(conn, ctx, &mut w).await;
        if let Some(av) = conn.avatar.as_mut() {
            Self::flush(ctx, av);
        }
        tracing::info!("<UID:{uid}>RaidServer: [duel_finish_handler] *****************");
        r
    }

    async fn duel_finish_body(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>, w: &mut World) -> anyhow::Result<()> {
        let pool = &self.pool;
        let uid = conn.session.uid;
        let RaidConn { avatar, st, .. } = conn;
        let st = st.as_mut().unwrap();
        let (Some(av), Some(inv)) = (avatar.as_mut(), st.prf_inv.as_mut()) else { return Ok(()) };
        let total = |w: &World, e: usize| w.ents[e].total_hit_point();
        let result = match st.finished_duel_type {
            Some(PRF_FINISHED_NONE) => {
                if total(w, 1) <= 0 {
                    // The boss is dead and nobody was recorded for it yet
                    // (simultaneous damage): this player defeated it.
                    if !inv.need_profound(pool, "is_defeat?").await?.is_defeat(pool, true).await? {
                        inv.need_profound(pool, "finish").await?.finish(pool).await?;
                        inv.update_defeat(pool, 0, 1, &mut |k| w.rand(k)).await?;
                        inv.need_profound(pool, "set_defeat_avatar_id").await?.set_defeat_avatar_id(pool, av.id()).await?;
                    }
                    RESULT_WIN
                } else if total(w, 0) <= 0 {
                    RESULT_LOSE
                } else {
                    RESULT_TIMEUP
                }
            }
            Some(PRF_FINISHED_DEFEAT) => {
                if inv.need_profound(pool, "is_defeat?").await?.is_defeat(pool, true).await? && !inv.is_solve() {
                    inv.solve(pool).await?;
                }
                RESULT_WIN
            }
            Some(PRF_FINISHED_TIME_UP) => RESULT_TIMEUP,
            _ => anyhow::bail!("no implicit conversion from nil to integer"),
        };

        av.refresh().await?;
        let res = w.duel.result.first().cloned().ok_or_else(|| nil("[]"))?;
        let (base_exp, exp_bonus) = (w.ents[0].base_exp, w.ents[0].exp_bonus);
        let (exp_pow, gem_pow) = (n(av.row.exp_pow), n(av.row.gem_pow));
        let tmp_exp = res.exp as f64 * (exp_pow as f64 * 0.01);
        let tmp_gems = res.gems as f64 * (gem_pow as f64 * 0.01);
        Self::reply(
            ctx,
            av,
            send::sc_one_to_one_duel_finish(
                result as i8,
                res.gems as u32,
                base_exp as i64 as u32,
                exp_bonus as i64 as u32,
                gem_pow as u32,
                exp_pow as u32,
                tmp_gems.trunc() as i64 as u32,
                tmp_exp.trunc() as i64 as u32,
                false,
            ),
        );
        // raid_controller passes r = false to both.
        av.set_exp_r(tmp_exp, false).await?;
        av.set_duel_deck_exp(tmp_exp, 0).await?;
        av.set_gems_fr(tmp_gems, false).await?;
        if n(av.row.level) > LOW_AVATAR_DUEL_RECORD_LV {
            av.failed_achievement(&EVENT_DUEL_05).await?;
        }
        // The combined weapons spend one use of their passives.
        av.combine_weapon_passive_cnt_update().await?;

        let finder_id = inv.need_profound(pool, "found_avatar_id").await?.found_avatar_id;
        if result == RESULT_WIN {
            // The player who defeated the boss announces the win.
            if inv.defeat == Some(true) {
                inv.boss_battle_finish(pool).await?;
            }
            let err = av.profound_duel_finish(inv, false).await?;
            if inv.defeat == Some(true) {
                inv.need_profound(pool, "set_losstime").await?.set_losstime(pool).await?;
            }
            if err != 0 {
                tracing::info!("<UID:{uid}>RaidServer: [duel_finish_handler] boss duel finish failed. error code:{err}");
                Self::reply(ctx, av, send::sc_error_no(err as u32));
            }
            if Some(av.id()) == finder_id {
                av.check(&PRF_SELF_PRF_CLEAR_CHECK_ID).await?;
            } else if let Some(fid) = finder_id {
                // The finder's record, whoever defeated the boss.
                if let Some(mut finder) = LiveAvatar::load(pool, fid).await? {
                    // `Avatar[finder_id]` has no `@event`: its rewards go into notices.
                    finder.ach.no_event = true;
                    finder.check(&PRF_SELF_PRF_CLEAR_CHECK_ID).await?;
                }
            }
        }
        av.check_profound_reward(inv, true).await?;
        av.send_prf_info(inv, true).await?;
        av.check(&PRF_ALL_DMG_CHECK_IDS).await?;
        if finder_id != Some(av.id()) && crate::db::profound::nil_num(inv.score, ">")? > 0 {
            av.check(&PRF_OTHER_RAID_BTL_CHECK_ID).await?;
        }
        tracing::info!("<UID:{uid}>RaidServer: [duel_finish_handler] boss duel finish. inv:{}", inv.id);
        st.prf_inv = None;
        st.boss_name = None;
        Ok(())
    }

    /// A duel command (`cs_start_ok` ... `cs_chara_change`): `if @duel`.
    async fn duel_command(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>, req: &Request, nils: u32) -> anyhow::Result<()> {
        if conn.world.is_none() {
            return Ok(());
        }
        let e = Obj::Ent(0);
        let ids = |c: u32| V::A(vec![V::I(c as i64)]);
        let dirs = |d: bool| V::A(vec![V::B(d)]);
        // A missing int/char field is nil (`unpack` past the end); a nil card id
        // finds no card, as 0 does.
        let n = |k: u32, v: i64| if nils & (1 << k) != 0 { V::Nil } else { V::I(v) };
        let (r, raised) = run_held(conn, |w| match req {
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
        });
        // A raise inside the engine leaves the frames already sent this turn
        // in EventMachine's buffer: they still go out.
        self.pump(conn, ctx).await?;
        if let Some(p) = raised {
            std::panic::resume_unwind(p);
        }
        r
    }

    /// The commands that only use `@avatar`.
    async fn avatar_command(
        &self,
        av: &mut LiveAvatar,
        ctx: &mut ConnCtx<Control>,
        uid: i64,
        req: Request,
        nils: u32,
    ) -> anyhow::Result<()> {
        let pool = &self.pool;
        match req {
            // A nil inv_id finds no item, as 0 does.
            Request::CsAvatarUseItem { inv_id } => {
                let e = av.use_item(inv_id as i64).await?;
                crate::db::live_avatar_items::check_use_item_false(e)?;
                if e > 0 {
                    Self::reply(ctx, av, send::sc_error_no(e as u32));
                } else {
                    let item: Option<Option<i64>> =
                        sqlx::query_scalar("SELECT avatar_item_id FROM item_inventories WHERE id = ?")
                            .bind(inv_id as i64)
                            .fetch_optional(pool)
                            .await?;
                    let Some(item) = item else { anyhow::bail!("undefined method `avatar_item_id' for nil:NilClass") };
                    tracing::info!("<UID:{uid}>RaidServer: [avatar_use_item] use_item_id:{}", item.unwrap_or(0));
                }
            }
            Request::CsRequestNotice => {
                tracing::info!("<UID:{uid}>RaidServer: [cs_request_notice]");
                av.new_profound_inventory_check().await?;
                let notice = av.get_profound_notice().await?;
                if !notice.is_empty() {
                    Self::reply(ctx, av, send::sc_add_notice(notice));
                }
            }
            Request::CsRequestUpdateInventory { inv_id_list } => {
                let s = crate::db::player::text(&inv_id_list);
                let id_list: Vec<i64> = crate::db::live_avatar::ruby_split(&s, ",").into_iter().map(ruby_to_i).collect();
                av.resend_profound_inventory(Some(&id_list), true).await?;
            }
            Request::CsGiveUpProfound { inv_id } => {
                if let Some(mut inv) = ProfoundInventory::get(pool, inv_id as i64).await? {
                    let err = av.profound_duel_finish(&mut inv, true).await?;
                    if err == 0 {
                        av.send_prf_info(&mut inv, true).await?;
                    } else {
                        Self::reply(ctx, av, send::sc_error_no(err as u32));
                    }
                }
            }
            Request::CsCheckVanishProfound { inv_id } => {
                if let Some(mut inv) = ProfoundInventory::get(pool, inv_id as i64).await? {
                    av.profound_vanish_check(&mut inv).await?;
                }
            }
            Request::CsCheckProfoundReward => {
                tracing::info!("<UID:{uid}>RaidServer: [cs_check_profound_reward]");
                for mut inv in ProfoundInventory::get_avatar_battle_list(pool, av.id()).await? {
                    if av.check_profound_reward(&mut inv, true).await? {
                        av.send_prf_info(&mut inv, false).await?;
                    }
                }
            }
            Request::CsUpdateCurrentDeckIndex { index } => {
                if nils & 1 != 0 {
                    // `0 < nil` raises.
                    anyhow::bail!("comparison of Integer with nil failed");
                }
                av.update_current_deck_index(index as i64).await?;
                Self::reply(ctx, av, send::sc_update_current_deck_index(index));
            }
            _ => unreachable!(),
        }
        Ok(())
    }

    /// `do_logout`, up to `delete_connection`: a boss this connection's
    /// duel defeated without its win being announced gets it announced.
    async fn do_logout(&self, conn: &mut RaidConn) -> anyhow::Result<()> {
        let pool = &self.pool;
        let RaidConn { avatar, st, .. } = conn;
        // `@avatar.remove_all_event_listener` / `remove_all_hook` come first:
        // if a later step raises, the avatar stays but sends nothing more.
        if let Some(av) = avatar.as_mut() {
            av.events_off = true;
        }
        let Some(inv) = st.as_mut().and_then(|s| s.prf_inv.as_mut()) else { return Ok(()) };
        if inv.need_profound(pool, "is_defeat?").await?.is_defeat(pool, true).await? {
            let all_damage = ProfoundLog::get_all_damage(pool, n(inv.profound_id)).await?;
            let max_hp = inv.need_data(pool, "get_boss_max_hp").await?.get_boss_max_hp(pool).await?;
            if all_damage >= max_hp {
                let defeat_id = inv.need_profound(pool, "defeat_avatar_id").await?.defeat_avatar_id;
                let defeat_avatar = match defeat_id {
                    Some(id) if id != 0 => LiveAvatar::load(pool, id).await?,
                    _ => None,
                };
                if let Some(mut defeat_avatar) = defeat_avatar {
                    inv.boss_battle_finish(pool).await?;
                    defeat_avatar.profound_duel_finish(inv, false).await?;
                    inv.need_profound(pool, "set_losstime").await?.set_losstime(pool).await?;
                }
            }
        }
        let av = avatar.as_mut().ok_or_else(|| nil("combine_weapon_passive_cnt_update"))?;
        av.combine_weapon_passive_cnt_update().await?;
        av.check(&PRF_ALL_DMG_CHECK_IDS).await?;
        Ok(())
    }

    /// `logout` of this connection; `pushed`: the connection that pushed it
    /// out already took it off the lists.
    /// An error is an exception of do_logout (such as the NameError of
    /// `profound_duel_finish` for a boss someone else defeated): the rest of
    /// do_logout and of `logout` is skipped, the player stays set and the
    /// connection is not closed.
    async fn leave(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>, pushed: bool) -> anyhow::Result<()> {
        if let Some(pid) = conn.session.player.as_ref().map(|p| p.id) {
            let uid = conn.session.uid;
            // delete_connection runs before do_logout.
            if pushed {
                self.online.delete(ctx, None);
            } else {
                self.online.delete(ctx, Some(pid));
            }
            // The avatar's listeners are removed first: nothing is sent.
            self.do_logout(conn).await?;
            let p = conn.session.player.take().unwrap();
                if conn.world.take().is_some() {
                tracing::info!("<UID:{uid}>RaidServer: [Duel.destruct]");
                ctx.send(send::sc_error_no(ERROR_GAME_QUIT));
            }
            conn.avatar = None;
            if let Some(st) = conn.st.as_mut() {
                st.prf_inv = None;
                st.boss_name = None;
                st.set_heal_log_ids = None;
                st.finished_duel_type = None;
            }
            tracing::info!("<UID:{}>RaidServer: [LogOut] {}", p.id, ctx.ip);
        }
        ctx.close();
        Ok(())
    }
}

impl Service for RaidServer {
    async fn after_error(&self, conn: &mut Self::Conn, _ctx: &mut ConnCtx<Control>) {
        if let Some(av) = conn.avatar.as_mut() {
            av.sync_after_raise().await;
        }
    }

    type Conn = RaidConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    /// An unbind whose do_logout raised, or that skipped it (`@player` nil after
    /// a failed renegotiation), leaves the duel (and `@avatar`, `@prf_inv`) in
    /// `MultiDuel.update`: it plays on by its phase timeouts and its finish
    /// handler runs.
    fn lingers(&self, conn: &RaidConn, ctx: &ConnCtx<Control>) -> bool {
        conn.world.is_some() && self.ticks.lock().unwrap().holds(ctx.id)
    }

    async fn after(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>) {
        let w = conn.world.as_deref();
        let duel = w.filter(|w| !w.duel.finished).map(|w| w.serial);
        let ai = w.and_then(|w| w.ai.as_ref()).filter(|a| a.alive).map(|a| a.serial);
        let tx = ctx.control_sender();
        let mut l = self.ticks.lock().unwrap();
        l.sync(ticks::Kind::Duel, ctx.id, duel, |serial| ticks::ConnKey { conn: ctx.id, serial, tx: tx.clone() });
        l.sync(ticks::Kind::Ai, ctx.id, ai, |serial| ticks::ConnKey { conn: ctx.id, serial, tx });
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "RaidServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> RaidConn {
        RaidConn {
            session: Session::default(),
            avatar: None,
            world: None,
            st: Some(Box::new(RaidSt {
                pool: self.pool.clone(),
                av: None,
                prf_inv: None,
                boss_name: None,
                get_log_id: 0,
                set_heal_log_ids: None,
                finished_duel_type: None,
                err: None,
            })),
        }
    }

    async fn handle(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        let pool = &self.pool;
        // Missing int/char fields are nil (`unpack` past the end); a nil id finds
        // nothing, as id 0 does.
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        match req {
            Request::Negotiation { uid } => {
                if let Some(sign) = conn.session.negotiation(pool, ctx, uid).await? {
                    ctx.send(send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    let id = conn.session.player.as_ref().unwrap().id;
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{id}>RaidServer: [login push out] pushed out");
                        // pushout: online_list[id].player.logout(true), then online_list[id].logout,
                        // both on the old connection's own @player.
                        if is_self {
                            conn.session.player.as_mut().unwrap().logout(pool, true).await?;
                            return self.leave(conn, ctx, false).await;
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
                    // do_login: `@avatar = @player.avatars[0]`
                    let first: Option<i64> =
                        sqlx::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
                            .bind(id)
                            .fetch_optional(pool)
                            .await?;
                    if let Some(avatar_id) = first {
                        conn.avatar = LiveAvatar::load(pool, avatar_id).await?;
                        if let Some(av) = conn.avatar.as_mut() {
                            av.ach.chain.server = crate::db::ev_chain::EvServer::Raid;
                        }
                    }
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
                tracing::info!("<UID:{uid}> RaidServer : KeepAlive!");
            }
            Request::CsBossDuelStart { inv_id, turn, use_ap } => {
                // A nil inv_id finds no inventory, as 0 does; a nil turn comes
                // with a nil use_ap, which `check_energy` refuses.
                let use_ap = (nils & 0b100 == 0).then_some(use_ap as i64);
                let r = self.boss_duel_start(conn, ctx, inv_id as i64, turn as i64, use_ap).await;
                if let Some(av) = conn.avatar.as_mut() {
                    Self::flush(ctx, av);
                }
                tracing::info!("<UID:{uid}>RaidServer: [cs_boss_duel_start] *****************");
                r?;
            }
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
            // `@reward` is never set on this server.
            Request::CsResultUp | Request::CsResultDown | Request::CsResultCancel | Request::CsRetryReward => {}
            Request::CsDebugCode { code } => {
                let admin: Option<Option<i64>> = conn.session.player.as_ref().map(|p| p.role); // `@player.role` as loaded at negotiation
                if admin == Some(Some(ROLE_ADMIN)) {
                    let code = duel_ctrl::debug_code_arg(code as i64, nils & 1 != 0);
                    tracing::info!("<UID:{uid}>GameServer:[Cl] [cs_debug_code] {}", duel_ctrl::debug_code_shown(code));
                    if conn.world.is_some() {
                        let mut res = Ok(());
                        let (r, raised) = run_held(conn, |w| res = duel_ctrl::debug_code(Some(w), 0, code));
                        self.pump(conn, ctx).await?;
                        if let Some(p) = raised {
                            std::panic::resume_unwind(p);
                        }
                        r?;
                        res?;
                    } else {
                        duel_ctrl::debug_code(None, 0, code)?;
                    }
                }
            }
            other => {
                let Some(av) = conn.avatar.as_mut() else { return Ok(()) };
                let r = self.avatar_command(av, ctx, uid, other, nils).await;
                Self::flush(ctx, av);
                r?;
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(ack) => {
                let r = match conn.session.player.as_mut() {
                    Some(p) => p.logout(&self.pool, true).await.map(|_| ()).map_err(anyhow::Error::from),
                    None => Err(anyhow::anyhow!("undefined method `logout' for nil:NilClass")),
                };
                if let Err(e) = r {
                    ack.raise(format!("{e:#}"));
                } else if let Err(e) = self.leave(conn, ctx, false).await {
                    ack.raise(format!("{e:#}"));
                }
            }
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
            Control::DuelTick(serial, ack) => {
                let mut raised = false;
                if conn.world.as_ref().is_some_and(|w| w.serial == serial) {
                    let mut e1 = None;
                    let r = run(conn, |w| {
                        if let Err(e) = w.duel_update_rescued() {
                            e1 = Some(e);
                        }
                    });
                    if let Some(e) = e1 {
                        tracing::error!("RaidServer: [RAID:] fatal error {e}");
                        raised = true;
                    }
                    if let Err(e) = crate::net::rescued(self.pump(conn, ctx)).await.and(r) {
                        tracing::error!("RaidServer: [RAID:] fatal error {e:#}");
                        raised = true;
                    }
                }
                // The timer's rescue: the single @avatar keeps what was granted before the raise.
                if raised {
                    if let Some(av) = conn.avatar.as_mut() {
                        av.sync_after_raise().await;
                    }
                }
                self.after(conn, ctx).await;
                let _ = ack.send(raised);
            }
            Control::AiTick(serial, ack) => {
                let mut raised = false;
                if conn.world.as_ref().is_some_and(|w| w.ai.as_ref().is_some_and(|a| a.serial == serial)) {
                    let mut e1 = None;
                    let r = run(conn, |w| {
                        if let Err(e) = w.ai_update_rescued() {
                            e1 = Some(e);
                        }
                    });
                    if let Some(e) = e1 {
                        tracing::error!("RaidServer: [AI:] fatal error {e}");
                        raised = true;
                    }
                    if let Err(e) = crate::net::rescued(self.pump(conn, ctx)).await.and(r) {
                        tracing::error!("RaidServer: [AI:] fatal error {e:#}");
                        raised = true;
                    }
                }
                // The timer's rescue: the single @avatar keeps what was granted before the raise.
                if raised {
                    if let Some(av) = conn.avatar.as_mut() {
                        av.sync_after_raise().await;
                    }
                }
                self.after(conn, ctx).await;
                let _ = ack.send(raised);
            }
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>) {
        // From do_command's ErrorMAX branch an exception in do_logout leaves EM.run.
        if let Err(e) = self.leave(conn, ctx, false).await {
            crate::net::reactor_crash("RaidServer", &format!("{e:#}"));
        }
    }

    async fn unbind(&self, conn: &mut RaidConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // RaidServer#unbind rescues an exception of do_logout (`puts e.message`).
            if let Err(e) = self.leave(conn, ctx, false).await {
                tracing::error!("{e:#}");
            }
        }
        tracing::info!("RaidServer: Connection unbind >> {}", ctx.ip);
    }
}
