//! Log in to a running Auth + Data (or Lobby) pair (Rust or original Ruby)
//! and print every reply, for comparing implementations.
//!
//! unlight-probe --auth 127.0.0.1:13001 --data 127.0.0.1:13003 --user NAME --pass PASS \
//!     [--lobby | --quest] [--send cs_request_friend_list=1,0,10 ...]
//!
//! With `--lobby` (`--quest`) the `--data` address is a Lobby (Quest) server. Each `--send`
//! names a command and its field values separated by commas; it is sent
//! after the login replies and its replies are printed under a `>> name` line.

use std::time::Duration;

use clap::Parser;
use unlight_protocol::wire::{CommandDef, Value};
use unlight_protocol::{auth, chat, data, game, global_chat, lobby, quest, r#match, raid, raid_chat, raid_data, raid_rank, watch, Crypt};
use unlight_server::client::Client;
use unlight_srp::Srp;

#[derive(Parser)]
struct Args {
    #[arg(long)]
    auth: String,
    #[arg(long)]
    data: String,
    #[arg(long)]
    user: String,
    #[arg(long)]
    pass: String,
    /// Seconds to keep reading Data replies.
    #[arg(long, default_value_t = 2)]
    wait: u64,
    /// Seconds of silence before each `--send` (defaults to `--wait`).
    #[arg(long)]
    pace: Option<u64>,
    /// `command=v1,v2,...` sent after login, in order.
    #[arg(long)]
    send: Vec<String>,
    /// After the `--send`s: send `--stall-send` this many times without reading,
    /// half-close the Data socket and keep it open, unread, for `--stall-secs`
    /// (the Data connection uses a 4 KiB receive buffer).
    #[arg(long, default_value_t = 0)]
    stall: u32,
    #[arg(long, default_value = "cs_keep_alive")]
    stall_send: String,
    #[arg(long, default_value_t = 60)]
    stall_secs: u64,
    /// Auth commands sent on the Auth connection before `auth_start` (replies printed as `auth_reply_<n>`).
    #[arg(long)]
    auth_pre: Vec<String>,
    /// With `--auth-pre`: stop after those commands (no login).
    #[arg(long)]
    auth_only: bool,
    /// Auth commands sent on the Auth connection after the cert, before the `--data` login.
    #[arg(long)]
    auth_send: Vec<String>,
    /// The `--data` address is a Lobby server.
    #[arg(long)]
    lobby: bool,
    /// The `--data` address is a Quest server.
    #[arg(long)]
    quest: bool,
    /// The `--data` address is a Match server; `{room}` in a `--send` is the last room id seen.
    #[arg(long)]
    matching: bool,
    /// The `--data` address is one of the raid servers: `raid`, `raid_data`, `raid_rank` or `raid_chat`.
    #[arg(long)]
    proto: Option<String>,
    /// Play Quest duels and the reward game automatically (fixed policy, for comparisons).
    #[arg(long)]
    autoplay: bool,
    /// With `--autoplay`: keep the hand for the attack (play no card in defence).
    #[arg(long)]
    attack_only: bool,
    /// With `--autoplay`: play the first N hand cards in the move phase.
    #[arg(long, default_value_t = 0)]
    move_cards: usize,
    /// With `--matching`: also log in to this Game server; the room id of
    /// `sc_match_join_ok` is sent there as `cs_match_start`. Game replies go
    /// to `--game-out` (autoplayed with `--autoplay`).
    #[arg(long)]
    game: Option<String>,
    /// With `--quest --autoplay`: scripted duel plays, `{"<turn>": {"dir": n, "move": [[id, up], ..], "attack": [..], "defense": [..]}}`.
    #[arg(long)]
    duel_script: Option<String>,
    /// With `--quest --autoplay`: card-aware policy; JSON `{"id": [u_type, u_value, b_type, b_value]}` of the action cards.
    #[arg(long)]
    smart: Option<String>,
    /// Seed of the `--smart` policy's choices.
    #[arg(long, default_value_t = 1)]
    policy_seed: u64,
    /// `--smart`: chance (percent) to play attack cards in an attack phase.
    #[arg(long, default_value_t = 100)]
    attack_pct: u64,
    /// `--smart`: chance (percent) to stay in the move phase.
    #[arg(long, default_value_t = 20)]
    stay_pct: u64,
    /// `--smart`: chance (percent) per hand card (not in `keep`) to be thrown in as a move card.
    #[arg(long, default_value_t = 0)]
    dump_pct: u64,
    /// `--smart`: chance (percent) to play defence cards in a defence phase.
    #[arg(long, default_value_t = 100)]
    defense_pct: u64,
    /// `--smart`: chance (percent) to hold back each card that fits the phase.
    #[arg(long, default_value_t = 12)]
    skip_pct: u64,
    /// `--smart`: chance (percent) per event card (id above 60, not in `keep`) to be thrown in as a move card.
    #[arg(long, default_value_t = 0)]
    dump_event_pct: u64,
    /// Quest autoplay: leave when the move phase of this turn starts (the record is still written); 0 = play on.
    #[arg(long, default_value_t = 0)]
    exit_turn: i64,
    /// Autoplay: answer no battle phase from this turn on (the move phase of the turn is still played); 0 = play on.
    #[arg(long, default_value_t = 0)]
    stop_turn: i64,
    /// Write the duel as JSON `{"commands": [{turn, opcode, fields}], "replies": [{opcode, fields}]}`.
    #[arg(long)]
    plan_out: Option<String>,
    /// Sent one at a time, each after a duel finished and the line went quiet (quest routes).
    #[arg(long)]
    after_duel: Vec<String>,
    #[arg(long, default_value = "/dev/stdout")]
    game_out: String,
    /// Seconds of silence that end the Game connection.
    #[arg(long, default_value_t = 20)]
    game_wait: u64,
    /// Drop the Game connection when this turn starts (disconnect tests).
    #[arg(long)]
    game_quit_turn: Option<i64>,
    /// Sent once when a reward game high/low is lost (e.g. `cs_avatar_use_item=5,0`).
    #[arg(long)]
    lose_send: Option<String>,
    /// With `--game`: watch the match on this Watch server. The Game side
    /// pauses when `--watch-turn` starts; `--watch-delay` seconds later the
    /// same player sends `cs_watch_start` and then `cs_watch_command_get_start`,
    /// and the Game side resumes once the set-up commands came.
    #[arg(long)]
    watch: Option<String>,
    #[arg(long, default_value = "/dev/stdout")]
    watch_out: String,
    #[arg(long, default_value_t = 1)]
    watch_turn: i64,
    #[arg(long, default_value_t = 4)]
    watch_delay: u64,
}

/// A fixed client policy: play every hand card in attack and defence, never move,
/// reroll the first reward dice, then bet up until two wins.
#[derive(Default)]
struct AutoPlay {
    hand: Vec<(i64, bool)>,
    dice: u32,
    wins: u32,
    dead: u32,
    lose_send: Option<String>,
    attack_only: bool,
    move_cards: usize,
    /// `--duel-script`: `{"<turn>": {"dir": n, "move": [[id, up], ..], "attack": [..], "defense": [..]}}`.
    script: Option<serde_json::Value>,
    /// A script file holding an array: one script per duel, in start order.
    scripts: Vec<serde_json::Value>,
    duel_no: usize,
    turn: i64,
    /// `--smart`: action card faces `{"id": [u_type, u_value, b_type, b_value]}` (1 sword, 2 arrow, 3 defence).
    cards: Option<serde_json::Value>,
    rng: u64,
    dist: i64,
    attack_pct: u64,
    stay_pct: u64,
    dump_pct: u64,
    defense_pct: u64,
    skip_pct: u64,
    stop_turn: i64,
    dump_event_pct: u64,
    /// The hand right before the last own discard (recorded in `--plan-out`).
    hand_before: Vec<i64>,
}

impl AutoPlay {
    fn roll(&mut self, n: u64) -> u64 {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        (self.rng >> 11) % n
    }

    /// (type, value) of a card face.
    fn face(&self, id: i64, up: bool) -> (i64, i64) {
        let c = self.cards.as_ref().and_then(|c| c.get(id.to_string()));
        let at = |k: usize| c.and_then(|c| c.get(k)).and_then(|x| x.as_i64()).unwrap_or(0);
        if up { (at(0), at(1)) } else { (at(2), at(3)) }
    }

    /// The card-aware policy: play the cards that have a face of the wanted type, turning them when needed.
    fn smart_cards(&mut self, want: i64, add: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut left: Vec<(i64, bool)> = self.hand.clone();
        let mut k = 0;
        let keep: Vec<i64> = self.script.as_ref().and_then(|s| s.get("keep")).and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
        for (id, up) in self.hand.clone() {
            if keep.contains(&id) {
                continue;
            }
            let pos = left.iter().position(|(i, _)| *i == id).unwrap_or(0);
            let (tu, _) = self.face(id, up);
            let (td, _) = self.face(id, !up);
            let skip = self.roll(100) < self.skip_pct;
            let extra = (tu == 5 || td == 5) && self.roll(100) < 30;
            let play_up = if tu == want || (extra && tu == 5) { Some(up) } else if td == want || (extra && td == 5) { Some(!up) } else { None };
            let Some(face) = play_up else { continue };
            if skip {
                continue;
            }
            if face != up {
                out.push(format!("cs_card_rotate={id},0,{pos},{face}"));
                if let Some(h) = self.hand.iter_mut().find(|(i, _)| *i == id) {
                    h.1 = face;
                }
            }
            out.push(format!("{add}={id},{k},{face}"));
            left.remove(pos);
            k += 1;
        }
        out
    }

    /// The scripted cards of this turn's `phase` as `<cmd>=id,k,up` requests.
    fn scripted(&self, phase: &str, cmd: &str) -> Vec<String> {
        let cards = self.script.as_ref().and_then(|s| s.get(self.turn.to_string())).and_then(|t| t.get(phase)).and_then(|c| c.as_array());
        cards
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(k, c)| format!("{cmd}={},{},{}", c[0].as_i64().unwrap_or(0), c.get(2).and_then(|i| i.as_i64()).unwrap_or(k as i64), c[1].as_bool().unwrap_or(false)))
            .collect()
    }

    fn str_at(v: &[Value], k: usize) -> String {
        match v.get(k) {
            Some(Value::String(b)) => String::from_utf8_lossy(b).into_owned(),
            _ => String::new(),
        }
    }

    fn int_at(v: &[Value], k: usize) -> i64 {
        match v.get(k) {
            Some(Value::Int(i)) => *i as i64,
            Some(Value::Char(i)) => *i as i64,
            Some(Value::Boolean(b)) => *b as i64,
            _ => 0,
        }
    }

    fn ids(s: &str) -> Vec<i64> {
        s.split(',').filter_map(|x| x.trim().parse().ok()).collect()
    }

    fn react(&mut self, name: &str, v: &[Value]) -> Vec<String> {
        let b = |k: usize| Self::int_at(v, k) != 0;
        match name {
            "sc_three_to_three_duel_start" | "sc_one_to_one_duel_start" => {
                self.hand.clear();
                self.turn = 0;
                if !self.scripts.is_empty() {
                    self.script = self.scripts.get(self.duel_no).cloned();
                }
                self.duel_no += 1;
                vec!["cs_start_ok".into()]
            }
            "sc_duel_refill_phase" | "sc_duel_refill_event_phase" => {
                let dir = Self::int_at(v, 1);
                for (k, id) in Self::ids(&Self::str_at(v, 0)).into_iter().enumerate() {
                    self.hand.push((id, dir & (1 << k) != 0));
                }
                vec![]
            }
            "sc_entrant_discard_event" if b(0) => {
                self.hand_before = self.hand.iter().map(|(id, _)| *id).collect();
                let id = Self::int_at(v, 1);
                if let Some(k) = self.hand.iter().position(|(i, _)| *i == id) {
                    self.hand.remove(k);
                }
                vec![]
            }
            "sc_duel_start_turn_phase" => {
                self.turn = Self::int_at(v, 0);
                vec![]
            }
            // Cards dealt outside the refill (weapon passives, chance cards).
            "sc_entrant_special_dealed_event" | "sc_actioncard_chance_event" if b(0) => {
                let dir = Self::int_at(v, 2);
                for (k, id) in Self::ids(&Self::str_at(v, 1)).into_iter().enumerate() {
                    self.hand.push((id, dir & (1 << k) != 0));
                }
                vec![]
            }
            "sc_duel_move_card_drop_phase_start" if self.cards.is_some() && !self.script.as_ref().is_some_and(|s| s.get(self.turn.to_string()).is_some()) => {
                let (mut sword, mut arrow) = (0, 0);
                for (id, up) in self.hand.clone() {
                    for f in [self.face(id, up), self.face(id, !up)] {
                        match f.0 {
                            1 => sword += f.1,
                            2 => arrow += f.1,
                            _ => {}
                        }
                    }
                }
                let r = self.roll(100);
                let r2 = self.roll(100);
                let dir = if r < self.stay_pct { 0 } else if (sword >= arrow) == (r2 < 80) { -1 } else { 1 };
                let mut out = vec![format!("cs_set_direction={dir}")];
                if self.dump_pct > 0 || self.dump_event_pct > 0 {
                    let keep: Vec<i64> = self.script.as_ref().and_then(|s| s.get("keep")).and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
                    let mut k = 0;
                    for (id, up) in self.hand.clone() {
                        if !keep.contains(&id) && self.roll(100) < if id > 60 && self.dump_event_pct > 0 { self.dump_event_pct } else { self.dump_pct } {
                            // Prefer the move face (type 4), turning the card when needed.
                            let face = if self.face(id, up).0 != 4 && self.face(id, !up).0 == 4 { !up } else { up };
                            if face != up {
                                let pos = self.hand.iter().position(|(i, _)| *i == id).unwrap_or(0);
                                out.push(format!("cs_card_rotate={id},0,{pos},{face}"));
                            }
                            out.push(format!("cs_move_card_add={id},{k},{face}"));
                            k += 1;
                        }
                    }
                }
                out.push("cs_init_done=;".into());
                out
            }
            // A turn the script does not list is played by the fixed policy, after `cs_set_direction=0`.
            "sc_duel_move_card_drop_phase_start" if self.script.as_ref().is_some_and(|s| s.get(self.turn.to_string()).is_none()) => {
                let mut out = vec!["cs_set_direction=0".to_string()];
                // `"keep": [id, ..]` holds cards back from the policy.
                let keep: Vec<i64> = self.script.as_ref().and_then(|s| s.get("keep")).and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
                out.extend(self.hand.iter().filter(|(id, _)| !keep.contains(id)).take(self.move_cards).enumerate().map(|(k, (id, up))| format!("cs_move_card_add={id},{k},{up}")));
                out.push("cs_init_done=;".into());
                out
            }
            // `"raw": ["cs_...=..", ..]` replaces the whole move phase of a turn.
            "sc_duel_move_card_drop_phase_start" if self.script.as_ref().is_some_and(|s| s.get(self.turn.to_string()).is_some_and(|t| t.get("raw").is_some())) => {
                let raw = self.script.as_ref().and_then(|s| s.get(self.turn.to_string())).and_then(|t| t.get("raw")).and_then(|r| r.as_array()).cloned().unwrap_or_default();
                // `{hand0}`: the id of the first hand card.
                let h0 = self.hand.first().map(|(id, _)| id.to_string()).unwrap_or_default();
                let h1 = self.hand.get(1).map(|(id, _)| id.to_string()).unwrap_or_default();
                raw.iter().filter_map(|x| x.as_str().map(|s| s.replace("{hand0}", &h0).replace("{hand1}", &h1))).collect()
            }
            "sc_duel_move_card_drop_phase_start" if self.script.is_some() => {
                let dir = self.script.as_ref().and_then(|s| s.get(self.turn.to_string())).and_then(|t| t.get("dir")).and_then(|d| d.as_i64()).unwrap_or(0);
                let mut out = vec![format!("cs_set_direction={dir}")];
                out.extend(self.scripted("move", "cs_move_card_add"));
                // `"dump": [id, ..]`: these hand cards as move cards, as they lie.
                let dump: Vec<i64> = self.script.as_ref().and_then(|s| s.get(self.turn.to_string())).and_then(|t| t.get("dump")).and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
                let mut k = 0;
                for (id, up) in self.hand.clone() {
                    if dump.contains(&id) {
                        out.push(format!("cs_move_card_add={id},{k},{up}"));
                        k += 1;
                    }
                }
                out.push("cs_init_done=;".into());
                out
            }
            "sc_duel_move_card_drop_phase_start" => {
                let mut out: Vec<String> =
                    self.hand.iter().take(self.move_cards).enumerate().map(|(k, (id, up))| format!("cs_move_card_add={id},{k},{up}")).collect();
                out.push("cs_init_done=;".into());
                out
            }
            // The move cards leave the hand.
            "sc_duel_determine_move_phase" => {
                self.dist = Self::int_at(v, 1);
                let used = Self::ids(&Self::str_at(v, 2));
                self.hand.retain(|(id, _)| !used.contains(id));
                vec![]
            }
            "sc_duel_attack_card_drop_phase_start" | "sc_duel_deffence_card_drop_phase_start" => {
                let (add, done) = if name.contains("attack") {
                    ("cs_attack_card_add", "cs_attack_done=;")
                } else {
                    ("cs_deffence_card_add", "cs_deffence_done=;")
                };
                if !b(0) || (self.stop_turn > 0 && self.turn >= self.stop_turn) {
                    return vec![];
                }
                if self.attack_only && !name.contains("attack") {
                    return vec![done.into()];
                }
                // `"raw_attack"` / `"raw_defense"`: the exact requests of that phase.
                let key = if name.contains("attack") { "raw_attack" } else { "raw_defense" };
                if let Some(raw) = self.script.as_ref().and_then(|s| s.get(self.turn.to_string())).and_then(|t| t.get(key)).and_then(|r| r.as_array()) {
                    // `{hand0}` / `{hand1}`: the ids of the first hand cards.
                    let h = |i: usize| self.hand.get(i).map(|(id, _)| id.to_string()).unwrap_or_default();
                    let (h0, h1) = (h(0), h(1));
                    return raw.iter().filter_map(|x| x.as_str().map(|s| s.replace("{hand0}", &h0).replace("{hand1}", &h1))).collect();
                }
                if self.cards.is_some() && !self.script.as_ref().is_some_and(|s| s.get(self.turn.to_string()).is_some()) {
                    let want = if !name.contains("attack") { 3 } else if self.dist <= 1 { 1 } else { 2 };
                    let mut out = if (want != 3 && self.roll(100) >= self.attack_pct) || (want == 3 && self.defense_pct < 100 && self.roll(100) >= self.defense_pct) { Vec::new() } else { self.smart_cards(want, add) };
                    out.push(done.into());
                    return out;
                }
                if self.script.as_ref().is_some_and(|s| s.get(self.turn.to_string()).is_some()) {
                    let mut out = self.scripted(if name.contains("attack") { "attack" } else { "defense" }, add);
                    out.push(done.into());
                    return out;
                }
                let keep: Vec<i64> = self.script.as_ref().and_then(|s| s.get("keep")).and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
                let mut out: Vec<String> =
                    self.hand.iter().filter(|(id, _)| !keep.contains(id)).enumerate().map(|(k, (id, up))| format!("{add}={id},{k},{up}")).collect();
                out.push(done.into());
                out
            }
            "sc_duel_attack_card_drop_phase_finish" | "sc_duel_deffence_card_drop_phase_finish" => {
                let used = Self::ids(&Self::str_at(v, 0));
                self.hand.retain(|(id, _)| !used.contains(id));
                vec![]
            }
            "sc_duel_chara_change_phase_start" => {
                if b(0) { vec![] } else { vec!["cs_chara_change=0".into()] }
            }
            // The k-th dead chara is replaced by the next one in the deck.
            "sc_duel_dead_chara_change_phase_start" => {
                if b(0) {
                    vec![]
                } else {
                    self.dead += 1;
                    vec![format!("cs_chara_change={}", self.dead)]
                }
            }
            "sc_bottom_dice_num" => {
                self.dice += 1;
                if self.dice == 1 { vec!["cs_retry_reward".into()] } else { vec![reward_choice("cs_result_up")] }
            }
            "sc_high_low_result" => {
                if b(0) {
                    self.wins += 1;
                    if self.wins >= 2 { vec![reward_choice("cs_result_cancel")] } else { vec![reward_choice("cs_result_up")] }
                } else {
                    self.lose_send.take().into_iter().collect()
                }
            }
            _ => vec![],
        }
    }
}

