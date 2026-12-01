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
use unlight_protocol::{auth, data, game, lobby, quest, r#match, Crypt};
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
    /// The `--data` address is a Lobby server.
    #[arg(long)]
    lobby: bool,
    /// The `--data` address is a Quest server.
    #[arg(long)]
    quest: bool,
    /// The `--data` address is a Match server; `{room}` in a `--send` is the last room id seen.
    #[arg(long)]
    matching: bool,
    /// Play Quest duels and the reward game automatically (fixed policy, for comparisons).
    #[arg(long)]
    autoplay: bool,
    /// With `--matching`: also log in to this Game server; the room id of
    /// `sc_match_join_ok` is sent there as `cs_match_start`. Game replies go
    /// to `--game-out` (autoplayed with `--autoplay`).
    #[arg(long)]
    game: Option<String>,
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
}

impl AutoPlay {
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
                vec!["cs_start_ok".into()]
            }
            "sc_duel_refill_phase" | "sc_duel_refill_event_phase" => {
                let dir = Self::int_at(v, 1);
                for (k, id) in Self::ids(&Self::str_at(v, 0)).into_iter().enumerate() {
                    self.hand.push((id, dir & (1 << k) != 0));
                }
                vec![]
            }
            "sc_duel_move_card_drop_phase_start" => vec!["cs_init_done=;".into()],
            "sc_duel_attack_card_drop_phase_start" | "sc_duel_deffence_card_drop_phase_start" => {
                let (add, done) = if name.contains("attack") {
                    ("cs_attack_card_add", "cs_attack_done=;")
                } else {
                    ("cs_deffence_card_add", "cs_deffence_done=;")
                };
                if !b(0) {
                    return vec![];
                }
                let mut out: Vec<String> =
                    self.hand.iter().enumerate().map(|(k, (id, up))| format!("{add}={id},{k},{up}")).collect();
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
                if self.dice == 1 { vec!["cs_retry_reward".into()] } else { vec!["cs_result_up".into()] }
            }
            "sc_high_low_result" => {
                if b(0) {
                    self.wins += 1;
                    if self.wins >= 2 { vec!["cs_result_cancel".into()] } else { vec!["cs_result_up".into()] }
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

fn fmt_values(def: &CommandDef, values: Vec<Value>) -> String {
    let mut out = format!("{}\n", def.name);
    for (fd, v) in def.fields.iter().zip(values) {
        let s = match v {
            Value::String(b) => show(&b),
            Value::Int(i) => i.to_string(),
            Value::Char(i) => i.to_string(),
            Value::Boolean(b) => b.to_string(),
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
) -> anyhow::Result<()> {
    use std::io::Write;
    let mut f = std::fs::File::create(&out)?;
    let p = &GAME;
    let mut g = Client::connect(&addr).await?;
    g.send(&(p.negotiation)(uid)).await?;
    g.crypt = Crypt::from_hex(&strong);
    let mut logged_in = false;
    let mut auto = AutoPlay { lose_send: lose_send.clone(), ..Default::default() };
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
        if let Ok(room) = rooms.try_recv() {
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
            started = logged_in;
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
        let replies = if autoplay && !quit { auto.react(def.name, &values) } else { Vec::new() };
        write!(f, "{}", fmt_values(def, values))?;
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
fn encode_request(table: &[CommandDef], spec: &str) -> anyhow::Result<Vec<u8>> {
    use unlight_protocol::wire::{FieldType, Side, Writer};
    let (name, vals) = spec.split_once('=').unwrap_or((spec, ""));
    let def = table
        .iter()
        .find(|d| d.name == name)
        .ok_or_else(|| anyhow::anyhow!("unknown command {name}"))?;
    // Values are split on `;` when there is one (for strings holding commas), else on `,`.
    let sep = if vals.contains(';') { ';' } else { ',' };
    let vals: Vec<&str> = match def.fields.len() {
        0 => Vec::new(),
        1 => vec![vals],
        _ => vals.split(sep).collect(),
    };
    anyhow::ensure!(vals.len() == def.fields.len(), "{name} takes {} values", def.fields.len());
    let mut w = Writer::new(def.id, Side::Receive, false);
    for (f, v) in def.fields.iter().zip(vals) {
        match f.ty {
            FieldType::String => w.string(f.size, v.as_bytes()),
            FieldType::Int => w.int(f.size, v.parse::<i64>()? as u32),
            FieldType::Char => w.char(f.size, v.parse()?),
            FieldType::Boolean => w.boolean(f.size, v == "true"),
        }
    }
    Ok(w.finish())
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
    let a = srp.rand_hex();
    let a_pub = srp.client_public_key(&a);
    c.send(&auth::Request::AuthStart { name: args.user.clone().into_bytes(), client_pub_key: a_pub.clone().into_bytes() }.encode())
        .await?;
    let f = c.recv(t).await?.ok_or_else(|| anyhow::anyhow!("no auth reply"))?;
    let auth::Response::AuthReturn { salt, server_pub_key } = auth::Response::decode(f.cmd, &f.body)? else {
        anyhow::bail!("auth_start refused: {}", f.cmd)
    };
    let (salt, b_pub) = (String::from_utf8(salt)?, String::from_utf8(server_pub_key)?);
    let x = srp.private_key(&args.user, &args.pass, &salt);
    let strong = srp.strong_key(&srp.client_session_key(&b_pub, &x, &a, &a_pub));
    let m = srp.matcher(&a_pub, &b_pub, args.user.as_bytes(), &salt, &strong);
    c.send(&auth::Request::AuthGetMatcher { matcher: m.into_bytes() }.encode()).await?;
    let f = c.recv(t).await?.ok_or_else(|| anyhow::anyhow!("no cert"))?;
    let auth::Response::AuthCert { uid, .. } = auth::Response::decode(f.cmd, &f.body)? else {
        anyhow::bail!("login failed: {}", f.cmd)
    };

    let (room_tx, room_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let game_task = args.game.clone().map(|addr| {
        tokio::spawn(game_conn(addr, uid, strong.clone(), args.game_out.clone(), args.game_wait, args.autoplay, args.game_quit_turn, args.lose_send.clone(), room_rx))
    });
    let p = if args.matching { &MATCH } else if args.quest { &QUEST } else if args.lobby { &LOBBY } else { &DATA };
    let mut d = Client::connect(&args.data).await?;
    d.send(&(p.negotiation)(uid)).await?;
    d.crypt = Crypt::from_hex(&strong);
    let mut logged_in = false;
    let mut pending = args.send.iter().peekable();
    let mut auto = AutoPlay { lose_send: if args.game.is_none() { args.lose_send.clone() } else { None }, ..Default::default() };
    let mut room = String::new();
    loop {
        let secs = if pending.peek().is_some() { args.pace.unwrap_or(args.wait) } else { args.wait };
        let Some(f) = d.recv(Duration::from_secs(secs)).await? else {
            match pending.next() {
                Some(spec) => {
                    println!(">> {spec}");
                    let spec = spec.replace("{room}", &room);
                    d.send(&encode_request(p.receive, &spec)?).await?;
                    continue;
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
        println!("{}", def.name);
        if matches!(def.name, "sc_create_room_id" | "sc_matching_info_update" | "sc_match_join_ok" | "sc_quickmatch_join_ok") {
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
        let replies = if args.autoplay && args.game.is_none() { auto.react(def.name, &values) } else { Vec::new() };
        for (fd, v) in def.fields.iter().zip(values) {
            let s = match v {
                Value::String(b) => show(&b),
                Value::Int(i) => i.to_string(),
                Value::Char(i) => i.to_string(),
                Value::Boolean(b) => b.to_string(),
            };
            println!("  {} = {}", fd.name, s);
        }
        for spec in replies {
            println!(">> {spec}");
            d.send(&encode_request(p.receive, &spec)?).await?;
        }
    }
    if let Some(t) = game_task {
        t.await??;
    }
    Ok(())
}
