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
use unlight_protocol::{auth, data, lobby, quest, Crypt};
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
    /// `command=v1,v2,...` sent after login, in order.
    #[arg(long)]
    send: Vec<String>,
    /// The `--data` address is a Lobby server.
    #[arg(long)]
    lobby: bool,
    /// The `--data` address is a Quest server.
    #[arg(long)]
    quest: bool,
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

    let p = if args.quest { &QUEST } else if args.lobby { &LOBBY } else { &DATA };
    let mut d = Client::connect(&args.data).await?;
    d.send(&(p.negotiation)(uid)).await?;
    d.crypt = Crypt::from_hex(&strong);
    let mut logged_in = false;
    let mut pending = args.send.iter();
    loop {
        let Some(f) = d.recv(Duration::from_secs(args.wait)).await? else {
            match pending.next() {
                Some(spec) => {
                    println!(">> {spec}");
                    d.send(&encode_request(p.receive, spec)?).await?;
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
        for (fd, v) in def.fields.iter().zip(values) {
            let s = match v {
                Value::String(b) => show(&b),
                Value::Int(i) => i.to_string(),
                Value::Char(i) => i.to_string(),
                Value::Boolean(b) => b.to_string(),
            };
            println!("  {} = {}", fd.name, s);
        }
    }
    Ok(())
}