/// `Ok((crypted_sign, ok))` for `nego_cert`, else the reply's values.
type Decoded = Result<(Vec<u8>, Vec<u8>), Vec<Value>>;

struct Proto {
    receive: &'static [CommandDef],
    send: &'static [CommandDef],
    negotiation: fn(u32) -> Vec<u8>,
    login: fn(Vec<u8>, Vec<u8>) -> Vec<u8>,
    decode: fn(u16, &[u8]) -> anyhow::Result<Decoded>,
}

const DATA: Proto = Proto {
    receive: data::RECEIVE_TABLE,
    send: data::SEND_TABLE,
    negotiation: |uid| data::Request::Negotiation { uid }.encode(),
    login: |ok, crypted_sign| data::Request::Login { ok, crypted_sign }.encode(),
    decode: |cmd, body| {
        Ok(match data::Response::decode(cmd, body)? {
            data::Response::NegoCert { crypted_sign, ok } => Ok((crypted_sign, ok)),
            r => Err(r.values()),
        })
    },
};

const LOBBY: Proto = Proto {
    receive: lobby::RECEIVE_TABLE,
    send: lobby::SEND_TABLE,
    negotiation: |uid| lobby::Request::Negotiation { uid }.encode(),
    login: |ok, crypted_sign| lobby::Request::Login { ok, crypted_sign }.encode(),
    decode: |cmd, body| {
        Ok(match lobby::Response::decode(cmd, body)? {
            lobby::Response::NegoCert { crypted_sign, ok } => Ok((crypted_sign, ok)),
            r => Err(r.values()),
        })
    },
};

