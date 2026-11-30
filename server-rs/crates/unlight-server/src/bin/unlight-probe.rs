//! Log in to a running Auth + Data pair (Rust or original Ruby) and print
//! every Data reply, for comparing implementations.
//!
//! unlight-probe --auth 127.0.0.1:13001 --data 127.0.0.1:13003 --user NAME --pass PASS \
//!     [--send cs_request_friend_list=1,0,10 ...]
//!
//! Each `--send` names a Data command and its field values separated by
//! commas; it is sent after the login replies and its replies are printed
//! under a `>> name` line.

use std::time::Duration;

use clap::Parser;
use unlight_protocol::{auth, data, Crypt};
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
}

/// Encode a Data command from its name and comma-separated field values.
fn encode_request(spec: &str) -> anyhow::Result<Vec<u8>> {
    use unlight_protocol::wire::{FieldType, Side, Writer};
    let (name, vals) = spec.split_once('=').unwrap_or((spec, ""));
    let def = data::RECEIVE_TABLE
        .iter()
        .find(|d| d.name == name)
        .ok_or_else(|| anyhow::anyhow!("unknown Data command {name}"))?;
    let vals: Vec<&str> = if vals.is_empty() { Vec::new() } else { vals.split(',').collect() };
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

    let mut d = Client::connect(&args.data).await?;
    d.send(&data::Request::Negotiation { uid }.encode()).await?;
    d.crypt = Crypt::from_hex(&strong);
    let mut logged_in = false;
    let mut pending = args.send.iter();
    loop {
        let Some(f) = d.recv(Duration::from_secs(args.wait)).await? else {
            match pending.next() {
                Some(spec) => {
                    println!(">> {spec}");
                    d.send(&encode_request(spec)?).await?;
                    continue;
                }
                None => break,
            }
        };
        let r = data::Response::decode(f.cmd, &f.body)?;
        if let data::Response::NegoCert { crypted_sign, ok } = &r {
            if !logged_in {
                d.send(&data::Request::Login { ok: ok.clone(), crypted_sign: crypted_sign.clone() }.encode()).await?;
                logged_in = true;
            }
            continue;
        }
        let def = &data::SEND_TABLE[f.cmd as usize];
        println!("{}", def.name);
        for (fd, v) in def.fields.iter().zip(r.values()) {
            let s = match v {
                unlight_protocol::wire::Value::String(b) => show(&b),
                unlight_protocol::wire::Value::Int(i) => i.to_string(),
                unlight_protocol::wire::Value::Char(i) => i.to_string(),
                unlight_protocol::wire::Value::Boolean(b) => b.to_string(),
            };
            println!("  {} = {}", fd.name, s);
        }
    }
    Ok(())
}
