use crate::wire::{inflate, Value};
use crate::*;
use serde_json::Value as Json;

fn vectors() -> Json {
    serde_json::from_str(include_str!("../../../fixtures/protocol_vectors.json")).unwrap()
}

fn expect(args: &Json) -> Vec<Option<Value>> {
    args.as_array()
        .unwrap()
        .iter()
        .map(|a| match a {
            Json::Null => None,
            Json::Bool(b) => Some(Value::Boolean(*b)),
            Json::Object(o) => Some(Value::String(hex::decode(o["hex"].as_str().unwrap()).unwrap())),
            Json::Number(_) => Some(Value::Int(a.as_i64().unwrap() as u32)),
            _ => unreachable!(),
        })
        .collect()
}

fn normalize(v: Vec<Value>) -> Vec<Option<Value>> {
    // JSON cannot tell chars from ints; compare chars as ints.
    v.into_iter()
        .map(|x| Some(match x {
            Value::Char(c) => Value::Int(c as i64 as u32),
            other => other,
        }))
        .collect()
}

macro_rules! check_service {
    ($name:literal, $m:ident) => {{
        let v = vectors();
        let svc = &v[$name];
        // Server -> client: Ruby bytes decode to the same values and re-encode identically.
        let sends = svc["send"].as_array().unwrap();
        assert_eq!(sends.len(), $m::Response::COUNT, "{} send count", $name);
        for s in sends {
            let id = s["id"].as_u64().unwrap() as u16;
            let payload = hex::decode(s["payload"].as_str().unwrap()).unwrap();
            assert_eq!(u16::from_be_bytes([payload[0], payload[1]]), id);
            let r = $m::Response::decode(id, &payload[2..]).unwrap_or_else(|e| panic!("{} send {id}: {e}", $name));
            assert_eq!(r.id(), id);
            assert_eq!(normalize(r.values()), expect(&s["args"]), "{} send {} {}", $name, id, r.name());
            let ours = r.encode();
            if s["compressed"].as_bool().unwrap() {
                assert_eq!(inflate(&ours[2..]).unwrap(), inflate(&payload[2..]).unwrap(), "{} send {id}", $name);
            }
            // Compressed commands too: the deflate stream is zlib's own, as from Ruby.
            assert_eq!(ours, payload, "{} send {id} {}", $name, r.name());
        }
        // Client -> server: Ruby decoded these bodies to `args`.
        let recvs = svc["receive"].as_array().unwrap();
        assert_eq!(recvs.len(), $m::Request::COUNT, "{} receive count", $name);
        for s in recvs {
            let id = s["id"].as_u64().unwrap() as u16;
            let body = hex::decode(s["body"].as_str().unwrap()).unwrap();
            let want = expect(&s["args"]);
            match $m::Request::decode(id, &body) {
                Ok(r) => {
                    assert_eq!(normalize(r.values()), want, "{} receive {id} {}", $name, r.name());
                    let enc = r.encode();
                    assert_eq!(&enc[2..], &body[..], "{} receive {id}", $name);
                }
                // Ruby hands `nil` to the handler for `int` fields declared with size 1.
                Err(DecodeError::Truncated(_)) => assert!(want.iter().any(|w| w.is_none()), "{} receive {id}", $name),
                Err(e) => panic!("{} receive {id}: {e}", $name),
            }
        }
        assert!(matches!($m::Request::decode(u16::MAX, &[]), Err(DecodeError::UnknownCommand(_))));
    }};
}

