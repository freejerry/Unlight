//! Generates one Rust module per original server from `protocol/commands.json`,
//! which `tools/dump_protocol.rb` dumps from the Ruby command tables.
//!
//! For every service we generate:
//! * `Request`  – what the client sends (decode on the server, encode for test clients)
//! * `Response` – what the server sends (decode for test clients)
//! * `send::*`  – one encoder function per server command, mirroring the Ruby
//!   methods that `Command#init_send` defines at runtime.

use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::path::PathBuf;

#[derive(Deserialize)]
struct Field {
    name: String,
    #[serde(rename = "type")]
    ty: String,
    size: u32,
}

#[derive(Deserialize)]
struct Cmd {
    id: u16,
    name: String,
    fields: Vec<Field>,
    #[serde(default)]
    compressed: bool,
}

#[derive(Deserialize)]
struct Service {
    receive: Vec<Cmd>,
    send: Vec<Cmd>,
}

const KEYWORDS: &[&str] = &[
    "as", "break", "const", "continue", "crate", "else", "enum", "extern", "false", "fn", "for",
    "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return",
    "self", "Self", "static", "struct", "super", "trait", "true", "type", "unsafe", "use", "where",
    "while", "async", "await", "dyn", "abstract", "become", "box", "do", "final", "macro",
    "override", "priv", "typeof", "unsized", "virtual", "yield", "try",
];

fn ident(raw: &str) -> String {
    let mut s: String = raw
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c.to_ascii_lowercase() } else { '_' })
        .collect();
    if s.is_empty() || s.starts_with(|c: char| c.is_ascii_digit()) {
        s.insert(0, '_');
    }
    if KEYWORDS.contains(&s.as_str()) {
        s = format!("r#{s}");
    }
    s
}

fn camel(raw: &str) -> String {
    let mut out = String::new();
    let mut up = true;
    for c in raw.chars() {
        if !c.is_ascii_alphanumeric() {
            up = true;
        } else if up {
            out.push(c.to_ascii_uppercase());
            up = false;
        } else {
            out.push(c);
        }
    }
    if out.starts_with(|c: char| c.is_ascii_digit()) {
        out.insert(0, 'C');
    }
    out
}

fn module_name(service: &str) -> String {
    let mut out = String::new();
    for (i, c) in service.chars().enumerate() {
        if c.is_ascii_uppercase() && i > 0 {
            out.push('_');
        }
        out.push(c.to_ascii_lowercase());
    }
    out
}

fn rust_ty(f: &Field) -> &'static str {
    match f.ty.as_str() {
        "String" => "Vec<u8>",
        "int" => "u32",
        "char" => "i8",
        "Boolean" => "bool",
        other => panic!("unknown field type {other}"),
    }
}

fn arg_ty(f: &Field) -> &'static str {
    match f.ty.as_str() {
        "String" => "impl AsRef<[u8]>",
        _ => rust_ty(f),
    }
}

/// Unique field identifiers for one command.
fn field_names(c: &Cmd) -> Vec<String> {
    let mut seen = HashSet::new();
    c.fields
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let mut n = ident(&f.name);
            if !seen.insert(n.clone()) {
                n = format!("{}_{i}", n.trim_start_matches("r#"));
                seen.insert(n.clone());
            }
            n
        })
        .collect()
}

/// Unique variant / function names for a command list.
fn cmd_names(cmds: &[Cmd]) -> Vec<(String, String)> {
    let mut seen = HashSet::new();
    cmds.iter()
        .map(|c| {
            let mut v = camel(&c.name);
            let mut f = ident(&c.name);
            if !seen.insert(v.clone()) {
                v = format!("{v}{}", c.id);
                f = format!("{}_{}", f.trim_start_matches("r#"), c.id);
                seen.insert(v.clone());
            }
            (v, f)
        })
        .collect()
}

fn ty_tag(f: &Field) -> &'static str {
    match f.ty.as_str() {
        "String" => "FieldType::String",
        "int" => "FieldType::Int",
        "char" => "FieldType::Char",
        "Boolean" => "FieldType::Boolean",
        _ => unreachable!(),
    }
}