const QUEST: Proto = Proto {
    receive: quest::RECEIVE_TABLE,
    send: quest::SEND_TABLE,
    negotiation: |uid| quest::Request::Negotiation { uid }.encode(),
    login: |ok, crypted_sign| quest::Request::Login { ok, crypted_sign }.encode(),
    decode: |cmd, body| {
        Ok(match quest::Response::decode(cmd, body)? {
            quest::Response::NegoCert { crypted_sign, ok } => Ok((crypted_sign, ok)),
            r => Err(r.values()),
        })
    },
};

const MATCH: Proto = Proto {
    receive: r#match::RECEIVE_TABLE,
    send: r#match::SEND_TABLE,
    negotiation: |uid| r#match::Request::Negotiation { uid }.encode(),
    login: |ok, crypted_sign| r#match::Request::Login { ok, crypted_sign }.encode(),
    decode: |cmd, body| {
        Ok(match r#match::Response::decode(cmd, body)? {
            r#match::Response::NegoCert { crypted_sign, ok } => Ok((crypted_sign, ok)),
            r => Err(r.values()),
        })
    },
};

const WATCH: Proto = Proto {
    receive: watch::RECEIVE_TABLE,
    send: watch::SEND_TABLE,
    negotiation: |uid| watch::Request::Negotiation { uid }.encode(),
    login: |ok, crypted_sign| watch::Request::Login { ok, crypted_sign }.encode(),
    decode: |cmd, body| {
        Ok(match watch::Response::decode(cmd, body)? {
            watch::Response::NegoCert { crypted_sign, ok } => Ok((crypted_sign, ok)),
            r => Err(r.values()),
        })
    },
};

