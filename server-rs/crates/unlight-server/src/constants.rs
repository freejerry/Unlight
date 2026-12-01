//! Values from `app/server/src/constants/*.rb` used by the ported services.

// Player#state (constants.rb)
pub const ST_LOGOUT: i64 = 0b0000;
pub const ST_LOGIN: i64 = 0b0001;
pub const ST_AUTH: i64 = 0b0010;

// Registration result bits (RG_NG)
pub const RG_NG_NONE: u32 = 0b0000;
pub const RG_NG_NAME: u32 = 0b0001;
pub const RG_NG_EMAIL: u32 = 0b0010;
pub const RG_NG_SALT: u32 = 0b0100;

// Player#penalty
pub const PN_NONE: i64 = 0;
pub const PN_WARN: i64 = 1;
pub const PN_PASS_FAIL: i64 = 2;
pub const PN_LOCK: i64 = 128;
pub const PN_SAME_IP: i64 = 256;
pub const PN_COMEBACK: i64 = 16384;

// common_constants.rb error codes
pub const ERROR_DOUBLE_LOGIN: u32 = 7;
pub const ERROR_LOCK_ACOUNT: u32 = 8;

// locale_constants.rb_sb
/// 0 disables the online user limit.
pub const SERVER_USER_LIMIT: usize = 0;

// ULServer
pub const COMMAND_ERROR_MAX: u32 = 3;

/// Original default TCP ports (bin/* and tools/legacy-server/run.py).
pub mod ports {
    pub const AUTH: u16 = 12001;
    pub const LOBBY: u16 = 12002;
    pub const DATA: u16 = 12003;
    pub const GAME: u16 = 12004;
    pub const QUEST: u16 = 12005;
    pub const CHAT: u16 = 12010;
    pub const MATCH: u16 = 12016;
    pub const GLOBAL_CHAT: u16 = 12020;
    pub const RAID: u16 = 12050;
    pub const RAID_RANK: u16 = 12070;
    pub const WATCH: u16 = 12080;
    pub const RAID_CHAT: u16 = 12090;
    pub const RAID_DATA: u16 = 12100;
}
