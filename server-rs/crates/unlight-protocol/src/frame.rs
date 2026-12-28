//! Framing and session encryption (`ULServer#send_data`, `#data2command`,
//! `Crypt::XOR`).
//!
//! * client -> server: `u16 len | xor(cmd u16 + body) | '\n'`
//! * server -> client: `u32 len | xor(cmd u16 + body) | '\n'`
//!
//! The XOR key restarts at offset 0 for every message.

/// Session encryption. `None` until negotiation sets the session key.
#[derive(Debug, Clone, Default)]
pub struct Crypt {
    key: Option<Vec<u8>>,
}

impl Crypt {
    pub fn none() -> Self {
        Self { key: None }
    }

    /// `[s_key].pack('H*')`, including Ruby's handling of odd lengths and
    /// non-hex characters.
    pub fn from_hex(s_key: &str) -> Self {
        Self { key: Some(pack_hex(s_key.as_bytes())) }
    }

    /// A key that packed to no bytes (`[nil].pack('H*')`, `['']`): every
    /// `encrypt`/`decrypt` of a non-empty string raises ZeroDivisionError
    /// (`s[i % 0]`).
    pub fn is_empty_key(&self) -> bool {
        self.key.as_ref().is_some_and(|k| k.is_empty())
    }

    pub fn is_on(&self) -> bool {
        self.key.is_some()
    }

    pub fn apply(&self, data: &mut [u8]) {
        if let Some(k) = &self.key {
            if k.is_empty() {
                return;
            }
            for (i, b) in data.iter_mut().enumerate() {
                *b ^= k[i % k.len()];
            }
        }
    }
}

/// Ruby `Array#pack('H*')`.
pub fn pack_hex(s: &[u8]) -> Vec<u8> {
    let nib = |c: u8| -> u8 {
        if c.is_ascii_alphabetic() {
            ((c & 15) + 9) & 15
        } else {
            c & 15
        }
    };
    s.chunks(2)
        .map(|p| (nib(p[0]) << 4) | p.get(1).map_or(0, |&c| nib(c)))
        .collect()
}

/// One decoded client command: command number and its body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Inbound {
    pub cmd: u16,
    pub body: Vec<u8>,
}

/// The prefix of a TCP buffer that can be handed to the legacy batch decoder.
/// TCP may split a header or payload at any byte, including the final newline.
pub fn complete_client_batch_len(data: &[u8]) -> usize {
    let mut complete = 0;
    while data.len() - complete >= 2 {
        let size = u16::from_be_bytes([data[complete], data[complete + 1]]) as usize;
        if size == 0 {
            // Keep the legacy interpretation of a zero-length frame.
            return data.len();
        }
        let end = complete + size + 3;
        if end > data.len() {
            break;
        }
        complete = end;
    }
    complete
}

/// `ULServer#data2command`: the commands of one `receive_data` chunk.
///
/// Every read is parsed on its own (a command split across reads is lost,
/// as in Ruby), and each command is decrypted with the key in force when
/// the chunk arrived, before any of them runs. A length of 0, or a single
/// byte left where a length should be, takes the rest of the chunk. `None`
/// is a command whose payload is one byte long: Ruby gets a nil command
/// number from it.
pub fn data2command(data: &[u8], crypt: &Crypt) -> Vec<Option<Inbound>> {
    let mut out = Vec::new();
    let d_size = data.len();
    let mut i = 0;
    while i < d_size {
        let mut len = if i + 2 <= d_size { u16::from_be_bytes([data[i], data[i + 1]]) as usize } else { 0 };
        if len == 0 {
            len = d_size;
        }
        if data.get(i + len + 2) == Some(&b'\n') {
            let mut d = data[i + 2..i + 2 + len].to_vec();
            crypt.apply(&mut d);
            if d.len() < 2 {
                out.push(None);
            } else {
                let cmd = u16::from_be_bytes([d[0], d[1]]);
                d.drain(..2);
                out.push(Some(Inbound { cmd, body: d }));
            }
        }
        i += len + 3;
    }
    out
}

/// Server-side parser for the client stream.
///
/// Ruby parsed each `receive_data` chunk on its own and dropped commands split
/// across TCP segments. We buffer instead, which accepts everything Ruby
/// accepted plus split frames.
#[derive(Debug, Default)]
pub struct ClientFrameDecoder {
    buf: Vec<u8>,
}

impl ClientFrameDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, data: &[u8]) {
        self.buf.extend_from_slice(data);
    }

    /// Next complete command. Malformed frames (missing `'\n'`) are skipped
    /// like in Ruby.
    pub fn next(&mut self, crypt: &Crypt) -> Option<Inbound> {
        loop {
            if self.buf.len() < 2 {
                return None;
            }
            let len = u16::from_be_bytes([self.buf[0], self.buf[1]]) as usize;
            if len == 0 {
                // Ruby: length 0 means "skip the rest of the chunk".
                self.buf.clear();
                return None;
            }
            if self.buf.len() < len + 3 {
                return None;
            }
            let ok = self.buf[len + 2] == b'\n';
            let mut payload: Vec<u8> = self.buf[2..2 + len].to_vec();
            self.buf.drain(..len + 3);
            if !ok || payload.len() < 2 {
                continue;
            }
            crypt.apply(&mut payload);
            let cmd = u16::from_be_bytes([payload[0], payload[1]]);
            payload.drain(..2);
            return Some(Inbound { cmd, body: payload });
        }
    }
}

/// Frame a server payload (`cmd + body`) for the wire.
pub fn encode_server_frame(payload: &[u8], crypt: &Crypt) -> Vec<u8> {
    let mut out = Vec::with_capacity(payload.len() + 5);
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(payload);
    crypt.apply(&mut out[start..]);
    out.push(b'\n');
    out
}

/// Frame a client payload (`cmd + body`), as the Flash client does.
pub fn encode_client_frame(payload: &[u8], crypt: &Crypt) -> Vec<u8> {
    let mut out = Vec::with_capacity(payload.len() + 3);
    out.extend_from_slice(&(payload.len() as u16).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(payload);
    crypt.apply(&mut out[start..]);
    out.push(b'\n');
    out
}

/// Client-side parser for the server stream (used by tests and tools).
#[derive(Debug, Default)]
pub struct ServerFrameDecoder {
    buf: Vec<u8>,
}

impl ServerFrameDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, data: &[u8]) {
        self.buf.extend_from_slice(data);
    }

    /// Next `(cmd, body)`; `Err` if the terminator is not `'\n'`.
    pub fn next(&mut self, crypt: &Crypt) -> Option<Result<Inbound, Vec<u8>>> {
        if self.buf.len() < 4 {
            return None;
        }
        let len = u32::from_be_bytes([self.buf[0], self.buf[1], self.buf[2], self.buf[3]]) as usize;
        if self.buf.len() < len + 5 {
            return None;
        }
        let raw: Vec<u8> = self.buf.drain(..len + 5).collect();
        if raw[len + 4] != b'\n' || len < 2 {
            return Some(Err(raw));
        }
        let mut payload = raw[4..4 + len].to_vec();
        crypt.apply(&mut payload);
        let cmd = u16::from_be_bytes([payload[0], payload[1]]);
        payload.drain(..2);
        Some(Ok(Inbound { cmd, body: payload }))
    }
}