macro_rules! proto {
    ($name:ident, $m:ident) => {
        const $name: Proto = Proto {
            receive: $m::RECEIVE_TABLE,
            send: $m::SEND_TABLE,
            negotiation: |uid| $m::Request::Negotiation { uid }.encode(),
            login: |ok, crypted_sign| $m::Request::Login { ok, crypted_sign }.encode(),
            decode: |cmd, body| {
                Ok(match $m::Response::decode(cmd, body)? {
                    $m::Response::NegoCert { crypted_sign, ok } => Ok((crypted_sign, ok)),
                    r => Err(r.values()),
                })
            },
        };
    };
}
proto!(RAID, raid);
proto!(RAID_DATA, raid_data);
proto!(RAID_RANK, raid_rank);
proto!(RAID_CHAT, raid_chat);
proto!(CHAT, chat);
proto!(GLOBAL_CHAT, global_chat);

/// The Watch connection of `--watch`: once the Game side paused, watch its
/// match; `resume` tells the Game side to go on.
async fn watch_conn(
    addr: String,
    uid: u32,
    strong: String,
    out: String,
    wait: u64,
    delay: u64,
    mut rooms: tokio::sync::mpsc::UnboundedReceiver<String>,
    resume: tokio::sync::mpsc::UnboundedSender<()>,
) -> anyhow::Result<()> {
    use std::io::Write;
    let mut f = std::fs::File::create(&out)?;
    let p = &WATCH;
    let Some(room) = rooms.recv().await else { return Ok(()) };
    tokio::time::sleep(Duration::from_secs(delay)).await;
    let mut w = Client::connect(&addr).await?;
    w.send(&(p.negotiation)(uid)).await?;
    w.crypt = Crypt::from_hex(&strong);
    let step = Duration::from_millis(200);
    let mut idle = Duration::ZERO;
    let mut stage = 0;
    let mut last_ka = std::time::Instant::now();
    loop {
        if stage > 0 && last_ka.elapsed() >= Duration::from_secs(30) {
            w.send(&encode_request(p.receive, "cs_keep_alive")?).await?;
            last_ka = std::time::Instant::now();
        }
        let Some(fr) = w.recv(step).await? else {
            idle += step;
            // Quiet for 3 s after the start: ask for the commands; 3 s more: resume the duel.
            if stage == 2 && idle >= Duration::from_secs(3) {
                writeln!(f, ">> cs_watch_command_get_start")?;
                w.send(&encode_request(p.receive, "cs_watch_command_get_start")?).await?;
                stage = 3;
                idle = Duration::ZERO;
            } else if stage == 3 && idle >= Duration::from_secs(3) {
                writeln!(f, ">> (resume)")?;
                let _ = resume.send(());
                stage = 4;
                idle = Duration::ZERO;
            } else if stage == 4 && idle >= Duration::from_secs(wait) {
                break;
            }
            continue;
        };
        let values = match (p.decode)(fr.cmd, &fr.body)? {
            Ok((crypted_sign, ok)) => {
                if stage == 0 {
                    w.send(&(p.login)(ok, crypted_sign)).await?;
                    stage = 1;
                }
                continue;
            }
            Err(v) => v,
        };
        let def = &p.send[fr.cmd as usize];
        if def.name == "sc_keep_alive" {
            continue;
        }
        idle = Duration::ZERO;
        write!(f, "{}", fmt_values(def, values, &fr.body))?;
        if def.name == "login_cert" && stage == 1 {
            let spec = format!("cs_watch_start={room}");
            writeln!(f, ">> {spec}")?;
            w.send(&encode_request(p.receive, &spec)?).await?;
            stage = 2;
        }
    }
    Ok(())
}

