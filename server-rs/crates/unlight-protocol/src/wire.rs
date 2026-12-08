//! Field-level encoding shared by every generated command.
//!
//! The original `Command` class (app/server/src/protocol/command/command.rb)
//! generates Ruby code at runtime. The two directions are not symmetric:
//!
//! | direction        | variable-size prefix | `int` with size 0 |
//! |------------------|----------------------|-------------------|
//! | client -> server | `u16` big endian     | `u16` prefix      |
//! | server -> client | `u32` big endian     | no prefix         |
//!
//! Server-side `int` fields are always packed with `N` (4 bytes), whatever
//! size the table declares. Compressed server commands deflate everything
//! after the 2-byte command id.

use std::fmt;
use std::io::{Read, Write};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    /// Client -> server (Ruby `RECEIVE_COMMANDS`).
    Receive,
    /// Server -> client (Ruby `SEND_COMMANDS`).
    Send,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FieldType {
    String,
    Int,
    Char,
    Boolean,
}

#[derive(Debug, Clone, Copy)]
pub struct FieldDef {
    pub name: &'static str,
    pub ty: FieldType,
    pub size: u32,
}

#[derive(Debug, Clone, Copy)]
pub struct CommandDef {
    pub id: u16,
    pub name: &'static str,
    pub compressed: bool,
    pub fields: &'static [FieldDef],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DecodeError {
    UnknownCommand(u16),
    /// A field ran past the end of the payload. Ruby would raise inside the
    /// generated method; the command is logged and dropped.
    Truncated(&'static str),
    Inflate(String),
}

impl fmt::Display for DecodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DecodeError::UnknownCommand(c) => write!(f, "unknown command {c}"),
            DecodeError::Truncated(n) => write!(f, "field `{n}` is truncated"),
            DecodeError::Inflate(e) => write!(f, "inflate failed: {e}"),
        }
    }
}

impl std::error::Error for DecodeError {}

