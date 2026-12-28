//! Quest-only snapshots of live rule state. Master data and callbacks come
//! from the current server. Event chains already contain the installed listeners.
use std::{collections::HashMap, sync::Arc};

use serde::{Deserialize, Serialize};

use super::{
    defs::{leak, Name},
    event::{Chain, EvState},
    Ai, Card, Chara, DeckSt, DuelSt, Ent, Master, Obj, RubyRandom, World, V,
};
use crate::duel_ctrl::{self, Ctrls};

const VERSION: u8 = 1;

pub(super) fn name<'de, D: serde::Deserializer<'de>>(source: D) -> Result<Name, D::Error> {
    String::deserialize(source).map(|value| leak(&value))
}

pub(super) fn variables<'de, D: serde::Deserializer<'de>>(
    source: D,
) -> Result<HashMap<Name, V>, D::Error> {
    HashMap::<String, V>::deserialize(source).map(|values| {
        values
            .into_iter()
            .map(|(key, value)| (leak(&key), value))
            .collect()
    })
}

#[derive(Serialize, Deserialize)]
struct Event {
    object: Obj,
    #[serde(deserialize_with = "name")]
    method: Name,
    state: EvState,
}

// Keep engine and controller serial numbers out of the format. They belong
// to the process hosting the socket and are assigned on each restore.
#[derive(Serialize, Deserialize)]
struct Snapshot {
    version: u8,
    rng: Vec<u32>,
    rng_cursor: usize,
    chains: Vec<Chain>,
    ctxs: [Vec<usize>; 4],
    events: Vec<Event>,
    resumed: Vec<Obj>,
    controller: Option<Ctrls>,
    duel: DuelSt,
    entrants: [Ent; 2],
    deck: DeckSt,
    event_decks: [DeckSt; 2],
    cards: Vec<Card>,
    characters: [Vec<Chara>; 4],
    rekey_log: Vec<(Obj, Obj)>,
    ai: Option<Ai>,
    rewards: [Option<super::reward::RewardSt>; 2],
}

pub(crate) fn encode(world: &World) -> anyhow::Result<String> {
    anyhow::ensure!(
        world.ext.is_none()
            && world.ext_data.is_none()
            && world.prf_chara_ranking.is_none()
            && world.duel.profound_id.is_none(),
        "not a Quest world"
    );
    let (rng, rng_cursor) = world.rng.snapshot()?;
    let mut events: Vec<_> = world
        .states
        .iter()
        .map(|(&(object, method), state)| Event {
            object,
            method,
            state: state.clone(),
        })
        .collect();
    events.sort_unstable_by_key(|e| (e.object, e.method));
    let mut resumed: Vec<_> = world.resumed.iter().copied().collect();
    resumed.sort_unstable();
    Ok(serde_json::to_string(&Snapshot {
        version: VERSION,
        rng: rng.to_vec(),
        rng_cursor,
        chains: world.chains.clone(),
        ctxs: world.ctxs.clone(),
        events,
        resumed,
        controller: duel_ctrl::quest_controller(world)?.cloned(),
        duel: world.duel.clone(),
        entrants: world.ents.clone(),
        deck: world.deck.clone(),
        event_decks: world.edecks.clone(),
        cards: world.cards.clone(),
        characters: world.charas.clone(),
        rekey_log: world.rekey_log.clone(),
        ai: world.ai.clone(),
        rewards: world.rewards.clone(),
    })?)
}

pub(crate) fn decode(source: &str, m: Arc<Master>, now: i64) -> anyhow::Result<Box<World>> {
    let saved: Snapshot = serde_json::from_str(source)?;
    anyhow::ensure!(saved.version == VERSION, "unsupported Quest world version");
    let mut world = Box::new(World {
        m,
        rng: RubyRandom::from_snapshot(saved.rng, saved.rng_cursor)?,
        now,
        chains: saved.chains,
        ctxs: saved.ctxs,
        states: saved
            .events
            .into_iter()
            .map(|e| ((e.object, e.method), e.state))
            .collect(),
        resumed: saved.resumed.into_iter().collect(),
        ext: None,
        ext_data: None,
        ctrl_ext: None,
        ctrl: None,
        prf_chara_ranking: None,
        duel: saved.duel,
        ents: saved.entrants,
        deck: saved.deck,
        edecks: saved.event_decks,
        cards: saved.cards,
        charas: saved.characters,
        rekey_log: saved.rekey_log,
        ai: saved.ai.map(|mut ai| {
            ai.serial = super::next_serial();
            ai
        }),
        rewards: saved.rewards,
        serial: super::next_serial(),
    });
    duel_ctrl::restore_quest_controller(&mut world, saved.controller);
    Ok(world)
}