const GAME: Proto = Proto {
    receive: game::RECEIVE_TABLE,
    send: game::SEND_TABLE,
    negotiation: |uid| game::Request::Negotiation { uid }.encode(),
    login: |ok, crypted_sign| game::Request::Login { ok, crypted_sign }.encode(),
    decode: |cmd, body| {
        Ok(match game::Response::decode(cmd, body)? {
            game::Response::NegoCert { crypted_sign, ok } => Ok((crypted_sign, ok)),
            r => Err(r.values()),
        })
    },
};

/// With `PROBE_RAW`: the body as it came off the wire (decrypted, still deflated), as length and FNV-1a hash.
fn raw_line(body: &[u8]) -> Option<String> {
    std::env::var_os("PROBE_RAW")?;
    let h = body.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x0100_0000_01b3));
    Some(format!("  # raw {} {h:016x}", body.len()))
}

fn fmt_values(def: &CommandDef, values: Vec<Value>, body: &[u8]) -> String {
    let mut out = format!("{}\n", def.name);
    if let Some(r) = raw_line(body) {
        out.push_str(&r);
        out.push('\n');
    }
    for (fd, v) in def.fields.iter().zip(values) {
        let s = match v {
            Value::String(b) => show(&b),
            Value::Int(i) => i.to_string(),
            Value::Char(i) => i.to_string(),
            Value::Boolean(b) => b.to_string(),
            Value::Nil => "nil".to_string(),
        };
        out.push_str(&format!("  {} = {}\n", fd.name, s));
    }
    out
}

