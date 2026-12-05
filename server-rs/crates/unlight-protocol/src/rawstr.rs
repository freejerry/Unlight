//! Ruby strings from the wire are byte strings (ASCII-8BIT) and may hold invalid UTF-8; Sequel
//! stores those bytes as SQLite text and the send methods write them back unchanged. Rust keeps
//! such a string in a `String` by mapping each byte that is not part of valid UTF-8 to the
//! private-use character U+10FF00 + byte. Valid characters in U+10FF00..=U+10FFFF are mapped byte
//! by byte too, so `decode(encode(b)) == b` for any bytes. `Writer::string` decodes every string
//! the server sends, and the database layer decodes before it stores client text.

const BASE: u32 = 0x10FF00;

fn push_byte(out: &mut String, b: u8) {
    out.push(char::from_u32(BASE + b as u32).unwrap());
}

/// Raw bytes to a `String` (valid UTF-8 kept as is).
pub fn encode(b: &[u8]) -> String {
    let mut out = String::with_capacity(b.len());
    for chunk in b.utf8_chunks() {
        for c in chunk.valid().chars() {
            if c as u32 >= BASE {
                let mut buf = [0u8; 4];
                for &x in c.encode_utf8(&mut buf).as_bytes() {
                    push_byte(&mut out, x);
                }
            } else {
                out.push(c);
            }
        }
        for &x in chunk.invalid() {
            push_byte(&mut out, x);
        }
    }
    out
}

/// True when the bytes hold a mapped character (F4 8F BC..BF xx).
fn has_mapped(b: &[u8]) -> bool {
    b.windows(4).any(|w| w[0] == 0xF4 && w[1] == 0x8F && (0xBC..=0xBF).contains(&w[2]))
}

/// The original bytes of an `encode`d string (borrowed when nothing was mapped).
pub fn decode(b: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    if !has_mapped(b) {
        return std::borrow::Cow::Borrowed(b);
    }
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if i + 3 < b.len() && b[i] == 0xF4 && b[i + 1] == 0x8F && (0xBC..=0xBF).contains(&b[i + 2]) && (0x80..=0xBF).contains(&b[i + 3]) {
            out.push((((b[i + 2] & 0x03) as u8) << 6) | (b[i + 3] & 0x3F));
            i += 4;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    std::borrow::Cow::Owned(out)
}

#[cfg(test)]
mod t {
    #[test]
    fn round_trip() {
        for b in [&b"abc"[..], b"\xff\xfe", b"<b>\xc3_:|\xe5\x90\x8d", b"\xf4\x8f\xbf\xbf\xf4\x8f\xbc\x80x", b"\xf0\x9f\x98\x80\xc3", b""] {
            let s = super::encode(b);
            assert_eq!(&*super::decode(s.as_bytes()), b);
        }
        assert_eq!(super::encode("名前".as_bytes()), "名前");
    }
}