pub struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
    side: Side,
    idx: u32,
    /// Bit `i` set: received field `i` was Ruby nil (an int or char whose
    /// slice was short); its value reads as 0.
    pub nils: u32,
}

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8], side: Side) -> Self {
        Self { data, pos: 0, side, idx: 0, nils: 0 }
    }

    /// Ruby `data[pos, len]`: nil past the end, otherwise possibly shorter.
    fn slice(&mut self, len: usize, name: &'static str) -> Result<&'a [u8], DecodeError> {
        if self.pos > self.data.len() {
            return Err(DecodeError::Truncated(name));
        }
        let end = (self.pos + len).min(self.data.len());
        let s = &self.data[self.pos..end];
        self.pos += len;
        Ok(s)
    }

    fn field(&mut self, size: u32, ty: FieldType, name: &'static str) -> Result<&'a [u8], DecodeError> {
        if size != 0 {
            return self.slice(size as usize, name);
        }
        match (self.side, ty) {
            (Side::Receive, _) => {
                let p = self.slice(2, name)?;
                if p.len() < 2 {
                    return Err(DecodeError::Truncated(name));
                }
                let len = u16::from_be_bytes([p[0], p[1]]) as usize;
                self.slice(len, name)
            }
            (Side::Send, FieldType::Int) => self.slice(4, name),
            (Side::Send, _) => {
                let p = self.slice(4, name)?;
                if p.len() < 4 {
                    return Err(DecodeError::Truncated(name));
                }
                let len = u32::from_be_bytes([p[0], p[1], p[2], p[3]]) as usize;
                self.slice(len, name)
            }
        }
    }

    fn next_idx(&mut self) -> u32 {
        self.idx += 1;
        self.idx - 1
    }

    pub fn string(&mut self, size: u32, name: &'static str) -> Result<Vec<u8>, DecodeError> {
        self.next_idx();
        Ok(self.field(size, FieldType::String, name)?.to_vec())
    }

    pub fn int(&mut self, size: u32, name: &'static str) -> Result<u32, DecodeError> {
        // Server side always packs 4 bytes even when the table says 1.
        let i = self.next_idx();
        let size = if self.side == Side::Send { 4 } else { size };
        let b = self.field(size, FieldType::Int, name)?;
        if b.len() < 4 {
            // Ruby: `unpack('N')[0]` is nil.
            if self.side == Side::Receive {
                self.nils |= 1 << i;
                return Ok(0);
            }
            return Err(DecodeError::Truncated(name));
        }
        Ok(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn char(&mut self, size: u32, name: &'static str) -> Result<i8, DecodeError> {
        let i = self.next_idx();
        let b = self.field(size, FieldType::Char, name)?;
        match b.first() {
            Some(&v) => Ok(v as i8),
            // Ruby: `unpack('c')[0]` is nil.
            None if self.side == Side::Receive => {
                self.nils |= 1 << i;
                Ok(0)
            }
            None => Err(DecodeError::Truncated(name)),
        }
    }

    pub fn boolean(&mut self, size: u32, name: &'static str) -> Result<bool, DecodeError> {
        self.next_idx();
        let b = self.field(size, FieldType::Boolean, name)?;
        // Ruby: `unpack('C')[0]==0 ? false : true` (nil counts as true).
        Ok(b.first().is_none_or(|&v| v != 0))
    }
}

pub struct Writer {
    head: Vec<u8>,
    body: Vec<u8>,
    side: Side,
    compressed: bool,
}

impl Writer {
    pub fn new(cmd: u16, side: Side, compressed: bool) -> Self {
        Self { head: cmd.to_be_bytes().to_vec(), body: Vec::new(), side, compressed }
    }

    fn prefix(&mut self, len: usize) {
        match self.side {
            Side::Receive => self.body.extend_from_slice(&(len as u16).to_be_bytes()),
            Side::Send => self.body.extend_from_slice(&(len as u32).to_be_bytes()),
        }
    }

    pub fn string(&mut self, size: u32, v: &[u8]) {
        // Strings the server sends go out as the original bytes (`crate::rawstr`).
        let d = if self.side == Side::Send { crate::rawstr::decode(v) } else { std::borrow::Cow::Borrowed(v) };
        let v: &[u8] = &d;
        if size == 0 {
            self.prefix(v.len());
        }
        self.body.extend_from_slice(v);
    }

    pub fn int(&mut self, size: u32, v: u32) {
        if size == 0 && self.side == Side::Receive {
            self.prefix(4);
        }
        self.body.extend_from_slice(&v.to_be_bytes());
    }

    pub fn char(&mut self, size: u32, v: i8) {
        if size == 0 {
            self.prefix(1);
        }
        self.body.push(v as u8);
    }

    pub fn boolean(&mut self, size: u32, v: bool) {
        self.byte(size, v as u8);
    }

    pub fn byte(&mut self, size: u32, v: u8) {
        if size == 0 {
            self.prefix(1);
        }
        self.body.push(v);
    }

    pub fn finish(mut self) -> Vec<u8> {
        if self.compressed {
            // Ruby: Zlib::Deflate.deflate(data2) (default level).
            let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            e.write_all(&self.body).expect("deflate into Vec");
            self.body = e.finish().expect("deflate into Vec");
        }
        self.head.extend_from_slice(&self.body);
        self.head
    }
}

pub fn inflate(data: &[u8]) -> Result<Vec<u8>, DecodeError> {
    let mut out = Vec::new();
    flate2::read::ZlibDecoder::new(data)
        .read_to_end(&mut out)
        .map_err(|e| DecodeError::Inflate(e.to_string()))?;
    Ok(out)
}

/// A decoded field value, for logging and generic tooling.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    String(Vec<u8>),
    Int(u32),
    Char(i8),
    Boolean(bool),
    /// A Ruby nil passed to a send method (only a Boolean field takes it: `nil.to_i`).
    Nil,
}

/// Encodes the server command `name` of `table` (a service's `SEND_TABLE`)
/// from loosely typed values, for code shared by several servers whose
/// command numbers differ (the duel controller of Game, Quest and Raid).
/// Ints take the low 32 bits (Ruby `pack('N')`), chars the low 8.
pub fn encode_named(table: &[CommandDef], name: &str, vals: &[Value]) -> Option<Vec<u8>> {
    let c = table.iter().find(|c| c.name == name)?;
    assert_eq!(c.fields.len(), vals.len(), "{name}: wrong field count");
    let mut w = Writer::new(c.id, Side::Send, c.compressed);
    for (f, v) in c.fields.iter().zip(vals) {
        match (f.ty, v) {
            (FieldType::String, Value::String(s)) => w.string(f.size, s),
            (FieldType::Int, Value::Int(i)) => w.int(f.size, *i),
            (FieldType::Char, Value::Char(i)) => w.char(f.size, *i),
            (FieldType::Char, Value::Int(i)) => w.char(f.size, *i as i8),
            (FieldType::Boolean, Value::Boolean(b)) => w.boolean(f.size, *b),
            // `[v.to_i].pack('C')`: the low byte of an Integer, nil is 0.
            (FieldType::Boolean, Value::Int(i)) => w.byte(f.size, *i as u8),
            (FieldType::Boolean, Value::Nil) => w.boolean(f.size, false),
            (t, v) => panic!("{name}.{}: {t:?} from {v:?}", f.name),
        }
    }
    Some(w.finish())
}