/// The Game connection of `--game`: logs in, then sends `cs_match_start`
/// for each room id it is given and plays.
async fn game_conn(
    addr: String,
    uid: u32,
    strong: String,
    out: String,
    wait: u64,
    autoplay: bool,
    quit_turn: Option<i64>,
    lose_send: Option<String>,
    mut rooms: tokio::sync::mpsc::UnboundedReceiver<String>,
    mut pause: Option<(i64, tokio::sync::mpsc::UnboundedSender<String>, tokio::sync::mpsc::UnboundedReceiver<()>)>,
    move_cards: usize,
    script: Option<serde_json::Value>,
) -> anyhow::Result<()> {
    use std::io::Write;
    let mut f = std::fs::File::create(&out)?;
    let p = &GAME;
    let mut room = String::new();
    // Frames held while paused for the watcher: (name, values).
    let mut held: Option<Vec<(&'static str, Vec<Value>)>> = None;
    let mut g = Client::connect(&addr).await?;
    g.send(&(p.negotiation)(uid)).await?;
    g.crypt = Crypt::from_hex(&strong);
    let mut logged_in = false;
    let mut auto = AutoPlay { lose_send: lose_send.clone(), move_cards, script, ..Default::default() };
    let mut idle = Duration::ZERO;
    let step = Duration::from_millis(200);
    let mut last_ka = std::time::Instant::now();
    let mut started = false;
    loop {
        // A silent keep-alive, as the client sends, so the server keeps the session.
        if logged_in && last_ka.elapsed() >= Duration::from_secs(30) {
            g.send(&encode_request(p.receive, "cs_keep_alive")?).await?;
            last_ka = std::time::Instant::now();
        }
        if let Some((_, _, resume)) = pause.as_mut() {
            if held.is_some() && resume.try_recv().is_ok() {
                writeln!(f, ">> (resume)")?;
                for (name, values) in held.take().unwrap() {
                    for spec in auto.react(name, &values) {
                        writeln!(f, ">> {spec}")?;
                        g.send(&encode_request(p.receive, &spec)?).await?;
                    }
                }
                pause = None;
                idle = Duration::ZERO;
            }
        }
        if let Ok(r) = rooms.try_recv() {
            room = r.clone();
            let room = r;
            let spec = format!("cs_match_start={room}");
            writeln!(f, ">> {spec}")?;
            g.send(&encode_request(p.receive, &spec)?).await?;
            idle = Duration::ZERO;
            started = true;
        }
        let Some(fr) = g.recv(step).await? else {
            // The idle limit counts only once a match was started (or other traffic came).
            if started {
                idle += step;
            }
            if idle >= Duration::from_secs(wait) {
                break;
            }
            continue;
        };
        if p.send[fr.cmd as usize].name != "sc_keep_alive" {
            idle = Duration::ZERO;
            started = started || (logged_in && p.send[fr.cmd as usize].name != "login_cert");
        }
        let values = match (p.decode)(fr.cmd, &fr.body)? {
            Ok((crypted_sign, ok)) => {
                if !logged_in {
                    g.send(&(p.login)(ok, crypted_sign)).await?;
                    logged_in = true;
                }
                continue;
            }
            Err(v) => v,
        };
        let def = &p.send[fr.cmd as usize];
        let quit = def.name == "sc_duel_start_turn_phase"
            && quit_turn.is_some_and(|t| AutoPlay::int_at(&values, 0) == t);
        if def.name == "sc_duel_start_turn_phase" && held.is_none() {
            if let Some((t, tx, _)) = pause.as_ref() {
                if AutoPlay::int_at(&values, 0) == *t {
                    writeln!(f, ">> (pause)")?;
                    let _ = tx.send(room.clone());
                    held = Some(Vec::new());
                }
            }
        }
        if let Some(h) = held.as_mut() {
            h.push((def.name, values.clone()));
            write!(f, "{}", fmt_values(def, values, &fr.body))?;
            idle = Duration::ZERO;
            continue;
        }
        let replies = if autoplay && !quit { auto.react(def.name, &values) } else { Vec::new() };
        write!(f, "{}", fmt_values(def, values, &fr.body))?;
        if quit {
            writeln!(f, ">> (disconnect)")?;
            return Ok(());
        }
        for spec in replies {
            writeln!(f, ">> {spec}")?;
            g.send(&encode_request(p.receive, &spec)?).await?;
        }
    }
    Ok(())
}

/// Encode a command from its name and comma-separated field values.
/// `PROBE_CHAOS=seed,pct`: after each duel message, with pct percent chance, one extra quest duel command is put
/// among the autoplay replies (a repeat of one of them, or a command of any phase with hand or odd values), so that
/// repeated and out-of-phase commands are compared. The choices depend only on the seed and the messages received.
fn chaos_init() -> Option<(u64, u64)> {
    let v = std::env::var("PROBE_CHAOS").ok()?;
    let (a, b) = v.split_once(',').unwrap_or((&v, "30"));
    Some((a.parse::<u64>().ok()?.wrapping_mul(0x9E3779B97F4A7C15) | 1, b.parse().ok()?))
}

fn chaos(st: &mut Option<(u64, u64)>, replies: &mut Vec<String>, hand: &[(i64, bool)]) {
    let Some((x, pct)) = st else { return };
    let mut roll = |n: u64| -> u64 {
        *x ^= *x << 13;
        *x ^= *x >> 7;
        *x ^= *x << 17;
        *x % n
    };
    if roll(100) >= *pct {
        return;
    }
    let card = |r: &mut dyn FnMut(u64) -> u64| -> i64 {
        if !hand.is_empty() && r(5) != 0 { hand[r(hand.len() as u64) as usize].0 } else { [0, 1, 99999][r(3) as usize] }
    };
    let b = |r: &mut dyn FnMut(u64) -> u64| if r(2) == 0 { "true" } else { "false" };
    let k = roll(16);
    let cmd = match k {
        0 | 1 if !replies.is_empty() => replies[roll(replies.len() as u64) as usize].clone(),
        0 | 1 | 2 => format!("cs_set_direction={}", roll(3) as i64 - 1),
        3 => format!("cs_move_card_add={},{},{}", card(&mut roll), roll(4), b(&mut roll)),
        4 => format!("cs_move_card_remove={},{}", card(&mut roll), roll(4)),
        5 => format!("cs_attack_card_add={},{},{}", card(&mut roll), roll(4), b(&mut roll)),
        6 => format!("cs_attack_card_remove={},{}", card(&mut roll), roll(4)),
        7 => format!("cs_deffence_card_add={},{},{}", card(&mut roll), roll(4), b(&mut roll)),
        8 => format!("cs_deffence_card_remove={},{}", card(&mut roll), roll(4)),
        9 => format!("cs_card_rotate={},{},{},{}", card(&mut roll), roll(3), roll(4), b(&mut roll)),
        10 => "cs_init_done=;".into(),
        11 => format!("cs_move_done={};;", roll(3)),
        12 => "cs_attack_done=;".into(),
        13 => "cs_deffence_done=;".into(),
        14 => format!("cs_chara_change={}", roll(3)),
        _ => ["cs_start_ok", "cs_result_up", "cs_result_down", "cs_result_cancel", "cs_retry_reward"][roll(5) as usize].into(),
    };
    let at = roll(replies.len() as u64 + 1) as usize;
    replies.insert(at, cmd);
}

fn encode_request(table: &[CommandDef], spec: &str) -> anyhow::Result<Vec<u8>> {
    use unlight_protocol::wire::{FieldType, Side, Writer};
    // `~name=v1,..`: a short body holding only the values given (the rest of
    // the fields missing, as a truncated packet).
    let (short, spec) = match spec.strip_prefix('~') {
        Some(s) => (true, s),
        None => (false, spec),
    };
    let (name, vals) = spec.split_once('=').unwrap_or((spec, ""));
    let def = table
        .iter()
        .find(|d| d.name == name)
        .ok_or_else(|| anyhow::anyhow!("unknown command {name}"))?;
    // Values are split on `;` when there is one (for strings holding commas), else on `,`.
    let sep = if vals.contains(';') { ';' } else { ',' };
    let vals: Vec<&str> = match def.fields.len() {
        _ if short && vals.is_empty() => Vec::new(),
        0 => Vec::new(),
        1 => vec![vals],
        _ => vals.split(sep).collect(),
    };
    anyhow::ensure!(
        vals.len() == def.fields.len() || (short && vals.len() < def.fields.len()),
        "{name} takes {} values",
        def.fields.len()
    );
    let mut w = Writer::new(def.id, Side::Receive, false);
    for (f, v) in def.fields.iter().zip(vals) {
        match f.ty {
            // `hex:` + hex digits sends those bytes (invalid UTF-8, separators).
            FieldType::String => match v.strip_prefix("hex:") {
                Some(h) => w.string(
                    f.size,
                    &(0..h.len() / 2).map(|i| u8::from_str_radix(&h[2 * i..2 * i + 2], 16)).collect::<Result<Vec<u8>, _>>()?,
                ),
                None => w.string(f.size, v.as_bytes()),
            },
            FieldType::Int => w.int(f.size, v.parse::<i64>()? as u32),
            FieldType::Char => w.char(f.size, v.parse()?),
            FieldType::Boolean => w.boolean(f.size, v == "true"),
        }
    }
    Ok(w.finish())
}

/// `PROBE_REWARD=down,up,cancel`: the reward game's next bets in order (`cs_result_<choice>`), then the default policy.
fn reward_choice(default: &str) -> String {
    static PLAN: std::sync::Mutex<Option<std::collections::VecDeque<String>>> = std::sync::Mutex::new(None);
    let mut plan = PLAN.lock().unwrap();
    let plan = plan.get_or_insert_with(|| {
        std::env::var("PROBE_REWARD").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(|s| format!("cs_result_{s}")).collect()
    });
    plan.pop_front().unwrap_or_else(|| default.to_string())
}

/// Sends each Auth command and prints the replies that come within `wait` seconds.
async fn auth_exchange(c: &mut Client, specs: &[String], wait: u64) -> anyhow::Result<()> {
    for spec in specs {
        println!(">> {spec}");
        c.send(&encode_request(auth::RECEIVE_TABLE, spec)?).await?;
        while let Some(f) = c.recv(Duration::from_secs(wait.max(1))).await? {
            let name = auth::SEND_TABLE.iter().find(|d| d.id == f.cmd).map(|d| d.name).unwrap_or("?");
            println!("auth_{name}");
            if let Some(r) = raw_line(&f.body) {
                println!("{r}");
            }
            if let Ok(r) = auth::Response::decode(f.cmd, &f.body) {
                for v in r.values() {
                    println!("  {v:?}");
                }
            }
        }
    }
    Ok(())
}

fn show(v: &[u8]) -> String {
    match std::str::from_utf8(v) {
        Ok(s) => format!("{s:?}"),
        Err(_) => format!("0x{}", v.iter().map(|b| format!("{b:02x}")).collect::<String>()),
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let t = Duration::from_secs(5);
    let srp = Srp::new();
    let mut c = Client::connect(&args.auth).await?;
    auth_exchange(&mut c, &args.auth_pre, args.pace.unwrap_or(args.wait)).await?;
    if args.auth_only {
        return Ok(());
    }
    // PROBE_SRP_A fixes the client secret, so that two logins can be compared byte for byte.
    let a = std::env::var("PROBE_SRP_A").unwrap_or_else(|_| srp.rand_hex());
    let a_pub = srp.client_public_key(&a);
    c.send(&auth::Request::AuthStart { name: args.user.clone().into_bytes(), client_pub_key: a_pub.clone().into_bytes() }.encode())
        .await?;
    let f = c.recv(t).await?.ok_or_else(|| anyhow::anyhow!("no auth reply"))?;
    if let Some(r) = raw_line(&f.body) {
        println!("auth_reply_{}\n{r}", f.cmd);
    }
    let auth::Response::AuthReturn { salt, server_pub_key } = auth::Response::decode(f.cmd, &f.body)? else {
        anyhow::bail!("auth_start refused: {}", f.cmd)
    };
    let (salt, b_pub) = (String::from_utf8(salt)?, String::from_utf8(server_pub_key)?);
    let x = srp.private_key(&args.user, &args.pass, &salt);
    let strong = srp.strong_key(&srp.client_session_key(&b_pub, &x, &a, &a_pub));
    let m = srp.matcher(&a_pub, &b_pub, args.user.as_bytes(), &salt, &strong);
    c.send(&auth::Request::AuthGetMatcher { matcher: m.into_bytes() }.encode()).await?;
    let f = c.recv(t).await?.ok_or_else(|| anyhow::anyhow!("no cert"))?;
    if let Some(r) = raw_line(&f.body) {
        println!("auth_reply_{}\n{r}", f.cmd);
    }
    let auth::Response::AuthCert { uid, .. } = auth::Response::decode(f.cmd, &f.body)? else {
        anyhow::bail!("login failed: {}", f.cmd)
    };
    auth_exchange(&mut c, &args.auth_send, args.pace.unwrap_or(args.wait)).await?;

    let (room_tx, room_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let mut pause = None;
    let mut watch_task = None;
    if let Some(addr) = args.watch.clone() {
        let (wr_tx, wr_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        let (res_tx, res_rx) = tokio::sync::mpsc::unbounded_channel::<()>();
        pause = Some((args.watch_turn, wr_tx, res_rx));
        watch_task = Some(tokio::spawn(watch_conn(addr, uid, strong.clone(), args.watch_out.clone(), args.game_wait, args.watch_delay, wr_rx, res_tx)));
    }
    // `--duel-script` and `--move-cards` also drive the Game duel of `--game`.
    let game_script: Option<serde_json::Value> = match (&args.game, &args.duel_script) {
        (Some(_), Some(f)) => Some(serde_json::from_str(&std::fs::read_to_string(f)?)?),
        _ => None,
    };
    let game_task = args.game.clone().map(|addr| {
        tokio::spawn(game_conn(addr, uid, strong.clone(), args.game_out.clone(), args.game_wait, args.autoplay, args.game_quit_turn, args.lose_send.clone(), room_rx, pause, args.move_cards, game_script.clone()))
    });
    let p = match args.proto.as_deref() {
        Some("raid") => &RAID,
        Some("raid_data") => &RAID_DATA,
        Some("raid_rank") => &RAID_RANK,
        Some("raid_chat") => &RAID_CHAT,
        Some("chat") => &CHAT,
        Some("global_chat") => &GLOBAL_CHAT,
        Some("watch") => &WATCH,
        Some("game") => &GAME,
        Some(other) => anyhow::bail!("unknown --proto {other}"),
        None if args.matching => &MATCH,
        None if args.quest => &QUEST,
        None if args.lobby => &LOBBY,
        None => &DATA,
    };
    let mut d = if args.stall > 0 { Client::connect_small_rcvbuf(&args.data, 4096).await? } else { Client::connect(&args.data).await? };
    d.send(&(p.negotiation)(uid)).await?;
    d.crypt = Crypt::from_hex(&strong);
    let mut logged_in = false;
    let t0 = std::time::Instant::now();
    let mut pending = args.send.iter().peekable();
    let mut auto = AutoPlay {
        lose_send: if args.game.is_none() { args.lose_send.clone() } else { None },
        attack_only: args.attack_only,
        move_cards: args.move_cards,
        cards: match &args.smart {
            Some(f) => Some(serde_json::from_str(&std::fs::read_to_string(f)?)?),
            None => None,
        },
        rng: args.policy_seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1,
        attack_pct: args.attack_pct,
        stay_pct: args.stay_pct,
        defense_pct: args.defense_pct,
        skip_pct: args.skip_pct,
        stop_turn: args.stop_turn,
        dump_event_pct: args.dump_event_pct,
        dump_pct: args.dump_pct,
        script: match &args.duel_script {
            Some(f) => Some(serde_json::from_str(&std::fs::read_to_string(f)?)?),
            None => None,
        },
        ..Default::default()
    };
    if let Some(serde_json::Value::Array(a)) = auto.script.clone() {
        auto.scripts = a;
        auto.script = None;
    }
    let mut room = String::new();
    let mut after_duel = args.after_duel.iter().peekable();
    let mut duel_done = false;
    let (mut in_duel, mut plan_commands, mut plan_replies) = (false, Vec::<serde_json::Value>::new(), Vec::<serde_json::Value>::new());
    let mut exit_now = false;
    let mut chaos_rng = chaos_init();
    loop {
        if exit_now {
            break;
        }
        let secs = if pending.peek().is_some() || (duel_done && after_duel.peek().is_some()) { args.pace.unwrap_or(args.wait) } else { args.wait };
        let Some(f) = d.recv(Duration::from_secs(secs)).await? else {
            let next = match pending.next() {
                Some(spec) => Some(spec),
                None if duel_done => {
                    duel_done = false;
                    after_duel.next()
                }
                None => None,
            };
            match next {
                Some(spec) => {
                    println!(">> {spec}");
                    let spec = spec.replace("{room}", &room);
                    d.send(&encode_request(p.receive, &spec)?).await?;
                    continue;
                }
                None if args.stall > 0 => {
                    let req = encode_request(p.receive, &args.stall_send)?;
                    for _ in 0..args.stall {
                        let _ = tokio::time::timeout(Duration::from_secs(5), d.send(&req)).await;
                    }
                    d.shutdown_write().await?;
                    println!("## stalled (half-closed, not reading) for {}s", args.stall_secs);
                    tokio::time::sleep(Duration::from_secs(args.stall_secs)).await;
                    break;
                }
                None => break,
            }
        };
        let values = match (p.decode)(f.cmd, &f.body)? {
            Ok((crypted_sign, ok)) => {
                if !logged_in {
                    d.send(&(p.login)(ok, crypted_sign)).await?;
                    logged_in = true;
                }
                continue;
            }
            Err(v) => v,
        };
        let def = &p.send[f.cmd as usize];
        if std::env::var_os("PROBE_STAMP").is_some() {
            println!("# {} ms", t0.elapsed().as_millis());
        }
        println!("{}", def.name);
        if let Some(r) = raw_line(&f.body) {
            println!("{r}");
        }
        if matches!(def.name, "sc_create_room_id" | "sc_matching_info" | "sc_matching_info_update" | "sc_match_join_ok" | "sc_quickmatch_join_ok") {
            if let Some(Value::String(b)) = values.first() {
                let s = String::from_utf8_lossy(b);
                if let Some(id) = s.split(',').next().filter(|id| !id.is_empty()) {
                    room = id.to_string();
                }
            }
            if def.name == "sc_match_join_ok" {
                let _ = room_tx.send(room.clone());
            }
        }
        let mut replies = if args.autoplay && args.game.is_none() { auto.react(def.name, &values) } else { Vec::new() };
        if in_duel || def.name.ends_with("_duel_start") {
            chaos(&mut chaos_rng, &mut replies, &auto.hand);
        }
        if def.name == "sc_three_to_three_duel_start" || def.name == "sc_one_to_one_duel_start" {
            in_duel = true;
        }
        if def.name == "sc_one_to_one_duel_finish" || def.name == "sc_three_to_three_duel_finish" {
            duel_done = true;
        }
        if in_duel {
            let fields: Vec<serde_json::Value> = values
                .iter()
                .map(|v| match v {
                    Value::String(b) => serde_json::Value::from(String::from_utf8_lossy(b).into_owned()),
                    Value::Int(i) => serde_json::Value::from(*i as i64),
                    Value::Char(i) => serde_json::Value::from(*i as i64),
                    Value::Boolean(b) => serde_json::Value::from(*b),
                    Value::Nil => serde_json::Value::Null,
                })
                .collect();
            if args.exit_turn > 0 && def.name == "sc_duel_move_card_drop_phase_start" && auto.turn >= args.exit_turn {
                exit_now = true;
            }
            let mut raw = def.id.to_be_bytes().to_vec();
            raw.extend_from_slice(&f.body);
            let hex: String = raw.iter().map(|b| format!("{b:02x}")).collect();
            if def.name == "sc_entrant_discard_event" {
                plan_replies.push(serde_json::json!({"opcode": def.id, "name": def.name, "fields": fields, "bodyHex": hex, "hand": auto.hand_before}));
            } else {
                plan_replies.push(serde_json::json!({"opcode": def.id, "name": def.name, "fields": fields, "bodyHex": hex}));
            }
        }
        for (fd, v) in def.fields.iter().zip(values) {
            let s = match v {
                Value::String(b) => show(&b),
                Value::Int(i) => i.to_string(),
                Value::Char(i) => i.to_string(),
                Value::Boolean(b) => b.to_string(),
                Value::Nil => "nil".to_string(),
            };
            println!("  {} = {}", fd.name, s);
        }
        for spec in replies {
            println!(">> {spec}");
            d.send(&encode_request(p.receive, &spec)?).await?;
            if in_duel {
                let (name, vals) = spec.split_once('=').unwrap_or((&spec, ""));
                if let Some(cd) = p.receive.iter().find(|c| c.name == name) {
                    let fields: Vec<serde_json::Value> = if cd.fields.is_empty() {
                        Vec::new()
                    } else {
                        vals.split(',')
                            .map(|x| match x {
                                "true" => serde_json::Value::from(true),
                                "false" => serde_json::Value::from(false),
                                _ => x.parse::<i64>().map(serde_json::Value::from).unwrap_or_else(|_| serde_json::Value::from(x)),
                            })
                            .collect()
                    };
                    plan_commands.push(serde_json::json!({"turn": auto.turn, "opcode": cd.id, "name": name, "fields": fields}));
                }
            }
        }
    }
    if let Some(f) = &args.plan_out {
        std::fs::write(f, serde_json::to_string(&serde_json::json!({"commands": plan_commands, "replies": plan_replies}))?)?;
    }
    if let Some(t) = game_task {
        t.await??;
    }
    if let Some(t) = watch_task {
        t.await??;
    }
    Ok(())
}