#[test]
fn every_command_matches_ruby() {
    check_service!("Auth", auth);
    check_service!("Lobby", lobby);
    check_service!("Chat", chat);
    check_service!("Game", game);
    check_service!("Quest", quest);
    check_service!("Match", r#match);
    check_service!("Data", data);
    check_service!("Watch", watch);
    check_service!("Raid", raid);
    check_service!("RaidChat", raid_chat);
    check_service!("RaidData", raid_data);
    check_service!("RaidRank", raid_rank);
    check_service!("GlobalChat", global_chat);
}

#[test]
fn keep_alive_frame_matches_native_client_probe() {
    // web-client/transport.js buildKeepAliveResponse: u32 len 2, u16 pong, '\n'.
    let frame = encode_server_frame(&auth::send::sc_keep_alive(), &Crypt::none());
    assert_eq!(frame, [0, 0, 0, 2, 0, auth::send::SC_KEEP_ALIVE as u8, b'\n']);
}

#[test]
fn xor_roundtrip_and_split_frames() {
    let crypt = Crypt::from_hex("0a1b2c");
    let req = auth::Request::AuthStart { name: b"playtest".to_vec(), client_pub_key: b"abcdef".to_vec() };
    let frame = encode_client_frame(&req.encode(), &crypt);
    let mut d = ClientFrameDecoder::new();
    // Byte-by-byte delivery still yields one command.
    for (i, b) in frame.iter().enumerate() {
        d.push(&[*b]);
        if i + 1 < frame.len() {
            assert!(d.next(&crypt).is_none());
        }
    }
    let got = d.next(&crypt).unwrap();
    assert_eq!(auth::Request::decode(got.cmd, &got.body).unwrap(), req);
}

#[test]
fn malformed_frame_is_skipped() {
    let crypt = Crypt::none();
    let good = encode_client_frame(&auth::Request::CsKeepAlive.encode(), &crypt);
    let mut bad = good.clone();
    *bad.last_mut().unwrap() = b'x';
    let mut d = ClientFrameDecoder::new();
    d.push(&bad);
    d.push(&good);
    assert_eq!(d.next(&crypt).unwrap().cmd, auth::Request::CsKeepAlive.id());
    assert!(d.next(&crypt).is_none());
}

#[test]
fn pack_hex_matches_ruby() {
    // [s].pack('H*') in Ruby 2.7.
    assert_eq!(frame::pack_hex(b"abc"), vec![0xab, 0xc0]);
    assert_eq!(frame::pack_hex(b"zz"), vec![0x33]);
    assert_eq!(frame::pack_hex(b"G1"), vec![0x01]);
}

#[test]
fn data2command_parses_each_chunk_like_ruby() {
    use crate::frame::data2command;
    let c = Crypt::none();
    // Two commands in one chunk.
    let got = data2command(b"\x00\x02\x00\x05\n\x00\x03\x00\x06x\n", &c);
    assert_eq!(got, vec![Some(Inbound { cmd: 5, body: vec![] }), Some(Inbound { cmd: 6, body: b"x".to_vec() })]);
    // A length one short: the newline check fails and the rest of the chunk is misread, nothing is kept.
    assert_eq!(data2command(b"\x00\x01\x00\x05\n", &c), vec![]);
    // A split command is lost: the first half has no newline, the second half is read as a new frame.
    assert_eq!(data2command(b"\x00\x02\x00", &c), vec![]);
    assert_eq!(data2command(b"\x05\n", &c), vec![]);
    // A one-byte payload gives a nil command number.
    assert_eq!(data2command(b"\x00\x01\x07\n", &c), vec![None]);
    // A zero length skips the rest of the chunk.
    assert_eq!(data2command(b"\x00\x00\x00\x02\x00\x05\n", &c), vec![]);
}

#[test]
fn short_last_field_is_nil_like_ruby_unpack() {
    // data.friend_list(type, offset, count): only the last field can be nil, an
    // earlier short field leaves the next offset past the end (nil.unpack raises).
    let id = data::Request::CsRequestFriendList { r#type: 0, offset: 0, count: 0 }.id();
    let body = [0, 0, 0, 1, 0, 0, 0, 2];
    let (r, nils) = data::Request::decode_nils(id, &body).unwrap();
    assert_eq!(r, data::Request::CsRequestFriendList { r#type: 1, offset: 2, count: 0 });
    assert_eq!(nils, 1 << 2);
    assert_eq!(data::Request::decode_nils(id, &[0, 0, 0, 1, 0, 0, 0, 2, 9]).unwrap().1, 1 << 2);
    assert!(data::Request::decode_nils(id, &body[..7]).is_err());
    assert!(data::Request::decode_nils(id, &body[..4]).is_err());
    assert!(data::Request::decode_nils(id, &body[..3]).is_err());
    assert!(data::Request::decode(id, &body).is_err());
    let full = [0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3];
    assert_eq!(data::Request::decode_nils(id, &full).unwrap().1, 0);
}