fn gen_enum(out: &mut String, name: &str, cmds: &[Cmd], side: &str) {
    let names = cmd_names(cmds);
    writeln!(out, "    #[derive(Debug, Clone, PartialEq, Eq)]").unwrap();
    writeln!(out, "    pub enum {name} {{").unwrap();
    for (c, (v, _)) in cmds.iter().zip(&names) {
        if c.fields.is_empty() {
            writeln!(out, "        {v},").unwrap();
        } else {
            let fs = field_names(c);
            let body: Vec<String> =
                c.fields.iter().zip(&fs).map(|(f, n)| format!("{n}: {}", rust_ty(f))).collect();
            writeln!(out, "        {v} {{ {} }},", body.join(", ")).unwrap();
        }
    }
    writeln!(out, "    }}\n").unwrap();

    writeln!(out, "    impl {name} {{").unwrap();
    writeln!(out, "        /// Number of commands in the original table.").unwrap();
    writeln!(out, "        pub const COUNT: usize = {};", cmds.len()).unwrap();

    // id / name
    writeln!(out, "        pub fn id(&self) -> u16 {{\n            match self {{").unwrap();
    for (c, (v, _)) in cmds.iter().zip(&names) {
        let pat = if c.fields.is_empty() { String::new() } else { " { .. }".into() };
        writeln!(out, "                Self::{v}{pat} => {},", c.id).unwrap();
    }
    writeln!(out, "            }}\n        }}").unwrap();
    writeln!(out, "        pub fn name(&self) -> &'static str {{\n            match self {{").unwrap();
    for (c, (v, _)) in cmds.iter().zip(&names) {
        let pat = if c.fields.is_empty() { String::new() } else { " { .. }".into() };
        writeln!(out, "                Self::{v}{pat} => {:?},", c.name).unwrap();
    }
    writeln!(out, "            }}\n        }}").unwrap();

    // decode
    writeln!(
        out,
        "        /// Decode `body` (the payload after the 2-byte command id). A field\n        /// that Ruby's unpack leaves nil is an error here; see `decode_nils`.\n        pub fn decode(cmd: u16, body: &[u8]) -> Result<Self, DecodeError> {{\n            match Self::decode_nils(cmd, body)? {{\n                (v, 0) => Ok(v),\n                _ => Err(DecodeError::Truncated(\"nil field\")),\n            }}\n        }}\n\n        /// Decode like the generated Ruby `*_r` method: also the bit mask of\n        /// int/char fields that were nil (they read as 0).\n        pub fn decode_nils(cmd: u16, body: &[u8]) -> Result<(Self, u32), DecodeError> {{"
    )
    .unwrap();
    writeln!(out, "            #[allow(unused_mut, unused_variables)]").unwrap();
    if side == "send" {
        writeln!(out, "            let inflated;").unwrap();
        writeln!(out, "            let body = if command_compressed(cmd) {{ inflated = inflate(body)?; &inflated[..] }} else {{ body }};").unwrap();
    }
    writeln!(out, "            let mut r = Reader::new(body, Side::{});", if side == "send" { "Send" } else { "Receive" }).unwrap();
    writeln!(out, "            let v: Result<Self, DecodeError> = match cmd {{").unwrap();
    for (c, (v, _)) in cmds.iter().zip(&names) {
        if c.fields.is_empty() {
            writeln!(out, "                {} => Ok(Self::{v}),", c.id).unwrap();
        } else {
            let fs = field_names(c);
            let body: Vec<String> = c
                .fields
                .iter()
                .zip(&fs)
                .map(|(f, n)| {
                    let m = match f.ty.as_str() {
                        "String" => "string",
                        "int" => "int",
                        "char" => "char",
                        "Boolean" => "boolean",
                        _ => unreachable!(),
                    };
                    format!("{n}: r.{m}({}, {:?})?", f.size, f.name)
                })
                .collect();
            writeln!(out, "                {} => Ok(Self::{v} {{ {} }}),", c.id, body.join(", ")).unwrap();
        }
    }
    writeln!(out, "                _ => Err(DecodeError::UnknownCommand(cmd)),").unwrap();
    writeln!(out, "            }};\n            Ok((v?, r.nils))\n        }}").unwrap();

    // encode
    writeln!(
        out,
        "        /// Encode as plaintext payload (command id + body), in the format this side sends.\n        pub fn encode(&self) -> Vec<u8> {{"
    )
    .unwrap();
    writeln!(out, "            match self {{").unwrap();
    for (c, (v, _)) in cmds.iter().zip(&names) {
        let fs = field_names(c);
        let pat = if c.fields.is_empty() {
            String::new()
        } else {
            format!(" {{ {} }}", fs.join(", "))
        };
        let mut s = format!(
            "                Self::{v}{pat} => {{ let mut w = Writer::new({}, Side::{}, {}); ",
            c.id,
            if side == "send" { "Send" } else { "Receive" },
            c.compressed
        );
        for (f, n) in c.fields.iter().zip(&fs) {
            match f.ty.as_str() {
                "String" => write!(s, "w.string({}, {n}); ", f.size).unwrap(),
                "int" => write!(s, "w.int({}, *{n}); ", f.size).unwrap(),
                "char" => write!(s, "w.char({}, *{n}); ", f.size).unwrap(),
                "Boolean" => write!(s, "w.boolean({}, *{n}); ", f.size).unwrap(),
                _ => unreachable!(),
            }
        }
        s.push_str("w.finish() }");
        writeln!(out, "{s}").unwrap();
    }
    writeln!(out, "            }}\n        }}").unwrap();
    // values
    writeln!(out, "        /// Field values in table order.\n        pub fn values(&self) -> Vec<Value> {{\n            match self {{").unwrap();
    for (c, (v, _)) in cmds.iter().zip(&names) {
        let fs = field_names(c);
        if c.fields.is_empty() {
            writeln!(out, "                Self::{v} => vec![],").unwrap();
        } else {
            let vals: Vec<String> = c.fields.iter().zip(&fs).map(|(f, n)| match f.ty.as_str() {
                "String" => format!("Value::String({n}.clone())"),
                "int" => format!("Value::Int(*{n})"),
                "char" => format!("Value::Char(*{n})"),
                _ => format!("Value::Boolean(*{n})"),
            }).collect();
            writeln!(out, "                Self::{v} {{ {} }} => vec![{}],", fs.join(", "), vals.join(", ")).unwrap();
        }
    }
    writeln!(out, "            }}\n        }}").unwrap();
    writeln!(out, "    }}\n").unwrap();

    // schema table
    let table = if side == "send" { "SEND_TABLE" } else { "RECEIVE_TABLE" };
    writeln!(out, "    pub static {table}: &[CommandDef] = &[").unwrap();
    for c in cmds {
        let fs: Vec<String> = c
            .fields
            .iter()
            .map(|f| format!("FieldDef {{ name: {:?}, ty: {}, size: {} }}", f.name, ty_tag(f), f.size))
            .collect();
        writeln!(
            out,
            "        CommandDef {{ id: {}, name: {:?}, compressed: {}, fields: &[{}] }},",
            c.id,
            c.name,
            c.compressed,
            fs.join(", ")
        )
        .unwrap();
    }
    writeln!(out, "    ];\n").unwrap();
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let json = manifest.join("../../protocol/commands.json");
    println!("cargo:rerun-if-changed={}", json.display());
    let services: BTreeMap<String, Service> =
        serde_json::from_str(&std::fs::read_to_string(&json).expect("read commands.json"))
            .expect("parse commands.json");

    let mut out = String::from("// @generated by build.rs from protocol/commands.json. Do not edit.\n\n");
    for (svc, s) in &services {
        let m = ident(&module_name(svc));
        writeln!(out, "/// `{svc}` server (`app/server/src/protocol/command/{}command.rb`).", svc.to_lowercase()).unwrap();
        writeln!(out, "#[allow(clippy::all, non_snake_case, unused_imports, unused_mut)]\npub mod {m} {{").unwrap();
        writeln!(out, "    use crate::wire::*;\n").unwrap();
        writeln!(out, "    pub const SERVICE: &str = {svc:?};\n").unwrap();
        gen_enum(&mut out, "Request", &s.receive, "receive");
        gen_enum(&mut out, "Response", &s.send, "send");

        let compressed: Vec<String> = s.send.iter().filter(|c| c.compressed).map(|c| c.id.to_string()).collect();
        writeln!(
            out,
            "    fn command_compressed(cmd: u16) -> bool {{ {} }}\n",
            if compressed.is_empty() { "let _ = cmd; false".to_string() } else { format!("matches!(cmd, {})", compressed.join(" | ")) }
        )
        .unwrap();

        // send helpers
        writeln!(out, "    /// Server-to-client encoders, one per Ruby send method.\n    pub mod send {{\n        use crate::wire::*;").unwrap();
        let names = cmd_names(&s.send);
        for (c, (_, fname)) in s.send.iter().zip(&names) {
            let fs = field_names(c);
            let konst = fname.trim_start_matches("r#").to_ascii_uppercase();
            writeln!(out, "        pub const {konst}: u16 = {};", c.id).unwrap();
            let args: Vec<String> = c.fields.iter().zip(&fs).map(|(f, n)| format!("{n}: {}", arg_ty(f))).collect();
            let mut body = format!("let mut w = Writer::new({}, Side::Send, {}); ", c.id, c.compressed);
            for (f, n) in c.fields.iter().zip(&fs) {
                match f.ty.as_str() {
                    "String" => write!(body, "w.string({}, {n}.as_ref()); ", f.size).unwrap(),
                    "int" => write!(body, "w.int({}, {n}); ", f.size).unwrap(),
                    "char" => write!(body, "w.char({}, {n}); ", f.size).unwrap(),
                    "Boolean" => write!(body, "w.boolean({}, {n}); ", f.size).unwrap(),
                    _ => unreachable!(),
                }
            }
            body.push_str("w.finish()");
            writeln!(out, "        pub fn {fname}({}) -> Vec<u8> {{ {body} }}", args.join(", ")).unwrap();
        }
        writeln!(out, "    }}\n}}\n").unwrap();
    }

    let dest = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("generated.rs");
    std::fs::write(dest, out).unwrap();
}
