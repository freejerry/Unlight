//! Wire protocol of the original Unlight servers.
//!
//! Command tables are generated at build time from `protocol/commands.json`,
//! which `tools/dump_protocol.rb` dumps from the Ruby sources, so command
//! numbers and field layouts cannot drift from the original.

pub mod frame;
pub mod rawstr;
pub mod wire;

include!(concat!(env!("OUT_DIR"), "/generated.rs"));

pub use frame::{data2command, encode_client_frame, encode_server_frame, ClientFrameDecoder, Crypt, Inbound, ServerFrameDecoder};
pub use wire::DecodeError;

#[cfg(test)]
mod tests;
