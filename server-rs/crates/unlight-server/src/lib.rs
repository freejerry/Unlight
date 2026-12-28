//! Rust rewrite of the original Unlight servers (`app/server`).
//!
//! Every service listens on the original TCP port and speaks the original
//! wire protocol, so the Flash client, the Ruffle build and the native web
//! client keep working unchanged. Persistence uses the original SQLite schema.

pub mod client;
pub mod constants;
pub mod db;
pub mod duel_ctrl;
pub mod net;
pub mod rule;
pub mod scripts;
pub mod services;
pub mod session;
pub mod ticks;
pub mod rtime;
pub mod time;
pub mod web_session;
