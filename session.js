import { socketUrl } from './deploy.js';
import { createAuthExchange, createRegistrationVerifier } from './srp.js';
import { applySessionKey, createFrameParser, encodeCommand, readReply, signedByte } from './wire.js';
import { DATA_RANK_INFO_REQUEST, DATA_RANK_LIST_REQUEST, DATA_RANK_REPLY, DATA_RANK_LIST_REPLIES, RANKING_LIST, RANK_TYPE_TV,
  createRankingData, readRank, readRankingList } from './lobby-ranking.js';
import { createAchievementRecords, readAchievementRows, readAchievementVectorFields } from './achievement-data.js';
import {
  FRIEND_PAGE_SIZE, FRIEND_WRITES, readFriendAvatarReply, readFriendPageReply, readFriendSearchReply, readFriendWriteReply,
} from './friend-data.js';
import { createFriendSearchOrder } from './friend-search-order.js';
import { availableLibraryStory, loadLibraryCatalog, readLibraryStoryReply } from './library-data.js';
import {
  CHAT_AUDIENCE_REPLY, CHAT_BROADCAST_REPLY, CHAT_CHANNEL_REPLY, CHAT_DUEL_REPLY, MATCH_PEERS, localMatchChannels, readMatchChannelsReply,
  readMatchChannelOffset, readMatchChatMessage, readMatchChatWelcome,
  readMatchRoomFriends, readMatchRoomId, readMatchRoomsReply, readMatchRoomUpdate,
} from './match-data.js';
import { observeMatchDuelOpening } from './match-duel-data.js';
import {
  WATCH_CANCEL_REPLY, WATCH_CANCEL_REQUEST, WATCH_COMMAND_GET_START_REQUEST, WATCH_DUEL_START_REPLY, WATCH_ERROR_REPLY,
  WATCH_FINISH_EVENT_REPLY, WATCH_FINISH_REQUEST, WATCH_MESSAGE_REPLY, WATCH_MESSAGE_STR_DATA_REPLY, WATCH_ROOM_OUT_REPLY,
  WATCH_SESSION_REPLY, WATCH_START_REQUEST, adaptWatchReply, gameReplyForWatch, isWatchCharaCardChange, readWatchFinish,
  readWatchSession, readWatchStart, watchReplyForGame, WATCH_CHARA_BUFF_REPLY, WATCH_RESET_DECK_REPLY,
  WATCH_INITIATIVE_DISTANCE_REPLY, readWatchCharaBuff, readWatchDeckReset, readWatchInitiative,
} from './match-watch-data.js';
import {
  RAID_PEERS, GLOBAL_CHAT_ADD_HELP_REQUEST, GLOBAL_CHAT_SEND_HELP_REPLY, readRaidHelp, RAID_DATA_ERROR_REPLY, RAID_DATA_INVENTORY_REPLY, RAID_DATA_INVENTORY_FINISH_REPLY, RAID_DATA_NOTICE_REPLY,
  RAID_DATA_NOTICE_REQUEST, RAID_DATA_DECK_INDEX_REPLY, RAID_DATA_DECK_INDEX_REQUEST, RAID_DATA_RANK_REPLY, RAID_DATA_BOSS_HP_REPLY,
  RAID_DATA_RANK_INFO_REQUEST, RAID_DATA_UPDATE_BOSS_HP_REQUEST, RAID_RANK_LIST_REQUEST, RAID_RANK_INFO_REQUEST, RAID_RANK_LIST_REPLY, RAID_RANK_REPLY,
  RAID_CHAT_SET_COMMENT_REQUEST, RAID_CHAT_COMMENT_REQUEST, RAID_CHAT_COMMENT_REPLY, readRaidComments,
  RAID_DATA_BOSS_DAMAGE_REPLY, RAID_DATA_GIVE_UP_REQUEST, RAID_DATA_GET_PROFOUND_REQUEST, RAID_DATA_HASH_REQUEST,
  RAID_DATA_HASH_REPLY, RAID_DATA_CHANGE_CONFIG_REQUEST, RAID_DATA_CHECK_REWARD_REQUEST,
  RAID_ERROR_REPLY, RAID_INVENTORY_REPLY, RAID_INVENTORY_FINISH_REPLY, RAID_PROFOUND_MESSAGE_REPLY, RAID_SESSION_REPLY,
  RAID_DUEL_START_REPLY, RAID_NOTICE_REPLY, RAID_BUFF_LIMIT_REPLY, RAID_SCORE_REPLY, RAID_RAGE_REPLY, RAID_FINISHED_DUEL_REPLY,
  RAID_BOSS_DUEL_START_REQUEST, raidReplyForGame, gameReplyForRaid, raidRequestForGame, readRaidSession, readRaidDuelStart,
  profoundResendChange, readRaidError, readRaidHash, createProfoundRanking, readRaidBossDamage, readRaidRankingList, readRaidProfoundInventory, readRaidNotice, readRaidRank, readRaidBossHp, parseRaidTime,
  RAID_DATA_UPDATE_INVENTORY_REQUEST, RAID_DATA_CHECK_VANISH_REQUEST, RAID_RANK_RESULT_REQUEST, RAID_RANK_RESULT_REPLY, readRaidResultRanking,
} from './raid-data.js';
import { formatDuelMessage, formatHitPointMessage } from './duel-message.js';
import { BONUS_ITEM_EFFECTS, observeMatchDuelReward } from './match-duel-reward.js';
import {
  AVATAR_COMMAND, LOBBY_AVATAR_COMMAND, REGISTRATION_COMMAND, VERSION_COMMAND, readDataProfile, readLobbyAvatar, readVersions,
} from './data-bootstrap.js';
import {
  QUEST_DISCOVERY_REQUEST, QUEST_DISCOVERY_REPLY, QUEST_INVENTORY_REPLY, QUEST_MAP_REQUEST, QUEST_MAP_REPLY,
  QUEST_SEARCH_REQUEST, QUEST_SEARCH_REPLY, QUEST_SEARCH_TIMER, MAX_QUEST_SEARCH_TIMER, QUEST_ENERGY_REPLY, QUEST_ERROR_REPLY,
  EX_SHADOWLAND_MAP_ID, EX_MOONLAND_MAP_ID,
  QUEST_CONFIRM_REQUEST, QUEST_START_REQUEST, QUEST_DELETED_REPLY, QUEST_ABORT_REQUEST, QUEST_DELETE_REQUEST, QUEST_SEND_REQUEST,
  QUEST_NEXT_LAND_REQUEST, QUEST_NEXT_LAND_REPLY, QUEST_ENCOUNTER_REPLY, QUEST_DUEL_START_REPLY,
  QUEST_PROGRESS_REPLY, QUEST_DECK_STATE_REPLY, QUEST_FINISH_REPLY, QUEST_TREASURE_REPLY, QUEST_DIALOGUE_REPLY, readQuestDialogueReply,
  QUEST_READY_REQUEST, QUEST_DIRECTION_REQUEST, QUEST_MOVE_COMMIT_REQUEST, QUEST_TURN_REPLY,
  QUEST_MOVE_CARD_ADD_REQUEST, QUEST_MOVE_CARD_REMOVE_REQUEST, QUEST_MOVE_CARD_ADD_REPLY, QUEST_MOVE_CARD_REMOVE_REPLY,
  QUEST_ACTION_REFILL_REPLY, QUEST_EVENT_REFILL_REPLY, QUEST_MOVE_PHASE_START_REPLY,
  QUEST_MOVE_PHASE_FINISH_REPLY, QUEST_MOVE_RESULT_REPLY, QUEST_DIRECTION_REPLY, QUEST_ATTACK_PHASE_START_REPLY,
  QUEST_PUBLIC_MOVE_DISTANCE_REPLY,
  QUEST_ATTACK_CARD_ADD_REQUEST, QUEST_ATTACK_CARD_REMOVE_REQUEST, QUEST_ATTACK_DONE_REQUEST,
  QUEST_DEFENCE_CARD_ADD_REQUEST, QUEST_DEFENCE_CARD_REMOVE_REQUEST, QUEST_DEFENCE_DONE_REQUEST,
  QUEST_ATTACK_PHASE_FINISH_REPLY, QUEST_DEFENCE_PHASE_START_REPLY, QUEST_DEFENCE_PHASE_FINISH_REPLY,
  QUEST_BATTLE_CARDS_REPLY, QUEST_BATTLE_DICE_REPLY, QUEST_BATTLE_CARD_ADD_REPLY, QUEST_BATTLE_CARD_REMOVE_REPLY,
  QUEST_DAMAGE_REPLY, QUEST_HIT_POINT_REPLY, QUEST_DUEL_FINISH_REPLY, QUEST_DEAD_CHARA_CHANGE_REPLY, QUEST_TURN_FINISH_REPLY,
  QUEST_CHARA_CHANGE_START_REPLY, QUEST_CHARA_CHANGE_FINISH_REPLY, QUEST_DEAD_CHARA_CHANGE_FINISH_REPLY,
  QUEST_CHARA_CHANGE_REQUEST, QUEST_CHARA_CHANGE_REPLY, QUEST_ROSTER_HP_REPLIES, QUEST_CHARA_REVIVE_REPLY,
  QUEST_CONSTRAINT_REPLY, readQuestConstraintReply, QUEST_CARD_STATE_REPLIES, readQuestCardStateReply,
  QUEST_TRAP_REPLIES, readQuestTrapReply, QUEST_STAND_FORM_REPLIES, readQuestStandFormReply,
  QUEST_CHARA_TRANSFORM_REPLY, QUEST_PASSIVE_STATE_REPLIES, QUEST_WEAPON_UPDATE_REPLY, QUEST_BUFF_REPLIES,
  QUEST_HAND_EFFECT_REPLIES, QUEST_SPECIAL_DEAL_REPLY, QUEST_CARD_STEAL_REPLY, QUEST_GRAVE_DEAL_REPLY,
  QUEST_SPECIAL_EVENT_DEAL_REPLY, QUEST_DUEL_BONUS_REPLY, QUEST_DECK_INIT_REPLY, QUEST_CHANCE_DEAL_REPLY,
  QUEST_FEAT_REPLIES, QUEST_POINT_REWRITE_REPLY,
  QUEST_FEAT_CONDITION_REPLY, QUEST_FEAT_REPLACEMENT_REPLY,
  QUEST_EXP_REPLY, QUEST_LEVEL_REPLY, QUEST_GEMS_REPLY, QUEST_MAP_FLAG_REPLY, QUEST_MAP_CLEAR_COUNT_REPLY,
  QUEST_CHARACTER_AWARD_REPLY,
  QUEST_REWARD_HIGH_REQUEST, QUEST_REWARD_LOW_REQUEST, QUEST_REWARD_NEXT_REQUEST, QUEST_REWARD_TAKE_REQUEST,
  QUEST_REWARD_AWARD_REPLY, QUEST_REWARD_CANDIDATES_REPLY, QUEST_REWARD_BASE_DICE_REPLY,
  QUEST_REWARD_DECISION_REPLY, QUEST_REWARD_ROLLED_DICE_REPLY, QUEST_REWARD_FINAL_REPLY,
  QUEST_ITEM_USE_REQUEST, QUEST_ITEM_GRANTED_REPLY, QUEST_SLOT_GRANTED_REPLY, readQuestSlotGrantReply,
  QUEST_ITEM_CONSUMED_REPLY, QUEST_PART_GRANTED_REPLY, QUEST_FIND_AT_UPDATE_REPLY,
  readQuestDeletedReply, readQuestDiscoveryReply, readQuestInventoryReply, readQuestMapReply,
  readQuestSearchReply, readQuestEnergyReply, readQuestErrorReply, readQuestFindAtUpdateReply,
  readQuestNextLandReply, readQuestEncounterReply, readQuestDuelStartReply,
  readQuestProgressReply, readQuestDeckStateReply, readQuestFinishReply, readQuestTreasureReply,
  readQuestTurnReply, readQuestRefillReply, readQuestDuelBonusReply, readQuestDeckInitReply, readQuestSpecialDealReply, readQuestChanceDealReply,
  readQuestMovePhaseReply,
  readQuestDirectionReply, readQuestMoveCardReply, readQuestMoveResultReply, readQuestAttackPhaseReply,
  readQuestPublicMoveDistanceReply,
  readQuestDefencePhaseReply, readQuestBattleCardReply, readQuestBattleCardsReply, readQuestBattleDiceReply,
  readQuestDuelFinishReply, readQuestCombatBoundaryReply,
  readQuestHandEffectReply, readQuestStealReply, readQuestSkillDealReply, readQuestFeatReply, readQuestPointRewriteReply,
  readQuestFeatConditionReply, readQuestFeatReplacementReply,
  readQuestCharaChangeReply, readQuestRosterHpReply, readQuestCharaTransformReply, readQuestPassiveStateReply,
  readQuestWeaponUpdateReply, readQuestBuffReply,
  readQuestSettlementValueReply, readQuestCharacterAwardReply, readQuestRewardReply, readQuestItemReply,
  readAvatarPartGrantReply, readAvatarPartEquipReply, readAvatarPartVanishReply, readCombinedWeaponReply, flashNumericSort,
} from './quest-data.js';

const AUTH_PORT = 12001;
const AUTH_WEB_ENROL = 10;
const AUTH_WEB_RESUME = 11;
const AUTH_REGISTER_REQUEST = 5;
const AUTH_REGISTER_REPLY = 0;
const AUTH_TUTORIAL_PLAYED_REQUEST = 9;
const SERVER_SB = 0;
const LOBBY_PORT = 12002;
const DATA_PORT = 12003;
const DATA_AVATAR_CREATED_REQUEST = 4;
const DATA_FRIEND_AVATAR_REQUEST = 5;
const DATA_LIBRARY_STORY_REQUEST = 6;
const DATA_FRIEND_PAGE_REQUEST = 8;
const DATA_MATCH_CHANNEL_LIST_REQUEST = 12;
const DATA_FRIEND_SEARCH_REQUEST = 15;
const DATA_FRIEND_AVATAR_REPLY = 9;
const DATA_LIBRARY_STORY_REPLY = 10;
const DATA_FRIEND_PAGE_REPLY = 12;
const DATA_MATCH_CHANNEL_LIST_REPLY = 14;
const DATA_FRIEND_SEARCH_REPLY = 26;
const MATCH_CHANNEL_JOINED_REPLY = 3;
const MATCH_ROOM_LIST_REQUEST = 4;
const MATCH_ROOM_LIST_REPLY = 5;
const MATCH_ROOM_UPDATE_REPLY = 6;
const MATCH_CREATE_ROOM_REQUEST = 7;
const MATCH_ROOM_CREATED_REPLY = 7;
const MATCH_JOIN_ROOM_REQUEST = 8;
const MATCH_ROOM_EXITED_REPLY = 8;
const MATCH_EXIT_ROOM_REQUEST = 9;
const MATCH_ROOM_DELETED_REPLY = 9;
const MATCH_DELETE_ROOM_REQUEST = 10;
const MATCH_ROOM_ERROR_REPLY = 10;
const MATCH_DUEL_STARTED_REPLY = 11;
const MATCH_QUICK_ADD_REQUEST = 5;
const MATCH_QUICK_CANCEL_REQUEST = 6;
const MATCH_QUICK_JOINED_REPLY = 12;
const MATCH_QUICK_REGISTERED_REPLY = 13;
const MATCH_QUICK_CANCELLED_REPLY = 14;
const MATCH_QUICK_REPLIES = [MATCH_ROOM_CREATED_REPLY, MATCH_ROOM_EXITED_REPLY, MATCH_ROOM_ERROR_REPLY,
  MATCH_QUICK_JOINED_REPLY, MATCH_QUICK_REGISTERED_REPLY, MATCH_QUICK_CANCELLED_REPLY];
const MATCH_DUEL_FINISHED_REQUEST = 13;
const MATCH_ROOM_FRIENDS_REQUEST = 15;
const MATCH_ROOM_FRIENDS_REPLY = 21;
const MATCH_GAME_OPPONENT_LOGOUT = 55;
const MATCH_CHAT_WELCOME_REPLY = 5;
const MATCH_CHAT_RESET_REQUEST = 9;
// ChatServer cs_message_duel (6), cs_message_channel (7), cs_channel_in (9) and cs_channel_out (10).
const MATCH_CHAT_DUEL_REQUEST = 6;
const MATCH_CHAT_CHANNEL_REQUEST = 7;
const MATCH_CHAT_CHANNEL_IN_REQUEST = MATCH_CHAT_RESET_REQUEST;
const MATCH_CHAT_CHANNEL_OUT_REQUEST = 10;
// cs_message_audience (8), cs_audience_channel_in (11) and cs_audience_channel_out (12).
const MATCH_CHAT_AUDIENCE_REQUEST = 8;
const MATCH_CHAT_AUDIENCE_IN_REQUEST = 11;
const MATCH_CHAT_AUDIENCE_OUT_REQUEST = 12;
const MATCH_CHAT_CHANNELS = 4; // ChannelComboBox: Ch:A, Ch:B, Ch:C and Duel.
const MATCH_CHAT_MAX_CHARS = 64; // ChatTextInput.MAX_CHARS
const MATCH_CHANNEL_CHAT_MAX_LINES = 999; // MessageLog.LOG_LINE_MAX
const FRIEND_PAGE_CACHE_MS = 5 * 60 * 1000;
const DATA_ACHIEVEMENT_BASELINE_REPLY = 7;
const DATA_ACHIEVEMENT_REPLIES = { clear: 22, add: 23, fail: 24, updates: 25 };
const LOBBY_ACHIEVEMENT_REPLIES = { clear: 51, add: 52, fail: 53, updates: 56, drop: 61 };
const QUEST_ACHIEVEMENT_REPLIES = { clear: 129, add: 130, fail: 131, updates: 132 };
// gamecommand.rb, matchcommand.rb, raidcommand.rb and raiddatacommand.rb carry the same notices under their own numbers.
const GAME_ACHIEVEMENT_REPLIES = { clear: 100, add: 101, fail: 102, updates: 103, drop: 104 };
const MATCH_ACHIEVEMENT_REPLIES = { clear: 17, add: 18, fail: 19, updates: 20 };
const RAID_ACHIEVEMENT_REPLY_SET = { clear: 100, add: 101, fail: 102, updates: 103 };
const RAID_DATA_ACHIEVEMENT_REPLY_SET = { clear: 14, add: 15, fail: 16, updates: 17 };
const QUEST_PORT = 12005;
const LOBBY_CREATE_AVATAR_REQUEST = 10;
const LOBBY_CHECK_NAME_REQUEST = 11;
const LOBBY_CREATE_AVATAR_REPLY = 5;
const LOBBY_CHECK_NAME_REPLY = 6;
const LOBBY_SELECT_DECK_REQUEST = 12;
const LOBBY_SELECT_DECK_REPLY = 9;
const LOBBY_MOVE_DECK_CARD_REQUEST = 5;
const LOBBY_MOVE_DECK_SLOT_REQUEST = 6;
const LOBBY_MOVE_DECK_CARD_FAILED_REPLY = 10;
const LOBBY_MOVE_DECK_SLOT_FAILED_REPLY = 11;
const LOBBY_DECK_GROWTH_REQUEST = 15;
const LOBBY_DECK_GROWTH_REPLY = 14;
const LOBBY_WEAPON_SYNTHESIS_REQUEST = 16;
const LOBBY_WEAPON_SYNTHESIS_REPLY = 15;
const LOBBY_COMBINED_WEAPON_REPLY = 66;
const LOBBY_ERROR_REPLY = 34;
const LOBBY_EVENT_SERIAL_REQUEST = 40; // cs_event_serial_code(serial, pass)
const LOBBY_INFECTION_SERIAL_REQUEST = 48; // cs_infection_collabo_serial_code(serial)
const LOBBY_SERIAL_SUCCESS_REPLY = 57; // sc_serial_code_success(item names)
const LOBBY_INFECTION_SERIAL_SUCCESS_REPLY = 58;
const LOBBY_SERIAL_ERROR = 90; // ERROR_EVENT_SERIAL_CODE
const LOBBY_DECK_NAME_REQUEST = 7; // cs_update_deck_name(index, name)
const LOBBY_COPY_CARD_REQUEST = 31; // cs_copy_card(id)
const LOBBY_COPY_CARD_SUCCESS_REPLY = 40; // sc_copy_card_success(id)
const LOBBY_COPY_CARD_ERROR = 73; // ERROR_COPY_CARD
const LOBBY_SERIAL_NAMES_MAX_BYTES = 4096;
const LOBBY_MOVE_DECK_CARD_FINISH_REPLY = 67;
const LOBBY_MOVE_DECK_SLOT_FINISH_REPLY = 68;
const LOBBY_ACHIEVEMENT_CHECK = 35;
const LOBBY_SELECTABLE_REWARD_REQUEST = 51;
const LOBBY_NOTICE_CLEAR = 37; // cs_notice_clear(num, args)
const LOBBY_PROFOUND_NOTICE_CLEAR = 52; // cs_profound_notice_clear(num)
const LOBBY_PONG = 35;
const LOBBY_REFRESH_AVATAR = 17;
const LOBBY_USE_ITEM_REQUEST = 18;
const LOBBY_SHOP_OFFERS_REQUEST = 19;
const LOBBY_BUY_ITEM_REQUEST = 20;
const LOBBY_BUY_SLOT_CARD_REQUEST = 21;
const LOBBY_BUY_CHARACTER_CARD_REQUEST = 22;
const LOBBY_BUY_PART_REQUEST = 23;
const LOBBY_DRAW_LOT_REQUEST = 30;
const LOBBY_PAID_INVENTORY_CHECK = 25;
const LOBBY_LIBRARY_FAVORITE_REQUEST = 43;
const LOBBY_LIBRARY_RESULT_PORTRAIT_REQUEST = 44;
const LOBBY_ENERGY_REPLY = 17;
const LOBBY_ENERGY_MAX_REPLY = 18;
const LOBBY_FRIEND_MAX_REPLY = 19;
const LOBBY_PART_MAX_REPLY = 20;
const LOBBY_EXP_REPLY = 21;
const LOBBY_LEVEL_REPLY = 22;
const LOBBY_DECK_EXP_REPLY = 23;
const LOBBY_DECK_LEVEL_REPLY = 24;
const LOBBY_GEMS_REPLY = 25;
const LOBBY_MATCH_RESULT_REPLY = 26;
const LOBBY_ITEM_GRANTED_REPLY = 27;
const LOBBY_ITEM_CONSUMED_REPLY = 28;
const LOBBY_COIN_CONSUMED_REPLY = 29;
const LOBBY_SLOT_GRANTED_REPLY = 30;
const LOBBY_CHARACTER_GRANTED_REPLY = 31;
const LOBBY_SHOP_OFFERS_REPLY = 32;
const LOBBY_DRAW_LOT_REPLY = 39;
const LOBBY_FREE_DUEL_COUNT_REPLY = 42;
const LOBBY_SALE_REST_TIME_REPLY = 55; // sc_update_sale_rest_time(sale type, seconds left)
const LOBBY_SALE_LIMIT_REQUEST = 38; // cs_request_sale_limit_info
const LOBBY_PART_EQUIP_REPLY = 43;
const LOBBY_PART_GRANTED_REPLY = 44;
const LOBBY_RECOVERY_INTERVAL_REPLY = 45;
const LOBBY_QUEST_MAX_REPLY = 46; // sc_update_quest_inv_max
const LOBBY_EXP_POW_REPLY = 47;
const LOBBY_GEM_POW_REPLY = 48;
const LOBBY_QUEST_FIND_POW_REPLY = 49;
const LOBBY_PART_VANISH_REPLY = 50;
const LOBBY_NOTICE_REPLY = 54;
const LOBBY_LIBRARY_FAVORITE_REPLY = 63;
const LOBBY_SELECTABLE_NOTICE_TYPE = 26;
const LOBBY_QUEST_PRESENT_NOTICE_TYPE = 6;
// LobbyNotice.setNotice builds a notice for these rows. The new client draws only the Quest present yet, so a
// body holding any other of them (or a Profound row, which ProfoundNotice shares) is left on the server.
const LOBBY_ACHIEVEMENT_NOTICE_TYPE = 1;
const LOBBY_PROFOUND_NOTICE_TYPES = new Set([15, 16, 17, 18, 19]);
const LOBBY_ITEM_TREASURE = 3;
const LOBBY_ACHIEVEMENT_INFO_REQUEST = 39; // cs_request_achievement_info
const LOBBY_NOTICE_MAX_BYTES = 1024 * 1024 - 6;
const LOBBY_AP_ITEM_IDS = new Set([1, 2, 3]); // Original basis potions, effects 0–2.
const LOBBY_FORCE_AP_ITEM_ID = 38; // Effect 37, recovery_energy_force can exceed the normal cap.
// Every ITEM_BASIS (kind 0) definition: ItemListPanel and WindowItemListPanel send these through Lobby CS18.
const LOBBY_BASIS_ITEM_IDS = new Set([1, 2, 3, 25, 26, 27, 28, 29, 37, 38, 39, 40, 41, 42, 46, 50, 53, 54, 55, 56, 57,
  85, 86, 87, 134, 135, 136, 137, 138, 139, 233, 261]);
// AvatarItem#not_use: Ruby returns -1 without any reply, so only a later refresh can show the refusal.
const LOBBY_REFUSED_ITEM_IDS = new Set([261]);
const LOBBY_CREATE_DECK_REPLY = 7;
const LOBBY_SET_PART_REQUEST = 32; // cs_set_avatar_part toggles one part on or off.
const LOBBY_DROP_PART_REQUEST = 34; // cs_part_drop removes it, unequipping it first.
const LOBBY_PART_VANISH_CHECK = 33; // cs_parts_vanish_check: Avatar#check_time_over_part answers with SC50
const LOBBY_MAX_DECK_NAME_BYTES = 1024;
const LOBBY_MAX_DECK_CARDS_BYTES = 64 * 1024;
const LOBBY_NORMAL_SHOP = 0;
const LOBBY_SHOP_PART = 1;
const LOBBY_SHOP_EVENT_CARD = 2;
const LOBBY_SHOP_WEAPON_CARD = 3;
const LOBBY_SHOP_CHARACTER_CARD = 4;
const LOBBY_EVENT_SLOT = 2;
const LOBBY_WEAPON_SLOT = 0;
const SYNTHESIS_MARS_CREST_ID = 6001;
const SYNTHESIS_HAUMEA_CREST_ID = 6003;
// Flash CMB_PASSIVE_MATERIAL_SET checks the card during staging. TCN CombineCases installs the actual pass.
export const LOBBY_PASSIVE_SYNTHESIS_MATERIALS = Object.freeze({
  7000: Object.freeze({ eligibilityPass: 0, installedPass: 0, experience: 15 }),
  7001: Object.freeze({ eligibilityPass: 1, installedPass: 1, experience: 15 }),
  7002: Object.freeze({ eligibilityPass: 2, installedPass: 2, experience: 15 }),
  7003: Object.freeze({ eligibilityPass: 3, installedPass: 3, experience: 15 }),
  7004: Object.freeze({ eligibilityPass: 9, installedPass: 10, experience: 15 }),
  7005: Object.freeze({ eligibilityPass: 13, installedPass: 13, experience: 15 }),
});
// SC_LEVEL_EXP_TABLE, through the original Lv20 cap in CharaCardSlotInventory#update_exp.
export const SYNTHESIS_LEVEL_EXPERIENCE = Object.freeze([0, 10, 31, 56, 97, 152, 210, 271, 334, 402, 493, 589, 700,
  818, 940, 1083, 1229, 1402, 1579, 1770]);
// CharaCardSlotInventory::COMB_PASSIVE_SET and Flash Const.CMB_PASSIVE_SET, indexed by the packed pass.
const SYNTHESIS_ADDED_PASSIVE_IDS = [43, 44, 45, 46, 47, 48, 49, 50, 51, 120, 121, 122, 129, 130, 131];
// TCN CombineCases.csv: the reciprocal priority-5 rows for Mars and Haumea.
const SYNTHESIS_DUAL_CREST_RESULTS = new Set([10000, 10001, 10007, 10008, 10009, 10012, 10013, 10018, 10021, 10024,
  10025, 10029, 10030, 10032, 10036, 10039, 10041, 10043, 10045, 10047, 10049, 10051, 10053, 10056, 10058, 10060,
  10064, 10066, 10074]);
// A single crest uses only its own priority-0 rows, including the common IDs above.
const SYNTHESIS_SINGLE_CREST_RESULTS = new Map([
  [SYNTHESIS_MARS_CREST_ID, new Set([...SYNTHESIS_DUAL_CREST_RESULTS, 10002, 10003, 10004, 10005, 10006, 10016,
    10020, 10023, 10028, 10031, 10034, 10038, 10054, 10062, 10068, 10070, 10072])],
  [SYNTHESIS_HAUMEA_CREST_ID, new Set([...SYNTHESIS_DUAL_CREST_RESULTS, 10017, 10035, 10042, 10050, 10052,
    10055, 10059, 10061, 10067, 10071, 10075])],
]);
// AvatarItems.csv: kind ITEM_RESULT (5), item ID followed by its unique character condition.
const LIBRARY_RESULT_PORTRAIT_CHARACTERS = new Map([[501, 1], [502, 10], [503, 41], [504, 48], [505, 46], [506, 3]]);
const LOBBY_SHOP_COIN_CARDS = [10001, 10002, 10003, 10004, 10005, 10011];
const LOBBY_SHOP_NO_COINS = LOBBY_SHOP_COIN_CARDS.map(() => 0);
const LOBBY_SHOP_EX_COIN_INDEX = 5;
const LOBBY_LOT_TICKET_COSTS = [1, 3, 5];
const LOBBY_LOT_TICKET = 9;
const LOBBY_SHOP_REJECTION = 20;
const LOBBY_SHOP_PART_DUPLICATE = 22;
const LOBBY_LOT_REJECTION = 70;
const LOBBY_REFRESH_INTERVAL = 2000;
// Destination levels with a nonzero LEVEL_ENG_BOUNUS in the original Ruby table (levels 1–150).
const ENERGY_CAP_GROWTH_LEVELS = [2, 4, 6, 8, 10, 13, 17, 21, 26, 31, 36, 41, 46, 51, 56, 61, 66, 73, 80, 90, 100,
  110, 120, 130, 140, 150];
const AVATAR_REGISTRATION_REPLIES = [LOBBY_AVATAR_COMMAND, LOBBY_CREATE_AVATAR_REPLY, LOBBY_CHECK_NAME_REPLY];
// Original AvatarParts.csv types, in the order sent by AvatarStyleEditor.
const AVATAR_STARTER_PART_GROUPS = [
  [1, 2, 3], [5, 6, 7, 10, 11, 12, 15, 16, 17], [24, 25, 26], [27, 28, 29, 32, 33, 34, 37, 38, 39],
];
const AVATAR_STARTER_CARDS = [1, 21, 31, 101, 111];
const DECK_EDIT_ERRORS = new Set([6, 10, 16, 17]); // Original update_chara_card_deck return codes.
const DECK_CHARACTER_KINDS = new Set([0, 1, 8, 11, 12, 13]); // Original DeckEditor card kinds.
const DECK_LEAD_KINDS = new Set([0, 8, 12, 13]);
const DECK_CHARACTER_IDENTITIES = ['characterId', 'unlightCharacterId', 'parentId'];
const CHARACTER_DECK_SIZE = 3;
const DECK_GROWTH_BATCH_LIMIT = 10; // RequirementsView _EXCH_MAX.
const DECK_MONSTER_PLATINUM_COIN = 10005;
const QUEST_REGION = 0;
const QUEST_NEW = 0;
const QUEST_UNSOLVED = 1;
// This ID belongs to the current document, including pages restored from
// the back-forward cache. Reloads and separate windows start a new page.
let questPageId;
const QUEST_CONTINUITY_COMMAND = 240;
const QUEST_PAUSE_COMMAND = 241;
const QUEST_RESUME_COMMAND = 242;
const QUEST_BATTLE_SEEN_COMMAND = 244;
const QUEST_HEARTBEAT_COMMAND = 245;
const QUEST_HEARTBEAT_INTERVAL = 5000;
const QUEST_HEARTBEAT_TIMEOUT = 15000;
const QUEST_ABANDON_COMMAND = 243;
const QUEST_CONTINUITY_JOURNAL = 241;
const QUEST_CONTINUITY_CLOCK = 242;
const questContinuityDecoder = new TextDecoder();
const readQuestContinuity = reply => JSON.parse(questContinuityDecoder.decode(reply.takeRest(4096)));
const QUEST_IN_PROGRESS = 2;
const QUEST_PENDING = 4;
const QUEST_PRESENTED = 6;
const QUEST_ACTION_CARD_COUNT_REPLY = 32;
const QUEST_MESSAGE_REPLY = 35; // sc_message (Game SC5): a ready-made log line.
const QUEST_MESSAGE_STR_DATA_REPLY = 36; // sc_message_str_data (Game SC6): a DuelMessage id and its data.
const DUEL_MESSAGE_LIMIT = 4096;
const DUEL_MESSAGE_LINES = 999; // MessageLog.LOG_LINE_MAX
const MAX_QUEST_ROWS = 127; // The original Data inventory count is a signed byte.
const QUEST_LAND_SLOTS = 15;
const QUEST_GEM_TREASURE_TYPE = 5; // Original TG_GEM.
const QUEST_CHARACTER_TREASURE_TYPE = 1; // Original TG_CHARA_CARD.
const QUEST_OWN_CARD_TREASURE_TYPE = 6; // Original TG_OWN_CARD.
const QUEST_SLOT_CARD_TREASURE_TYPE = 2; // Original TG_SLOT_CARD.
const QUEST_ITEM_TREASURE_TYPE = 3; // Original TG_AVATAR_ITEM.
const QUEST_BONUS_GAME_TREASURE_TYPE = 7; // Original TG_BONUS_GAME.
const QUEST_VANGUARD_KINDS = new Set([0, 8, 13]); // Original ordinary, reborn, and episode characters.
const QUEST_BOSS_KIND = 2; // Original QT_BOSS.
const MAX_QUEST_MAP_ID = 36; // Ordinary Traditional Chinese quest maps.
const ORDINARY_QUEST_PAGE_LAST_INDEX = [2, 10, 18, 26, 34, 35]; // Flash Const.QUEST_MAP_NUM cumulative totals minus one.
const QUEST_TIME_HOURGLASS_ITEMS = new Set([11, 12]); // Three-hour and three-day quest_time_go effects.
const QUEST_FIRST_AID = new Map([[13, 1], [14, 3], [15, 5], [16, 10], [17, null]]);
const QUEST_RESTART_DOOR = 21;
const QUEST_CLEAR_COUNT_DOOR = 22;
const QUEST_CLEAR_COUNT_DOOR_INCREASE = 10;
const QUEST_REGION_UNLOCK_ITEM = 23;
const QUEST_BOSS_COMPASS = 24;
const QUEST_EX_PASSES = new Map([
  [31, { mapId: EX_SHADOWLAND_MAP_ID, timer: 0 }],
  [32, { mapId: EX_SHADOWLAND_MAP_ID, timer: 5 }],
  [33, { mapId: EX_SHADOWLAND_MAP_ID, timer: 10 }],
  [34, { mapId: EX_MOONLAND_MAP_ID, timer: 0 }],
  [35, { mapId: EX_MOONLAND_MAP_ID, timer: 5 }],
  [36, { mapId: EX_MOONLAND_MAP_ID, timer: 10 }],
]);
const QUEST_ITEM_MISSING = 72;
const QUEST_ITEM_UNABLE_MAP = 74;
const QUEST_COMPASS_REJECTIONS = new Set([30, 71, QUEST_ITEM_MISSING, QUEST_ITEM_UNABLE_MAP]);
const FIRST_TUTORIAL_QUEST_MAP = 2008;
const INFINITE_TOWER_QUEST_MAP = 991; // Ruby QM_EV_INFINITE_TOWER.
const LAST_ORDINARY_SEARCH_MAP = 36;
const FIRST_TUTORIAL_SEARCH_MAP = 2009;
const LAST_TUTORIAL_SEARCH_MAP = 2013;
const MAX_TIMER_DELAY = 0x7fffffff;
const QUEST_SEARCH_ERRORS = new Set([1, 30, 31, 32]); // Original get_quest return codes.
const QUEST_START_ERRORS = new Set([1, 16, 40, 41, 42]); // Original quest_start return codes.
const QUEST_LAND_REJECTIONS = new Set([16, 41, 42, 43]); // Before the original next-land commit.
const QUEST_MISSING_ERROR = 40;
const DIRECTION_PENDING = 2;
const DIRECTION_CHARA_CHANGE = 3;
// ConstraintEvent flags by Move direction: forward, stay, backward and character change.
const DIRECTION_CONSTRAINTS = new Map([[-1, 1], [0, 4], [1, 2], [DIRECTION_CHARA_CHANGE, 8]]);
const QUEST_CARD_ROTATE_REQUEST = 32;
const QUEST_CARD_ROTATE_REPLY = 63;
const QUEST_EVENT_CARD_ROTATE_REPLY = 64;
const QUEST_MOVE_SUBMITTED_REPLY = 67;
const QUEST_ATTACK_SUBMITTED_REPLY = 68;
const QUEST_DEFENCE_SUBMITTED_REPLY = 69;
const QUEST_ACTIVE_HEAL_REPLY = 77;
const QUEST_POINT_UPDATE_REPLY = 82;
const QUEST_ACTION_CARD_USED_REPLY = 84;
const QUEST_HAND_DISCARD_REPLY = 85;
const QUEST_TABLE_DISCARD_REPLY = 86;
const QUEST_PASSIVE_USED_REPLY = 111;
const QUEST_CREATOR_PASSIVE = 7;
const QUEST_CREATOR_CARD = 20020;
const QUEST_FIRE_GODDESS_CARD = 20011;
// Feats.csv feat_no 400 (FEAT_JOKER, Spread of Troy): Ｔ・スキャッター 1410, 1411 and ExＴ・スキャッター 1412.
const QUEST_SPREAD_OF_TROY_FEATS = new Set([1410, 1411, 1412]);
const QUEST_FEAT_BONUS_TYPE = 4;
const QUEST_PASSIVE_BADGE_LIMIT = 4; // Original CharaCard#init_event passive registration limit.
// Heal 1 to 3, cure, curse 1 to 5, poison cup and virus. 10 (速攻) names a Ruby event that does not exist.
const INSTANT_EVENT_NUMBERS = new Set([6, 7, 8, 9, 11, 12, 13, 14, 15, 17, 19]);
const EVENT_HEAL_AMOUNTS = { 6: 1, 7: 2, 8: 3 };
const CHALICE_EVENT_NUMBER = 16;
// FinishPoisonStateEvent and FinishPoison2StateEvent queue this damage just before their SC75.
const POISON_TICK_DAMAGE = { 1: 1, 24: 2 };
const QUEST_PARALYSIS_BUFF = 2;
// constants.rb MOVE_RULE_EVENT_CARD_NO and BATTLE_RULE_EVENT_CARD_NO: Entrant#move_card_add and #battle_card_add return
// before any answer for these event numbers, so the drop does nothing in that phase.
const MOVE_RULE_EVENT_NUMBERS = new Set([11, 12, 13, 14, 15, 17]);
const BATTLE_RULE_EVENT_NUMBERS = new Set([18]);
const QUEST_HAND_ZONE = 0;
const QUEST_MOVE_ZONE = 1;
const QUEST_BATTLE_ZONE = 2;
const QUEST_TURN_REPLIES = [
  QUEST_TURN_REPLY, QUEST_ACTION_REFILL_REPLY, QUEST_EVENT_REFILL_REPLY, QUEST_MOVE_PHASE_START_REPLY,
];

// Original EventCards 32–36 and the separate fixed Chance 5 record (physical ActionCard ranges).
function questChanceLimit(id) {
  if (id >= 835 && id <= 870) return 1;
  // EventCard #61 聖杯卡: occur_chalice cures its owner, then draws one card as a Chance card does.
  if (id >= 1465 && id <= 1482) return 1;
  if (id >= 871 && id <= 942) return 2 + Math.floor((id - 871) / 18);
  if (id >= 2112 && id <= 2129) return 5;
  return 0;
}

const GLOBAL_CHAT_PORT = 12020;
const CHANNELS = [
  { port: LOBBY_PORT, pong: LOBBY_PONG },
  { port: DATA_PORT, pong: 3 },
  { port: GLOBAL_CHAT_PORT, pong: 3 },
];
const TIMEOUT = 8000;
const QUEST_MOVE_WAIT = 120_000; // Original Ruby INIT_WAIT_TIME.
const QUEST_COMBAT_WAIT = 120_000; // Original Ruby BATTLE_WAIT_TIME.

function readQuestBattleClock(reply) {
  const clock = readQuestContinuity(reply);
  return { ...clock, durationMs: clock.phase === 'move_card_drop_phase' ? QUEST_MOVE_WAIT : QUEST_COMBAT_WAIT,
    receivedAt: performance.now() };
}

const GAME_DUEL_READY_WAIT = 60_000 + TIMEOUT;
const QUEST_FEAT_HISTORY_LIMIT = 64;
const QUEST_HAND_DISCARD_HISTORY_LIMIT = 64;
const QUEST_COMBAT_COMMANDS = {
  attack: { add: QUEST_ATTACK_CARD_ADD_REQUEST, remove: QUEST_ATTACK_CARD_REMOVE_REQUEST, done: QUEST_ATTACK_DONE_REQUEST },
  defense: { add: QUEST_DEFENCE_CARD_ADD_REQUEST, remove: QUEST_DEFENCE_CARD_REMOVE_REQUEST, done: QUEST_DEFENCE_DONE_REQUEST },
};
const QUEST_COMBAT_REPLIES = [
  QUEST_ATTACK_PHASE_START_REPLY, QUEST_ATTACK_PHASE_FINISH_REPLY, QUEST_DEFENCE_PHASE_START_REPLY,
  QUEST_DEFENCE_PHASE_FINISH_REPLY, QUEST_BATTLE_CARDS_REPLY, QUEST_BATTLE_DICE_REPLY,
  QUEST_DEAD_CHARA_CHANGE_REPLY, QUEST_TURN_FINISH_REPLY,
  QUEST_CHARA_CHANGE_START_REPLY, QUEST_CHARA_CHANGE_FINISH_REPLY, QUEST_DEAD_CHARA_CHANGE_FINISH_REPLY,
];
const QUEST_SETTLEMENT_REPLIES = [
  QUEST_DUEL_FINISH_REPLY, QUEST_FINISH_REPLY, QUEST_DELETED_REPLY, QUEST_PROGRESS_REPLY, QUEST_DECK_STATE_REPLY,
  QUEST_EXP_REPLY, QUEST_LEVEL_REPLY, QUEST_GEMS_REPLY, QUEST_MAP_FLAG_REPLY, QUEST_MAP_CLEAR_COUNT_REPLY,
  QUEST_CHARACTER_AWARD_REPLY, QUEST_ENERGY_REPLY,
];
const QUEST_REWARD_REPLIES = [QUEST_REWARD_AWARD_REPLY, QUEST_REWARD_CANDIDATES_REPLY, QUEST_REWARD_BASE_DICE_REPLY,
  QUEST_REWARD_DECISION_REPLY, QUEST_REWARD_ROLLED_DICE_REPLY, QUEST_REWARD_FINAL_REPLY, QUEST_ITEM_CONSUMED_REPLY];
const QUEST_REWARD_AVATAR_REPLIES = [QUEST_EXP_REPLY, QUEST_LEVEL_REPLY, QUEST_GEMS_REPLY, QUEST_CHARACTER_AWARD_REPLY];
const HEARTBEAT = 180_000;
const CLOSE_TIMEOUT = 1500;
const LOGIN_FIELD = /^[A-Za-z0-9_.-]{1,16}$/;

const messages = {
  credentials: '登入未通過，請確認帳號和密碼。',
  locked: '這個帳號目前被封鎖。',
  network: '無法連線至遊戲服務，請稍後再試。',
  'match-unavailable': '目前無法進入這個頻道。',
  'match-list-uncertain': '目前無法確認頻道清單，請重新登入後再試。',
  'match-room-unavailable': '目前無法進行這項房間操作。',
  'match-room-rejected': '遊戲服務未接受這項房間操作。',
  'match-room-uncertain': '暫時無法確認房間狀態，請重新進入頻道。',
  'match-duel-rejected': '遊戲服務未接受這場對戰。',
  'match-duel-unavailable': '暫時無法確認對戰開場。',
  protocol: '遊戲服務回傳的登入資料無法驗證。',
  timeout: '遊戲服務未及時回覆，請再試一次。',
  cancelled: '已取消連線。',
  'account-register-invalid': '請確認帳號與密碼的格式。',
  'account-name-taken': '這個帳號已有人使用。',
  'account-register-rejected': '遊戲服務未接受註冊。',
  'account-register-uncertain': '尚未確認帳號是否已建立。請先用剛才的帳密登入確認。',
  busy: '正在讀取任務資料。',
  'avatar-name-invalid': '此角色名稱無法使用。',
  'avatar-name-taken': '此角色名稱已有人使用。',
  'avatar-name-uncertain': '未能確認名稱檢查結果，請重新登入。',
  'avatar-starter-invalid': '請選擇伺服器提供的外觀和起始角色卡。',
  'avatar-create-rejected': '伺服器未接受建立角色。',
  'avatar-create-uncertain': '未能確認角色是否已建立，請重新登入查看。',
  'avatar-tutorial-uncertain': '角色已建立，但角色資料尚未切換。請重新登入。',
  'avatar-registration-unavailable': '本次登入目前無法建立角色。',
  'lobby-tutorial-unavailable': '目前無法播放大廳教學。',
  'deck-edit-unavailable': '目前無法編輯牌組。',
  'deck-card-unavailable': '目前無法將這張卡移入牌組。',
  'deck-slot-unavailable': '目前無法裝上或卸下這張卡。',
  'deck-edit-rejected': '伺服器未接受這次移牌。',
  'deck-edit-uncertain': '未能確認移牌結果，請重新登入查看。',
  'deck-growth-unavailable': '目前無法升級這張卡片。',
  'deck-growth-rejected': '合成失敗。',
  'deck-growth-uncertain': '尚未確認升級結果，請重新登入查看。',
  'deck-select-unavailable': '目前無法切換牌組。',
  'deck-select-uncertain': '未能確認選中的牌組，請重新登入查看。',
  'search-uncertain': '尚未確認搜尋結果，請重新登入後再搜尋。',
  'search-rejected': '遊戲服務未接受這次搜尋。',
  'search-unavailable': '目前無法搜尋這個地區。',
  'quest-confirm-unavailable': '目前無法確認這個任務。',
  'quest-confirm-uncertain': '未能確認任務狀態，請回到大廳後重新進入任務查看。',
  'quest-start-unavailable': '此任務目前無法開始。',
  'quest-start-rejected': '遊戲服務未接受開始任務。',
  'quest-start-uncertain': '開始任務的結果未確認，可先查看任務服務的即時庫存。',
  'quest-drop-unavailable': '目前無法刪除這個任務。',
  'quest-drop-uncertain': '無法確認任務是否已刪除。',
  'quest-abort-unavailable': '目前無法放棄這個任務。',
  'quest-abort-uncertain': '無法確認任務是否已放棄。',
  'quest-present-unavailable': '目前無法贈送這個任務。',
  'quest-present-rejected': '遊戲服務未接受贈送任務。',
  'quest-present-uncertain': '無法確認任務是否已贈送。',
  'quest-land-unavailable': '此任務目前無法進入第一個地形。',
  'quest-land-rejected': '遊戲服務未接受進入地形。',
  'quest-land-uncertain': '地形進入結果未確認，本次登入暫停再次派出。',
  'quest-adventure-active': '本次登入已有任務地形工作階段。',
  'quest-battle-unavailable': '原版對局目前不接受這項操作。',
  'quest-battle-uncertain': '對局操作結果未確認，本次對局暫停操作。',
  'quest-direction-rejected': '遊戲服務未接受這個移動方向。',
  'quest-card-unavailable': '目前無法移動這張卡。',
  'quest-card-ignored': '這張牌在此階段沒有作用。',
  'quest-card-rejected': '遊戲服務未接受移動這張卡。',
  'quest-character-unavailable': '目前無法選擇這張角色卡。',
  'quest-character-overridden': '原版伺服器選擇了其他角色。',
  'quest-reward-unavailable': '原版獎勵目前不接受這項操作。',
  'quest-reward-uncertain': '尚未確認獎勵結果，本次獎勵暫停操作。',
  'quest-item-unavailable': '目前無法使用這個道具。',
  'quest-item-rejected': '遊戲服務未接受這個道具。',
  'quest-item-uncertain': '尚未確認道具是否已使用，請重新登入查看。',
  'quest-reward-item-unavailable': '目前無法使用這個獎勵道具。',
  'quest-reward-item-rejected': '遊戲服務未接受這個獎勵道具。',
  'quest-reward-item-insufficient': '骰點差超出這個道具的補正範圍。',
  'quest-return-unavailable': '任務服務尚未確認可返回地圖。',
  'quest-return-uncertain': '未能確認原版任務連線已釋放。',
  'lobby-reward-unavailable': '目前無法領取這項成就獎勵。',
  'lobby-reward-rejected': '伺服器未接受這次獎勵選擇。',
  'lobby-reward-uncertain': '尚未確認獎勵是否入庫，請重新登入查看。',
  'lobby-item-unavailable': '目前無法使用這個道具。',
  'lobby-item-full-ap': '行動力已滿。',
  'lobby-item-refused': '這個道具無法使用。',
  'lobby-item-uncertain': '尚未確認道具是否已使用，請重新登入查看。',
  'lobby-shop-unavailable': '目前無法購買這項商品。',
  'lobby-shop-rejected': '遊戲服務未接受這次購買。',
  'lobby-shop-uncertain': '尚未確認購買結果，請重新登入查看。',
  'lobby-weapon-synthesis-unavailable': '目前無法合成這些武器。',
  'lobby-weapon-synthesis-rejected': '武器合成失敗。',
  'lobby-weapon-synthesis-uncertain': '尚未確認武器合成結果，請重新登入查看。',
  'lobby-darkroom-unavailable': '目前無法進行這項抽獎。',
  'lobby-darkroom-rejected': '遊戲服務未接受這次抽獎。',
  'lobby-darkroom-uncertain': '尚未確認抽獎結果，請重新登入查看。',
  'friend-data-unavailable': '目前無法讀取好友資料。',
  'friend-data-uncertain': '好友資料尚未確認，請重新登入後再試。',
  'friend-search-invalid': '請輸入三到十二個字元搜尋。',
  'friend-search-uncertain': '搜尋結果尚未確認，請重新登入後再試。',
  'friend-write-unavailable': '目前無法變更這筆好友關係。',
  'friend-write-rejected': '遊戲服務未接受這項好友操作。',
  'friend-write-uncertain': '好友操作結果尚未確認，可以重新查看好友清單。',
  'library-story-unavailable': '目前無法閱讀這則故事。',
  'library-story-uncertain': '目前無法確認故事內容，請重新登入後再試。',
  'library-favorite-unavailable': '目前無法設定這名最愛角色。',
  'library-favorite-uncertain': '尚未確認最愛角色，請重新登入查看。',
  'library-result-portrait-unavailable': '目前無法切換這張戰果立繪。',
  'library-result-portrait-uncertain': '尚未確認戰果立繪，請重新登入查看。',
};

export class SessionError extends Error {
  constructor(kind, code) {
    super(messages[kind]);
    this.name = 'SessionError';
    this.kind = kind;
    if (code !== undefined) this.code = code;
  }
}

function bounded(promise, signal, timeout = TIMEOUT) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = timeout === null ? null : setTimeout(() => finish(reject, new SessionError('timeout')), timeout);
    const cancel = () => finish(reject, signal.reason);

    function finish(callback, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      callback(value);
    }

    promise.then((value) => finish(resolve, value), (error) => finish(reject, error));
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

class SessionSocket {
  #socket;
  #key = null;
  #parser = createFrameParser();
  #waiting = null;
  #observer = null;
  #operationObserver = null;
  #opened;
  #resolveOpen;
  #resolveClose;
  #reason = null;
  #fault = null;
  #cleanPeerClose = false;
  #expireCommand = null;
  #expireReason = null;
  #dropOnClose = null;
  #onDrop = null;
  #dropped = false;
  #resolveLost;
  /** Settles when a socket kept by keepOnDrop loses its peer. */
  lost = new Promise((resolve) => { this.#resolveLost = resolve; });
  #onStartupFailure;
  #onPushedReply;

  constructor(port, onStartupFailure, onPushedReply) {
    this.#onStartupFailure = onStartupFailure;
    this.#onPushedReply = onPushedReply;
    const address = socketUrl(port);
    try {
      this.#socket = new WebSocket(address);
    } catch {
      throw new SessionError('network');
    }
    this.#socket.binaryType = 'arraybuffer';
    this.#opened = new Promise((resolve) => { this.#resolveOpen = resolve; });
    this.closed = new Promise((resolve) => { this.#resolveClose = resolve; });
    this.#socket.onopen = () => this.#resolveOpen(true);
    this.#socket.onmessage = ({ data }) => this.#receive(data);
    this.#socket.onerror = () => { if (!this.#dropOnClose?.()) this.#fail(new SessionError('network')); };
    this.#socket.onclose = (event) => this.#finishClose(event);
  }

  async open(signal) {
    if (!await bounded(this.#opened, signal)) {
      throw this.#fault ?? new SessionError('network');
    }
  }

  assertOpen() {
    if (this.#dropped) return;
    if (this.#socket.readyState !== WebSocket.OPEN || this.#reason) {
      throw this.#fault ?? new SessionError('network');
    }
  }

  finishStartup() {
    this.#onStartupFailure = null;
  }

  /**
   * After login, Flash's LobbyCtrl, DataCtrl and GlobalChatCtrl answer a lost connection with `_server.connect()`
   * alone: the socket comes back without logging in again, nothing is shown, and every later request on it goes
   * unanswered. A socket marked here does the same once its peer goes: it never reports `closed`, sends nothing
   * and leaves every later request pending until the session closes it.
   */
  keepOnDrop(when = () => true, onDrop = null) {
    this.#dropOnClose = when;
    this.#onDrop = onDrop;
  }

  get dropped() {
    return this.#dropped;
  }

  send(command, fields) {
    if (this.#dropped) return;
    this.assertOpen();
    const frame = encodeCommand(command, fields, this.#key);
    try {
      this.#socket.send(frame);
    } catch {
      throw new SessionError('network');
    }
  }

  async ask(command, fields, replies, { signal, skip, allowOther, nextKey, onSend, onReply, accepts } = {}) {
    signal?.throwIfAborted();
    if (this.#dropped) return bounded(new Promise(() => {}), signal, null);
    this.assertOpen();
    if (this.#waiting) throw new SessionError('protocol');

    const response = new Promise((resolve, reject) => {
      this.#waiting = { replies, skip, allowOther, onReply, accepts, resolve, reject };
    });
    try {
      this.send(command, fields);
      onSend?.();
      // The first service request is plain. Each socket owns its key thereafter.
      if (nextKey) this.#key = nextKey.slice();
      return await bounded(response, signal);
    } finally {
      this.#waiting = null;
    }
  }

  /** A pushed `command` ends the session; `reasonOf(reply)` names the reason, or null to ignore that reply. */
  expireOn(command, reasonOf = () => 'expired') {
    this.#expireCommand = command;
    this.#expireReason = reasonOf;
  }

  observe(commands, receive, accepts) {
    const observer = { commands, receive, accepts };
    this.#observer = observer;
    return () => { if (this.#observer === observer) this.#observer = null; };
  }

  observeOperation(commands, receive) {
    if (this.#operationObserver) throw new SessionError('busy');
    const observer = { commands, receive };
    this.#operationObserver = observer;
    return () => { if (this.#operationObserver === observer) this.#operationObserver = null; };
  }

  async close(logout, { waitForPeer = false } = {}) {
    if (this.#dropped) {
      this.#reason ??= 'closed';
      this.#resolveClose(this.#reason);
      return;
    }
    if (!this.#reason) {
      this.#reason = 'closed';
      let sentLogout = false;
      if (logout !== undefined && this.#socket.readyState === WebSocket.OPEN) {
        try {
          this.#socket.send(encodeCommand(logout, [], this.#key));
          sentLogout = true;
        } catch {
          // Closing the connection also detaches the session on the server.
        }
      }
      if (!waitForPeer || !sentLogout) this.#closeTransport();
    }
    try {
      await bounded(this.closed, undefined, CLOSE_TIMEOUT);
    } catch {
      this.#closeTransport();
      this.#finishClose();
    }
  }

  async releaseQuest(signal) {
    signal?.throwIfAborted();
    if (this.#dropped) {
      // QuestServer#exit on a socket that is already gone: Flash leaves the Quest without a reply to wait for.
      this.#reason ??= 'closed';
      this.#resolveClose(this.#reason);
      return;
    }
    this.send(2, []);
    this.#reason = 'closed';
    // QuestServer#exit sends logout and closes its own socket at once; it never waits for the server. The short wait
    // here only gives the server's own close a chance; do_logout's database writes can take longer on a remote
    // database, and a server that has not closed by then is left to finish as Flash leaves it, not reported.
    try {
      await bounded(this.closed, signal, CLOSE_TIMEOUT);
    } catch (error) {
      this.#closeTransport();
      if (signal?.aborted || error?.kind !== 'timeout') throw error;
    }
  }

  #receive(data) {
    if (this.#reason) return;
    try {
      this.#parser.push(data, (body) => {
        if (this.#reason) return;
        applySessionKey(body, this.#key);
        const reply = readReply(body);
        const waiter = this.#waiting;
        const observer = this.#operationObserver?.commands.includes(reply.command)
          ? this.#operationObserver : this.#observer;
        if (waiter?.replies.includes(reply.command) && (!waiter.accepts || waiter.accepts(readReply(body)))) {
          waiter.onReply?.(reply);
          this.#waiting = null;
          waiter.resolve(reply);
        } else if (observer?.commands.includes(reply.command) && (!observer.accepts || observer.accepts(readReply(body)))) {
          observer.receive(reply);
        } else if (reply.command === this.#expireCommand) {
          const reason = this.#expireReason(reply);
          if (reason) this.#fail(new SessionError('network'), reason);
        } else if (!this.#onPushedReply?.(reply) && waiter && !waiter.allowOther && !waiter.skip?.includes(reply.command)) {
          throw new SessionError('protocol');
        }
      });
    } catch {
      this.#fail(new SessionError('protocol'));
    }
  }

  #fail(error, reason = 'network') {
    this.#reason ??= reason;
    this.#fault ??= error;
    this.#resolveOpen(false);
    this.#waiting?.reject(this.#fault);
    if (this.#reason !== 'closed') this.#onStartupFailure?.(this.#fault);
    this.#closeTransport();
  }

  #closeTransport() {
    if (this.#socket.readyState < WebSocket.CLOSING) this.#socket.close(1000);
  }

  #finishClose(event) {
    if (this.#dropOnClose?.() && !this.#reason) {
      this.#dropped = true;
      queueMicrotask(() => this.#onDrop?.());
      this.#resolveLost();
      this.#socket.onopen = this.#socket.onmessage = this.#socket.onerror = this.#socket.onclose = null;
      this.#key?.fill(0);
      this.#key = null;
      this.#observer = null;
      this.#operationObserver = null;
      this.#onPushedReply = null;
      this.#parser.reset();
      return;
    }
    this.#cleanPeerClose = event?.wasClean === true && event.code === 1000 && this.#fault === null;
    this.#socket.onopen = this.#socket.onmessage = this.#socket.onerror = this.#socket.onclose = null;
    this.#key?.fill(0);
    this.#key = null;
    this.#observer = null;
    this.#onPushedReply = null;
    this.#parser.reset();
    this.#resolveOpen(false);
    const error = this.#fault ?? new SessionError('network');
    this.#waiting?.reject(error);
    if (this.#reason !== 'closed') this.#onStartupFailure?.(error);
    this.#resolveClose(this.#reason ?? 'network');
  }
}

function readAchievementEvent(reply, isNew) {
  const achievementId = reply.int();
  if (achievementId <= 0) throw new SessionError('protocol');
  if (isNew) return { kind: 'new-achievement', achievementId };
  const treasureType = reply.int();
  const itemId = reply.int();
  const amount = reply.int();
  const slotType = reply.int();
  if (treasureType < 0 || treasureType > 7 || itemId < 0 || amount < 0 || slotType < 0) {
    throw new SessionError('protocol');
  }
  return { kind: 'achievement', achievementId, treasureType, itemId, amount, slotType };
}

function observeAchievementReply(reply, commands, publish) {
  const { command } = reply;
  if (command === commands.updates) {
    const fields = readAchievementVectorFields(reply);
    let rows;
    try { rows = readAchievementRows(fields); } catch { return true; }
    publish({ kind: 'achievement-rows', rows });
    return true;
  }
  let event;
  if (command === commands.clear || command === commands.add) {
    event = readAchievementEvent(reply, command === commands.add);
  } else if (command === commands.fail || command === commands.drop) {
    const achievementId = reply.int();
    if (achievementId <= 0) throw new SessionError('protocol');
    event = { kind: command === commands.fail ? 'failed-achievement' : 'drop-achievement', achievementId };
  } else return false;
  reply.done();
  publish(event);
  return true;
}

function readLobbyNotices(reply) {
  const body = reply.string(LOBBY_NOTICE_MAX_BYTES, true);
  return { achievementIds: readSelectableLobbyNotices(body), rows: readOtherLobbyNotices(body) };
}

// AS3 int coercion of a split field: a missing or non-numeric field reads as 0.
function asInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number | 0 : 0;
}

// TimeFormat.toDateString(minutes), Traditional Chinese units.
function noticeDateString(minutes) {
  const parts = [];
  const day = asInt(minutes / (24 * 60));
  if (minutes >= 24 * 60) parts.push(String(day), 'D');
  const hour = asInt(minutes / 60) % 24;
  if (minutes >= 60 && hour !== 0) parts.push(String(hour), 'H');
  if (parts.length < 2) parts.push(String(asInt(minutes) % 60), 'm');
  return parts.join(' ');
}

function noticeTreasure(type, id, amount, slotType = 0) {
  return { treasureType: asInt(type), itemId: asInt(id), amount: asInt(amount), slotType: asInt(slotType) };
}

// LobbyNotice.setNotice: one LobbyNotice per listed treasure, each shown on its own panel.
function lobbyNoticeEntries(type, text) {
  const fields = text.split(',');
  const each = (rows, make) => rows.map(make);
  switch (type) {
    case LOBBY_ACHIEVEMENT_NOTICE_TYPE: {
      const achievementId = asInt(fields.shift());
      return each(fields, item => {
        const [kind, id, amount, slotType] = item.split('_');
        return { kind: 'achievement', achievementId, ...noticeTreasure(kind, id, amount, slotType) };
      });
    }
    case LOBBY_QUEST_PRESENT_NOTICE_TYPE: {
      // "6:friend name,quest ID". LobbyNotice drops a "_rename" mark from the name.
      const [friendName = '', questText = ''] = fields;
      const questId = Number(questText);
      return /^[1-9]\d{0,9}$/.test(questText) && questId <= 0x7fffffff
        ? [{ kind: 'quest-present', questId, friendName: friendName.replace('_rename', '') }] : [];
    }
    case 8: {
      const friendName = fields.shift().replace('_rename', '');
      return each(fields, item => {
        const [id, amount] = item.split('_');
        return { friendName, ...noticeTreasure(LOBBY_ITEM_TREASURE, id, amount) };
      });
    }
    case 10: {
      const friendName = fields.shift().replace('_rename', '');
      const entries = [];
      for (let i = 0; i < fields.length; i += 3) {
        entries.push({ friendName, ...noticeTreasure(fields[i], fields[i + 1], fields[i + 2]) });
      }
      return entries;
    }
    case 11: {
      const friendName = fields.shift().replace('_rename', '');
      return each(fields, item => ({ friendName, ...noticeTreasure(LOBBY_ITEM_TREASURE, item, 1) }));
    }
    case 12: {
      const friendName = fields.shift().replace('_rename', '');
      return each(fields, item => ({ friendName, ...noticeTreasure(...item.split('_')) }));
    }
    case 13: {
      // The panel names the sale's length in minutes through TimeFormat and its discount by sale type.
      const saleType = asInt(fields.shift());
      return [{ saleType, text: noticeDateString(Number(fields.shift()) / 60) }];
    }
    case 14:
    case 20:
    case 23:
      return each(fields, item => noticeTreasure(...item.split('_').slice(0, 3)));
    case 21: {
      const text = fields.shift();
      return each(fields, item => ({ text, ...noticeTreasure(...item.split('_')) }));
    }
    default:
      return [];
  }
}

// LobbyServer.scAddNotice hands the Raid rows to ProfoundNotice: they are neither shown in the Lobby nor counted.
// Every other row but the selectable records counts toward the later cs_notice_clear.
function readOtherLobbyNotices(body) {
  const rows = [];
  for (const row of body ? body.split('|') : []) {
    const separator = row.indexOf(':');
    const type = Number.parseInt(row, 10);
    if (type === LOBBY_SELECTABLE_NOTICE_TYPE || LOBBY_PROFOUND_NOTICE_TYPES.has(type)) continue;
    const text = separator >= 0 ? row.slice(separator + 1).split(':')[0] : undefined;
    const entries = text === undefined ? [] : lobbyNoticeEntries(type, text);
    rows.push({ type: Number.isSafeInteger(type) ? type : 0, entries });
  }
  return rows;
}

function readSelectableLobbyNotices(body) {
  const pending = [];
  const prefix = `${LOBBY_SELECTABLE_NOTICE_TYPE}:`;
  for (const row of body.split('|')) {
    if (Number.parseInt(row, 10) !== LOBBY_SELECTABLE_NOTICE_TYPE) continue;
    const idText = row.slice(prefix.length);
    const achievementId = Number(idText);
    // Count every row the stock server can consume, even duplicates or an invalid ID.
    pending.push(row.startsWith(prefix) && /^[1-9]\d{0,9}$/.test(idText) && achievementId <= 0x7fffffff
      ? achievementId : null);
  }
  return pending;
}

function readLobbyShopOffer(reply, articleKind, articleId) {
  const shop = reply.int();
  const rows = reply.string(128 * 1024).split(',');
  reply.done();
  if (shop !== LOBBY_NORMAL_SHOP || rows.length % 9 !== 0) throw new SessionError('protocol');
  let offer;
  for (let i = 0; i < rows.length; i += 9) {
    const fields = rows.slice(i, i + 9);
    if (fields.some(value => !/^-?\d{1,10}$/.test(value))) throw new SessionError('protocol');
    const [kind, id, unitPrice, ...coins] = fields.map(Number);
    if (kind !== articleKind || id !== articleId) continue;
    if (offer || unitPrice < 0 || unitPrice > 0x7fffffff || coins.some(value => value < 0 || value > 0x7fffffff)) {
      throw new SessionError('lobby-shop-unavailable');
    }
    offer = { unitPrice, coins };
  }
  return offer;
}

function readLobbyInventoryIds(reply, byteLimit) {
  const csv = reply.string(byteLimit, true);
  reply.done();
  if (csv === '') return [];
  const fields = csv.split(',');
  if (fields.some(value => !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 0x7fffffff)) {
    throw new SessionError('protocol');
  }
  const inventoryIds = fields.map(Number);
  if (new Set(inventoryIds).size !== inventoryIds.length) throw new SessionError('protocol');
  return inventoryIds;
}

function readLobbyDeckGrowthReply(reply, targetCardId, requiredCopies) {
  const success = reply.byte();
  const target = reply.int();
  const inventoryId = reply.int();
  const consumedInventoryIds = readLobbyInventoryIds(reply, requiredCopies * 11 - 1); // Positive i32 IDs and separators.
  if (target !== targetCardId || (success !== 0 && success !== 1)
      || (success === 1 && (inventoryId < 1 || consumedInventoryIds.length !== requiredCopies))
      || (success === 0 && (inventoryId !== 0 || consumedInventoryIds.length !== 0))) throw new SessionError('protocol');
  return { success: success === 1, inventoryId, consumedInventoryIds };
}

async function readDeckGrowthRequirements(sourceCardId, targetCardId, signal) {
  const cards = await readDeckCharacterCatalog(new Set([sourceCardId, targetCardId]), signal);
  const source = cards?.get(sourceCardId);
  const target = cards?.get(targetCardId);
  if (!source || !target) return null;
  const upgrades = source.growth?.upgrades;
  const matches = Array.isArray(upgrades) && upgrades.filter(upgrade => upgrade?.cardId === target.id);
  if (matches?.length !== 1) return null;
  // RequirementsView#growth2 lists the materials for any GrowthTree target and unlocks it when the Binder holds
  // them all. CharaCardRequirement.exchange then decides the result and what is consumed.
  const [recipe] = matches;
  const valid = list => Array.isArray(list) && list.length >= 1
    && list.every(row => validQuestCardId(row?.cardId) && Number.isInteger(row.count) && row.count >= 1 && row.count <= 127)
    && new Set(list.map(row => row.cardId)).size === list.length;
  const rows = recipe.requirements;
  if (!valid(rows)) return null;
  if (recipe.consumes === undefined) return rows;
  return valid(recipe.consumes) ? Object.assign(rows.slice(), { consumes: recipe.consumes }) : null;
}

function readLobbyLotResult(reply) {
  const articles = Array.from({ length: 3 }, () => {
    const kind = reply.byte();
    const id = reply.int();
    const count = reply.byte();
    if (kind < 0 || kind > 4 || id <= 0 || count <= 0 || (kind === 1 && count !== 1)) throw new SessionError('protocol');
    return Object.freeze({ kind, id, count });
  });
  reply.done();
  return articles;
}

function observeLobbyAvatar(reply, publish) {
  if (reply.command === LOBBY_COIN_CONSUMED_REPLY) {
    let inventoryIds;
    try {
      inventoryIds = readLobbyInventoryIds(reply, 128 * 1024);
    } catch {
      // A malformed coin reply must never confirm a waiting purchase.
    }
    publish(undefined, reply.command, undefined, { kind: 'coin-consumed', inventoryIds });
    return true;
  }
  let patch;
  let marker;
  let event;
  try {
    if (observeAchievementReply(reply, LOBBY_ACHIEVEMENT_REPLIES,
      (update) => publish(undefined, reply.command, undefined, update))) return true;
    if (reply.command === LOBBY_ERROR_REPLY) {
      // sc_error_no: the friend warnings and the refused serial are the codes with no waiting request of their own.
      const code = reply.int();
      const friend = code >= 60 && code <= 66; // readFriendWriteReply's range
      if (!friend && code !== LOBBY_SERIAL_ERROR && code !== LOBBY_COPY_CARD_ERROR) return false;
      reply.done();
      let event = { kind: 'serial-error', code };
      if (friend) event = { kind: 'friend-write', friendCode: code };
      else if (code === LOBBY_COPY_CARD_ERROR) event = { kind: 'copy-card-error', code };
      publish(undefined, reply.command, undefined, event);
      return true;
    }
    const friendWrite = readFriendWriteReply(reply, LOBBY_ERROR_REPLY);
    if (friendWrite) {
      publish(undefined, reply.command, undefined, friendWrite);
      return true;
    }
    switch (reply.command) {
      case LOBBY_SERIAL_SUCCESS_REPLY:
      case LOBBY_INFECTION_SERIAL_SUCCESS_REPLY:
        event = {
          kind: reply.command === LOBBY_SERIAL_SUCCESS_REPLY ? 'serial-success' : 'infection-serial-success',
          items: reply.string(LOBBY_SERIAL_NAMES_MAX_BYTES, true),
        };
        break;
      case LOBBY_ENERGY_REPLY: {
        const energy = reply.int();
        const energyRemainingSeconds = reply.int();
        if (energy >= 0 && energyRemainingSeconds >= 0) {
          patch = { energy, energyRemainingSeconds, energyReceivedAt: performance.now() };
        }
        break;
      }
      case LOBBY_ENERGY_MAX_REPLY: {
        const energyMax = reply.int();
        if (energyMax > 0) patch = { energyMax };
        break;
      }
      case LOBBY_FRIEND_MAX_REPLY: {
        const friendMax = reply.int();
        if (friendMax >= 0) patch = { friendMax };
        break;
      }
      case LOBBY_PART_MAX_REPLY: {
        const capacity = reply.int();
        if (capacity >= 0) event = { kind: 'part-capacity', capacity, receivedAt: performance.now() };
        break;
      }
      case LOBBY_RECOVERY_INTERVAL_REPLY: {
        const energyRecoveryInterval = reply.int();
        if (energyRecoveryInterval > 0) patch = { energyRecoveryInterval };
        break;
      }
      // The bonuses AvatarStateScene shows beside the avatar.
      case LOBBY_QUEST_MAX_REPLY: {
        const questMax = reply.int();
        if (questMax >= 0) patch = { questMax };
        break;
      }
      case LOBBY_EXP_POW_REPLY: {
        const expPow = reply.int();
        if (expPow >= 0) patch = { expPow };
        break;
      }
      case LOBBY_GEM_POW_REPLY: {
        const gemsPow = reply.int();
        if (gemsPow >= 0) patch = { gemsPow };
        break;
      }
      case LOBBY_QUEST_FIND_POW_REPLY: {
        const questFindPow = reply.int();
        if (questFindPow >= 0) patch = { questFindPow };
        break;
      }
      case LOBBY_EXP_REPLY: {
        const exp = reply.int();
        if (exp >= 0) patch = { exp };
        break;
      }
      case LOBBY_MATCH_RESULT_REPLY: {
        const point = reply.int();
        const win = reply.int();
        const lose = reply.int();
        const draw = reply.int();
        if (win >= 0 && lose >= 0 && draw >= 0) patch = { point, win, lose, draw };
        break;
      }
      case LOBBY_GEMS_REPLY: {
        const gems = reply.int();
        if (gems >= 0) {
          patch = { gems };
          event = { kind: 'gems', gems };
        }
        break;
      }
      case LOBBY_ITEM_GRANTED_REPLY:
      case LOBBY_CHARACTER_GRANTED_REPLY: {
        const inventoryId = reply.int();
        const definitionId = reply.int();
        if (inventoryId > 0 && definitionId > 0) {
          event = reply.command === LOBBY_ITEM_GRANTED_REPLY
            ? { kind: 'item', inventoryId, itemId: definitionId }
            : { kind: 'card', inventoryId, cardId: definitionId };
        }
        break;
      }
      case LOBBY_CREATE_DECK_REPLY: {
        // sc_create_deck_success: name, kind, level, exp, status, cost, max cost, "type,id,…" card set.
        const name = reply.string(LOBBY_MAX_DECK_NAME_BYTES, true);
        const [kind, level, exp, status, cost, maxCost] = Array.from({ length: 6 }, () => reply.int());
        const cardSet = reply.string(LOBBY_MAX_DECK_CARDS_BYTES, true);
        if (status >= 0 && cost >= 0) event = { kind: 'deck-created', name, deckKind: kind, level, exp, status, cost, maxCost, cardSet };
        break;
      }
      case LOBBY_ITEM_CONSUMED_REPLY: {
        const inventoryId = reply.int();
        if (inventoryId > 0) event = { kind: 'item-used', inventoryId };
        break;
      }
      case LOBBY_SLOT_GRANTED_REPLY: {
        const inventoryId = reply.int();
        const slotKind = reply.int();
        const cardId = reply.int();
        if (inventoryId > 0 && slotKind >= 0 && slotKind <= 2 && cardId > 0) {
          event = { kind: 'slot-card', inventoryId, slotKind, cardId };
        }
        break;
      }
      case LOBBY_PART_EQUIP_REPLY:
        event = { kind: 'part-equip', ...readAvatarPartEquipReply(reply), receivedAt: performance.now() };
        break;
      case LOBBY_PART_GRANTED_REPLY:
        event = { kind: 'part-grant', ...readAvatarPartGrantReply(reply), receivedAt: performance.now() };
        break;
      case LOBBY_PART_VANISH_REPLY:
        event = { kind: 'part-vanish', ...readAvatarPartVanishReply(reply) };
        break;
      case LOBBY_NOTICE_REPLY:
        event = { kind: 'selectable-notices', ...readLobbyNotices(reply) };
        break;
      // LobbyServer.scCopyCardSuccess. Its SC28 (the spent ticket) and SC31 (the new copy) arrive first.
      case LOBBY_COPY_CARD_SUCCESS_REPLY: {
        const cardId = reply.int();
        if (cardId > 0) event = { kind: 'copy-card-success', cardId };
        break;
      }
      // LobbyServer.scUpdateSaleRestTime → Avatar.updateSaleLimitRestTime.
      case LOBBY_SALE_REST_TIME_REPLY: {
        const saleType = reply.byte();
        const rest = reply.int();
        patch = { saleType, saleEndsAt: rest > 0 ? performance.now() + rest * 1000 : null };
        break;
      }
      case LOBBY_FREE_DUEL_COUNT_REPLY: {
        const freeDuelCount = reply.byte();
        if (freeDuelCount >= 0 && freeDuelCount <= 3) patch = { freeDuelCount };
        break;
      }
      case LOBBY_LEVEL_REPLY:
      case LOBBY_DECK_EXP_REPLY:
      case LOBBY_DECK_LEVEL_REPLY: {
        const value = reply.int();
        if (value >= 0) marker = value;
        break;
      }
      default:
        return false;
    }
    reply.done();
  } catch {
    // A malformed optional status update does not affect the other Lobby replies.
    return true;
  }
  if (patch || marker !== undefined || event) publish(patch, reply.command, marker, event);
  return true;
}

function authReply(reply, expected) {
  if (reply.command === expected) return reply;
  if (reply.command === 4) throw new SessionError('network');
  // sc_error_no(8): Ruby refuses a locked account (ERROR_LOCK_ACOUNT) before the challenge.
  if (reply.command === 8 && reply.int() === 8) throw new SessionError('locked', 8);
  throw new SessionError('credentials');
}

function observeInitialData(channel, signal, publishAchievement) {
  const { socket } = channel;
  const decoding = new AbortController();
  let versions;
  let profileStarted = false;
  let unsubscribe;
  channel.waitingForProfile = true;
  const received = new Promise((resolve, reject) => {
    unsubscribe = socket.observe([VERSION_COMMAND, AVATAR_COMMAND, REGISTRATION_COMMAND,
      ...Object.values(DATA_ACHIEVEMENT_REPLIES)], (reply) => {
      try {
        if (!channel.verified) throw new SessionError('protocol');
        if (reply.command === VERSION_COMMAND) {
          if (versions) throw new SessionError('protocol');
          versions = readVersions(reply);
          return;
        }
        if (!versions) throw new SessionError('protocol');
        if (observeAchievementReply(reply, DATA_ACHIEVEMENT_REPLIES, publishAchievement)) return;
        if (profileStarted) throw new SessionError('protocol');
        profileStarted = true;
        channel.recordBaselineAllowed = reply.command === AVATAR_COMMAND;
        channel.waitingForProfile = false;
        // Anchor the original relative times at frame arrival, before async inflation.
        const receivedAt = performance.now();
        readDataProfile(reply, decoding.signal).then(
          ({ questData, ...profile }) => resolve({
            versions,
            ...profile,
            questData: questData ? Object.assign(questData, { receivedAt }) : null,
          }),
          reject,
        );
      } catch (error) {
        reject(error);
      }
    });
    socket.closed.then(() => reject(new SessionError('network')));
  });
  return {
    received: bounded(received, signal),
    dispose() {
      channel.waitingForProfile = false;
      unsubscribe();
      decoding.abort();
    },
  };
}

async function confirmChannel(channel, playerId, sessionKey, signal, publishAchievement) {
  const { socket } = channel;
  await socket.open(signal);
  const negotiation = await socket.ask(0, [playerId], [0, 2], {
    signal,
    nextKey: sessionKey,
    onSend() { channel.negotiationSent = true; },
  });
  if (negotiation.command !== 0) throw new SessionError('protocol');
  const sign = negotiation.string(4);
  if (!/^\d{1,4}$/.test(sign) || negotiation.string(10) !== 'are you ok') {
    throw new SessionError('protocol');
  }
  negotiation.done();

  // This service sends the bootstrap immediately after its certificate in the same TCP stream.
  const initial = channel.port === DATA_PORT ? observeInitialData(channel, signal, publishAchievement) : null;
  try {
    const login = socket.ask(1, [channel.keepQuests ? 'quest-v1' : 'yes, ok.', sign], [1, 2], {
      signal,
      onReply(certificate) {
        if (certificate.command !== 1) throw new SessionError('protocol');
        certificate.discardString(4096);
        certificate.discardString(4096);
        certificate.done();
        channel.verified = true;
        socket.expireOn(2);
      },
    });
    const [, initialData] = await Promise.all([login, initial?.received]);
    return initialData;
  } finally {
    initial?.dispose();
  }
}

async function confirmMatchPeer(peer, channelId, playerId, sessionKey, signal, onChannelChat) {
  if (peer.service !== 'match' && peer.service !== 'chat') {
    return confirmChannel(peer, playerId, sessionKey, signal);
  }
  const isMatch = peer.service === 'match';
  const { socket } = peer;
  let unsubscribe;
  let awaitingInitialWelcome = true;
  // Ruby can send the channel acknowledgement or welcome in the certificate's TCP chunk.
  const notice = new Promise((resolve, reject) => {
    unsubscribe = socket.observe([isMatch ? MATCH_CHANNEL_JOINED_REPLY : MATCH_CHAT_WELCOME_REPLY], (reply) => {
      try {
        if (!peer.verified) throw new SessionError('protocol');
        if (!isMatch) {
          const welcome = readMatchChatWelcome(reply);
          const initial = awaitingInitialWelcome;
          awaitingInitialWelcome = false;
          onChannelChat(welcome.message, initial);
          resolve(welcome);
          return;
        }
        if (reply.uint() !== channelId) throw new SessionError('protocol');
        reply.done();
        resolve();
      } catch {
        reject(new SessionError('protocol'));
      }
    });
  });
  let initial;
  try {
    [, initial] = await Promise.all([confirmChannel(peer, playerId, sessionKey, signal), bounded(notice, signal)]);
  } finally {
    unsubscribe();
  }
  return initial;
}

function avatarRegistrationOptions(registration) {
  if (!registration) return null;
  const partGroups = AVATAR_STARTER_PART_GROUPS.map((group) => Object.freeze(
    group.filter((id) => registration.partIds.includes(id)),
  ));
  const cardIds = Object.freeze(AVATAR_STARTER_CARDS.filter((id) => registration.cardIds.includes(id)));
  if (!partGroups.every((group) => group.length) || !cardIds.length) return null;
  return Object.freeze({ partGroups: Object.freeze(partGroups), cardIds });
}

function validateAvatarName(name) {
  if (typeof name !== 'string' || name.length < 3 || name.length > 12 || /[ ",\u3000]|\*{3}|\p{Cc}|\p{Cs}/u.test(name)) {
    throw new SessionError('avatar-name-invalid');
  }
}

function avatarRegistrationFields({ name, partIds, cardId, invitedPlayerId = -1 }, { partGroups, cardIds }) {
  validateAvatarName(name);
  if (!Array.isArray(partIds) || partIds.length !== partGroups.length
      || !partGroups.every((group, index) => group.includes(partIds[index])) || !cardIds.includes(cardId)
      || !Number.isInteger(invitedPlayerId) || invitedPlayerId < -2147483648 || invitedPlayerId > 2147483647) {
    throw new SessionError('avatar-starter-invalid');
  }
  // LobbyServer.csCreateAvatar writes Player.invitedPID as a signed int: -1 without an invitation code.
  return [name, partIds.join(','), String(cardId), invitedPlayerId >>> 0];
}

const unresolvedLobbyPongs = new WeakSet();

async function finishLobbyObservation(socket, signal, onReply) {
  let sent = false;
  try {
    const pong = await socket.ask(3, [], [LOBBY_PONG], {
      signal, allowOther: true, onSend() { sent = true; }, onReply,
    });
    pong.done();
  } catch (error) {
    if (sent) unresolvedLobbyPongs.add(socket);
    throw error;
  }
}

async function requestFriendReply(socket, signal, command, fields, replyCommand, decode, matches, onSend) {
  let unsubscribe;
  const response = new Promise((resolve, reject) => {
    unsubscribe = socket.observe([replyCommand], (reply) => {
      try {
        const value = decode(reply);
        if (!matches || matches(value)) resolve(value);
      } catch {
        reject(new SessionError('protocol'));
      }
    });
  });
  try {
    signal.throwIfAborted();
    socket.send(command, fields);
    onSend();
    const value = await bounded(response, signal);
    signal.throwIfAborted();
    return value;
  } finally {
    unsubscribe();
  }
}

async function requestLibraryStory(socket, story, lifetime, onSend) {
  const controller = new AbortController();
  const signal = AbortSignal.any([lifetime, controller.signal]);
  let unsubscribe;
  const response = new Promise((resolve, reject) => {
    unsubscribe = socket.observe([DATA_LIBRARY_STORY_REPLY], (reply) => {
      void readLibraryStoryReply(reply, signal).then(value => {
        if (value.id !== story.id) return;
        if (value.title !== story.title || value.ageNo !== story.ageNo) reject(new SessionError('protocol'));
        else resolve(value);
      }, () => reject(new SessionError('protocol')));
    });
  });
  try {
    signal.throwIfAborted();
    // The original two random UTF padding fields can both be empty.
    socket.send(DATA_LIBRARY_STORY_REQUEST, ['', story.id, '']);
    onSend();
    return await bounded(response, signal);
  } finally {
    unsubscribe();
    controller.abort();
  }
}

async function requestAvatarName(socket, name, signal, markSent) {
  let unexpected = false;
  const unsubscribe = socket.observe(AVATAR_REGISTRATION_REPLIES, () => { unexpected = true; });
  try {
    const reply = await socket.ask(LOBBY_CHECK_NAME_REQUEST, [name], [LOBBY_CHECK_NAME_REPLY], {
      signal, allowOther: true, onSend: markSent,
    });
    const code = reply.int();
    reply.done();
    if (code < 0 || code > 2) throw new SessionError('protocol');
    await finishLobbyObservation(socket, signal);
    if (unexpected) throw new SessionError('protocol');
    return code;
  } finally {
    unsubscribe();
  }
}

async function submitAvatarRegistration(socket, fields, signal, { markSent, markProfile }) {
  let accepted;
  let receivedAt;
  let profileStarted = false;
  let invalid = false;
  let unsubscribe;
  const confirmation = new Promise((resolve, reject) => {
    unsubscribe = socket.observe(AVATAR_REGISTRATION_REPLIES, (reply) => {
      if (invalid) return;
      try {
        if (reply.command === LOBBY_CREATE_AVATAR_REPLY && accepted === undefined) {
          const status = reply.byte();
          reply.done();
          if (status !== 0 && status !== 1) throw new SessionError('protocol');
          accepted = status === 1;
          if (!accepted) resolve(null);
        } else if (reply.command === LOBBY_AVATAR_COMMAND && accepted && !profileStarted) {
          profileStarted = true;
          receivedAt = performance.now();
          markProfile();
          resolve(readLobbyAvatar(reply, signal));
        } else throw new SessionError('protocol');
      } catch {
        invalid = true;
        reject(new SessionError('protocol'));
      }
    });
  });
  try {
    signal.throwIfAborted();
    socket.send(LOBBY_CREATE_AVATAR_REQUEST, fields);
    markSent();
    const lost = socket.closed.then(() => { throw new SessionError('network'); });
    const profile = await bounded(Promise.race([confirmation, lost]), signal);
    // Keep watching this stage until the ordered fence and its chunk are processed.
    await finishLobbyObservation(socket, signal);
    if (invalid) throw new SessionError('protocol');
    if (profile === null) return null;
    const { avatar, questData } = profile;
    if (avatar.name !== fields[0] || avatar.level < 1 || avatar.gems < 0 || avatar.exp < 0
        || avatar.energy < 0 || avatar.energyMax < 1 || !questData || !avatar.questDecks.some(({ index }) => index === 1)) {
      throw new SessionError('protocol');
    }
    return { ...profile, questData: Object.assign(questData, { receivedAt }) };
  } finally {
    unsubscribe();
  }
}

export function canAppendDeckCharacter(card, currentCards) {
  if (!Array.isArray(currentCards) || currentCards.length >= CHARACTER_DECK_SIZE
      || !DECK_LEAD_KINDS.has((currentCards[0] ?? card)?.kind)) return false;
  return [...currentCards, card].every((entry, index, roster) => DECK_CHARACTER_KINDS.has(entry?.kind)
    && DECK_CHARACTER_IDENTITIES.every((key) => Number.isSafeInteger(entry[key]) && entry[key] > 0)
    && roster.slice(0, index).every((other) => DECK_CHARACTER_IDENTITIES.every((key) => entry[key] !== other[key])));
}

export function planDeckRosterRemoval(deck, inventoryId, slots, catalog) {
  const removed = deck?.cards?.find(row => row.inventoryId === inventoryId);
  if (!removed || deck.status !== 0 || deck.cards.length > CHARACTER_DECK_SIZE
      || deck.cards.some((row, position) => row.position !== position)) return { blocked: 'unavailable' };
  // CharaCardDeck#checkNotLastPlayerCharaCard tracks the last remaining human and monster positions.
  let player = 10;
  let monster = 10;
  for (const row of deck.cards) {
    const kind = catalog.get(row.cardId)?.kind;
    if (!DECK_CHARACTER_KINDS.has(kind)) return { blocked: 'unavailable' };
    if (row.cardId === removed.cardId) continue;
    if (DECK_LEAD_KINDS.has(kind)) player = row.position;
    else monster = row.position;
  }
  // DeckEditor.deleteDeck visits the cards from right to left and keeps the deck itself.
  const cards = player < monster ? [removed] : deck.cards.slice().reverse();
  const firstAffected = cards.at(-1).position;
  if (!Array.isArray(slots) || slots.some(slot => slot.deckIndex === deck.index && slot.deckPosition >= firstAffected
      && slot.kind !== LOBBY_WEAPON_SLOT && slot.kind !== LOBBY_EVENT_SLOT)) return { blocked: 'slots' };
  return { cards };
}

export function deckSwapBlock(deck, inventoryId, targetInventoryId, slots, catalog, eventColors) {
  if (!deck || deck.status !== 0 || deck.cards.length !== CHARACTER_DECK_SIZE
      || deck.cards.some((row, index) => row.position !== index) || inventoryId === targetInventoryId) return 'unavailable';
  const source = deck.cards.find(row => row.inventoryId === inventoryId);
  const target = deck.cards.find(row => row.inventoryId === targetInventoryId);
  if (!source || !target) return 'unavailable';
  const sourceKind = catalog.get(source.cardId)?.kind;
  const targetKind = catalog.get(target.cardId)?.kind;
  if (!DECK_CHARACTER_KINDS.has(sourceKind) || !DECK_CHARACTER_KINDS.has(targetKind)) return 'unavailable';
  if ((target.position === 0 && !DECK_LEAD_KINDS.has(sourceKind))
      || (source.position === 0 && !DECK_LEAD_KINDS.has(targetKind))) return 'monster-first';
  if (!planDeckSlotSwap(deck, source.position, target.position, slots, catalog, eventColors)) return 'slots';
  return null;
}

export function planDeckSlotSwap(deck, position, targetPosition, slots, catalog, eventColors) {
  if (!Array.isArray(slots)) return null;
  const attached = slots.filter(slot => slot.deckIndex === deck.index);
  const events = eventDeckOrder(slots).filter(row => row.deckIndex === deck.index);
  const at = (kind, index) => (kind === LOBBY_EVENT_SLOT ? events
    : attached.filter(row => row.kind === kind).sort((a, b) => a.cardId - b.cardId))
    .filter(row => row.deckPosition === index);
  if (at(1, position).length || at(1, targetPosition).length) return null;
  const dirty = new Map();
  const stage = (before, deckPosition, cardPosition = before.cardPosition) => {
    dirty.delete(before.inventoryId);
    dirty.set(before.inventoryId, { before, after: { ...before, deckPosition, cardPosition } });
  };
  for (const kind of [0, 2]) {
    for (const [from, to] of [[position, targetPosition], [targetPosition, position]]) {
      const group = at(kind, from);
      if (kind === 0 && group.length > 1) return null;
      for (const row of group) stage(row, to);
    }
  }
  // Flash resorts event positions after changing the active roster. A changed cardPosition becomes dirty last.
  for (const [index, actor] of deckWithSwappedCharacters(deck, position, targetPosition).cards.entries()) {
    const group = events.filter(row => (dirty.get(row.inventoryId)?.after ?? row).deckPosition === index);
    if (!group.length) continue;
    const mask = catalog.get(actor.cardId)?.slot;
    if (!Number.isSafeInteger(mask) || !/^[0-7]{1,8}$/.test(String(mask))) return null;
    const available = [...String(mask)].map(Number).filter(Boolean).sort((a, b) => a - b);
    while (available.length < 6) available.push(0);
    for (const row of group) {
      const color = eventColors?.get(row.cardId);
      if (!Number.isInteger(color) || color < 0 || color > 7) return null;
      let slot = available.indexOf(color);
      if (slot < 0 && color === 0) slot = available.slice(0, 6).findIndex(value => value >= 0);
      if (slot < 0) return null;
      available[slot] = -1;
      if (slot !== row.cardPosition) stage(row, index, slot);
    }
  }
  const moves = [...dirty.values()];
  return moves;
}

const DECK_EVENT_SLOT_LIMIT = 6; // EventCardDeck.SlotData.MAX and DeckEditor._EVENT_CARD_MAX.
const REGIMENT_WEAPON_PARENT_IDS = [1, 2, 3, 4, 5, 8, 10, 13, 14, 24, 25, 54, 58, 62, 66];

function weaponFitsCharacter(weapon, actor) {
  if (weapon.restriction === '') return true;
  if (weapon.restriction === 'regiment') return REGIMENT_WEAPON_PARENT_IDS.includes(actor.parentId);
  return typeof weapon.restriction === 'string' && /^[1-9]\d*(?:\|[1-9]\d*)*$/.test(weapon.restriction)
    && weapon.restriction.split('|').includes(String(actor.parentId));
}

function deckEventCells(mask) {
  if (!Number.isInteger(mask) || !/^[0-7]{1,8}$/.test(String(mask))) return null;
  const cells = [...String(mask)].map(Number).filter(Boolean).sort((a, b) => a - b);
  while (cells.length < DECK_EVENT_SLOT_LIMIT) cells.push(0);
  return cells;
}

export function orderFlashDeckSlots(rows) {
  return flashNumericSort(rows, row => row.cardId);
}

function eventDeckOrder(slots) {
  // Flash sorts its initial EventCardInventory list by definition ID, then appends new moves.
  return orderFlashDeckSlots(slots.filter(row => row.kind === LOBBY_EVENT_SLOT))
    .sort((first, second) => (first.eventOrder ?? 0) - (second.eventOrder ?? 0));
}

function planDeckSlotRemoval(deck, position, slots, catalog, eventColors, binderCardId) {
  if (!Number.isInteger(position) || deck?.cards?.[position]?.position !== position || !Array.isArray(slots)) return null;
  const affected = slots.filter(row => row.deckIndex === deck.index && row.deckPosition >= position);
  if (affected.some(row => row.kind !== LOBBY_WEAPON_SLOT && row.kind !== LOBBY_EVENT_SLOT)) return null;
  const changes = [];
  const move = (before, location) => changes.push({ before, after: { ...before, ...location } });
  const weapons = affected.filter(row => row.kind === LOBBY_WEAPON_SLOT);
  let binderWeapons = slots.filter(row => row.kind === LOBBY_WEAPON_SLOT && row.deckIndex === 0 && row.deckPosition === 0).length;
  for (const row of weapons.sort((first, second) => first.deckPosition - second.deckPosition || first.cardId - second.cardId)) {
    if (row.deckPosition === position) move(row, { deckIndex: 0, deckPosition: 0, cardPosition: binderWeapons++ });
    else move(row, { deckPosition: row.deckPosition - 1 });
  }

  const events = eventDeckOrder(slots);
  const returned = events.filter(row => row.deckIndex === deck.index && row.deckPosition === position);
  if (returned.length) {
    const binder = events.filter(row => row.deckIndex === 0 && row.deckPosition === 0);
    const cells = deckEventCells(binderCardId === null ? 0 : catalog.get(binderCardId)?.slot);
    if (!cells) return null;
    let eventOrder = binder.at(-1)?.eventOrder ?? 0;
    for (const row of [...binder, ...returned]) {
      const color = eventColors?.get(row.cardId);
      if (!Number.isInteger(color) || color < 0 || color > 7) return null;
      let target = cells.indexOf(color);
      if (target < 0 && color === 0) target = cells.slice(0, DECK_EVENT_SLOT_LIMIT).findIndex(value => value >= 0);
      if (target >= 0) cells[target] = -1;
      if (row.deckIndex !== 0) move(row, { deckIndex: 0, deckPosition: 0, cardPosition: target, eventOrder: ++eventOrder });
      else if (row.cardPosition !== target) move(row, { cardPosition: target });
    }
  }
  for (let source = position + 1; source < deck.cards.length; source += 1) {
    for (const row of events.filter(row => row.deckIndex === deck.index && row.deckPosition === source)) {
      move(row, { deckPosition: source - 1 });
    }
  }
  return changes;
}

export function planDeckRemovalEquipment(deck, cards, slots, catalog, eventColors, binderCardId) {
  if (cards.length === 1) return planDeckSlotRemoval(deck, cards[0].position, slots, catalog, eventColors, binderCardId);
  const dirty = new Map();
  let remaining = deck;
  let inventory = slots;
  // As each seat returns, Flash assigns its slots while the card is still absent from the Binder.
  for (const card of cards) {
    const moves = planDeckSlotRemoval(remaining, card.position, inventory, catalog, eventColors, binderCardId);
    if (!moves) return null;
    for (const { before, after } of moves) {
      const original = dirty.get(before.inventoryId)?.before ?? before;
      dirty.delete(before.inventoryId);
      dirty.set(before.inventoryId, { before: original, after });
    }
    inventory = applyDeckSlotMoves(inventory, moves);
    binderCardId ??= card.cardId;
    remaining = { ...remaining, cards: remaining.cards.slice(0, card.position) };
  }
  // DeckEditor.save writes weapons before events, each in its own dirty order.
  return [...dirty.values()].sort((first, second) => first.before.kind - second.before.kind);
}

export function deckSlotCardCost(row, definition) {
  const cost = definition?.cardCost;
  if (!row || !Number.isSafeInteger(cost) || cost < 0) return null;
  if (row.kind !== LOBBY_WEAPON_SLOT || row.combined === false) return cost;
  const data = row.combinedData;
  // Every combined weapon master (generic 9000-9005 and the dedicated 10000s) uses the same deck_cost rule.
  if (row.combined !== true || definition.weaponType !== 2 || typeof definition.restriction !== 'string'
      || !hasCombinedWeaponBaseShape(data, definition.restriction)) return null;

  // CharaCardSlotInventory#deck_cost adds its combined base-stat tiers to the master cost.
  const total = data.base.reduce((sum, value) => sum + value, 0);
  return cost + [3, 6, 9].filter(threshold => total > threshold).length;
}

function hasCombinedWeaponBaseShape(data, restriction) {
  return (data?.restriction === undefined || data.restriction === restriction)
    && Array.isArray(data?.base) && data.base.length === 4
    && Array.from(data.base).every(value => Number.isInteger(value) && value >= -2 && value <= 9)
    && Number.isInteger(data.level) && data.level >= 1 && data.level <= 20 && Number.isInteger(data.exp) && data.exp >= 1;
}

export function getSynthesisPassiveId(passIndex) {
  return Number.isInteger(passIndex) && passIndex >= 0 ? SYNTHESIS_ADDED_PASSIVE_IDS[passIndex] : undefined;
}

export function isLobbyCrestWeapon(cardId) {
  return SYNTHESIS_SINGLE_CREST_RESULTS.get(SYNTHESIS_MARS_CREST_ID).has(cardId)
    || SYNTHESIS_SINGLE_CREST_RESULTS.get(SYNTHESIS_HAUMEA_CREST_ID).has(cardId);
}

export function removedDeckSlotCost(changes, definitions) {
  let total = 0;
  for (const { before, after } of changes) {
    if (before.deckIndex === 0 || after.deckIndex !== 0) continue;
    const cost = deckSlotCardCost(before, definitions?.get(before.kind)?.get(before.cardId));
    if (cost === null) return null;
    total += cost;
  }
  return total;
}

export function planDeckSlotEdit(deck, slots, { inventoryId, kind, deckPosition, direction, binderCardId }, catalog, slotCatalog) {
  if (!deck || deck.status !== 0 || !Number.isInteger(deck.index) || deck.index < 1 || deck.index > 127
      || !Number.isInteger(deckPosition) || deckPosition < 0 || deckPosition >= CHARACTER_DECK_SIZE
      || !Array.isArray(slots) || (kind !== LOBBY_WEAPON_SLOT && kind !== LOBBY_EVENT_SLOT)
      || (direction !== 'equip' && direction !== 'unequip')) return null;
  const card = slots.find(row => row.inventoryId === inventoryId && row.kind === kind);
  const actorRow = deck.cards.find(row => row.position === deckPosition);
  const actor = actorRow && catalog?.get(actorRow.cardId);
  const definition = card && slotCatalog?.get(card.cardId);
  const equip = direction === 'equip';
  if (!card || !actor || !definition || (equip ? card.deckIndex !== 0
    : card.deckIndex !== deck.index || card.deckPosition !== deckPosition)) return null;
  const sameKind = kind === LOBBY_EVENT_SLOT ? eventDeckOrder(slots) : slots.filter(row => row.kind === kind);
  const group = (index, position) => sameKind.filter(row => row.deckIndex === index && row.deckPosition === position);
  const attached = group(deck.index, deckPosition);
  if (kind === LOBBY_WEAPON_SLOT) {
    const eligible = card.combined === false ? definition.weaponType === 0 : deckSlotCardCost(card, definition) !== null;
    if (!eligible || (equip && (attached.length || !weaponFitsCharacter(definition, actor)))) return null;
    // WeaponCardDeck.addWeaponCardInventory counts every Binder weapon; the wire keeps only its low byte.
    const cardPosition = equip ? 0 : group(0, 0).length;
    return [{ before: card, after: { ...card, deckIndex: equip ? deck.index : 0,
      deckPosition: equip ? deckPosition : 0, cardPosition } }];
  }

  const dirty = new Map();
  function stage(before, changes) {
    const after = { ...(dirty.get(before.inventoryId)?.after ?? before), ...changes };
    dirty.delete(before.inventoryId);
    dirty.set(before.inventoryId, { before, after });
  }
  function reallocate(rows, cells, binder = false) {
    for (const row of rows) {
      const color = slotCatalog.get(row.cardId)?.color;
      if (!Number.isInteger(color) || color < 0 || color > 7) return false;
      let position = cells.indexOf(color);
      if (position < 0 && color === 0) position = cells.slice(0, DECK_EVENT_SLOT_LIMIT).findIndex(value => value >= 0);
      if (position >= 0) cells[position] = -1;
      else if (!binder) return false;
      if (row.cardPosition !== position) stage(row, { cardPosition: position });
    }
    return true;
  }

  const cells = deckEventCells(actor.slot);
  if (!cells) return null;
  const siblings = attached.filter(row => row !== card);
  if (!reallocate(siblings, cells)) return null;
  if (equip) {
    if (attached.length >= DECK_EVENT_SLOT_LIMIT) return null;
    const open = cells.slice(0, DECK_EVENT_SLOT_LIMIT);
    if (definition.color === 0 ? !open.some(value => value >= 0) : !open.includes(definition.color)) return null;
    const eventOrder = (siblings.at(-1)?.eventOrder ?? 0) + 1;
    stage(card, { deckIndex: deck.index, deckPosition, eventOrder });
    if (!reallocate([card], cells)) return null;
  } else {
    const binderMask = binderCardId === null ? 0 : catalog?.get(binderCardId)?.slot;
    const binderCells = deckEventCells(binderMask);
    if (!binderCells) return null;
    const binder = group(0, 0);
    const eventOrder = (binder.at(-1)?.eventOrder ?? 0) + 1;
    stage(card, { deckIndex: 0, deckPosition: 0, eventOrder });
    if (!reallocate([...binder, card], binderCells, true)) return null;
  }
  return [...dirty.values()];
}

export function applyDeckSlotMoves(slots, moves) {
  const changed = new Map(moves.map(({ before, after }) => [before.inventoryId, Object.freeze(after)]));
  return Object.freeze(slots.map(row => changed.get(row.inventoryId) ?? row));
}

export async function readDeckEventColors(ids, signal) {
  const requested = [...new Set(ids)];
  const known = new Map();
  for (let offset = 0; offset < requested.length; offset += 64) {
    const current = new Set(requested.slice(offset, offset + 64));
    const params = new URLSearchParams({ eventIds: [...current].join(',') });
    try {
      const response = await fetch(`/api/deck-character-catalog?${params}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      });
      if (!response.ok) return null;
      const { events } = await response.json();
      if (!Array.isArray(events) || events.length !== current.size) return null;
      for (const { id, color } of events) {
        if (!current.has(id) || known.has(id) || !Number.isInteger(color) || color < 0 || color > 7) return null;
        known.set(id, color);
      }
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }
  return known;
}

async function readDeckSlotCatalog(kind, ids, signal) {
  const [query, field] = kind === LOBBY_WEAPON_SLOT ? ['weaponIds', 'weapons'] : ['eventIds', 'events'];
  const requested = [...ids];
  const known = new Map();
  try {
    for (let offset = 0; offset < requested.length; offset += 64) {
      const batch = new Set(requested.slice(offset, offset + 64));
      const params = new URLSearchParams({ [query]: [...batch].join(',') });
      const response = await fetch(`/api/deck-character-catalog?${params}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      });
      if (!response.ok) return null;
      const data = await response.json();
      const rows = data[field];
      if (!Array.isArray(rows) || rows.length !== batch.size) return null;
      for (const row of rows) {
        if (!batch.has(row?.id) || known.has(row.id) || !Number.isSafeInteger(row.cardCost) || row.cardCost < 0) return null;
        known.set(row.id, row);
      }
    }
  } catch {
    signal.throwIfAborted();
    return null;
  }
  return known;
}

async function readDeckCharacterCatalog(ids, signal) {
  const params = new URLSearchParams({ ids: [...ids].join(',') });
  try {
    const response = await fetch(`/api/deck-character-catalog?${params}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
    });
    if (!response.ok) return null;
    const { cards } = await response.json();
    if (!Array.isArray(cards) || cards.length !== ids.size) return null;
    const known = new Map();
    for (const card of cards) {
      if (!ids.has(card?.id) || known.has(card.id)) return null;
      known.set(card.id, card);
    }
    return known;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

// CharaCardDeck#current_cost applies +5 per seven points below the highest base cost, up to +10.
export function deckCharacterCosts(cards, catalog) {
  const values = cards.map(row => catalog.get(row.cardId)?.deckCost);
  if (values.some(value => !Number.isSafeInteger(value))) return [];
  const high = Math.max(...values);
  return values.map((base, index) => ({
    position: cards[index].position, base, correction: Math.min(2, Math.floor((high - base) / 7)) * 5,
  }));
}

function deckWithCards(deck, cards, catalog) {
  const { cost, ...fields } = deck;
  const previousCosts = deckCharacterCosts(deck.cards, catalog);
  const updatedCosts = deckCharacterCosts(cards, catalog);
  const subtotal = rows => rows.reduce((sum, row) => sum + row.base + row.correction, 0);
  if (Number.isSafeInteger(cost) && previousCosts.length === deck.cards.length && updatedCosts.length === cards.length) {
    // Editing the roster changes character costs while preserving unaffected equipment costs.
    fields.cost = cost - subtotal(previousCosts) + subtotal(updatedCosts);
  }
  return Object.freeze({ ...fields, cards: Object.freeze(cards) });
}

export function deckWithAppendedCharacter(deck, placed, catalog) {
  return deckWithCards(deck, [...deck.cards, placed], catalog);
}

export function deckWithoutCharacters(deck, cards, catalog, slotCost = 0) {
  const removed = new Set(cards.map(row => row.inventoryId));
  const remaining = deck.cards.filter(row => !removed.has(row.inventoryId))
    .map((row, position) => row.position === position ? row : Object.freeze({ ...row, position }));
  const changed = deckWithCards(deck, remaining, catalog);
  if (!remaining.length) return Object.freeze({ ...changed, cost: 0 });
  if (slotCost === 0 || !Number.isSafeInteger(changed.cost)) return changed;
  const { cost, ...fields } = changed;
  return Object.freeze(slotCost === null ? fields : { ...fields, cost: cost - slotCost });
}

export function deckWithSwappedCharacters(deck, position, targetPosition) {
  const cards = [...deck.cards];
  cards[position] = Object.freeze({ ...deck.cards[targetPosition], position });
  cards[targetPosition] = Object.freeze({ ...deck.cards[position], position: targetPosition });
  return Object.freeze({ ...deck, cards: Object.freeze(cards) });
}

async function readQuestVanguardReward(deck, signal) {
  const roster = deck.cards.slice().sort((first, second) => first.position - second.position);
  const known = await readDeckCharacterCatalog(new Set(roster.map(({ cardId }) => cardId)), signal);
  if (!known || [...known.values()].some(({ kind }) => !Number.isInteger(kind))) return null;
  const vanguard = roster.map(({ cardId }) => known.get(cardId)).find(({ kind }) => QUEST_VANGUARD_KINDS.has(kind));
  return validQuestCardId(vanguard?.ownCardLevel1Id) ? vanguard.ownCardLevel1Id : null;
}

function submitDeckCardMove(socket, inventoryId, destination, position, signal, markSent) {
  return submitDeckInventoryMove(socket, signal, markSent, {
    command: LOBBY_MOVE_DECK_CARD_REQUEST, fields: [inventoryId, destination, position],
    finish: LOBBY_MOVE_DECK_CARD_FINISH_REPLY, failed: LOBBY_MOVE_DECK_CARD_FAILED_REPLY,
    readRejection(reply) {
      if (reply.command !== LOBBY_ERROR_REPLY) throw new SessionError('protocol');
      const code = reply.int();
      reply.done();
      if (!DECK_EDIT_ERRORS.has(code)) throw new SessionError('protocol');
      return code;
    },
  });
}

// LobbyCommand writes card_position with ByteArray.writeByte, so a Binder rank past 127 wraps negative.
// Ruby stores the wrapped value; like Flash, the local row keeps the unwrapped rank until the next login.
function flashByte(value) {
  return ((value + 128) & 255) - 128;
}

function submitDeckSlotMove(socket, { before, after }, signal, markSent) {
  return submitDeckInventoryMove(socket, signal, markSent, {
    command: LOBBY_MOVE_DECK_SLOT_REQUEST,
    fields: [signedByte(after.kind), after.inventoryId, signedByte(after.deckIndex), signedByte(after.deckPosition), signedByte(flashByte(after.cardPosition))],
    finish: LOBBY_MOVE_DECK_SLOT_FINISH_REPLY, failed: LOBBY_MOVE_DECK_SLOT_FAILED_REPLY,
    readRejection(reply) {
      if (reply.command !== LOBBY_MOVE_DECK_SLOT_FAILED_REPLY) throw new SessionError('protocol');
      const kind = reply.byte(), code = reply.int(), inventoryId = reply.int();
      const deckIndex = reply.byte(), deckPosition = reply.byte(), cardPosition = reply.byte();
      reply.done();
      // Ruby sends the returned Binder location with the untouched old seat and within-card position.
      if (![11, 12, 14, 15].includes(code) || inventoryId !== before.inventoryId || kind !== before.kind || deckIndex !== 0
          || deckPosition !== before.deckPosition || cardPosition !== flashByte(before.cardPosition)) throw new SessionError('protocol');
      return code;
    },
  });
}

async function submitDeckInventoryMove(socket, signal, markSent, { command, fields, finish, failed, readRejection }) {
  let rejection = null;
  let finished = false;
  let invalid = false;
  let unsubscribe;
  const confirmation = new Promise((resolve, reject) => {
    unsubscribe = socket.observe([LOBBY_ERROR_REPLY, finish, failed],
      (reply) => {
        if (invalid) return;
        try {
          if (finished) throw new SessionError('protocol');
          if (reply.command === finish) {
            reply.done();
            finished = true;
            resolve();
          } else if (rejection === null) {
            rejection = readRejection(reply);
          } else throw new SessionError('protocol');
        } catch {
          invalid = true;
          reject(new SessionError('protocol'));
        }
      }, (reply) => {
        if (reply.command !== LOBBY_ERROR_REPLY) return true;
        // A definitive late friend error belongs to the Lobby stream, even during a deck edit.
        try { return !readFriendWriteReply(reply, LOBBY_ERROR_REPLY); } catch { return true; }
      });
  });
  try {
    signal.throwIfAborted();
    socket.send(command, fields);
    markSent();
    const lost = socket.closed.then(() => { throw new SessionError('network'); });
    await bounded(Promise.race([confirmation, lost]), signal);
    // SC67 and SC68 are unconditional. Watch through the ordered Pong for errors and duplicates.
    await finishLobbyObservation(socket, signal);
    if (invalid) throw new SessionError('protocol');
    return rejection;
  } finally {
    unsubscribe();
  }
}

function closeChannel({ socket, verified, port }) {
  // The Quest server closes after removing its registration for this player.
  return socket.close(verified ? 2 : undefined, { waitForPeer: port === QUEST_PORT });
}

async function closeSession(auth, channels) {
  await Promise.all(channels.map(closeChannel));
  // AuthServer handles logout in its disconnect callback.
  await auth?.close();
}

async function queryQuest(playerId, sessionKey, signal, read, onPushedReply) {
  const socket = new SessionSocket(QUEST_PORT, undefined, (reply) => onPushedReply?.(reply, channel));
  const channel = { socket, port: QUEST_PORT, verified: false, retained: false };
  try {
    const confirm = () => confirmChannel(channel, playerId, sessionKey, signal);
    return await read(socket, confirm, signal, channel);
  } catch (error) {
    throw error instanceof SessionError ? error : new SessionError('protocol');
  } finally {
    if (!channel.retained) await closeChannel(channel);
  }
}

async function readQuestMapList(socket, confirm, signal) {
  await confirm();
  const reply = await socket.ask(QUEST_MAP_REQUEST, [QUEST_REGION], [QUEST_MAP_REPLY], {
    signal, allowOther: true,
  });
  return readQuestMapReply(reply, QUEST_REGION);
}

async function finishQuestObservation(socket, signal, unsubscribe) {
  // Stop collecting in frame dispatch, even when later events share the Pong's chunk.
  const pong = await socket.ask(3, [], [3], { signal, allowOther: true, onReply: unsubscribe });
  pong.done();
}

async function readQuestInventoryPushes(socket, confirm, signal, { sceneChannel } = {}) {
  const rows = [];
  let sawCardCount = false;
  let invalid = false;
  const commands = sceneChannel ? [QUEST_ACTION_CARD_COUNT_REPLY, QUEST_INVENTORY_REPLY] : [QUEST_INVENTORY_REPLY];
  const unsubscribe = socket.observe(commands, (reply) => {
    if (invalid) return;
    try {
      if (sceneChannel) {
        if (!sceneChannel.verified) throw new SessionError('protocol');
        if (reply.command === QUEST_ACTION_CARD_COUNT_REPLY) {
          const count = reply.int();
          reply.done();
          if (sawCardCount || count < 0) throw new SessionError('protocol');
          sawCardCount = true;
          return;
        }
        if (!sawCardCount) throw new SessionError('protocol');
      }
      const row = readQuestInventoryReply(reply, { loginReplay: Boolean(sceneChannel), includeSender: Boolean(sceneChannel) });
      if (row.status === QUEST_PENDING) return;
      if (rows.length === MAX_QUEST_ROWS) throw new SessionError('protocol');
      rows.push(row);
    } catch {
      invalid = true;
    }
  });
  try {
    await confirm();
    // Ruby finishes the inventory resend in its login callback before handling KeepAlive.
    await finishQuestObservation(socket, signal, unsubscribe);
    if (invalid || (sceneChannel && !sawCardCount)) throw new SessionError('protocol');
    return rows;
  } finally {
    unsubscribe();
  }
}

function mergeQuestSceneRows(cachedRows, liveRows) {
  const unmatched = new Map(liveRows.map((row) => [row.inventoryId, row]));
  if (unmatched.size !== liveRows.length) throw new SessionError('protocol');
  const rows = [];
  for (const cached of cachedRows) {
    const live = unmatched.get(cached.inventoryId);
    if (live) {
      rows.push(cached.status === live.status && cached.questId === live.questId ? { ...cached, ...live } : live);
      unmatched.delete(cached.inventoryId);
    } else if (cached.status === QUEST_PENDING) {
      // The original Quest login deliberately omits pending searches; Data supplies their timers.
      rows.push(cached);
    }
  }
  rows.push(...unmatched.values());
  if (rows.length > MAX_QUEST_ROWS) throw new SessionError('protocol');
  return rows;
}

function questDiscoveryDue(row, profileReceivedAt) {
  if (row.status !== QUEST_PENDING || row.questId !== 0 || !Number.isInteger(row.findSeconds)) return null;
  const receivedAt = row.receivedAt ?? profileReceivedAt;
  if (!Number.isFinite(receivedAt)) return null;
  // SC18 restarts Flash's one-second timer and truncates the new remaining time.
  if (row.findAtUpdated) return receivedAt + (Math.max(0, row.findSeconds) + 1) * 1000;
  if (row.receivedAt !== undefined) return receivedAt + row.findSeconds * 1000 + 1;
  // Data truncates the original UTC deadline to seconds. Zero may still be within the next second.
  return receivedAt + (row.findSeconds < 0 ? 0 : (row.findSeconds + 1) * 1000);
}

async function readQuestDiscovery(socket, confirm, signal, pending) {
  // Recover a committed discovery when its original reply did not reach this session.
  const rows = await readQuestInventoryPushes(socket, confirm, signal);
  const existing = rows.find((row) => row.inventoryId === pending.inventoryId);
  if (existing) return existing.questId > 0 ? existing : null;

  return sendQuestDiscovery(socket, signal, pending);
}

async function sendQuestDiscovery(socket, signal, pending, markDispatched) {
  // Stock Ruby can reset any overdue owned quest to NEW. Only a pending search may use CS17.
  if (pending.status !== QUEST_PENDING || pending.questId !== 0) return null;
  const { inventoryId } = pending;
  let discovered = null;
  const unsubscribe = socket.observeOperation([QUEST_DISCOVERY_REPLY], (reply) => {
    try {
      const row = readQuestDiscoveryReply(reply);
      if (row.inventoryId === inventoryId && row.status === QUEST_NEW && row.questId > 0) {
        discovered ??= row;
      }
    } catch {
      // An invalid state notification cannot confirm this quest.
    }
  });
  try {
    signal.throwIfAborted();
    socket.send(QUEST_DISCOVERY_REQUEST, [inventoryId]);
    markDispatched?.();
    await finishQuestObservation(socket, signal, unsubscribe);
    return discovered;
  } finally {
    unsubscribe();
  }
}

async function sendQuestConfirmation(socket, signal, row, deckIndex, markDispatched) {
  let confirmed;
  let invalid = false;
  let settle;
  const receipt = new Promise((resolve) => { settle = resolve; });
  const unsubscribe = socket.observe([QUEST_DISCOVERY_REPLY], (reply) => {
    try {
      const update = readQuestDiscoveryReply(reply);
      if (update.inventoryId !== row.inventoryId) return;
      if (confirmed || update.questId !== row.questId || update.status !== QUEST_UNSOLVED) invalid = true;
      else confirmed = update;
    } catch {
      invalid = true;
    }
    settle();
  });
  try {
    signal.throwIfAborted();
    socket.send(QUEST_CONFIRM_REQUEST, [row.inventoryId, signedByte(deckIndex)]);
    markDispatched();
    await bounded(receipt, signal);
    if (invalid) throw new SessionError('quest-confirm-uncertain');
    await finishQuestObservation(socket, signal, unsubscribe);
    if (invalid) throw new SessionError('quest-confirm-uncertain');
    return confirmed;
  } finally {
    unsubscribe();
  }
}

async function submitQuestSearch(socket, confirm, signal, mapId, inventoryIds, markDispatched) {
  const existing = await readQuestInventoryPushes(socket, confirm, signal);
  const known = new Set(inventoryIds);
  for (const { inventoryId } of existing) known.add(inventoryId);
  const result = await sendQuestSearch(socket, signal, mapId, QUEST_SEARCH_TIMER, known, markDispatched);
  if (result.rejection !== undefined) return result;
  return { row: result.row, energy: result.energy.energy };
}

async function sendQuestSearch(socket, signal, mapId, timerIndex, known, markDispatched) {
  const immediate = timerIndex === 0;
  let row = null;
  let energy = null;
  let rejection = null;
  let invalid = false;
  let settle;
  const receipt = new Promise((resolve) => { settle = resolve; });
  const unsubscribe = socket.observe([QUEST_SEARCH_REPLY, QUEST_ENERGY_REPLY, QUEST_ERROR_REPLY], (reply) => {
    if (invalid) return;
    try {
      switch (reply.command) {
        case QUEST_SEARCH_REPLY: {
          const receivedAt = performance.now();
          const added = readQuestSearchReply(reply, timerIndex);
          if (!added || (immediate && known.has(added.inventoryId))) break;
          if (row || known.has(added.inventoryId) || (immediate && !energy) || rejection !== null) invalid = true;
          else row = immediate ? added : { ...added, receivedAt };
          break;
        }
        case QUEST_ENERGY_REPLY: {
          const update = readQuestEnergyReply(reply);
          // Ruby emits energy first only for instantaneous search.
          if (energy || (!immediate && !row) || rejection !== null) invalid = true;
          else energy = { ...update, receivedAt: performance.now() };
          break;
        }
        case QUEST_ERROR_REPLY: {
          const code = readQuestErrorReply(reply);
          if (row || energy || rejection !== null || !QUEST_SEARCH_ERRORS.has(code)) invalid = true;
          else rejection = code;
          break;
        }
      }
    } catch {
      invalid = true;
    }
    if (invalid || rejection !== null || (row && energy)) settle();
  });
  try {
    signal.throwIfAborted();
    socket.send(QUEST_SEARCH_REQUEST, [mapId, timerIndex]);
    markDispatched();
    const lost = socket.closed.then(() => { throw new SessionError('network'); });
    await bounded(Promise.race([receipt, lost]), signal);
    if (invalid) throw new SessionError('search-uncertain');
    await finishQuestObservation(socket, signal, unsubscribe);
    if (!invalid && rejection !== null && !row) return { rejection };
    if (!invalid && rejection === null && row && energy !== null) return { row, energy };
    throw new SessionError('search-uncertain');
  } finally {
    unsubscribe();
  }
}

function isStartableQuest(row, allowGift = false) {
  return row?.questId > 0 && (row.status === QUEST_NEW || row.status === QUEST_UNSOLVED
    || (allowGift && row.status === QUEST_PRESENTED));
}

async function submitQuestStart(socket, confirm, signal, selected, deckIndex, markDispatched) {
  const rows = await readQuestInventoryPushes(socket, confirm, signal);
  const current = rows.find(({ inventoryId }) => inventoryId === selected.inventoryId);
  if (!isStartableQuest(current) || current.questId !== selected.questId) {
    throw new SessionError('quest-start-unavailable');
  }
  return sendQuestStart(socket, signal, selected, deckIndex, markDispatched);
}

async function sendQuestStart(socket, signal, selected, deckIndex, markDispatched) {
  let energy = null;
  let deleted = false;
  let acknowledged = false;
  let duplicate = false;
  let unsubscribe;
  const notification = new Promise((resolve, reject) => {
    unsubscribe = socket.observe([QUEST_ENERGY_REPLY, QUEST_DISCOVERY_REPLY, QUEST_DELETED_REPLY, QUEST_ERROR_REPLY], (reply) => {
      if (acknowledged) {
        try {
          duplicate ||= reply.command === QUEST_DISCOVERY_REPLY
            ? readQuestDiscoveryReply(reply).inventoryId === selected.inventoryId
            : reply.command !== QUEST_DELETED_REPLY || readQuestDeletedReply(reply) === selected.inventoryId;
        } catch {
          duplicate = true;
        }
        return;
      }
      try {
        switch (reply.command) {
          case QUEST_ENERGY_REPLY:
            if (energy !== null) throw new SessionError('protocol');
            energy = { ...readQuestEnergyReply(reply), energyReceivedAt: performance.now() };
            break;
          case QUEST_DISCOVERY_REPLY: {
            const row = readQuestDiscoveryReply(reply);
            if (row.inventoryId !== selected.inventoryId) break;
            if (row.questId !== selected.questId || row.status !== QUEST_IN_PROGRESS || energy === null || deleted) {
              throw new SessionError('protocol');
            }
            acknowledged = true;
            resolve({ row, energy: energy.energy, energyRemainingSeconds: energy.remainingSeconds,
              energyReceivedAt: energy.energyReceivedAt });
            break;
          }
          case QUEST_DELETED_REPLY:
            if (readQuestDeletedReply(reply) === selected.inventoryId) deleted = true;
            break;
          case QUEST_ERROR_REPLY: {
            const code = readQuestErrorReply(reply);
            if (!QUEST_START_ERRORS.has(code) || energy !== null || (deleted && code !== QUEST_MISSING_ERROR)) {
              throw new SessionError('protocol');
            }
            acknowledged = true;
            resolve({ rejection: code, deleted });
            break;
          }
        }
      } catch {
        acknowledged = true;
        reject(new SessionError('protocol'));
      }
    });
  });
  try {
    signal.throwIfAborted();
    socket.send(QUEST_START_REQUEST, [selected.inventoryId, signedByte(deckIndex)]);
    markDispatched();
    const interrupted = socket.closed.then(() => { throw new SessionError('network'); });
    const result = await bounded(Promise.race([notification, interrupted]), signal);
    if (result.row) {
      // The original persists the deck lock after emitting the quest-state update.
      await finishQuestObservation(socket, signal, unsubscribe);
    }
    if (duplicate) throw new SessionError('protocol');
    return result;
  } finally {
    unsubscribe();
  }
}

async function submitQuestLand(socket, signal, { inventoryId, deckIndex }, slot, markDispatched, markEncounter,
  { emptyTerrain = false, fixedGemTreasure = null, fixedTerrainGrant = null, firstLand, expectBattle = false,
    strictTerrain = false, previousProgress = 0, knowsCard, onArrival } = {}) {
  const peaceful = emptyTerrain || fixedGemTreasure !== null || fixedTerrainGrant !== null;
  const fixedTerrainTreasure = fixedGemTreasure ?? fixedTerrainGrant;
  // The rows Avatar#get_chara_card, #get_slot_card and #get_item create for this land.
  const cards = [];
  const grants = [];
  let terrainGrant = null;
  const terminal = firstLand?.nextMask === 0;
  let arrived = false;
  let encounter = null;
  let progress = null;
  let terrainReceivedAt = null;
  let finish = null;
  let deleted = false;
  let deckReset = false;
  let invalid = false;
  let gemBalance = null;
  let treasure = null;
  const map = { questFlag: null, questClearNum: null };
  let unsubscribe;
  const notification = new Promise((resolve, reject) => {
    unsubscribe = socket.observe([
      QUEST_NEXT_LAND_REPLY, QUEST_ENCOUNTER_REPLY, QUEST_DUEL_START_REPLY,
      QUEST_PROGRESS_REPLY, QUEST_FINISH_REPLY, QUEST_DELETED_REPLY, QUEST_ERROR_REPLY,
      ...(peaceful || firstLand ? [QUEST_DECK_STATE_REPLY, QUEST_DUEL_FINISH_REPLY] : []),
      ...(fixedGemTreasure || firstLand ? [QUEST_GEMS_REPLY] : []),
      ...(fixedTerrainTreasure || strictTerrain ? [QUEST_TREASURE_REPLY] : []),
      ...(fixedTerrainGrant ? [QUEST_CHARACTER_AWARD_REPLY, QUEST_ITEM_GRANTED_REPLY, QUEST_SLOT_GRANTED_REPLY] : []),
      ...(firstLand ? [QUEST_MAP_FLAG_REPLY, QUEST_MAP_CLEAR_COUNT_REPLY] : []),
    ], (reply) => {
      if (invalid) return;
      try {
        switch (reply.command) {
          case QUEST_NEXT_LAND_REPLY:
            if (arrived) throw new SessionError('protocol');
            readQuestNextLandReply(reply, slot);
            arrived = true;
            onArrival?.();
            break;
          case QUEST_ENCOUNTER_REPLY:
            if (peaceful || !arrived || encounter || progress !== null || deleted) throw new SessionError('protocol');
            encounter = readQuestEncounterReply(reply);
            if (firstLand) {
              if (encounter.stage !== firstLand.stage) throw new SessionError('protocol');
              encounter.receivedAt = performance.now();
            }
            break;
          case QUEST_DUEL_START_REPLY: {
            if (!encounter) throw new SessionError('protocol');
            const duel = readQuestDuelStartReply(reply);
            unsubscribe();
            encounter = { ...encounter, duel };
            markEncounter(encounter);
            resolve({ slot, encounter, progress: null, finish: null });
            break;
          }
          case QUEST_PROGRESS_REPLY: {
            const update = readQuestProgressReply(reply);
            if (update.inventoryId !== inventoryId) break;
            if (expectBattle || !arrived || encounter || deleted || (update.progress & (1 << slot)) === 0) {
              throw new SessionError('protocol');
            }
            if ((peaceful || firstLand) && (progress !== null || (previousProgress & (1 << slot)) !== 0
                || update.progress !== (previousProgress | (1 << slot)))) {
              throw new SessionError('protocol');
            }
            progress = update.progress;
            if (strictTerrain) terrainReceivedAt = performance.now();
            if (!fixedTerrainTreasure) resolve(null); // The original callback may still settle this quest.
            break;
          }
          case QUEST_CHARACTER_AWARD_REPLY:
          case QUEST_ITEM_GRANTED_REPLY:
          case QUEST_SLOT_GRANTED_REPLY: {
            if (progress === null) throw new SessionError('protocol');
            const { type, slotType, value } = fixedTerrainGrant;
            let own;
            if (reply.command === QUEST_CHARACTER_AWARD_REPLY) {
              const card = readQuestCharacterAwardReply(reply);
              if (knowsCard?.(card.inventoryId) || cards.some(({ inventoryId }) => inventoryId === card.inventoryId)
                  || cards.length >= MAX_QUEST_ROWS) throw new SessionError('protocol');
              cards.push(card);
              own = type === QUEST_CHARACTER_TREASURE_TYPE && card.cardId === value && { card };
            } else {
              const item = reply.command === QUEST_ITEM_GRANTED_REPLY;
              const row = item ? readQuestItemReply(reply) : readQuestSlotGrantReply(reply);
              if (grants.length >= MAX_QUEST_ROWS || grants.some((grant) => grant.item === item && grant.inventoryId === row.inventoryId)) {
                throw new SessionError('protocol');
              }
              const grant = Object.freeze({ item, ...row });
              grants.push(grant);
              own = (item ? type === QUEST_ITEM_TREASURE_TYPE && row.itemId === value
                : type === QUEST_SLOT_CARD_TREASURE_TYPE && row.kind === slotType && row.cardId === value) && { grant };
            }
            // The chest's own row comes first; an achievement it completes may add others.
            if (own && !terrainGrant && !treasure) terrainGrant = own;
            break;
          }
          case QUEST_GEMS_REPLY: {
            const { value } = readQuestSettlementValueReply(reply);
            // quest_all_clear on the last land can complete an achievement that pays Gems.
            if (progress === null || (strictTerrain && !fixedTerrainGrant && !terminal && (!fixedGemTreasure || gemBalance !== null))
                || (fixedGemTreasure && !treasure
                && (gemBalance !== null || value < fixedGemTreasure.value))) throw new SessionError('protocol');
            gemBalance = value;
            break;
          }
          case QUEST_MAP_FLAG_REPLY:
          case QUEST_MAP_CLEAR_COUNT_REPLY: {
            if (!terminal || progress === null) throw new SessionError('protocol');
            const { field, value } = readQuestSettlementValueReply(reply);
            map[field] = value;
            break;
          }
          case QUEST_TREASURE_REPLY: {
            // SC25 has no inventory ID and belongs to this one outstanding, matched land entry.
            if (!fixedTerrainTreasure || treasure || (fixedGemTreasure ? gemBalance === null : !terrainGrant)) {
              throw new SessionError('protocol');
            }
            readMatchingQuestTreasure(reply, fixedTerrainTreasure);
            treasure = fixedTerrainGrant ? { ...fixedTerrainGrant, ...terrainGrant, receivedAt: performance.now() }
              : strictTerrain ? fixedGemReceipt(fixedGemTreasure, gemBalance)
              : { treasureId: fixedGemTreasure.treasureId, amount: fixedGemTreasure.value, balance: gemBalance };
            resolve(null);
            break;
          }
          case QUEST_DELETED_REPLY:
            if (readQuestDeletedReply(reply) !== inventoryId) break;
            if (encounter || ((peaceful || firstLand) && arrived && (!terminal || !deckReset))) {
              throw new SessionError('protocol');
            }
            deleted = true;
            if (!arrived) {
              unsubscribe();
              resolve({ rejection: QUEST_MISSING_ERROR, deleted });
            }
            break;
          case QUEST_FINISH_REPLY: {
            const settled = readQuestFinishReply(reply);
            if (settled.inventoryId !== inventoryId) break;
            if (!arrived || encounter || !deleted || finish || (firstLand && (!terminal || settled.result !== 0))
                || (peaceful && !terminal)) throw new SessionError('protocol');
            finish = settled;
            resolve(null);
            break;
          }
          case QUEST_DECK_STATE_REPLY: {
            const update = readQuestDeckStateReply(reply);
            if (update.deckIndex !== deckIndex) break;
            if (!terminal || progress === null || deckReset || deleted || update.status !== QUEST_IN_PROGRESS
                || update.damage.some((damage) => damage !== 0)) throw new SessionError('protocol');
            deckReset = true;
            break;
          }
          case QUEST_DUEL_FINISH_REPLY:
            throw new SessionError('protocol');
          case QUEST_ERROR_REPLY: {
            const code = readQuestErrorReply(reply);
            if (arrived || !QUEST_LAND_REJECTIONS.has(code)) throw new SessionError('protocol');
            unsubscribe();
            resolve({ rejection: code });
            break;
          }
        }
      } catch {
        invalid = true;
        reject(new SessionError('protocol'));
      }
    });
  });
  try {
    signal.throwIfAborted();
    socket.send(QUEST_NEXT_LAND_REQUEST, [inventoryId, signedByte(deckIndex), signedByte(slot)]);
    markDispatched();
    const interrupted = socket.closed.then(() => { throw new SessionError('network'); });
    const result = await bounded(Promise.race([notification, interrupted]), signal);
    if (result) return result;

    // Preserve authored land observation through the Pong's chunk to catch contradictions.
    await finishQuestObservation(socket, signal, peaceful || firstLand ? undefined : unsubscribe);
    if (invalid || (deleted && !finish) || (firstLand && Boolean(finish) !== terminal)) throw new SessionError('protocol');
    return {
      slot, encounter: null, progress, finish,
      ...(emptyTerrain ? { emptyTerrain: true } : {}),
      ...(treasure ? { [fixedTerrainGrant ? 'cardTreasure' : 'fixedGemTreasure']: treasure } : {}),
      cards, grants,
      ...(firstLand ? { gemBalance, map } : {}),
      ...(strictTerrain ? { terrainReceivedAt } : {}),
    };
  } finally {
    unsubscribe();
  }
}

function validQuestCardId(cardId) {
  return Number.isInteger(cardId) && cardId > 0 && cardId <= 0x7fffffff;
}

function validQuestSlot(slot) {
  return Number.isInteger(slot) && slot >= 0 && slot < QUEST_LAND_SLOTS;
}

function questRun() {
  return {
    positions: null, progress: null, damage: null,
    avatar: { exp: null, gems: null, level: null, energy: null, energyMax: null },
    map: { questFlag: null, questClearNum: null },
    awards: new Map(),
  };
}

async function readQuestRoute(questId, signal) {
  // A Match or Raid duel carries quest 0: there is no route to read.
  if (!(questId > 0)) return null;
  const params = new URLSearchParams({ id: String(questId) });
  const response = await fetch(`/api/quest-catalog?${params}`, { signal });
  if (!response.ok) return null;
  const { quests } = await response.json();
  if (signal.aborted || !Array.isArray(quests) || quests.length !== 1 || quests[0].id !== questId) return null;
  const { positions, mapId, kind, mapClearTarget } = quests[0];
  const ordinaryMap = Number.isInteger(mapId) && mapId >= 1 && mapId <= MAX_QUEST_MAP_ID;
  const standardTerrain = ordinaryMap || mapId === EX_MOONLAND_MAP_ID;
  if (!Array.isArray(positions) || positions.length > QUEST_LAND_SLOTS) return null;
  const nodes = new Map();
  for (const { slot, id, name, caption, stage, nextMask, enemyId, eventNo, emptyTerrain, fixedGemTreasure,
    fixedBattleGemTreasure, fixedCharacterTreasure, fixedGrantTreasure, ownCardTreasure, bonusGameTreasure, nextSlots } of positions) {
    if (!validQuestSlot(slot) || nodes.has(slot) || !validQuestCardId(id) || typeof name !== 'string'
        || typeof caption !== 'string' || !Array.isArray(nextSlots) || nextSlots.length > 3
        || new Set(nextSlots).size !== nextSlots.length || nextSlots.some((next) => !validQuestSlot(next)
          || Math.floor(next / 3) !== Math.floor(slot / 3) + 1)) return null;
    nodes.set(slot, {
      slot, id, name, caption, enemyId: validQuestCardId(enemyId) ? enemyId : null,
      stage: Number.isInteger(stage) && stage >= 0 && stage <= 127 ? stage : null,
      nextMask: Number.isInteger(nextMask) && nextMask >= 0 && nextMask <= 7 ? nextMask : null,
      emptyTerrain: standardTerrain && emptyTerrain === true && enemyId === 0,
      fixedGemTreasure: standardTerrain && emptyTerrain === false && enemyId === 0
        ? verifiedFixedTreasure(fixedGemTreasure, QUEST_GEM_TREASURE_TYPE) : null,
      // A land without an enemy hands its chest over on arrival: SC13, SC12 or SC11, then SC25.
      fixedTerrainGrant: standardTerrain && emptyTerrain === false && enemyId === 0 && eventNo === 0
        ? verifiedFixedTreasure(fixedCharacterTreasure, QUEST_CHARACTER_TREASURE_TYPE) ?? (fixedGrantTreasure?.slotType <= 2
          ? verifiedFixedTreasure(fixedGrantTreasure, fixedGrantTreasure.type === QUEST_ITEM_TREASURE_TYPE
            ? QUEST_ITEM_TREASURE_TYPE : QUEST_SLOT_CARD_TREASURE_TYPE) : null) : null,
      fixedBattleGemTreasure: ordinaryMap && eventNo === 0 && validQuestCardId(enemyId)
        ? verifiedFixedTreasure(fixedBattleGemTreasure, QUEST_GEM_TREASURE_TYPE) : null,
      fixedCharacterTreasure: (ordinaryMap || mapId === EX_SHADOWLAND_MAP_ID) && validQuestCardId(enemyId)
        ? verifiedFixedTreasure(fixedCharacterTreasure, QUEST_CHARACTER_TREASURE_TYPE) : null,
      // TG_SLOT_CARD and TG_AVATAR_ITEM: Avatar#get_slot_card sends SC12 and Avatar#get_item SC11 before the chest.
      fixedGrantTreasure: (ordinaryMap || (mapId === EX_SHADOWLAND_MAP_ID
        && fixedGrantTreasure?.type === QUEST_SLOT_CARD_TREASURE_TYPE))
        && validQuestCardId(enemyId) && fixedGrantTreasure?.slotType <= 2
        ? verifiedFixedTreasure(fixedGrantTreasure, fixedGrantTreasure.type === QUEST_ITEM_TREASURE_TYPE
          ? QUEST_ITEM_TREASURE_TYPE : QUEST_SLOT_CARD_TREASURE_TYPE) : null,
      ownCardTreasure: ordinaryMap && eventNo === 0 && nextMask > 0 && validQuestCardId(enemyId)
        && ownCardTreasure?.slotType === 1 && ownCardTreasure.value === 1
        ? verifiedFixedTreasure(ownCardTreasure, QUEST_OWN_CARD_TREASURE_TYPE) : null,
      bonusGameTreasure: ordinaryMap && eventNo === 0 && validQuestCardId(enemyId)
        && bonusGameTreasure?.slotType === 1 && bonusGameTreasure.value <= 8
        ? verifiedFixedTreasure(bonusGameTreasure, QUEST_BONUS_GAME_TREASURE_TYPE) : null,
      mapId, questKind: kind, mapClearTarget,
      nextSlots,
    });
  }
  if (positions.some(({ nextSlots }) => nextSlots.some((slot) => !nodes.has(slot)))) return null;
  return nodes;
}

function verifiedFixedTreasure(treasure, expectedType) {
  if (!treasure || typeof treasure !== 'object') return null;
  const { treasureId, type, slotType, value } = treasure;
  if (!validQuestCardId(treasureId) || type !== expectedType || !validQuestCardId(value)
      || !Number.isInteger(slotType) || slotType < 0 || slotType > 0x7fffffff) return null;
  return { treasureId, type, slotType, value };
}

function readMatchingQuestTreasure(reply, expected) {
  const { type, slotType, value } = readQuestTreasureReply(reply);
  if (type !== expected.type || slotType !== expected.slotType || value !== expected.value) throw new SessionError('protocol');
}

function fixedGemReceipt(treasure, balance) {
  return { ...treasure, amount: treasure.value, balance, receivedAt: performance.now() };
}

function expectedTreasureMapUpdate(land, map) {
  const { mapId, questKind, mapClearTarget } = land;
  const { questFlag, questClearNum } = map;
  if (!Number.isInteger(questFlag) || !Number.isInteger(questClearNum) || !Number.isInteger(questKind)) return null;
  if (questFlag + 1 !== mapId) return { questFlag: null, questClearNum: null };
  if (questKind === QUEST_BOSS_KIND) {
    if (!Number.isInteger(mapClearTarget) || mapClearTarget < 0) return null;
    if (questClearNum >= mapClearTarget) return { questFlag: mapId, questClearNum: 0 };
  }
  return { questFlag: null, questClearNum: questClearNum + 1 };
}

function sameValues(first, second) {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

function activeSceneAdventure(scene) {
  return scene.adventure && scene.adventure.state !== 'finished';
}

function questSceneAdventureSnapshot(current, operation) {
  if (!current) return null;
  const { inventoryId, questId, deckIndex } = current.selected;
  return Object.freeze({
    inventoryId, questId, deckIndex, state: current.state, slot: current.slot,
    restartCount: current.restartCount ?? 0,
    progress: current.run.progress, encounter: current.encounter ?? null, finish: current.finish ?? null,
    damage: current.run.damage ? Object.freeze(current.run.damage.slice()) : null,
    emptyTerrain: current.emptyTerrain === true, fixedGemTreasure: current.fixedGemTreasure ?? null,
    ...(current.cardTreasure ? { cardTreasure: current.cardTreasure } : {}),
    ...(current.terrainReceivedAt != null ? { terrainReceivedAt: current.terrainReceivedAt } : {}),
    battle: current.state === 'encounter' ? current.battle.sceneSnapshot(operation) : null,
    ...(current.state === 'between-lands' ? { nextLands: current.nextLands ?? current.battle.outcome.nextLands } : {}),
  });
}

function freezeQuestReceipt(receipt) {
  const { avatar, map, cards, deltas, deckRestored, treasure } = receipt;
  return Object.freeze({
    ...receipt, avatar: Object.freeze(avatar), map: Object.freeze(map),
    cards: Object.freeze(cards.map((card) => Object.freeze({ ...card }))), deltas: Object.freeze(deltas),
    deckRestored: deckRestored && Object.freeze(deckRestored),
    ...(treasure ? { treasure: Object.freeze({ ...treasure,
      ...(treasure.card ? { card: Object.freeze({ ...treasure.card }) } : {}),
    }) } : {}),
  });
}

function freezeQuestEncounter(encounter) {
  const { playerCardIds, opponentCardIds, playerDamage, opponentDamage, duel } = encounter;
  return Object.freeze({
    ...encounter, playerCardIds: Object.freeze(playerCardIds.slice()), opponentCardIds: Object.freeze(opponentCardIds.slice()),
    playerDamage: Object.freeze(playerDamage.slice()), opponentDamage: Object.freeze(opponentDamage.slice()),
    duel: Object.freeze({ ...duel }),
    ...(encounter.openingDialogues ? { openingDialogues: Object.freeze({ ...encounter.openingDialogues }) } : {}),
  });
}

function nextBattleLands(positions, slot, progress) {
  const position = positions?.get(slot);
  return (position?.nextSlots ?? [])
    .filter((next) => (progress & (1 << next)) === 0)
    .map((next) => positions.get(next))
    .filter((next) => next.enemyId !== null)
    .map(({ slot, id, name, caption, enemyId }) => ({ slot, id, name, caption, enemyId }));
}

function nextSceneLands(positions, slot, progress) {
  const current = positions?.get(slot);
  return Object.freeze((current?.nextSlots ?? []).flatMap((next) => {
    const { id, name, caption, stage, nextMask, enemyId, emptyTerrain, fixedGemTreasure, fixedTerrainGrant } = positions.get(next);
    const allowed = current.nextMask & (1 << (2 - next % 3)); // Original column mask is top 4, middle 2, bottom 1.
    if (!allowed || (progress & (1 << next)) !== 0 || stage === null || nextMask === null) return [];
    const land = { slot: next, id, name, caption, enemyId, stage };
    if (enemyId !== null) return [Object.freeze(land)];
    // A land without an enemy clears on arrival: it ends the Quest there or opens the lands behind it.
    if (nextMask > 0 && !nextSceneLands(positions, next, progress | (1 << next)).length) return [];
    if (emptyTerrain) return [Object.freeze({ ...land, enemyId: 0, emptyTerrain: true })];
    if (fixedGemTreasure) return [Object.freeze({ ...land, enemyId: 0, fixedGemTreasure: Object.freeze({ ...fixedGemTreasure }) })];
    if (fixedTerrainGrant) return [Object.freeze({ ...land, enemyId: 0, fixedTerrainGrant: Object.freeze({ ...fixedTerrainGrant }) })];
    return [];
  }));
}

function observeNonCombatTerrain(socket, { inventoryId, deckIndex }, { progress, fixedGemTreasure, terrainReceivedAt }, onUncertain) {
  const commands = [QUEST_PROGRESS_REPLY, QUEST_DECK_STATE_REPLY, QUEST_DELETED_REPLY, QUEST_FINISH_REPLY,
    QUEST_NEXT_LAND_REPLY, QUEST_ENCOUNTER_REPLY, QUEST_DUEL_START_REPLY, QUEST_DUEL_FINISH_REPLY, QUEST_ERROR_REPLY];
  if (fixedGemTreasure || terrainReceivedAt != null) commands.push(QUEST_GEMS_REPLY, QUEST_TREASURE_REPLY);
  function receive(reply) {
    try {
      if (reply.command === QUEST_PROGRESS_REPLY) {
        const update = readQuestProgressReply(reply);
        if (update.inventoryId !== inventoryId || update.progress === progress) return;
      } else if (reply.command === QUEST_DECK_STATE_REPLY) {
        if (readQuestDeckStateReply(reply).deckIndex !== deckIndex) return;
      } else if (reply.command === QUEST_DELETED_REPLY) {
        if (readQuestDeletedReply(reply) !== inventoryId) return;
      } else if (reply.command === QUEST_FINISH_REPLY) {
        if (readQuestFinishReply(reply).inventoryId !== inventoryId) return;
      }
    } catch {
      // Any malformed evidence leaves the edge unavailable.
    }
    onUncertain();
  }
  let stop = socket.observe(commands, receive);
  return { resume() { stop = socket.observe(commands, receive); }, stop: () => stop() };
}

function questRoster(cardIds, damage) {
  if (cardIds.length < 1 || cardIds.length > 3) throw new SessionError('protocol');
  return {
    activeIndex: 0, // The original Entrant begins in slot zero.
    cards: cardIds.map((cardId, index) => ({
      index, cardId, seedDamage: damage[index], hp: null,
      alive: null,
    })),
  };
}

function questWeaponPower({ index, cardId }, bonus) {
  if (!bonus || !validQuestCardId(cardId)) return null;
  // CharaCardOver renders point bonuses. The intervening columns modify dice separately.
  const [nearAttack, , nearDefence, , farAttack, , farDefence] = bonus.modifiers;
  return Object.freeze({ index, cardId, nearAttack, farAttack, nearDefence, farDefence });
}

function sameQuestReward(first, second) {
  return first === second || (first && second && first.genre === second.genre && first.id === second.id && first.amount === second.amount);
}

function observeQuestBattleReward(socket, { canPlay, knowsCard, applyClaim, publish, itemInventory, mapFlag, duel }) {
  let phase = 'loading';
  let round = 0;
  let rank = null;
  let choices = Object.freeze([]);
  let baseDice = null;
  let rolledDice = null;
  let decision = null;
  let itemUse = null;
  let itemBaseDiceReceived = false;
  let claim = null;
  let append;
  let nextRank;
  let award;
  let avatar;
  let cards;
  let pending;
  let pendingItem;
  let expected = QUEST_REWARD_CANDIDATES_REPLY;
  const preludeDeadline = setTimeout(fail, TIMEOUT);

  function fail() {
    if (phase === 'uncertain') return;
    clearTimeout(preludeDeadline);
    phase = 'uncertain';
    expected = null;
    if (pendingItem?.dispatched && !pendingItem.consumed) itemInventory.block(pendingItem.item.inventoryId);
    pending?.reject(new SessionError('quest-reward-uncertain'));
    publish();
  }

  function verifyDecision(data) {
    if (data.bonus !== nextRank || (data.won && (!sameQuestReward(data.current, choices[1])
        || !sameQuestReward(data.next, append)))) throw new SessionError('protocol');
  }

  function acceptDecision(data) {
    if (data.won) choices = Object.freeze([data.current, ...choices.slice(2), data.next]);
    decision = data;
    rank = data.bonus;
    phase = 'offer';
  }

  function receiveItem(reply) {
    const { item } = pendingItem;
    if (reply.command === QUEST_ERROR_REPLY) {
      const code = readQuestErrorReply(reply);
      if (code !== QUEST_ITEM_MISSING || expected !== QUEST_ITEM_CONSUMED_REPLY) throw new SessionError('protocol');
      itemInventory.block(item.inventoryId);
      phase = 'offer';
      expected = null;
      pending.reject(new SessionError('quest-reward-item-rejected', code));
      return;
    }
    if (pendingItem.insufficient) throw new SessionError('protocol');
    if (reply.command !== expected) throw new SessionError('protocol');
    if (reply.command === QUEST_ITEM_CONSUMED_REPLY) {
      const { inventoryId } = readQuestItemReply(reply);
      if (inventoryId !== item.inventoryId) throw new SessionError('protocol');
      itemInventory.consume(inventoryId);
      pendingItem.consumed = true;
      itemUse = Object.freeze({ inventoryId, itemId: item.itemId, kind: item.kind });
      itemBaseDiceReceived = false;
      expected = QUEST_REWARD_BASE_DICE_REPLY;
      return;
    }
    if (reply.command === QUEST_REWARD_BASE_DICE_REPLY) {
      const dice = readQuestRewardReply(reply);
      if (!sameValues(dice, rolledDice)) throw new SessionError('protocol');
      pendingItem.dice = dice;
      itemBaseDiceReceived = true;
      if (item.kind === 'amend') {
        expected = QUEST_REWARD_DECISION_REPLY;
        return;
      }
    } else {
      const amended = readQuestRewardReply(reply);
      verifyDecision(amended);
      if (!amended.won) throw new SessionError('protocol');
      pendingItem.decision = amended;
    }
    // The acknowledged physical use does not prove the effect on the reward phase.
    baseDice = pendingItem.dice;
    if (item.kind === 'reroll') {
      round += 1;
      rolledDice = decision = null;
      phase = 'guess';
    } else acceptDecision(pendingItem.decision);
    expected = null;
    pending.resolve();
  }

  function received(reply) {
    const rewardReply = QUEST_REWARD_REPLIES.includes(reply.command);
    const claimUpdate = phase === 'claiming' && QUEST_REWARD_AVATAR_REPLIES.includes(reply.command);
    const itemReply = phase === 'using-item' && (rewardReply || reply.command === QUEST_ERROR_REPLY);
    if (!rewardReply && !claimUpdate && !itemReply) return false;
    if (phase === 'uncertain' || phase === 'claimed') return true;
    try {
      if (itemReply) {
        receiveItem(reply);
        publish();
        return true;
      }
      if (claimUpdate) {
        if (award || decision?.won === false) throw new SessionError('protocol');
        if (reply.command === QUEST_CHARACTER_AWARD_REPLY) {
          const card = readQuestCharacterAwardReply(reply);
          if (knowsCard(card.inventoryId) || cards.has(card.inventoryId) || cards.size >= MAX_QUEST_ROWS) {
            throw new SessionError('protocol');
          }
          cards.set(card.inventoryId, card);
        } else {
          const { field, value } = readQuestSettlementValueReply(reply);
          avatar[field] = value;
        }
        return true;
      }
      if (reply.command !== expected) throw new SessionError('protocol');
      const data = readQuestRewardReply(reply);
      switch (reply.command) {
        case QUEST_REWARD_CANDIDATES_REPLY:
          if (phase === 'loading') {
            if (!data.choices.every(Boolean)) throw new SessionError('protocol');
            choices = Object.freeze(data.choices);
            rank = data.rank;
          } else {
            if (!data.choices[0] || data.choices.slice(1).some(Boolean) || data.rank < rank) throw new SessionError('protocol');
            append = data.choices[0];
            nextRank = data.rank;
          }
          expected = QUEST_REWARD_BASE_DICE_REPLY;
          break;
        case QUEST_REWARD_BASE_DICE_REPLY:
          if (phase === 'loading') {
            clearTimeout(preludeDeadline);
            phase = 'offer';
          } else {
            if (!sameValues(data, rolledDice ?? baseDice)) throw new SessionError('protocol');
            round += 1;
            phase = 'guess';
            rolledDice = decision = null;
          }
          baseDice = data;
          expected = null;
          break;
        case QUEST_REWARD_ROLLED_DICE_REPLY:
          rolledDice = data;
          expected = QUEST_REWARD_DECISION_REPLY;
          break;
        case QUEST_REWARD_DECISION_REPLY:
          verifyDecision(data);
          acceptDecision(data);
          expected = null;
          break;
        case QUEST_REWARD_AWARD_REPLY: {
          const offered = decision?.won === false ? null : choices[0];
          if (!sameQuestReward(data.reward, offered)
              || data.inventoryIds.some((id) => knowsCard(id) || cards.has(id))
              || (offered?.genre === 0 && avatar.exp === null)
              || (offered?.genre === 1 && avatar.gems === null)) throw new SessionError('protocol');
          award = data;
          expected = QUEST_REWARD_FINAL_REPLY;
          // SC38 reports saved physical cards. SC126 settles the result separately.
          if (data.inventoryIds.length) {
            applyClaim({ cards: data.inventoryIds.map((inventoryId) => ({ inventoryId, cardId: data.reward.id })) });
          }
          break;
        }
        case QUEST_REWARD_FINAL_REPLY:
          if (!sameQuestReward(data.reward, award.reward)) throw new SessionError('protocol');
          // Original Reward#cancel after a lost guess leaves the duel's base payout untouched.
          if (decision?.won === false && (data.totalGems !== duel.totalGems || data.totalExp !== duel.totalExp
              || data.addPoint !== 0)) throw new SessionError('protocol');
          applyClaim({ avatar, cards: [...cards.values()] });
          claim = Object.freeze({ ...data, inventoryIds: award.inventoryIds });
          phase = 'claimed';
          expected = null;
          break;
      }
      if (expected === null) pending?.resolve();
      publish();
    } catch {
      fail();
    }
    return true;
  }

  function snapshot() {
    const allowed = !pending && canPlay();
    const failed = phase === 'offer' && decision?.won === false;
    const items = Object.freeze(itemInventory.available().map(({ inventoryId, itemId, blocked }) => {
      const maximumDifference = BONUS_ITEM_EFFECTS.get(itemId);
      return Object.freeze({ inventoryId, itemId, kind: maximumDifference === null ? 'reroll' : 'amend', maximumDifference,
        usable: !blocked && allowed && failed });
    }));
    return Object.freeze({ phase, round, rank, choices, baseDice, rolledDice, decision, claim, items, itemUse, itemBaseDiceReceived,
      canUseItem: items.some((item) => item.usable),
      canNext: allowed && phase === 'offer' && decision?.won !== false,
      canTake: allowed && phase === 'offer', canGuess: allowed && phase === 'guess' });
  }

  async function request(action, signal, { inventoryId, mapIndex, replay = false } = {}) {
    if (signal.aborted) throw new SessionError('cancelled');
    if (phase === 'uncertain') throw new SessionError('quest-reward-uncertain');
    if (pending) throw new SessionError('busy');
    const gate = snapshot();
    const next = action === 'next';
    const take = action === 'take';
    const usesItem = action === 'item';
    const item = usesItem && gate.items.find((owned) => owned.inventoryId === inventoryId && owned.usable);
    if (usesItem && (!item || !Number.isInteger(mapFlag) || mapFlag < 0
        || !ORDINARY_QUEST_PAGE_LAST_INDEX.some((last) => Math.min(mapFlag, last) === mapIndex))) {
      throw new SessionError('quest-reward-item-unavailable');
    }
    if (!usesItem && !(next ? gate.canNext : take ? gate.canTake : gate.canGuess && (action === 'high' || action === 'low'))) {
      throw new SessionError('quest-reward-unavailable');
    }
    const previous = phase;
    const response = new Promise((resolve, reject) => { pending = { resolve, reject }; });
    const result = bounded(response, signal);
    let sent = false;
    let refusalFence;
    let fenceController;
    try {
      if (usesItem) {
        phase = 'using-item';
        expected = QUEST_ITEM_CONSUMED_REPLY;
        const difference = Math.abs(baseDice[0] + baseDice[1] - rolledDice[0] - rolledDice[1]);
        pendingItem = { item, insufficient: item.maximumDifference !== null && difference > item.maximumDifference };
        socket.send(QUEST_ITEM_USE_REQUEST, [item.inventoryId, mapIndex]);
        pendingItem.dispatched = true;
        if (pendingItem.insufficient) {
          // Above the authored threshold Ruby restores the item and sends no outcome packet.
          fenceController = new AbortController();
          refusalFence = finishQuestObservation(socket, AbortSignal.any([signal, fenceController.signal])).then(() => {
            if (phase !== 'using-item') return;
            phase = 'offer';
            expected = null;
            pending.reject(new SessionError('quest-reward-item-insufficient'));
          }).catch((error) => pending.reject(error));
        }
      } else if (next) {
        phase = 'opening';
        expected = QUEST_REWARD_CANDIDATES_REPLY;
        if (!replay) socket.send(QUEST_REWARD_NEXT_REQUEST, []);
      } else if (take) {
        phase = 'claiming';
        expected = QUEST_REWARD_AWARD_REPLY;
        avatar = { exp: null, gems: null, level: null, energy: null };
        cards = new Map();
        if (!replay) socket.send(QUEST_REWARD_TAKE_REQUEST, []);
      } else {
        phase = 'rolling';
        expected = QUEST_REWARD_ROLLED_DICE_REPLY;
        if (!replay) socket.send(action === 'high' ? QUEST_REWARD_HIGH_REQUEST : QUEST_REWARD_LOW_REQUEST, []);
      }
      sent = true;
      publish();
      await result;
      signal.throwIfAborted();
      if (phase === 'uncertain') throw new SessionError('quest-reward-uncertain');
      socket.assertOpen();
    } catch (error) {
      if (phase === 'claimed') throw error;
      if (sent) {
        if (error.kind === 'quest-reward-item-rejected' || error.kind === 'quest-reward-item-insufficient') throw error;
        fail();
        throw new SessionError('quest-reward-uncertain');
      }
      phase = previous;
      expected = null;
      pending.reject(error);
      await result.catch(() => {});
      throw error;
    } finally {
      if (fenceController) {
        fenceController.abort();
        await refusalFence;
      }
      pending = null;
      pendingItem = null;
      publish();
    }
  }

  return { received, snapshot, request, stop: () => clearTimeout(preludeDeadline),
    invalidate() { if (phase !== 'claimed' && phase !== 'uncertain') fail(); } };
}

function observeQuestBattle(socket, { inventoryId, questId, deckIndex }, slot, encounter, run, applySettlement, onStateChange, continuation,
  gameDuel) {
  const land = continuation && run.positions?.get(slot);
  const ownCardTreasure = land?.ownCardTreasure && { ...land.ownCardTreasure, value: continuation.ownCardLevel1Id };
  const characterTreasure = land?.fixedCharacterTreasure ?? ownCardTreasure;
  const fixedBattleGemTreasure = land?.fixedBattleGemTreasure;
  const bonusGameTreasure = land?.bonusGameTreasure;
  const grantTreasure = characterTreasure ? null : land?.fixedGrantTreasure;
  const fixedTreasure = characterTreasure ?? grantTreasure ?? fixedBattleGemTreasure;
  const treasureMap = (fixedTreasure || bonusGameTreasure) && land.nextMask === 0
    ? expectedTreasureMapUpdate(land, continuation.mapBefore) : null;
  // A Watch spectator reads the host's side as masked draws and drops and never sends a request.
  const audience = gameDuel?.audience === true;
  const masked = { masked: audience };
  // Watch timers pace a replay that can lag the live duel, so a late event cannot void what the spectator sees.
  const expire = () => { if (!audience) uncertain(); };
  // Each masked host card gets its own negative stand-in so the views can track it; a reveal carries the real ID.
  let maskedCardSequence = 0;
  const unmask = (deal) => (audience ? { ...deal, cards: deal.cards.map((card) => (card.id === 0
    ? { ...card, id: -(++maskedCardSequence) } : card)) } : deal);
  let treasureStage = 'progress';
  let treasureCard;
  let treasureGrant;
  // Items and slot cards this settlement created, the chest's own and any an achievement added.
  const grants = [];
  let duelGemBalance = null;
  let treasureBalance;
  let treasure;
  let phase = audience ? 'preparing' : 'encounter';
  let turn = null;
  let startDistance = null;
  let visibleDistance = encounter.duel.distance;
  let direction = null;
  let constraint = 0;
  const constraintLog = [];
  let constraintSequence = 0;
  // Duel._overrideActionCards, with the mark an ActionCardClip keeps after a reset until its card is wiped.
  const cardValues = new Map();
  // Arrival order of each card's latest per-card command (SC value update, SC lock): Flash shows them one queued
  // command at a time, so a view spaces cards that changed together by their command distance.
  let replyOrdinal = 0;
  const cardCommandOrder = new Map();
  // Entrant#card_lock: hand cards the server refuses to play or turn until sc_clear_card_locks_event.
  const lockedCards = new Set();
  let cardsMax = 5; // Entrant's default cards_max
  // Duel.setTurn: a skill moved the server's turn count ahead. `turn` keeps counting the turns played, and the
  // offset gives the number the server and the HUD show.
  let turnOffset = 0;
  let ready = null;
  let result = null;
  let hand = null;
  let opponentQuit;
  let moveTable = null;
  let exchange = null;
  let sceneCombat = null;
  let exchangeHistory = Object.freeze([]);
  const handDiscards = [];
  const usedCards = [];
  const extraDeals = [];
  const extraDeckRebuilds = [];
  let handDiscardSequence = 0;
  let deckRebuildSequence = 0;
  let previousExchange = null;
  let characterChange = null;
  let lastCharacterChange = null;
  const roster = {
    player: questRoster(encounter.playerCardIds, encounter.playerDamage),
    opponent: questRoster(encounter.opponentCardIds, encounter.opponentDamage),
  };
  const passiveBadges = { player: [], opponent: [] };
  const passiveLog = [];
  let passiveLogSequence = 0;
  // Status changes in arrival order. The scene replays them at the point its own presentation has reached.
  let buffEvents = Object.freeze([]);
  let bonusEvents = Object.freeze([]);
  // Trap marks and triggers in arrival order; StandChara plays them without holding the view sequence.
  let trapEvents = Object.freeze([]);
  let standFormEvents = Object.freeze([]);
  // Traps and stand forms share one arrival order: Flash queues both in the view sequence where they arrived.
  let fieldEventOrder = 0;
  let fogShown = false;
  let hitPointEvents = Object.freeze([]);
  const weaponBonuses = {
    player: roster.player.cards.map(() => null),
    opponent: roster.opponent.cards.map(() => null),
  };
  const weaponPowers = {
    player: weaponBonuses.player.slice(),
    opponent: weaponBonuses.opponent.slice(),
  };
  for (const [side, { activeIndex, cards }] of Object.entries(roster)) {
    bindPassiveActor(side, activeIndex, cards[activeIndex].cardId);
  }
  const changedHp = new Set();
  let transformBaseHp = null;
  // SC112/SC111 that a knockout inside the move phase (poison) raises before SC48; they open the first exchange.
  let settlingTransforms = [];
  const readyFeats = new Set();
  // Each change of the ready set in arrival order. A battle view replays it one queued command at a time, as Flash's
  // FeatInfo handlers change one skill name per command; `command` marks the ones that are their own SC reply.
  const featReadyLog = [];
  let featReadySequence = 0;
  function logReady(kind, featId, command = false) {
    featReadyLog.push(Object.freeze({ sequence: ++featReadySequence, kind, featId, command, order: replyOrdinal }));
    if (featReadyLog.length > 256) featReadyLog.splice(0, featReadyLog.length - 256);
  }
  const usedFeats = [];
  const unrevealedFeats = [];
  let featSequence = 0;
  let presentationOrder = 0;
  const catalogRequests = new AbortController();
  const eventCards = new Map();
  const eventHeals = new Map();
  const eventNumbers = new Map();
  let recoveryDrop;
  let playerChance;
  let opponentChance;
  let chancePlacement;
  let moveDeckProof;
  const loadingEventCards = new Set();
  let duelFinish = null;
  let outcomeDuel = null;
  let outcomeState = null;
  let outcomeReceipt = null;
  let reward = null;
  let outcomeDeadline;
  let landFence;
  let outcomeNextLands = Object.freeze([]);
  let questFinish = null;
  let questDeleted = false;
  // QuestController#sc_dialogue_info_update rows after a story Quest's win: QuestStoryScene reads them in order.
  const storyDialogues = [];
  let settlement = null;
  const { avatar: settlementAvatar, map: settlementMap, awards } = run;
  const previousProgress = run.progress ?? 0;
  let progress = null;
  let arrivedDamage = null;
  let routeRequests = 0;
  let loadingRoute = false;
  let nextCombatReply;
  let combatDeadline;
  let readyParts = {};
  let readyStep = 0;
  let draw = null;
  let pending = null;
  let opponentHeldCount = null;
  let opponentMoveCount = null;
  let movePoints = null;
  let moveActiveCardIds = null;
  let publicMoveDistance = null;
  let moveSubmitted = false;
  // SC37 for this player without its own commit: Ruby marked the fallen side done as Move started.
  let serverMoveDone = false;
  const moveHeals = [];
  let moveStartedAt = null;
  let moveDeadline;
  let settlementTimer;
  let publishedPhase = phase;
  let publishedTurn = turn;
  let publishedOpponentHeldCount = opponentHeldCount;
  let publishedOpponentMoveCount = opponentMoveCount;
  let publishedCombatPhase = null;

  function publishBattlePhase(combatChanged = false) {
    const combatPhase = sceneCombat?.exchange.phase ?? null;
    if (!onStateChange || (!combatChanged && phase === publishedPhase && turn === publishedTurn
        && opponentHeldCount === publishedOpponentHeldCount && opponentMoveCount === publishedOpponentMoveCount
        && combatPhase === publishedCombatPhase)) return;
    publishedPhase = phase;
    publishedTurn = turn;
    publishedOpponentHeldCount = opponentHeldCount;
    publishedOpponentMoveCount = opponentMoveCount;
    publishedCombatPhase = combatPhase;
    onStateChange();
  }

  // A masked reserve disclosed by SC42: its HP is the card's own, less the opening damage and whatever arrived
  // between the disclosure and this lookup.
  async function loadRevealedHp(card) {
    const { cardId } = card;
    card.revealDelta = 0;
    if (!onStateChange || !validQuestCardId(cardId)) return;
    const signal = AbortSignal.any([catalogRequests.signal, AbortSignal.timeout(3500)]);
    const response = await fetch(`/api/quest-character-cards?${new URLSearchParams({ ids: String(cardId) })}`, { signal });
    if (!response.ok) return;
    const { cards } = await response.json();
    const base = Array.isArray(cards) && cards.length === 1 && cards[0].id === cardId ? cards[0].hp : null;
    if (signal.aborted || !Number.isInteger(base) || base < 0 || card.cardId !== cardId || card.hp !== null
        || !Number.isInteger(card.revealDelta)) return;
    const hp = Math.max(0, Math.min(base, base - (card.seedDamage ?? 0) + card.revealDelta));
    delete card.revealDelta;
    if (card.alive === true && hp <= 0) return;
    card.hp = hp;
    card.alive = hp > 0;
    publishBattlePhase(true);
  }

  async function loadStartingHp() {
    // WatchServer masks a 3vs3 host's reserves like the foe's, and the card lookup refuses ID 0.
    const startingCards = roster.player.cards.filter(({ cardId }) => validQuestCardId(cardId));
    const mapId = land?.mapId;
    // The original Quest controller adjusts CPU base HP only on Infinite Tower floors.
    if (gameDuel || (Number.isInteger(mapId) && mapId > 0 && mapId !== INFINITE_TOWER_QUEST_MAP)) {
      startingCards.push(...roster.opponent.cards.filter(({ cardId }) => validQuestCardId(cardId)));
    }
    const ids = new Set(startingCards.map(({ cardId }) => cardId));
    // The original stock Creator encounter is a single foe. Request its replacement in the same roster lookup.
    if (onStateChange && ids.size < 6 && startingCards.some(({ cardId }) => cardId === QUEST_CREATOR_CARD)) {
      ids.add(QUEST_FIRE_GODDESS_CARD);
    }
    const signal = AbortSignal.any([catalogRequests.signal, AbortSignal.timeout(3500)]);
    const params = new URLSearchParams({ ids: [...ids].join(',') });
    const response = await fetch(`/api/quest-character-cards?${params}`, { signal });
    if (!response.ok) return;
    const { cards } = await response.json();
    if (signal.aborted || !Array.isArray(cards) || cards.length > ids.size) return;
    const bases = new Map();
    for (const { id, hp } of cards) {
      if (!ids.has(id) || !Number.isInteger(hp) || hp < 0 || hp > 0x7fffffff || bases.has(id)) return;
      bases.set(id, hp);
    }
    const goddessHp = bases.get(QUEST_FIRE_GODDESS_CARD);
    if (goddessHp > 0) transformBaseHp = goddessHp;
    for (const card of startingCards) {
      if (!bases.has(card.cardId) || changedHp.has(card)) continue;
      const hp = bases.get(card.cardId) - card.seedDamage;
      if (card.alive === true && hp <= 0) continue;
      card.hp = hp;
      card.alive = hp > 0;
    }
    publishBattlePhase(true);
  }

  async function loadEventCards(refilled) {
    const ids = new Set(refilled.map(({ id }) => id)
      .filter((id) => id > 0 && !eventCards.has(id) && !loadingEventCards.has(id)));
    if (ids.size === 0) return;
    const signal = AbortSignal.any([catalogRequests.signal, AbortSignal.timeout(3500)]);
    const params = new URLSearchParams();
    for (const id of ids) {
      params.append('id', String(id));
      loadingEventCards.add(id);
    }
    try {
      const response = await fetch(`/api/action-card-catalog?${params}`, { signal });
      if (!response.ok) return;
      const { cards } = await response.json();
      if (signal.aborted || !Array.isArray(cards) || cards.length > ids.size) return;
      const verified = new Map();
      for (const { id, eventNo, image } of cards) {
        if (!ids.has(id) || verified.has(id)) return;
        // EventCard #37 uses this single recovery effect and face across its physical ActionCard IDs.
        // ACTION_EVENT_NO (action_card_event.rb): every listed effect fires as the card is dropped and
        // Entrant#use_action_card then discards it. 'recovery' stands for all of them except the draws; the name is
        // the first one ported (EventCard #37). A number without an entry (0, 18) is an ordinary card.
        const instant = onStateChange && INSTANT_EVENT_NUMBERS.has(eventNo);
        const chance = onStateChange && questChanceLimit(id) > 0
          && ((image === 'card_ev_000.swf' && eventNo === questChanceLimit(id)) || eventNo === CHALICE_EVENT_NUMBER);
        let kind = null;
        if (instant) kind = 'recovery';
        else if (chance) kind = 'chance';
        else if (eventNo === 0 || eventNo === 18) kind = 'stock';
        verified.set(id, kind);
        eventHeals.set(id, EVENT_HEAL_AMOUNTS[eventNo] ?? 0);
        eventNumbers.set(id, eventNo);
      }
      for (const id of ids) eventCards.set(id, verified.get(id) ?? null);
      onStateChange?.();
    } finally {
      for (const id of ids) loadingEventCards.delete(id);
    }
  }

  function uncertain() {
    if (phase === 'closed') return;
    clearTimeout(settlementTimer);
    playerChance = opponentChance = chancePlacement = undefined;
    opponentHeldCount = null;
    opponentMoveCount = null;
    if (phase === 'moved' && exchange && exchange.phase !== 'complete' && exchange.phase !== 'terminal') {
      exchange.phase = 'uncertain';
    } else phase = 'uncertain';
    pending?.reject(new SessionError('quest-battle-uncertain'));
    publishBattlePhase();
  }

  // The exchange a spectator joined in is the turn's last unless another attack phase follows it.
  const closesTurn = (current) => current.index === 2 || current.audienceJoin === true;

  function receiveReady(reply) {
    if (phase === 'moved' && reply.command === QUEST_TURN_REPLY && exchange && closesTurn(exchange) && exchange.dice) {
      beginNextTurn();
    }
    if (phase === 'between-turns' && reply.command === QUEST_TURN_REPLY) phase = 'preparing';
    if (phase !== 'preparing' || QUEST_TURN_REPLIES[readyStep] !== reply.command) {
      throw new SessionError('protocol');
    }
    switch (reply.command) {
      case QUEST_TURN_REPLY: {
        const next = readQuestTurnReply(reply) - turnOffset;
        // A spectator can join at any turn; WatchRealDuel replays the current turn number first.
        if (next !== (ready?.turn ?? 0) + 1 && !(audience && ready === null)) throw new SessionError('protocol');
        for (const [id, values] of cardValues) if (values.reset) cardValues.delete(id);
        turn = next;
        readyParts.turn = next;
        // GameServer, QuestServer and RaidServer.scDuelStartTurnPhase write Const.SV_MESS_TURN_END themselves; a
        // spectator gets DUEL_MSGDLG_TURN_END from WatchRealDuel instead.
        if (!audience && next + turnOffset > 1 && onStateChange) {
          duelMessages.push(Object.freeze({ sequence: ++duelMessageSequence, turn, text: `${next + turnOffset - 1}回合結束。`,
            startTurn: next }));
          if (duelMessages.length > DUEL_MESSAGE_LINES) duelMessages.shift();
        }
        if (onStateChange) {
          draw = { turn: next, status: 'receiving', passiveBaseline: null,
            opponentCountBefore: next === 1 ? 0 : opponentHeldCount, steps: [] };
        }
        clearTimeout(settlementTimer);
        settlementTimer = setTimeout(expire, TIMEOUT);
        break;
      }
      case QUEST_ACTION_REFILL_REPLY:
        readyParts.action = unmask(readQuestRefillReply(reply, masked));
        if (draw) draw.passiveBaseline = freezePassiveBadges();
        recordDrawRefill(reply.command, readyParts.action);
        break;
      case QUEST_EVENT_REFILL_REPLY: {
        const refill = unmask(readQuestRefillReply(reply, masked));
        recordDrawRefill(reply.command, refill);
        const extra = readyParts.event;
        readyParts.event = extra ? { cards: [...extra.cards, ...refill.cards],
          opponentDrawCount: extra.opponentDrawCount + refill.opponentDrawCount } : refill;
        break;
      }
      case QUEST_MOVE_PHASE_START_REPLY:
        readQuestMovePhaseReply(reply);
        moveStartedAt = performance.now();
        ready = readyParts;
        if (draw) draw.status = 'complete';
        if (onStateChange) {
          if (ready.turn === 1) opponentHeldCount = 0;
          if (opponentHeldCount !== null) opponentHeldCount += ready.action.opponentDrawCount + ready.event.opponentDrawCount;
          opponentMoveCount = 0;
        }
        movePoints = null;
        moveActiveCardIds = null;
        publicMoveDistance = null;
        moveSubmitted = false;
        serverMoveDone = false;
        moveHeals.length = 0;
        // The original action draws precede SC45 and follow any surviving hand cards.
        hand ??= [];
        if (audience && draw) {
          // Keep the masked hand in wire order when extra action and event deals are interleaved.
          for (const { command, cards = [] } of draw.steps) {
            const event = command === QUEST_EVENT_REFILL_REPLY || command === QUEST_SPECIAL_EVENT_DEAL_REPLY;
            hand.push(...cards.map(card => ({ ...card, event })));
          }
        } else hand.push(...ready.action.cards, ...ready.event.cards.map(card => ({ ...card, event: true })));
        const catalog = loadEventCards(ready.event.cards).catch(() => {});
        if (replaying) replayCatalog = catalog;
        moveTable = [];
        startDistance = result?.distance ?? startDistance;
        result = null;
        direction = null;
        exchange = null;
        sceneCombat = null;
        clearTimeout(settlementTimer);
        moveDeadline = moveStartedAt + QUEST_MOVE_WAIT + TIMEOUT;
        phase = 'move';
        completeCharacterChange();
        confirmActiveCharacters();
        if (pending?.kind === 'ready') pending.resolve(ready);
        break;
    }
    readyStep += 1;
  }

  function recordDrawRefill(command, { cards, opponentDrawCount, player }) {
    if (!draw) return false;
    draw.steps.push(Object.freeze({ command, cards: freezeCards(cards), opponentDrawCount,
      ...(player !== undefined ? { player } : {}),
    }));
    return true;
  }

  function canPlayChance() {
    return phase === 'move' || (phase === 'moved' && sceneCombat?.exchange === exchange
      && (exchange?.phase === 'attack' || exchange?.phase === 'defense'));
  }

  function prepareCard(command, { id, up }, combat) {
    const adding = command === QUEST_MOVE_CARD_ADD_REQUEST
      || command === QUEST_ATTACK_CARD_ADD_REQUEST || command === QUEST_DEFENCE_CARD_ADD_REQUEST;
    const table = combat ? exchange.battleTable : moveTable;
    const source = adding ? hand : table;
    const destination = adding ? table : hand;
    const index = source.findIndex((card) => card.id === id);
    const eventKind = eventCards.get(id);
    const chance = eventKind === 'chance' && source[index]?.event === true;
    if (index < 0 || index > 127 || (source[index].event && (!eventKind || (!adding && eventKind === 'recovery')))
        || (chance && (!adding || !canPlayChance()))
        || source.some((card, position) => card.id === id && position !== index)
        || destination.some((card) => card.id === id)) {
      throw new SessionError('quest-card-unavailable');
    }
    // Flash uses the default wire index for defense add, while the hand still moves by physical ID.
    const wireIndex = command === QUEST_DEFENCE_CARD_ADD_REQUEST && sceneCombat?.exchange === exchange ? 0 : index;
    const fields = [id, signedByte(wireIndex)];
    const face = adding ? up ?? source[index].up : source[index].up;
    if (adding) fields.push(signedByte(face ? 1 : 0));
    const reply = combat
      ? (adding ? QUEST_BATTLE_CARD_ADD_REPLY : QUEST_BATTLE_CARD_REMOVE_REPLY)
      : (adding ? QUEST_MOVE_CARD_ADD_REPLY : QUEST_MOVE_CARD_REMOVE_REPLY);
    const card = { id, up: face };
    if (source[index].event) card.event = true;
    // Original attack/defense handlers omit the passed index when calling the model.
    const stage = combat ? exchange.phase : phase;
    return { fields, reply, source, destination, index, echoIndex: combat ? 0 : index, card, stage };
  }

  function receiveMoveCard(reply) {
    if (!audience && (opponentMoveCount === null || (phase !== 'move' && phase !== 'committing'))) return receiveCard(reply);
    const update = readQuestMoveCardReply(reply, masked);
    if (audience && update.player) {
      if (phase === 'move') receiveAudienceCard(reply.command === QUEST_MOVE_CARD_ADD_REPLY, update, moveTable);
      return;
    }
    if (audience && (opponentMoveCount === null || phase !== 'move')) return;
    if (update.player) return receiveCard(reply, update);
    if (update.index < 0) return; // Original failed transfer sentinel.
    const adding = reply.command === QUEST_MOVE_CARD_ADD_REPLY;
    const sourceCount = adding ? opponentHeldCount : opponentMoveCount;
    if (sourceCount !== null && update.index >= sourceCount) throw new SessionError('protocol');
    opponentMoveCount += adding ? 1 : -1;
    if (opponentHeldCount !== null) opponentHeldCount += adding ? -1 : 1;
    if (adding) chancePlacement = { player: false, exchange: null, deckInits: [] };
  }

  function receiveBattleCard(reply) {
    if (sceneCombat?.exchange !== exchange) return receiveCard(reply);
    const update = readQuestBattleCardReply(reply, masked);
    if (update.player && audience) {
      if (['attack', 'defense'].includes(exchange.phase)) {
        receiveAudienceCard(reply.command === QUEST_BATTLE_CARD_ADD_REPLY, update, exchange.battleTable);
        publishBattlePhase(true);
      }
      return;
    }
    if (update.player) return receiveCard(reply, update);
    const enemyDropping = exchange.playerAttacks === false && nextCombatReply === QUEST_ATTACK_PHASE_FINISH_REPLY
      || exchange.playerAttacks === true && nextCombatReply === QUEST_DEFENCE_PHASE_FINISH_REPLY;
    if (!enemyDropping || sceneCombat.opponentTableCount === null || update.index < 0) return;
    const next = sceneCombat.opponentTableCount + (reply.command === QUEST_BATTLE_CARD_ADD_REPLY ? 1 : -1);
    if (next < 0 || next > 0xff) throw new SessionError('protocol');
    if (opponentHeldCount !== null) {
      const held = opponentHeldCount + sceneCombat.opponentTableCount - next;
      opponentHeldCount = held < 0 ? null : held;
    }
    sceneCombat.opponentTableCount = next;
    if (reply.command === QUEST_BATTLE_CARD_ADD_REPLY) {
      chancePlacement = { player: false, exchange, deckInits: [] };
    }
    publishBattlePhase(true);
  }

  // The host's own drops reach a spectator as hand positions only. Move drops carry the source hand index; battle
  // drops always say 0 (Ruby ignores it), so a battle drop takes the first action back, as AudienceHand does.
  function receiveAudienceCard(adding, { index, id }, table) {
    if (index < 0) return;
    const source = adding ? hand : table;
    let at = index;
    if (table !== moveTable && adding) {
      at = source.findIndex((card) => !card.event);
      if (at < 0) at = 0;
    } else if (!adding && table !== moveTable) at = source.length - 1;
    if (!source || at >= source.length || at < 0) throw new SessionError('protocol');
    const [card] = source.splice(at, 1);
    (adding ? table : hand).push(id > 0 ? { ...card, id } : card);
    if (table === moveTable) publishBattlePhase(true);
  }

  function receiveCard(reply, decodedUpdate) {
    const expected = pending?.cardTransfer;
    const stage = exchange?.phase ?? phase;
    if (expected?.reply !== reply.command || pending.answered || expected.stage !== stage
        || pending.turn !== turn || (pending.exchange && pending.exchange !== exchange)) return;
    const update = decodedUpdate ?? (stage === 'move' ? readQuestMoveCardReply(reply) : readQuestBattleCardReply(reply));
    if (!update.player) return;
    if (update.index === -1) {
      pending.answered = true;
      pending.reject(new SessionError('quest-card-rejected'));
      return;
    }
    if (update.index !== expected.echoIndex || update.id !== expected.card.id) return;

    expected.source.splice(expected.index, 1);
    expected.destination.push(expected.card);
    pending.answered = true;
    if (expected.source === hand && expected.card.event && eventCards.get(update.id) === 'chance') {
      playerChance = { player: true, id: update.id, action: pending, deckInits: [] };
      chancePlacement = playerChance;
      publishBattlePhase(true);
      return;
    }
    pending.resolve(expected.card);
    if (expected.source === hand && expected.card.event && eventCards.get(update.id) === 'recovery') {
      recoveryDrop = { id: update.id, healed: false, amount: eventHeals.get(update.id) ?? 0 };
      // Expose the verified table transfer before the following SC77 and SC84, including a full-HP use.
      publishBattlePhase(true);
    }
  }

  function discardFromPlayerHand(id, { steal = false } = {}) {
    let index = hand?.findIndex((card) => card.id === id) ?? -1;
    if (audience && index < 0) index = hand?.findIndex((card) => card.id < 0) ?? -1;
    if (index < 0 || (hand[index].id === id && hand.findLastIndex((card) => card.id === id) !== index)) {
      throw new SessionError('protocol');
    }
    // An unsettled request still uses its own earlier hand position.
    const action = !pending?.answered && (pending?.cardTransfer ?? pending?.rotation);
    if (action?.source === hand && index <= action.index) throw new SessionError('protocol');
    hand.splice(index, 1);
    const exchangeKey = phase === 'moved' && exchange?.playerAttacks != null ? `${turn}:${exchange.index}` : null;
    handDiscards.push(Object.freeze({ sequence: ++handDiscardSequence, id, turn, exchangeKey, ...(steal ? { steal } : {}) }));
    if (handDiscards.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) handDiscards.shift();
  }

  function consumeEventCard(id, kind, anyCard = false) {
    const combat = phase === 'moved' && exchange?.playerAttacks != null && exchange.phase !== 'complete';
    const movement = ['move', 'committing', 'settling'].includes(phase);
    const table = combat ? exchange.battleTable : movement ? moveTable : null;
    const exchangeKey = combat ? `${turn}:${exchange.index}` : null;
    const index = table?.findIndex(card => card.id === id && (anyCard || card.event)) ?? -1;
    if (index < 0) {
      if (usedCards.some(card => card.id === id && card.turn === turn && card.exchangeKey === exchangeKey)) return false;
      throw new SessionError('protocol');
    }
    table.splice(index, 1);
    return recordEventCardUse({ id, exchangeKey, ...(kind ? { kind } : {}) });
  }

  function recordEventCardUse(fields) {
    const receipt = Object.freeze({ sequence: ++handDiscardSequence, turn, ...fields });
    usedCards.push(receipt);
    if (usedCards.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) usedCards.shift();
    return receipt;
  }

  function consumeAudienceEventCard(revealedId) {
    // Duel.useActionCard calls AudienceHand.openEventCardsHandler on the last face-down drop. The Watch SC supplies
    // its public face; the placeholder held by the spectator has never had a catalog ID.
    const combat = phase === 'moved' && exchange?.playerAttacks != null && exchange.phase !== 'complete';
    const moving = ['move', 'committing', 'settling'].includes(phase);
    const table = combat ? exchange.battleTable : moving ? moveTable : audienceJoin?.playerTable;
    const card = table?.pop();
    // During a held late join the restated table is bookkeeping only. Do not queue a sweep for a table offstage.
    if (!card || (!combat && !moving)) return false;
    const exchangeKey = combat ? `${turn}:${exchange.index}` : null;
    recordEventCardUse({ id: card.id, exchangeKey, revealedId });
    return true;
  }

  function consumeOpponentCard(id, opensEvent) {
    const combat = phase === 'moved' && sceneCombat?.exchange === exchange;
    const movement = ['move', 'committing', 'settling'].includes(phase);
    const count = combat ? sceneCombat.opponentTableCount : movement ? opponentMoveCount : null;
    if (!(count > 0)) return false;
    if (combat) sceneCombat.opponentTableCount -= 1;
    else opponentMoveCount -= 1;
    if (audience && opensEvent) {
      // FoeHand opens only the last drop with the public ID in Watch SC54. The other cards stay covered.
      const exchangeKey = combat ? `${turn}:${exchange.index}` : null;
      extraDeals.push(Object.freeze({ command: QUEST_ACTION_CARD_USED_REPLY, sequence: ++handDiscardSequence,
        turn, exchangeKey, revealedOpponentCardId: id, opponentTableCountBefore: count, opponentCountBefore: opponentHeldCount }));
      if (extraDeals.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) extraDeals.shift();
    }
    return true;
  }

  function currentPlayerChance() {
    const use = playerChance;
    if (!use || use.action !== pending || use.action.turn !== turn || use.action.exchange !== exchange
        || use.action.cardTransfer.stage !== (exchange?.phase ?? phase) || !canPlayChance()) return null;
    return use;
  }

  function stageChanceDeckInit(reply) {
    if (!chancePlacement?.deckInits) return;
    const counts = chancePlacement.deckInits;
    try {
      // A draw can exhaust the old deck, then exhaust the recycled cards and report zero.
      const count = readQuestDeckInitReply(reply);
      if (counts.length === 0 || (counts.length === 1 && counts[0] > 0 && count === 0)) counts.push(count);
      else chancePlacement.deckInits = null;
    } catch {
      chancePlacement.deckInits = null;
    }
  }

  function stageMoveDeckAddition(reply) {
    // CharaCard#finish_joker_feat: append_joker_card_event (SC101) comes before the feat use of either side.
    if (moveDeckProof?.featId) return;
    const first = moveDeckProof === undefined;
    moveDeckProof = null;
    if (!first) return;
    try {
      if (readQuestDeckInitReply(reply) === 1) moveDeckProof = 'stock';
    } catch { /* A stock cue does not stand in for the original Move result. */ }
  }

  function stageMoveFeatBonus(reply) {
    if (moveDeckProof !== 'stock' && moveDeckProof !== 'bonus') return;
    const afterStock = moveDeckProof === 'stock';
    moveDeckProof = null;
    if (!afterStock) return;
    try {
      const { type, value } = readQuestDuelBonusReply(reply);
      if (type === QUEST_FEAT_BONUS_TYPE && value === 1) moveDeckProof = 'bonus';
    } catch { /* Only the exact first feat bonus can link the stock cue. */ }
  }

  function publishChanceDeckInits(counts, exchangeKey, useSequence, opponentTableCountBefore) {
    for (const [index, count] of counts.entries()) {
      const last = index === counts.length - 1;
      extraDeckRebuilds.push(Object.freeze({
        command: QUEST_DECK_INIT_REPLY, sequence: ++deckRebuildSequence, count, turn, exchangeKey, useSequence,
        ...(last && opponentTableCountBefore !== undefined ? { opponentTableCountBefore } : {}),
      }));
    }
    if (extraDeckRebuilds.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) {
      extraDeckRebuilds.splice(0, extraDeckRebuilds.length - QUEST_HAND_DISCARD_HISTORY_LIMIT);
    }
    return counts.length ? deckRebuildSequence : undefined;
  }

  function consumeOpponentChance(id, placement) {
    if (placement?.player !== false || placement.exchange !== exchange || questChanceLimit(id) === 0) return false;
    const combat = exchange !== null;
    const tableCount = combat ? sceneCombat.opponentTableCount : opponentMoveCount;
    if (!(tableCount > 0)) return false;
    if (!placement.deckInits) throw new SessionError('protocol');
    const exchangeKey = combat ? `${turn}:${exchange.index}` : null;
    const scope = Object.freeze({ turn, exchangeKey });
    const lastRebuild = publishChanceDeckInits(placement.deckInits, exchangeKey, null, tableCount);
    opponentChance = { id, scope, exchange, opponentCountBefore: opponentHeldCount, deckRebuildSequence: lastRebuild };
    opponentHeldCount = null;
    if (combat) sceneCombat.opponentTableCount -= 1;
    else opponentMoveCount -= 1;
    return true;
  }

  function receiveChanceDeal(reply) {
    if (phase === 'uncertain' || exchange?.phase === 'uncertain' || duelFinish || questFinish) return false;
    const { player, cards, opponentDrawCount } = unmask(readQuestChanceDealReply(reply, masked));
    if (audience && player) {
      // The host's draw is masked too. Link it to the preceding public use so it follows the reveal and sweep.
      const exchangeKey = phase === 'moved' && exchange?.playerAttacks != null ? `${turn}:${exchange.index}` : null;
      const lastUse = usedCards.at(-1);
      const use = lastUse?.turn === turn && lastUse.exchangeKey === exchangeKey && questChanceLimit(lastUse.revealedId) > 0
        ? lastUse : null;
      hand?.push(...cards);
      extraDeals.push(Object.freeze({ command: reply.command, sequence: ++handDiscardSequence, turn, exchangeKey,
        cards: freezeCards(cards), opponentDrawCount: 0, opponentCountBefore: opponentHeldCount,
        useSequence: use?.sequence ?? null, usedCardId: use?.revealedId ?? null }));
      if (extraDeals.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) extraDeals.shift();
      return true;
    }
    const use = player ? currentPlayerChance() : opponentChance;
    if (player && !use?.receipt) throw new SessionError('protocol');
    if (!player && (!use || use.exchange !== exchange || use.scope.turn !== turn)) {
      opponentHeldCount = null;
      return true;
    }
    if (cards.length + opponentDrawCount > questChanceLimit(use.id)) throw new SessionError('protocol');
    const opponentCountBefore = player ? opponentHeldCount : use.opponentCountBefore;
    if (player) {
      const held = new Set([...hand, ...use.action.cardTransfer.destination].map(card => card.id));
      for (const { id } of cards) {
        if (held.has(id)) throw new SessionError('protocol');
        held.add(id);
      }
      hand.push(...cards);
      playerChance = undefined;
      use.action.resolve(use.action.cardTransfer.card);
    } else {
      opponentChance = undefined;
      if (opponentCountBefore !== null) opponentHeldCount = opponentCountBefore + opponentDrawCount;
    }
    extraDeals.push(Object.freeze({ command: reply.command, sequence: ++handDiscardSequence, turn,
      exchangeKey: use.receipt?.exchangeKey ?? use.scope?.exchangeKey ?? null,
      cards: freezeCards(cards), opponentDrawCount, opponentCountBefore,
      useSequence: use.receipt?.sequence ?? null, usedCardId: use.receipt?.id ?? null,
      ...(use.deckRebuildSequence !== undefined ? { deckRebuildSequence: use.deckRebuildSequence } : {}),
    }));
    if (extraDeals.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) extraDeals.shift();
    return true;
  }

  // A feat such as Bridget's draws extra action cards outside the turn draw (Ruby special_dealed_event).
  // A feat deal inside the exchange resolution (反撃の狼煙 draws after SC56 and before SC73) is one more queued command:
  // QuestView plays it after the dice and before the damage that follows it.
  function resolutionOrder(combat) {
    const resolving = combat && sceneCombat?.exchange === exchange && exchange.cards
      && ['resolving', 'complete', 'terminal'].includes(exchange.phase);
    return resolving ? { presentationOrder: ++presentationOrder } : {};
  }

  function receiveSpecialDeal(reply) {
    const { player, cards, opponentDrawCount } = unmask(readQuestSpecialDealReply(reply, { includePlayer: true, ...masked }));
    if (phase === 'encounter' || phase === 'uncertain' || exchange?.phase === 'uncertain' || duelFinish || questFinish) {
      return false;
    }
    const opponentCountBefore = opponentHeldCount;
    if (player) {
      const held = new Set([...(hand ?? []), ...(moveTable ?? [])].map(card => card.id));
      for (const { id } of cards) {
        if (id > 0 && held.has(id)) throw new SessionError('protocol');
        held.add(id);
      }
      hand.push(...cards);
    } else if (opponentHeldCount !== null) opponentHeldCount += opponentDrawCount;
    const combat = phase === 'moved' && exchange?.playerAttacks != null;
    extraDeals.push(Object.freeze({ command: reply.command, sequence: ++handDiscardSequence, turn,
      exchangeKey: combat ? `${turn}:${exchange.index}` : null, ...resolutionOrder(combat),
      cards: freezeCards(cards), opponentDrawCount, opponentCountBefore, useSequence: null, usedCardId: null,
    }));
    if (extraDeals.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) extraDeals.shift();
    return true;
  }

  function readSkillDeal(reply) {
    const deal = readQuestSkillDealReply(reply, masked);
    // DuelTable deals Watch hand cards face down, including grave and special event cards with named IDs.
    return unmask(audience && deal.player ? { ...deal, cards: deal.cards.map(({ up }) => ({ id: 0, up })) } : deal);
  }

  // Feats also hand out cards from the discard pile (Ruby grave_dealed_event, Flash Duel.graveDealEvent) and event
  // cards made on the spot (special_event_card_dealed_event, Duel.specialEventCardDealEvent).
  function receiveSkillDeal(reply) {
    const { player, cards, opponentDrawCount } = readSkillDeal(reply);
    if (phase === 'encounter' || phase === 'uncertain' || exchange?.phase === 'uncertain' || duelFinish || questFinish
        || !hand) {
      return false;
    }
    const opponentCountBefore = opponentHeldCount;
    const event = reply.command === QUEST_SPECIAL_EVENT_DEAL_REPLY;
    if (player) {
      const held = new Set([...hand, ...(moveTable ?? [])].map(card => card.id));
      for (const { id } of cards) {
        if (id > 0 && held.has(id)) throw new SessionError('protocol');
        held.add(id);
      }
      hand.push(...(event ? cards.map(card => ({ ...card, event: true })) : cards));
      if (event) {
        const catalog = loadEventCards(cards).catch(() => {});
        if (replaying) replayCatalog = catalog;
      }
    } else if (opponentHeldCount !== null) opponentHeldCount += opponentDrawCount;
    const combat = phase === 'moved' && exchange?.playerAttacks != null;
    extraDeals.push(Object.freeze({ command: reply.command, sequence: ++handDiscardSequence, turn,
      exchangeKey: combat ? `${turn}:${exchange.index}` : null, ...resolutionOrder(combat),
      cards: freezeCards(cards), opponentDrawCount, opponentCountBefore, useSequence: null, usedCardId: null,
    }));
    if (extraDeals.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) extraDeals.shift();
    return true;
  }

  // A feat such as 精神力吸收 moves action cards from one hand to the other (Ruby steal_deal, Flash Duel.stealDiscard
  // followed by Duel.stealDealEvent).
  function receiveSteal(reply) {
    const { player, cards, count } = unmask(readQuestStealReply(reply, masked));
    if (phase === 'encounter' || phase === 'uncertain' || exchange?.phase === 'uncertain' || duelFinish || questFinish
        || !hand) {
      return false;
    }
    const opponentCountBefore = opponentHeldCount;
    const combat = phase === 'moved' && exchange?.playerAttacks != null;
    const exchangeKey = combat ? `${turn}:${exchange.index}` : null;
    if (player) {
      const held = new Set([...hand, ...(moveTable ?? [])].map(card => card.id));
      for (const { id } of cards) {
        if (id > 0 && held.has(id)) throw new SessionError('protocol');
        held.add(id);
      }
      hand.push(...cards);
      if (opponentHeldCount !== null) opponentHeldCount = Math.max(0, opponentHeldCount - count);
    } else {
      for (const { id } of cards) discardFromPlayerHand(id, { steal: true });
      if (opponentHeldCount !== null) opponentHeldCount += count;
    }
    extraDeals.push(Object.freeze({ command: reply.command, sequence: ++handDiscardSequence, turn, exchangeKey,
      cards: freezeCards(player ? cards : []), opponentDrawCount: player ? 0 : count, opponentCountBefore,
      useSequence: null, usedCardId: null,
    }));
    if (extraDeals.length > QUEST_HAND_DISCARD_HISTORY_LIMIT) extraDeals.shift();
    return true;
  }

  function prepareRotation(id, table, tableZone) {
    const inHand = hand.findIndex((card) => card.id === id);
    const onTable = table.findIndex((card) => card.id === id);
    const source = inHand >= 0 ? hand : table;
    const index = inHand >= 0 ? inHand : onTable;
    const eventKind = eventCards.get(id);
    if (index < 0 || index > 127 || (inHand >= 0 && onTable >= 0)
        || source.some((card, at) => card.id === id && at !== index)
        || (source[index].event && (!eventKind || (onTable >= 0 && (eventKind === 'recovery' || eventKind === 'chance'))))) {
      throw new SessionError('quest-card-unavailable');
    }
    const zone = inHand >= 0 ? QUEST_HAND_ZONE : tableZone;
    const up = !source[index].up;
    return { id, zone, index, up, source, fields: [id, signedByte(zone), signedByte(index), signedByte(up ? 1 : 0)] };
  }

  function receiveRotation(reply) {
    const player = reply.byte();
    const zone = reply.byte();
    const index = reply.byte();
    const id = reply.int();
    const face = reply.byte();
    reply.done();
    if ((player !== 0 && player !== 1) || zone < 0 || zone > 2 || index < 0
        || (player ? id < (audience ? 0 : 1) : id !== 0) || (face !== 0 && face !== 1)) throw new SessionError('protocol');
    const expected = pending?.rotation;
    if (!player || !expected || pending.answered || pending.turn !== turn
        || (pending.exchange && pending.exchange !== exchange) || zone !== expected.zone || index !== expected.index
        || id !== expected.id || Boolean(face) !== expected.up) return;
    const card = { ...expected.source[index], up: expected.up };
    expected.source[index] = card;
    pending.answered = true;
    pending.resolve(card);
  }

  // Entrant#event_card_rotate_action: a feat turns a card already on a table (ActionCard#eventRotate in Flash).
  // The foe's table cards stay covered until the reveal, which carries their final faces.
  function receiveEventRotation(reply) {
    const player = reply.byte();
    const zone = reply.byte();
    reply.byte(); // Always 0 from the feats.
    const id = reply.int();
    const face = reply.byte();
    reply.done();
    if ((player !== 0 && player !== 1) || zone < 0 || zone > 2 || id < 0 || (face !== 0 && face !== 1)) {
      throw new SessionError('protocol');
    }
    if (!player || id === 0) return false;
    const tables = [hand, moveTable, exchange?.battleTable].filter(Array.isArray);
    for (const table of tables) {
      const index = table.findIndex(card => card.id === id);
      if (index < 0) continue;
      if (table[index].up === Boolean(face)) return false;
      table[index] = { ...table[index], up: Boolean(face) };
      return true;
    }
    return false;
  }

  function receiveMovePoints(reply) {
    // Entrant#point_check(POINT_CHECK_MOVE) sends only the player's own update: mp_calc marks every table card with a
    // move value (and the top focus card), and ActionCard.activate shows those cards' ribbons as in combat.
    const { player, value: points, activeCards } = readCombatPoints(reply);
    if (!player) return;
    const ids = activeCards ? activeCards.ids.filter((_, index) => ((activeCards.mask >>> index) & 1) === 1) : null;
    const changed = String(ids) !== String(moveActiveCardIds);
    if (activeCards) moveActiveCardIds = ids;
    if (points !== movePoints || (activeCards && changed)) {
      movePoints = points;
      onStateChange();
    }
  }

  function readCombatPoints(reply) {
    const player = reply.byte();
    if (player !== 0 && player !== 1) throw new SessionError('protocol');
    let activeCards = null;
    // GameServer.scEntrantPointUpdateEvent activates the listed cards of either side (ActionCard.activate), whose
    // ActionCardClip then shows the value ribbon of its face on top while the card stays on the table.
    const list = reply.string(4096, true);
    const mask = reply.uint();
    const value = reply.int();
    reply.done();
    if (!list || /^[1-9]\d*(?:,[1-9]\d*)*$/.test(list)) {
      const ids = list ? list.split(',').map(Number) : [];
      // The source may report a previous table's mask alongside a valid current total.
      if (ids.length <= 32 && ids.every(validQuestCardId) && new Set(ids).size === ids.length
          && (ids.length === 32 || (mask >>> ids.length) === 0)) activeCards = { ids, mask };
    }
    return { player, value, activeCards };
  }

  function receiveCombatPoints(reply) {
    // SC82 may precede a transfer ACK. Keep its points independently from the owned table.
    const { player, value, activeCards } = readCombatPoints(reply);
    if (exchange.dice) {
      // Ruby emits opponent then player SC82 immediately before the next SC51.
      if (!player) sceneCombat.nextAttackPoints = { opponent: value, opponentCards: activeCards };
      else if (sceneCombat.nextAttackPoints) sceneCombat.nextAttackPoints.player = { value, activeCards };
      return;
    }
    sceneCombat.points[player ? 'player' : 'opponent'] = value;
    if (activeCards) sceneCombat[player ? 'playerPointCards' : 'opponentPointCards'] = activeCards;
    publishBattlePhase(true);
  }

  function receivePointRewrite(reply) {
    // Ruby emits SC83 during combat before the ordinary dice receipt.
    if (phase !== 'moved' || sceneCombat?.exchange !== exchange || exchange.playerAttacks === null
        || exchange.dice || exchange.phase === 'uncertain' || duelFinish || questFinish) return false;
    try {
      const { player, value } = readQuestPointRewriteReply(reply);
      const side = player ? 'player' : 'opponent';
      if (sceneCombat.points[side] === value) return false;
      sceneCombat.points[side] = value;
      return true;
    } catch {
      return false;
    }
  }

  function receiveRosterFeat(reply) {
    // The original SC120 start-turn hook can run ahead of the first SC43.
    if (phase === 'encounter' || phase === 'uncertain' || exchange?.phase === 'uncertain' || duelFinish || questFinish) return false;
    const replacing = reply.command === QUEST_FEAT_REPLACEMENT_REPLY;
    let update;
    try {
      update = replacing ? readQuestFeatReplacementReply(reply) : readQuestFeatConditionReply(reply);
    } catch { return false; }
    const { player, rosterIndex, featIndex } = update;
    const side = player ? 'player' : 'opponent';
    const card = roster[side].cards[rosterIndex];
    if (!card) return false;
    const changing = characterChange?.applied[side];
    if (changing?.index === rosterIndex && changing.cardId !== card.cardId) return false;
    if (replacing) {
      const { featId, featNo } = update;
      const previous = card.featReplacements?.[featIndex];
      if (previous?.featId === featId && previous.featNo === featNo) return false;
      if (player && roster.player.activeIndex === rosterIndex && previous && previous.featId !== featId) {
        readyFeats.delete(previous.featId);
      }
      // Flash swaps the name when its queued command runs, so the swap waits for the view where it arrived.
      const replacement = Object.freeze({
        featId, featNo, commandOrder: replyOrdinal, previous, turn: turn ?? 0, stage: buffStage(),
      });
      card.featReplacements = Object.freeze({ ...card.featReplacements, [featIndex]: replacement });
    } else {
      if (card.featConditions?.[featIndex] === update.condition) return false;
      card.featConditions = Object.freeze({ ...card.featConditions, [featIndex]: update.condition });
      // CharaCardFrame.updateFeatCondition rewrites the card back when the queued command runs.
      const step = Object.freeze({
        condition: update.condition, commandOrder: replyOrdinal, previous: card.featConditionSteps?.[featIndex],
        turn: turn ?? 0, stage: buffStage(),
      });
      card.featConditionSteps = Object.freeze({ ...card.featConditionSteps, [featIndex]: step });
    }
    return true;
  }

  function isOwnSubmission(reply) {
    try {
      const player = reply.byte();
      reply.done();
      return player === 1;
    } catch {
      return false;
    }
  }

  function receiveMoveSubmission(reply) {
    if (!moveSubmitted && phase === 'move' && pending?.kind !== 'commit') {
      // DropTable.plDoneSuccessHandler only turns the done button off; the rest of the table stays live.
      // That SC37 arrives with SC16, before Flash's queued Move start turns the button on again, so the
      // fallen side still sees a live OK.
      if (isOwnSubmission(reply)) serverMoveDone = true;
      return;
    }
    if (moveSubmitted || pending?.kind !== 'commit' || (phase !== 'committing' && phase !== 'settling')
        || !isOwnSubmission(reply)) return;
    moveSubmitted = true;
    onStateChange();
  }

  function receiveCombatSubmission(reply) {
    if (playerChance?.action.exchange === exchange && currentPlayerChance()
        && reply.command === (exchange.playerAttacks ? QUEST_ATTACK_SUBMITTED_REPLY : QUEST_DEFENCE_SUBMITTED_REPLY)
        && isOwnSubmission(reply)) {
      uncertain();
      return;
    }
    if (sceneCombat?.exchange !== exchange || sceneCombat.submitted || pending?.kind !== 'battle-commit'
        || pending.exchange !== exchange || exchange.phase !== 'committing') return;
    const expected = exchange.playerAttacks ? QUEST_ATTACK_SUBMITTED_REPLY : QUEST_DEFENCE_SUBMITTED_REPLY;
    if (reply.command !== expected || !isOwnSubmission(reply)) return;
    sceneCombat.submitted = true;
    publishBattlePhase(true);
  }

  function waitForCombat(command, timeout = TIMEOUT) {
    clearTimeout(settlementTimer);
    nextCombatReply = command;
    combatDeadline = performance.now() + timeout;
    function check() {
      const clock = continuation?.clock?.();
      if (clock?.paused) {
        settlementTimer = setTimeout(check, 1000);
      } else if (clock?.remainingMs != null) {
        const remaining = clock.remainingMs - (performance.now() - clock.receivedAt);
        if (remaining > 0) settlementTimer = setTimeout(check, remaining + TIMEOUT);
        else expire();
      } else expire();
    }
    settlementTimer = setTimeout(check, timeout);
  }

  function finishCombat(stage, boundary = stage === 'terminal' ? 'terminal' : 'next-attack') {
    clearTimeout(settlementTimer);
    if (!closeCombatDrop() && stage !== 'terminal') return false;
    exchange.phase = stage;
    exchange.battleTable = [];
    if (sceneCombat?.exchange === exchange) {
      sceneCombat.boundary = boundary;
      sceneCombat.opponentTableCount = null;
      const completed = sceneExchangeSnapshot();
      exchangeHistory = Object.freeze([...exchangeHistory.filter(({ key }) => key !== completed.key), completed].slice(-2));
    }
    if (stage === 'complete') previousExchange = structuredClone(exchange);
    if (pending?.kind === 'battle-commit' && pending.exchange === exchange) pending.resolve(exchange);
    return true;
  }

  function closeCombatDrop() {
    if ((pending?.kind === 'battle-card' || pending?.kind === 'battle-rotate')
        && pending.exchange === exchange && (!pending.answered || playerChance?.action === pending)) uncertain();
    return exchange.phase !== 'uncertain';
  }

  function consumePlayedCards(cards) {
    const playedIds = new Set(cards.map((card) => card.id));
    hand = hand.filter((card) => !playedIds.has(card.id));
  }

  function openExchange(index, openingPoints) {
    exchange = {
      turn, index, phase: 'awaiting-attack', playerAttacks: null, battleTable: [], attackCards: null, defenceCards: null,
      cards: null, dice: null, extraDice: [], damage: [], hitPoints: { player: null, opponent: null }, duelFinish, questFinish,
    };
    if (onStateChange) {
      sceneCombat = {
        exchange, opponentTableCount: null, opponentSelectedCount: null, attackStartedAt: null, defenceStartedAt: null,
        points: { player: openingPoints?.player?.value ?? null, opponent: openingPoints?.opponent ?? null },
        playerPointCards: openingPoints?.player?.activeCards ?? null, opponentPointCards: openingPoints?.opponentCards ?? null,
        nextAttackPoints: null, boundary: null, submitted: false,
        healthEvents: [], phaseBanner: joinedPhase?.banner ?? null,
      };
    }
  }

  // PhaseArea in the turn a spectator joined. Its bar follows Duel#initi, which WatchServer restated with SC95, and
  // not the order of the exchanges: battlePhaseUpdate for the host's own drop phases, toWaitingHandler for the foe's.
  function moveJoinedPhase(defence, own) {
    if (!joinedPhase) return;
    const { initiative } = joinedPhase;
    if (own) joinedPhase.banner = initiative ? (defence ? 'atk_b' : 'atk_a') : (defence ? 'def_a' : 'def_b');
    else {
      if (joinedPhase.waits === 0 && !initiative) joinedPhase.banner = 'def_a';
      else if (joinedPhase.waits === 1 && initiative) joinedPhase.banner = 'atk_b';
      joinedPhase.waits += 1;
    }
    if (sceneCombat?.exchange === exchange) sceneCombat.phaseBanner = joinedPhase.banner;
  }

  function openAttack(playerAttacks) {
    confirmActiveCharacters();
    exchange.playerAttacks = playerAttacks;
    exchange.phase = playerAttacks ? 'attack' : 'awaiting-defense';
    if (sceneCombat?.exchange === exchange) {
      sceneCombat.attackStartedAt = performance.now();
      if (!playerAttacks) sceneCombat.opponentTableCount = 0;
    }
    moveJoinedPhase(false, playerAttacks);
    waitForCombat(QUEST_ATTACK_PHASE_FINISH_REPLY, QUEST_COMBAT_WAIT + TIMEOUT);
  }

  function closeOpponentSelection(reveal) {
    if (sceneCombat?.exchange !== exchange) return;
    if (sceneCombat.opponentTableCount !== null) {
      sceneCombat.opponentSelectedCount = sceneCombat.opponentTableCount;
      if (sceneCombat.opponentSelectedCount !== reveal.opponentCards.length) opponentHeldCount = null;
    }
  }

  function revealUsedFeats() {
    if (unrevealedFeats.length === 0) return;
    usedFeats.push(...unrevealedFeats.splice(0));
    if (usedFeats.length > QUEST_FEAT_HISTORY_LIMIT) usedFeats.splice(0, usedFeats.length - QUEST_FEAT_HISTORY_LIMIT);
  }

  function receiveFeat(reply, precedingMoveDeck) {
    const { kind, player, featId } = readQuestFeatReply(reply);
    if (kind === 'sealed') {
      if (!player || !readyFeats.size) return false;
      readyFeats.clear();
      logReady('clear', null, true);
      return true;
    }
    if (kind === 'on') {
      if (readyFeats.has(featId)) return false;
      if (readyFeats.size >= QUEST_FEAT_HISTORY_LIMIT) throw new SessionError('protocol');
      readyFeats.add(featId);
      logReady('on', featId, true);
      return true;
    }
    if (kind === 'off') {
      const changed = readyFeats.delete(featId);
      if (changed) logReady('off', featId, true);
      return changed;
    }
    const readyChanged = player && readyFeats.delete(featId);
    if (readyChanged) logReady('off', featId, true);
    // The player's use follows its feat bonus; a CPU use (no bonus) follows the stock reply directly.
    if (QUEST_SPREAD_OF_TROY_FEATS.has(featId)
        && (player ? precedingMoveDeck === 'bonus' && readyChanged : precedingMoveDeck === 'stock')) {
      moveDeckProof = Object.freeze({ player, featId });
    }
    const combat = phase === 'moved' && exchange?.playerAttacks != null;
    const exchangeKey = combat ? `${turn}:${exchange.index}` : null;
    if (unrevealedFeats.length >= QUEST_FEAT_HISTORY_LIMIT) throw new SessionError('protocol');
    // receivedAt: FeatScene drops the stage to 24 fps for 2.5 s from the moment the use arrives.
    unrevealedFeats.push(Object.freeze({ sequence: ++featSequence, player, featId, turn, exchangeKey,
      receivedAt: performance.now(), ...(combat ? { presentationOrder: ++presentationOrder } : {}),
    }));
    // Publish use in source order only once the associated result permits the reveal.
    if (combat ? exchange.cards : phase === 'moved' && result) {
      revealUsedFeats();
      return true;
    }
    return readyChanged;
  }

  function beginNextTurn() {
    if (exchange.phase !== 'complete' && !finishCombat('complete', 'next-turn')) return;
    joinedPhase = null;
    phase = 'between-turns';
    readyParts = {};
    readyStep = 0;
    waitForCombat(QUEST_TURN_REPLY);
  }

  function confirmActiveCharacters() {
    // The original movement, voluntary-change and attack phase guards require living active characters.
    for (const side of Object.values(roster)) {
      const active = side.cards[side.activeIndex];
      if (active.hp !== null && active.hp <= 0) {
        active.hp = null;
        changedHp.add(active);
      }
      active.alive = true;
    }
  }

  // DropTable keeps the change button live in every 3vs3 duel; only a constraint event turns it off. With one
  // character left, Entrant#move opens no change phase and the direction just skips the heal of staying.
  function canRequestCharacterChange() {
    return phase === 'move' && encounter.duel.multi && !(constraint & DIRECTION_CONSTRAINTS.get(DIRECTION_CHARA_CHANGE));
  }

  function characterChoices() {
    if (phase !== 'character-change' || !characterChange || characterChange.closed || characterChange.playerDone) return [];
    return roster.player.cards.filter((card) => card.alive === true
      && (characterChange.kind === 'movement' || card.index !== roster.player.activeIndex));
  }

  function openCharacterChange(kind, { playerDone, opponentDone }, sweep) {
    characterChange = {
      kind, turn, playerDone, opponentDone, closed: false, requestedIndex: null, applied: { player: null, opponent: null },
      ...(sweep ? { exchangeKey: `${exchange.turn}:${exchange.index}`, sweep } : {}),
    };
    phase = 'character-change';
    waitForCombat(kind === 'movement' ? QUEST_CHARA_CHANGE_FINISH_REPLY : QUEST_DEAD_CHARA_CHANGE_FINISH_REPLY,
      QUEST_COMBAT_WAIT + TIMEOUT);
  }

  function receiveChangedCharacter(reply) {
    const { weaponBonus, ...update } = readQuestCharaChangeReply(reply, { includeWeaponBonus: Boolean(onStateChange) });
    if (phase !== 'character-change' || !characterChange || characterChange.closed) return false;
    const side = update.player ? 'player' : 'opponent';
    if (!roster[side].cards[update.index]) throw new SessionError('protocol');
    const previousIndex = characterChange.applied[side]?.index ?? roster[side].activeIndex;
    const weaponChanged = weaponBonus !== undefined && update.index !== previousIndex;
    characterChange.applied[side] = update;
    if (weaponChanged) {
      weaponBonuses[side][update.index] = weaponBonus;
      receiveWeaponPower(side, update, weaponBonus);
    }
    return bindPassiveActor(side, update.index, update.cardId) || weaponChanged;
  }

  function receiveWeaponPower(side, actor, bonus, maskOther = false) {
    const { index } = actor;
    const power = questWeaponPower(actor, bonus);
    if (characterChange && !characterChange.closed && actor === characterChange.applied[side]
        && index !== roster[side].activeIndex) {
      // Keep the incoming actor's receipt private until SC50 or SC58 publishes the change.
      characterChange.weaponPowers ??= {};
      characterChange.weaponPowers[side] = { index, power, maskOther };
      return;
    }
    if (maskOther) weaponPowers[side].fill(null);
    weaponPowers[side][index] = power;
  }

  function receiveWeaponUpdate(reply) {
    const { player, playerBonuses, opponentBonuses } = readQuestWeaponUpdateReply(reply);
    if (!player) return false; // Original Quest only applies the local event carrying both sides.
    const changedPlayer = characterChange?.applied.player;
    for (let index = 0; index < Math.min(playerBonuses.length, weaponBonuses.player.length); index++) {
      weaponBonuses.player[index] = playerBonuses[index];
      const actor = changedPlayer?.index === index ? changedPlayer : roster.player.cards[index];
      receiveWeaponPower('player', actor, playerBonuses[index]);
    }
    // Only the active foe's equipment is disclosed. A later masked refresh must not erase a previously seen seat.
    const activeOpponent = characterChange?.applied.opponent ?? roster.opponent.cards[roster.opponent.activeIndex];
    if (validQuestCardId(activeOpponent.cardId) && activeOpponent.index < opponentBonuses.length) {
      weaponBonuses.opponent[activeOpponent.index] = opponentBonuses[activeOpponent.index];
    }
    if (opponentBonuses.length >= weaponPowers.opponent.length) {
      // The foe card-face update blanks masked seats. Preserve the separate passive cache.
      receiveWeaponPower('opponent', activeOpponent, opponentBonuses[activeOpponent.index], true);
    }
    return true;
  }

  function bindPassiveActor(side, index, cardId) {
    if (!onStateChange || !validQuestCardId(cardId)) return false;
    const [current] = passiveBadges[side];
    if (current?.index === index && current.cardId === cardId) return false;
    const incoming = { index, cardId, activeNos: new Set() };
    // Keep the outgoing badge available until the scene finishes presenting the actor change.
    passiveBadges[side] = current ? [incoming, current] : [incoming];
    return true;
  }

  // 0 draw, 1 move, 2 after the Move result, then 1 + 2n while exchange n presents and 2 + 2n after it.
  function buffStage() {
    if (phase === 'preparing') return 0;
    if (['move', 'committing', 'settling'].includes(phase)) return 1;
    if (!exchange) return phase === 'between-turns' || phase === 'terminal' ? 6 : 2;
    if (['complete', 'terminal'].includes(exchange.phase)) return 2 + 2 * exchange.index;
    return (exchange.playerAttacks === null ? 0 : 1) + 2 * exchange.index;
  }

  // An HP change after SC47 (a poison tick in determine_move_phase) follows the Move settlement's bonus, feat clip,
  // extra draw and SC70 distance tween in Flash's view sequence, and precedes the SC48 reveal.
  function hitPointStage() {
    return phase === 'settling' ? 1.5 : buffStage();
  }

  function recordBuff({ op, player, index, id = 0, value = 0, turns = 0 }, joining = false) {
    if (buffEvents.length >= 2048) return; // Far beyond any duel; later icons are dropped, the duel itself goes on.
    const side = player ? 'player' : 'opponent';
    // Flash resolves a cure against the entrant's current character when the queued command runs.
    const target = index ?? characterChange?.applied[side]?.index ?? roster[side].activeIndex;
    const sequence = (buffEvents.at(-1)?.sequence ?? 0) + 1;
    // A status change after SC47 (a Move feat's finish, a poison countdown) waits in the view sequence like the HP.
    const stage = joining ? 0 : hitPointStage();
    const combat = !joining && phase === 'moved' && stage % 2 === 1 && sceneCombat?.exchange === exchange
      && sceneCombat.healthEvents.length < 192;
    if (combat) {
      // The exchange presents it between the damage, feats and dice of the same source order.
      sceneCombat.healthEvents.push({ kind: 'buff', player, value: 0, buffSequence: sequence,
        beforeReveal: !exchange.cards, presentationOrder: ++presentationOrder });
    }
    const damage = hitPointEvents.at(-1);
    const phaseDamage = !joining && phase === 'settling' && op === 'update' && turns === -1
      && damage?.kind === 'damage' && damage.nonHostile
      && damage.turn === turn && damage.stage === stage && damage.side === side && damage.index === target;
    const poisonTick = phaseDamage && damage.value === POISON_TICK_DAMAGE[id];
    // FinishParalysisStateEvent can follow the same side's poison update in determine_move_phase.
    const paralysisAfterPoison = phaseDamage && id === QUEST_PARALYSIS_BUFF
      && buffEvents.at(-1)?.phaseDamageSequence === damage.sequence;
    buffEvents = Object.freeze([...buffEvents, Object.freeze({
      sequence, turn: joining ? 0 : turn ?? 0, stage, ...(combat ? { exchangeKey: `${exchange.turn}:${exchange.index}` } : {}),
      ...(joining ? {} : { commandOrder: replyOrdinal }),
      ...(poisonTick ? { phaseDamageSequence: damage.sequence } : {}),
      ...(paralysisAfterPoison ? { afterPhaseDamageSequence: damage.sequence } : {}), op, side, index: target, id, value, turns,
    })]);
  }

  /**
   * Damage and healing of the current character outside an exchange, such as poison right before the Move result:
   * HP.as and StandChara queue the gauge and the hit effect in the view sequence where the command arrived.
   */
  function recordHitPointEvent({ kind, player, index, value, nonHostile }) {
    if (hitPointEvents.length >= 1024) return;
    const side = player ? 'player' : 'opponent';
    const position = roster[side];
    // Entrant raises DAMAGE, HEAL and CHANGE for its current character only; an unindexed event that arrives while
    // that character is being replaced has no certain target.
    if (index !== null ? index !== position.activeIndex
      : characterChange && !characterChange.applied[side] && !characterChange[player ? 'playerDone' : 'opponentDone']) return;
    const target = index ?? characterChange?.applied[side]?.index ?? position.activeIndex;
    hitPointEvents = Object.freeze([...hitPointEvents, Object.freeze({
      sequence: (hitPointEvents.at(-1)?.sequence ?? 0) + 1, turn: turn ?? 0, stage: hitPointStage(),
      side, index: target, kind, value, ...(kind === 'damage' ? { nonHostile } : {}), hp: position.cards[target]?.hp ?? null,
    })]);
  }

  /** sc_duel_bonus_event: BonusMessScene queues the notice and the counter in the view sequence where it arrived. */
  function recordBonus({ type, value }) {
    if (bonusEvents.length >= 512) return;
    const sequence = (bonusEvents.at(-1)?.sequence ?? 0) + 1;
    const stage = buffStage();
    const combat = phase === 'moved' && stage % 2 === 1 && sceneCombat?.exchange === exchange
      && sceneCombat.healthEvents.length < 192;
    if (combat) {
      sceneCombat.healthEvents.push({ kind: 'bonus', player: true, value: 0, bonusSequence: sequence,
        beforeReveal: !exchange.cards, presentationOrder: ++presentationOrder });
    }
    bonusEvents = Object.freeze([...bonusEvents, Object.freeze({
      sequence, turn: turn ?? 0, stage, ...(combat ? { exchangeKey: `${exchange.turn}:${exchange.index}` } : {}), type, value,
    })]);
  }

  function receivePassiveBadge(reply) {
    const { player, passiveNo, enabled } = readQuestPassiveStateReply(reply);
    const side = player ? 'player' : 'opponent';
    if (characterChange && !characterChange.applied[side] && !characterChange[player ? 'playerDone' : 'opponentDone']) return false;
    const badge = passiveBadges[side][0];
    if (!badge) return false;
    const { index, cardId, activeNos } = badge;
    const active = activeNos.has(passiveNo);
    if (enabled && !active && activeNos.size >= QUEST_PASSIVE_BADGE_LIMIT) return false;
    const duringDraw = phase === 'preparing' && draw?.passiveBaseline != null;
    if (duringDraw) draw.steps.push(Object.freeze({ command: reply.command, player, index, cardId, passiveNo, enabled }));
    if (!duringDraw && enabled !== active) {
      // Outside the draw each SC115/116 is its own queued command; the view shows them one command slot apart.
      passiveLog.push(Object.freeze({ sequence: ++passiveLogSequence, side, index, cardId, passiveNo, enabled,
        commandOrder: replyOrdinal, turn: turn ?? 0, stage: buffStage() }));
      if (passiveLog.length > 128) passiveLog.splice(0, passiveLog.length - 128);
    }
    if (enabled) activeNos.add(passiveNo);
    else activeNos.delete(passiveNo);
    return duringDraw || enabled !== active;
  }

  function awaitingCreatorAttack() {
    // The original passive checks for turn 18 after the regular movement change phase.
    if (turn + turnOffset !== 18 || exchange?.index !== 1 || exchange.phase !== 'awaiting-attack'
        || nextCombatReply !== QUEST_ATTACK_PHASE_START_REPLY) return false;
    if (phase === 'moved') return !characterChange;
    const stagedOpponent = characterChange?.applied.opponent;
    return phase === 'character-change' && characterChange?.kind === 'movement' && characterChange.closed
      && characterChange.turn === turn && stagedOpponent?.index === roster.opponent.activeIndex
      && stagedOpponent.cardId === QUEST_CREATOR_CARD;
  }

  function applyTransform(card, side, index, cardId, player) {
    card.cardId = cardId;
    bindPassiveActor(side, index, cardId);
    card.seedDamage = 0;
    card.hp = transformBaseHp;
    card.alive = true;
    changedHp.delete(card); // The original replacement starts at its own base HP.
    delete card.featConditions;
    delete card.featConditionSteps;
    delete card.featReplacements;
    if (player) readyFeats.clear();
  }

  function receiveTransformedCharacter(reply) {
    const { player, cardId } = readQuestCharaTransformReply(reply);
    const side = player ? 'player' : 'opponent';
    const { activeIndex: index, cards } = roster[side];
    const card = cards[index];
    if (phase === 'settling' && !player && onStateChange) {
      // CharaCard PASSIVE_CREATOR also runs on an HP 0 inside the move phase (a poison tick): Ruby sends SC112 and
      // SC111 before the move result, and Flash plays them in that order.
      if (cardId !== QUEST_FIRE_GODDESS_CARD || card?.cardId !== QUEST_CREATOR_CARD || settlingTransforms.length >= 4
          || !transformBaseHp) throw new SessionError('protocol');
      const previousCardId = card.cardId;
      applyTransform(card, side, index, cardId, player);
      settlingTransforms.push({ kind: 'transform', player, index, previousCardId, cardId, value: card.hp });
      return true;
    }
    const beforeCombat = !player && awaitingCreatorAttack();
    const resolving = phase === 'moved' && !characterChange && exchange?.phase === 'resolving';
    const afterDice = resolving && exchange.dice;
    // Direct damage once the battle points are set (SC54) and before the dice (SC56): PASSIVE_CREATOR runs right there,
    // so SC112/SC111 come ahead of SC55 and SC56, and Flash plays the change before the roll.
    const beforeDice = resolving && !exchange.dice;
    if (sceneCombat?.exchange !== exchange || (!beforeCombat && !afterDice && !beforeDice) || cardId !== QUEST_FIRE_GODDESS_CARD) {
      throw new SessionError('protocol');
    }
    const health = sceneCombat.healthEvents;
    if (card?.cardId === cardId
        && health.some((event) => event.kind === 'transform' && event.player === player && event.index === index)) return false;
    const hasDiceDamage = afterDice && exchange.damage.some((hit) => hit.player === player && hit.damage > 0 && !hit.nonHostile
      && hit.presentationOrder > exchange.dice.presentationOrder);
    const hasPointDamage = beforeDice && exchange.damage.some((hit) => hit.player === player && hit.damage > 0);
    if (card?.cardId !== QUEST_CREATOR_CARD || health.length >= 192
        || !(beforeCombat ? card.alive === true : afterDice ? hasDiceDamage : hasPointDamage)) {
      throw new SessionError('protocol');
    }
    const previousCardId = card.cardId;
    applyTransform(card, side, index, cardId, player);
    exchange.hitPoints[side] = null;
    if (beforeDice && !exchange.cards) {
      // Both drops are closed (SC54): QuestView plays the damage, the feats and this change from their own commands,
      // before Determine Battle Point (SC55) sweeps the table.
      exchange.preRevealTransform = true;
      revealUsedFeats();
    }
    health.push({
      kind: 'transform', player, index, previousCardId, cardId, value: card.hp,
      beforeReveal: beforeCombat || (beforeDice && !exchange.cards), ...(beforeCombat ? { beforeCombat: true } : {}),
      presentationOrder: ++presentationOrder,
    });
    return true;
  }

  function receiveTransformCinematic(reply) {
    if (phase === 'settling') {
      const sideFlag = reply.byte();
      const passiveId = reply.int();
      reply.done();
      const transform = settlingTransforms.at(-1);
      if (sideFlag !== 0 || passiveId !== QUEST_CREATOR_PASSIVE || transform?.kind !== 'transform') return false;
      settlingTransforms.push({ ...transform, kind: 'transform-cinematic', passiveId });
      return true;
    }
    const beforeCombat = awaitingCreatorAttack();
    if (sceneCombat?.exchange !== exchange || (!beforeCombat && (phase !== 'moved' || exchange?.phase !== 'resolving'))) return false;
    const sideFlag = reply.byte();
    const passiveId = reply.int();
    reply.done();
    if ((sideFlag !== 0 && sideFlag !== 1) || passiveId !== QUEST_CREATOR_PASSIVE) return false;
    const player = sideFlag === 1;
    const health = sceneCombat.healthEvents;
    const transform = health.findLast((event) => event.player === player
      && (event.kind === 'transform' || event.kind === 'transform-cinematic'));
    if (transform?.kind !== 'transform' || Boolean(transform.beforeCombat) !== beforeCombat || health.length >= 192) return false;
    const active = roster[player ? 'player' : 'opponent'];
    if (active.activeIndex !== transform.index || active.cards[transform.index].cardId !== transform.cardId) return false;
    health.push({ ...transform, kind: 'transform-cinematic', passiveId, presentationOrder: ++presentationOrder });
    return true;
  }

  function completeCharacterChange() {
    if (!characterChange?.closed) return;
    const { kind, applied } = characterChange;
    for (const side of ['player', 'opponent']) {
      const update = applied[side];
      if (!update) continue;
      const selected = roster[side].cards[update.index];
      if (side === 'player' && (roster.player.activeIndex !== update.index || selected.cardId !== update.cardId)) readyFeats.clear();
      // Keep the raw SC72 change for presentation even if SC112 already replaced that card.
      const transformed = side === 'opponent' && kind === 'movement' && selected.cardId === QUEST_FIRE_GODDESS_CARD
        && sceneCombat?.healthEvents.some((event) => event.kind === 'transform' && event.beforeCombat
          && !event.player && event.index === update.index && event.previousCardId === update.cardId);
      if (selected.cardId !== update.cardId && !transformed) {
        selected.cardId = update.cardId;
        delete selected.featConditions;
        delete selected.featConditionSteps;
        delete selected.featReplacements;
        selected.hp = null;
        changedHp.add(selected);
        void loadRevealedHp(selected).catch(() => {});
      }
      selected.alive = true;
      roster[side].activeIndex = update.index;
    }
    lastCharacterChange = { kind, turn: characterChange.turn, ...applied };
    characterChange = null;
    if (pending?.kind !== 'character') return;
    if (applied.player?.index === pending.character.index && applied.player.cardId === pending.character.cardId) {
      pending.resolve(applied.player);
    } else pending.reject(new SessionError('quest-character-overridden'));
  }

  function defeatedCardSweep({ playerCards, opponentCards }) {
    const revealed = exchange.cards && new Set(exchange.cards.opponentCards.map(({ id }) => id));
    return Object.freeze({
      playerCardIds: Object.freeze(playerCards),
      opponentCardCount: opponentCards.length,
      opponentCardIds: revealed && opponentCards.every((id) => revealed.has(id)) ? Object.freeze(opponentCards) : null,
    });
  }

  function receiveCharacterChange(reply) {
    const state = readQuestCombatBoundaryReply(reply, { includeOpponentCards: Boolean(onStateChange) });
    if (reply.command === QUEST_CHARA_CHANGE_START_REPLY) {
      if (phase !== 'moved' || nextCombatReply !== QUEST_ATTACK_PHASE_START_REPLY) throw new SessionError('protocol');
      confirmActiveCharacters();
      openCharacterChange('movement', state);
    } else if (reply.command === QUEST_DEAD_CHARA_CHANGE_REPLY) {
      if (phase !== 'moved' || !finishCombat('complete', 'character-change')) throw new SessionError('protocol');
      const discarded = new Set(state.playerCards);
      hand = hand.filter((card) => !discarded.has(card.id));
      openCharacterChange('defeated', state, onStateChange ? defeatedCardSweep(state) : undefined);
    } else {
      if (phase !== 'character-change' || nextCombatReply !== reply.command) throw new SessionError('protocol');
      const { kind, playerDone, opponentDone, applied } = characterChange;
      if ((!playerDone && !applied.player) || (!opponentDone && !applied.opponent)) throw new SessionError('protocol');
      characterChange.closed = true;
      if (reply.command === QUEST_CHARA_CHANGE_FINISH_REPLY) gameDuel?.onOperationCheck?.();
      // A Game foe's reserve stays masked as 0 until the closing phase discloses the seat it changed to.
      if (gameDuel && applied.opponent && roster.opponent.cards[applied.opponent.index].cardId === 0) {
        roster.opponent.cards[applied.opponent.index].cardId = applied.opponent.cardId;
      }
      for (const [side, { index, power, maskOther }] of Object.entries(characterChange.weaponPowers ?? {})) {
        if (applied[side]?.index !== index) continue;
        if (maskOther) weaponPowers[side].fill(null);
        weaponPowers[side][index] = power;
      }
      if (kind === 'defeated') beginNextTurn();
      else waitForCombat(QUEST_ATTACK_PHASE_START_REPLY);
    }
  }

  function observeRosterHp(update, revival) {
    const side = update.player ? 'player' : 'opponent';
    const position = roster[side];
    // An unindexed HP event emitted while the real character is switching can target either slot.
    if (update.index === null && characterChange && update.value !== 0) {
      const applied = characterChange.applied[side];
      if (!applied && !characterChange[update.player ? 'playerDone' : 'opponentDone']) {
        for (const card of position.cards) {
          changedHp.add(card);
          card.hp = null;
          card.alive = null;
        }
        return;
      }
    }
    const card = position.cards[update.index ?? characterChange?.applied[side]?.index ?? position.activeIndex];
    if (!card) throw new SessionError('protocol');
    if (revival && card.alive !== false) {
      if (card.alive === null && update.value > 0) {
        changedHp.add(card);
        card.alive = true;
      }
      return;
    }
    if (update.kind === 'absolute' || update.value !== 0) changedHp.add(card);
    if (update.kind === 'absolute') card.hp = update.value;
    else if (card.hp !== null) card.hp += update.kind === 'heal' ? update.value : -update.value;
    else if (Number.isInteger(card.revealDelta)) card.revealDelta += update.kind === 'heal' ? update.value : -update.value;
    if (update.kind === 'absolute') delete card.revealDelta;
    if (card.hp !== null) card.alive = card.hp > 0;
    else if (update.value !== 0) {
      const raises = update.kind === 'heal' ? update.value > 0 : update.value < 0;
      card.alive = raises ? true : card.alive === false ? false : null;
    }
  }

  function settlementSnapshot() {
    if (!settlement) return null;
    const bonusPending = duelFinish?.bonus ?? null;
    const duelResult = duelFinish?.result === 0 ? 0 : 1;
    return { ...settlement, bonusPending, canReturn: bonusPending === false && duelResult === settlement.result };
  }

  function outcomeSnapshot() {
    if (!outcomeState) return null;
    const canReturn = !duelFinish?.bonus || reward?.snapshot().phase === 'claimed';
    return Object.freeze({
      inventoryId, questId, state: outcomeState, duel: outcomeDuel,
      quest: questFinish && Object.freeze({ ...questFinish }), receipt: outcomeReceipt,
      dialogues: Object.freeze(storyDialogues.slice()),
      canReturn: Boolean(canReturn && (outcomeState === 'settled' || (outcomeState === 'land-cleared' && outcomeNextLands.length > 0))),
      nextLands: outcomeNextLands,
    });
  }

  function failQuestOutcome() {
    clearTimeout(outcomeDeadline);
    outcomeState = 'uncertain';
    outcomeNextLands = Object.freeze([]);
    reward?.invalidate();
    if (!duelFinish) uncertain();
    publishBattlePhase(true);
  }

  function markDuelFinished() {
    if (playerChance) {
      playerChance = undefined;
      pending?.reject(new SessionError('quest-battle-unavailable'));
    }
    if (exchange) {
      exchange.duelFinish = duelFinish;
      finishCombat('terminal');
    } else if (onStateChange) {
      clearTimeout(settlementTimer);
      phase = 'terminal';
      pending?.reject(new SessionError('quest-battle-unavailable'));
    } else uncertain();
  }

  function hasNextLand() {
    return continuation && run.positions?.get(slot)?.nextMask > 0;
  }

  function expectsLandContinuation() {
    return hasNextLand() && duelFinish?.result === 0 && (!duelFinish.bonus || bonusGameTreasure);
  }

  function expectsFixedTreasure() {
    return fixedTreasure && duelFinish?.result === 0 && !duelFinish.bonus;
  }

  function expectsBonusTreasure() {
    return bonusGameTreasure && duelFinish?.result === 0 && duelFinish.bonus;
  }

  function confirmLandProgress() {
    if (landFence) return;
    const signal = catalogRequests.signal;
    landFence = Promise.resolve().then(async () => {
      if (signal.aborted || outcomeState !== 'awaiting-settlement' || questDeleted || questFinish) return;
      await continuation.fence(signal);
      if (signal.aborted || outcomeState !== 'awaiting-settlement' || questDeleted || questFinish) return;
      if (settlementMap.questFlag !== null || settlementMap.questClearNum !== null) return;
      const damage = Object.freeze(arrivedDamage.slice());
      const receipt = continuation.reconcile({
        kind: 'land-progress', inventoryId, questId, deckIndex, damage,
        avatar: { ...settlementAvatar }, map: { ...settlementMap, progress }, cards: [...awards.values()],
        grants: grants.slice(), ...(treasure ? { treasure } : {}),
      });
      run.progress = progress;
      run.damage = damage;
      clearTimeout(outcomeDeadline);
      outcomeReceipt = freezeQuestReceipt(receipt);
      outcomeNextLands = nextSceneLands(run.positions, slot, progress);
      outcomeState = 'land-cleared';
      publishBattlePhase(true);
    }).catch(() => { if (!signal.aborted) failQuestOutcome(); });
  }

  function nextLands() {
    if (!routeReceiptReady()) return [];
    return nextBattleLands(run.positions, slot, progress);
  }

  function routeReceiptReady() {
    return duelFinish?.result === 0 && !duelFinish.bonus && !questDeleted && !questFinish && !settlement
      && progress !== null && arrivedDamage !== null && phase !== 'uncertain' && phase !== 'closed';
  }

  function loadRoute() {
    if (run.positions || loadingRoute || routeRequests >= 2 || catalogRequests.signal.aborted) return;
    routeRequests += 1;
    loadingRoute = true;
    const signal = AbortSignal.any([catalogRequests.signal, AbortSignal.timeout(3500)]);
    void readQuestRoute(questId, signal).then((positions) => {
      if (!signal.aborted && positions?.has(slot)) run.positions = positions;
    }).catch(() => {}).finally(() => {
      loadingRoute = false;
      if (routeReceiptReady()) loadRoute();
    });
  }

  // WatchServer's own events: SC92 ends the replay with the winner's name (WatchResultScene), SC96 answers the exit
  // button, and SC93 to SC95 restate a duel already under way (WatchRealDuel#make_init_commands).
  let deckReset = null;
  let spectatorSequence = 0;
  // WatchRealDuel#make_init_commands restates a duel already under way: the hands (one masked refill), table drops,
  // deck, distance, the turn, then the current phase handler again. A spectator joining in the movement phase deals
  // that hand as the turn's draw. In any other phase it keeps the counts and joins at the next movement phase.
  let audienceJoin = null;
  let joinedPhase = null;
  let watchInitiative = false;
  const AUDIENCE_JOIN_REPLIES = new Set([...QUEST_TURN_REPLIES, QUEST_DIRECTION_REPLY, QUEST_MOVE_CARD_ADD_REPLY,
    QUEST_MOVE_CARD_REMOVE_REPLY, QUEST_MOVE_PHASE_FINISH_REPLY, QUEST_MOVE_RESULT_REPLY, QUEST_BATTLE_CARD_ADD_REPLY,
    QUEST_BATTLE_CARD_REMOVE_REPLY, ...QUEST_COMBAT_REPLIES, QUEST_CHARA_CHANGE_REPLY, QUEST_DECK_INIT_REPLY,
    QUEST_MOVE_SUBMITTED_REPLY, QUEST_ATTACK_SUBMITTED_REPLY, QUEST_DEFENCE_SUBMITTED_REPLY, QUEST_POINT_UPDATE_REPLY,
    QUEST_PUBLIC_MOVE_DISTANCE_REPLY, QUEST_CARD_ROTATE_REPLY]);

  function receiveAudienceJoin(reply) {
    if (!audience || !AUDIENCE_JOIN_REPLIES.has(reply.command)) return false;
    if (!audienceJoin) {
      // Only a replay of a recorded duel opens with the restated refill; a watch from the start opens with SC14.
      if (ready !== null || turn !== null || reply.command !== QUEST_ACTION_REFILL_REPLY) return false;
      audienceJoin = { state: 'collecting', turn: null, playerTable: [], opponentTable: 0, points: [] };
    }
    const join = audienceJoin;
    const command = reply.command;
    if (command === QUEST_ACTION_REFILL_REPLY || command === QUEST_EVENT_REFILL_REPLY) {
      const refill = unmask(readQuestRefillReply(reply, masked));
      // The restated phase handler repeats the refill that the opening refill already counted.
      if (join.state === 'phase') {
        join.state = 'waiting';
        return true;
      }
      hand ??= [];
      hand.push(...(command === QUEST_EVENT_REFILL_REPLY ? refill.cards.map((card) => ({ ...card, event: true }))
        : refill.cards));
      opponentHeldCount = (opponentHeldCount ?? 0) + refill.opponentDrawCount;
      return true;
    }
    if (command === QUEST_TURN_REPLY) {
      // The turn after a combat-phase join: the held hand is the surviving hand of an ordinary next turn.
      if (join.state === 'waiting') {
        audienceJoin = null;
        return false;
      }
      const next = readQuestTurnReply(reply);
      join.state = 'phase';
      join.turn = next;
      turn = next;
      return true;
    }
    if (command === QUEST_MOVE_PHASE_START_REPLY && join.turn !== null) {
      startAudienceMove(reply);
      return true;
    }
    // A restated drop phase states both sides' battle points first, the foe's then the host's.
    if (join.state === 'phase' && command === QUEST_POINT_UPDATE_REPLY && join.points.length < 2) {
      join.points.push(readCombatPoints(reply));
      return true;
    }
    if (join.state === 'phase' && onStateChange
        && (command === QUEST_ATTACK_PHASE_START_REPLY || command === QUEST_DEFENCE_PHASE_START_REPLY)) {
      startAudienceCombat(reply);
      return true;
    }
    // Any other restated phase: Flash already holds the dealt hand, so the spectator sees it at once and the rest
    // of this turn only moves cards out of it.
    if (join.state === 'phase') join.state = 'waiting';
    if (join.state === 'waiting') join.held = true;
    try { return holdAudienceJoin(join, reply); } finally { publishBattlePhase(true); }
  }

  function holdAudienceJoin(join, reply) {
    const command = reply.command;
    if (command === QUEST_MOVE_CARD_ADD_REPLY || command === QUEST_MOVE_CARD_REMOVE_REPLY
        || command === QUEST_BATTLE_CARD_ADD_REPLY || command === QUEST_BATTLE_CARD_REMOVE_REPLY) {
      const moving = command === QUEST_MOVE_CARD_ADD_REPLY || command === QUEST_MOVE_CARD_REMOVE_REPLY;
      const { player, index } = moving ? readQuestMoveCardReply(reply, masked) : readQuestBattleCardReply(reply, masked);
      const adding = command === QUEST_MOVE_CARD_ADD_REPLY || command === QUEST_BATTLE_CARD_ADD_REPLY;
      if (index < 0) return true;
      if (player) {
        hand ??= [];
        if (adding && hand.length) join.playerTable.push(hand.shift());
        else if (!adding && join.playerTable.length) hand.push(join.playerTable.pop());
      } else {
        join.opponentTable += adding ? 1 : -1;
        if (opponentHeldCount !== null) opponentHeldCount += adding ? -1 : 1;
      }
      return true;
    }
    // The movement result and the battle point phase spend whatever lay on the table.
    if (command === QUEST_MOVE_RESULT_REPLY || command === QUEST_BATTLE_CARDS_REPLY) {
      join.playerTable.length = 0;
      join.opponentTable = 0;
      return true;
    }
    // DuelCharaCards.changeStartHandler opens the selector on the dead change phase start, restated or live, for a
    // spectator too; charaChangeSuccess and the phase finish close it.
    if (command === QUEST_DEAD_CHARA_CHANGE_REPLY) {
      const { playerDone, opponentDone } = readQuestCombatBoundaryReply(reply, { includeOpponentCards: Boolean(onStateChange) });
      join.change = { kind: 'defeated', turn, playerDone, opponentDone, closed: false, applied: { player: null, opponent: null } };
      return true;
    }
    if (command === QUEST_DEAD_CHARA_CHANGE_FINISH_REPLY) {
      if (join.change) join.change.closed = true;
      return true;
    }
    if (command === QUEST_CHARA_CHANGE_REPLY) {
      const update = readQuestCharaChangeReply(reply, { includeWeaponBonus: Boolean(onStateChange) });
      const side = update.player ? 'player' : 'opponent';
      const selected = roster[side].cards[update.index];
      if (!selected) throw new SessionError('protocol');
      if (join.change && !join.change.closed) join.change.applied[side] = { index: update.index, cardId: update.cardId };
      if (update.weaponBonus !== undefined) {
        weaponBonuses[side][update.index] = update.weaponBonus;
        receiveWeaponPower(side, update, update.weaponBonus);
      }
      if (selected.cardId !== update.cardId) {
        selected.cardId = update.cardId;
        selected.hp = null;
        changedHp.add(selected);
        void loadRevealedHp(selected).catch(() => {});
      }
      roster[side].activeIndex = update.index;
      bindPassiveActor(side, update.index, update.cardId);
      return true;
    }
    return true;
  }

  // A spectator joining while a side drops battle cards. WatchRealDuel restated the hands, each card already on the
  // table and the drop phase itself, and Flash plays those handlers as it would live: the exchange opens in that
  // phase with the restated tables. Whether it is the turn's first or second exchange is not restated.
  function startAudienceCombat(reply) {
    const join = audienceJoin;
    audienceJoin = null;
    hand ??= [];
    turn = join.turn;
    phase = 'moved';
    joinedPhase = { initiative: watchInitiative, waits: 0, banner: 'drw' };
    openExchange(1);
    exchange.audienceJoin = true;
    let foeDropping;
    if (reply.command === QUEST_ATTACK_PHASE_START_REPLY) {
      const playerAttacks = readQuestAttackPhaseReply(reply);
      openAttack(playerAttacks);
      foeDropping = !playerAttacks;
    } else {
      const playerDefends = readQuestDefencePhaseReply(reply);
      confirmActiveCharacters();
      exchange.playerAttacks = !playerDefends;
      exchange.phase = playerDefends ? 'defense' : 'resolving';
      sceneCombat.defenceStartedAt = performance.now();
      moveJoinedPhase(true, playerDefends);
      waitForCombat(QUEST_DEFENCE_PHASE_FINISH_REPLY, QUEST_COMBAT_WAIT + TIMEOUT);
      // The attacker's cards stay on the table through the defence phase.
      foeDropping = true;
      if (playerDefends) sceneCombat.opponentSelectedCount = join.opponentTable;
    }
    exchange.battleTable.push(...join.playerTable);
    sceneCombat.opponentTableCount = foeDropping ? join.opponentTable : null;
    for (const { player, value, activeCards } of join.points) {
      sceneCombat.points[player ? 'player' : 'opponent'] = value;
      sceneCombat[player ? 'playerPointCards' : 'opponentPointCards'] = activeCards;
    }
  }

  // The spectator's first movement phase: the hand held so far arrives as this turn's draw, then the restated drops.
  function startAudienceMove(reply) {
    const join = audienceJoin;
    audienceJoin = null;
    const cards = hand ?? [];
    const foe = opponentHeldCount ?? 0;
    hand = [];
    turn = join.turn;
    ready = null;
    readyParts = { turn: join.turn,
      action: { cards: cards.filter((card) => !card.event).concat(join.playerTable.filter((card) => !card.event)),
        opponentDrawCount: foe + join.opponentTable },
      event: { cards: cards.filter((card) => card.event).concat(join.playerTable.filter((card) => card.event))
        .map(({ id, up }) => ({ id, up })), opponentDrawCount: 0 } };
    draw = { turn: join.turn, status: 'receiving', passiveBaseline: freezePassiveBadges(), opponentCountBefore: 0, steps: [] };
    recordDrawRefill(QUEST_ACTION_REFILL_REPLY, readyParts.action);
    recordDrawRefill(QUEST_EVENT_REFILL_REPLY, readyParts.event);
    opponentHeldCount = 0;
    phase = 'preparing';
    readyStep = QUEST_TURN_REPLIES.indexOf(QUEST_MOVE_PHASE_START_REPLY);
    receiveReady(reply);
    // Restated drops (entrant_move_card_add_action_handler) stay on the table.
    for (const card of join.playerTable) {
      const at = hand.findIndex(({ id }) => id === card.id);
      if (at >= 0) moveTable.push(...hand.splice(at, 1));
    }
    opponentMoveCount = join.opponentTable;
    opponentHeldCount -= join.opponentTable;
  }

  function finishWatch(finish) {
    if (outcomeState) return;
    outcomeDuel = Object.freeze(finish);
    duelFinish = { result: null, bonus: false };
    outcomeState = 'watch-finished';
    clearTimeout(settlementTimer);
    // As markDuelFinished: a deciding exchange closes on a terminal boundary, otherwise the duel itself ends.
    if (exchange && !['complete', 'terminal', 'uncertain', 'closed'].includes(exchange.phase)) {
      exchange.duelFinish = duelFinish;
      finishCombat('terminal');
    } else phase = 'terminal';
    unsubscribe();
    try { gameDuel.onFinish?.(outcomeDuel); } catch { /* The spectator view still shows the finish. */ }
  }

  // Also the Watch connection itself going away: WatchCtrl#getServerDisconnectedHandler → abortGame, with no alert.
  function abortWatch() {
    if (!audience || phase === 'closed') return;
    finishWatch({ end: false, winnerName: '', roomOut: false, aborted: true });
    publishBattlePhase(true);
  }

  function receiveSpectator(reply) {
    if (!audience || phase === 'closed') return;
    switch (reply.command) {
      case WATCH_FINISH_EVENT_REPLY:
        finishWatch({ ...readWatchFinish(reply), roomOut: false, aborted: false });
        break;
      case WATCH_ROOM_OUT_REPLY:
        reply.done();
        finishWatch({ end: false, winnerName: '', roomOut: true, aborted: false });
        break;
      case WATCH_CHARA_BUFF_REPLY:
        // WatchServer#scSetCharaBuffEvent queues one buffCharaOnEvent for each restated status.
        { const { player, buffs } = readWatchCharaBuff(reply);
          for (const { id, value, turn: turns, index } of buffs) recordBuff({ op: 'on', player, index, id, value, turns }, true); }
        break;
      case WATCH_RESET_DECK_REPLY:
        deckReset = Object.freeze({ count: readWatchDeckReset(reply), sequence: ++spectatorSequence });
        break;
      case WATCH_INITIATIVE_DISTANCE_REPLY:
        ({ initiative: watchInitiative, distance: startDistance } = readWatchInitiative(reply));
        break;
      default:
        return;
    }
    publishBattlePhase(true);
  }

  function receiveSettlement(reply) {
    if (settlement || outcomeState === 'uncertain') return;
    if (reply.command === QUEST_DUEL_FINISH_REPLY) {
      if (duelFinish && (hasNextLand() || fixedTreasure || bonusGameTreasure)) {
        const duplicate = readQuestDuelFinishReply(reply, { awards: true });
        if (Object.entries(duplicate).some(([field, value]) => outcomeDuel[field] !== value)) failQuestOutcome();
      }
      if (!duelFinish && gameDuel) {
        outcomeDuel = Object.freeze(readQuestDuelFinishReply(reply, { awards: true }));
        duelFinish = { result: outcomeDuel.result, bonus: outcomeDuel.bonus };
        // Game rewards follow on the same peer under the Match reward observer, not a Quest settlement.
        outcomeState = 'bonus-pending';
        markDuelFinished();
        unsubscribe();
        try { gameDuel.onFinish?.(outcomeDuel); } catch { /* The verified finish remains on this peer. */ }
        return;
      }
      if (!duelFinish) {
        if (onStateChange) {
          outcomeDuel = Object.freeze(readQuestDuelFinishReply(reply, { awards: true }));
          const { result, bonus } = outcomeDuel;
          duelFinish = { result, bonus };
          outcomeState = bonus && !bonusGameTreasure ? 'bonus-pending' : 'awaiting-settlement';
          outcomeDeadline = setTimeout(failQuestOutcome, TIMEOUT);
          if (bonus && bonusGameTreasure) {
            reward = observeQuestBattleReward(socket, {
              canPlay: () => outcomeState === 'land-cleared' || outcomeState === 'settled',
              knowsCard: continuation.knowsCard,
              applyClaim: continuation.claimReward,
              itemInventory: continuation.itemInventory,
              mapFlag: continuation.mapBefore.questFlag,
              duel: outcomeDuel,
              publish: () => publishBattlePhase(true),
            });
          }
        } else duelFinish = readQuestDuelFinishReply(reply);
        markDuelFinished();
        if (bonusGameTreasure && !duelFinish.bonus) failQuestOutcome();
      }
      return;
    }

    switch (reply.command) {
      case QUEST_DELETED_REPLY:
        if (readQuestDeletedReply(reply) === inventoryId) {
          if (onStateChange && (!duelFinish || outcomeState === 'land-cleared')) return failQuestOutcome();
          if (expectsBonusTreasure() && hasNextLand()) return failQuestOutcome();
          if (expectsFixedTreasure() || expectsBonusTreasure()) {
            if (treasureStage !== 'delete') return failQuestOutcome();
            treasureStage = 'finish';
          }
          questDeleted = true;
        }
        break;
      case QUEST_FINISH_REPLY: {
        const finish = readQuestFinishReply(reply);
        // Original battle settlement sends win or loss; draw is a quest loss.
        if (finish.inventoryId !== inventoryId) return;
        if (onStateChange && (!duelFinish || !questDeleted || finish.result !== (duelFinish.result === 0 ? 0 : 1))) {
          return failQuestOutcome();
        }
        if ((expectsFixedTreasure() || expectsBonusTreasure()) && treasureStage !== 'finish') return failQuestOutcome();
        if (finish.result !== 0 && finish.result !== 1) return;
        questFinish ??= finish;
        if (exchange) {
          exchange.questFinish = questFinish;
          finishCombat('terminal');
        } else if (!onStateChange) uncertain();
        break;
      }
      case QUEST_PROGRESS_REPLY: {
        const update = readQuestProgressReply(reply);
        if (update.inventoryId !== inventoryId) break;
        const expected = duelFinish?.result === 0 && (previousProgress & (1 << slot)) === 0
          && update.progress === (previousProgress | (1 << slot));
        if (hasNextLand() && (!duelFinish || (expectsLandContinuation() && !expected))) {
          return failQuestOutcome();
        }
        if ((fixedTreasure || bonusGameTreasure) && !duelFinish) return failQuestOutcome();
        if (expectsBonusTreasure()) {
          if (!expected || treasureStage !== 'progress') return failQuestOutcome();
          treasureStage = 'treasure';
        }
        if (expectsFixedTreasure()) {
          if (!expected || treasureStage !== 'progress') return failQuestOutcome();
          treasureStage = fixedBattleGemTreasure ? 'gem-balance' : 'award';
        }
        if (expected) {
          progress ??= update.progress;
          if (!expectsLandContinuation() && !fixedBattleGemTreasure) run.progress = progress;
        }
        break;
      }
      case QUEST_DECK_STATE_REPLY: {
        const update = readQuestDeckStateReply(reply);
        if (update.deckIndex !== deckIndex) break;
        if ((hasNextLand() || fixedTreasure || bonusGameTreasure) && !duelFinish) return failQuestOutcome();
        if (expectsFixedTreasure() || expectsBonusTreasure()) {
          if (update.status !== QUEST_IN_PROGRESS || update.damage.some((damage) => damage < 0)) return failQuestOutcome();
          if (treasureStage === 'damage') treasureStage = hasNextLand() ? 'confirmed' : 'reset';
          else if (treasureStage === 'reset' && treasureMap && update.damage.every((damage) => damage === 0)) {
            treasureStage = treasureMap.questClearNum === null ? 'delete' : 'clear-count';
          } else return failQuestOutcome();
        }
        if (expectsLandContinuation() && !questDeleted && !questFinish) {
          if (progress === null || update.status !== QUEST_IN_PROGRESS || update.damage.some((damage) => damage < 0)
              || (arrivedDamage && !sameValues(arrivedDamage, update.damage))) return failQuestOutcome();
          arrivedDamage ??= update.damage;
          confirmLandProgress();
          break;
        }
        // This packet has no inventory ID; correlate only after this land's own progress.
        if (progress !== null && !questDeleted && update.status === QUEST_IN_PROGRESS) {
          arrivedDamage ??= update.damage;
          run.damage = arrivedDamage;
          queueMicrotask(() => { if (routeReceiptReady()) loadRoute(); });
        }
        break;
      }
      case QUEST_CHARACTER_AWARD_REPLY: {
        const card = readQuestCharacterAwardReply(reply);
        if (characterTreasure && expectsFixedTreasure()) {
          if (awards.has(card.inventoryId) || continuation.knowsCard(card.inventoryId) || awards.size >= MAX_QUEST_ROWS) {
            return failQuestOutcome();
          }
          if (ownCardTreasure && !['progress', 'award'].includes(treasureStage)) return failQuestOutcome();
          if (card.cardId === characterTreasure.value) {
            if (treasureStage === 'award') {
              treasureCard = card;
              treasureStage = 'treasure';
            } else if (treasureStage === 'treasure' || (!ownCardTreasure && treasureStage === 'progress')) {
              return failQuestOutcome();
            }
          }
        }
        if (awards.size < MAX_QUEST_ROWS && !awards.has(card.inventoryId)) awards.set(card.inventoryId, card);
        break;
      }
      case QUEST_ITEM_GRANTED_REPLY:
      case QUEST_SLOT_GRANTED_REPLY: {
        const item = reply.command === QUEST_ITEM_GRANTED_REPLY;
        const row = item ? readQuestItemReply(reply) : readQuestSlotGrantReply(reply);
        if (grants.length >= MAX_QUEST_ROWS || grants.some((grant) => grant.item === item && grant.inventoryId === row.inventoryId)) {
          return failQuestOutcome();
        }
        const grant = Object.freeze({ item, ...row });
        grants.push(grant);
        const chest = item ? grantTreasure.type === QUEST_ITEM_TREASURE_TYPE && row.itemId === grantTreasure.value
          : grantTreasure.type === QUEST_SLOT_CARD_TREASURE_TYPE && row.kind === grantTreasure.slotType
            && row.cardId === grantTreasure.value;
        // The chest's own grant follows SC19; an achievement it completes may add others before SC25.
        if (chest && expectsFixedTreasure() && treasureStage === 'award') {
          treasureGrant = grant;
          treasureStage = 'treasure';
        }
        break;
      }
      case QUEST_TREASURE_REPLY: {
        if (expectsBonusTreasure()) {
          if (treasureStage !== 'treasure') return failQuestOutcome();
          readMatchingQuestTreasure(reply, bonusGameTreasure);
          treasureStage = 'damage'; // The original result scene owns this reward, not a separate map chest.
          break;
        }
        if (!expectsFixedTreasure() || treasureStage !== 'treasure') return failQuestOutcome();
        readMatchingQuestTreasure(reply, fixedTreasure);
        treasure = fixedBattleGemTreasure ? fixedGemReceipt(fixedBattleGemTreasure, treasureBalance)
          : grantTreasure ? { ...grantTreasure, grant: treasureGrant, receivedAt: performance.now() }
          : { ...characterTreasure, card: treasureCard, ...(ownCardTreasure || hasNextLand() ? { receivedAt: performance.now() } : {}) };
        treasureStage = 'damage';
        break;
      }
      case QUEST_GEMS_REPLY: {
        const { value } = readQuestSettlementValueReply(reply);
        if (fixedBattleGemTreasure && expectsFixedTreasure()) {
          // The duel's own absolute balance precedes SC19. Only the later SC10 belongs to the chest.
          if (treasureStage === 'progress') duelGemBalance = value;
          else if (treasureStage === 'gem-balance') {
            if (duelGemBalance === null || value !== duelGemBalance + fixedBattleGemTreasure.value) return failQuestOutcome();
            treasureBalance = value;
            treasureStage = 'treasure';
          } else if (treasureStage !== 'delete' || value <= settlementAvatar.gems) {
            // Terminal achievements may credit further absolute totals after the map updates and before deletion.
            return failQuestOutcome();
          }
        } else if (ownCardTreasure && expectsFixedTreasure() && treasureStage !== 'progress') {
          // Own Card may grant achievement Gems while the source creates the physical card.
          if (treasureStage !== 'award' || (settlementAvatar.gems !== null && value <= settlementAvatar.gems)) {
            return failQuestOutcome();
          }
        }
        settlementAvatar.gems = value;
        break;
      }
      case QUEST_ENERGY_REPLY:
        settlementAvatar.energy = readQuestEnergyReply(reply).energy;
        break;
      default: {
        const { field, value } = readQuestSettlementValueReply(reply);
        if ((expectsFixedTreasure() || expectsBonusTreasure()) && Object.hasOwn(settlementMap, field)) {
          const expectedStage = field === 'questClearNum' ? 'clear-count' : 'map-flag';
          if (treasureStage !== expectedStage || treasureMap?.[field] !== value) return failQuestOutcome();
          treasureStage = field === 'questClearNum' && treasureMap.questFlag !== null ? 'map-flag' : 'delete';
        }
        const group = Object.hasOwn(settlementAvatar, field) ? settlementAvatar : settlementMap;
        group[field] = value;
        break;
      }
    }
    if (questDeleted && questFinish) {
      if (fixedBattleGemTreasure && progress !== null) run.progress = progress;
      settlement = applySettlement({
        ...questFinish, questId, avatar: { ...settlementAvatar }, map: { ...settlementMap, progress },
        cards: [...awards.values()], grants: grants.slice(), ...(treasure ? { treasure } : {}),
      });
      if (onStateChange) {
        clearTimeout(outcomeDeadline);
        outcomeReceipt = freezeQuestReceipt(settlement);
        outcomeState = duelFinish.bonus && !bonusGameTreasure ? 'bonus-pending' : 'settled';
      }
    }
  }

  function receiveCombat(reply) {
    if (reply.command === QUEST_CHARA_CHANGE_START_REPLY || reply.command === QUEST_CHARA_CHANGE_FINISH_REPLY
        || reply.command === QUEST_DEAD_CHARA_CHANGE_REPLY || reply.command === QUEST_DEAD_CHARA_CHANGE_FINISH_REPLY) {
      receiveCharacterChange(reply);
      return;
    }
    if (['complete', 'terminal', 'uncertain'].includes(exchange.phase)) return;

    if (reply.command === QUEST_TURN_FINISH_REPLY) {
      readQuestCombatBoundaryReply(reply);
      if (closesTurn(exchange) && exchange.dice) beginNextTurn();
      else uncertain();
      return;
    }
    if (reply.command === QUEST_ATTACK_PHASE_START_REPLY && exchange.playerAttacks !== null) {
      const nextAttacker = readQuestAttackPhaseReply(reply);
      if (!nextAttacker) gameDuel?.onOperationCheck?.();
      if (exchange.index === 1 && exchange.dice && nextAttacker !== exchange.playerAttacks) {
        const staged = sceneCombat?.nextAttackPoints;
        if (finishCombat('complete')) {
          openExchange(2, staged?.player ? staged : undefined);
          openAttack(nextAttacker);
        }
      } else uncertain();
      return;
    }

    // Entrant.dice_roll_event sends a feat's extra roll through the result command, before or after the ordinary
    // result, with the feat owner's side in the first field. Flash plays each one as a roll of its own.
    if (reply.command === QUEST_BATTLE_DICE_REPLY && nextCombatReply !== QUEST_BATTLE_DICE_REPLY) {
      const dice = readQuestBattleDiceReply(reply);
      exchange.extraDice.push(onStateChange ? { ...dice, presentationOrder: ++presentationOrder } : dice);
      return;
    }
    if (reply.command !== nextCombatReply) throw new SessionError('protocol');
    switch (reply.command) {
      case QUEST_ATTACK_PHASE_START_REPLY: {
        const attacker = readQuestAttackPhaseReply(reply);
        if (!attacker) gameDuel?.onOperationCheck?.();
        if (characterChange?.closed && characterChange.kind === 'movement') {
          phase = 'moved';
          completeCharacterChange();
        }
        openAttack(attacker);
        break;
      }
      case QUEST_ATTACK_PHASE_FINISH_REPLY:
        exchange.attackCards = readQuestBattleCardsReply(reply);
        if (!exchange.playerAttacks) closeOpponentSelection(exchange.attackCards);
        if (!closeCombatDrop()) break;
        exchange.phase = 'awaiting-defense';
        waitForCombat(QUEST_DEFENCE_PHASE_START_REPLY);
        break;
      case QUEST_DEFENCE_PHASE_START_REPLY: {
        const playerDefends = readQuestDefencePhaseReply(reply);
        if (playerDefends === exchange.playerAttacks) throw new SessionError('protocol');
        if (!playerDefends) gameDuel?.onOperationCheck?.();
        exchange.phase = playerDefends ? 'defense' : 'resolving';
        if (sceneCombat?.exchange === exchange) {
          sceneCombat.defenceStartedAt = performance.now();
          if (!playerDefends) sceneCombat.opponentTableCount = 0;
        }
        moveJoinedPhase(true, playerDefends);
        waitForCombat(QUEST_DEFENCE_PHASE_FINISH_REPLY, QUEST_COMBAT_WAIT + TIMEOUT);
        break;
      }
      case QUEST_DEFENCE_PHASE_FINISH_REPLY:
        exchange.defenceCards = readQuestBattleCardsReply(reply);
        if (exchange.playerAttacks) closeOpponentSelection(exchange.defenceCards);
        if (!closeCombatDrop()) break;
        exchange.phase = 'resolving';
        waitForCombat(QUEST_BATTLE_CARDS_REPLY);
        break;
      case QUEST_BATTLE_CARDS_REPLY: {
        exchange.cards = readQuestBattleCardsReply(reply);
        if (sceneCombat?.exchange === exchange && sceneCombat.opponentSelectedCount !== null
            && sceneCombat.opponentSelectedCount !== exchange.cards.opponentCards.length) opponentHeldCount = null;
        if (sceneCombat?.exchange === exchange) sceneCombat.opponentTableCount = null;
        revealUsedFeats();
        consumePlayedCards(exchange.cards.playerCards);
        exchange.battleTable.length = 0;
        waitForCombat(QUEST_BATTLE_DICE_REPLY);
        break;
      }
      case QUEST_BATTLE_DICE_REPLY: {
        const dice = readQuestBattleDiceReply(reply);
        if (dice.playerAttacks !== exchange.playerAttacks) throw new SessionError('protocol');
        exchange.dice = onStateChange ? { ...dice, presentationOrder: ++presentationOrder } : dice;
        waitForCombat(null);
        break;
      }
    }
  }

  function receiveCardState(update) {
    switch (update.kind) {
      case 'value':
        // Both sides' rewrites land in one table keyed by the card; a reset restores the printed values.
        cardValues.set(update.id, Object.freeze({ upper: update.upper, lower: update.lower, reset: update.reset }));
        cardCommandOrder.set(update.id, replyOrdinal);
        return true;
      case 'max':
        // GameServer.scEntrantCardsMaxUpdateEvent keeps only the player's own maximum.
        if (!update.player || update.max === cardsMax) return false;
        cardsMax = update.max;
        return true;
      case 'turn':
        // MultiDuel#set_turn tells both entrants, so the same count arrives twice.
        if (turn === null || update.turn - turn === turnOffset) return false;
        turnOffset = update.turn - turn;
        return true;
      case 'lock':
        if (lockedCards.has(update.id)) return false;
        lockedCards.add(update.id);
        cardCommandOrder.set(update.id, replyOrdinal);
        return true;
      default:
        if (!lockedCards.size) return false;
        lockedCards.clear();
        return true;
    }
  }

  const replies = [
    ...QUEST_TURN_REPLIES, QUEST_DIRECTION_REPLY, QUEST_MOVE_CARD_ADD_REPLY, QUEST_MOVE_CARD_REMOVE_REPLY,
    QUEST_MOVE_PHASE_FINISH_REPLY, QUEST_MOVE_RESULT_REPLY, QUEST_ERROR_REPLY, QUEST_CONSTRAINT_REPLY,
    ...QUEST_CARD_STATE_REPLIES, ...QUEST_TRAP_REPLIES, ...QUEST_STAND_FORM_REPLIES,
    QUEST_BATTLE_CARD_ADD_REPLY, QUEST_BATTLE_CARD_REMOVE_REPLY, ...QUEST_COMBAT_REPLIES, ...QUEST_SETTLEMENT_REPLIES,
    ...QUEST_HAND_EFFECT_REPLIES, QUEST_CHARA_CHANGE_REPLY, QUEST_CHARA_TRANSFORM_REPLY, ...QUEST_ROSTER_HP_REPLIES,
    ...(onStateChange ? [QUEST_MOVE_SUBMITTED_REPLY, QUEST_ATTACK_SUBMITTED_REPLY, QUEST_DEFENCE_SUBMITTED_REPLY,
      QUEST_PUBLIC_MOVE_DISTANCE_REPLY,
      QUEST_POINT_UPDATE_REPLY, QUEST_POINT_REWRITE_REPLY, QUEST_FEAT_CONDITION_REPLY, QUEST_FEAT_REPLACEMENT_REPLY,
      QUEST_PASSIVE_USED_REPLY, ...QUEST_PASSIVE_STATE_REPLIES, QUEST_WEAPON_UPDATE_REPLY, QUEST_DUEL_BONUS_REPLY,
      QUEST_DECK_INIT_REPLY, QUEST_CHANCE_DEAL_REPLY, QUEST_MESSAGE_REPLY, QUEST_MESSAGE_STR_DATA_REPLY,
      ...QUEST_FEAT_REPLIES, ...QUEST_BUFF_REPLIES] : []),
    ...(onStateChange && !gameDuel ? [QUEST_DIALOGUE_REPLY] : []),
    ...(fixedTreasure || bonusGameTreasure ? [QUEST_TREASURE_REPLY] : []),
    ...(grantTreasure ? [QUEST_ITEM_GRANTED_REPLY, QUEST_SLOT_GRANTED_REPLY] : []),
    ...(bonusGameTreasure ? QUEST_REWARD_REPLIES : []),
  ];
  // GameServer sends ERROR_GAME_QUIT when the other player's connection ends: the original AI takes that seat and
  // the duel goes on. Flash only shows the alert (GameServer#scErrorNo, BaseCtrl#errorAlert).
  function receiveDuelError(reply) {
    const code = readQuestErrorReply(reply);
    if (gameDuel?.abortable && !audience && code === GAME_QUIT_ERROR) {
      opponentQuit = Object.freeze({ code, sequence: ++spectatorSequence });
      onStateChange?.();
    } else if (gameDuel?.abortable && !audience && GAME_ABORT_ERRORS.includes(code) && !outcomeState && phase !== 'uncertain') {
      // GameServer#oppnent_event_destructor: the duel is gone on the server. Flash shows the alert, clears its
      // queued commands and leaves for the Match lobby without a result (DuelCtrl#errorAbortGame).
      abortGameDuel(code);
    } else uncertain();
  }

  // Code 0: the Game connection itself is gone (DuelCtrl#getServerDisconnectedHandler → abortGame), with no alert.
  function abortGameDuel(code) {
    if (!gameDuel?.abortable || audience || outcomeState || phase === 'closed') return;
    outcomeDuel = Object.freeze({ aborted: true, code, end: false, winnerName: '', roomOut: false });
    duelFinish = { result: null, bonus: false };
    outcomeState = 'aborted';
    clearTimeout(settlementTimer);
    playerChance = undefined;
    pending?.reject(new SessionError('quest-battle-unavailable'));
    if (exchange && !['complete', 'terminal', 'uncertain', 'closed'].includes(exchange.phase)) {
      exchange.duelFinish = duelFinish;
      finishCombat('terminal');
    } else phase = 'terminal';
    unsubscribe();
    try { gameDuel.onFinish?.(outcomeDuel); } catch { /* The view still leaves the duel. */ }
    onStateChange?.();
  }

  function receiveReply(reply) {
    if (phase === 'closed') return;
    // The abandon reply owns the inventory and deck updates when a paused Quest is discarded.
    if ((reply.command === QUEST_DELETED_REPLY || reply.command === QUEST_DECK_STATE_REPLY)
        && continuation?.isAbandoning?.()) return;
    replyOrdinal += 1;
    if (audience && reply.command === QUEST_ERROR_REPLY) {
      // WatchServer#duel_abort_finish sends ERROR_GAME_ABORT; WatchCtrl#errorAbortGame leaves the duel.
      try { readQuestErrorReply(reply); } catch { /* Any error ends the replay. */ }
      abortWatch();
      return;
    }
    if (reply.command === QUEST_MESSAGE_REPLY || reply.command === QUEST_MESSAGE_STR_DATA_REPLY) {
      receiveDuelMessage(reply);
      return;
    }
    if (reply.command === QUEST_PUBLIC_MOVE_DISTANCE_REPLY) {
      if (phase !== 'settling') {
        // Flash takes every distance (Duel.setDistance). Outside the move result only the fog sends one here:
        // check_field_status_finish_turn restates the true distance as the fog runs out.
        try {
          const distance = readQuestPublicMoveDistanceReply(reply);
          if (distance && fogShown) {
            // With both sides in the fog the last field status comes before the distance: take one more after it.
            if (fogShown === 'ending') fogShown = false;
            startDistance = visibleDistance = distance;
            standFormEvents = Object.freeze([...standFormEvents.slice(-63), Object.freeze({
              sequence: (standFormEvents.at(-1)?.sequence ?? 0) + 1, side: 'player', op: 'distance', distance,
              order: ++fieldEventOrder, commandOrder: replyOrdinal, duelTurn: turn ?? 0, duelStage: buffStage(),
            })]);
            publishBattlePhase(true);
          }
        } catch { /* An invalid distance changes nothing. */ }
        return;
      }
      try {
        const distance = readQuestPublicMoveDistanceReply(reply);
        if (distance && distance !== publicMoveDistance) {
          publicMoveDistance = visibleDistance = distance;
          publishBattlePhase(true);
        }
      } catch { /* SC48 still carries the authoritative result. */ }
      return;
    }
    if (reply.command === QUEST_DECK_INIT_REPLY && (phase !== 'preparing' || draw?.status !== 'receiving')) {
      // The same SC101 can report a Chance refill or a card inserted by an ability.
      if (phase === 'settling') stageMoveDeckAddition(reply);
      else stageChanceDeckInit(reply);
      return;
    }
    if (reply.command === QUEST_DUEL_BONUS_REPLY) {
      if (phase === 'settling') stageMoveFeatBonus(reply);
      // The counter is presentation data: an unreadable bonus cannot change the duel state.
      try {
        recordBonus(readQuestDuelBonusReply(reply));
      } catch { return; }
      publishBattlePhase(true);
      return;
    }
    if (QUEST_BUFF_REPLIES.includes(reply.command)) {
      // Status icons are presentation data: an unreadable one cannot change the duel state.
      try { recordBuff(readQuestBuffReply(reply)); } catch { return; }
      publishBattlePhase(true);
      return;
    }
    if (receiveAudienceJoin(reply)) {
      publishBattlePhase(true);
      return;
    }
    const precedingMoveDeck = moveDeckProof === 'stock' || moveDeckProof === 'bonus' ? moveDeckProof : null;
    if (precedingMoveDeck) moveDeckProof = null;
    const precedingChancePlacement = chancePlacement;
    chancePlacement = undefined;
    const lostOpponentChance = Boolean(opponentChance && reply.command !== QUEST_CHANCE_DEAL_REPLY);
    if (lostOpponentChance) opponentChance = undefined;
    const weaponUpdate = reply.command === QUEST_WEAPON_UPDATE_REPLY;
    if (weaponUpdate || QUEST_PASSIVE_STATE_REPLIES.includes(reply.command)) {
      if (phase !== 'uncertain' && exchange?.phase !== 'uncertain' && !duelFinish && !questFinish) {
        let presentationChanged = false;
        try {
          presentationChanged = weaponUpdate ? receiveWeaponUpdate(reply) : receivePassiveBadge(reply);
        } catch { /* Equipment and passive labels are optional presentation data. */ }
        if (presentationChanged || lostOpponentChance) publishBattlePhase(true);
      }
      return;
    }
    // The recovery is emitted synchronously between our accepted drop and consumption on this observer.
    // Socket keep-alives are handled independently and never enter this list of battle replies.
    if (reply.command !== QUEST_ACTIVE_HEAL_REPLY && reply.command !== QUEST_ACTION_CARD_USED_REPLY
        && reply.command !== QUEST_PASSIVE_USED_REPLY) recoveryDrop = undefined;
    let combatChanged = false;
    try {
      if (reply.command === QUEST_CHANCE_DEAL_REPLY) {
        combatChanged = receiveChanceDeal(reply);
        return;
      }
      if (reply.command === QUEST_PASSIVE_USED_REPLY) {
        try { combatChanged = receiveTransformCinematic(reply); } catch { /* An optional cue carries no roster authority. */ }
        return;
      }
      if (reply.command === QUEST_FEAT_CONDITION_REPLY || reply.command === QUEST_FEAT_REPLACEMENT_REPLY) {
        combatChanged = receiveRosterFeat(reply);
        return;
      }
      if (reply.command === QUEST_POINT_REWRITE_REPLY) {
        combatChanged = receivePointRewrite(reply);
        return;
      }
      if (QUEST_FEAT_REPLIES.includes(reply.command)) {
        if (turn !== null && phase !== 'uncertain' && exchange?.phase !== 'uncertain' && !duelFinish && !questFinish) {
          combatChanged = receiveFeat(reply, precedingMoveDeck);
        }
        return;
      }
      if (reply.command === QUEST_DIALOGUE_REPLY) {
        // Only a won story Quest sends these, right after its SC24.
        const dialogue = readQuestDialogueReply(reply);
        if (questFinish?.result === 0) {
          storyDialogues.push(dialogue);
          combatChanged = true;
        }
        return;
      }
      if (reward?.received(reply)) return;
      if (QUEST_REWARD_REPLIES.includes(reply.command)) return failQuestOutcome();
      if (sceneCombat?.nextAttackPoints && reply.command !== QUEST_POINT_UPDATE_REPLY
          && reply.command !== QUEST_ATTACK_PHASE_START_REPLY) sceneCombat.nextAttackPoints = null;
      if (QUEST_SETTLEMENT_REPLIES.includes(reply.command) || reply.command === QUEST_TREASURE_REPLY
          || reply.command === QUEST_ITEM_GRANTED_REPLY || reply.command === QUEST_SLOT_GRANTED_REPLY) {
        const beforeOutcome = outcomeState;
        const beforeReceipt = outcomeReceipt;
        receiveSettlement(reply);
        combatChanged = outcomeState !== beforeOutcome || outcomeReceipt !== beforeReceipt
          || (sceneCombat?.exchange === exchange && (reply.command === QUEST_DUEL_FINISH_REPLY || reply.command === QUEST_FINISH_REPLY));
        return;
      }
      if (reward && reply.command === QUEST_ERROR_REPLY && outcomeReceipt) {
        reward.invalidate();
        return;
      }
      if ((expectsLandContinuation() || expectsFixedTreasure()) && reply.command === QUEST_ERROR_REPLY) {
        readQuestErrorReply(reply);
        failQuestOutcome();
        return;
      }
      if (reward && reply.command === QUEST_ERROR_REPLY) {
        reward.invalidate();
        return;
      }
      if (phase === 'uncertain' || exchange?.phase === 'uncertain' || duelFinish || questFinish) return;
      if (reply.command === QUEST_DECK_INIT_REPLY) {
        // Flash adds this supply before it presents the complete draw batch.
        draw.steps.push(Object.freeze({ command: reply.command, count: readQuestDeckInitReply(reply) }));
        combatChanged = true;
        return;
      }
      if (reply.command === QUEST_MOVE_SUBMITTED_REPLY) {
        receiveMoveSubmission(reply);
        return;
      }
      if (reply.command === QUEST_ATTACK_SUBMITTED_REPLY || reply.command === QUEST_DEFENCE_SUBMITTED_REPLY) {
        receiveCombatSubmission(reply);
        return;
      }
      if (onStateChange && reply.command === QUEST_POINT_UPDATE_REPLY) {
        if (phase === 'move' || phase === 'committing') receiveMovePoints(reply);
        else if (phase === 'moved' && sceneCombat?.exchange === exchange) {
          try { receiveCombatPoints(reply); } catch { sceneCombat.nextAttackPoints = null; }
        }
        return;
      }
      if (onStateChange && reply.command === QUEST_CARD_ROTATE_REPLY
          && (phase === 'move' || phase === 'committing' || (sceneCombat?.exchange === exchange
            && ['attack', 'defense'].includes(exchange?.phase)))) {
        receiveRotation(reply);
        return;
      }
      if (reply.command === QUEST_CHARA_CHANGE_REPLY) {
        combatChanged = receiveChangedCharacter(reply);
        return;
      }
      if (reply.command === QUEST_CHARA_TRANSFORM_REPLY) {
        combatChanged = receiveTransformedCharacter(reply);
        return;
      }
      if (reply.command === QUEST_CONSTRAINT_REPLY) {
        // Entrant.constraint: GameServer passes on only the player's own flags; 0 lifts them when the turn ends.
        const update = readQuestConstraintReply(reply);
        if (update.player && update.flag !== constraint) {
          constraint = update.flag;
          // DropTable.plConstraintHandler sets the button frames when the queued command runs.
          constraintLog.push(Object.freeze({ sequence: ++constraintSequence, flag: constraint,
            commandOrder: replyOrdinal, turn: turn ?? 0, stage: buffStage() }));
          if (constraintLog.length > 32) constraintLog.splice(0, constraintLog.length - 32);
          combatChanged = true;
        }
        return;
      }
      if (QUEST_TRAP_REPLIES.includes(reply.command)) {
        const { player, kind, ...trap } = readQuestTrapReply(reply);
        // A distance outside 1 to 3 or an unknown feat has no place or clip on the field.
        if (!kind || trap.distance < 1 || trap.distance > 3) return;
        trapEvents = Object.freeze([...trapEvents.slice(-63), Object.freeze({
          sequence: (trapEvents.at(-1)?.sequence ?? 0) + 1, side: player ? 'player' : 'opponent', kind, ...trap,
          order: ++fieldEventOrder, commandOrder: replyOrdinal, duelTurn: turn ?? 0, duelStage: buffStage(),
        })]);
        combatChanged = Boolean(onStateChange);
        return;
      }
      if (QUEST_STAND_FORM_REPLIES.includes(reply.command)) {
        const { player, ...form } = readQuestStandFormReply(reply);
        if (form.op === 'fog-on' || (form.op === 'field' && form.kind === 1 && form.turn > 0)) fogShown = true;
        else if (form.op === 'field' && form.kind === 1 && fogShown) fogShown = 'ending';
        else if (form.op === 'fog-off') fogShown = false;
        // Duel.setDistance: the hidden distance (4) while a character is lost in the fog, the stated one after.
        if (form.op === 'fog-on') startDistance = visibleDistance = 4;
        else if (form.op === 'fog-off' && form.distance >= 1 && form.distance <= 3) startDistance = visibleDistance = form.distance;
        standFormEvents = Object.freeze([...standFormEvents.slice(-63), Object.freeze({
          sequence: (standFormEvents.at(-1)?.sequence ?? 0) + 1, side: player ? 'player' : 'opponent', ...form,
          order: ++fieldEventOrder, commandOrder: replyOrdinal, duelTurn: turn ?? 0, duelStage: buffStage(),
        })]);
        combatChanged = Boolean(onStateChange);
        return;
      }
      if (QUEST_CARD_STATE_REPLIES.includes(reply.command)) {
        combatChanged = receiveCardState(readQuestCardStateReply(reply));
        return;
      }
      if (reply.command === QUEST_SPECIAL_DEAL_REPLY && phase === 'preparing'
          && QUEST_TURN_REPLIES[readyStep] === QUEST_EVENT_REFILL_REPLY) {
        // Original additional action draws can follow SC44 before the event refill.
        const extra = unmask(readQuestSpecialDealReply(reply, { includePlayer: Boolean(draw), ...masked }));
        combatChanged = recordDrawRefill(reply.command, extra);
        readyParts.action.cards.push(...extra.cards);
        readyParts.action.opponentDrawCount += extra.opponentDrawCount;
        return;
      }
      if (audience && reply.command === QUEST_SPECIAL_EVENT_DEAL_REPLY && phase === 'preparing'
          && QUEST_TURN_REPLIES[readyStep] === QUEST_EVENT_REFILL_REPLY) {
        // 機知 runs before the normal event refill.
        const deal = readSkillDeal(reply);
        combatChanged = recordDrawRefill(reply.command, deal);
        readyParts.event ??= { cards: [], opponentDrawCount: 0 };
        readyParts.event.cards.push(...deal.cards);
        readyParts.event.opponentDrawCount += deal.opponentDrawCount;
        return;
      }
      if (QUEST_ROSTER_HP_REPLIES.includes(reply.command)) {
        const hp = readQuestRosterHpReply(reply);
        const healed = hp.kind === 'heal' && hp.index === null && hp.value > 0;
        const ownRecovery = healed && hp.player && recoveryDrop !== undefined && hp.value <= recoveryDrop.amount;
        if (ownRecovery && recoveryDrop.healed) return;
        if (ownRecovery) recoveryDrop.healed = true;
        if (reply.command !== QUEST_CHARA_REVIVE_REPLY) recordHitPointMessage(hp);
        observeRosterHp(hp, reply.command === QUEST_CHARA_REVIVE_REPLY);
        combatChanged = Boolean(onStateChange);
        const recovery = ownRecovery ? { recoveryCardId: recoveryDrop.id } : {};
        const moveHeal = onStateChange && healed && (phase === 'settling' || (ownRecovery && ['move', 'committing'].includes(phase)));
        const inExchange = phase === 'moved' && exchange && exchange.playerAttacks !== null && exchange.phase !== 'complete';
        if (moveHeal) {
          moveHeals.push(Object.freeze({ side: hp.player ? 'player' : 'opponent', amount: hp.value, ...recovery }));
        } else if (!inExchange && reply.command !== QUEST_CHARA_REVIVE_REPLY
            && (hp.kind === 'absolute' || hp.value > 0)) {
          recordHitPointEvent(hp);
        }
        if (inExchange) {
          const damage = reply.command === QUEST_DAMAGE_REPLY;
          const absolute = reply.command === QUEST_HIT_POINT_REPLY;
          // Entrant.partyHeal and partyDamage raise the plain HEAL and DAMAGE events when they name the current character.
          const current = hp.index !== null && reply.command !== QUEST_CHARA_REVIVE_REPLY && hp.value > 0
            && hp.index === roster[hp.player ? 'player' : 'opponent'].activeIndex;
          if (damage && exchange.damage.length >= 64) throw new SessionError('protocol');
          let order;
          if (sceneCombat?.exchange === exchange && (damage || absolute || healed || current)) {
            if (sceneCombat.healthEvents.length >= 192) throw new SessionError('protocol');
            order = ++presentationOrder;
            const { kind, player, value, nonHostile } = hp;
            sceneCombat.healthEvents.push({ kind, player, value, ...(kind === 'damage' ? { nonHostile } : {}),
              ...recovery,
              beforeReveal: !exchange.cards, presentationOrder: order });
          }
          if (damage) {
            exchange.damage.push({ player: hp.player, damage: hp.value, nonHostile: hp.nonHostile,
              ...(order !== undefined ? { presentationOrder: order } : {}),
            });
          } else if (absolute) {
            exchange.hitPoints[hp.player ? 'player' : 'opponent'] = hp.value;
          }
        }
        return;
      }
      if (QUEST_HAND_EFFECT_REPLIES.includes(reply.command)) {
        let affectsPlayer = false;
        if (onStateChange && [QUEST_HAND_DISCARD_REPLY, QUEST_ACTION_CARD_USED_REPLY, QUEST_TABLE_DISCARD_REPLY].includes(reply.command)) {
          const player = reply.byte();
          const id = reply.int();
          reply.done();
          if ((player !== 0 && player !== 1) || id < 0) throw new SessionError('protocol');
          if (reply.command === QUEST_ACTION_CARD_USED_REPLY) {
            if (player === 1 && recoveryDrop && recoveryDrop.id !== id) throw new SessionError('protocol');
            recoveryDrop = undefined;
          }
          if (player === 1) {
            if (id > 0) {
              if (reply.command === QUEST_HAND_DISCARD_REPLY) {
                discardFromPlayerHand(id);
                combatChanged = true;
              } else if (reply.command === QUEST_TABLE_DISCARD_REPLY) {
                // Entrant#discard_table: Duel.discardTable sweeps that one card off the player's table (SWEEP_PLAYER).
                try { combatChanged = Boolean(consumeEventCard(id, 'table-discard', true)); } catch { uncertain(); }
              } else if (audience) {
                combatChanged = consumeAudienceEventCard(id);
              } else if (eventCards.get(id) === 'recovery') {
                combatChanged = Boolean(consumeEventCard(id));
              } else if (eventCards.get(id) === 'chance') {
                const use = currentPlayerChance();
                if (!use || use.id !== id || use.receipt) throw new SessionError('protocol');
                const counts = use === precedingChancePlacement ? use.deckInits : [];
                if (!counts) throw new SessionError('protocol');
                use.receipt = consumeEventCard(id, 'chance');
                if (!use.receipt) throw new SessionError('protocol');
                use.deckRebuildSequence = publishChanceDeckInits(counts, use.receipt.exchangeKey, use.receipt.sequence);
                combatChanged = true;
              } else uncertain();
            }
            return;
          }
          if (reply.command === QUEST_HAND_DISCARD_REPLY && id > 0 && opponentHeldCount > 0) {
            // Entrant#discard takes the card from the foe's hand (Duel.discard, FoeHand loses one back).
            opponentHeldCount -= 1;
            combatChanged = true;
            return;
          }
          if (reply.command === QUEST_ACTION_CARD_USED_REPLY && consumeOpponentChance(id, precedingChancePlacement)) {
            combatChanged = true;
            return;
          }
          const opensEvent = reply.command === QUEST_ACTION_CARD_USED_REPLY;
          if ((opensEvent || reply.command === QUEST_TABLE_DISCARD_REPLY) && id > 0 && consumeOpponentCard(id, opensEvent)) {
            combatChanged = true;
            return;
          }
        } else if (onStateChange && reply.command === QUEST_EVENT_CARD_ROTATE_REPLY && phase !== 'preparing') {
          combatChanged = receiveEventRotation(reply);
          return;
        } else if (onStateChange && reply.command === QUEST_SPECIAL_DEAL_REPLY && phase !== 'preparing') {
          combatChanged = receiveSpecialDeal(reply);
          return;
        } else if (onStateChange && phase !== 'preparing'
            && (reply.command === QUEST_GRAVE_DEAL_REPLY || reply.command === QUEST_SPECIAL_EVENT_DEAL_REPLY)) {
          combatChanged = receiveSkillDeal(reply);
          return;
        } else if (onStateChange && reply.command === QUEST_CARD_STEAL_REPLY && phase !== 'preparing') {
          combatChanged = receiveSteal(reply);
          return;
        } else affectsPlayer = readQuestHandEffectReply(reply);
        if (onStateChange && reply.command !== QUEST_CARD_ROTATE_REPLY && reply.command !== QUEST_EVENT_CARD_ROTATE_REPLY) {
          // These effects can change a hidden hand or table without a transfer notice.
          opponentHeldCount = null;
          opponentMoveCount = null;
          if (sceneCombat) sceneCombat.opponentTableCount = null;
          combatChanged = true;
        }
        if (affectsPlayer) uncertain();
        return;
      }
      if (QUEST_TURN_REPLIES.includes(reply.command)) {
        receiveReady(reply);
        combatChanged = Boolean(draw);
        return;
      }
      if (exchange && reply.command === QUEST_DIRECTION_REPLY) {
        const { player, direction: reset } = readQuestDirectionReply(reply);
        if (phase === 'moved' && closesTurn(exchange) && exchange.dice && player && reset === DIRECTION_PENDING) {
          beginNextTurn();
        }
        return;
      }
      if (exchange) {
        if (QUEST_COMBAT_REPLIES.includes(reply.command)) {
          combatChanged = sceneCombat?.exchange === exchange;
          receiveCombat(reply);
        } else if (reply.command === QUEST_BATTLE_CARD_ADD_REPLY || reply.command === QUEST_BATTLE_CARD_REMOVE_REPLY) {
          receiveBattleCard(reply);
        } else if (reply.command === QUEST_ERROR_REPLY) receiveDuelError(reply);
        return;
      }
      switch (reply.command) {
        case QUEST_DIRECTION_REPLY: {
          const update = readQuestDirectionReply(reply);
          if (phase !== 'move' || pending?.kind !== 'direction' || pending.answered || pending.turn !== turn || !update.player) break;
          if (update.direction === pending.direction) {
            direction = update.direction;
            pending.answered = true;
            pending.resolve(update);
          } else if (update.direction === DIRECTION_PENDING) {
            direction = null;
            pending.answered = true;
            pending.reject(new SessionError('quest-direction-rejected', update.direction));
          }
          break;
        }
        case QUEST_MOVE_CARD_ADD_REPLY:
        case QUEST_MOVE_CARD_REMOVE_REPLY:
          receiveMoveCard(reply);
          break;
        case QUEST_MOVE_PHASE_FINISH_REPLY:
          if (phase !== 'move' && phase !== 'committing') throw new SessionError('protocol');
          readQuestMovePhaseReply(reply);
          if (playerChance || ((pending?.cardTransfer || pending?.rotation) && !pending.answered)) {
            uncertain();
            break;
          }
          phase = 'settling';
          settlementTimer = setTimeout(expire, TIMEOUT);
          if (pending?.kind === 'direction') pending.reject(new SessionError('quest-battle-unavailable'));
          break;
        case QUEST_MOVE_RESULT_REPLY:
          if (phase === 'committing' && pending?.kind === 'commit' && !playerChance) {
            // A knockout as Move starts (a damage event) aborts Ruby's move_card_drop_phase before its finish hook, so
            // SC47 never comes; Flash runs the SC48 it gets. The commit was already acknowledged by SC67.
            phase = 'settling';
          } else if (phase === 'move' && !playerChance) {
            // The same knockout before this player committed: Ruby marks the fallen side done (SC37) and resolves the
            // Move once the other side is done or times out. Flash runs the SC48 it gets here too.
            if ((pending?.cardTransfer || pending?.rotation) && !pending.answered) {
              uncertain();
              break;
            }
            phase = 'settling';
            if (pending?.kind === 'direction') pending.reject(new SessionError('quest-battle-unavailable'));
          }
          if (phase !== 'settling') throw new SessionError('protocol');
          result = readQuestMoveResultReply(reply);
          visibleDistance = result.distance;
          if (moveDeckProof?.featId) {
            result.deckAdditions = Object.freeze([Object.freeze({
              command: QUEST_DECK_INIT_REPLY, count: 1, player: moveDeckProof.player, featId: moveDeckProof.featId,
            })]);
          }
          moveDeckProof = undefined;
          revealUsedFeats();
          if (moveHeals.length) {
            const healing = { player: 0, opponent: 0 };
            for (const { side, amount } of moveHeals) healing[side] += amount;
            result.healing = Object.freeze(healing);
          }
          consumePlayedCards(result.playerCards);
          moveTable.length = 0;
          if (opponentMoveCount !== null && opponentMoveCount !== result.opponentCards.length) opponentHeldCount = null;
          opponentMoveCount = null;
          movePoints = null;
          moveActiveCardIds = null;
          clearTimeout(settlementTimer);
          phase = 'moved';
          openExchange(1);
          if (settlingTransforms.length && sceneCombat?.exchange === exchange) {
            // The view plays these before the move result, as Flash does with SC112 ahead of SC48.
            for (const event of settlingTransforms) {
              sceneCombat.healthEvents.push({ ...event, beforeReveal: true, beforeCombat: true, beforeMove: true,
                presentationOrder: ++presentationOrder });
            }
          }
          settlingTransforms = [];
          waitForCombat(QUEST_ATTACK_PHASE_START_REPLY, QUEST_COMBAT_WAIT + TIMEOUT);
          if (pending?.kind === 'commit') pending.resolve(result);
          break;
        case QUEST_ATTACK_PHASE_START_REPLY:
          // A later phase cannot stand in for a missing movement result.
          readQuestAttackPhaseReply(reply);
          uncertain();
          break;
        case QUEST_ERROR_REPLY:
          receiveDuelError(reply);
          break;
      }
    } catch {
      if (onStateChange && (reply.command === QUEST_DUEL_FINISH_REPLY || reply.command === QUEST_DELETED_REPLY
          || reply.command === QUEST_FINISH_REPLY || ((hasNextLand() || fixedTreasure || bonusGameTreasure) && (reply.command === QUEST_PROGRESS_REPLY
            || reply.command === QUEST_DECK_STATE_REPLY || reply.command === QUEST_ERROR_REPLY)))) failQuestOutcome();
      else if ((fixedTreasure || bonusGameTreasure) && [QUEST_CHARACTER_AWARD_REPLY, QUEST_TREASURE_REPLY, QUEST_MAP_FLAG_REPLY,
        QUEST_MAP_CLEAR_COUNT_REPLY, QUEST_GEMS_REPLY].includes(reply.command)) failQuestOutcome();
      else uncertain();
    } finally {
      publishBattlePhase(combatChanged || lostOpponentChance);
    }
  }
  let unsubscribe = socket.observe(replies, receiveReply);
  let replaying = false;
  let replayCatalog;
  let restoredStock;
  // Game log lines share the peer's one observer but stay outside the strict battle state: a line can neither advance nor stall the duel.
  let duelMessageSequence = 0;
  const duelMessages = [];
  for (const { command, value } of gameDuel?.openingMessages ?? []) {
    const text = command === 5 ? value : formatDuelMessage(value);
    // dialog: the line came through DuelMessage, the only lines a Raid duel's log shows.
    if (text) duelMessages.push(Object.freeze({ sequence: ++duelMessageSequence, turn, text, dialog: command !== 5 }));
  }
  // HP.as listens to DamageEvent.DAMAGE, HEAL and CHANGE, which Entrant raises for its current character only.
  function recordHitPointMessage({ kind, player, index, value }) {
    if (!onStateChange) return;
    if (index !== null && index !== roster[player ? 'player' : 'opponent'].activeIndex) return;
    const name = audience ? (player ? gameDuel.playerName : gameDuel.opponentName) ?? '' : undefined;
    const text = formatHitPointMessage(kind, player, value, name);
    if (!text) return;
    duelMessages.push(Object.freeze({ sequence: ++duelMessageSequence, turn, text,
      hitPointSide: player ? 'player' : 'opponent' }));
    if (duelMessages.length > DUEL_MESSAGE_LINES) duelMessages.shift();
  }
  function receiveDuelMessage(reply) {
    if (phase === 'closed' || !onStateChange) return;
    let text = null;
    let dialogId;
    try {
      const value = reply.string(DUEL_MESSAGE_LIMIT, true);
      reply.done();
      const dialog = reply.command !== QUEST_MESSAGE_REPLY;
      text = dialog ? formatDuelMessage(value) : value;
      if (dialog) dialogId = Number.parseInt(value, 10);
    } catch { return; }
    if (!text) return;
    // Server.commandPush: a log line is one more queued command, written once the commands before it have played.
    // Inside a resolving exchange it takes its place after the events already received.
    const resolving = exchange && sceneCombat?.exchange === exchange
      && ['resolving', 'complete', 'terminal'].includes(exchange.phase);
    const exchangeKey = resolving ? `${exchange.turn}:${exchange.index}` : undefined;
    // Game's BTL_POINT is queued after SC24 and before SC25. Earlier effects keep their presentation order.
    const afterDefenceDrop = gameDuel?.abortable && !audience && dialogId === 7 && resolving
      && exchange.defenceCards && !exchange.cards && !sceneCombat.healthEvents.length
      && !unrevealedFeats.some(feat => feat.exchangeKey === exchangeKey)
      && !extraDeals.some(deal => deal.exchangeKey === exchangeKey);
    // The distance line follows the determine-move command, whose reveal and tween play first.
    const moved = !resolving && phase === 'moved' && exchange?.turn === turn && exchange.index === 1
      && exchange.phase === 'awaiting-attack';
    duelMessages.push(Object.freeze({ sequence: ++duelMessageSequence, turn, text, dialog: reply.command !== QUEST_MESSAGE_REPLY,
      commandOrder: replyOrdinal,
      ...(exchangeKey ? { exchangeKey, presentationOrder: presentationOrder + 0.5 } : {}),
      ...(afterDefenceDrop ? { afterDefenceDrop: true } : {}),
      ...(moved ? { moveTurn: turn } : {}),
      // DUEL_MSGDLG_CHANGE_CHARA follows the foe's change action, whose stand swap plays first.
      ...(dialogId === 6 ? { changeTurn: turn } : {}),
      // DUEL_MSGDLG_STATE follows the sc_buff_on_event that set the status: the icon appears first.
      ...(dialogId === 11 && !resolving && buffEvents.length ? { buffSequence: buffEvents.at(-1).sequence } : {}) }));
    if (duelMessages.length > DUEL_MESSAGE_LINES) duelMessages.shift();
    publishBattlePhase(true);
  }
  void loadStartingHp().catch(() => {});
  loadRoute();
  // A retained scene already stops its current battle on peer closure and can reuse the socket.
  if (!onStateChange) {
    void socket.closed.then(() => {
      catalogRequests.abort();
      uncertain();
    });
  }

  async function send(kind, command, fields, signal, details = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (phase === 'uncertain' || exchange?.phase === 'uncertain') throw new SessionError('quest-battle-uncertain');
    if (pending) throw new SessionError('busy');
    if (!replaying && continuation?.clock?.()?.paused) throw new SessionError('quest-battle-paused');
    const combat = kind === 'battle-card' || kind === 'battle-commit' || kind === 'battle-rotate';
    const choosingCharacter = kind === 'character';
    const transferring = kind === 'card' || kind === 'battle-card';
    const rotating = kind === 'rotate' || kind === 'battle-rotate';
    const combatCommands = combat ? QUEST_COMBAT_COMMANDS[exchange?.phase] : null;
    const character = choosingCharacter && characterChange?.requestedIndex === null
      ? characterChoices().find(({ index }) => index === details.index) : null;
    const directionChange = kind === 'direction' && details.direction === DIRECTION_CHARA_CHANGE;
    if ((choosingCharacter && !character) || (directionChange && !canRequestCharacterChange())) {
      throw new SessionError('quest-character-unavailable');
    }
    // DropTable.plConstraintHandler: MoveButton.setFrame(2) leaves a shut action without a click.
    if (kind === 'direction' && (constraint & DIRECTION_CONSTRAINTS.get(details.direction))) {
      throw new SessionError('quest-battle-unavailable');
    }
    // Entrant#card_is_enabled?: the server drops a play or a turn of a locked card without an answer.
    if ((transferring || rotating) && lockedCards.has(details.id) && hand?.some((card) => card.id === details.id)) {
      throw new SessionError('quest-card-unavailable');
    }
    const expectedPhase = choosingCharacter ? 'character-change' : kind === 'ready' ? 'encounter' : 'move';
    const allowed = !duelFinish && !questFinish && (combat ? phase === 'moved' && Boolean(combatCommands)
      : phase === expectedPhase);
    if (!allowed) {
      throw new SessionError(transferring || rotating ? 'quest-card-unavailable' : 'quest-battle-unavailable');
    }
    const clock = continuation?.clock?.();
    const serverRemaining = clock?.remainingMs == null ? null
      : clock.remainingMs - (performance.now() - clock.receivedAt) + TIMEOUT;
    const remaining = replaying ? QUEST_COMBAT_WAIT + TIMEOUT
      : serverRemaining ?? (combat || choosingCharacter ? combatDeadline : moveDeadline) - performance.now();
    if ((combat || choosingCharacter || phase === 'move') && remaining <= 0) {
      uncertain();
      throw new SessionError('quest-battle-uncertain');
    }
    if (serverMoveDone && phase === 'move') {
      // After that SC37 Flash still sends a direction or its OK (and drops or turns, which stay in the hand
      // without an answer); Ruby's entrant no longer acts on any of them.
      if (!replaying && (kind === 'direction' || kind === 'commit')) socket.send(command, fields);
      throw new SessionError(transferring || rotating ? 'quest-card-unavailable' : 'quest-battle-unavailable');
    }

    if (combat && !rotating) command = combatCommands[command];
    const cardTransfer = transferring ? prepareCard(command, details, combat) : null;
    // PlayerHand.clickCard still sends the drop, and with no CardSuccessEvent the card stays in the hand.
    if (cardTransfer?.source === hand && cardTransfer.card.event
        && (combat ? BATTLE_RULE_EVENT_NUMBERS : MOVE_RULE_EVENT_NUMBERS).has(eventNumbers.get(details.id))) {
      if (!replaying) socket.send(command, cardTransfer.fields);
      throw new SessionError('quest-card-ignored');
    }
    const rotation = rotating ? prepareRotation(details.id, combat ? exchange.battleTable : moveTable,
      combat ? QUEST_BATTLE_ZONE : QUEST_MOVE_ZONE) : null;
    const controller = new AbortController();
    const cancel = () => controller.abort(new SessionError('cancelled'));
    signal?.addEventListener('abort', cancel, { once: true });
    const action = { kind, turn, exchange: combat ? exchange : null, direction: details.direction,
      cardTransfer, rotation, controller, answered: false,
      character: character && { index: character.index, cardId: character.cardId } };
    const notification = new Promise((resolve, reject) => {
      action.resolve = value => { action.notified = true; resolve(value); };
      action.reject = error => { action.notified = true; reject(error); };
    });
    pending = action;
    action.task = (async () => {
      let sent = false;
      try {
        if (!replaying) socket.send(command, (cardTransfer ?? rotation)?.fields ?? fields);
        sent = true;
        if (kind === 'ready') phase = 'preparing';
        else if (kind === 'commit') phase = 'committing';
        else if (kind === 'battle-commit') exchange.phase = 'committing';
        else if (choosingCharacter) characterChange.requestedIndex = character.index;
        publishBattlePhase(choosingCharacter);
        // A commit waits for both entrants or the source phase timer.
        let timeout = TIMEOUT;
        // A Game duel starts only once the other player is ready too.
        if (kind === 'ready' && gameDuel) timeout = GAME_DUEL_READY_WAIT;
        if (kind === 'commit') timeout = remaining;
        if (choosingCharacter) timeout = remaining + 2 * TIMEOUT;
        if (kind === 'battle-commit') {
          // The combat observer separately bounds each original stage; this caps the whole action.
          timeout = remaining + (exchange.playerAttacks ? QUEST_COMBAT_WAIT : 0) + 5 * TIMEOUT;
        }
        const acknowledged = await bounded(notification, controller.signal, timeout);
        return structuredClone(kind === 'battle-commit'
          ? { ...acknowledged, settlement: settlementSnapshot() } : acknowledged);
      } catch (error) {
        if (sent && phase !== 'closed' && error.kind !== 'quest-direction-rejected'
            && error.kind !== 'quest-card-rejected' && error.kind !== 'quest-battle-unavailable'
            && error.kind !== 'quest-character-overridden') {
          uncertain();
          throw new SessionError('quest-battle-uncertain');
        }
        throw error;
      } finally {
        signal?.removeEventListener('abort', cancel);
        pending = null;
      }
    })();
    return action.task;
  }

  function freezeCards(cards) {
    return Object.freeze(cards.map(({ id, up }) => Object.freeze({ id, up })));
  }

  function freezePassiveBadges() {
    const freezeSide = badges => Object.freeze(badges.map(({ index, cardId, activeNos }) => Object.freeze({
      index, cardId, activeNos: Object.freeze([...activeNos]),
    })));
    return Object.freeze({ player: freezeSide(passiveBadges.player), opponent: freezeSide(passiveBadges.opponent) });
  }

  function freezeHand(cards) {
    return cards && Object.freeze(cards.map(({ id, up, event }) => {
      const kind = event && eventCards.get(id);
      const recovery = kind === 'recovery';
      const chance = kind === 'chance';
      const locked = cards === hand && lockedCards.has(id);
      const values = cardValues.get(id);
      const playable = !audience && !locked
        && (!event || kind === 'stock' || (cards === hand && (recovery || (chance && canPlayChance()))));
      return Object.freeze({ id, up, event: event === true,
        playable,
        ...(locked ? { locked: true } : {}),
        ...(values ? { values } : {}),
        ...((locked || values) && cardCommandOrder.has(id) ? { commandOrder: cardCommandOrder.get(id) } : {}),
        ...(recovery ? { recovery: true } : {}),
        ...(chance ? { chance: true } : {}),
      });
    }));
  }

  function sceneExchangeSnapshot() {
    if (!sceneCombat) return null;
    const { exchange: current, opponentTableCount, attackStartedAt, defenceStartedAt, points, playerPointCards, opponentPointCards,
      boundary, submitted, healthEvents } = sceneCombat;
    const freezeReveal = (reveal, discloseOpponent = false) => reveal && Object.freeze({
      ...reveal, playerCards: freezeCards(reveal.playerCards),
      opponentCards: freezeCards(discloseOpponent ? reveal.opponentCards : []),
      opponentLocked: discloseOpponent ? reveal.opponentLocked : null,
    });
    // ActionCard.activate keys on the card id: a listed card on the table shows its ribbon, wherever it sits.
    const activeIds = cards => cards && Object.freeze(cards.ids.filter((_, index) => ((cards.mask >>> index) & 1) === 1));
    const activePlayerCardIds = activeIds(playerPointCards);
    const activeOpponentCardIds = activeIds(opponentPointCards);
    // A hidden heal and later HP events cannot disclose an ability before the shared SC55 reveal.
    const firstHiddenHeal = current.cards ? -1 : healthEvents.findIndex(({ kind, recoveryCardId }) => kind === 'heal' && !recoveryCardId);
    const visibleHealth = firstHiddenHeal < 0 ? healthEvents : healthEvents.slice(0, firstHiddenHeal);
    return Object.freeze({
      key: `${current.turn}:${current.index}`, turn: current.turn, index: current.index,
      phase: current.phase, playerAttacks: current.playerAttacks,
      ...(current.audienceJoin ? { audienceJoin: true } : {}), ...(sceneCombat.phaseBanner ? { phaseBanner: sceneCombat.phaseBanner } : {}),
      battleTable: freezeHand(current.battleTable), opponentTableCount: current.phase === 'uncertain' ? null : opponentTableCount,
      attackStartedAt, defenceStartedAt, durationMs: QUEST_COMBAT_WAIT, boundary, submitted,
      points: Object.freeze({ ...points }), activePlayerCardIds, activeOpponentCardIds,
      // Game, Quest and Raid all open the foe's cards in each drop-finish command (FoeEntrant.openBattleCards).
      attackCards: freezeReveal(current.attackCards, true),
      defenceCards: freezeReveal(current.defenceCards, true), cards: freezeReveal(current.cards, true),
      dice: current.dice && Object.freeze({
        ...current.dice, attackDice: Object.freeze(current.dice.attackDice.slice()), defenceDice: Object.freeze(current.dice.defenceDice.slice()),
      }),
      extraDice: Object.freeze(current.extraDice.map(dice => Object.freeze({
        ...dice, attackDice: Object.freeze(dice.attackDice.slice()), defenceDice: Object.freeze(dice.defenceDice.slice()),
      }))),
      // The ordinal can disclose how many feats were buffered. Publish it with the final reveal.
      damage: Object.freeze(current.damage.map(({ presentationOrder, ...hit }) => Object.freeze({
        ...hit, ...(current.cards || current.preRevealTransform ? { presentationOrder } : {}),
      }))),
      hitPoints: Object.freeze({ ...current.hitPoints }),
      ...(current.preRevealTransform ? { preRevealTransform: true } : {}),
      healthEvents: Object.freeze(visibleHealth.map(({ presentationOrder, ...event }) => Object.freeze({
        ...event, ...(current.cards || current.preRevealTransform ? { presentationOrder } : {}),
      }))),
      duelFinish: current.duelFinish && Object.freeze({ ...current.duelFinish }),
      questFinish: current.questFinish && Object.freeze({ ...current.questFinish }),
    });
  }

  return {
    get busy() { return pending !== null; },
    get outcome() { return outcomeSnapshot(); },
    get settlement() { return structuredClone(settlementSnapshot()); },
    get nextLands() { return nextLands(); },
    resume() { unsubscribe = socket.observe(replies, receiveReply); },
    abortGameDuel,
    abortWatch,
    receiveSpectator,
    sceneSnapshot(operation) {
      const freezeRefill = ({ cards, opponentDrawCount }) => Object.freeze({ cards: freezeCards(cards), opponentDrawCount });
      const freezeSide = ({ activeIndex, cards }) => Object.freeze({ activeIndex,
        cards: Object.freeze(cards.map((card) => Object.freeze({ ...card }))),
      });
      const freezeChoice = (choice) => choice && Object.freeze({ index: choice.index, cardId: choice.cardId });
      const freezeChangedSides = ({ player, opponent }) => ({ player: freezeChoice(player), opponent: freezeChoice(opponent) });
      const choices = characterChoices();
      return Object.freeze({
        phase, turn, startDistance: startDistance ?? encounter.duel.distance, visibleDistance, moveStartedAt,
        ...(restoredStock !== undefined ? { restoredStock } : {}),
        ...(audience ? { audience: true, deckReset, audienceHold: audienceJoin?.held === true } : {}),
        encounterKey: gameDuel?.encounterKey ?? `${inventoryId}:${slot}`,
        moveDurationMs: QUEST_MOVE_WAIT, opponentHandCount: opponentHeldCount, opponentMoveCount, direction,
        operation, moveSubmitted, publicMoveDistance, movePoints: phase === 'uncertain' ? null : movePoints,
        moveActiveCardIds: phase === 'uncertain' || !moveActiveCardIds ? null : Object.freeze(moveActiveCardIds.slice()),
        moveHeals: Object.freeze(moveHeals.slice()),
        messages: Object.freeze(duelMessages.slice()),
        ...(opponentQuit ? { opponentQuit } : {}),
        feats: Object.freeze({
          readyIds: Object.freeze(phase === 'uncertain' || exchange?.phase === 'uncertain' ? [] : [...readyFeats]),
          readyLog: Object.freeze(featReadyLog.slice()),
          used: Object.freeze(usedFeats.slice()),
        }),
        ready: ready && Object.freeze({ turn: ready.turn, action: freezeRefill(ready.action), event: freezeRefill(ready.event) }),
        draw: draw && Object.freeze({ ...draw, steps: Object.freeze(draw.steps.slice()) }),
        actionHand: hand && freezeCards(hand.filter((card) => !card.event)),
        eventHand: hand && freezeCards(hand.filter((card) => card.event)),
        hand: freezeHand(hand), moveTable: freezeHand(moveTable),
        handDiscards: Object.freeze(handDiscards.slice()),
        usedCards: Object.freeze(usedCards.slice()),
        extraDeals: Object.freeze(extraDeals.slice()), extraDeckRebuilds: Object.freeze(extraDeckRebuilds.slice()),
        dealPending: Boolean(playerChance), opponentDealPending: opponentChance?.scope ?? null,
        result: result && Object.freeze({
          ...result, playerCards: freezeCards(result.playerCards), opponentCards: freezeCards(result.opponentCards),
        }),
        exchange: (duelFinish || questFinish || (phase !== 'between-turns' && phase !== 'preparing')) ? sceneExchangeSnapshot() : null,
        exchangeHistory, previousExchange: exchangeHistory.at(-1) ?? null,
        outcome: outcomeSnapshot(),
        ...(reward ? { reward: reward.snapshot() } : {}),
        roster: Object.freeze({ player: freezeSide(roster.player), opponent: freezeSide(roster.opponent) }),
        passiveBadges: freezePassiveBadges(),
        passiveLog: Object.freeze(passiveLog.slice()),
        buffEvents,
        bonusEvents,
        trapEvents,
        standFormEvents,
        hitPointEvents,
        weaponBonuses: Object.freeze({
          player: Object.freeze(weaponBonuses.player.slice()), opponent: Object.freeze(weaponBonuses.opponent.slice()),
        }),
        weaponPowers: Object.freeze({
          player: Object.freeze(weaponPowers.player.slice()), opponent: Object.freeze(weaponPowers.opponent.slice()),
        }),
        canRequestCharacterChange: canRequestCharacterChange(),
        constraint, constraintLog: Object.freeze(constraintLog.slice()),
        cardsMax, turnOffset,
        cardValues: Object.freeze([...cardValues].map(([id, values]) => Object.freeze({ id, ...values }))),
        lockedCards: Object.freeze([...lockedCards]),
        characterChange: audienceJoin?.change ? Object.freeze({
          ...audienceJoin.change, requestedIndex: null, canSelect: false, choices: Object.freeze([]),
          applied: audienceJoin.change.closed ? Object.freeze(freezeChangedSides(audienceJoin.change.applied)) : null,
        }) : characterChange && Object.freeze({
          kind: characterChange.kind, turn: characterChange.turn,
          playerDone: characterChange.playerDone, opponentDone: characterChange.opponentDone, closed: characterChange.closed,
          requestedIndex: characterChange.requestedIndex,
          canSelect: characterChange.requestedIndex === null && choices.length > 0,
          choices: Object.freeze(choices.map(freezeChoice)),
          applied: characterChange.closed ? Object.freeze(freezeChangedSides(characterChange.applied)) : null,
          ...(characterChange.sweep ? { exchangeKey: characterChange.exchangeKey, sweep: characterChange.sweep } : {}),
        }),
        lastCharacterChange: lastCharacterChange && Object.freeze({
          kind: lastCharacterChange.kind, turn: lastCharacterChange.turn,
          ...freezeChangedSides(lastCharacterChange),
        }),
      });
    },
    snapshot() {
      const choices = characterChoices();
      return structuredClone({
        phase, turn, startDistance, direction, ready, result, previousExchange, lastCharacterChange, moveTable, roster,
        canRequestCharacterChange: canRequestCharacterChange(),
        constraint,
        cardsMax, turnOffset, lockedCards: [...lockedCards],
        cardValues: [...cardValues].map(([id, values]) => ({ id, ...values })),
        characterChange: characterChange && {
          ...characterChange, choices, canSelect: characterChange.requestedIndex === null && choices.length > 0,
        },
        actionHand: hand && hand.filter((card) => !card.event),
        eventHand: hand && hand.filter((card) => card.event)
          .map(({ id, up }) => ({ id, up, playable: Boolean(eventCards.get(id)) })),
        exchange: exchange && { ...exchange, settlement: settlementSnapshot() },
      });
    },
    async restoreJournal(entries, signal) {
      replaying = true;
      let stock = encounter.duel.deckSize;
      let rewardAction;
      try {
        for (const entry of entries) {
          signal.throwIfAborted();
          const reply = readReply(entry.subarray(1));
          if (!entry[0]) {
            const readDeal = {
              [QUEST_ACTION_REFILL_REPLY]: readQuestRefillReply,
              [QUEST_SPECIAL_DEAL_REPLY]: readQuestSpecialDealReply,
              [QUEST_CHANCE_DEAL_REPLY]: readQuestChanceDealReply,
            }[reply.command];
            if (readDeal) {
              const { cards, opponentDrawCount } = readDeal(readReply(entry.subarray(1)));
              stock = Math.max(0, stock - cards.length - opponentDrawCount);
            } else if (reply.command === QUEST_DECK_INIT_REPLY) {
              stock += readQuestDeckInitReply(readReply(entry.subarray(1)));
            }
            if (replies.includes(reply.command)) receiveReply(reply);
            if (replayCatalog) {
              await replayCatalog;
              replayCatalog = null;
            }
            if (pending?.notified) await pending.task.catch(() => {});
            continue;
          }
          const { command } = reply;
          function droppedCard(action) {
            const id = reply.uint();
            reply.byte(); // The existing reducer derives the source index from the live hand.
            return action(id, reply.byte() !== 0);
          }
          const replay = {
            [QUEST_READY_REQUEST]: () => this.ready(),
            [QUEST_DIRECTION_REQUEST]: () => this.choose(reply.byte()),
            [QUEST_CHARA_CHANGE_REQUEST]: () => this.chooseCharacter(reply.byte()),
            [QUEST_MOVE_CARD_ADD_REQUEST]: () => droppedCard(this.addCard),
            [QUEST_MOVE_CARD_REMOVE_REQUEST]: () => this.removeCard(reply.uint()),
            [QUEST_MOVE_COMMIT_REQUEST]: () => this.commit(),
            [QUEST_ATTACK_CARD_ADD_REQUEST]: () => droppedCard(this.addBattleCard),
            [QUEST_DEFENCE_CARD_ADD_REQUEST]: () => droppedCard(this.addBattleCard),
            [QUEST_ATTACK_CARD_REMOVE_REQUEST]: () => this.removeBattleCard(reply.uint()),
            [QUEST_DEFENCE_CARD_REMOVE_REQUEST]: () => this.removeBattleCard(reply.uint()),
            [QUEST_ATTACK_DONE_REQUEST]: () => this.commitBattle(),
            [QUEST_DEFENCE_DONE_REQUEST]: () => this.commitBattle(),
            [QUEST_CARD_ROTATE_REQUEST]: () => phase === 'move'
              ? this.rotateMoveCard(reply.uint()) : this.rotateBattleCard(reply.uint()),
          }[command];
          if (replay) {
            void replay().catch(() => {});
          } else if (reward) {
            const kind = {
              [QUEST_REWARD_HIGH_REQUEST]: 'high', [QUEST_REWARD_LOW_REQUEST]: 'low',
              [QUEST_REWARD_NEXT_REQUEST]: 'next', [QUEST_REWARD_TAKE_REQUEST]: 'take',
            }[command];
            if (kind) {
              await rewardAction;
              rewardAction = reward.request(kind, signal, { replay: true }).catch(() => {});
            }
          }
        }
        await landFence;
        restoredStock = stock;
        if (phase === 'uncertain' || exchange?.phase === 'uncertain') {
          throw new SessionError('quest-battle-uncertain');
        }
      } finally {
        replaying = false;
      }
    },
    ready: (signal) => send('ready', QUEST_READY_REQUEST, [], signal),
    choose: (chosen, signal) => send('direction', QUEST_DIRECTION_REQUEST, [signedByte(chosen)], signal, { direction: chosen }),
    chooseCharacter: (index, signal) => send('character', QUEST_CHARA_CHANGE_REQUEST, [signedByte(index)], signal, { index }),
    addCard: (id, up, signal) => send('card', QUEST_MOVE_CARD_ADD_REQUEST, null, signal, { id, up }),
    removeCard: (id, signal) => send('card', QUEST_MOVE_CARD_REMOVE_REQUEST, null, signal, { id }),
    rotateMoveCard: (id, signal) => send('rotate', QUEST_CARD_ROTATE_REQUEST, null, signal, { id }),
    commit: (signal) => send('commit', QUEST_MOVE_COMMIT_REQUEST, ['', ''], signal),
    addBattleCard: (id, up, signal) => send('battle-card', 'add', null, signal, { id, up }),
    removeBattleCard: (id, signal) => send('battle-card', 'remove', null, signal, { id }),
    rotateBattleCard: (id, signal) => send('battle-rotate', QUEST_CARD_ROTATE_REQUEST, null, signal, { id }),
    commitBattle: (signal) => send('battle-commit', 'done', ['', ''], signal),
    async rewardAction(action, signal, round, details) {
      if (!reward || (round !== undefined && round !== reward.snapshot().round)) {
        throw new SessionError('quest-reward-unavailable');
      }
      await reward.request(action, signal, details);
      return reward.snapshot();
    },
    async stop(reason) {
      phase = 'closed';
      playerChance = opponentChance = chancePlacement = undefined;
      catalogRequests.abort();
      if (exchange) exchange.phase = 'closed';
      clearTimeout(settlementTimer);
      clearTimeout(outcomeDeadline);
      reward?.stop();
      unsubscribe();
      const action = pending;
      if (action) {
        action.controller.abort(new SessionError(reason === 'closed' ? 'cancelled' : 'network'));
        await action.task.catch(() => {});
      }
      await landFence;
    },
  };
}

// Ruby GameServer sends the Quest duel events at fixed offsets: gamecommand.rb and questcommand.rb list the same
// entrant events with the same fields. Opening, reward, item and achievement commands stay with their own observers.
const GAME_QUEST_REPLY_OFFSET = 30;
const GAME_QUIT_ERROR = 4; // ERROR_GAME_QUIT
const GAME_ABORT_ERRORS = Object.freeze([5, 9]); // ERROR_GAME_ABORT, ERROR_GAME_NOT_START (opponent left before the start)
const GAME_QUEST_REQUEST_OFFSET = 15;
const GAME_CHANGE_CHARA_CARD_EVENT = 82; // Game sends a passive ID where Quest sends a CharaCard ID.

function gameReplyForQuest(command) {
  if (command === QUEST_ERROR_REPLY) return 4;
  const game = command - GAME_QUEST_REPLY_OFFSET;
  return (game === 5 || game === 6 || (game >= 11 && game <= 91)) && game !== GAME_CHANGE_CHARA_CARD_EVENT ? game : null;
}

function questReplyForGame(command) {
  if (command === 4) return QUEST_ERROR_REPLY;
  return gameReplyForQuest(command + GAME_QUEST_REPLY_OFFSET) === command ? command + GAME_QUEST_REPLY_OFFSET : null;
}

/** Run a verified Match Game duel on the Quest battle core through the original command offsets. */
export function observeGameDuel(gameSocket, opening, { signal, onFinish, chat = null, wire = null, abortable = true } = {}) {
  const operationChecks = new Set();
  // RaidServer carries the same duel commands under its own numbers (raidcommand.rb).
  const replyFor = wire?.replyForGame ?? ((game) => game);
  const gameFor = wire?.gameForReply ?? ((reply) => reply);
  const requestFor = wire?.requestForGame ?? ((game) => (game < 6 || game > 25 ? null : game));
  const socket = {
    get closed() { return gameSocket.closed; },
    assertOpen: () => gameSocket.assertOpen(),
    observe(commands, receive) {
      const game = [...new Set(commands.map(gameReplyForQuest).filter((command) => command !== null))];
      const sent = game.map(replyFor).filter((command) => command !== null);
      return gameSocket.observe(sent, (reply) => receive({ ...reply, command: questReplyForGame(gameFor(reply.command)) }));
    },
    send(command, fields) {
      const request = requestFor(command - GAME_QUEST_REQUEST_OFFSET);
      if (request === null) throw new SessionError('protocol');
      gameSocket.send(request, fields);
    },
  };
  const multi = opening.rule === 1;
  const blank = opening.playerCardIds.map(() => 0);
  const encounter = {
    playerCardIds: opening.playerCardIds, opponentCardIds: opening.opponentCardIds,
    playerDamage: blank, opponentDamage: opening.opponentCardIds.map(() => 0),
    duel: { deckSize: opening.deckSize, playerEventDeckSize: opening.playerEventDeckSize,
      opponentEventDeckSize: opening.opponentEventDeckSize, distance: opening.distance, multi },
  };
  const listeners = new Set();
  let operation = null;
  let battle = null;
  const publish = () => {
    if (!battle) return;
    const value = battle.sceneSnapshot(operation);
    for (const listener of [...listeners]) {
      try { listener(value); } catch { /* View errors cannot change the packet state. */ }
    }
    return value;
  };
  battle = observeQuestBattle(socket, { inventoryId: 0, questId: 0, deckIndex: 0 }, opening.roomId, encounter,
    { avatar: {}, map: {}, awards: new Map() }, () => {}, publish, undefined, { onFinish, abortable, encounterKey: opening.roomId, openingMessages: opening.messages ?? [],
      onOperationCheck: () => {
        for (const listener of [...operationChecks]) {
          try { listener(); } catch { /* View errors cannot change the packet state. */ }
        }
      } });
  const encounterKey = opening.roomId;
  const stop = () => void battle.stop('closed');
  signal?.addEventListener('abort', stop, { once: true });
  void gameSocket.closed.then(() => battle.stop('network'));
  void gameSocket.lost?.then(() => battle.abortGameDuel(0));

  async function run(kind, options = {}, scope, act) {
    const { signal: actionSignal, encounterKey: key } = options;
    if (actionSignal?.aborted) throw new SessionError('cancelled');
    if (key !== undefined && key !== encounterKey) throw new SessionError('quest-battle-unavailable');
    const current = battle.sceneSnapshot(operation);
    if (scope !== undefined && scope !== (kind.startsWith('combat-') ? current.exchange?.key : current.ready?.turn)) {
      throw new SessionError('quest-battle-unavailable');
    }
    if (operation) throw new SessionError('busy');
    operation = kind;
    publish();
    try {
      await act(actionSignal);
    } catch (error) {
      operation = null;
      publish();
      throw error;
    }
    operation = null;
    return publish();
  }

  return Object.freeze({
    encounterKey,
    // Game ChatArea's MATCH_LOG input and the opponent's name and id from sc_determine_session.
    chat,
    get snapshot() { return battle.sceneSnapshot(operation); },
    subscribe(listener, { signal: viewSignal } = {}) {
      if (viewSignal?.aborted || typeof listener !== 'function') return () => {};
      listeners.add(listener);
      const unsubscribe = () => listeners.delete(listener);
      viewSignal?.addEventListener('abort', unsubscribe, { once: true });
      try { listener(battle.sceneSnapshot(operation)); } catch { /* See publish. */ }
      return unsubscribe;
    },
    // GameServer#checkMouseOperation runs at the change finish and when this player waits for the other's cards.
    subscribeOperationChecks(listener, { signal: viewSignal } = {}) {
      if (viewSignal?.aborted || typeof listener !== 'function') return () => {};
      operationChecks.add(listener);
      const unsubscribe = () => operationChecks.delete(listener);
      viewSignal?.addEventListener('abort', unsubscribe, { once: true });
      return unsubscribe;
    },
    ready: (options) => run('ready', options, undefined, (active) => battle.ready(active)),
    chooseMove: (direction, options = {}) => run('direction', options, options.moveTurn,
      (active) => battle.choose(direction, active)),
    chooseCharacter: (index, options = {}) => run('character', options, undefined,
      (active) => battle.chooseCharacter(index, active)),
    addMoveCard: (id, options = {}) => run('add', options, options.moveTurn, (active) => battle.addCard(id, options.up, active)),
    removeMoveCard: (id, options = {}) => run('remove', options, options.moveTurn, (active) => battle.removeCard(id, active)),
    rotateMoveCard: (id, options = {}) => run('rotate', options, options.moveTurn, (active) => battle.rotateMoveCard(id, active)),
    commitMove: (options = {}) => run('commit', options, options.moveTurn, (active) => battle.commit(active)),
    addBattleCard: (id, options = {}) => run('combat-add', options, options.exchangeKey,
      (active) => battle.addBattleCard(id, options.up, active)),
    removeBattleCard: (id, options = {}) => run('combat-remove', options, options.exchangeKey,
      (active) => battle.removeBattleCard(id, active)),
    rotateBattleCard: (id, options = {}) => run('combat-rotate', options, options.exchangeKey,
      (active) => battle.rotateBattleCard(id, active)),
    commitBattle: (options = {}) => run('combat-commit', options, options.exchangeKey, (active) => battle.commitBattle(active)),
    dispose: stop,
  });
}

const WATCH_SPECTATOR_REPLIES = [WATCH_FINISH_EVENT_REPLY, 93, 94, 95, WATCH_ROOM_OUT_REPLY];

/**
 * Run a WatchServer replay on the Quest battle core in audience mode. The spectator only reads: WatchCtrl sends
 * cs_watch_command_get_start once the duel opens and cs_watch_finish from the exit button.
 */
export function observeWatchDuel(watchSocket, opening, { signal, onFinish, onSpectator, chat = null } = {}) {
  const socket = {
    get closed() { return watchSocket.closed; },
    assertOpen: () => watchSocket.assertOpen(),
    observe(commands, receive) {
      const watch = new Set(WATCH_SPECTATOR_REPLIES);
      for (const command of commands) {
        if (command === QUEST_ERROR_REPLY) watch.add(WATCH_ERROR_REPLY);
        else if (command === QUEST_CHARA_TRANSFORM_REPLY) watch.add(GAME_CHANGE_CHARA_CARD_EVENT);
        else {
          const game = command - GAME_QUEST_REPLY_OFFSET;
          const mapped = game === 5 || game === 6 || (game >= 11 && game <= 91) ? watchReplyForGame(game) : null;
          if (mapped !== null) watch.add(mapped);
        }
      }
      return watchSocket.observe([...watch], (reply) => {
        if (WATCH_SPECTATOR_REPLIES.includes(reply.command)) {
          try { battle.receiveSpectator(reply); } catch { /* Spectator events carry no battle authority. */ }
          try { onSpectator?.(reply); } catch { /* A view cannot affect the replay. */ }
          return;
        }
        const command = reply.command === WATCH_ERROR_REPLY ? QUEST_ERROR_REPLY
          : isWatchCharaCardChange(reply.command) ? QUEST_CHARA_TRANSFORM_REPLY
            : gameReplyForWatch(reply.command) + GAME_QUEST_REPLY_OFFSET;
        receive({ ...adaptWatchReply(reply), command });
      });
    },
    send() { throw new SessionError('quest-battle-unavailable'); },
  };
  const multi = opening.rule === 1;
  const encounter = {
    playerCardIds: opening.playerCardIds, opponentCardIds: opening.opponentCardIds,
    playerDamage: opening.playerDamage, opponentDamage: opening.opponentDamage,
    duel: { deckSize: opening.deckSize, playerEventDeckSize: opening.playerEventDeckSize,
      opponentEventDeckSize: opening.opponentEventDeckSize, distance: opening.distance, multi },
  };
  const listeners = new Set();
  let battle = null;
  const publish = () => {
    if (!battle) return;
    const value = battle.sceneSnapshot(null);
    for (const listener of [...listeners]) {
      try { listener(value); } catch { /* View errors cannot change the packet state. */ }
    }
    return value;
  };
  battle = observeQuestBattle(socket, { inventoryId: 0, questId: 0, deckIndex: 0 }, opening.roomId, encounter,
    { avatar: {}, map: {}, awards: new Map() }, () => {}, publish, undefined, { onFinish, encounterKey: opening.roomId,
      openingMessages: opening.messages ?? [], audience: true,
      playerName: opening.playerName, opponentName: opening.opponentName });
  const stop = () => void battle.stop('closed');
  signal?.addEventListener('abort', stop, { once: true });
  void watchSocket.closed.then(() => battle.stop('network'));
  void watchSocket.lost?.then(() => battle.abortWatch());
  return Object.freeze({
    encounterKey: opening.roomId,
    audience: true,
    chat,
    get snapshot() { return battle.sceneSnapshot(null); },
    subscribe(listener, { signal: viewSignal } = {}) {
      if (viewSignal?.aborted || typeof listener !== 'function') return () => {};
      listeners.add(listener);
      const unsubscribe = () => listeners.delete(listener);
      viewSignal?.addEventListener('abort', unsubscribe, { once: true });
      try { listener(battle.sceneSnapshot(null)); } catch { /* See publish. */ }
      return unsubscribe;
    },
    subscribeOperationChecks: () => () => {},
    // The spectator sends no cs_start_ok: the replay began streaming when the duel opened.
    ready: async () => battle.sceneSnapshot(null),
    dispose: stop,
  });
}

function flashItemMap(rows) {
  return new Map(flashNumericSort(rows ?? [], item => item.itemId).map(item => [item.inventoryId, item]));
}

function activeSession(auth, channels, playerId, sessionKey, { questData, avatarItemInventory, avatarPartInventory, ...initialData },
  attachLobbyAvatar, lobbyStartupComplete, startupLobbyEvents, achievementRecords, rankingSink = {}, resumable = false) {
  const lobby = channels.find(({ port }) => port === LOBBY_PORT);
  const data = channels.find(({ port }) => port === DATA_PORT);
  // GlobalchatServer.scSendHelp to GlobalChatCtrl.updateHelp: each call for help goes to RaidHelpView's listeners.
  const globalChat = channels.find(({ port }) => port === GLOBAL_CHAT_PORT);
  const raidHelpListeners = new Set();
  globalChat?.socket.observe?.([GLOBAL_CHAT_SEND_HELP_REPLY], (reply) => {
    let help;
    try { help = readRaidHelp(reply); } catch { return; }
    for (const listener of [...raidHelpListeners]) {
      try { listener(help); } catch { /* A listener cannot interrupt the connection. */ }
    }
  });
  const registrationOptions = avatarRegistrationOptions(initialData.registration);
  let registrationState = registrationOptions ? 'available' : 'unavailable';
  let confirmedAvatar = null;
  let registrationLobbyPatch = null;
  const registrationPartEvents = [];
  let lastLobbyRefresh = -Infinity;
  let lobbyStartupPending = Boolean(initialData.avatar && !lobbyStartupComplete);
  let lobbyRefresh;
  let ordinaryRefreshBacklog = 0;
  let queuedEnergyRefresh;
  let verifiedLobbyCap;
  const avatarSubscriptions = new Set();
  const lobbyAchievementSubscriptions = new Set();
  const pendingLobbyAchievements = new Set();
  const checkedLobbyShows = new WeakSet();
  const checkedItemEntries = new WeakSet();
  const selectableLobbyAchievements = new Map();
  let selectableLobbyNoticeIds = [];
  // The other rows of the latest SC54 snapshot, and how many Quest presents of it are already published.
  let lobbyNoticeRows = [];
  let publishedNoticeRows = 0;
  let lobbyRecordShown = false;
  // Receipts read from the notice body: cs_notice_clear waits until every one of them is closed.
  const noticeRowReceipts = new WeakSet();
  let selectableLobbyClaim;
  let uncertainSelectableCardId;
  let lobbyAchievementFenceUncertain = false;
  let profileRequest;
  let deckEditState;
  let deckGrowthState = 'idle';
  let weaponSynthesisState = 'idle';
  let deckSelectionUncertain = false;
  let closing;
  let questRequest;
  let questReturn;
  let questScene;
  let searchUncertain = false;
  const attemptedDiscoveries = new Set();
  const questConfirmations = new Map();
  let questStartUncertain = false;
  let adventure = null;
  const boundQuestDecks = new Map();
  const questDeckWounds = new Map();
  const confirmedQuestAwards = new Set();
  // AvatarItemInventory.__items: Avatar.itemsInitialize sorts it, grants append and removals splice.
  let avatarItems = flashItemMap(avatarItemInventory);
  let avatarItemStatus = avatarItemInventory ? 'ready' : 'unknown';
  let avatarItemSnapshot = itemSnapshot();
  let libraryResultPortraits = resultPortraitSnapshot();
  const avatarItemSubscriptions = new Set();
  const removedAvatarItems = new Set();
  const uncertainLobbyItemUses = new Set();
  let lobbyItemUse;
  let lobbyPartWrite;
  let lobbyCommerce;
  let lobbyCommerceUncertain = false;
  const consumedLobbyCharacters = new Set();
  const consumedLobbyWeaponMaterials = new Set();
  initialData.slotInventory ??= null;
  const lobbySlots = new Map((initialData.slotInventory ?? []).map(row => [row.inventoryId, row]));
  const lobbySlotSubscriptions = new Map([[LOBBY_WEAPON_SLOT, new Set()], [LOBBY_EVENT_SLOT, new Set()]]);
  const lobbySlotSnapshots = new Map([...lobbySlotSubscriptions.keys()].map(kind => [kind, slotCardSnapshot(kind)]));
  const avatarPartSubscriptions = new Set();
  const removedAvatarParts = new Set();
  let avatarParts = new Map((avatarPartInventory?.rows ?? []).map(part => [part.inventoryId, part]));
  let avatarPartStatus = avatarPartInventory?.rows ? 'ready' : 'unknown';
  let avatarPartBaselineAt = avatarPartInventory?.receivedAt ?? -Infinity;
  let avatarPartSnapshot = partSnapshot();
  const dataReadLifetime = new AbortController();
  const libraryStories = new Map();
  let libraryCatalog;
  let libraryFavoriteState = 'idle';
  let libraryResultPortraitState = 'idle';
  const friendPages = new Map();
  const friendOrder = createFriendSearchOrder(dataReadLifetime.signal);
  const friendAvatars = new Map();
  const chatBlockAvatars = new Set();
  const friendSubscriptions = new Set();
  const friendChangeSubscriptions = new Set();
  const friendChangedRows = new Map();
  const uncertainFriendReads = new Set();
  let friendSearchRows = [];
  let friendSearchReceivedAt = -Infinity;
  let dataReadQueue;
  let matchChannelRows = [];
  const matchChannelChat = [];
  let matchListUncertain = false;
  let matchEntry;
  let friendRevision = 0;
  let friendWrite;
  const blockedQuestItems = new Set();
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });

  function itemSnapshot() {
    return Object.freeze({ status: avatarItemStatus, rows: Object.freeze([...avatarItems.values()]) });
  }

  function resultPortraitSnapshot() {
    if (avatarItemStatus !== 'ready') return null;
    const states = new Map();
    for (const { itemId, state } of avatarItems.values()) {
      const characterId = LIBRARY_RESULT_PORTRAIT_CHARACTERS.get(itemId);
      if (characterId === undefined) continue;
      const previous = states.get(characterId);
      states.set(characterId, !states.has(characterId) || previous === state ? state : null);
    }
    return Object.freeze(Object.fromEntries([...states].filter(([, state]) => state === 0 || state === 1)));
  }

  function publishAvatarItems() {
    avatarItemSnapshot = itemSnapshot();
    libraryResultPortraits = resultPortraitSnapshot();
    for (const subscription of [...avatarItemSubscriptions]) {
      if (avatarItemSubscriptions.has(subscription)) notifyLobbyListener(subscription.listener, avatarItemSnapshot);
    }
  }

  function replaceAvatarItems(rows) {
    avatarItems = flashItemMap(rows);
    avatarItemStatus = rows ? 'ready' : 'unknown';
    publishAvatarItems();
  }

  function slotCardSnapshot(kind) {
    const rows = Object.freeze([...lobbySlots.values()].filter(row => row.kind === kind));
    const status = initialData?.slotInventory ? 'ready' : rows.length ? 'partial' : 'unknown';
    return Object.freeze({ status, rows });
  }

  function publishLobbySlotCards(kind) {
    const subscriptions = lobbySlotSubscriptions.get(kind);
    if (!subscriptions) return;
    const snapshot = slotCardSnapshot(kind);
    lobbySlotSnapshots.set(kind, snapshot);
    for (const subscription of [...subscriptions]) {
      if (subscriptions.has(subscription)) notifyLobbyListener(subscription.listener, snapshot);
    }
  }

  function subscribeLobbySlotCards(kind, listener, signal) {
    if (!initialData || signal?.aborted || typeof listener !== 'function') return () => {};
    const unsubscribe = subscribeSessionValue(lobbySlotSubscriptions.get(kind), listener, signal);
    notifyLobbyListener(listener, lobbySlotSnapshots.get(kind));
    return unsubscribe;
  }

  function replaceLobbySlotInventory(rows) {
    lobbySlots.clear();
    for (const row of rows ?? []) lobbySlots.set(row.inventoryId, row);
    if (initialData) initialData.slotInventory = rows ?? null;
    for (const kind of lobbySlotSubscriptions.keys()) publishLobbySlotCards(kind);
  }

  function rememberLobbySlotGrant({ inventoryId, cardId, slotKind: kind }) {
    const previous = lobbySlots.get(inventoryId);
    if (previous) {
      if (previous.cardId !== cardId || previous.kind !== kind) replaceLobbySlotInventory(null);
      return false;
    }
    const row = { inventoryId, cardId, kind, deckIndex: 0, deckPosition: 0, cardPosition: 0 };
    if (kind === LOBBY_WEAPON_SLOT) row.combined = false; // Ruby get_slot_card creates an ordinary copy.
    lobbySlots.set(inventoryId, Object.freeze(row));
    if (initialData.slotInventory) initialData.slotInventory = Object.freeze([...lobbySlots.values()]);
    publishLobbySlotCards(kind);
    return true;
  }

  function partSnapshot() {
    return Object.freeze({
      status: avatarPartStatus, capacity: initialData?.avatar?.partMax ?? null,
      rows: Object.freeze([...avatarParts.values()]),
    });
  }

  function publishAvatarParts() {
    avatarPartSnapshot = partSnapshot();
    for (const subscription of [...avatarPartSubscriptions]) {
      if (avatarPartSubscriptions.has(subscription)) notifyLobbyListener(subscription.listener, avatarPartSnapshot);
    }
  }

  function replaceAvatarParts(inventory) {
    avatarParts = new Map((inventory?.rows ?? []).map(part => [part.inventoryId, part]));
    avatarPartStatus = inventory?.rows ? 'ready' : 'unknown';
    avatarPartBaselineAt = inventory?.receivedAt ?? -Infinity;
    removedAvatarParts.clear();
    publishAvatarParts();
  }

  function updateEquippedParts() {
    if (avatarPartStatus !== 'ready') return false;
    const avatar = initialData.avatar;
    const ids = [];
    for (const part of avatarParts.values()) {
      if (part.used & 1) ids.push(part.partId); // Original APS_USED, separate from APS_ACTIVATED.
    }
    if (avatar.equippedPartIds?.length === ids.length && avatar.equippedPartIds.every((id, index) => id === ids[index])) {
      return false;
    }
    avatar.equippedPartIds = Object.freeze(ids);
    return true;
  }

  // AvatarPartInventory.setEndAt, timerCheck and vanishCheck: every distinct end time (10 s apart) is stacked, one
  // wait runs for the earliest, and its CS33 goes 1.5 s after that time. vanishCheck drops the time it served without
  // starting the next wait, which only a later setEndAt (a login row or an SC43 with time left) arms again.
  const partEndTimes = [];
  let partVanishTimerAt = null;
  let partVanishTimer;
  function setAvatarPartEndAt(remainingSeconds, receivedAt) {
    if (!(remainingSeconds > 0)) return;
    const endAt = (Number.isFinite(receivedAt) ? receivedAt : performance.now()) + remainingSeconds * 1000;
    if (partEndTimes.some(time => Math.trunc(Math.abs(time - endAt) / 10000) === 0)) return;
    partEndTimes.push(endAt);
    partEndTimes.sort((a, b) => a - b);
    if (partVanishTimerAt !== null && partVanishTimerAt <= partEndTimes[0]) return;
    partVanishTimerAt = partEndTimes[0];
    clearTimeout(partVanishTimer);
    partVanishTimer = setTimeout(() => {
      partVanishTimer = undefined;
      try {
        if (lobby.verified) lobby.socket.send(LOBBY_PART_VANISH_CHECK, []);
      } catch {
        // A closed Lobby connection has no part left to check.
      }
      partEndTimes.shift();
      partVanishTimerAt = null;
    }, Math.max(0, partVanishTimerAt - performance.now()) + 1500);
  }
  closed.then(() => clearTimeout(partVanishTimer));
  for (const part of avatarParts.values()) setAvatarPartEndAt(part.remainingSeconds, part.receivedAt);

  function applyAvatarPartEquipment({ inventoryId, unequipped, remainingSeconds, used, receivedAt }) {
    const part = avatarParts.get(inventoryId);
    if ((inventoryId && !part) || unequipped.some(id => !avatarParts.has(id))) return false;
    let changed = false;
    for (const id of unequipped) {
      const previous = avatarParts.get(id);
      if (!(previous.used & 1)) continue;
      avatarParts.set(id, Object.freeze({ ...previous, used: previous.used & ~1 }));
      changed = true;
    }
    if (part && (part.used !== used || part.remainingSeconds !== remainingSeconds || remainingSeconds !== 0)) {
      avatarParts.set(inventoryId, Object.freeze({ ...part, used, remainingSeconds, receivedAt }));
      changed = true;
    }
    return changed;
  }

  function recordAvatarPartEvent(event) {
    const avatar = initialData?.avatar;
    if (!avatar) {
      // After the accepted creation profile, retain later receipts through the Data rebind.
      if (registrationLobbyPatch || confirmedAvatar) registrationPartEvents.push(event);
      return;
    }
    const { kind, inventoryId, partId, receivedAt } = event;
    // The synchronous updates below finish before the waiting write resumes.
    const write = lobbyPartWrite;
    if (write?.dispatched && kind === 'part-vanish' && inventoryId === write.inventoryId) write.confirm('vanished');
    else if (write?.dispatched && write.kind === 'set' && kind === 'part-equip') {
      if (inventoryId === write.inventoryId) write.confirm('equipped');
      else if (event.unequipped.includes(write.inventoryId)) write.confirm('removed');
    }
    if (kind === 'part-capacity') {
      if (avatar.partMax === event.capacity || (avatar.partMax !== null && receivedAt < avatarPartBaselineAt)) return;
      avatar.partMax = event.capacity;
      publishAvatarParts();
      publishAvatar();
      return;
    }
    if (kind === 'part-grant') {
      if (avatarParts.has(inventoryId) || removedAvatarParts.has(inventoryId)) return;
      avatarParts.set(inventoryId, Object.freeze({ inventoryId, partId, used: 0, remainingSeconds: 0, receivedAt }));
      if (avatarPartStatus === 'unknown') avatarPartStatus = 'partial';
    } else if (kind === 'part-vanish') {
      removedAvatarParts.add(inventoryId);
      const vanished = avatarParts.get(inventoryId);
      if (!avatarParts.delete(inventoryId)) return;
      // LobbyServer.scVanishPart: an expired part (alert set) opens the 「效果時間結束」 Alerter.
      if (event.alert) publishLobbyEvent(Object.freeze({ kind: 'part-expired', inventoryId, partId: vanished.partId }));
    } else if (kind === 'part-equip') {
      // AvatarPartInventory.equipPartsSucc sets the end time of the named part on every SC43.
      if (event.inventoryId && avatarParts.has(event.inventoryId)) setAvatarPartEndAt(event.remainingSeconds, receivedAt);
      if (receivedAt < avatarPartBaselineAt || !applyAvatarPartEquipment(event)) return;
    }
    const equipmentChanged = updateEquippedParts();
    publishAvatarParts();
    if (equipmentChanged) publishAvatar();
  }

  function removeAvatarItem(inventoryId) {
    removedAvatarItems.add(inventoryId);
    uncertainLobbyItemUses.delete(inventoryId);
    const item = avatarItems.get(inventoryId);
    if (avatarItems.delete(inventoryId)) publishAvatarItems();
    return item;
  }

  const rewardItemInventory = {
    available() {
      if (avatarItemStatus !== 'ready') return [];
      return [...avatarItems.values()].filter(({ itemId, state }) => state === 0 && BONUS_ITEM_EFFECTS.has(itemId))
        .map((item) => ({ ...item, blocked: blockedQuestItems.has(item.inventoryId) }));
    },
    block(id) { blockedQuestItems.add(id); },
    consume(id) {
      const item = avatarItems.get(id);
      if (avatarItemStatus !== 'ready' || item?.state !== 0 || blockedQuestItems.has(id)) throw new SessionError('protocol');
      removeAvatarItem(id);
    },
  };

  function rememberItemGrant({ inventoryId, itemId }) {
    if (removedAvatarItems.has(inventoryId)) return false;
    const previous = avatarItems.get(inventoryId);
    if (previous && previous.itemId !== itemId) throw new SessionError('protocol');
    if (previous) return false;
    avatarItems.set(inventoryId, Object.freeze({ inventoryId, itemId, state: 0 }));
    if (avatarItemStatus === 'unknown') avatarItemStatus = 'partial';
    publishAvatarItems();
    return true;
  }

  function receiveQuestItemGrant(scene, reply) {
    if (reply.command !== QUEST_ITEM_GRANTED_REPLY || !scene?.channel.verified || questScene !== scene) return false;
    try {
      if (!rememberItemGrant(readQuestItemReply(reply))) return true;
    } catch {
      replaceAvatarItems(null);
    }
    publishQuestScene(scene);
    return true;
  }

  function notifyLobbyListener(listener, event) {
    try {
      void Promise.resolve(listener(event)).catch(() => {});
    } catch {
      // Presentation callbacks cannot interrupt the verified Lobby stream.
    }
  }

  function hasIncomingLobbyFriendRequest() {
    return [...friendPages.values()].some(({ page }) => page.rows.some(({ status }) => status === 1));
  }

  function publishFriendRequests(before) {
    const after = hasIncomingLobbyFriendRequest();
    if (before !== after) publishFriendChange(friendSubscriptions, after);
  }

  function publishFriendChange(subscriptions, value) {
    for (const subscription of [...subscriptions]) {
      if (subscriptions.has(subscription)) notifyLobbyListener(subscription.listener, value);
    }
  }

  function subscribeSessionValue(subscriptions, listener, signal) {
    const subscription = { listener, unsubscribe() {
      subscriptions.delete(subscription);
      signal?.removeEventListener('abort', subscription.unsubscribe);
    } };
    subscriptions.add(subscription);
    signal?.addEventListener('abort', subscription.unsubscribe, { once: true });
    return subscription.unsubscribe;
  }

  function cachedFriendPage(key) {
    const entry = friendPages.get(key);
    if (entry?.revision === friendRevision && entry.avatarId === initialData?.avatar?.id
      && performance.now() - entry.receivedAt <= FRIEND_PAGE_CACHE_MS) {
      return entry.page;
    }
  }

  function knownFriendRows() {
    return [...[...friendChangedRows.values()].map(({ row }) => row), ...[...friendPages.values()].flatMap(({ page }) => page.rows)];
  }

  function queueDataRead(work) {
    const previous = dataReadQueue;
    const task = (async () => {
      if (previous) await previous.catch(() => {});
      return work();
    })();
    dataReadQueue = task;
    return task.finally(() => { if (dataReadQueue === task) dataReadQueue = undefined; });
  }

  async function readMatchChannels({ signal } = {}) {
    const lifetime = dataReadLifetime.signal;
    return queueDataRead(async () => {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData?.avatar || !data.verified) throw new SessionError('match-unavailable');
      if (profileRequest?.channel === data) throw new SessionError('busy');
      if (matchListUncertain) throw new SessionError('match-list-uncertain');
      if (data.heartbeat) (await bounded(data.heartbeat, lifetime)).done();
      if (signal?.aborted) throw new SessionError('cancelled');
      lifetime.throwIfAborted();
      auth.assertOpen();
      let dispatched = false;
      let reply;
      try {
        reply = await data.socket.ask(DATA_MATCH_CHANNEL_LIST_REQUEST, [], [DATA_MATCH_CHANNEL_LIST_REPLY], {
          signal: lifetime, allowOther: true, onSend() { dispatched = true; },
        });
      } catch (error) {
        if (!dispatched || lifetime.aborted) throw error;
        matchListUncertain = true;
        throw new SessionError('match-list-uncertain');
      }
      try {
        const rows = await readMatchChannelsReply(reply, lifetime);
        if (signal?.aborted) throw new SessionError('cancelled');
        const offset = rows.length
          ? await readMatchChannelOffset(AbortSignal.any([lifetime, signal ?? lifetime, AbortSignal.timeout(TIMEOUT)]))
          : null;
        lifetime.throwIfAborted();
        if (signal?.aborted) throw new SessionError('cancelled');
        matchChannelRows = localMatchChannels(rows, offset);
        return matchChannelRows;
      } catch (error) {
        lifetime.throwIfAborted();
        if (signal?.aborted) throw new SessionError('cancelled');
        throw error instanceof SessionError ? error : new SessionError('protocol');
      }
    });
  }

  function publishMatchRooms(entry, rooms) {
    const previous = new Map(entry.rooms.map(room => [room.id, room]));
    const lookups = [];
    entry.rooms = Object.freeze(rooms.map(room => {
      const old = previous.get(room.id);
      const host = room.players[0]?.id;
      const guest = room.players[1]?.id;
      if (host && (host !== old?.players[0]?.id || guest !== old?.players[1]?.id)) {
        lookups.push([room.id, host, guest ?? 0]);
      } else if (!room.friendFlags && old?.friendFlags) {
        return Object.freeze({ ...room, friendFlags: old.friendFlags });
      }
      return room;
    }));
    for (const [id, host, guest] of lookups) {
      try {
        entry.matchSocket.send(MATCH_ROOM_FRIENDS_REQUEST, [id, host, guest]);
        let pending = entry.roomFriendLookups.get(id);
        if (!pending) entry.roomFriendLookups.set(id, pending = []);
        pending.push([host, guest]);
      } catch {
        // Room list updates remain usable if the companion read cannot be sent.
      }
    }
    resolveMatchHostDuel(entry);
    for (const subscription of [...entry.roomSubscriptions]) {
      if (entry.roomSubscriptions.has(subscription)) notifyLobbyListener(subscription.listener, entry.rooms);
    }
  }

  function matchGameBoundary(room, role) {
    return { roomId: room.id, role, stage: room.stage, rule: room.rule, playerId };
  }

  function createMatchDuelRound(entry) {
    const controller = new AbortController();
    const signal = AbortSignal.any([entry.controller.signal, controller.signal]);
    const round = { controller, signal };
    round.duel = new Promise((resolve) => { round.resolveDuel = resolve; });
    round.gameOpening = new Promise((resolve, reject) => {
      round.resolveGameOpening = resolve;
      round.rejectGameOpening = reject;
    });
    void round.gameOpening.catch(() => {});
    return round;
  }

  function rejectMatchGameOpening(entry, failure) {
    const duel = entry.matchDuel;
    if (!duel || entry.controller.signal.aborted || entry.failedGameOpening) return;
    entry.failedGameOpening = true;
    if (duel.role === 'host' && failure?.kind === 'match-duel-rejected' && failure.errorCode === MATCH_GAME_OPPONENT_LOGOUT
        && entry.hostedRoom?.id === duel.room.id && duel.room.players[0]?.id === initialData?.avatar?.id) {
      try {
        entry.matchSocket.send(MATCH_DELETE_ROOM_REQUEST, [duel.room.id]);
      } catch {
        // A closed Match peer releases its own room through the server's disconnect handler.
      }
    }
    entry.round.rejectGameOpening(new SessionError(failure?.kind ?? 'match-duel-unavailable', failure?.errorCode ?? undefined));
  }

  function recordMatchDuelAward(entry, round, { cards, items, slots }) {
    if (matchEntry !== entry || entry.round !== round || round.signal.aborted || !initialData?.avatar) return;
    const { deckCollection } = initialData;
    if (deckCollection) {
      const grants = cards.filter(({ inventoryId }) => !hasCharacterInventory(inventoryId));
      if (grants.length) {
        const binder = Object.freeze([...deckCollection.binder, ...grants]);
        initialData.deckCollection = Object.freeze({ ...deckCollection, binder });
        publishAvatar();
      }
    }
    for (const item of items) {
      try { rememberItemGrant(item); } catch { replaceAvatarItems(null); }
    }
    for (const { inventoryId, kind, cardId } of slots) {
      rememberLobbySlotGrant({ inventoryId, cardId, slotKind: kind });
    }
  }

  async function fenceMatchRewardItem(entry, round, signal, send) {
    const wait = signal ? AbortSignal.any([round.signal, signal]) : round.signal;
    wait.throwIfAborted();
    if (matchEntry !== entry || entry.round !== round || !round.finishSent || entry.closing ||
        entry.rewardFence || entry.rewardFenceUncertain) throw new SessionError('match-duel-reward-unavailable');
    entry.rewardFence = true;
    let probeSent = false;
    try {
      if (entry.heartbeat) await bounded(entry.heartbeat, wait);
      wait.throwIfAborted();
      const socket = entry.gameSocket;
      socket.assertOpen();
      send();
      // CS25 may return quietly. This same-peer Pong is ordered behind its possible replies.
      const pong = await socket.ask(3, [], [3], { signal: wait, allowOther: true, onSend() { probeSent = true; } });
      pong.done();
    } catch (error) {
      if (probeSent && !round.signal.aborted) entry.rewardFenceUncertain = true;
      throw error;
    } finally {
      entry.rewardFence = false;
    }
  }

  function finishMatchDuel(entry, round, outcome) {
    if (matchEntry !== entry || entry.round !== round || round.signal.aborted || round.outcome) return;
    round.outcome = outcome;
    if (outcome.aborted) {
      // No SC11 came: Flash sends no csMatchFinish (GameServer.as sends it from the duel finish handlers only).
      round.aborted = true;
      return;
    }
    entry.receivedDuelResult = true;
    // SC92 can follow SC11 in this Game buffer. Install its observer in the same dispatch.
    try {
      round.reward = observeMatchDuelReward(entry.gameSocket, outcome, {
        signal: round.signal,
        onAward: (award) => recordMatchDuelAward(entry, round, award),
        itemInventory: {
          ...rewardItemInventory,
          consume(id) {
            // Lobby can already have applied this physical consume before Game SC97.
            if (!removedAvatarItems.has(id)) rewardItemInventory.consume(id);
          },
          fence: (signal, send) => fenceMatchRewardItem(entry, round, signal, send),
        },
      });
    } finally {
      // The other player may already have removed the room from our Match list.
      entry.matchSocket.send(MATCH_DUEL_FINISHED_REQUEST, []);
      round.finishSent = true;
    }
  }

  function observeMatchGame(entry, gameSocket) {
    const round = entry.round;
    const { signal } = round;
    const observer = observeMatchDuelOpening(gameSocket, { signal });
    observer.subscribe(opening => {
      const duel = entry.matchDuel;
      if (duel?.room.id !== opening.roomId || matchStartRole(duel) !== opening.role
          || duel.room.stage !== opening.stage || duel.room.rule !== opening.rule) {
        rejectMatchGameOpening(entry);
        return;
      }
      try {
        const { level, exp } = initialData.avatar;
        const avatarBefore = Number.isInteger(level) && level > 0 && Number.isInteger(exp) && exp >= 0
          ? Object.freeze({ level, exp }) : null;
        const play = opening.rule === 0 || opening.rule === 1 ? observeGameDuel(gameSocket, opening, {
          signal, onFinish: (outcome) => finishMatchDuel(entry, round, outcome), chat: matchDuelChat(entry, opening),
        }) : null;
        round.resolveGameOpening(Object.freeze({ ...duel, opening, play, avatarBefore,
          get reward() { return round.reward ?? null; },
        }));
      } catch {
        rejectMatchGameOpening(entry);
      }
    }, { signal, onFailure: failure => rejectMatchGameOpening(entry, failure) });
    return observer;
  }

  // The player who receives sc_match_join_ok sends Game cs_match_start: a room's host, or the guest of a CPU room.
  const matchStartRole = ({ role, starts }) => starts ? 'host' : role;

  function settleMatchDuel(entry, room, role, starts = false) {
    if (entry.matchDuel || entry.closing) return;
    entry.matchDuel = Object.freeze(starts ? { room, role, starts } : { room, role });
    entry.quick = undefined;
    entry.round.resolveDuel(entry.matchDuel);
    if (!entry.gameObserver.confirm(matchGameBoundary(room, matchStartRole(entry.matchDuel)))) {
      rejectMatchGameOpening(entry, entry.gameObserver.readFailure());
    }
  }

  function resolveMatchHostDuel(entry) {
    if (!entry.hostedRoom || entry.hostStartRoomId !== entry.hostedRoom.id) return;
    const room = entry.rooms.find(({ id }) => id === entry.hostStartRoomId);
    if (room?.players[0]?.id === initialData?.avatar?.id && room.players[1]) settleMatchDuel(entry, room, 'host');
  }

  function applyMatchRoomUpdate(rooms, update) {
    if (typeof update === 'string') return rooms.filter(({ id }) => id !== update);
    if (!rooms.some(({ id }) => id === update.id)) return [update, ...rooms];
    return rooms.map((room) => room.id === update.id ? update : room);
  }

  // MatchView.connection: when the wait ends without a duel the view leaves its room and takes clicks again.
  function endQuickMatch(entry, result) {
    const quick = entry.quick;
    if (!quick) return;
    entry.quick = undefined;
    if (quick.roomId) {
      entry.gameObserver.cancel(quick.roomId);
      if (entry.hostedRoom?.id === quick.roomId) entry.hostedRoom = undefined;
      if (entry.hostStartRoomId === quick.roomId) entry.hostStartRoomId = undefined;
    }
    try {
      entry.matchSocket.send(MATCH_EXIT_ROOM_REQUEST, []);
    } catch {
      // A closed Match peer has already left its room.
    }
    quick.resolve(Object.freeze(result));
  }

  // MatchController.radder_matching_start: one waiting player owns the "QuickMatch" room (sc_create_room_id, then
  // sc_match_join_ok) and the other is put into it (sc_quickmatch_join_ok). cpu_quickmatch_join seats the player in a
  // CPU room and sends both.
  function adoptQuickRoom(entry) {
    const quick = entry.quick;
    const avatarId = initialData?.avatar?.id;
    const room = quick?.roomId && entry.rooms.find(({ id }) => id === quick.roomId);
    if (!room || !avatarId || entry.matchDuel) return;
    if (!quick.joined) {
      if (room.players[0]?.id !== avatarId) return;
      if (!entry.hostedRoom) {
        entry.hostedRoom = room;
        entry.gameObserver.expect(matchGameBoundary(room, 'host'));
      }
      resolveMatchHostDuel(entry);
      return;
    }
    if (!room.players[0] || room.players[1]?.id !== avatarId) return;
    const starts = room.players[0].id === 1;
    if (starts && entry.hostStartRoomId !== room.id) return;
    if (entry.gameObserver.expect(matchGameBoundary(room, starts ? 'host' : 'guest'))) settleMatchDuel(entry, room, 'guest', starts);
  }

  function observeQuickMatch(entry, reply) {
    const quick = entry.quick;
    if (!quick) return;
    if (reply.command === MATCH_ROOM_CREATED_REPLY || reply.command === MATCH_QUICK_JOINED_REPLY) {
      quick.roomId = readMatchRoomId(reply);
      quick.joined = reply.command === MATCH_QUICK_JOINED_REPLY;
      adoptQuickRoom(entry);
    } else if (reply.command === MATCH_ROOM_ERROR_REPLY) {
      const code = reply.int();
      reply.done();
      endQuickMatch(entry, { kind: 'rejected', code });
    } else {
      reply.done();
      // MatchServer.scQuickmatchRegistOk only writes a log line.
      if (reply.command !== MATCH_QUICK_REGISTERED_REPLY) {
        endQuickMatch(entry, { kind: reply.command === MATCH_QUICK_CANCELLED_REPLY ? 'cancelled' : 'exited' });
      }
    }
  }

  function observeMatchRooms(entry, reply) {
    if (MATCH_QUICK_REPLIES.includes(reply.command)) {
      observeQuickMatch(entry, reply);
      return;
    }
    if (reply.command === MATCH_DUEL_STARTED_REPLY) {
      const id = readMatchRoomId(reply);
      if (entry.hostedRoom?.id === id || entry.roomRequest || entry.quick?.roomId === id) {
        entry.hostStartRoomId = id;
        resolveMatchHostDuel(entry);
        adoptQuickRoom(entry);
      }
      return;
    }
    if (reply.command === MATCH_ROOM_FRIENDS_REPLY) {
      const { id, friendFlags } = readMatchRoomFriends(reply);
      const pending = entry.roomFriendLookups.get(id);
      if (!pending) return;
      const [host, guest] = pending.shift();
      if (!pending.length) entry.roomFriendLookups.delete(id);
      const room = entry.rooms.find(row => row.id === id);
      if (room?.players[0]?.id === host && (room.players[1]?.id ?? 0) === guest) {
        publishMatchRooms(entry, entry.rooms.map((room) => room.id === id ? Object.freeze({ ...room, friendFlags }) : room));
      }
      return;
    }
    const update = reply.command === MATCH_ROOM_UPDATE_REPLY ? readMatchRoomUpdate(reply) : readMatchRoomId(reply);
    if (update === entry.hostedRoom?.id) {
      entry.gameObserver.cancel(update);
      entry.hostedRoom = undefined;
    }
    if (update === entry.hostStartRoomId) entry.hostStartRoomId = undefined;
    if (entry.roomListUpdates) entry.roomListUpdates.push(update);
    else {
      publishMatchRooms(entry, applyMatchRoomUpdate(entry.rooms, update));
      adoptQuickRoom(entry);
    }
  }

  async function readMatchRoomList(entry, signal) {
    try {
      const response = await entry.matchSocket.ask(MATCH_ROOM_LIST_REQUEST, [], [MATCH_ROOM_LIST_REPLY], {
        signal, allowOther: true, onReply() { entry.roomListUpdates = []; },
      });
      const rooms = await readMatchRoomsReply(response, signal);
      // Room pushes received while inflating SC5 are newer than its snapshot.
      publishMatchRooms(entry, entry.roomListUpdates.reduce(applyMatchRoomUpdate, rooms));
      adoptQuickRoom(entry);
      return entry.rooms;
    } finally {
      entry.roomListUpdates = undefined;
    }
  }

  async function returnFromMatchDuel({ signal, beforeRoomList } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    const entry = matchEntry;
    const round = entry?.round;
    if (!entry?.ready || entry.closing
        || (!round.aborted && (!round.finishSent || round.reward?.snapshot.phase !== 'claimed'))) {
      throw new SessionError('match-duel-return-unavailable');
    }
    return refreshMatchRoomsAfterGame(entry, { signal, beforeRoomList }, () => {
      round.controller.abort(new SessionError('cancelled'));
      entry.matchDuel = entry.hostedRoom = entry.hostStartRoomId = entry.quick = undefined;
      entry.failedGameOpening = false;
      entry.round = createMatchDuelRound(entry);
      entry.gameObserver = observeMatchGame(entry, entry.gameSocket);
    });
  }

  // GameView#returnGameLobby after a spectated replay: the same lobby refresh and a new MatchView room list.
  async function returnFromMatchWatch({ signal, beforeRoomList } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    const entry = matchEntry;
    if (!entry?.ready || entry.closing || !entry.watch?.play) throw new SessionError('match-duel-return-unavailable');
    if (entry.roomRequest || profileRequest || questRequest || questReturn) throw new SessionError('busy');
    finishMatchWatch();
    return refreshMatchRoomsAfterGame(entry, { signal, beforeRoomList }, () => {});
  }

  async function refreshMatchRoomsAfterGame(entry, { signal, beforeRoomList }, reset) {
    if (entry.roomRequest || entry.rewardFence || profileRequest || questRequest || questReturn) throw new SessionError('busy');
    entry.roomRequest = true;
    const wait = entry.controller.signal;
    let dispatched = false;
    try {
      if (entry.heartbeat) await bounded(entry.heartbeat, signal ? AbortSignal.any([wait, signal]) : wait);
      if (signal?.aborted) throw new SessionError('cancelled');
      wait.throwIfAborted();
      if (profileRequest || questRequest || questReturn) throw new SessionError('busy');
      if (!lobby.verified || !sendLobbyRefresh()) throw new SessionError('network');
      if (beforeRoomList) {
        await bounded(Promise.resolve(beforeRoomList()), signal ? AbortSignal.any([wait, signal]) : wait);
        wait.throwIfAborted();
        if (signal?.aborted) throw new SessionError('cancelled');
      }
      // RoomArea#reconnectHandler shows the LoadingPanel until the room list comes back after the duel, which it
      // never does once the Game connection is lost.
      if (entry.gameSocket?.dropped) await bounded(new Promise(() => {}), signal ? AbortSignal.any([wait, signal]) : wait, null);
      dispatched = true;
      const rooms = await readMatchRoomList(entry, wait);
      wait.throwIfAborted();
      const avatarId = initialData?.avatar?.id;
      if (rooms.some(({ players }) => players.some(player => player?.id === avatarId))) throw new SessionError('protocol');
      reset();
      dispatched = false;
      if (signal?.aborted) throw new SessionError('cancelled');
      return Object.freeze({ channel: entry.channel, rooms });
    } catch (error) {
      if (!dispatched || wait.aborted) throw error;
      // A later SC5 on this peer cannot be attributed after an incomplete refresh.
      await closeMatchChannel(entry, 'network');
      throw new SessionError('match-duel-return-uncertain');
    } finally {
      entry.roomRequest = false;
    }
  }

  async function waitForMatchRoom(entry, find, signal) {
    const ready = find(entry.rooms);
    if (ready) return ready;
    let unsubscribe;
    const received = new Promise((resolve) => {
      unsubscribe = subscribeSessionValue(entry.roomSubscriptions, (rooms) => {
        const result = find(rooms);
        if (result) resolve(result);
      }, signal);
    });
    try { return await bounded(received, signal); } finally { unsubscribe(); }
  }

  function activeMatchRoomEntry(signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!matchEntry?.ready || matchEntry.closing || matchEntry.matchDuel) throw new SessionError('match-room-unavailable');
    if (matchEntry.roomRequest) throw new SessionError('busy');
    return matchEntry;
  }

  async function matchRoomRequest(entry, { command, fields, acknowledgement, readAck, findResult, accepts, onReply }, signal) {
    const wait = signal ? AbortSignal.any([entry.controller.signal, signal]) : entry.controller.signal;
    entry.roomRequest = true;
    let dispatched = false;
    let receipt;
    try {
      if (entry.heartbeat) await bounded(entry.heartbeat, wait);
      const reply = await entry.matchSocket.ask(command, fields, [acknowledgement, MATCH_ROOM_ERROR_REPLY], {
        signal: wait, allowOther: true, accepts, onReply, onSend() { dispatched = true; },
      });
      if (reply.command === MATCH_ROOM_ERROR_REPLY) {
        const code = reply.int();
        reply.done();
        throw new SessionError('match-room-rejected', code);
      }
      receipt = readAck?.(reply);
      const result = await waitForMatchRoom(entry, (rooms) => findResult(rooms, receipt), wait);
      wait.throwIfAborted();
      return result;
    } catch (error) {
      if (error?.kind === 'match-room-rejected') throw error;
      if (!dispatched) {
        if (signal?.aborted) throw new SessionError('cancelled');
        throw error;
      }
      if (!wait.aborted) {
        // A receipt can be delayed. Reconcile on this peer instead of sending the write again.
        const rooms = await readMatchRoomList(entry, wait).catch(() => null);
        const resolved = rooms && findResult(rooms, receipt);
        if (resolved && !wait.aborted) return resolved;
      }
      await closeMatchChannel(entry, signal?.aborted ? 'closed' : 'network');
      throw new SessionError(signal?.aborted ? 'cancelled' : 'match-room-uncertain');
    } finally {
      entry.roomRequest = false;
    }
  }

  async function createMatchRoom({ name, stage, rule } = {}, { signal } = {}) {
    const entry = activeMatchRoomEntry(signal);
    const avatarId = initialData?.avatar?.id;
    if (!avatarId || entry.rooms.some(({ players }) => players[0]?.id === avatarId)
        || [2, 4, 5, 6].includes(entry.channel.rule) || typeof name !== 'string' || name.length > 32 || /[",\r\n]/.test(name)
        || !Number.isInteger(stage) || stage < 0 || stage >= 10 || (rule !== 0 && rule !== 1)) {
      throw new SessionError('match-room-unavailable');
    }
    const room = await matchRoomRequest(entry, {
      command: MATCH_CREATE_ROOM_REQUEST,
      fields: [name, signedByte(stage), signedByte(rule), signedByte(0), signedByte(0)],
      acknowledgement: MATCH_ROOM_CREATED_REPLY,
      readAck: readMatchRoomId,
      findResult: (rooms, id) => rooms.find((room) => (id === undefined || room.id === id)
        && room.name === name && room.stage === stage && room.rule === rule
        && room.players[0]?.id === avatarId),
    }, signal);
    entry.hostedRoom = room;
    entry.gameObserver.expect(matchGameBoundary(room, 'host'));
    resolveMatchHostDuel(entry);
    return room;
  }

  async function joinMatchRoom(roomId, { signal } = {}) {
    const entry = activeMatchRoomEntry(signal);
    const avatarId = initialData?.avatar?.id;
    const room = entry.rooms.find(({ id }) => id === roomId);
    const hostId = room?.players[0]?.id;
    if (!avatarId || !hostId || hostId === 1 || room.players[1] || entry.hostedRoom
        || entry.rooms.some(({ players }) => players.some(player => player?.id === avatarId))) {
      throw new SessionError('match-room-unavailable');
    }
    const isJoined = row => row.id === roomId && row.players[0]?.id === hostId && row.players[1]?.id === avatarId;
    entry.gameObserver.expect(matchGameBoundary(room, 'guest'));
    try {
      const result = await matchRoomRequest(entry, {
        command: MATCH_JOIN_ROOM_REQUEST,
        fields: [roomId],
        acknowledgement: MATCH_ROOM_UPDATE_REPLY,
        accepts: reply => reply.command === MATCH_ROOM_ERROR_REPLY || isJoined(readMatchRoomUpdate(reply)),
        onReply(reply) {
          if (reply.command === MATCH_ROOM_UPDATE_REPLY) observeMatchRooms(entry, reply);
        },
        findResult: rooms => rooms.find(isJoined),
      }, signal);
      settleMatchDuel(entry, result, 'guest');
      return result;
    } catch (error) {
      entry.gameObserver.cancel(roomId);
      throw error;
    }
  }

  // MatchView.pushQuickStartButtonHandler: cs_add_quickmatch_list goes out and RadderWaitingView waits for a duel,
  // an error, a cancel or a room exit. `ended` settles only when the wait ends without a duel.
  function startQuickMatch(rule, { signal } = {}) {
    const entry = activeMatchRoomEntry(signal);
    const avatarId = initialData?.avatar?.id;
    if (!avatarId || entry.quick || entry.hostedRoom || ![2, 4, 5, 6].includes(entry.channel.rule) || (rule !== 0 && rule !== 1)
        || entry.rooms.some(({ players }) => players.some(player => player?.id === avatarId))) {
      throw new SessionError('match-room-unavailable');
    }
    const quick = { rule };
    const ended = new Promise((resolve) => { quick.resolve = resolve; });
    entry.matchSocket.send(MATCH_QUICK_ADD_REQUEST, [signedByte(rule)]);
    entry.quick = quick;
    return Object.freeze({ ended });
  }

  // RadderWaitingView.cancelHandler: WaitingPanel drops its callback after one press, and the Ruby side answers
  // sc_quickmatch_cancel only while the player still waits unpaired.
  function cancelQuickMatch() {
    const quick = matchEntry?.quick;
    if (!quick || quick.cancelSent || matchEntry.closing) return false;
    quick.cancelSent = true;
    matchEntry.matchSocket.send(MATCH_QUICK_CANCEL_REQUEST, []);
    return true;
  }

  async function cancelMatchRoom({ signal } = {}) {
    const entry = activeMatchRoomEntry(signal);
    const room = entry.hostedRoom;
    if (!room) throw new SessionError('match-room-unavailable');
    const removed = await matchRoomRequest(entry, {
      command: MATCH_EXIT_ROOM_REQUEST, fields: [], acknowledgement: MATCH_ROOM_EXITED_REPLY,
      readAck: (reply) => reply.done(),
      findResult: (rooms) => rooms.some(({ id }) => id === room.id) ? undefined : room,
    }, signal);
    entry.gameObserver.cancel(room.id);
    entry.hostedRoom = undefined;
    return removed;
  }

  // MatchView#roomWatchStartHandler: WatchCtrl.watchStart sends the room id; WatchServer opens the replay with
  // sc_determine_session and sc_three_to_three_duel_start, or stays silent when the room has no recorded duel.
  async function watchMatchRoom(roomId, { signal } = {}) {
    const entry = activeMatchRoomEntry(signal);
    const room = entry.rooms.find(({ id }) => id === roomId);
    if (!room?.players[0] || !room.players[1] || entry.hostedRoom || entry.watch || entry.channel.watchMode !== 1) {
      throw new SessionError('match-room-unavailable');
    }
    const socket = entry.peers.find(({ service }) => service === 'watch')?.socket;
    if (!socket) throw new SessionError('match-room-unavailable');
    const wait = signal ? AbortSignal.any([entry.controller.signal, signal]) : entry.controller.signal;
    const watch = { room, socket, cancelling: false };
    entry.watch = watch;
    let stop;
    try {
      const opening = await new Promise((resolve, reject) => {
        let session;
        const messages = [];
        const abort = () => reject(new SessionError('cancelled'));
        wait.addEventListener('abort', abort, { once: true });
        stop = () => wait.removeEventListener('abort', abort);
        socket.observe([WATCH_ERROR_REPLY, WATCH_CANCEL_REPLY, WATCH_MESSAGE_REPLY, WATCH_MESSAGE_STR_DATA_REPLY,
          WATCH_SESSION_REPLY, WATCH_DUEL_START_REPLY], (reply) => {
          try {
            if (reply.command === WATCH_CANCEL_REPLY) {
              reply.done();
              reject(new SessionError('cancelled'));
            } else if (reply.command === WATCH_ERROR_REPLY) {
              const code = reply.int();
              reply.done();
              reject(new SessionError('match-room-rejected', code));
            } else if (reply.command === WATCH_MESSAGE_REPLY || reply.command === WATCH_MESSAGE_STR_DATA_REPLY) {
              const value = reply.string(DUEL_MESSAGE_LIMIT, true);
              reply.done();
              if (session) messages.push(Object.freeze({ command: reply.command - 1, value }));
            } else if (reply.command === WATCH_SESSION_REPLY && !session) {
              session = readWatchSession(reply);
            } else if (reply.command === WATCH_DUEL_START_REPLY && session) {
              const start = readWatchStart(reply, session.rule);
              resolve(Object.freeze({ roomId, role: 'audience', playerName: room.players[0].name, ...session, ...start,
                messages: Object.freeze(messages) }));
            } else {
              reject(new SessionError('protocol'));
            }
          } catch {
            reject(new SessionError('protocol'));
          }
        });
        socket.send(WATCH_START_REQUEST, [roomId]);
      });
      if (entry.watch !== watch || entry.closing) throw new SessionError('cancelled');
      // The replay keeps the Watch socket's one observer; Match rooms keep updating underneath.
      const play = observeWatchDuel(socket, opening, { signal: entry.controller.signal,
        chat: matchWatchChat(entry, roomId),
        onSpectator(reply) {
          if (reply.command === WATCH_FINISH_EVENT_REPLY || reply.command === WATCH_ROOM_OUT_REPLY) watch.finished = true;
        } });
      watch.play = play;
      // Duel.START follows createEntrant: WatchServer#duelStartHandler asks for the recorded commands.
      socket.send(WATCH_COMMAND_GET_START_REQUEST, []);
      return Object.freeze({ room, role: 'audience', opening, play, audience: true,
        reward: null,
        // AvatarBase#watchRoomOutBtn: WatchCtrl.watchFinish asks the server to end the replay.
        leave() {
          if (watch.finished) return;
          try { socket.send(WATCH_FINISH_REQUEST, []); } catch { /* A closed socket already ended the replay. */ }
        },
      });
    } catch (error) {
      if (entry.watch === watch) entry.watch = undefined;
      socket.observe([], () => {});
      throw error;
    } finally {
      stop?.();
    }
  }

  // WaitingPanel cancel: WatchCtrl.watchCancelOrder. The server answers only before it opened a replay.
  function cancelMatchWatch() {
    const watch = matchEntry?.watch;
    if (!watch || watch.play || watch.cancelling) return false;
    watch.cancelling = true;
    watch.socket.send(WATCH_CANCEL_REQUEST, []);
    return true;
  }

  // The spectator's replay ended: GameView returns to a new MatchView on the same channel connections.
  function finishMatchWatch() {
    const entry = matchEntry;
    if (!entry?.watch) return;
    entry.watch.play?.dispose();
    entry.watch.socket.observe([], () => {});
    entry.watch = undefined;
  }

  async function readMatchRoomAvatar(avatarId, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    const entry = matchEntry;
    const participant = () => entry?.ready && !entry.closing && entry.rooms
      .flatMap(({ players }) => players).find(player => player?.id === avatarId);
    const player = participant();
    if (!player) throw new SessionError('match-room-unavailable');
    const self = initialData.avatar;
    if (avatarId === self.id) {
      return Object.freeze({ avatarId, name: player.name, level: player.level, bp: player.point,
        equippedPartIds: Object.freeze([...(self.equippedPartIds ?? [])]) });
    }
    const wait = signal ? AbortSignal.any([entry.controller.signal, signal]) : entry.controller.signal;
    return readFriendData(wait, `avatar:${avatarId}`, async request => {
      if (!participant()) throw new SessionError('match-room-unavailable');
      if (friendAvatars.has(avatarId)) return friendAvatars.get(avatarId);
      const profile = await request(DATA_FRIEND_AVATAR_REQUEST, [avatarId], DATA_FRIEND_AVATAR_REPLY,
        readFriendAvatarReply, value => value.avatarId === avatarId);
      if (!participant()) throw new SessionError('match-room-unavailable');
      friendAvatars.set(avatarId, profile);
      return profile;
    });
  }

  async function readReferencedFriendAvatar(avatarId, references, signal) {
    if (!Number.isInteger(avatarId) || avatarId < 1 || avatarId > 0x7fffffff) throw new SessionError('friend-data-unavailable');
    return readFriendData(signal, `avatar:${avatarId}`, async request => {
      if (!references(avatarId)) throw new SessionError('friend-data-unavailable');
      if (friendAvatars.has(avatarId)) return friendAvatars.get(avatarId);
      const profile = await request(DATA_FRIEND_AVATAR_REQUEST, [avatarId], DATA_FRIEND_AVATAR_REPLY,
        readFriendAvatarReply, value => value.avatarId === avatarId);
      if (!references(avatarId)) throw new SessionError('friend-data-unavailable');
      friendAvatars.set(avatarId, profile);
      return profile;
    });
  }

  function chatBlockAvatarReads(live, scope) {
    return {
      readChatBlockAvatarIds: () => live() ? [...chatBlockAvatars] : [],
      async readChatBlockName(avatarId, { signal } = {}) {
        const wait = signal ? AbortSignal.any([scope, signal]) : scope;
        const seen = id => live() && chatBlockAvatars.has(id);
        // Like Flash's OtherAvatar, a read name survives a scene exit. New Data reads require a current block link.
        const cached = friendAvatars.get(avatarId);
        if (cached && !wait.aborted && seen(avatarId)) return cached.name;
        const references = id => seen(id) && knownFriendRows().some(row => row.avatarId === id && isChatBlockLink(row));
        const { name } = await readReferencedFriendAvatar(avatarId, references, wait);
        return name;
      },
    };
  }

  function isMatchChatBlocked(entry, shown) {
    const speaker = shown.substring(0, shown.indexOf(':'));
    return Array.from(entry.chatBlockNames).some(([avatarId, name]) =>
      name === speaker && chatBlockAvatars.has(avatarId));
  }

  function recordMatchChannelChat(entry, text, welcomeChannel) {
    if (!initialData || matchEntry !== entry || entry.closing) return;
    const channel = ['A', 'B', 'C'][welcomeChannel];
    let welcome = false;
    if (channel) {
      const avatar = initialData.avatar.name.replace('_rename', '');
      const prefix = `${avatar}:****** チャンネル${channel}にログイン [参加人数:`;
      welcome = text.startsWith(prefix) && /^[1-9]\d*\] \*{5}$/.test(text.slice(prefix.length));
    }
    matchChannelChat.push(Object.freeze({ text, welcome }));
    if (matchChannelChat.length > MATCH_CHANNEL_CHAT_MAX_LINES) matchChannelChat.shift();
  }

  function observeMatchChat(entry, reply) {
    let message;
    try {
      message = readMatchChatMessage(reply);
    } catch {
      return; // A malformed chat line cannot change the Match state.
    }
    // MessageLog.setMessageNormal drops blocked speakers before writing either Chat or All.
    const shown = message.text.replace('_rename', '');
    const blocked = message.kind !== 'all' && isMatchChatBlocked(entry, shown);
    if (!blocked) {
      if (message.kind === 'channel') {
        // cs_message_channel always emits channel ID 0. Only a B/C join can send its nonzero ID here.
        recordMatchChannelChat(entry, shown, message.channelId || undefined);
      }
      for (const { listener } of [...entry.chatSubscriptions]) {
        try { listener(message); } catch { /* A view error cannot change the chat socket. */ }
      }
    }
    // ChatCtrl.setDuelChatMessage signals ChatTalk even if MessageLog dropped the line.
    if (message.kind === 'duel') {
      for (const { listener } of [...entry.chatTalkSubscriptions]) {
        try { listener(shown); } catch { /* A view error cannot change the chat socket. */ }
      }
    }
  }

  // ChatCtrl only speaks while its ChatServer is authenticated; ChatTextInput sends any non-empty text.
  function sendMatchChat(entry, command, text, target) {
    if (!entry.ready || entry.closing || matchEntry !== entry) return false;
    if (typeof text !== 'string' || text === '' || !Number.isInteger(target) || target < 0) return false;
    try {
      entry.chatSocket.send(command, [text.slice(0, MATCH_CHAT_MAX_CHARS), target]);
      return true;
    } catch {
      return false;
    }
  }

  function sendMatchChatChannel(entry, command, id) {
    if (!entry.ready || entry.closing || matchEntry !== entry) return false;
    try {
      entry.chatSocket.send(command, [id]);
      return true;
    } catch {
      return false;
    }
  }

  function selectMatchChatChannel(entry, id) {
    if (!Number.isInteger(id) || id < 0 || id >= MATCH_CHAT_CHANNELS) return false;
    entry.chatChannel = id;
    return sendMatchChatChannel(entry, MATCH_CHAT_CHANNEL_IN_REQUEST, id);
  }

  // Game ChatArea clears on entry and on return. The entering game subscribes before it calls enter.
  function clearMatchChatLogs(entry, { announce = true } = {}) {
    if (matchEntry !== entry || entry.closing) return;
    matchChannelChat.length = 0;
    if (!announce) return;
    for (const { listener } of [...entry.chatSubscriptions]) {
      try { listener(Object.freeze({ kind: 'clear' })); } catch { /* A view error cannot change the chat socket. */ }
    }
  }

  // Game ChatArea.init leaves every chat channel and its final returns to channel A (ChatCtrl.currentChannel stays).
  function matchDuelChat(entry, opening) {
    const { opponentPlayerId } = opening;
    const opponentName = opening.opponentName.replace('_rename', '');
    return Object.freeze({
      opponentName,
      enter() {
        const left = sendMatchChatChannel(entry, MATCH_CHAT_CHANNEL_OUT_REQUEST, 0);
        clearMatchChatLogs(entry, { announce: false });
        return left;
      },
      leave() {
        const joined = selectMatchChatChannel(entry, 0);
        clearMatchChatLogs(entry);
        return joined;
      },
      send: (text) => sendMatchChat(entry, MATCH_CHAT_DUEL_REQUEST, text, opponentPlayerId),
      subscribeTalk(listener, { signal } = {}) {
        if (entry.closing || signal?.aborted || typeof listener !== 'function') return () => {};
        return subscribeSessionValue(entry.chatTalkSubscriptions, shown => {
          if (shown.startsWith(`${opponentName}:`)) listener();
        }, signal);
      },
      subscribe(listener, { signal } = {}) {
        if (entry.closing || signal?.aborted || typeof listener !== 'function') return () => {};
        return subscribeSessionValue(entry.chatSubscriptions, listener, signal);
      },
    });
  }

  function sendMatchChatAudience(entry, command, values) {
    if (!entry.ready || entry.closing || matchEntry !== entry) return false;
    try {
      entry.chatSocket.send(command, values);
      return true;
    } catch {
      return false;
    }
  }

  // A spectator's ChatArea also leaves every channel, then joins the room's audience channel; ChatTextInput and the
  // Chat tab switch to WATCH_LOG, so lines go to the other spectators of this room only.
  function matchWatchChat(entry, roomId) {
    return Object.freeze({
      audience: true,
      enter() {
        sendMatchChatChannel(entry, MATCH_CHAT_CHANNEL_OUT_REQUEST, 0);
        clearMatchChatLogs(entry, { announce: false });
        return sendMatchChatAudience(entry, MATCH_CHAT_AUDIENCE_IN_REQUEST, [roomId]);
      },
      leave() {
        sendMatchChatAudience(entry, MATCH_CHAT_AUDIENCE_OUT_REQUEST, []);
        const joined = selectMatchChatChannel(entry, 0);
        clearMatchChatLogs(entry);
        return joined;
      },
      send: (text) => typeof text === 'string' && text !== ''
        && sendMatchChatAudience(entry, MATCH_CHAT_AUDIENCE_REQUEST, [text.slice(0, MATCH_CHAT_MAX_CHARS)]),
      subscribe(listener, { signal } = {}) {
        if (entry.closing || signal?.aborted || typeof listener !== 'function') return () => {};
        return subscribeSessionValue(entry.chatSubscriptions, listener, signal);
      },
    });
  }

  function closeMatchChannel(entry, reason, returnToSelector = false) {
    if (entry.closing) return entry.closing;
    if (returnToSelector && entry.ready) {
      // The small Back resets Chat to channel A before closing the peers.
      try { entry.peers.find(({ service }) => service === 'chat').socket.send(MATCH_CHAT_RESET_REQUEST, [0]); } catch {
        // A lost chat socket does not prevent leaving the channel.
      }
    }
    entry.controller.abort(new SessionError(reason === 'closed' ? 'cancelled' : 'network'));
    for (const subscription of entry.roomSubscriptions) subscription.unsubscribe();
    for (const subscription of entry.chatSubscriptions) subscription.unsubscribe();
    for (const subscription of entry.chatTalkSubscriptions) subscription.unsubscribe();
    entry.closing = Promise.allSettled(entry.peers.map(({ socket }) => socket.close())).then(() => {
      if (matchEntry === entry) matchEntry = undefined;
      entry.resolveClosed(reason);
    });
    return entry.closing;
  }

  async function enterMatchChannel(channelId, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (matchEntry) throw new SessionError('busy');
    const channel = matchChannelRows.find(({ id }) => id === channelId);
    if (!initialData?.avatar || !channel?.available) throw new SessionError('match-unavailable');
    auth.assertOpen();
    const entry = { channel, controller: new AbortController(), peers: [], ready: false,
      rooms: Object.freeze([]), roomSubscriptions: new Set(), roomFriendLookups: new Map(),
      chatSubscriptions: new Set(), chatTalkSubscriptions: new Set(), chatChannel: 0, chatBlockNames: new Map() };
    for (const avatarId of chatBlockAvatars) {
      const name = friendAvatars.get(avatarId)?.name;
      if (name && name !== initialData.avatar.name) entry.chatBlockNames.set(avatarId, name);
    }
    entry.round = createMatchDuelRound(entry);
    const closed = new Promise((resolve) => { entry.resolveClosed = resolve; });
    void closed.then(() => {
      entry.round.resolveDuel(null);
      entry.round.resolveGameOpening(null);
    });
    const cancel = () => { void closeMatchChannel(entry, 'closed'); };
    matchEntry = entry;
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      for (const definition of MATCH_PEERS) {
        const peer = { ...definition, verified: false };
        const notices = { match: MATCH_ACHIEVEMENT_REPLIES, game: GAME_ACHIEVEMENT_REPLIES }[peer.service];
        peer.socket = new SessionSocket(peer.port, (error) => entry.controller.abort(error),
          notices && ((reply) => observeSceneAchievement(reply, notices)));
        entry.peers.push(peer);
        peer.socket.closed.then(() => { void closeMatchChannel(entry, 'network'); });
      }
      const wait = entry.controller.signal;
      const confirmations = await Promise.all(entry.peers.map(async (peer) => {
        const receipt = await confirmMatchPeer(peer, channel.id, playerId, sessionKey, wait, (text, initial) => {
          const shown = text.replace('_rename', '');
          if (!isMatchChatBlocked(entry, shown)) recordMatchChannelChat(entry, shown, initial ? 0 : undefined);
        });
        if (peer.service === 'chat') {
          entry.chatSocket = peer.socket;
          entry.chatSocket.observe([CHAT_BROADCAST_REPLY, CHAT_DUEL_REPLY, CHAT_CHANNEL_REPLY, CHAT_AUDIENCE_REPLY],
            reply => observeMatchChat(entry, reply));
        }
        if (peer.service === 'game') {
          entry.gameSocket = peer.socket;
          entry.gameObserver = observeMatchGame(entry, peer.socket);
        }
        if (peer.service !== 'match') return [peer.service, receipt];
        entry.matchSocket = peer.socket;
        peer.socket.observe([MATCH_ROOM_UPDATE_REPLY, MATCH_ROOM_DELETED_REPLY, MATCH_DUEL_STARTED_REPLY, MATCH_ROOM_FRIENDS_REPLY,
          ...MATCH_QUICK_REPLIES],
          (reply) => observeMatchRooms(entry, reply));
        return [peer.service, await readMatchRoomList(entry, wait)];
      }));
      entry.controller.signal.throwIfAborted();
      for (const { socket } of entry.peers) {
        socket.assertOpen();
        socket.finishStartup();
      }
      // MatchCtrl, DuelCtrl and WatchCtrl only mark a lost connection (no reconnect, no message) unless a duel or a
      // replay is running on it; ChatCtrl keeps BaseCtrl's alert. A kept socket sends nothing and its requests
      // stay pending, as on Flash's closed socket.
      let resolveChatLost;
      entry.chatLost = new Promise((resolve) => { resolveChatLost = resolve; });
      for (const { service, socket } of entry.peers) {
        // A Game drop during a duel aborts it silently (DuelCtrl → abortGame) and the return to the room list then
        // waits for good on Flash's LoadingPanel; a Watch drop during a replay ends it the same silent way
        // (WatchCtrl → abortGame) and GameView goes back to the room list.
        socket.keepOnDrop(() => !entry.closing, service === 'chat' ? () => resolveChatLost() : null);
      }
      entry.ready = true;
      const { match: rooms, chat } = Object.fromEntries(confirmations);
      return Object.freeze({ channel, rooms, chat, closed, chatLost: entry.chatLost,
        get duel() { return entry.round.duel; },
        get gameOpening() { return entry.round.gameOpening; },
        readRooms: () => entry.rooms,
        // Match ChatArea: ChannelComboBox joins a channel and ChatTextInput(CHANNEL_LOG) speaks in it.
        get chatChannel() { return entry.chatChannel; },
        ...chatBlockAvatarReads(() => matchEntry === entry && entry.ready && !entry.closing, entry.controller.signal),
        setChatBlockNames(names) {
          entry.chatBlockNames = new Map(names.filter(([avatarId, name]) =>
            chatBlockAvatars.has(avatarId) && typeof name === 'string' && name !== initialData.avatar.name));
        },
        selectChatChannel: (id) => selectMatchChatChannel(entry, id),
        sendChannelChat: (text) => sendMatchChat(entry, MATCH_CHAT_CHANNEL_REQUEST, text, entry.chatChannel),
        subscribeChat(listener, { signal } = {}) {
          if (entry.closing || signal?.aborted || typeof listener !== 'function') return () => {};
          return subscribeSessionValue(entry.chatSubscriptions, listener, signal);
        },
        subscribeRooms(listener, { signal } = {}) {
          if (entry.closing || signal?.aborted || typeof listener !== 'function') return () => {};
          return subscribeSessionValue(entry.roomSubscriptions, listener, signal);
        },
      });
    } catch (error) {
      await closeMatchChannel(entry, 'network');
      throw error instanceof SessionError ? error : new SessionError('protocol');
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  // DeckEditor.selectIndex wraps between the first and the last deck.
  // AvatarArea.changeClick: DeckEditor.changeCurrentDeck sends cs_update_current_deck_index on the Lobby connection.
  let matchDeckChange = false;
  async function selectMatchDeck(delta, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!initialData || questScene || raidEntry || matchEntry?.closing) throw new SessionError('network');
    if (matchDeckChange || profileRequest || matchEntry?.roomRequest) throw new SessionError('busy');
    if (deckSelectionUncertain) throw new SessionError('deck-select-uncertain');
    const { deckChoices, selectedDeck } = initialData;
    const current = deckChoices?.findIndex(({ index }) => index === selectedDeck?.index) ?? -1;
    if ((delta !== -1 && delta !== 1) || current < 0) throw new SessionError('deck-select-unavailable');
    const requested = deckChoices[(current + delta + deckChoices.length) % deckChoices.length].index;
    matchDeckChange = true;
    try {
      return await withRegistrationChannel(lobby, signal, async (socket, lobbySignal) => {
        const reply = await socket.ask(LOBBY_SELECT_DECK_REQUEST, [requested], [LOBBY_SELECT_DECK_REPLY], {
          signal: lobbySignal, allowOther: true, onSend() { deckSelectionUncertain = true; },
        });
        const index = reply.int();
        reply.done();
        const deck = deckChoices.find((choice) => choice.index === index);
        if (!deck) throw new SessionError('protocol');
        initialData.selectedDeck = Object.freeze({ index, name: deck.name, cards: deck.cards });
        deckSelectionUncertain = false;
        publishAvatar();
        return index;
      });
    } catch (error) {
      if (deckSelectionUncertain) throw new SessionError('deck-select-uncertain');
      throw error;
    } finally {
      matchDeckChange = false;
    }
  }

  async function leaveMatchChannel({ returnToSelector = false } = {}) {
    if (matchEntry) await closeMatchChannel(matchEntry, 'closed', returnToSelector);
  }

  // RaidView#run starts RaidCtrl, RaidChatCtrl, RaidDataCtrl and RaidRankCtrl and waits for all four to be authed.
  // RaidDataServer#do_login then resends every held Profound and closes the list with its finish command.
  let raidEntry;
  function closeRaid(entry, reason) {
    if (entry.closing) return entry.closing;
    entry.controller.abort(new SessionError(reason === 'closed' ? 'cancelled' : 'network'));
    entry.closing = Promise.allSettled(entry.peers.map(({ socket }) => socket.close())).then(() => {
      if (raidEntry === entry) raidEntry = undefined;
      entry.resolveClosed(reason);
    });
    return entry.closing;
  }

  async function enterRaid({ signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (raidEntry || matchEntry) throw new SessionError('busy');
    if (!initialData?.avatar) throw new SessionError('raid-unavailable');
    auth.assertOpen();
    const entry = { controller: new AbortController(), peers: [], ready: false, profounds: new Map(), notices: [],
      rankings: new Map(), listeners: new Set(), duel: null, duelRoute: null, duelRequest: null, duelSession: null, duelCount: 0 };
    const publish = (change) => {
      for (const listener of [...entry.listeners]) {
        try { listener(change); } catch { /* A scene listener cannot break the Raid connection. */ }
      }
    };
    const closed = new Promise((resolve) => { entry.resolveClosed = resolve; });
    const cancel = () => { void closeRaid(entry, 'closed'); };
    raidEntry = entry;
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      for (const definition of RAID_PEERS) {
        const peer = { ...definition, verified: false };
        peer.socket = new SessionSocket(peer.port, (error) => entry.controller.abort(error),
          peer.service === 'data' ? (reply) => observeSceneAchievement(reply, RAID_DATA_ACHIEVEMENT_REPLY_SET) : undefined);
        entry.peers.push(peer);
        // A Raid connection lost while the scene runs is not reported: RaidDataCtrl, RaidChatCtrl and RaidRankCtrl
        // only reconnect the socket (without logging in again), so Flash shows nothing and its requests on that
        // connection go unanswered. RaidCtrl keeps DuelCtrl#getServerDisconnectedHandler, whose abortGame in a boss
        // duel reads DuelCtrl's GameView, never set for Raid: the handler stops on that null and the duel stays as it
        // is. Only a drop during startup ends here.
        peer.socket.closed.then(() => {
          if (entry.ready && !entry.closing) {
            peer.dropped = true;
            return;
          }
          void closeRaid(entry, 'network');
        });
      }
      const wait = entry.controller.signal;
      const dataPeer = entry.peers.find(({ service }) => service === 'data');
      const rankPeer = entry.peers.find(({ service }) => service === 'rank');
      const live = () => raidEntry === entry && entry.ready && !entry.closing;
      // A request on a dropped connection is lost, as it is on Flash's unauthenticated reconnect.
      const sendOn = (peer, command, fields) => {
        if (!live() || peer.dropped) return false;
        peer.socket.send(command, fields);
        return true;
      };
      // ProfoundRanking.getProfoundRanking: one model per Profound, fed by both RaidData and RaidRank.
      const ranking = (profoundId) => {
        if (!entry.rankings.has(profoundId)) {
          // RaidRankCtrl looks the inventory row up when it sends: ProfoundInventory.getProfoundInventoryIdForPrfId.
          const inventoryId = () => entry.profounds.get(profoundId)?.inventoryId ?? 0;
          entry.rankings.set(profoundId, createProfoundRanking({
            requestList(offset, count) {
              sendOn(rankPeer, RAID_RANK_LIST_REQUEST, [inventoryId(), signedByte(offset), signedByte(count)]);
            },
            requestMine() { sendOn(rankPeer, RAID_RANK_INFO_REQUEST, [inventoryId()]); },
          }));
        }
        return entry.rankings.get(profoundId);
      };
      const readMine = (reply) => {
        const rank = readRaidRank(reply);
        if (rank.profoundId !== 0) ranking(rank.profoundId).updateMyRank(rank.rank, rank.point);
        if (entry.ready) publish({ kind: 'rank', profoundId: rank.profoundId });
      };
      rankPeer.socket.observe([RAID_RANK_LIST_REPLY, RAID_RANK_REPLY, RAID_RANK_RESULT_REPLY], (reply) => {
        if (reply.command === RAID_RANK_REPLY) {
          try { readMine(reply); } catch { void closeRaid(entry, 'network'); }
          return;
        }
        if (reply.command === RAID_RANK_RESULT_REPLY) {
          readRaidResultRanking(reply, entry.controller.signal).then((text) => {
            if (entry.ready) publish({ kind: 'result-ranking', text });
          }, () => { void closeRaid(entry, 'network'); });
          return;
        }
        readRaidRankingList(reply, entry.controller.signal).then(({ profoundId, start, rows }) => {
          if (profoundId === 0) return;
          ranking(profoundId).updateData(start, rows);
          publish({ kind: 'ranking', profoundId });
        }, () => { void closeRaid(entry, 'network'); });
      });
      // sc_update_comment is inflated off the socket's turn, so the replies are chained to keep their order.
      const chatPeer = entry.peers.find(({ service }) => service === 'chat');
      let comments = Promise.resolve();
      chatPeer.socket.observe([RAID_CHAT_COMMENT_REPLY], (reply) => {
        const read = readRaidComments(reply, entry.controller.signal);
        comments = comments.then(() => read).then((update) => {
          if (entry.ready) publish({ kind: 'comments', update });
        }, () => { void closeRaid(entry, 'network'); });
      });
      let listed;
      const list = new Promise((resolve, reject) => { listed = { resolve, reject }; });
      const receiveInventory = (reply) => {
        const row = readRaidProfoundInventory(reply);
        // Profound keeps the damage it shows (viewDamage) apart from the damage of the last inventory row.
        const change = profoundResendChange(entry.profounds.get(row.profoundId), row);
        entry.profounds.set(row.profoundId, Object.freeze({ ...row, viewDamage: row.damage,
          closeAtTime: parseRaidTime(row.closeAt), createdAtTime: parseRaidTime(row.createdAt) }));
        if (entry.ready) publish({ kind: 'profound', profoundId: row.profoundId, change });
      };
      // RaidServer: one observer for the whole connection. While a boss duel runs, its Game-shaped replies go to
      // the battle core; the Raid-only ones stay here.
      const raidPeer = entry.peers.find(({ service }) => service === 'raid');
      const raidWire = Object.freeze({ replyForGame: raidReplyForGame, gameForReply: gameReplyForRaid, requestForGame: raidRequestForGame });
      const duelSocket = {
        get closed() { return raidPeer.socket.closed; },
        assertOpen: () => raidPeer.socket.assertOpen(),
        observe(commands, receive) {
          const route = { commands: new Set(commands), receive };
          entry.duelRoute = route;
          return () => { if (entry.duelRoute === route) entry.duelRoute = null; };
        },
        send: (command, fields) => raidPeer.socket.send(command, fields),
      };
      const finishBossDuel = (duel, outcome) => {
        if (entry.duel !== duel) return;
        duel.outcome = outcome;
        // The EXP and level of this duel reach the avatar through the Lobby's update check.
        entry.receivedDuelResult = true;
      };
      const openBossDuel = (start) => {
        const request = entry.duelRequest;
        const session = entry.duelSession;
        entry.duelSession = null;
        if (!request || !session || entry.duel) throw new SessionError('protocol');
        const { level, exp } = initialData.avatar;
        const duel = { profoundId: request.profoundId, turns: request.turns, score: null, buffLimits: [], rage: null, outcome: null };
        const opening = Object.freeze({ roomId: `raid-${request.inventoryId}-${++entry.duelCount}`, rule: start.multi ? 1 : 0,
          stage: session.stage, playerCardIds: session.playerCardIds, opponentCardIds: session.opponentCardIds,
          playerDamage: session.playerDamage, opponentDamage: session.opponentDamage, opponentName: session.opponentName,
          startDialogue: session.startDialogue, deckSize: start.deckSize, playerEventDeckSize: start.playerEventDeckSize,
          opponentEventDeckSize: start.opponentEventDeckSize, distance: start.distance, messages: Object.freeze([]) });
        entry.duel = duel;
        // RaidServer#scErrorNo only alerts: a Raid duel is not left on ERROR_GAME_ABORT as a Match duel is.
        duel.play = observeGameDuel(duelSocket, opening, { signal: entry.controller.signal, wire: raidWire, abortable: false,
          onFinish: (outcome) => finishBossDuel(duel, outcome) });
        duel.receipt = Object.freeze({ profoundId: duel.profoundId, turns: duel.turns, opening, play: duel.play,
          avatarBefore: Number.isInteger(level) && level > 0 && Number.isInteger(exp) && exp >= 0 ? Object.freeze({ level, exp }) : null,
          get score() { return duel.score; },
          get buffLimits() { return duel.buffLimits.slice(); },
          get rage() { return duel.rage; },
          get outcome() { return duel.outcome; },
          // RaidView.exitGame: the duel objects leave and the Raid scene comes back.
          close() {
            if (entry.duel !== duel) return;
            duel.play.dispose();
            entry.duel = null;
            entry.duelRoute = null;
            entry.duelRequest = null;
            // RaidView.exitGame: LobbyCtrl.avatarUpdateCheck reads the avatar's level, EXP, Gem and AP again.
            if (lobby.verified && !profileRequest && !questRequest && !questReturn) sendLobbyRefresh();
          },
        });
        publish({ kind: 'duel', duel: duel.receipt });
      };
      raidPeer.socket.observe(Array.from({ length: 105 }, (_, index) => index + 4), (reply) => {
        try {
          const { command } = reply;
          if (entry.duelRoute?.commands.has(command)) {
            entry.duelRoute.receive(reply);
          } else if (observeSceneAchievement(reply, RAID_ACHIEVEMENT_REPLY_SET)) {
            // Queued for the Lobby.
          } else if (command === RAID_INVENTORY_REPLY) {
            receiveInventory(reply);
          } else if (command === RAID_INVENTORY_FINISH_REPLY) {
            reply.done();
          } else if (command === RAID_ERROR_REPLY) {
            const code = readRaidError(reply);
            // RaidServer.scErrorNo: the alert, and battleStartFailed for the codes of Const.PRF_ERROR_LIST.
            if (!entry.duel) entry.duelRequest = null;
            if (entry.ready) publish({ kind: 'error', code, duel: true });
          } else if (command === RAID_SESSION_REPLY) {
            entry.duelSession = readRaidSession(reply);
          } else if (command === RAID_DUEL_START_REPLY) {
            openBossDuel(readRaidDuelStart(reply));
          } else if (command === RAID_NOTICE_REPLY) {
            entry.notices.push(readRaidNotice(reply));
            if (entry.ready) publish({ kind: 'notice' });
          } else if (command === RAID_SCORE_REPLY) {
            const score = reply.int();
            reply.done();
            if (entry.duel) entry.duel.score = score;
            if (entry.ready) publish({ kind: 'duel-score', score });
          } else if (command === RAID_BUFF_LIMIT_REPLY) {
            const limit = Object.freeze({ buffId: reply.int(), value: reply.int(), turn: reply.int(), limitTime: reply.int() });
            reply.done();
            entry.duel?.buffLimits.push(limit);
            if (entry.ready) publish({ kind: 'duel-buff-limit', limit });
          } else if (command === RAID_RAGE_REPLY) {
            const cards = reply.string(DUEL_MESSAGE_LIMIT, true);
            reply.done();
            // RaidController#boss_on_rage_against_event_handler: the ranked characters' IDs, comma separated.
            const characters = Object.freeze(cards === '' ? [] : cards.split(',').map(Number));
            if (characters.some(id => !Number.isSafeInteger(id) || id < 0)) throw new SessionError('protocol');
            if (entry.duel) entry.duel.rage = characters;
            if (entry.ready) publish({ kind: 'duel-rage', characters });
          } else if (command === RAID_PROFOUND_MESSAGE_REPLY) {
            const text = reply.string(DUEL_MESSAGE_LIMIT, true);
            reply.done();
            if (entry.ready) publish({ kind: 'profound-message', text });
          } else if (command === RAID_FINISHED_DUEL_REPLY) {
            reply.done();
            if (entry.ready) publish({ kind: 'duel-finished' });
          }
        } catch {
          void closeRaid(entry, 'network');
        }
      });
      dataPeer.socket.observe([RAID_DATA_ERROR_REPLY, RAID_DATA_INVENTORY_REPLY, RAID_DATA_INVENTORY_FINISH_REPLY,
        RAID_DATA_NOTICE_REPLY, RAID_DATA_DECK_INDEX_REPLY, RAID_DATA_RANK_REPLY, RAID_DATA_BOSS_HP_REPLY,
        RAID_DATA_BOSS_DAMAGE_REPLY, RAID_DATA_HASH_REPLY], (reply) => {
        try {
          if (reply.command === RAID_DATA_INVENTORY_REPLY) {
            receiveInventory(reply);
          } else if (reply.command === RAID_DATA_ERROR_REPLY) {
            const code = readRaidError(reply);
            if (entry.ready) publish({ kind: 'error', code });
          } else if (reply.command === RAID_DATA_HASH_REPLY) {
            const { profoundId, hash, copyType, defeatReward } = readRaidHash(reply);
            const row = entry.profounds.get(profoundId);
            if (row) entry.profounds.set(profoundId, Object.freeze({ ...row, copyType, defeatReward }));
            if (entry.ready) publish({ kind: 'hash', profoundId, hash });
          } else if (reply.command === RAID_DATA_INVENTORY_FINISH_REPLY) {
            reply.done();
            listed.resolve();
            // RaiddataServer.scResendProfoundInventoryFinish: Profound.isLoaded.
            if (entry.ready) publish({ kind: 'inventory-finish' });
          } else if (reply.command === RAID_DATA_NOTICE_REPLY) {
            entry.notices.push(readRaidNotice(reply));
            if (entry.ready) publish({ kind: 'notice' });
          } else if (reply.command === RAID_DATA_RANK_REPLY) {
            readMine(reply);
          } else if (reply.command === RAID_DATA_BOSS_HP_REPLY) {
            const { profoundId, damage } = readRaidBossHp(reply);
            const row = entry.profounds.get(profoundId);
            // RaidDataCtrl.setUpdateBossHP keeps this as nowDamage; the shown HP follows the damage rows instead.
            if (row) entry.profounds.set(profoundId, Object.freeze({ ...row, damage }));
          } else if (reply.command === RAID_DATA_BOSS_DAMAGE_REPLY) {
            // ProfoundDamageManager shows a row later, so the shown damage waits for showBossHit.
            const hit = readRaidBossDamage(reply);
            if (entry.ready && entry.profounds.has(hit.profoundId)) publish({ kind: 'boss-damage', profoundId: hit.profoundId, hit });
          } else if (reply.command === RAID_DATA_DECK_INDEX_REPLY) {
            const index = reply.int();
            reply.done();
            entry.deckChange?.resolve(index);
          }
        } catch {
          listed.reject(new SessionError('protocol'));
          void closeRaid(entry, 'network');
        }
      });
      await Promise.all([
        ...entry.peers.map((peer) => confirmChannel(peer, playerId, sessionKey, wait)),
        bounded(list, wait),
      ]);
      wait.throwIfAborted();
      for (const { socket } of entry.peers) {
        socket.assertOpen();
        socket.finishStartup();
      }
      entry.ready = true;
      return Object.freeze({
        closed,
        ...chatBlockAvatarReads(live, wait),
        readProfounds: () => Object.freeze([...entry.profounds.values()]),
        // RaidDataCtrl.addNotice reads each sc_add_notice body once.
        takeNotices: () => entry.notices.splice(0),
        readRank: (profoundId) => entry.rankings.get(profoundId)?.peek(),
        // The detail panel reads pages and its own rank through this model; reading asks RaidRank as Flash does.
        ranking,
        // RaidDataCtrl.updateMyRank: cs_request_rank_info takes the inventory row, the reply names the Profound.
        requestRank(inventoryId) {
          sendOn(dataPeer, RAID_DATA_RANK_INFO_REQUEST, [inventoryId]);
        },
        // RaidDataCtrl.updateBossHP: the server answers with sc_update_boss_hp only when its damage differs.
        requestBossHp(profoundId) {
          const row = entry.profounds.get(profoundId);
          if (row) sendOn(dataPeer, RAID_DATA_UPDATE_BOSS_HP_REQUEST, [profoundId, row.damage]);
        },
        // ProfoundDamageThread, as a row starts: RaidDataCtrl.updateBossState moves an unknown vortex to battle, then
        // a damage row adds to the shown damage and a repair row takes it back.
        showBossHit(hit) {
          const row = entry.profounds.get(hit.profoundId);
          if (!row || !live()) return;
          const update = hit.stateUpdate && profoundResendChange(row, { ...row, state: hit.state }) === 'update';
          const viewDamage = row.viewDamage + (hit.repair ? -hit.damage : hit.damage);
          entry.profounds.set(hit.profoundId, Object.freeze({ ...row, viewDamage, state: update ? hit.state : row.state }));
          if (update) publish({ kind: 'profound', profoundId: hit.profoundId, change: 'update' });
          publish({ kind: 'boss-hp', profoundId: hit.profoundId });
        },
        // RaidChatCtrl.setCommentHandler and requestComment.
        setComment(profoundId, comment, lastId) { sendOn(chatPeer, RAID_CHAT_SET_COMMENT_REQUEST, [profoundId, comment, lastId]); },
        requestComment(profoundId, lastId) { sendOn(chatPeer, RAID_CHAT_COMMENT_REQUEST, [profoundId, lastId]); },
        // RaidDataCtrl.giveUpProfound sends the inventory row of the Profound.
        giveUp(profoundId) {
          const row = entry.profounds.get(profoundId);
          sendOn(dataPeer, RAID_DATA_GIVE_UP_REQUEST, [row?.inventoryId ?? 0]);
        },
        // RaidCtrl.bossDuelStart: cs_boss_duel_start takes the inventory row, the chosen turn count and its AP.
        startBossDuel(profoundId, turns, useAp) {
          const row = entry.profounds.get(profoundId);
          if (!row || !live() || entry.duel || entry.duelRequest) return false;
          if (raidPeer.dropped) return false;
          entry.duelRequest = { profoundId, inventoryId: row.inventoryId, turns };
          raidPeer.socket.send(RAID_BOSS_DUEL_START_REQUEST, [row.inventoryId, turns, useAp]);
          return true;
        },
        requestNotice() { sendOn(dataPeer, RAID_DATA_NOTICE_REQUEST, []); },
        // ProfoundNotice.setNotice asks RaidRank for the final ranking of a ranking notice.
        requestResultRanking(profoundId) { sendOn(rankPeer, RAID_RANK_RESULT_REQUEST, [profoundId]); },
        // RaidDataCtrl.updateProfoundInventory: the Profounds named by the notices, joined as Array.toString does.
        updateInventory(profoundIds) { sendOn(dataPeer, RAID_DATA_UPDATE_INVENTORY_REQUEST, [profoundIds.join(',')]); },
        // RaidDataCtrl.checkVanishProfound sends the inventory row of the Profound.
        checkVanish(profoundId) {
          sendOn(dataPeer, RAID_DATA_CHECK_VANISH_REQUEST, [entry.profounds.get(profoundId)?.inventoryId ?? 0]);
        },
        // ProfoundNoticePanel.checkInfo: LobbyCtrl.profoundNoticeClear drops the shown notices on the Lobby connection.
        clearProfoundNotices(count) {
          try {
            auth.assertOpen();
            if (lobby.verified) lobby.socket.send(LOBBY_PROFOUND_NOTICE_CLEAR, [count]);
          } catch { /* The Lobby connection reports its own loss. */ }
        },
        checkReward() { sendOn(dataPeer, RAID_DATA_CHECK_REWARD_REQUEST, []); },
        getProfound(hash) { sendOn(dataPeer, RAID_DATA_GET_PROFOUND_REQUEST, [hash]); },
        requestHash(profoundId) { sendOn(dataPeer, RAID_DATA_HASH_REQUEST, [profoundId]); },
        changeConfig(profoundId, copyType, defeatReward) {
          sendOn(dataPeer, RAID_DATA_CHANGE_CONFIG_REQUEST, [profoundId, copyType, signedByte(defeatReward ? 1 : 0)]);
        },
                subscribe(listener, { signal: scope } = {}) {
          if (scope?.aborted || typeof listener !== 'function') return () => {};
          const stop = () => { entry.listeners.delete(listener); };
          entry.listeners.add(listener);
          scope?.addEventListener('abort', stop, { once: true });
          return stop;
        },
        selectDeck: (delta, options) => selectRaidDeck(entry, dataPeer.socket, delta, options?.signal),
        leave: () => closeRaid(entry, 'closed'),
      });
    } catch (error) {
      await closeRaid(entry, error?.kind === 'cancelled' ? 'closed' : 'network');
      throw error instanceof SessionError ? error : new SessionError('network');
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  // RaiddataServer.setDeckEditorEvent: the Raid deck arrows write the current deck through RaidData, which echoes the index.
  async function selectRaidDeck(entry, socket, delta, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (raidEntry !== entry || !entry.ready || entry.closing) throw new SessionError('network');
    if (entry.deckChange) throw new SessionError('busy');
    // RaidData dropped: the request would go to Flash's unauthenticated reconnect, so nothing changes.
    if (entry.peers.find(({ service }) => service === 'data')?.dropped) throw new SessionError('cancelled');
    const { deckChoices, selectedDeck } = initialData;
    const current = deckChoices?.findIndex(({ index }) => index === selectedDeck?.index) ?? -1;
    if ((delta !== -1 && delta !== 1) || current < 0) throw new SessionError('deck-select-unavailable');
    const requested = deckChoices[(current + delta + deckChoices.length) % deckChoices.length].index;
    const change = entry.deckChange = {};
    const echoed = new Promise((resolve) => { change.resolve = resolve; });
    try {
      socket.send(RAID_DATA_DECK_INDEX_REQUEST, [requested]);
      const index = await bounded(echoed, entry.controller.signal);
      const deck = deckChoices.find((choice) => choice.index === index);
      if (!deck) throw new SessionError('protocol');
      initialData.selectedDeck = Object.freeze({ index, name: deck.name, cards: deck.cards });
      publishAvatar();
      return index;
    } catch (error) {
      // The write may have landed: the scene cannot keep showing a deck the server no longer uses.
      await closeRaid(entry, 'network');
      throw error instanceof SessionError ? error : new SessionError('network');
    } finally {
      entry.deckChange = undefined;
    }
  }

  function maintainRaid() {
    const entry = raidEntry;
    if (!entry?.ready || entry.closing || entry.heartbeat) return;
    // A dropped connection has no KeepAlive (its unauthenticated Flash reconnect is never answered either).
    entry.heartbeat = Promise.all(entry.peers.filter(({ dropped }) => !dropped).map(({ socket, pong }) => socket.ask(3, [], [pong], {
      signal: entry.controller.signal, allowOther: true,
    }))).then((replies) => {
      for (const reply of replies) reply.done();
    }).catch(() => {
      // A connection that drops while it is asked goes the dropped way above.
      if (!entry.peers.some(({ dropped }) => dropped)) void closeRaid(entry, 'network');
    }).finally(() => { entry.heartbeat = undefined; });
  }

  function maintainMatchChannel() {
    const entry = matchEntry;
    if (!entry?.ready || entry.closing || entry.heartbeat || entry.roomRequest || entry.rewardFence) return;
    // A late Game Pong cannot be attributed following an incomplete item fence.
    const peers = entry.rewardFenceUncertain ? entry.peers.filter(({ service }) => service !== 'game') : entry.peers;
    entry.heartbeat = Promise.all(peers.map(({ socket, pong }) => socket.ask(3, [], [pong], {
      signal: entry.controller.signal, allowOther: true,
    }))).then((replies) => {
      for (const reply of replies) reply.done();
    }).catch(() => closeMatchChannel(entry, 'network')).finally(() => { entry.heartbeat = undefined; });
  }

  function readFriendData(signal, key, work) {
    const wait = dataReadLifetime.signal;
    const uncertain = key === 'search' ? 'friend-search-uncertain' : 'friend-data-uncertain';
    return queueDataRead(async () => {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData?.avatar || !data.verified) throw new SessionError('friend-data-unavailable');
      if (profileRequest?.channel === data) throw new SessionError('busy');
      if (uncertainFriendReads.has(key)) throw new SessionError(uncertain);
      const heartbeat = data.heartbeat;
      if (heartbeat) (await bounded(heartbeat, wait)).done();
      if (signal?.aborted) throw new SessionError('cancelled');
      wait.throwIfAborted();
      auth.assertOpen();
      async function request(command, fields, replyCommand, decode, matches) {
        for (;;) {
          if (signal?.aborted) throw new SessionError('cancelled');
          const revision = friendRevision;
          let dispatched = false;
          let value;
          try {
            value = await requestFriendReply(data.socket, wait, command, fields, replyCommand, decode, matches,
              () => { dispatched = true; });
          } catch (error) {
            if (!dispatched || wait.aborted) throw error;
            uncertainFriendReads.add(key);
            throw new SessionError(uncertain);
          }
          if (revision === friendRevision || replyCommand === DATA_FRIEND_AVATAR_REPLY) return value;
          // A Lobby receipt changed the relationship while this Data read was in flight.
        }
      }
      const result = await work(request);
      if (signal?.aborted) throw new SessionError('cancelled');
      wait.throwIfAborted();
      return result;
    });
  }

  async function readLibraryCatalog({ signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!initialData?.avatar || !data.verified) throw new SessionError('library-story-unavailable');
    const lifetime = dataReadLifetime.signal;
    if (!libraryCatalog) {
      libraryCatalog = loadLibraryCatalog(AbortSignal.any([lifetime, AbortSignal.timeout(TIMEOUT)])).catch(() => {
        libraryCatalog = undefined;
        lifetime.throwIfAborted();
        throw new SessionError('library-story-unavailable');
      });
    }
    const catalog = await bounded(libraryCatalog, signal);
    lifetime.throwIfAborted();
    return catalog;
  }

  async function readLibraryStory(storyId, { signal } = {}) {
    if (!Number.isInteger(storyId) || storyId < 1 || storyId > 0x7fffffff) {
      throw new SessionError('library-story-unavailable');
    }
    const catalog = await readLibraryCatalog({ signal });
    if (signal?.aborted) throw new SessionError('cancelled');
    const available = () => availableLibraryStory(catalog, initialData, storyId);
    const story = available();
    if (!story) throw new SessionError('library-story-unavailable');
    const lifetime = dataReadLifetime.signal;
    let entry = libraryStories.get(storyId);
    if (entry) entry.readers++;
    else {
      entry = { readers: 1 };
      libraryStories.set(storyId, entry);
      let dispatched = false;
      entry.task = queueDataRead(async () => {
        if (data.heartbeat) (await bounded(data.heartbeat, lifetime)).done();
        lifetime.throwIfAborted();
        if (!entry.readers) throw new SessionError('cancelled');
        if (!available()) throw new SessionError('library-story-unavailable');
        if (profileRequest?.channel === data) throw new SessionError('busy');
        auth.assertOpen();
        return requestLibraryStory(data.socket, story, lifetime, () => { dispatched = true; });
      }).catch(error => {
        if (!dispatched) libraryStories.delete(storyId);
        lifetime.throwIfAborted();
        // A late reply for a timed out story must not bind to a retry of the same ID.
        if (dispatched) throw new SessionError('library-story-uncertain');
        throw error;
      });
    }
    try {
      // The Data transaction owns its deadline. The view can detach while it is queued or in flight.
      const content = await bounded(entry.task, signal, null);
      lifetime.throwIfAborted();
      if (!available()) throw new SessionError('library-story-unavailable');
      return content;
    } finally {
      entry.readers--;
    }
  }

  function ownsLibraryCharacterControl(catalog, characterId) {
    const { deckCollection, deckChoices } = initialData;
    if (!deckCollection) return false;
    const decks = deckChoices?.length ? deckChoices : [deckCollection.deck];
    const owned = new Set([...deckCollection.binder, ...decks.flatMap(deck => deck?.cards ?? [])].map(card => card.cardId));
    if (catalog.reborn.some(row => row.id === characterId)) {
      return catalog.cards.some(card => card.kind === 8 && card.characterId === characterId && owned.has(card.id));
    }
    if (!catalog.characters.some(row => row.id === characterId)) return false;
    // Flash displays the favorite control only when the first owned card in this row is a normal character.
    const first = catalog.cards.find(card => owned.has(card.id) && ((card.kind === 0 && card.characterId === characterId)
      || (card.kind === 13 && card.parentId === characterId)));
    return first?.kind === 0;
  }

  async function setLibraryFavoriteCharacter(characterId, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    const avatar = initialData?.avatar;
    if (!validQuestCardId(characterId) || !lobby.verified || !Number.isInteger(avatar?.favoriteCharaId)) {
      throw new SessionError('library-favorite-unavailable');
    }
    if (libraryFavoriteState === 'uncertain') throw new SessionError('library-favorite-uncertain');
    const catalog = await readLibraryCatalog({ signal });
    if (signal?.aborted) throw new SessionError('cancelled');
    if (libraryFavoriteState === 'uncertain') throw new SessionError('library-favorite-uncertain');
    if (libraryFavoriteState === 'pending' || profileRequest || questRequest || questReturn || questScene || adventure) {
      throw new SessionError('busy');
    }
    if (initialData?.avatar !== avatar || avatar.favoriteCharaId === characterId || !ownsLibraryCharacterControl(catalog, characterId)) {
      throw new SessionError('library-favorite-unavailable');
    }
    auth.assertOpen();
    let dispatched = false;
    libraryFavoriteState = 'pending';
    try {
      return await withRegistrationChannel(lobby, undefined, async (socket, requestSignal) => {
        if (signal?.aborted) throw new SessionError('cancelled');
        if (!ownsLibraryCharacterControl(catalog, characterId)) throw new SessionError('library-favorite-unavailable');
        const reply = await socket.ask(LOBBY_LIBRARY_FAVORITE_REQUEST, [characterId], [LOBBY_LIBRARY_FAVORITE_REPLY], {
          signal: requestSignal, allowOther: true, onSend() { dispatched = true; },
        });
        const favoriteCharaId = reply.int();
        reply.done();
        requestSignal.throwIfAborted();
        if (favoriteCharaId !== characterId || initialData?.avatar !== avatar) throw new SessionError('protocol');
        avatar.favoriteCharaId = favoriteCharaId;
        libraryFavoriteState = 'idle';
        publishAvatar();
        return Object.freeze({ favoriteCharaId });
      });
    } catch (error) {
      libraryFavoriteState = dispatched ? 'uncertain' : 'idle';
      throw dispatched ? new SessionError('library-favorite-uncertain') : error;
    }
  }

  async function setLibraryResultPortrait(characterId, imageNo, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    const avatar = initialData?.avatar;
    const current = libraryResultPortraits?.[characterId];
    if (!avatar || !lobby.verified || !validQuestCardId(characterId) || (imageNo !== 0 && imageNo !== 1)
        || (current !== 0 && current !== 1) || current === imageNo) {
      throw new SessionError('library-result-portrait-unavailable');
    }
    if (libraryResultPortraitState === 'uncertain') throw new SessionError('library-result-portrait-uncertain');
    const catalog = await readLibraryCatalog({ signal });
    if (signal?.aborted) throw new SessionError('cancelled');
    if (libraryResultPortraitState === 'uncertain') throw new SessionError('library-result-portrait-uncertain');
    if (libraryResultPortraitState === 'pending' || profileRequest || questRequest || questReturn || questScene || adventure) {
      throw new SessionError('busy');
    }
    const portraitRows = () => [...avatarItems.values()].filter(row =>
      LIBRARY_RESULT_PORTRAIT_CHARACTERS.get(row.itemId) === characterId);
    const rows = portraitRows();
    const stillCurrent = () => initialData?.avatar === avatar && libraryResultPortraits?.[characterId] === current
      && rows.length === portraitRows().length && rows.every(row => avatarItems.get(row.inventoryId) === row);
    if (!rows.length || !stillCurrent() || !ownsLibraryCharacterControl(catalog, characterId)) {
      throw new SessionError('library-result-portrait-unavailable');
    }
    auth.assertOpen();
    libraryResultPortraitState = 'pending';
    let dispatched = false;
    let fenced = false;
    try {
      return await withRegistrationChannel(lobby, undefined, async (socket, requestSignal) => {
        if (signal?.aborted) throw new SessionError('cancelled');
        // An earlier untagged Lobby Pong cannot prove this portrait command was processed.
        if (lobbyAchievementFenceUncertain || unresolvedLobbyPongs.has(socket)) {
          throw new SessionError('library-result-portrait-uncertain');
        }
        if (!stillCurrent() || !ownsLibraryCharacterControl(catalog, characterId)) {
          throw new SessionError('library-result-portrait-unavailable');
        }
        let rejected = false;
        const unsubscribe = socket.observe([LOBBY_ERROR_REPLY], () => { if (dispatched) rejected = true; }, (reply) => {
          if (!friendWrite?.dispatched) return true;
          try {
            const event = readFriendWriteReply(reply, LOBBY_ERROR_REPLY);
            return !friendWrite.definition.errors.includes(event?.friendCode);
          } catch {
            return true;
          }
        });
        try {
          socket.send(LOBBY_LIBRARY_RESULT_PORTRAIT_REQUEST, [characterId, imageNo]);
          dispatched = true;
          // CS44 has no reply. Its synchronous stock write precedes this same-peer Pong.
          await finishLobbyObservation(socket, requestSignal);
          fenced = true;
          requestSignal.throwIfAborted();
          if (rejected || !stillCurrent()) throw new SessionError('protocol');
          for (const row of rows) avatarItems.set(row.inventoryId, Object.freeze({ ...row, state: imageNo }));
          libraryResultPortraitState = 'idle';
          publishAvatarItems();
          return Object.freeze({ characterId, imageNo });
        } finally {
          unsubscribe();
        }
      });
    } catch (error) {
      const uncertain = dispatched || error.kind === 'library-result-portrait-uncertain';
      if (dispatched && !fenced) lobbyAchievementFenceUncertain = true;
      libraryResultPortraitState = uncertain ? 'uncertain' : 'idle';
      throw uncertain ? new SessionError('library-result-portrait-uncertain') : error;
    }
  }

  function isChatBlockLink({ status }) {
    return status === 3 || status === 4;
  }

  function referencesFriendAvatar(avatarId) {
    if (friendSearchRows.some(row => row.avatarId === avatarId)) return true;
    return knownFriendRows().some(row => row.avatarId === avatarId && row.status !== 4 && row.status !== 5);
  }

  function ownsFriendRow(row) {
    if (!row || row.playerId === playerId || !Number.isInteger(row.avatarId) || row.avatarId < 1) return false;
    const matches = (known) => known.playerId === row.playerId && known.avatarId === row.avatarId && known.status === row.status;
    if (row.status === 7) {
      return performance.now() - friendSearchReceivedAt <= FRIEND_PAGE_CACHE_MS && friendSearchRows.some(matches)
        && !knownFriendRows().some(known => known.playerId === row.playerId);
    }
    const changed = friendChangedRows.get(row.playerId);
    if (changed) return performance.now() - changed.receivedAt <= FRIEND_PAGE_CACHE_MS && matches(changed.row);
    return [...friendPages.keys()].some(key => cachedFriendPage(key)?.rows.some(matches));
  }

  function recordFriendWrite(event) {
    const ongoing = friendWrite;
    if (!ongoing?.dispatched) return;
    const { action, definition, playerId, avatarId, complete } = ongoing;
    if (event.friendCode !== undefined) {
      if (definition.errors.includes(event.friendCode)) {
        friendWrite = undefined;
        complete({ friendCode: event.friendCode });
      }
      return;
    }
    if (event.command !== definition.reply || event.playerId !== playerId) return;
    friendWrite = undefined;
    const before = hasIncomingLobbyFriendRequest();
    const result = Object.freeze({ action, playerId, avatarId, status: definition.status });
    friendRevision += 1;
    for (const entry of friendPages.values()) {
      const { page } = entry;
      const rows = page.rows.filter(row => row.playerId !== playerId);
      if (rows.length !== page.rows.length) entry.page = Object.freeze({ ...page, rows: Object.freeze(rows) });
    }
    if (definition.status === null) friendChangedRows.delete(playerId);
    else friendChangedRows.set(playerId, { row: result, receivedAt: performance.now() });
    friendSearchRows = Object.freeze(friendSearchRows.filter(row => row.playerId !== playerId));
    friendOrder.write(result);
    if (definition.status === 3) chatBlockAvatars.add(avatarId);
    if (definition.status === null) chatBlockAvatars.delete(avatarId);
    complete(result);
    publishFriendRequests(before);
    publishFriendChange(friendChangeSubscriptions, result);
  }

  async function changeLobbyFriend(action, row, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (friendWrite?.uncertain) throw new SessionError('friend-write-uncertain');
    if (profileRequest || friendWrite || questRequest || questReturn || questScene || adventure) throw new SessionError('busy');
    const definition = Object.hasOwn(FRIEND_WRITES, action) ? FRIEND_WRITES[action] : null;
    if (!initialData?.avatar || !lobby.verified || !definition?.from.includes(row?.status) || !ownsFriendRow(row)) {
      throw new SessionError('friend-write-unavailable');
    }
    auth.assertOpen();
    const proof = { playerId: row.playerId, avatarId: row.avatarId, status: row.status };
    const operation = { kind: 'friend-write', action, definition, ...proof, dispatched: false };
    friendWrite = operation;
    let result;
    try {
      result = await withRegistrationChannel(lobby, undefined, async (socket, requestSignal) => {
        if (signal?.aborted) throw new SessionError('cancelled');
        if (!ownsFriendRow(proof)) throw new SessionError('friend-write-unavailable');
        const receive = new Promise(resolve => { operation.complete = resolve; });
        socket.send(definition.request, [operation.playerId]);
        operation.dispatched = true;
        return await bounded(receive, requestSignal);
      }, operation);
    } catch (error) {
      if (!operation.dispatched || !initialData || friendWrite !== operation) throw error;
      operation.uncertain = true;
      friendRevision += 1;
      throw new SessionError('friend-write-uncertain');
    } finally {
      if (friendWrite === operation && !operation.uncertain) friendWrite = undefined;
    }
    if (signal?.aborted) throw new SessionError('cancelled');
    if (result.friendCode !== undefined) {
      const error = new SessionError('friend-write-rejected', result.friendCode);
      error.friendCode = result.friendCode;
      throw error;
    }
    return result;
  }

  function hasCharacterInventory(inventoryId) {
    const { deckCollection, deckChoices, selectedDeck } = initialData ?? {};
    return confirmedQuestAwards.has(inventoryId) || consumedLobbyCharacters.has(inventoryId)
      || deckCollection?.binder.some(card => card.inventoryId === inventoryId)
      || deckCollection?.deck.cards.some(card => card.inventoryId === inventoryId)
      || selectedDeck?.cards.some(card => card.inventoryId === inventoryId)
      || deckChoices?.some(({ cards }) => cards.some(card => card.inventoryId === inventoryId));
  }

  function recordLobbyEvent(event) {
    if (event.kind === 'slot-card' && event.slotKind === LOBBY_WEAPON_SLOT
        && consumedLobbyWeaponMaterials.has(event.inventoryId)) return;
    if (event.kind === 'coin-consumed') {
      if (initialData?.avatar) recordLobbyCoinConsumption(event.inventoryIds);
      return;
    }
    if (initialData?.avatar && lobbyCommerce?.dispatched) receiveLobbyCommerceGrant(lobbyCommerce, event);
    if (event.kind.startsWith('part-')) {
      recordAvatarPartEvent(event);
      return;
    }
    if (!initialData?.avatar) return;
    if (event.kind === 'friend-write') {
      recordFriendWrite(event);
      return;
    }
    if (event.kind === 'selectable-notices') {
      lobbyNoticeRows = event.rows;
      // Each check resends the whole body, which only grows by appended rows: publish the rows beyond those queued.
      for (const row of event.rows.slice(publishedNoticeRows)) {
        for (const entry of row.entries) {
          const receipt = Object.freeze({ kind: 'lobby-notice', achievementId: 0, ...entry, noticeType: row.type });
          noticeRowReceipts.add(receipt);
          publishLobbyEvent(receipt);
        }
      }
      publishedNoticeRows = Math.max(publishedNoticeRows, event.rows.length);
      selectableLobbyNoticeIds = event.achievementIds;
      for (const { offer, state } of selectableLobbyAchievements.values()) {
        if (state === 'available' && !selectableLobbyNoticeIds.includes(offer.achievementId)) {
          invalidateLobbyReward(offer);
        }
      }
      for (const achievementId of selectableLobbyNoticeIds) {
        if (achievementId === null || selectableLobbyAchievements.has(achievementId)) continue;
        const offer = Object.freeze({ kind: 'selectable-achievement', achievementId });
        selectableLobbyAchievements.set(achievementId, { offer, state: 'available' });
        publishLobbyEvent(offer);
      }
      return;
    }
    if (event.kind === 'item') {
      try {
        if (!rememberItemGrant(event)) return;
      } catch {
        replaceAvatarItems(null);
        if (questScene?.state === 'open') publishQuestScene(questScene);
        return;
      }
      if (questScene?.state === 'open') publishQuestScene(questScene);
    } else if (event.kind === 'item-used') {
      const item = removeAvatarItem(event.inventoryId);
      if (item && lobbyItemUse?.dispatched && lobbyItemUse.item === item) {
        if (lobbyItemUse.scene) lobbyItemUse.consumed = item;
        else lobbyItemUse.confirm(item);
      }
      if (item && questScene?.state === 'open') publishQuestScene(questScene);
      return;
    } else if (event.kind === 'card') {
      const { inventoryId, cardId } = event;
      const { deckCollection } = initialData;
      if (hasCharacterInventory(inventoryId)) return;
      if (selectableLobbyClaim?.dispatched && selectableLobbyClaim.grants && selectableLobbyClaim.treasureType === 1
          && selectableLobbyClaim.cardId === cardId) {
        selectableLobbyClaim.grants.set(inventoryId, Object.freeze({ inventoryId, cardId }));
        return;
      }
      if (uncertainSelectableCardId === cardId) return;
      if (deckCollection) {
        const card = Object.freeze({ inventoryId, cardId });
        const binder = Object.freeze([...deckCollection.binder, card]);
        initialData.deckCollection = Object.freeze({ ...deckCollection, binder });
        publishAvatar();
      }
    } else if (event.kind === 'slot-card') {
      if (!rememberLobbySlotGrant(event)) return;
      const claim = selectableLobbyClaim;
      if (claim?.dispatched && claim.grants && claim.treasureType === 2 && claim.cardId === event.cardId) {
        claim.grants.set(event.inventoryId, Object.freeze({ inventoryId: event.inventoryId, cardId: event.cardId }));
      }
    }
    if (event.kind === 'deck-created') {
      // DeckEditor#createDeckSuccess appends the new deck. Deck books (#85–#87) always send an empty card set.
      const decks = initialData.deckChoices;
      if (!Array.isArray(decks) || event.cardSet) return;
      const deck = { index: decks.length + 1, name: event.name, status: event.status, cards: Object.freeze([]), cost: event.cost };
      initialData.deckChoices = Object.freeze([...decks, Object.freeze(deck)]);
      publishAvatar();
    }
    publishLobbyEvent(Object.freeze(event));
  }

  function lobbyRewardEntry(receipt) {
    if (receipt?.kind !== 'selectable-achievement') return null;
    const entry = selectableLobbyAchievements.get(receipt.achievementId);
    return entry?.offer === receipt ? entry : null;
  }

  function isSolePendingLobbyReward(achievementId) {
    // Stock CS51 clears every selectable notice, including choices omitted from the request.
    return selectableLobbyNoticeIds.length === 1 && selectableLobbyNoticeIds[0] === achievementId;
  }

  function invalidateLobbyReward(receipt) {
    const entry = lobbyRewardEntry(receipt);
    if (entry) entry.state = 'unavailable';
    pendingLobbyAchievements.delete(receipt);
  }

  function canUseLobbyAvatarItem(inventoryId) {
    const item = avatarItems.get(inventoryId);
    return Boolean(initialData?.avatar && lobby.verified && avatarItemStatus === 'ready' && item?.state === 0
      && LOBBY_BASIS_ITEM_IDS.has(item.itemId) && !uncertainLobbyItemUses.has(inventoryId));
  }

  async function useLobbyAvatarItem(inventoryId, { signal } = {}, scene) {
    if (signal?.aborted) throw new SessionError('cancelled');
    const draw = lobbyCommerce?.dispatched && !lobbyCommerce.shop && profileRequest?.owner === lobbyCommerce
      ? lobbyCommerce : null;
    if ((profileRequest && !draw) || lobbyItemUse || questRequest || questReturn || adventure
        || (scene ? questScene !== scene : questScene)) {
      throw new SessionError('busy');
    }
    if (uncertainLobbyItemUses.has(inventoryId)) throw new SessionError('lobby-item-uncertain');
    if (!canUseLobbyAvatarItem(inventoryId)) throw new SessionError('lobby-item-unavailable');
    auth.assertOpen();
    const attempt = { item: avatarItems.get(inventoryId), draw, scene, dispatched: false };
    lobbyItemUse = attempt;
    const use = async (socket, requestSignal) => {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (avatarItems.get(inventoryId) !== attempt.item || !canUseLobbyAvatarItem(inventoryId)) {
        throw new SessionError('lobby-item-unavailable');
      }
      const confirmation = new Promise(resolve => { attempt.confirm = resolve; });
      socket.send(LOBBY_USE_ITEM_REQUEST, [inventoryId]);
      attempt.dispatched = true;
      const { energy, energyMax } = initialData.avatar;
      if (scene) {
        // WindowItemListPanel sends BASIS items to Lobby while the Quest scene still owns its AP.
        ownQuestEnergy(scene);
        if (!sendLobbyRefresh()) throw new SessionError('network');
        attempt.apProbe = { energy, energyMax, earlierRefreshes: ordinaryRefreshBacklog };
      } else if (LOBBY_AP_ITEM_IDS.has(attempt.item.itemId) && Number.isSafeInteger(energyMax) && energyMax > 0
        && energy === energyMax && sendLobbyRefresh()) {
        // Ruby silently refuses a full-AP potion. The ordered post-use refresh must finish before accepting silence.
        attempt.apProbe = { energyMax, earlierRefreshes: ordinaryRefreshBacklog };
      } else if (LOBBY_REFUSED_ITEM_IDS.has(attempt.item.itemId) && sendLobbyRefresh()) {
        attempt.refusalProbe = { earlierRefreshes: ordinaryRefreshBacklog };
      }
      // Leave the authoritative receipt attached to the session after view cancellation.
      const item = await bounded(confirmation, requestSignal);
      if (item === null) throw new SessionError('lobby-item-full-ap');
      if (item === false) throw new SessionError('lobby-item-refused');
      if (!item) throw new SessionError('lobby-item-uncertain');
      return Object.freeze({ inventoryId, itemId: item.itemId });
    };
    try {
      if (!draw) return await withRegistrationChannel(lobby, undefined, use);
      // CS18 has its own physical SC28 identity and does not install another socket observer.
      const controller = new AbortController();
      const task = use(lobby.socket, controller.signal);
      attempt.request = { channel: lobby, controller, task };
      return await task;
    } catch (error) {
      if (!attempt.dispatched || error.kind === 'lobby-item-full-ap' || error.kind === 'lobby-item-refused') throw error;
      if (scene) scene.energyRefreshDue = true;
      if (initialData && !removedAvatarItems.has(inventoryId)) {
        uncertainLobbyItemUses.add(inventoryId);
        publishAvatarItems();
      }
      throw new SessionError('lobby-item-uncertain');
    } finally {
      if (attempt.request && profileRequest === attempt.request) profileRequest = null;
      lobbyItemUse = null;
    }
  }

  /**
   * BodyListPanel: Use and Remove both send cs_set_avatar_part, Drop sends cs_part_drop. Ruby answers with
   * sc_equip_change_succ (SC43) or sc_vanish_part (SC50); an expired part vanishes instead of equipping.
   */
  async function writeLobbyAvatarPart(kind, inventoryId, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (profileRequest || lobbyItemUse || lobbyPartWrite || questRequest || questReturn || questScene || adventure) {
      throw new SessionError('busy');
    }
    if (avatarPartStatus !== 'ready' || !avatarParts.has(inventoryId) || !lobby.verified) {
      throw new SessionError('lobby-part-unavailable');
    }
    auth.assertOpen();
    const attempt = { kind, inventoryId, dispatched: false };
    lobbyPartWrite = attempt;
    try {
      return await withRegistrationChannel(lobby, signal, async (socket, requestSignal) => {
        const confirmation = new Promise(resolve => { attempt.confirm = resolve; });
        socket.send(kind === 'set' ? LOBBY_SET_PART_REQUEST : LOBBY_DROP_PART_REQUEST, [inventoryId]);
        attempt.dispatched = true;
        return Object.freeze({ inventoryId, result: await bounded(confirmation, requestSignal) });
      });
    } catch (error) {
      if (attempt.dispatched) throw new SessionError('lobby-part-uncertain');
      throw error;
    } finally {
      lobbyPartWrite = null;
    }
  }

  function removeLobbyCoins(inventoryIds) {
    const counts = LOBBY_SHOP_COIN_CARDS.map(() => 0);
    if (inventoryIds.length === 0) return counts;
    const deckCollection = initialData.deckCollection;
    if (!deckCollection) return null;
    const ids = new Set(inventoryIds);
    const binder = [];
    for (const row of deckCollection.binder) {
      if (!ids.delete(row.inventoryId)) {
        binder.push(row);
        continue;
      }
      const index = LOBBY_SHOP_COIN_CARDS.indexOf(row.cardId);
      if (index < 0) return null;
      counts[index] += 1;
    }
    if (ids.size) return null;
    initialData.deckCollection = Object.freeze({ ...deckCollection, binder: Object.freeze(binder) });
    for (const inventoryId of inventoryIds) consumedLobbyCharacters.add(inventoryId);
    publishAvatar();
    return counts;
  }

  function recordLobbyCoinConsumption(inventoryIds) {
    const counts = inventoryIds && removeLobbyCoins(inventoryIds);
    const operation = lobbyCommerce;
    if (!operation?.shop || !operation.dispatched) return;
    if (!counts || operation.coinReceipt || operation.inventoryIds.length !== operation.quantity
      || counts.some((count, index) => count !== operation.coinCost[index])) {
      operation.fail(new SessionError('protocol'));
      return;
    }
    operation.coinReceipt = Object.freeze(inventoryIds);
  }

  function receiveLobbyCommerceGrant(operation, event) {
    if (operation.shop) {
      const { inventoryId } = event;
      const slot = operation.slotKind !== null;
      let matches;
      if (slot) {
        matches = event.kind === 'slot-card' && event.slotKind === operation.slotKind && event.cardId === operation.articleId;
      } else if (operation.isPart) {
        matches = event.kind === 'part-grant' && event.partId === operation.articleId;
      } else if (operation.isCharacter) {
        matches = event.kind === 'card' && event.cardId === operation.articleId;
      } else matches = event.kind === 'item' && event.itemId === operation.articleId;
      if (matches) {
        let known;
        if (slot) known = lobbySlots.has(inventoryId);
        else if (operation.isPart) known = avatarParts.has(inventoryId) || removedAvatarParts.has(inventoryId)
          || [...avatarParts.values()].some(part => part.partId === operation.articleId);
        else if (operation.isCharacter) known = hasCharacterInventory(inventoryId);
        else known = avatarItems.has(inventoryId) || removedAvatarItems.has(inventoryId);
        if (operation.coinReceipt || known) operation.invalid = true;
        else operation.inventoryIds.push(inventoryId);
      } else if (event.kind === 'gems' && operation.coinReceipt) {
        const missingPart = operation.isPart && avatarParts.get(operation.inventoryIds[0])?.partId !== operation.articleId;
        if (operation.invalid || operation.inventoryIds.length !== operation.quantity
            || missingPart || operation.expectedGems !== event.gems) operation.fail(new SessionError('protocol'));
        else {
          const receipt = { quantity: operation.quantity, inventoryIds: Object.freeze(operation.inventoryIds.slice()), gems: event.gems };
          if (operation.isPart) receipt.partId = operation.articleId;
          else if (slot || operation.isCharacter) receipt.cardId = operation.articleId;
          else receipt.itemId = operation.articleId;
          if (operation.slotKind === LOBBY_WEAPON_SLOT || operation.premium) receipt.coinInventoryIds = operation.coinReceipt;
          operation.confirm(Object.freeze(receipt));
        }
      }
      return;
    }
    if (event.kind === 'item-used') {
      const { inventoryId } = event;
      if (lobbyItemUse?.draw === operation && lobbyItemUse.dispatched
          && lobbyItemUse.item.inventoryId === inventoryId && avatarItems.get(inventoryId) === lobbyItemUse.item) return;
      if (!operation.availableTickets.has(inventoryId) || avatarItems.get(inventoryId)?.state !== 0
          || operation.ticketInventoryIds.length >= operation.ticketCost) operation.invalid = true;
      else operation.ticketInventoryIds.push(inventoryId);
      return;
    }
    if (operation.ticketInventoryIds.length !== operation.ticketCost) return;
    const { inventoryId } = event;
    let grant;
    if (event.kind === 'item' && !avatarItems.has(inventoryId) && !removedAvatarItems.has(inventoryId)) {
      grant = { kind: 0, id: event.itemId };
    } else if (event.kind === 'part-grant' && !avatarParts.has(inventoryId) && !removedAvatarParts.has(inventoryId)) {
      grant = { kind: 1, id: event.partId };
    } else if (event.kind === 'slot-card' && event.slotKind !== 1 && !lobbySlots.has(inventoryId)) {
      grant = { kind: event.slotKind === LOBBY_EVENT_SLOT ? LOBBY_SHOP_EVENT_CARD : 3, id: event.cardId };
    } else if (event.kind === 'card' && !confirmedQuestAwards.has(inventoryId)
        && !initialData.deckCollection?.binder.some(card => card.inventoryId === inventoryId)
        && !initialData.deckChoices?.some(deck => deck.cards.some(card => card.inventoryId === inventoryId))) {
      grant = { kind: 4, id: event.cardId };
    }
    if (grant && operation.grants.length < 512) operation.grants.push({ ...grant, inventoryId });
  }

  async function sendLobbyCommerce(socket, requestSignal, operation, command, fields) {
    const errorCode = operation.shop ? LOBBY_SHOP_REJECTION : LOBBY_LOT_REJECTION;
    const replies = operation.shop ? [LOBBY_ERROR_REPLY] : [LOBBY_ERROR_REPLY, LOBBY_DRAW_LOT_REPLY];
    const result = new Promise((resolve, reject) => {
      operation.confirm = (receipt) => {
        if (operation.received) operation.invalid = true;
        operation.received = true;
        resolve(receipt);
      };
      operation.fail = (error) => {
        operation.invalid = true;
        reject(error);
      };
    });
    const unsubscribe = socket.observe(replies, (reply) => {
      try {
        if (reply.command === LOBBY_ERROR_REPLY) {
          const code = reply.int();
          reply.done();
          if (operation.coinReceipt || operation.inventoryIds?.length || operation.ticketInventoryIds?.length || operation.invalid) {
            throw new SessionError('protocol');
          }
          operation.confirm({ errorCode: code });
          return;
        }
        const [award, ...decoys] = readLobbyLotResult(reply);
        const grants = operation.grants.filter(grant => grant.kind === award.kind && grant.id === award.id);
        const inventoryIds = grants.map(grant => grant.inventoryId);
        if (operation.invalid || operation.ticketInventoryIds.length !== operation.ticketCost || inventoryIds.length !== award.count
            || new Set(inventoryIds).size !== inventoryIds.length) throw new SessionError('protocol');
        operation.confirm(Object.freeze({ tier: operation.tier, award, decoys: Object.freeze(decoys),
          ticketInventoryIds: Object.freeze(operation.ticketInventoryIds.slice()), inventoryIds: Object.freeze(inventoryIds) }));
      } catch (error) { operation.fail(error); }
    }, (reply) => {
      if (!operation.dispatched) return false;
      if (reply.command !== LOBBY_ERROR_REPLY) return true;
      try {
        const code = reply.int();
        return code === errorCode || (operation.isPart && code === LOBBY_SHOP_PART_DUPLICATE);
      } catch { return false; }
    });
    try {
      requestSignal.throwIfAborted();
      socket.send(command, fields);
      operation.dispatched = true;
      const receipt = await bounded(result, requestSignal);
      if (operation.invalid) throw new SessionError('protocol');
      return receipt;
    } finally {
      unsubscribe();
    }
  }

  async function runLobbyCommerce(name, signal, operation, work) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (profileRequest || lobbyCommerce || lobbyItemUse || questRequest || questReturn || questScene || adventure) {
      throw new SessionError('busy');
    }
    if (lobbyCommerceUncertain) throw new SessionError(`lobby-${name}-uncertain`);
    if (!initialData?.avatar || !lobby.verified || avatarItemStatus !== 'ready') throw new SessionError(`lobby-${name}-unavailable`);
    auth.assertOpen();
    lobbyCommerce = operation;
    try {
      return await withRegistrationChannel(lobby, undefined, async (socket, requestSignal) => {
        if (signal?.aborted) throw new SessionError('cancelled');
        if (!initialData?.avatar || avatarItemStatus !== 'ready') throw new SessionError(`lobby-${name}-unavailable`);
        const result = await work(socket, requestSignal);
        operation.dispatched = false;
        if (result.errorCode !== undefined) throw new SessionError(`lobby-${name}-rejected`, result.errorCode);
        return result;
      }, operation);
    } catch (error) {
      if (!operation.dispatched) throw error;
      lobbyCommerceUncertain = true;
      throw new SessionError(`lobby-${name}-uncertain`);
    } finally {
      lobbyCommerce = undefined;
    }
  }

  async function buyLobbyShopArticle(articleKind, articleId, quantity, unitPrice, coins, signal) {
    const isWeapon = articleKind === LOBBY_SHOP_WEAPON_CARD;
    const isCharacter = articleKind === LOBBY_SHOP_CHARACTER_CARD;
    const isPart = articleKind === LOBBY_SHOP_PART;
    const exCost = Array.isArray(coins) ? coins[LOBBY_SHOP_EX_COIN_INDEX] : undefined;
    const premium = unitPrice === 0 && Number.isSafeInteger(exCost) && exCost > 0
      && coins.slice(0, LOBBY_SHOP_EX_COIN_INDEX).every(count => count === 0);
    if (![articleId, quantity].every(value => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff)
        || !Number.isSafeInteger(unitPrice) || unitPrice < (isWeapon || premium ? 0 : 1) || unitPrice * quantity > 0x7fffffff
        || !Array.isArray(coins) || coins.length !== LOBBY_SHOP_COIN_CARDS.length
        || Array.from(coins).some(count => !Number.isSafeInteger(count) || count < 0 || count * quantity > 0x7fffffff)
        || (isWeapon && !coins.some(count => count > 0))
        || (!isWeapon && !premium && coins.some(count => count !== 0))
        || (isPart && (quantity !== 1 || avatarPartStatus !== 'ready'))
        || ((isWeapon || isCharacter || premium) && !initialData?.deckCollection)
        || (isCharacter && uncertainSelectableCardId === articleId)) {
      throw new SessionError('lobby-shop-unavailable');
    }
    const expectedCoins = coins.slice();
    let slotKind = null;
    if (isWeapon) slotKind = LOBBY_WEAPON_SLOT;
    else if (articleKind === LOBBY_SHOP_EVENT_CARD) slotKind = LOBBY_EVENT_SLOT;
    const operation = { shop: true, slotKind, isCharacter, isPart, premium, articleId, quantity, inventoryIds: [],
      coinCost: expectedCoins.map(count => count * quantity) };
    return runLobbyCommerce('shop', signal, operation, async (socket, requestSignal) => {
      const reply = await socket.ask(LOBBY_SHOP_OFFERS_REQUEST, [LOBBY_NORMAL_SHOP], [LOBBY_SHOP_OFFERS_REPLY],
        { signal: requestSignal, allowOther: true });
      if (signal?.aborted) throw new SessionError('cancelled');
      const offer = readLobbyShopOffer(reply, articleKind, articleId);
      if (offer?.unitPrice !== unitPrice || offer.coins.some((count, index) => count !== expectedCoins[index])
          || !Number.isInteger(initialData?.avatar?.gems)
          || avatarItemStatus !== 'ready' || (isPart && avatarPartStatus !== 'ready')) {
        throw new SessionError('lobby-shop-unavailable');
      }
      operation.expectedGems = initialData.avatar.gems - unitPrice * quantity;
      if (isPart) {
        return sendLobbyCommerce(socket, requestSignal, operation, LOBBY_BUY_PART_REQUEST, [LOBBY_NORMAL_SHOP, articleId]);
      }
      if (slotKind !== null) {
        return sendLobbyCommerce(socket, requestSignal, operation, LOBBY_BUY_SLOT_CARD_REQUEST,
          [LOBBY_NORMAL_SHOP, slotKind + 1, articleId, quantity]);
      }
      const command = isCharacter ? LOBBY_BUY_CHARACTER_CARD_REQUEST : LOBBY_BUY_ITEM_REQUEST;
      return sendLobbyCommerce(socket, requestSignal, operation, command, [LOBBY_NORMAL_SHOP, articleId, quantity]);
    });
  }

  async function buyLobbyShopItem(article, { signal } = {}) {
    const { itemId, quantity, unitPrice, coins = LOBBY_SHOP_NO_COINS } = article ?? {};
    return buyLobbyShopArticle(0, itemId, quantity, unitPrice, coins, signal);
  }

  async function buyLobbyShopPart(article, { signal } = {}) {
    const { partId, quantity = 1, unitPrice, coins = LOBBY_SHOP_NO_COINS } = article ?? {};
    return buyLobbyShopArticle(LOBBY_SHOP_PART, partId, quantity, unitPrice, coins, signal);
  }

  async function buyLobbyShopEventCard(article, { signal } = {}) {
    const { cardId, quantity, unitPrice, coins = LOBBY_SHOP_NO_COINS } = article ?? {};
    return buyLobbyShopArticle(LOBBY_SHOP_EVENT_CARD, cardId, quantity, unitPrice, coins, signal);
  }

  async function buyLobbyShopWeaponCard(article, { signal } = {}) {
    const { cardId, quantity, unitPrice, coins } = article ?? {};
    return buyLobbyShopArticle(LOBBY_SHOP_WEAPON_CARD, cardId, quantity, unitPrice, coins, signal);
  }

  async function buyLobbyShopCharacterCard(article, { signal } = {}) {
    const { cardId, quantity, unitPrice, coins = LOBBY_SHOP_NO_COINS } = article ?? {};
    return buyLobbyShopArticle(LOBBY_SHOP_CHARACTER_CARD, cardId, quantity, unitPrice, coins, signal);
  }

  async function drawLobbyDarkroom(tier, { signal } = {}) {
    const ticketCost = Number.isInteger(tier) ? LOBBY_LOT_TICKET_COSTS[tier] : undefined;
    if (!ticketCost) throw new SessionError('lobby-darkroom-unavailable');
    const operation = { tier, ticketCost, ticketInventoryIds: [], grants: [] };
    return runLobbyCommerce('darkroom', signal, operation, (socket, requestSignal) => {
      operation.availableTickets = new Set([...avatarItems.values()]
        .filter(item => item.itemId === LOBBY_LOT_TICKET && item.state === 0).map(item => item.inventoryId));
      return sendLobbyCommerce(socket, requestSignal, operation, LOBBY_DRAW_LOT_REQUEST, [signedByte(tier)]);
    });
  }

  // get_notice_selectable_item hands the choice to get_treasures: a character card (SC31), a slot card or a part.
  async function claimLobbyReward(receipt, { index: selectionIndex, itemId: cardId, type: treasureType = 1 } = {}, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!initialData?.avatar || !initialData.deckCollection || !lobby.verified) throw new SessionError('lobby-reward-unavailable');
    if (selectableLobbyClaim || profileRequest || questRequest || questReturn || questScene || adventure) throw new SessionError('busy');
    if (uncertainSelectableCardId !== undefined) throw new SessionError('lobby-reward-uncertain');
    const entry = lobbyRewardEntry(receipt);
    if (entry?.state !== 'available' || !isSolePendingLobbyReward(receipt.achievementId)
        || !Number.isInteger(selectionIndex) || selectionIndex < 0 || selectionIndex >= 255
        || !Number.isInteger(cardId) || cardId <= 0 || cardId > 0x7fffffff || ![1, 2, 4].includes(treasureType)) {
      throw new SessionError('lobby-reward-unavailable');
    }
    auth.assertOpen();
    const { achievementId } = receipt;
    const claim = { cardId, treasureType, grants: new Map(), dispatched: false };
    selectableLobbyClaim = claim;
    entry.state = 'claiming';
    try {
      // A view may leave after sending. Keep observing the session's authoritative reply.
      return await withRegistrationChannel(lobby, undefined, async (socket, requestSignal) => {
        if (signal?.aborted) throw new SessionError('cancelled');
        if (lobbyAchievementFenceUncertain || unresolvedLobbyPongs.has(socket)) {
          throw new SessionError('lobby-reward-uncertain');
        }
        if (!isSolePendingLobbyReward(achievementId)) throw new SessionError('lobby-reward-unavailable');
        const previousNotices = selectableLobbyNoticeIds;
        // This is the stock command that also sends the current notice snapshot.
        socket.send(LOBBY_ACHIEVEMENT_CHECK, [signedByte(1)]);
        await finishLobbyObservation(socket, requestSignal);
        requestSignal.throwIfAborted();
        if (signal?.aborted) throw new SessionError('cancelled');
        if (selectableLobbyNoticeIds === previousNotices) selectableLobbyNoticeIds = [];
        if (!isSolePendingLobbyReward(achievementId)) throw new SessionError('lobby-reward-unavailable');

        socket.send(LOBBY_SELECTABLE_REWARD_REQUEST, [`${achievementId},${selectionIndex}`]);
        claim.dispatched = true;
        let grants;
        // The original command grants SC31 on this connection, with no dedicated result.
        await finishLobbyObservation(socket, requestSignal, () => {
          grants = [...claim.grants.values()];
          claim.grants = null;
        });
        requestSignal.throwIfAborted();
        // A part the avatar already owns, or a full slot binder, is refused by the server without a reply.
        if ((treasureType === 1 && grants.length !== 1) || !initialData) throw new SessionError('protocol');
        claim.dispatched = false;
        entry.state = 'claimed';
        pendingLobbyAchievements.delete(receipt);
        selectableLobbyNoticeIds = selectableLobbyNoticeIds.filter(id => id !== achievementId);
        if (treasureType === 1) recordLobbyEvent({ kind: 'card', ...grants[0] });
        return Object.freeze({ achievementId, selectionIndex, grants: Object.freeze(grants) });
      });
    } catch (error) {
      if (claim.dispatched) {
        entry.state = 'uncertain';
        if (treasureType === 1) uncertainSelectableCardId = cardId;
        throw new SessionError('lobby-reward-uncertain');
      }
      if (entry.state === 'claiming') {
        if (selectableLobbyNoticeIds.includes(achievementId)) entry.state = 'available';
        else invalidateLobbyReward(receipt);
      }
      throw error;
    } finally {
      selectableLobbyClaim = null;
    }
  }

  // RankingData: DataCtrl sends both requests with Const.SERVER_SB whenever the Data server is connected.
  const lobbyRankingSubscriptions = new Set();
  let lobbyRankingBlockNames = new Set();
  const sendRanking = (command, fields) => {
    if (!data?.verified || !initialData?.avatar || profileRequest?.channel === data) return false;
    try { data.socket.send(command, fields); } catch { return false; }
    return true;
  };
  const lobbyRankingByKind = new Map(RANKING_LIST.map(kind => [kind, createRankingData({
    kind, half: kind === RANK_TYPE_TV, blockedNames: () => lobbyRankingBlockNames,
    requestList: (offset, count) => sendRanking(DATA_RANK_LIST_REQUEST, [signedByte(kind), signedByte(offset), signedByte(count), 0]),
    requestMine: () => sendRanking(DATA_RANK_INFO_REQUEST, [signedByte(kind), 0]),
  })]));
  const lobbyRankings = RANKING_LIST.map(kind => lobbyRankingByKind.get(kind));
  const publishLobbyRanking = (event) => {
    for (const subscription of [...lobbyRankingSubscriptions]) notifyLobbyListener(subscription.listener, event);
  };
  rankingSink.receive = (reply) => {
    if (reply.command === DATA_RANK_REPLY) {
      const { kind, rank, point } = readRank(reply);
      lobbyRankingByKind.get(kind)?.updateMyRank(rank, point);
      publishLobbyRanking({ kind: 'my-rank', rankType: kind });
      return;
    }
    const kind = DATA_RANK_LIST_REPLIES[reply.command];
    void readRankingList(reply).then(({ start, rows }) => {
      lobbyRankingByKind.get(kind)?.updateData(start, rows);
      publishLobbyRanking({ kind: 'list', rankType: kind });
    }).catch(() => { /* A bad ranking list changes nothing. */ });
  };

  // Every Flash server class hands sc_achievement_clear and sc_add_new_achievement to LobbyNotice, whose queue the
  // Lobby shows on return. The records follow as well.
  function receiveSceneAchievement(event) {
    achievementRecords.apply(event);
    if (event.kind === 'achievement' || event.kind === 'new-achievement') publishLobbyEvent(Object.freeze(event));
  }
  function observeSceneAchievement(reply, commands) {
    if (!Object.values(commands).includes(reply.command)) return false;
    try { observeAchievementReply(reply, commands, receiveSceneAchievement); } catch { /* A bad notice is dropped. */ }
    return true;
  }

  function publishLobbyEvent(receipt) {
    if (['achievement', 'new-achievement', 'selectable-achievement', 'quest-present', 'lobby-notice'].includes(receipt.kind)) {
      pendingLobbyAchievements.add(receipt);
    }
    for (const subscription of [...lobbyAchievementSubscriptions]) {
      if (lobbyAchievementSubscriptions.has(subscription)) notifyLobbyListener(subscription.listener, receipt);
    }
  }

  function finishLobbyAchievementBatch(signal, onBatchReady) {
    const previous = lobby.heartbeat;
    const batch = (async () => {
      if (previous) await previous;
      if (!initialData || lobbyAchievementFenceUncertain) return false;
      await finishLobbyObservation(lobby.socket);
      return true;
    })().catch(() => {
      // The original Pong has no ID. A late reply cannot confirm another achievement batch.
      lobbyAchievementFenceUncertain = true;
      return false;
    });
    lobby.heartbeat = batch;
    void batch.then((confirmed) => {
      if (lobby.heartbeat === batch) lobby.heartbeat = null;
      if (initialData && !signal.aborted) notifyLobbyListener(onBatchReady, confirmed);
    });
  }

  function publishAvatar() {
    if (!avatarSubscriptions.size) return;
    const avatar = initialData.avatar;
    const questDecks = Object.freeze(avatar.questDecks.map((deck) => Object.freeze({ ...deck })));
    const snapshot = Object.freeze({ ...avatar, questDecks });
    for (const { listener } of avatarSubscriptions) {
      try {
        void Promise.resolve(listener(snapshot)).catch(() => {});
      } catch {
        // Presentation callbacks cannot interrupt the verified Lobby stream.
      }
    }
  }

  function trackLobbyRefresh(scene) {
    const request = { scene, revision: scene?.energyRevision, stage: 'energy' };
    request.timeout = setTimeout(() => { request.expired = true; }, TIMEOUT);
    lobbyRefresh = request;
  }

  function sendLobbyRefresh(scene) {
    try {
      auth.assertOpen();
      lobby.socket.send(LOBBY_REFRESH_AVATAR, []);
      lastLobbyRefresh = performance.now();
      if (lobbyRefresh) ordinaryRefreshBacklog += 1;
      else trackLobbyRefresh(scene);
      return true;
    } catch {
      return false;
    }
  }

  function refreshLobbyAvatar() {
    const now = performance.now();
    if (!initialData?.avatar || profileRequest || questRequest || questReturn) return false;
    if (questScene?.energyOwned) {
      if (!canRefreshSceneEnergy(questScene)) return false;
      if (!lobbyRefresh) return sendLobbyRefresh(questScene);
      if (!lobbyRefresh.scene) queuedEnergyRefresh = questScene;
      return false;
    }
    if (now - lastLobbyRefresh < LOBBY_REFRESH_INTERVAL) return false;
    return sendLobbyRefresh();
  }

  function checkLobbyItemEntry({ signal } = {}) {
    if (!(signal instanceof AbortSignal) || signal.aborted || checkedItemEntries.has(signal) || !initialData?.avatar
      || !lobby.verified || profileRequest || questRequest || questReturn || questScene || adventure) return false;
    try {
      auth.assertOpen();
      refreshLobbyAvatar();
      // Ruby checks only existing paid orders. Only the usual typed inventory grants change the local stock.
      lobby.socket.send(LOBBY_PAID_INVENTORY_CHECK, [0]);
      checkedItemEntries.add(signal);
      return true;
    } catch {
      return false;
    }
  }

  function canRefreshSceneEnergy(scene) {
    return scene && scene === questScene && scene.state === 'open' && scene.energyRefreshDue && !profileRequest
      && !questRequest && !questReturn && initialData?.avatar;
  }

  function recordLobbyRefresh(patch, command, marker) {
    if (lobbyStartupPending) {
      if (command === LOBBY_DECK_LEVEL_REPLY) lobbyStartupPending = false;
      return;
    }
    const request = lobbyRefresh;
    if (!request) return;
    if (command === LOBBY_ENERGY_REPLY && request.stage !== 'energy') request.expired = true;
    if (request.stage === 'energy') {
      if (command === LOBBY_ENERGY_REPLY) request.energy = patch;
      if (command === LOBBY_FREE_DUEL_COUNT_REPLY && request.energy) request.stage = 'profile';
      return;
    }
    if (request.stage === 'profile') {
      if (command === LOBBY_ENERGY_MAX_REPLY) request.energyMax = patch.energyMax;
      if (command === LOBBY_LEVEL_REPLY) request.level = marker;
      if (command === LOBBY_DECK_EXP_REPLY) request.stage = 'tail';
      return;
    }
    if (command !== LOBBY_DECK_LEVEL_REPLY) return;
    clearTimeout(request.timeout);
    lobbyRefresh = undefined;
    const itemUse = lobbyItemUse;
    const probe = itemUse?.apProbe;
    if (probe?.earlierRefreshes > 0) {
      probe.earlierRefreshes -= 1;
      if (itemUse.scene && !request.expired && request.energy) {
        // This refresh was already queued before CS18, so it can establish the pre-use AP.
        probe.energy = request.energy.energy;
        probe.energyMax = request.energyMax ?? probe.energyMax;
      }
    } else if (probe) {
      itemUse.apProbe = undefined;
      const cap = request.energyMax ?? probe.energyMax;
      const { energy, energyMax } = initialData.avatar;
      const { inventoryId } = itemUse.item;
      if (itemUse.scene) {
        const valid = !request.expired && request.energy && questScene === itemUse.scene
          && (request.level === undefined || request.level === initialData.avatar.level);
        const refused = valid && LOBBY_AP_ITEM_IDS.has(itemUse.item.itemId) && cap > 0 && probe.energy >= cap
          && request.energy.energy >= cap && avatarItems.get(inventoryId) === itemUse.item;
        if (valid && (itemUse.consumed || refused)) {
          Object.assign(initialData.avatar, request.energy);
          if (request.energyMax !== undefined) initialData.avatar.energyMax = request.energyMax;
          publishAvatar();
          itemUse.confirm(itemUse.consumed ?? null);
        } else {
          itemUse.confirm(undefined);
        }
      } else if (!request.expired && !request.scene && request.energy.energy === cap && request.energy.energyRemainingSeconds === 0
          && energy === cap && energyMax === cap && avatarItems.get(inventoryId) === itemUse.item && canUseLobbyAvatarItem(inventoryId)) {
        itemUse.confirm(null);
      }
    }
    const refusal = itemUse?.refusalProbe;
    if (refusal?.earlierRefreshes > 0) {
      refusal.earlierRefreshes -= 1;
    } else if (refusal) {
      itemUse.refusalProbe = undefined;
      if (!request.expired && avatarItems.get(itemUse.item.inventoryId) === itemUse.item) itemUse.confirm(false);
    }
    if (!request.expired && request.energyMax !== undefined && request.level !== undefined) {
      verifiedLobbyCap = { level: request.level, energyMax: request.energyMax };
    }
    const { scene } = request;
    if (!request.expired && canRefreshSceneEnergy(scene) && request.revision === scene.energyRevision &&
        (request.level === undefined || request.level === initialData.avatar.level)) {
      const avatar = initialData.avatar;
      Object.assign(avatar, request.energy);
      if (request.energyMax !== undefined) avatar.energyMax = request.energyMax;
      scene.energyRefreshDue = false;
      publishAvatar();
      publishQuestScene(scene);
    }
    if (ordinaryRefreshBacklog) {
      ordinaryRefreshBacklog -= 1;
      trackLobbyRefresh();
    } else if (queuedEnergyRefresh) {
      const queued = queuedEnergyRefresh;
      queuedEnergyRefresh = undefined;
      if (canRefreshSceneEnergy(queued)) sendLobbyRefresh(queued);
    }
  }

  function ownQuestEnergy(scene) {
    scene.energyOwned = true;
    scene.energyRevision = (scene.energyRevision ?? 0) + 1;
    scene.energyRefreshDue = false;
  }

  // Avatar.updateSaleLimitRestTime: 1.5 s after the sale's end, LobbyCtrl.saleFinishCheck asks for the sale again.
  let saleCheck;
  function scheduleLobbySaleCheck() {
    clearTimeout(saleCheck);
    const endsAt = initialData?.avatar?.saleEndsAt;
    if (!endsAt) return;
    saleCheck = setTimeout(() => {
      if (!initialData?.avatar || !lobby.verified) return;
      try {
        auth.assertOpen();
        lobby.socket.send(LOBBY_SALE_LIMIT_REQUEST, []);
      } catch { /* The next Lobby reply or login refreshes the sale. */ }
    }, Math.max(0, endsAt - performance.now()) + 1500);
  }
  scheduleLobbySaleCheck();
  attachLobbyAvatar((patch, command, marker, event) => {
    if (!initialData) return;
    if (event && !patch) recordLobbyEvent(event);
    recordLobbyRefresh(patch, command, marker);
    if (command === LOBBY_EXP_REPLY || command === LOBBY_MATCH_RESULT_REPLY) {
      // The purification flames (#40, #41) reset the record through the same SC26 outside a match.
      const itemReset = command === LOBBY_MATCH_RESULT_REPLY && lobbyItemUse?.dispatched;
      if (!matchEntry?.receivedDuelResult && !raidEntry?.receivedDuelResult && !itemReset) return;
    } else if (command === LOBBY_LEVEL_REPLY && (matchEntry?.receivedDuelResult || raidEntry?.receivedDuelResult) && marker > 0) {
      patch = { level: marker };
    }
    if (!patch || (questScene?.energyOwned && (command === LOBBY_ENERGY_REPLY || command === LOBBY_ENERGY_MAX_REPLY))) return;
    const avatar = initialData.avatar;
    if (avatar) {
      if (Object.entries(patch).some(([field, value]) => avatar[field] !== value)) {
        Object.assign(avatar, patch);
        publishAvatar();
        if (Object.hasOwn(patch, 'saleEndsAt')) scheduleLobbySaleCheck();
        if (Object.hasOwn(patch, 'energy') && questScene?.state === 'open') publishQuestScene(questScene);
      }
      if (event) recordLobbyEvent(event);
    } else if (confirmedAvatar) {
      Object.assign(confirmedAvatar.avatar, patch);
    } else if (registrationLobbyPatch) {
      Object.assign(registrationLobbyPatch, patch);
    }
  });
  for (const event of startupLobbyEvents) recordLobbyEvent(event);
  startupLobbyEvents.length = 0;

  function stop(reason) {
    if (!closing) {
      clearInterval(timer);
      clearTimeout(saleCheck);
      clearTimeout(lobbyRefresh?.timeout);
      lobbyRefresh = queuedEnergyRefresh = undefined;
      ordinaryRefreshBacklog = 0;
      initialData = null;
      questData = null;
      achievementRecords.close();
      for (const subscription of avatarItemSubscriptions) subscription.unsubscribe();
      for (const subscription of avatarPartSubscriptions) subscription.unsubscribe();
      for (const subscriptions of lobbySlotSubscriptions.values()) {
        for (const subscription of subscriptions) subscription.unsubscribe();
      }
      registrationPartEvents.length = 0;
      for (const subscription of friendSubscriptions) subscription.unsubscribe();
      for (const subscription of friendChangeSubscriptions) subscription.unsubscribe();
      dataReadLifetime.abort(new SessionError(reason === 'closed' ? 'cancelled' : 'network'));
      const leavingMatch = matchEntry && closeMatchChannel(matchEntry, reason === 'closed' ? 'closed' : 'network');
      const leavingRaid = reason === 'double-login' && raidEntry && closeRaid(raidEntry, reason);
      matchChannelRows = [];
      matchChannelChat.length = 0;
      libraryStories.clear();
      libraryCatalog = undefined;
      friendWrite = undefined;
      friendPages.clear();
      friendAvatars.clear();
      chatBlockAvatars.clear();
      friendChangedRows.clear();
      uncertainFriendReads.clear();
      friendSearchRows = [];
      removedAvatarItems.clear();
      uncertainLobbyItemUses.clear();
      consumedLobbyCharacters.clear();
      replaceAvatarItems(null);
      replaceAvatarParts(null);
      replaceLobbySlotInventory(null);
      confirmedAvatar = null;
      for (const subscription of avatarSubscriptions) subscription.unsubscribe();
      for (const subscription of lobbyAchievementSubscriptions) subscription.unsubscribe();
      pendingLobbyAchievements.clear();
      selectableLobbyAchievements.clear();
      selectableLobbyNoticeIds = [];
      lobbyNoticeRows = [];
      publishedNoticeRows = 0;
      lobbyRecordShown = false;
      boundQuestDecks.clear();
      questDeckWounds.clear();
      attemptedDiscoveries.clear();
      questConfirmations.clear();
      sessionKey.fill(0);
      const request = questRequest;
      const returning = questReturn;
      const profileOperation = profileRequest;
      const itemOperation = lobbyItemUse?.request;
      const retained = adventure;
      const scene = questScene;
      if (retained) retained.state = 'closed';
      for (const operation of new Set([request, returning, profileOperation, itemOperation])) {
        operation?.controller.abort(new SessionError(reason === 'closed' ? 'cancelled' : 'network'));
      }
      closing = (async () => {
        if (request) await request.task.catch(() => {});
        if (returning) await returning.task.catch(() => {});
        if (profileOperation) await profileOperation.task.catch(() => {});
        if (itemOperation && itemOperation !== profileOperation) await itemOperation.task.catch(() => {});
        if (scene) await closeQuestScene(scene).catch(() => {});
        if (retained) {
          if (retained.battle) await retained.battle.stop(reason);
          retained.nonCombatObserver?.stop();
          await closeChannel(retained.channel);
        }
        await leavingMatch;
        await leavingRaid;
        await closeSession(auth, channels);
        resolveClosed(reason);
      })();
    }
    return closing;
  }

  function assertQuestAvailable() {
    if (questRequest || questReturn || profileRequest) throw new SessionError('busy');
    if (questScene) throw new SessionError(questScene.state === 'return-uncertain' ? 'quest-return-uncertain' : 'busy');
    if (adventure) {
      if (adventure.state === 'return-uncertain') throw new SessionError('quest-return-uncertain');
      throw new SessionError(adventure.state === 'uncertain' ? 'quest-land-uncertain' : 'quest-adventure-active');
    }
  }

  function editableDeck(index = 1, verify = false) {
    if (!initialData?.avatar || !questData || questScene || adventure || questRequest || questReturn || profileRequest
        || deckGrowthState === 'uncertain' || weaponSynthesisState === 'uncertain'
        || searchUncertain || questStartUncertain || questData.rows.some((row) => row.status === QUEST_IN_PROGRESS)) return null;
    if (verify && (!lobby.verified || lobbyStartupPending || !initialData.deckCollection)) return null;
    const deck = verify ? initialData.deckChoices?.find(deck => deck.index === index) : initialData.deckCollection?.deck;
    if (!deck || deck.index !== index || deck.status !== 0 || deck.cards.length > CHARACTER_DECK_SIZE
        || deck.cards.some((card, index) => card.position !== index)) return null;
    return deck;
  }

  function applyDeckGrowthReceipt({ avatar, sourceCardId, targetCardId, requirements, materials }, receipt) {
    const collection = initialData?.deckCollection;
    if (initialData?.avatar !== avatar || !collection || hasCharacterInventory(receipt.inventoryId)) {
      throw new SessionError('protocol');
    }
    const stillOwned = new Set(collection.binder);
    const consumed = new Map();
    for (const [index, id] of receipt.consumedInventoryIds.entries()) {
      const row = materials.get(id);
      if (!row || !stillOwned.has(row) || (targetCardId === DECK_MONSTER_PLATINUM_COIN
          && row.cardId !== requirements[index].cardId)) throw new SessionError('protocol');
      consumed.set(row.cardId, (consumed.get(row.cardId) ?? 0) + 1);
    }
    if (requirements.some(row => consumed.get(row.cardId) !== row.count)) throw new SessionError('protocol');
    const lost = new Set(receipt.consumedInventoryIds);
    const card = Object.freeze({ inventoryId: receipt.inventoryId, cardId: targetCardId });
    initialData.deckCollection = Object.freeze({
      ...collection, binder: Object.freeze([...collection.binder.filter(row => !lost.has(row.inventoryId)), card]),
    });
    for (const id of lost) consumedLobbyCharacters.add(id);
    return Object.freeze({ sourceCardId, targetCardId, inventoryId: receipt.inventoryId,
      consumedInventoryIds: Object.freeze(receipt.consumedInventoryIds) });
  }

  async function levelUpLobbyDeckCard({ sourceCardId, targetCardId, quantity = 1 } = {}, { signal, onReceipt } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (deckGrowthState === 'uncertain') throw new SessionError('deck-growth-uncertain');
    if (deckGrowthState === 'pending' || profileRequest || questRequest || questReturn || questScene || adventure) {
      throw new SessionError('busy');
    }
    const avatar = initialData?.avatar;
    if (!avatar || !initialData.deckCollection || !initialData.deckChoices || !lobby.verified || lobbyStartupPending || deckEditState
        || !validQuestCardId(sourceCardId) || !validQuestCardId(targetCardId) || sourceCardId === targetCardId
        || !Number.isInteger(quantity) || quantity < 1 || quantity > DECK_GROWTH_BATCH_LIMIT) {
      throw new SessionError('deck-growth-unavailable');
    }
    auth.assertOpen();
    deckGrowthState = 'pending';
    let outstanding = 0;
    let rejectedQuantity = 0;
    const receipts = [];
    const batch = () => Object.freeze({ sourceCardId, targetCardId, quantity, receipts: Object.freeze([...receipts]), rejectedQuantity });
    try {
      // Closing the view after dispatch leaves the authenticated session responsible for the results.
      return await withRegistrationChannel(lobby, undefined, async (socket, requestSignal) => {
        if (signal?.aborted) throw new SessionError('cancelled');
        const requirements = await readDeckGrowthRequirements(sourceCardId, targetCardId,
          signal ? AbortSignal.any([signal, requestSignal]) : requestSignal);
        if (signal?.aborted) throw new SessionError('cancelled');
        requestSignal.throwIfAborted();
        const binder = initialData?.deckCollection?.binder;
        if (!requirements || initialData?.avatar !== avatar || !binder) throw new SessionError('deck-growth-unavailable');
        const consumes = requirements.consumes ?? requirements;
        const stocked = new Map(requirements.map(row => [row.cardId, 0]));
        const consumable = new Set(consumes.map(row => row.cardId));
        const materials = new Map();
        for (const row of binder) {
          if (consumable.has(row.cardId)) materials.set(row.inventoryId, row);
          if (stocked.has(row.cardId)) stocked.set(row.cardId, stocked.get(row.cardId) + 1);
        }
        if (requirements.some(row => stocked.get(row.cardId) < row.count * quantity)) {
          throw new SessionError('deck-growth-unavailable');
        }
        const count = consumes.reduce((sum, row) => sum + row.count, 0);
        const exchange = { avatar, sourceCardId, targetCardId, requirements: consumes, materials };

        let unsubscribe;
        let invalid = false;
        const result = new Promise((resolve, reject) => {
          unsubscribe = socket.observe([LOBBY_DECK_GROWTH_REPLY], (reply) => {
            if (invalid || outstanding === 0) return;
            try {
              requestSignal.throwIfAborted();
              const replyData = readLobbyDeckGrowthReply(reply, targetCardId, count);
              const receipt = replyData.success ? applyDeckGrowthReceipt(exchange, replyData) : null;
              if (receipt) receipts.push(receipt);
              else rejectedQuantity += 1;
              outstanding -= 1;
              if (outstanding === 0) {
                deckGrowthState = 'idle';
                resolve();
              }
              if (receipt) {
                publishAvatar();
                if (!signal?.aborted && typeof onReceipt === 'function') notifyLobbyListener(onReceipt, receipt);
              }
            } catch (error) {
              invalid = true;
              reject(error);
            }
          });
        });
        try {
          // Flash sends one command per exchange in a burst. Keep the observer on the same peer through all replies.
          for (let sent = 0; sent < quantity; sent += 1) {
            socket.send(LOBBY_DECK_GROWTH_REQUEST, [targetCardId, sourceCardId]);
            outstanding += 1;
          }
          await bounded(result, requestSignal, null);
        } finally {
          unsubscribe();
        }
        if (receipts.length === 0) throw new SessionError('deck-growth-rejected');
        return quantity === 1 ? receipts[0] : batch();
      });
    } catch (error) {
      deckGrowthState = outstanding ? 'uncertain' : 'idle';
      if (!outstanding && !rejectedQuantity && signal?.aborted) throw new SessionError('cancelled');
      const failure = outstanding ? new SessionError('deck-growth-uncertain') : error;
      if (quantity > 1 && (outstanding || rejectedQuantity)) failure.batch = batch();
      throw failure;
    }
  }

  async function combineLobbyWeapon({ baseInventoryId, materialInventoryIds } = {}, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (weaponSynthesisState === 'uncertain') throw new SessionError('lobby-weapon-synthesis-uncertain');
    if (weaponSynthesisState === 'pending' || profileRequest || lobbyCommerce || lobbyItemUse
        || questRequest || questReturn || questScene || adventure) throw new SessionError('busy');
    // CombineEditDeck#getCombineArray: four listed materials of up to USE_MAX_NUM copies each.
    if (!Array.isArray(materialInventoryIds) || materialInventoryIds.length < 1 || materialInventoryIds.length > 40
        || !validQuestCardId(baseInventoryId)) {
      throw new SessionError('lobby-weapon-synthesis-unavailable');
    }
    const materialIds = [...materialInventoryIds];
    if (new Set(materialIds).size !== materialIds.length || materialIds.some(id => !validQuestCardId(id) || id === baseInventoryId)) {
      throw new SessionError('lobby-weapon-synthesis-unavailable');
    }
    const base = lobbySlots.get(baseInventoryId);
    const materials = materialIds.map(id => lobbySlots.get(id));
    // Flash sends whatever CombineEditDeck#checkCardSetList let into the tray. Avatar#combine decides the result.
    if (!editableDeck(initialData?.selectedDeck?.index ?? 1, true) || deckEditState
        || deckGrowthState !== 'idle' || !initialData?.slotInventory
        || [base, ...materials].some(row => row?.kind !== LOBBY_WEAPON_SLOT || row.deckIndex !== 0)) {
      throw new SessionError('lobby-weapon-synthesis-unavailable');
    }
    auth.assertOpen();
    const sameStock = () => initialData?.slotInventory && lobbySlots.get(baseInventoryId) === base
      && materialIds.every((id, index) => lobbySlots.get(id) === materials[index]);
    weaponSynthesisState = 'pending';
    let dispatched = false;
    try {
      return await withRegistrationChannel(lobby, undefined, async (socket, requestSignal) => {
        if (!sameStock()) throw new SessionError('lobby-weapon-synthesis-unavailable');
        let unsubscribe;
        let staged;
        let finalReceived = false;
        let protocolFault;
        const response = new Promise((resolve, reject) => {
          unsubscribe = socket.observe([LOBBY_COMBINED_WEAPON_REPLY, LOBBY_WEAPON_SYNTHESIS_REPLY], reply => {
            try {
              if (protocolFault || finalReceived) throw new SessionError('protocol');
              if (reply.command === LOBBY_COMBINED_WEAPON_REPLY) {
                if (staged) throw new SessionError('protocol');
                staged = readCombinedWeaponReply(reply, requestSignal);
                void staged.catch(reject);
                return;
              }
              const success = reply.byte();
              const cardId = reply.int();
              const inventoryId = reply.int();
              reply.done();
              finalReceived = true;
              if (success === 0 && !staged && ((cardId === 0 && inventoryId === 0)
                  || (cardId === base.cardId && inventoryId === baseInventoryId))) resolve(null);
              else if (success === 1 && staged && inventoryId === baseInventoryId && validQuestCardId(cardId)) resolve({ cardId, staged });
              else throw new SessionError('protocol');
            } catch (error) {
              protocolFault = error;
              reject(error);
            }
          });
        });
        try {
          socket.send(LOBBY_WEAPON_SYNTHESIS_REQUEST, [[baseInventoryId, ...materialIds].join(',')]);
          dispatched = true;
          const received = await bounded(response, requestSignal, null);
          if (protocolFault) throw protocolFault;
          if (!received) throw new SessionError('lobby-weapon-synthesis-rejected');
          const update = await bounded(received.staged, requestSignal, null);
          requestSignal.throwIfAborted();
          socket.assertOpen();
          if (protocolFault || !sameStock() || update.inventoryId !== baseInventoryId || update.cardId !== received.cardId) {
            throw new SessionError('protocol');
          }
          const weapon = Object.freeze({ ...base, ...update, combined: true });
          const rows = initialData.slotInventory.filter(row => !materials.includes(row)).map(row => row === base ? weapon : row);
          for (const id of materialIds) consumedLobbyWeaponMaterials.add(id);
          weaponSynthesisState = 'idle';
          replaceLobbySlotInventory(Object.freeze(rows));
          publishAvatar();
          return Object.freeze({ weapon, consumedInventoryIds: Object.freeze(materialIds) });
        } finally {
          unsubscribe();
        }
      });
    } catch (error) {
      if (dispatched && error.kind !== 'lobby-weapon-synthesis-rejected') {
        weaponSynthesisState = 'uncertain';
        throw new SessionError('lobby-weapon-synthesis-uncertain');
      }
      weaponSynthesisState = 'idle';
      if (!dispatched && signal?.aborted) throw new SessionError('cancelled');
      throw error;
    }
  }

  function reconcileDeckAppend(ticket, catalog) {
    const { avatar, deckCollection, deckChoices } = initialData;
    const previous = deckChoices.find(deck => deck.index === ticket.deckIndex);
    const owned = deckCollection.binder.find(row => row.inventoryId === ticket.inventoryId);
    if (!previous || previous.cards !== ticket.previousCards || owned?.cardId !== ticket.cardId
        || avatar.id !== ticket.avatarId || playerId !== ticket.playerId) {
      throw new SessionError('protocol');
    }
    const placed = Object.freeze({ inventoryId: ticket.inventoryId, cardId: ticket.cardId, position: ticket.position });
    replaceDeckInventory(previous, deckWithAppendedCharacter(previous, placed, catalog), deckCollection.binder.filter(row => row !== owned));
  }

  function reconcileDeckRemoval(ticket, catalog, { removedCards, slotChanges, slotDefinitions }) {
    const { avatar, deckCollection, deckChoices } = initialData;
    const previous = deckChoices.find(deck => deck.index === ticket.deckIndex);
    const removed = previous?.cards[ticket.position];
    if (!previous || previous.cards !== ticket.previousCards || removed?.inventoryId !== ticket.inventoryId
        || removed.cardId !== ticket.cardId || avatar.id !== ticket.avatarId || playerId !== ticket.playerId
        || removedCards.some(card => previous.cards[card.position] !== card
          || deckCollection.binder.some(row => row.inventoryId === card.inventoryId))) throw new SessionError('protocol');
    const restored = removedCards.map(({ inventoryId, cardId }) => Object.freeze({ inventoryId, cardId }));
    const updated = deckWithoutCharacters(previous, removedCards, catalog, removedDeckSlotCost(slotChanges, slotDefinitions));
    replaceDeckInventory(previous, updated, [...deckCollection.binder, ...restored], slotChanges);
  }

  function reconcileDeckSwap(ticket, catalog, { eventColors, slotChanges, slotFailures }) {
    const { avatar, deckCollection, deckChoices, slotInventory } = initialData;
    const previous = deckChoices.find(deck => deck.index === ticket.deckIndex);
    if (previous?.cards !== ticket.previousCards || avatar.id !== ticket.avatarId || playerId !== ticket.playerId
        || deckSwapBlock(previous, ticket.inventoryId, ticket.targetInventoryId, slotInventory, catalog, eventColors)) {
      throw new SessionError('protocol');
    }
    let deck = deckWithSwappedCharacters(previous, ticket.position, ticket.targetPosition);
    if (slotFailures.length) {
      // A returned card changes the equipment subtotal, including private combination costs.
      const { cost, ...known } = deck;
      deck = Object.freeze(known);
    }
    replaceDeckInventory(previous, deck, deckCollection.binder, slotChanges);
  }

  function replaceDeckInventory(previous, deck, binder, slotChanges = []) {
    const { avatar, deckCollection, deckChoices, selectedDeck } = initialData;
    initialData.deckChoices = Object.freeze(deckChoices.map(entry => entry === previous ? deck : entry));
    initialData.deckCollection = Object.freeze({
      deck: deckCollection.deck.index === deck.index ? deck : deckCollection.deck,
      binder: Object.freeze(binder),
    });
    if (selectedDeck?.index === deck.index) {
      initialData.selectedDeck = Object.freeze({ index: deck.index, name: deck.name, cards: deck.cards });
    }
    const questDeck = avatar.questDecks.find(({ index }) => index === deck.index);
    if (!deck.cards.length && questDeck) {
      avatar.questDecks = avatar.questDecks.filter(entry => entry !== questDeck);
    } else if (deck.cards.length && !questDeck) {
      avatar.questDecks = [...avatar.questDecks, { index: deck.index, name: deck.name }].sort((a, b) => a.index - b.index);
    }
    if (slotChanges.length) replaceLobbySlotInventory(applyDeckSlotMoves(initialData.slotInventory, slotChanges));
    publishAvatar();
  }

  async function saveLobbyWeaponBinderPositions(placements, { signal } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!Array.isArray(placements)) throw new SessionError('deck-slot-unavailable');
    if (placements.length === 0) return Object.freeze({ slotRows: Object.freeze([]), verified: true });
    if (!initialData) throw new SessionError('network');
    if (profileRequest || lobbyCommerce || lobbyItemUse || questRequest || questReturn
        || weaponSynthesisState === 'pending' || deckGrowthState === 'pending') throw new SessionError('busy');
    if (deckEditState || !initialData.slotInventory || !editableDeck(initialData.selectedDeck?.index ?? 1, true)) {
      throw new SessionError('deck-edit-unavailable');
    }

    const moves = [];
    const ids = new Set();
    for (const placement of placements) {
      const { inventoryId, cardPosition } = placement ?? {};
      const before = lobbySlots.get(inventoryId);
      if (!validQuestCardId(inventoryId) || ids.has(inventoryId) || consumedLobbyWeaponMaterials.has(inventoryId)
          || before?.kind !== LOBBY_WEAPON_SLOT || before.deckIndex !== 0
          || !Number.isInteger(before.deckPosition) || before.deckPosition < 0 || before.deckPosition > 127
          || !Number.isSafeInteger(cardPosition) || cardPosition < 0) {
        throw new SessionError('deck-slot-unavailable');
      }
      ids.add(inventoryId);
      // Flash's dirty flag survives a temporary move, even when the final placement matches the server.
      moves.push({ before, after: { ...before, deckPosition: 0, cardPosition } });
    }

    auth.assertOpen();
    const holderId = initialData.avatar.id;
    const sameStock = () => initialData?.avatar.id === holderId && initialData.slotInventory
      && moves.every(({ before }) => lobbySlots.get(before.inventoryId) === before);
    let sent = false;
    deckEditState = 'moving';
    try {
      return await withRegistrationChannel(lobby, signal, async (socket, editSignal) => {
        socket.assertOpen();
        const committed = [];
        let rejection = null;
        for (const move of moves) {
          if (!sameStock()) throw new SessionError('deck-slot-unavailable');
          rejection = await submitDeckSlotMove(socket, move, editSignal, () => { sent = true; });
          editSignal.throwIfAborted();
          if (rejection !== null) break;
          committed.push(move);
        }
        if (!sameStock()) throw new SessionError('protocol');
        if (committed.length) {
          replaceLobbySlotInventory(applyDeckSlotMoves(initialData.slotInventory, committed));
          publishAvatar();
        }
        sent = false;
        const slotRows = Object.freeze(committed.map(({ after }) => after));
        if (rejection !== null) {
          const error = new SessionError('deck-edit-rejected', rejection);
          error.slotRows = slotRows;
          throw error;
        }
        return Object.freeze({ slotRows, verified: true });
      });
    } catch (error) {
      if (!sent) throw error;
      deckEditState = 'uncertain';
      if (initialData) replaceLobbySlotInventory(null);
      throw new SessionError('deck-edit-uncertain');
    } finally {
      if (deckEditState === 'moving') deckEditState = undefined;
    }
  }

  async function editDeckSlot(inventoryId, { signal, deckIndex, deckPosition, kind, direction } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!initialData) throw new SessionError('network');
    if (questRequest || questReturn || profileRequest) throw new SessionError('busy');
    if (deckEditState || !Number.isInteger(deckIndex) || deckIndex < 1 || deckIndex > 127) {
      throw new SessionError('deck-edit-unavailable');
    }
    const deck = editableDeck(deckIndex, true);
    const slots = initialData.slotInventory;
    const card = slots?.find(row => row.inventoryId === inventoryId && row.kind === kind);
    const actor = deck?.cards.find(row => row.position === deckPosition);
    const equip = direction === 'equip';
    if (!card || !actor || (kind !== LOBBY_WEAPON_SLOT && kind !== LOBBY_EVENT_SLOT)
      || (!equip && direction !== 'unequip') || (equip ? card.deckIndex !== 0
        : card.deckIndex !== deckIndex || card.deckPosition !== deckPosition)) throw new SessionError('deck-slot-unavailable');

    const readsBinderLayout = !equip && kind === LOBBY_EVENT_SLOT;
    const binder = initialData.deckCollection.binder;
    const binderCardId = binder[0]?.cardId ?? null;
    const holderId = initialData.avatar.id;
    const stillCurrent = () => initialData?.avatar.id === holderId && initialData.slotInventory === slots
      && initialData.deckChoices.find(choice => choice.index === deckIndex) === deck
      && (!readsBinderLayout || initialData.deckCollection.binder === binder);
    const characterIds = new Set([actor.cardId]);
    if (readsBinderLayout && binderCardId !== null) characterIds.add(binderCardId);
    const slotIds = new Set([card.cardId]);
    if (kind === LOBBY_EVENT_SLOT) {
      for (const row of slots) {
        if (row.kind === kind && ((row.deckIndex === deckIndex && row.deckPosition === deckPosition)
            || (readsBinderLayout && row.deckIndex === 0 && row.deckPosition === 0))) slotIds.add(row.cardId);
      }
    }
    auth.assertOpen();
    for (const { socket } of channels) socket.assertOpen();
    let sent = false;
    deckEditState = 'moving';
    try {
      return await withRegistrationChannel(lobby, signal, async (socket, editSignal) => {
        const [catalog, slotCatalog] = await Promise.all([
          readDeckCharacterCatalog(characterIds, editSignal), readDeckSlotCatalog(kind, slotIds, editSignal),
        ]);
        const moves = stillCurrent() && planDeckSlotEdit(deck, slots,
          { inventoryId, kind, deckPosition, direction, binderCardId }, catalog, slotCatalog);
        if (!moves) throw new SessionError('deck-slot-unavailable');
        const committed = [];
        let rejection = null;
        for (const move of moves) {
          if (!stillCurrent()) throw new SessionError('protocol');
          rejection = await submitDeckSlotMove(socket, move, editSignal, () => { sent = true; });
          editSignal.throwIfAborted();
          if (rejection === null) committed.push(move);
          else {
            if (move.before.deckIndex !== 0) {
              // A genuine SC11 moves an existing deck row to the Binder at its previous coordinates.
              committed.push({ before: move.before, after: { ...move.before, deckIndex: 0 } });
            }
            break;
          }
        }
        if (!stillCurrent()) throw new SessionError('protocol');
        if (committed.length) {
          const costChange = committed.reduce((sum, { before, after }) => {
            const delta = Number(after.deckIndex === deckIndex) - Number(before.deckIndex === deckIndex);
            const cost = deckSlotCardCost(before, slotCatalog.get(before.cardId));
            if (cost === null) throw new SessionError('protocol');
            return sum + delta * cost;
          }, 0);
          const newCost = deck.cost + costChange;
          const updated = Number.isSafeInteger(newCost) && newCost >= 0 && costChange
            ? Object.freeze({ ...deck, cost: newCost }) : deck;
          replaceDeckInventory(deck, updated, initialData.deckCollection.binder, committed);
        }
        sent = false;
        const slotRows = Object.freeze(committed.map(({ after }) => after));
        if (rejection !== null) {
          const error = new SessionError('deck-edit-rejected', rejection);
          error.slotRows = slotRows;
          throw error;
        }
        return Object.freeze({ inventoryId, cardId: card.cardId, kind, direction, deckIndex, deckPosition, slotRows, verified: true });
      });
    } catch (error) {
      if (!sent) throw error;
      deckEditState = 'uncertain';
      if (initialData) replaceLobbySlotInventory(null);
      throw new SessionError('deck-edit-uncertain');
    } finally {
      if (deckEditState === 'moving') deckEditState = undefined;
    }
  }

  function deckWriteMoves(ticket, mode, catalog, eventColors, removedCards) {
    if (!catalog) return null;
    const { inventoryId, cardId, deckIndex, position, previousCards, targetInventoryId, targetPosition } = ticket;
    if (mode === 'append') {
      return canAppendDeckCharacter(catalog.get(cardId), previousCards.map(row => catalog.get(row.cardId)))
        ? [[inventoryId, deckIndex, position]] : null;
    }
    const deck = initialData.deckChoices.find(choice => choice.index === deckIndex);
    if (deck?.cards !== previousCards) return null;
    const slots = initialData.slotInventory;
    if (mode === 'remove') {
      // Flash clamps the Binder's local position -1 to 0 before sending CS5.
      const expected = ticket.returnedInventoryIds;
      if (!removedCards || (expected && (expected.length !== removedCards.length
        || !removedCards.every((card, index) => expected[index] === card.inventoryId)))) return null;
      return removedCards.map(card => [card.inventoryId, 0, 0]);
    }
    // Flash marks the dragged card dirty first and the displaced card second.
    return deckSwapBlock(deck, inventoryId, targetInventoryId, slots, catalog, eventColors) ? null : [
      [inventoryId, deckIndex, targetPosition], [targetInventoryId, deckIndex, position],
    ];
  }

  async function writeDeckCard(ticket, { signal, mode = 'append', reconcile }) {
    auth.assertOpen();
    for (const { socket } of channels) socket.assertOpen();
    let sent = false;
    let slotSent = false;
    let removalAffectsSlots = false;
    deckEditState = 'moving';
    try {
      return await withRegistrationChannel(lobby, signal, async (socket, editSignal) => {
        const ids = new Set([ticket.cardId, ...ticket.previousCards.map(row => row.cardId)]);
        const removalInventory = mode === 'remove' ? initialData.slotInventory : undefined;
        const removalBinder = mode === 'remove' ? initialData.deckCollection.binder : undefined;
        const deckEvents = removalInventory?.filter(row => row.kind === LOBBY_EVENT_SLOT && row.deckIndex === ticket.deckIndex) ?? [];
        const binderCardId = deckEvents.length ? removalBinder[0]?.cardId ?? null : null;
        if (binderCardId !== null) ids.add(binderCardId);
        const catalog = await readDeckCharacterCatalog(ids, editSignal);
        const readSlots = () => initialData?.slotInventory?.filter(row => row.deckIndex === ticket.deckIndex);
        const priorSlots = mode === 'swap' ? readSlots() : undefined;
        const slotsStable = () => {
          if (mode === 'remove') return initialData.slotInventory === removalInventory && initialData.deckCollection.binder === removalBinder;
          const current = readSlots();
          return Boolean(priorSlots && current?.length === priorSlots.length && priorSlots.every(row => current.includes(row)));
        };
        const eventColors = priorSlots && await readDeckEventColors(priorSlots.filter(row => row.kind === 2).map(row => row.cardId), editSignal);
        const deck = initialData.deckChoices?.find(deck => deck.index === ticket.deckIndex);
        const removedCards = mode === 'remove' && catalog ? planDeckRosterRemoval(deck, ticket.inventoryId, removalInventory, catalog).cards : undefined;
        const moves = deckWriteMoves(ticket, mode, catalog, eventColors, removedCards);
        if (!moves) throw new SessionError('deck-card-unavailable');
        let equipment = [];
        let slotDefinitions;
        if (mode === 'swap') equipment = planDeckSlotSwap(deck, ticket.position, ticket.targetPosition, priorSlots, catalog, eventColors);
        if (mode === 'remove') {
          const returnedEvents = deckEvents.filter(row => removedCards.some(card => card.position === row.deckPosition));
          const removalColors = returnedEvents.length && await readDeckEventColors([...returnedEvents,
            ...removalInventory.filter(row => row.kind === LOBBY_EVENT_SLOT && row.deckIndex === 0 && row.deckPosition === 0),
          ].map(row => row.cardId), editSignal);
          equipment = planDeckRemovalEquipment(deck, removedCards, removalInventory, catalog, removalColors, binderCardId);
          if (equipment?.length) {
            removalAffectsSlots = true;
            slotDefinitions = new Map(await Promise.all([LOBBY_WEAPON_SLOT, LOBBY_EVENT_SLOT].map(async kind => {
              const cardIds = new Set(equipment.filter(({ before }) => before.kind === kind && before.deckIndex !== 0)
                .map(({ before }) => before.cardId));
              return [kind, await readDeckSlotCatalog(kind, cardIds, editSignal)];
            })));
          }
        }
        if (!equipment || (mode !== 'append' && !slotsStable())) throw new SessionError('deck-card-unavailable');
        const markSent = () => { sent = true; };
        for (const [index, [inventoryId, destination, position]] of moves.entries()) {
          if (mode === 'remove' && !slotsStable()) throw new SessionError('protocol');
          const rejection = await submitDeckCardMove(socket, inventoryId, destination, position, editSignal, markSent);
          editSignal.throwIfAborted();
          if (rejection !== null) {
            sent = index > 0;
            // Both writes are separately applied by Ruby. Restore the first only after a definitive second rejection.
            if (sent && mode === 'swap' && initialData?.avatar?.id === ticket.avatarId
                && playerId === ticket.playerId && slotsStable() && deckWriteMoves(ticket, mode, catalog, eventColors)) {
              const restore = await submitDeckCardMove(socket, ticket.inventoryId, ticket.deckIndex, ticket.position, editSignal, markSent);
              editSignal.throwIfAborted();
              sent = restore !== null;
            }
            throw new SessionError('deck-edit-rejected', rejection);
          }
        }
        const slotChanges = [];
        const slotFailures = [];
        for (const move of equipment) {
          if (!slotsStable()) throw new SessionError('protocol');
          const failure = await submitDeckSlotMove(socket, move, editSignal, () => { slotSent = true; });
          editSignal.throwIfAborted();
          if (failure === null) slotChanges.push(move);
          else {
            slotChanges.push({ before: move.before, after: { ...move.before, deckIndex: 0 } });
            slotFailures.push(Object.freeze({ inventoryId: move.before.inventoryId, code: failure }));
          }
        }
        if (reconcile) {
          // A verified avatar-bound Lobby sends SC34 before SC67 on failure. The ordered Pong fences both.
          if (mode !== 'append' && !slotsStable()) throw new SessionError('protocol');
          reconcile(ticket, catalog, { eventColors, removedCards, slotChanges, slotFailures, slotDefinitions });
          deckEditState = undefined;
          const outcome = { ...ticket, verified: true };
          if (mode !== 'append') {
            outcome.slotRows = Object.freeze(slotChanges.map(move => move.after));
            outcome.slotFailures = Object.freeze(slotFailures);
          }
          if (removedCards) outcome.returnedCards = Object.freeze(removedCards.slice());
          return Object.freeze(outcome);
        }
        deckEditState = 'pending-verification';
        return ticket;
      });
    } catch (error) {
      deckEditState = sent ? 'uncertain' : undefined;
      if (sent) {
        if ((slotSent || removalAffectsSlots) && initialData) replaceLobbySlotInventory(null);
        const unknown = new SessionError('deck-edit-uncertain');
        unknown.ticket = ticket;
        throw unknown;
      }
      throw error;
    }
  }

  function assertAvatarRegistration(expected, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!initialData) throw new SessionError('network');
    if (questRequest || questReturn || profileRequest) throw new SessionError('busy');
    if (registrationState !== expected) throw new SessionError('avatar-registration-unavailable');
    auth.assertOpen();
    for (const { socket } of channels) socket.assertOpen();
  }

  async function withRegistrationChannel(channel, signal, work, owner) {
    const controller = new AbortController();
    const requestSignal = controller.signal;
    const cancel = () => controller.abort(new SessionError('cancelled'));
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => controller.abort(new SessionError('timeout')), TIMEOUT);
    const task = (async () => {
      if (channel.heartbeat) await bounded(channel.heartbeat, requestSignal);
      requestSignal.throwIfAborted();
      return work(channel.socket, requestSignal);
    })();
    profileRequest = { channel, controller, task, owner };
    try {
      return await task;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      // The only concurrent profile-channel write is an AP potion attached to the finishing draw.
      const pendingPotion = lobbyItemUse;
      profileRequest = initialData && pendingPotion?.request && pendingPotion.draw === owner ? pendingPotion.request : null;
    }
  }

  function assertQuestDeckCurrent() {
    if (deckEditState === 'pending-verification' || deckEditState === 'uncertain') {
      throw new SessionError('deck-edit-unavailable');
    }
  }

  async function readFromQuest(read, signal, reconcile, onPushedReply) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (!initialData) throw new SessionError('network');
    assertQuestAvailable();
    auth.assertOpen();
    for (const { socket } of channels) socket.assertOpen();

    const controller = new AbortController();
    const cancel = () => controller.abort(new SessionError('cancelled'));
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => controller.abort(new SessionError('timeout')), TIMEOUT);
    const task = queryQuest(playerId, sessionKey, controller.signal, read, (reply, channel) => {
      if (channel.verified) {
        try {
          if (reply.command === QUEST_PART_GRANTED_REPLY) {
            recordAvatarPartEvent({ kind: 'part-grant', ...readAvatarPartGrantReply(reply), receivedAt: performance.now() });
            return true;
          }
          if (observeAchievementReply(reply, QUEST_ACHIEVEMENT_REPLIES, receiveSceneAchievement)) return true;
        } catch {
          return true;
        }
      }
      return onPushedReply?.(reply);
    });
    questRequest = { controller, task };
    try {
      const result = await task;
      controller.signal.throwIfAborted();
      return reconcile ? await reconcile(result) : result;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      questRequest = null;
    }
  }

  function closeQuestScene(scene) {
    scene.closeTask ??= (async () => {
      if (scene.state === 'return-uncertain') throw new SessionError('quest-return-uncertain');
      scene.state = 'closing';
      const operation = scene.operation;
      disposeQuestSceneOperations(scene, 'cancelled');
      if (operation) await operation.task.catch(() => {});
      await stopQuestSceneAdventure(scene, 'closed');
      const { socket, negotiationSent } = scene.channel;
      try {
        // Ruby's unbind also deletes the player registration after negotiation alone.
        if (negotiationSent) await socket.releaseQuest();
        else await socket.close();
      } catch {
        scene.state = 'return-uncertain';
        await socket.close();
        throw new SessionError('quest-return-uncertain');
      }
      if (questScene === scene) questScene = undefined;
    })();
    return scene.closeTask;
  }

  async function stopQuestSceneAdventure(scene, reason) {
    const current = scene.adventure;
    if (!current) return;
    current.nonCombatObserver?.stop();
    await current.battle?.stop(reason);
    const { inventoryId, deckIndex } = current.selected;
    // The peer owns its current terrain. Preserve the row and lock, but do not resume it on another peer.
    const row = questData?.rows.find((entry) => entry.inventoryId === inventoryId);
    if (scene.continuity) return;
    if (row?.deckIndex === deckIndex) delete row.deckIndex;
    boundQuestDecks.delete(inventoryId);
  }

  function maintainQuestScene() {
    const scene = questScene;
    if (scene?.state !== 'open' || scene.resumeOffer || scene.heartbeat || scene.operation || scene.landFence || scene.itemFenceUncertain) return;
    const { socket } = scene.channel;
    scene.heartbeat = socket.ask(3, [], [3], { allowOther: true }).then((pong) => pong.done()).catch((error) => {
      if (scene.state !== 'open') return;
      scene.state = 'return-uncertain';
      scene.failure = error.kind === 'timeout' ? 'expired' : 'network';
      return socket.close();
    }).finally(() => { scene.heartbeat = null; });
  }

  async function fenceQuestSceneLand(scene, signal) {
    const fence = Promise.resolve().then(async () => {
      // SC20 can arrive while the independent discovery still owns the same peer's Pong.
      if (scene.operation?.kind === 'discovery') await bounded(scene.operation.task, signal);
      if (scene.heartbeat) await bounded(scene.heartbeat, signal);
      if (questScene !== scene || scene.state !== 'open') throw new SessionError('network');
      if (scene.itemFenceUncertain) throw new SessionError('quest-item-uncertain');
      await finishQuestObservation(scene.channel.socket, signal);
    });
    scene.landFence = fence;
    try {
      await fence;
    } finally {
      if (scene.landFence === fence) {
        scene.landFence = null;
        scheduleQuestDiscovery(scene);
      }
    }
  }

  function disposeQuestSceneOperations(scene, reason) {
    clearTimeout(scene.discoveryTimer);
    scene.operation?.controller.abort(new SessionError(reason));
    for (const subscription of scene.subscriptions) subscription.unsubscribe();
  }

  function questSceneRow(scene, row) {
    const snapshot = { ...row };
    const dueAt = questDiscoveryDue(row, questData.receivedAt);
    if (dueAt !== null) snapshot.dueAt = dueAt;
    const sender = scene.senders.get(row.inventoryId);
    if (sender?.questId === row.questId) snapshot.senderName = sender.name;
    if (row.status === QUEST_NEW && questConfirmations.get(row.inventoryId) === row.questId
        && scene.confirming !== row.inventoryId) snapshot.confirmationState = 'uncertain';
    return Object.freeze(snapshot);
  }

  function publishQuestScene(scene) {
    if (scene.state !== 'open' || !initialData) return;
    const staleDeck = ['pending-verification', 'uncertain'].includes(deckEditState);
    const decks = staleDeck ? [] : initialData.avatar.questDecks;
    const deckChoices = staleDeck ? [] : initialData.deckChoices;
    const inAdventure = activeSceneAdventure(scene);
    const selectedDeck = staleDeck ? null : initialData.selectedDeck;
    const readyDeck = selectedDeck?.cards.some(({ position }) => position === 0)
      && decks.some(({ index }) => index === selectedDeck.index);
    const deckSelectionState = scene.operation?.kind === 'deck-select' ? 'busy' : deckSelectionUncertain ? 'uncertain'
      : inAdventure ? 'unavailable'
      : initialData.selectedDeck && deckChoices?.length ? 'ready' : 'unavailable';
    const searchState = scene.operation?.kind === 'search' ? 'busy'
      : searchUncertain ? 'uncertain' : scene.operation || inAdventure ? 'busy' : 'ready';
    const startState = scene.operation?.kind === 'start' ? 'busy' : questStartUncertain ? 'uncertain'
      : inAdventure || deckSelectionUncertain || !readyDeck ? 'unavailable'
      : scene.operation ? 'busy' : 'ready';
    const battleOperation = scene.operation?.kind.startsWith('battle-') ? scene.operation.kind.slice(7) : null;
    const adventureSnapshot = questSceneAdventureSnapshot(scene.adventure, battleOperation);
    const snapshot = Object.freeze({
      ...questData,
      rows: Object.freeze(questData.rows.map((row) => questSceneRow(scene, row))),
      questDecks: Object.freeze(decks.map((deck) => Object.freeze({ ...deck }))),
      questDeckWounds: Object.freeze(staleDeck ? [] : [...questDeckWounds.values()]),
      selectedDeck: inAdventure && scene.adventure.deck ? scene.adventure.deck : selectedDeck,
      deckChoices: deckChoices?.length ? deckChoices : Object.freeze([]),
      deckSelectionState,
      tutorialQuestFlag: initialData.tutorialQuestProgress?.tutorialQuestFlag ?? null,
      tutorialQuestClearNum: initialData.tutorialQuestProgress?.tutorialQuestClearNum ?? null,
      energy: initialData.avatar.energy,
      searchState,
      startState,
      operation: scene.operation?.kind ?? null,
      adventure: adventureSnapshot,
      outcome: adventureSnapshot?.battle?.outcome ?? scene.lastOutcome ?? null,
    });
    scene.snapshot = snapshot;
    for (const { listener } of scene.subscriptions) {
      try {
        void Promise.resolve(listener(snapshot)).catch(() => {});
      } catch {
        // Rendering callbacks cannot interrupt the retained service.
      }
    }
  }

  async function runQuestSceneOperation(scene, kind, signal, work, deadline = TIMEOUT) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    if (scene.itemFenceUncertain) throw new SessionError('quest-item-uncertain');
    if (scene.operation) throw new SessionError('busy');
    const controller = new AbortController();
    const cancel = () => controller.abort(new SessionError('cancelled'));
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => controller.abort(new SessionError('timeout')), deadline);
    const operation = { controller, kind };
    scene.operation = operation;
    operation.task = Promise.resolve().then(async () => {
      if (scene.heartbeat) await bounded(scene.heartbeat, controller.signal);
      controller.signal.throwIfAborted();
      return work(scene.channel.socket, controller.signal);
    });
    publishQuestScene(scene);
    try {
      return await operation.task;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      scene.operation = null;
      if (scene.state === 'open') {
        scheduleQuestDiscovery(scene);
        publishQuestScene(scene);
      }
    }
  }

  async function acknowledgeQuestScene(scene, inventoryId, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !questData) throw new SessionError('network');
    const index = questData.rows.findIndex((row) => row.inventoryId === inventoryId);
    const row = questData.rows[index];
    if (!row?.questId || ![QUEST_NEW, QUEST_UNSOLVED, QUEST_IN_PROGRESS, QUEST_PRESENTED].includes(row.status)) {
      throw new SessionError('quest-confirm-unavailable');
    }
    if (row.status !== QUEST_NEW) return questSceneRow(scene, row);
    if (activeSceneAdventure(scene)) throw new SessionError('quest-adventure-active');
    if (scene.operation) throw new SessionError('busy');
    if (questConfirmations.has(inventoryId)) throw new SessionError('quest-confirm-uncertain');
    if (deckSelectionUncertain) throw new SessionError('deck-select-uncertain');
    const deck = scene.snapshot.selectedDeck;
    if (!deck) throw new SessionError('quest-confirm-unavailable');

    return runQuestSceneOperation(scene, 'acknowledge', signal, async (socket, questSignal) => {
      try {
        const confirmed = await sendQuestConfirmation(socket, questSignal, row, deck.index, () => {
          questConfirmations.set(inventoryId, row.questId);
          scene.confirming = inventoryId;
        });
        questSignal.throwIfAborted();
        socket.assertOpen();
        questData.rows[index] = confirmed;
        questConfirmations.delete(inventoryId);
        return questSceneRow(scene, confirmed);
      } catch (error) {
        if (questConfirmations.has(inventoryId)) throw new SessionError('quest-confirm-uncertain');
        throw error;
      } finally {
        scene.confirming = undefined;
      }
    });
  }

  async function selectQuestSceneDeck(scene, delta, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    if (scene.operation || profileRequest) throw new SessionError('busy');
    if (activeSceneAdventure(scene)) throw new SessionError('quest-adventure-active');
    if (deckSelectionUncertain) throw new SessionError('deck-select-uncertain');
    const { deckChoices, selectedDeck } = scene.snapshot;
    const current = deckChoices.findIndex(({ index }) => index === selectedDeck?.index);
    if ((delta !== -1 && delta !== 1) || current < 0) throw new SessionError('deck-select-unavailable');
    const requested = deckChoices[(current + delta + deckChoices.length) % deckChoices.length].index;

    return runQuestSceneOperation(scene, 'deck-select', signal, async (_socket, questSignal) => {
      try {
        return await withRegistrationChannel(lobby, questSignal, async (socket, lobbySignal) => {
          const reply = await socket.ask(LOBBY_SELECT_DECK_REQUEST, [requested], [LOBBY_SELECT_DECK_REPLY], {
            signal: lobbySignal, allowOther: true, onSend() { deckSelectionUncertain = true; },
          });
          const index = reply.int();
          reply.done();
          const deck = deckChoices.find((choice) => choice.index === index);
          if (!deck) throw new SessionError('protocol');
          lobbySignal.throwIfAborted();
          socket.assertOpen();
          initialData.selectedDeck = Object.freeze({ index, name: deck.name, cards: deck.cards });
          deckSelectionUncertain = false;
          return index;
        });
      } catch (error) {
        if (deckSelectionUncertain) throw new SessionError('deck-select-uncertain');
        throw error;
      }
    });
  }

  function updateQuestDeckStatus(index, status) {
    questDeckWounds.delete(index);
    if (!initialData.deckChoices?.some((deck) => deck.index === index)) return;
    initialData.deckChoices = Object.freeze(initialData.deckChoices.map((deck) => (
      deck.index === index ? Object.freeze({ ...deck, status }) : deck
    )));
  }

  function applyQuestStart(index, selected, deck, result) {
    questStartUncertain = false;
    if (result.rejection !== undefined) {
      if (result.deleted) questData.rows.splice(index, 1);
      throw new SessionError('quest-start-rejected', result.rejection);
    }
    const { energy, energyRemainingSeconds, energyReceivedAt } = result;
    const { index: deckIndex } = deck;
    const row = { ...result.row, deckIndex };
    const { avatar } = initialData;
    questData.rows[index] = row;
    Object.assign(avatar, { energy, energyRemainingSeconds, energyReceivedAt });
    avatar.questDecks = avatar.questDecks.filter(({ index }) => index !== deckIndex);
    updateQuestDeckStatus(deckIndex, 1); // Original CDS_QUEST, proven after the Quest Pong.
    boundQuestDecks.set(selected.inventoryId, { ...deck });
    return { row, energy, deckIndex };
  }

  async function startQuestScene(scene, inventoryId, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    if (scene.operation) throw new SessionError('busy');
    if (questStartUncertain) throw new SessionError('quest-start-uncertain');
    if (deckSelectionUncertain) throw new SessionError('deck-select-uncertain');
    if (questConfirmations.has(inventoryId)) throw new SessionError('quest-confirm-uncertain');
    const index = questData.rows.findIndex((row) => row.inventoryId === inventoryId);
    const selected = questData.rows[index];
    const deck = scene.snapshot.selectedDeck;
    const readyDeck = scene.snapshot.questDecks.find((choice) => choice.index === deck?.index);
    if (activeSceneAdventure(scene) || !isStartableQuest(selected, true) || !readyDeck
        || !deck.cards.some(({ position }) => position === 0)) throw new SessionError('quest-start-unavailable');

    return runQuestSceneOperation(scene, 'start', signal, async (socket, questSignal) => {
      const ownedEnergy = scene.energyOwned;
      try {
        const result = await sendQuestStart(socket, questSignal, selected, deck.index, () => {
          questStartUncertain = true;
          ownQuestEnergy(scene);
        });
        questSignal.throwIfAborted();
        socket.assertOpen();
        if (result.rejection !== undefined) scene.energyOwned = ownedEnergy;
        const started = applyQuestStart(index, selected, readyDeck, result);
        scene.adventure = { selected: started.row, deck, state: 'started', slot: null, run: questRun() };
        scene.lastOutcome = null;
        publishAvatar();
        return { ...started, row: questSceneRow(scene, started.row) };
      } catch (error) {
        if (questStartUncertain) throw new SessionError('quest-start-uncertain');
        throw error;
      }
    });
  }

  // Sends a Quest command whose original reply is SC22 for the row, then SC24 when `finished` is asked for.
  async function sendQuestRemoval(socket, signal, command, fields, inventoryId, finished) {
    let deleted = false;
    let finish = null;
    let settle;
    let fail;
    const receipt = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
    const unsubscribe = socket.observe([QUEST_DELETED_REPLY, QUEST_FINISH_REPLY], (reply) => {
      try {
        if (reply.command === QUEST_DELETED_REPLY) {
          if (readQuestDeletedReply(reply) !== inventoryId) return;
          if (deleted) throw new SessionError('protocol');
          deleted = true;
          if (!finished) settle();
        } else {
          const update = readQuestFinishReply(reply);
          if (update.inventoryId !== inventoryId) return;
          if (!finished || !deleted || finish) throw new SessionError('protocol');
          finish = update;
          settle();
        }
      } catch {
        fail(new SessionError('protocol'));
      }
    });
    try {
      signal.throwIfAborted();
      socket.send(command, fields);
      await bounded(receipt, signal);
      return finish;
    } finally {
      unsubscribe();
    }
  }

  // QuestCommandImage#dropClickHandler (a listed Quest) and QuestItem#clickHandler (a Quest still being searched
  // for) both confirm, then QuestCtrl#deleteQuest sends cs_quest_delete.
  async function dropQuestScene(scene, inventoryId, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !questData) throw new SessionError('network');
    const row = questData.rows.find((entry) => entry.inventoryId === inventoryId);
    if (![QUEST_NEW, QUEST_UNSOLVED, QUEST_PENDING, QUEST_PRESENTED].includes(row?.status)) {
      throw new SessionError('quest-drop-unavailable');
    }
    if (activeSceneAdventure(scene)) throw new SessionError('quest-adventure-active');
    if (scene.operation) throw new SessionError('busy');
    return runQuestSceneOperation(scene, 'drop', signal, async (socket, questSignal) => {
      try {
        await sendQuestRemoval(socket, questSignal, QUEST_DELETE_REQUEST, [inventoryId], inventoryId, false);
      } catch (error) {
        if (error.kind === 'cancelled') throw error;
        throw new SessionError('quest-drop-uncertain');
      }
      const index = questData.rows.findIndex((entry) => entry.inventoryId === inventoryId);
      if (index >= 0) questData.rows.splice(index, 1);
      questConfirmations.delete(inventoryId);
      return inventoryId;
    });
  }

  // FriendListContainer#clickSend confirms, then QuestCtrl#sendQuest sends cs_send_quest(friend avatar, row) and
  // closes the panel at once. Ruby answers SC4 for the AP spent and SC22 for the row, or only sc_error_no.
  async function presentQuestScene(scene, inventoryId, avatarId, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData || !questData) throw new SessionError('network');
    const row = questData.rows.find((entry) => entry.inventoryId === inventoryId);
    if (![QUEST_NEW, QUEST_UNSOLVED, QUEST_PRESENTED].includes(row?.status) || !Number.isInteger(avatarId) || avatarId < 1
        || avatarId > 0x7fffffff) throw new SessionError('quest-present-unavailable');
    if (activeSceneAdventure(scene)) throw new SessionError('quest-adventure-active');
    if (scene.operation) throw new SessionError('busy');
    return runQuestSceneOperation(scene, 'present', signal, async (socket, questSignal) => {
      let energy = null;
      let settle;
      let fail;
      const receipt = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
      const unsubscribe = socket.observe([QUEST_ENERGY_REPLY, QUEST_DELETED_REPLY, QUEST_ERROR_REPLY], (reply) => {
        try {
          if (reply.command === QUEST_ENERGY_REPLY) {
            if (energy) throw new SessionError('protocol');
            energy = { ...readQuestEnergyReply(reply), energyReceivedAt: performance.now() };
          } else if (reply.command === QUEST_DELETED_REPLY) {
            if (readQuestDeletedReply(reply) === inventoryId) settle({ sent: true });
          } else {
            const code = readQuestErrorReply(reply);
            if (energy) throw new SessionError('protocol');
            settle({ rejection: code });
          }
        } catch {
          fail(new SessionError('protocol'));
        }
      });
      let result;
      try {
        questSignal.throwIfAborted();
        socket.send(QUEST_SEND_REQUEST, [avatarId, inventoryId]);
        result = await bounded(receipt, questSignal);
      } catch (error) {
        if (error.kind === 'cancelled') throw error;
        throw new SessionError('quest-present-uncertain');
      } finally {
        unsubscribe();
      }
      if (result.rejection !== undefined) throw new SessionError('quest-present-rejected', result.rejection);
      const index = questData.rows.findIndex((entry) => entry.inventoryId === inventoryId);
      if (index >= 0) questData.rows.splice(index, 1);
      questConfirmations.delete(inventoryId);
      if (energy) {
        ownQuestEnergy(scene);
        Object.assign(initialData.avatar, { energy: energy.energy, energyRemainingSeconds: energy.remainingSeconds,
          energyReceivedAt: energy.energyReceivedAt });
        publishAvatar();
      }
      return { inventoryId, avatarId };
    });
  }

  // QuestCommandImage#quitClickHandler confirms, then QuestCtrl#quitQuest sends cs_quest_abort with the deck the
  // Quest panel shows. Ruby quest_all_clear releases that deck only while it is CDS_QUEST, deletes the row (SC22) and
  // answers sc_quest_finish(RESULT_LOSE).
  async function abortQuestScene(scene, inventoryId, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData || !questData) throw new SessionError('network');
    if (scene.operation) throw new SessionError('busy');
    const current = scene.adventure;
    const deckIndex = current?.selected.deckIndex;
    if (current?.selected.inventoryId !== inventoryId || !['started', 'between-lands'].includes(current.state)
        || current.battle?.busy || !Number.isInteger(deckIndex)) throw new SessionError('quest-abort-unavailable');
    return runQuestSceneOperation(scene, 'abort', signal, async (socket, questSignal) => {
      current.nonCombatObserver?.stop();
      await current.battle?.stop('closed');
      let finish;
      try {
        finish = await sendQuestRemoval(socket, questSignal, QUEST_ABORT_REQUEST, [inventoryId, signedByte(deckIndex)],
          inventoryId, true);
      } catch {
        current.state = 'uncertain';
        throw new SessionError('quest-abort-uncertain');
      }
      const index = questData.rows.findIndex((entry) => entry.inventoryId === inventoryId);
      if (index >= 0) questData.rows.splice(index, 1);
      const bound = boundQuestDecks.get(inventoryId);
      boundQuestDecks.delete(inventoryId);
      const deck = initialData.deckChoices?.find(({ index: choice }) => choice === deckIndex);
      const { avatar } = initialData;
      if (deck?.status === 1) {
        if (!avatar.questDecks.some(({ index: ready }) => ready === deckIndex)) {
          const entry = bound?.index === deckIndex ? bound : { index: deckIndex, name: deck.name };
          avatar.questDecks = [...avatar.questDecks, entry].sort((first, second) => first.index - second.index);
        }
        updateQuestDeckStatus(deckIndex, 0); // Original CDS_NONE from clear_quest_deck.
      }
      scene.adventure = null;
      scene.lastOutcome = null;
      publishAvatar();
      return { inventoryId, result: finish.result };
    });
  }

  async function abandonQuestScene(scene, checkpoint, signal, current) {
    const { inventoryId, deckIndex } = checkpoint;
    return runQuestSceneOperation(scene, 'abandon', signal, async (socket, active) => {
      if (current && (scene.adventure !== current || current.state !== 'encounter'
          || !scene.clock?.paused || current.battle.outcome || current.battle.busy)) {
        throw new SessionError('quest-abort-unavailable');
      }
      try {
        const reply = await socket.ask(QUEST_ABANDON_COMMAND, [], [QUEST_ABANDON_COMMAND],
          { signal: active, allowOther: true });
        const result = readQuestContinuity(reply);
        if (!result.abandoned || result.inventoryId !== inventoryId || result.deckIndex !== deckIndex) {
          throw new SessionError('quest-abort-uncertain');
        }
      } catch (error) {
        // A lost acknowledgement can follow a committed abandonment. Reload the server's state.
        if (current && !signal?.aborted) void socket.close();
        throw error;
      }

      await current?.battle.stop('closed');
      questData.rows = questData.rows.filter(row => row.inventoryId !== inventoryId);
      const deck = initialData.deckChoices?.find(deck => deck.index === deckIndex);
      if (deck?.status === 1) {
        const { avatar } = initialData;
        if (!avatar.questDecks.some(deck => deck.index === deckIndex)) {
          avatar.questDecks = [...avatar.questDecks, { index: deckIndex, name: deck.name }].sort((a, b) => a.index - b.index);
        }
        updateQuestDeckStatus(deckIndex, 0);
      }
      questDeckWounds.delete(deckIndex);
      boundQuestDecks.delete(inventoryId);
      scene.adventure = null;
      scene.lastOutcome = null;
      scene.clock = null;
      scene.resumeOffer = null;
      publishAvatar();
    });
  }

  function attachQuestBattle(scene, current, socket, slot, encounter, run, ownCardLevel1Id) {
    const { selected } = current;
    current.battle = observeQuestBattle(socket, selected, slot, encounter, run, (receipt) => {
      if (current.replaying) return { ...receipt, deltas: {}, deckRestored: null };
      const settlement = reconcileQuestSettlement(selected, receipt);
      if (initialData) publishAvatar();
      return settlement;
    }, () => {
      if (current.replaying) return;
      if (['between-lands', 'terrain-reward'].includes(current.state) && current.battle.outcome?.state !== 'land-cleared') {
        scene.lastOutcome = current.battle.outcome;
        current.state = 'uncertain';
      }
      publishQuestScene(scene);
    }, {
      fence: (signal) => current.replaying ? Promise.resolve() : fenceQuestSceneLand(scene, signal),
      clock: () => scene.clock,
      isAbandoning: () => scene.operation?.kind === 'abandon',
      reconcile: (receipt) => current.replaying ? { ...receipt, deltas: {}, deckRestored: null }
        : reconcileSceneLandProgress(scene, current, receipt),
      itemInventory: rewardItemInventory,
      ownCardLevel1Id,
      mapBefore: { questFlag: questData.questFlag, questClearNum: questData.questClearNum },
      knowsCard: hasCharacterInventory,
      claimReward(receipt) {
        if (questScene !== scene || scene.adventure !== current || current.state !== 'encounter') {
          throw new SessionError('protocol');
        }
        if (current.replaying) return;
        reconcileQuestRewards(receipt);
        publishAvatar();
      },
    });
  }

  async function setQuestBattlePause(scene, paused, signal) {
    const current = scene.adventure;
    if (current?.state !== 'encounter' || current.battle.outcome) throw new SessionError('quest-battle-unavailable');
    if (!paused && document.hidden) {
      await bounded(new Promise(resolve => {
        const shown = () => {
          if (!document.hidden) {
            document.removeEventListener('visibilitychange', shown);
            resolve();
          }
        };
        document.addEventListener('visibilitychange', shown, { signal });
      }), signal, null);
    }
    return runQuestSceneOperation(scene, paused ? 'pause' : 'resume', signal, async (socket, active) => {
      const command = paused ? QUEST_PAUSE_COMMAND : QUEST_RESUME_COMMAND;
      const fields = !paused && scene.clock?.pauseKind === 'background' ? [signedByte(1)] : [];
      const reply = await socket.ask(command, fields, [QUEST_CONTINUITY_CLOCK], {
        signal: active, allowOther: true, accepts: reply => readQuestContinuity(reply).request === command,
      });
      scene.clock = readQuestBattleClock(reply);
      return scene.clock.paused;
    });
  }

  function trackQuestVisibility(scene) {
    const { socket } = scene.channel;
    const controller = new AbortController();
    const { signal } = controller;
    let hidden = false;
    let heartbeat;
    function send(command, fields) {
      try {
        socket.send(command, fields);
      } catch {
        void socket.close();
      }
    }
    function checkConnection() {
      if (document.hidden || scene.state !== 'open') return;
      if (performance.now() - scene.lastQuestPong >= QUEST_HEARTBEAT_TIMEOUT) {
        void socket.close();
        return;
      }
      send(QUEST_HEARTBEAT_COMMAND, []);
    }
    function syncVisibility() {
      if (document.hidden) {
        if (!hidden) send(QUEST_PAUSE_COMMAND, [signedByte(1)]);
        hidden = true;
      } else {
        if (hidden && !scene.resumeOffer) send(QUEST_RESUME_COMMAND, [signedByte(1)]);
        hidden = false;
        scene.lastQuestPong = performance.now();
        checkConnection();
      }
    }
    scene.lastQuestPong = performance.now();
    document.addEventListener('visibilitychange', syncVisibility, { signal });
    window.addEventListener('pageshow', syncVisibility, { signal });
    heartbeat = setInterval(checkConnection, QUEST_HEARTBEAT_INTERVAL);
    void socket.closed.then(() => {
      clearInterval(heartbeat);
      controller.abort();
    });
    syncVisibility();
  }

  async function restoreQuestAdventure(scene, { checkpoint, battle, paused, manualPause, journalAvailable, progress, damage }, entries, signal) {
    if (!checkpoint) return;
    const { inventoryId, questId, deckIndex, slot, previousProgress } = checkpoint;
    const row = questData.rows.find(row => row.inventoryId === inventoryId && row.questId === questId
      && row.status === QUEST_IN_PROGRESS);
    const deck = initialData.deckChoices?.find(deck => deck.index === deckIndex);
    if (!row && !battle) return;
    if (!deck) throw new SessionError('quest-resume-unavailable');
    const selected = { ...(row ?? { inventoryId, questId, status: QUEST_IN_PROGRESS }), deckIndex };
    const run = questRun();
    run.positions = await readQuestRoute(questId, signal);
    if (!run.positions) throw new SessionError('quest-resume-unavailable');
    if (row) {
      row.deckIndex = deckIndex;
      boundQuestDecks.set(inventoryId, { index: deckIndex, name: deck.name });
    }
    const current = { selected, deck, slot, run, state: 'started' };
    if (battle) {
      if (!journalAvailable) throw new SessionError('quest-resume-unavailable');
      let encounter;
      let duel;
      for (const entry of entries) {
        if (entry[0]) continue;
        const reply = readReply(entry.subarray(1));
        if (reply.command === QUEST_ENCOUNTER_REPLY) encounter = readQuestEncounterReply(reply);
        if (reply.command === QUEST_DUEL_START_REPLY) duel = readQuestDuelStartReply(reply);
        if (encounter && duel) break;
      }
      if (!duel || !encounter || run.positions.get(slot)?.stage !== encounter.stage) throw new SessionError('quest-resume-unavailable');
      current.encounter = freezeQuestEncounter({ ...encounter, duel, key: `${inventoryId}:${slot}`,
        receivedAt: performance.now(), restored: true, manualPause, paused });
      current.state = 'encounter';
      current.replaying = true;
      run.progress = previousProgress;
      run.damage = encounter.playerDamage.slice();
      if (!row) questData.rows.push(selected);
      scene.adventure = current;
      const firstLand = run.positions.get(slot);
      const ownCard = firstLand.ownCardTreasure ? await readQuestVanguardReward(deck, signal) : null;
      attachQuestBattle(scene, current, scene.channel.socket, slot, current.encounter, run, ownCard);
      await current.battle.restoreJournal(entries, signal);
      current.replaying = false;
    } else {
      run.progress = progress ?? previousProgress;
      run.damage = Array.isArray(damage) ? damage : null;
      // Some Quest items reset progress while the connection still has the
      // last land selected. The persisted bitmask decides what was completed.
      current.slot = slot !== null && (run.progress & (1 << slot))
        ? slot : [...run.positions.keys()].filter(land => run.progress & (1 << land)).sort((a, b) => b - a)[0] ?? null;
      if (current.slot !== null) {
        current.nextLands = nextSceneLands(run.positions, current.slot, run.progress);
        current.state = 'between-lands';
      }
    }
    if (run.damage && row) rememberQuestDeckWounds({ deckIndex, status: QUEST_IN_PROGRESS, damage: run.damage });
    scene.adventure = current;
  }

  async function enterQuestSceneLand(scene, slot, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    if (scene.operation) throw new SessionError('busy');
    const current = scene.adventure;
    if (current?.state === 'uncertain') throw new SessionError('quest-land-uncertain');
    const continuing = current?.state === 'between-lands';
    if (!validQuestSlot(slot) || (!continuing && (current?.state !== 'started' || slot > 2))) {
      throw new SessionError('quest-land-unavailable');
    }
    const { selected, state: previousState, battle: previousBattle } = current;
    const previousObserver = previousBattle ?? current.nonCombatObserver;
    return runQuestSceneOperation(scene, 'land', signal, async (socket, questSignal) => {
      const priorRun = current.run;
      let run = priorRun;
      let firstLand;
      if (continuing) {
        const outcome = previousBattle?.outcome;
        const nextLands = previousBattle ? outcome?.nextLands : current.nextLands;
        if (current.state !== 'between-lands' || (previousBattle && outcome?.state !== 'land-cleared')
            || !nextLands?.some((land) => land.slot === slot)) throw new SessionError('quest-land-unavailable');
        run = { ...questRun(), positions: priorRun.positions, progress: priorRun.progress, damage: priorRun.damage };
        firstLand = run.positions.get(slot);
      } else {
        const catalogSignal = AbortSignal.any([questSignal, AbortSignal.timeout(3500)]);
        run.positions = await readQuestRoute(selected.questId, catalogSignal).catch(() => null);
        questSignal.throwIfAborted();
        const first = [2, 1, 0].find((candidate) => run.positions?.has(candidate));
        if (first === slot) firstLand = run.positions.get(first);
      }
      if (!firstLand || firstLand.stage === null || firstLand.nextMask === null) {
        throw new SessionError('quest-land-unavailable');
      }
      let ownCardLevel1Id = null;
      if (firstLand.ownCardTreasure) {
        if (current.deck?.index !== selected.deckIndex) throw new SessionError('quest-reward-unavailable');
        ownCardLevel1Id = await readQuestVanguardReward(current.deck, questSignal);
        questSignal.throwIfAborted();
        if (current.state !== previousState) throw new SessionError('quest-land-uncertain');
        if (!ownCardLevel1Id) throw new SessionError('quest-reward-unavailable');
      }
      const previousProgress = run.progress ?? 0;
      const peaceful = Boolean(firstLand.emptyTerrain || firstLand.fixedGemTreasure || firstLand.fixedTerrainGrant);
      const opensPassage = firstLand.nextMask > 0 && peaceful;
      const passageNext = opensPassage ? nextSceneLands(run.positions, slot, previousProgress | (1 << slot)) : null;
      if (opensPassage && !passageNext.length) {
        throw new SessionError('quest-land-unavailable');
      }

      let dispatched = false;
      try {
        const result = await submitQuestLand(socket, questSignal, selected, slot, () => {
          dispatched = true;
          current.state = 'entering';
          publishQuestScene(scene);
        }, (encounter) => {
          if (!sameValues(current.deck.cards.map(({ cardId }) => cardId), encounter.playerCardIds)
              || (continuing && run.damage && !sameValues(run.damage, encounter.playerDamage))) {
            throw new SessionError('protocol');
          }
          if (continuing) run.damage ??= encounter.playerDamage.slice();
          attachQuestBattle(scene, current, socket, slot, encounter, run, ownCardLevel1Id);
          void previousObserver?.stop('closed');
          current.nonCombatObserver = null;
        }, {
          firstLand, previousProgress, expectBattle: continuing && !peaceful,
          emptyTerrain: firstLand.emptyTerrain, fixedGemTreasure: firstLand.fixedGemTreasure,
          fixedTerrainGrant: firstLand.fixedTerrainGrant, knowsCard: hasCharacterInventory,
          strictTerrain: Boolean(peaceful || current.nonCombatObserver || current.fixedGemTreasure || current.cardTreasure),
          onArrival() {
            current.slot = slot;
            publishQuestScene(scene);
          },
        });
        questSignal.throwIfAborted();
        socket.assertOpen();
        if (result.rejection !== undefined) {
          current.state = result.deleted ? 'uncertain' : previousState;
          if (result.deleted) questData.rows = questData.rows.filter(({ inventoryId }) => inventoryId !== selected.inventoryId);
          throw new SessionError('quest-land-rejected', result.rejection);
        }
        current.encounter = result.encounter ? freezeQuestEncounter({ ...result.encounter, key: `${selected.inventoryId}:${slot}` }) : null;
        current.run = run;
        if (continuing) scene.lastOutcome = null;
        if (result.progress !== null) run.progress = result.progress;
        current.emptyTerrain = result.emptyTerrain;
        current.fixedGemTreasure = result.fixedGemTreasure ? Object.freeze(result.fixedGemTreasure) : null;
        current.cardTreasure = result.cardTreasure ? Object.freeze(result.cardTreasure) : null;
        const { cards, grants } = result;
        current.terrainReceivedAt = result.terrainReceivedAt;
        current.nextLands = null;
        if (result.finish) {
          current.finish = Object.freeze(result.finish);
          current.state = 'finished';
          reconcileQuestSettlement(selected, {
            inventoryId: selected.inventoryId, map: result.map, cards, grants,
            avatar: { exp: null, level: null, energy: null, gems: result.gemBalance },
          });
          publishAvatar();
        } else if (result.encounter) current.state = 'encounter';
        else {
          current.battle = null;
          void previousObserver?.stop('closed');
          if (opensPassage) {
            current.nextLands = passageNext;
            current.state = current.fixedGemTreasure || current.cardTreasure ? 'terrain-reward' : 'between-lands';
          } else current.state = 'progress';
          if (cards?.length || grants?.length) reconcileQuestRewards({ cards, grants });
          current.nonCombatObserver = observeNonCombatTerrain(socket, selected, result, () => {
            current.state = 'uncertain';
            publishQuestScene(scene);
          });
          if (result.gemBalance !== null) {
            initialData.avatar.gems = result.gemBalance;
            publishAvatar();
          }
        }
        const entered = { slot, encounter: current.encounter, progress: run.progress, finish: current.finish ?? null,
          ...(current.emptyTerrain ? { emptyTerrain: true } : {}),
          ...(current.fixedGemTreasure ? { fixedGemTreasure: current.fixedGemTreasure } : {}),
          ...(current.cardTreasure ? { cardTreasure: current.cardTreasure } : {}) };
        if (current.state === 'finished') {
          // The Quest ended on a land without an enemy: the scene is free for the next one, as after a last battle.
          void previousObserver?.stop('closed');
          scene.adventure = null;
          scheduleQuestDiscovery(scene);
        }
        return entered;
      } catch (error) {
        if (continuing && current.battle === previousBattle && current.state !== 'finished') previousObserver?.resume();
        if (dispatched && error.kind !== 'quest-land-rejected') {
          current.state = 'uncertain';
          throw new SessionError('quest-land-uncertain');
        }
        throw error;
      }
    });
  }

  async function confirmQuestSceneTerrainReward(scene, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    if (scene.operation) throw new SessionError('busy');
    const current = scene.adventure;
    if (current?.state === 'uncertain') throw new SessionError('quest-land-uncertain');
    if (current?.state !== 'terrain-reward' || !current.nextLands?.length) throw new SessionError('quest-land-unavailable');
    scene.channel.socket.assertOpen();
    current.state = 'between-lands';
    publishQuestScene(scene);
    return current.fixedGemTreasure ?? current.cardTreasure;
  }

  function matchesEncounter(current, key) {
    return current?.state === 'encounter' && (key === undefined ? current.slot < 3 : current.encounter?.key === key);
  }

  async function runQuestSceneBattle(scene, kind, signal, act, phaseKey, encounterKey) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open') throw new SessionError('network');
    const { adventure } = scene;
    if (!matchesEncounter(adventure, encounterKey)) throw new SessionError('quest-battle-unavailable');
    if (scene.clock?.paused) throw new SessionError('quest-battle-paused');
    const combat = kind.startsWith('combat-');
    const expected = phaseKey === undefined ? (combat ? '1:1' : 1) : phaseKey;
    const matches = (battle) => kind === 'ready' || expected === (combat ? battle.exchange?.key : battle.ready?.turn);
    if (!matches(scene.snapshot.adventure.battle)) throw new SessionError('quest-battle-unavailable');
    let deadline = TIMEOUT;
    if (kind === 'commit') deadline = QUEST_MOVE_WAIT + 2 * TIMEOUT;
    if (kind === 'character') deadline = QUEST_COMBAT_WAIT + 3 * TIMEOUT;
    if (kind === 'combat-commit') deadline = 2 * QUEST_COMBAT_WAIT + 7 * TIMEOUT;
    await runQuestSceneOperation(scene, `battle-${kind}`, signal, async (socket, questSignal) => {
      if (scene.adventure !== adventure || !matchesEncounter(adventure, encounterKey)
          || !matches(scene.snapshot.adventure.battle)) throw new SessionError('quest-battle-unavailable');
      await act(adventure.battle, questSignal);
      questSignal.throwIfAborted();
      socket.assertOpen();
      const battle = scene.snapshot.adventure.battle;
      if (matches(battle) && (battle.phase === 'uncertain' || (combat && battle.exchange?.phase === 'uncertain'))) {
        throw new SessionError('quest-battle-uncertain');
      }
    }, deadline);
    return scene.snapshot.adventure.battle;
  }

  async function runQuestSceneReward(scene, action, { signal, encounterKey, rewardRound, mapIndex } = {}, inventoryId) {
    const current = scene.adventure;
    return runQuestSceneOperation(scene, `battle-reward-${action}`, signal, (_, requestSignal) => {
      if (scene.adventure !== current || !matchesEncounter(current, encounterKey)) throw new SessionError('quest-reward-unavailable');
      return current.battle.rewardAction(action, requestSignal, rewardRound, { inventoryId, mapIndex });
    });
  }

  async function returnFromQuestSceneBattle(scene, signal, encounterKey) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    const current = scene.adventure;
    if (scene.operation || current?.battle?.busy) throw new SessionError('busy');
    const outcome = current?.battle?.outcome;
    if (outcome?.state === 'uncertain') throw new SessionError('quest-return-uncertain');
    if (!outcome?.canReturn || !matchesEncounter(current, encounterKey)) throw new SessionError('quest-return-unavailable');
    const { socket } = scene.channel;
    socket.assertOpen();
    if (scene.continuity) {
      await runQuestSceneOperation(scene, 'battle-seen', signal, async (_, active) => {
        const reply = await socket.ask(QUEST_BATTLE_SEEN_COMMAND, [], [QUEST_BATTLE_SEEN_COMMAND],
          { signal: active, allowOther: true });
        if (!readQuestContinuity(reply).seen) throw new SessionError('protocol');
      });
    }
    const { energy, energyMax } = initialData.avatar;
    scene.energyRefreshDue = scene.energyOwned && (energy === null || energyMax === null);
    if (outcome.state === 'land-cleared') {
      const treasure = outcome.receipt?.treasure;
      current.fixedGemTreasure = treasure?.type === QUEST_GEM_TREASURE_TYPE ? treasure : null;
      current.cardTreasure = treasure && treasure.type !== QUEST_GEM_TREASURE_TYPE ? treasure : null;
      current.nextLands = outcome.nextLands;
      current.state = current.fixedGemTreasure || current.cardTreasure ? 'terrain-reward' : 'between-lands';
      current.encounter = null;
      scene.lastOutcome = outcome;
      publishQuestScene(scene);
      return outcome;
    }
    const stopBattle = current.battle.stop('closed');
    scene.adventure = null;
    scene.lastOutcome = outcome;
    scheduleQuestDiscovery(scene);
    publishQuestScene(scene);
    await stopBattle;
    return outcome;
  }

  function scheduleQuestDiscovery(scene) {
    clearTimeout(scene.discoveryTimer);
    if (scene.state !== 'open' || scene.resumeOffer || scene.operation || scene.landFence || scene.itemFenceUncertain || !questData) return;
    let next;
    for (const row of questData.rows) {
      if (attemptedDiscoveries.has(row.inventoryId) || scene.failedDiscoveries.has(row.inventoryId)) continue;
      const dueAt = questDiscoveryDue(row, questData.receivedAt);
      if (dueAt !== null && (!next || dueAt < next.dueAt)) next = { row, dueAt };
    }
    if (!next) return;
    const { row, dueAt } = next;
    scene.discoveryTimer = setTimeout(() => {
      if (scene.state !== 'open' || scene.operation || scene.landFence) return;
      if (performance.now() < dueAt) {
        scheduleQuestDiscovery(scene);
        return;
      }
      void runQuestSceneOperation(scene, 'discovery', undefined, async (socket, signal) => {
        // This operation may have waited for a heartbeat after the timer fired.
        if (!questData.rows.includes(row)) return;
        let dispatched = false;
        let update;
        try {
          update = await sendQuestDiscovery(socket, signal, row, () => {
            dispatched = true;
            attemptedDiscoveries.add(row.inventoryId);
          });
        } catch (error) {
          if (dispatched) scene.itemFenceUncertain = true; // A late Pong cannot satisfy another request.
          throw error;
        }
        signal.throwIfAborted();
        if (!update) return;
        const index = questData.rows.indexOf(row);
        if (index >= 0) questData.rows[index] = update;
      }).catch(() => {
        scene.failedDiscoveries.add(row.inventoryId);
      });
    }, Math.max(0, Math.min(MAX_TIMER_DELAY, dueAt - performance.now())));
  }

  function isQuestLobbyAPItem(itemId) {
    return LOBBY_AP_ITEM_IDS.has(itemId) || itemId === LOBBY_FORCE_AP_ITEM_ID;
  }

  function canUseQuestSceneAvatarItem(scene, inventoryId) {
    const item = avatarItems.get(inventoryId);
    if (questScene !== scene || scene.state !== 'open' || scene.itemFenceUncertain || !initialData
        || avatarItemStatus !== 'ready' || item?.state !== 0) return false;
    const active = activeSceneAdventure(scene);
    // The original ItemListButton stays available on the quest map during exploration. Its
    // WindowItemListPanel routes BASIS items to Lobby and AUTO_PLAY items to Quest.
    if (active && !['started', 'between-lands', 'progress'].includes(scene.adventure.state)) return false;
    if (QUEST_FIRST_AID.has(item.itemId) || item.itemId === QUEST_RESTART_DOOR
        || item.itemId === QUEST_CLEAR_COUNT_DOOR || item.itemId === QUEST_REGION_UNLOCK_ITEM
        || item.itemId === QUEST_BOSS_COMPASS || QUEST_EX_PASSES.has(item.itemId)) {
      return !blockedQuestItems.has(inventoryId);
    }
    if (isQuestLobbyAPItem(item.itemId)) return canUseLobbyAvatarItem(inventoryId);
    return QUEST_TIME_HOURGLASS_ITEMS.has(item.itemId) && !blockedQuestItems.has(inventoryId);
  }

  function rememberQuestDeckWounds({ deckIndex, status, damage }) {
    const wounds = Object.freeze({ deckIndex, status, damage: Object.freeze(damage.slice()) });
    questDeckWounds.set(deckIndex, wounds);
    return wounds;
  }

  function questItemActiveDecks(activeRows) {
    const activeDecks = new Set(activeRows.map(({ deckIndex }) => deckIndex).filter(index => index > 0));
    if (activeDecks.size < activeRows.length) {
      // Login replays report quest status without a binding. A CDS_QUEST deck can supply its identity.
      for (const { index, status } of initialData.deckChoices ?? []) {
        if (status === 1 && index > 0) activeDecks.add(index);
      }
    }
    return activeDecks;
  }

  async function useQuestFirstAid(scene, socket, signal, inventoryId, itemId, mapIndex) {
    if (!canUseQuestSceneAvatarItem(scene, inventoryId) || avatarItems.get(inventoryId).itemId !== itemId) {
      throw new SessionError('quest-item-unavailable');
    }
    const current = activeSceneAdventure(scene) ? scene.adventure : null;
    const activeRows = questData.rows.filter((row) => row.status === QUEST_IN_PROGRESS);
    const activeDecks = questItemActiveDecks(activeRows);
    const woundsBeforeUse = new Map([...activeDecks].map((deckIndex) => [
      deckIndex, current?.selected.deckIndex === deckIndex ? current.run.damage : questDeckWounds.get(deckIndex)?.damage,
    ]));
    // The original guard inspects the first active quest. With still-unknown
    // wounds or another possible first quest, genuine silence remains possible.
    const expectsHeal = activeRows.length > 0 && activeDecks.size === activeRows.length
      && [...woundsBeforeUse.values()].every(damage => damage?.some(wound => wound > 0));
    const amount = QUEST_FIRST_AID.get(itemId);
    const updated = new Map();
    let dispatched = false;
    let fenced = false;
    let consumed = false;
    let invalid = false;
    let rejection = null;
    // The completed battle or terrain observer still owns quest progress and settlement.
    const unsubscribe = socket.observeOperation([QUEST_DECK_STATE_REPLY, QUEST_ITEM_CONSUMED_REPLY, QUEST_ERROR_REPLY], (reply) => {
      try {
        switch (reply.command) {
          case QUEST_DECK_STATE_REPLY: {
            const update = readQuestDeckStateReply(reply);
            const { deckIndex, status, damage } = update;
            const before = woundsBeforeUse.get(deckIndex);
            if (consumed || rejection !== null || !activeDecks.has(deckIndex) || updated.has(deckIndex)
                || updated.size >= activeRows.length || status !== QUEST_IN_PROGRESS || damage.some(wound => wound < 0)
                || (amount === null && damage.some(wound => wound !== 0))
                || (before && !damage.every((wound, index) => wound === (amount === null ? 0 : Math.max(0, before[index] - amount))))) {
              throw new SessionError('protocol');
            }
            const wounds = rememberQuestDeckWounds(update);
            updated.set(deckIndex, wounds);
            if (current?.selected.deckIndex === deckIndex) current.run.damage = wounds.damage;
            publishQuestScene(scene);
            break;
          }
          case QUEST_ITEM_CONSUMED_REPLY:
            if (readQuestItemReply(reply).inventoryId !== inventoryId || consumed || rejection !== null) {
              throw new SessionError('protocol');
            }
            consumed = true;
            if (!updated.size) invalid = true; // The original posts wounds before the named consume.
            removeAvatarItem(inventoryId);
            break;
          case QUEST_ERROR_REPLY:
            if (consumed || rejection !== null || updated.size) throw new SessionError('protocol');
            rejection = readQuestErrorReply(reply);
            if (rejection !== QUEST_ITEM_MISSING) throw new SessionError('protocol');
            break;
        }
      } catch {
        invalid = true;
      }
    });
    try {
      signal.throwIfAborted();
      socket.send(QUEST_ITEM_USE_REQUEST, [inventoryId, mapIndex]);
      dispatched = true;
      await finishQuestObservation(socket, signal, unsubscribe);
      fenced = true;
      if (invalid || (consumed ? updated.size !== activeRows.length : updated.size > 0)) throw new SessionError('protocol');
      if (rejection !== null) throw new SessionError('quest-item-rejected', rejection);
      if (!consumed && expectsHeal) throw new SessionError('protocol');
      // A healthy team or no active quest is the original silent response.
      return consumed ? Object.freeze({ inventoryId, itemId, deckStates: Object.freeze([...updated.values()]) }) : null;
    } catch (error) {
      if (!dispatched || error.kind === 'quest-item-rejected') throw error;
      if (!fenced) scene.itemFenceUncertain = true; // A late Pong cannot satisfy another request.
      if (!consumed) blockedQuestItems.add(inventoryId);
      throw new SessionError('quest-item-uncertain');
    } finally {
      unsubscribe();
    }
  }

  async function useQuestRestartDoor(scene, socket, signal, inventoryId, mapIndex) {
    if (!canUseQuestSceneAvatarItem(scene, inventoryId) || avatarItems.get(inventoryId).itemId !== QUEST_RESTART_DOOR) {
      throw new SessionError('quest-item-unavailable');
    }
    const current = activeSceneAdventure(scene) ? scene.adventure : null;
    const currentState = current?.state;
    const activeRows = questData.rows.filter((row) => row.status === QUEST_IN_PROGRESS);
    const activeQuests = new Map(activeRows.map(row => [row.inventoryId, row]));
    const activeDecks = questItemActiveDecks(activeRows);
    const expectsRestart = current?.run.progress > 0 || activeRows.some(row => row.progress > 0);
    const updated = new Map();
    const updatedDecks = new Set();
    let deckState = null;
    let progressRow = null;
    let dispatched = false;
    let fenced = false;
    let consumed = false;
    let invalid = false;
    let rejection = null;

    // Ruby reports all active rows in SC20, SC19, SC17 groups before the one physical SC127.
    const unsubscribe = socket.observeOperation([QUEST_DECK_STATE_REPLY, QUEST_PROGRESS_REPLY, QUEST_DISCOVERY_REPLY,
      QUEST_ITEM_CONSUMED_REPLY, QUEST_ERROR_REPLY], (reply) => {
      if (invalid && reply.command !== QUEST_ITEM_CONSUMED_REPLY) return;
      try {
        if (consumed || rejection !== null) throw new SessionError('protocol');
        switch (reply.command) {
          case QUEST_DECK_STATE_REPLY: {
            const update = readQuestDeckStateReply(reply);
            if (deckState || updated.size >= activeQuests.size || !activeDecks.has(update.deckIndex)
                || updatedDecks.has(update.deckIndex) || update.status !== QUEST_IN_PROGRESS
                || update.damage.some(wound => wound !== 0)) {
              throw new SessionError('protocol');
            }
            deckState = update;
            break;
          }
          case QUEST_PROGRESS_REPLY: {
            const { inventoryId: rowId, progress } = readQuestProgressReply(reply);
            const row = activeQuests.get(rowId);
            if (!deckState || progressRow || progress !== 0 || !row || updated.has(rowId)
                || (row.deckIndex !== undefined && row.deckIndex !== deckState.deckIndex)) {
              throw new SessionError('protocol');
            }
            progressRow = row;
            break;
          }
          case QUEST_DISCOVERY_REPLY: {
            const update = readQuestDiscoveryReply(reply);
            if (!progressRow || update.inventoryId !== progressRow.inventoryId
                || update.questId !== progressRow.questId || update.status !== QUEST_IN_PROGRESS) {
              throw new SessionError('protocol');
            }
            updated.set(update.inventoryId, { row: progressRow, deckState });
            updatedDecks.add(deckState.deckIndex);
            deckState = progressRow = null;
            break;
          }
          case QUEST_ITEM_CONSUMED_REPLY:
            if (readQuestItemReply(reply).inventoryId !== inventoryId) throw new SessionError('protocol');
            consumed = true;
            if (!updated.size || deckState || updated.size !== activeQuests.size) invalid = true;
            removeAvatarItem(inventoryId);
            break;
          case QUEST_ERROR_REPLY:
            if (deckState || updated.size) throw new SessionError('protocol');
            rejection = readQuestErrorReply(reply);
            if (rejection !== QUEST_ITEM_MISSING) throw new SessionError('protocol');
            break;
        }
      } catch {
        invalid = true;
      }
    });

    try {
      signal.throwIfAborted();
      socket.send(QUEST_ITEM_USE_REQUEST, [inventoryId, mapIndex]);
      dispatched = true;
      await finishQuestObservation(socket, signal, unsubscribe);
      fenced = true;
      if (invalid || deckState || (!consumed && (updated.size > 0 || expectsRestart && rejection === null))) {
        throw new SessionError('protocol');
      }
      if (rejection !== null) throw new SessionError('quest-item-rejected', rejection);
      if (!consumed) return null;

      const bound = current && updated.get(current.selected.inventoryId);
      if (current && (scene.adventure !== current || current.state !== currentState
          || bound?.deckState.deckIndex !== current.selected.deckIndex)) {
        throw new SessionError('protocol');
      }
      const restarted = bound ?? updated.values().next().value;
      for (const { row, deckState: update } of updated.values()) {
        row.progress = 0;
        rememberQuestDeckWounds(update);
      }
      if (current) {
        current.nonCombatObserver?.stop();
        await current.battle?.stop('closed');
        scene.adventure = {
          selected: current.selected, deck: current.deck, state: 'started', slot: null,
          restartCount: (current.restartCount ?? 0) + 1,
          run: { ...questRun(), progress: 0, damage: questDeckWounds.get(bound.deckState.deckIndex).damage },
        };
        scene.lastOutcome = null;
      }
      const restart = Object.freeze({
        inventoryId: restarted.row.inventoryId, questId: restarted.row.questId, deckIndex: restarted.deckState.deckIndex,
      });
      return Object.freeze({ inventoryId, itemId: QUEST_RESTART_DOOR, restart });
    } catch (error) {
      if (!dispatched || error.kind === 'quest-item-rejected') throw error;
      if (!fenced) scene.itemFenceUncertain = true;
      if (!consumed) blockedQuestItems.add(inventoryId);
      // The old terrain cannot safely submit another CS16 after a possibly applied restart.
      if (current && scene.adventure === current) current.state = 'uncertain';
      throw new SessionError('quest-item-uncertain');
    } finally {
      unsubscribe();
    }
  }

  async function useQuestWorldProgressItem(scene, socket, signal, inventoryId, itemId, mapIndex) {
    if (!canUseQuestSceneAvatarItem(scene, inventoryId) || avatarItems.get(inventoryId).itemId !== itemId) {
      throw new SessionError('quest-item-unavailable');
    }
    const unlock = itemId === QUEST_REGION_UNLOCK_ITEM;
    const before = questData.questClearNum;
    const beforeFlag = questData.questFlag;
    const unavailableMap = mapIndex >= FIRST_TUTORIAL_QUEST_MAP;
    const canUnlock = !unavailableMap && Number.isInteger(beforeFlag) && beforeFlag >= 0 && beforeFlag < MAX_QUEST_MAP_ID;
    const expectedCount = unlock ? 0 : before + QUEST_CLEAR_COUNT_DOOR_INCREASE;
    let clearCount = null;
    let newFlag = null;
    let dispatched = false;
    let fenced = false;
    let consumed = false;
    let invalid = false;
    let rejection = null;
    const replies = [QUEST_MAP_CLEAR_COUNT_REPLY, QUEST_ITEM_CONSUMED_REPLY, QUEST_ERROR_REPLY];
    if (unlock) replies.push(QUEST_MAP_FLAG_REPLY);
    const effectConfirmed = () => clearCount !== null && (!unlock || newFlag !== null);
    const unsubscribe = socket.observeOperation(replies, (reply) => {
      try {
        if (consumed || rejection !== null) throw new SessionError('protocol');
        switch (reply.command) {
          case QUEST_MAP_CLEAR_COUNT_REPLY: {
            const { value } = readQuestSettlementValueReply(reply);
            if (clearCount !== null || !Number.isInteger(before) || value !== expectedCount || (unlock && !canUnlock)) {
              throw new SessionError('protocol');
            }
            clearCount = value;
            if (!unlock) {
              questData.questClearNum = value;
              publishQuestScene(scene);
            }
            break;
          }
          case QUEST_MAP_FLAG_REPLY: {
            const { value } = readQuestSettlementValueReply(reply);
            if (invalid || !canUnlock || clearCount !== 0 || newFlag !== null || value !== beforeFlag + 1) {
              throw new SessionError('protocol');
            }
            newFlag = value;
            // Publish the paired world update after the flag arrives.
            questData.questClearNum = clearCount;
            questData.questFlag = value;
            publishQuestScene(scene);
            break;
          }
          case QUEST_ITEM_CONSUMED_REPLY:
            if (readQuestItemReply(reply).inventoryId !== inventoryId) throw new SessionError('protocol');
            consumed = true;
            if (!effectConfirmed()) invalid = true;
            removeAvatarItem(inventoryId);
            break;
          case QUEST_ERROR_REPLY:
            if (clearCount !== null) throw new SessionError('protocol');
            rejection = readQuestErrorReply(reply);
            if (rejection !== QUEST_ITEM_MISSING && !(unlock && unavailableMap && rejection === QUEST_ITEM_UNABLE_MAP)) {
              throw new SessionError('protocol');
            }
            break;
        }
      } catch {
        invalid = true;
      }
    });
    try {
      signal.throwIfAborted();
      socket.send(QUEST_ITEM_USE_REQUEST, [inventoryId, mapIndex]);
      dispatched = true;
      await finishQuestObservation(socket, signal, unsubscribe);
      fenced = true;
      if (invalid || effectConfirmed() !== consumed || (unlock && clearCount !== null && newFlag === null)) {
        throw new SessionError('protocol');
      }
      if (rejection !== null) throw new SessionError('quest-item-rejected', rejection);
      if (!consumed) {
        if (unlock && (canUnlock || unavailableMap)) throw new SessionError('protocol');
        return null;
      }
      return Object.freeze({ inventoryId, itemId, questClearNum: clearCount, ...(unlock ? { questFlag: newFlag } : {}) });
    } catch (error) {
      if (!dispatched || error.kind === 'quest-item-rejected') throw error;
      if (!fenced) scene.itemFenceUncertain = true;
      if (!consumed) blockedQuestItems.add(inventoryId);
      throw new SessionError('quest-item-uncertain');
    } finally {
      unsubscribe();
    }
  }

  async function useQuestGrantItem(scene, socket, signal, inventoryId, itemId, mapIndex, onQuestObtained) {
    if (!canUseQuestSceneAvatarItem(scene, inventoryId) || avatarItems.get(inventoryId).itemId !== itemId) {
      throw new SessionError('quest-item-unavailable');
    }
    const compass = itemId === QUEST_BOSS_COMPASS;
    const pass = QUEST_EX_PASSES.get(itemId);
    const timed = pass?.timer > 0;
    const unavailableMap = compass && mapIndex >= FIRST_TUTORIAL_QUEST_MAP;
    const full = Number.isInteger(questData.capacity) && questData.rows.length >= questData.capacity;
    let quest = null;
    let dispatched = false;
    let fenced = false;
    let consumed = false;
    let invalid = false;
    let rejection = null;
    const unsubscribe = socket.observeOperation([QUEST_INVENTORY_REPLY, QUEST_ITEM_CONSUMED_REPLY, QUEST_ERROR_REPLY],
      (reply) => {
        if (invalid && reply.command !== QUEST_ITEM_CONSUMED_REPLY) return;
        try {
          if (consumed || rejection !== null) throw new SessionError('protocol');
          if (reply.command === QUEST_INVENTORY_REPLY) {
            const row = timed ? readQuestSearchReply(reply, pass.timer)
              : readQuestInventoryReply(reply, { loginReplay: true, includeSender: true });
            const current = scene.adventure;
            const known = row?.questId && current?.selected.questId === row.questId
              ? current.run.positions?.values().next().value : undefined;
            const validGrant = timed ? row?.status === QUEST_PENDING && row.findSeconds > 0
              : row?.status === QUEST_NEW && row.questId > 0 && !row.senderName;
            // A compass omits the no-boss sentinel. The EX picker may return master 1 as a real fallback row.
            const wrongDefinition = compass ? row?.questId === 1 || (Number.isInteger(known?.questKind) && known.questKind !== QUEST_BOSS_KIND)
              : row?.questId > 1 && Number.isInteger(known?.mapId) && known.mapId !== pass.mapId;
            if (unavailableMap || quest || !validGrant || wrongDefinition || questData.rows.length >= MAX_QUEST_ROWS
                || questData.rows.some(entry => entry.inventoryId === row.inventoryId)) {
              throw new SessionError('protocol');
            }
            const grant = timed ? { ...row, receivedAt: performance.now() } : row;
            questData.rows.push(grant);
            quest = questSceneRow(scene, grant);
            publishQuestScene(scene);
            if (!timed) {
              try {
                void Promise.resolve(onQuestObtained?.(quest)).catch(() => {});
              } catch {
                // Presentation cannot interrupt the inventory or receipt observer.
              }
            }
          } else if (reply.command === QUEST_ITEM_CONSUMED_REPLY) {
            if (readQuestItemReply(reply).inventoryId !== inventoryId) throw new SessionError('protocol');
            consumed = true;
            if (unavailableMap) invalid = true;
            removeAvatarItem(inventoryId);
          } else {
            if (quest) throw new SessionError('protocol');
            rejection = readQuestErrorReply(reply);
            if (rejection !== QUEST_ITEM_MISSING && (!compass || !QUEST_COMPASS_REJECTIONS.has(rejection)
                || unavailableMap !== (rejection === QUEST_ITEM_UNABLE_MAP))) throw new SessionError('protocol');
          }
        } catch {
          invalid = true;
        }
      });
    try {
      signal.throwIfAborted();
      socket.send(QUEST_ITEM_USE_REQUEST, [inventoryId, mapIndex]);
      dispatched = true;
      await finishQuestObservation(socket, signal, unsubscribe);
      fenced = true;
      if (invalid) throw new SessionError('protocol');
      if (rejection !== null) throw new SessionError('quest-item-rejected', rejection);
      if (!consumed) {
        // An EX pass at capacity is restored silently.
        if (!compass && full && !quest) return null;
        throw new SessionError('protocol');
      }
      // Only the genuine no-boss compass result consumes an item without creating a quest.
      if (!compass && !quest) throw new SessionError('protocol');
      return Object.freeze({ inventoryId, itemId, quest });
    } catch (error) {
      if (!dispatched || error.kind === 'quest-item-rejected') throw error;
      if (!fenced) scene.itemFenceUncertain = true;
      if (!consumed) blockedQuestItems.add(inventoryId);
      throw new SessionError('quest-item-uncertain');
    } finally {
      unsubscribe();
    }
  }

  async function useQuestSceneAvatarItem(scene, inventoryId, { mapIndex = 0, signal, onQuestObtained } = {}) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    if (scene.operation || scene.landFence) throw new SessionError('busy');
    if (scene.itemFenceUncertain || blockedQuestItems.has(inventoryId) || uncertainLobbyItemUses.has(inventoryId)) {
      throw new SessionError('quest-item-uncertain');
    }
    if (!canUseQuestSceneAvatarItem(scene, inventoryId)) throw new SessionError('quest-item-unavailable');

    const { itemId } = avatarItems.get(inventoryId);
    if (isQuestLobbyAPItem(itemId)) {
      return runQuestSceneOperation(scene, 'use-item', signal, async (_, questSignal) => {
        try {
          return await useLobbyAvatarItem(inventoryId, { signal: questSignal }, scene);
        } catch (error) {
          if (error.kind === 'lobby-item-full-ap') return null;
          if (error.kind === 'lobby-item-uncertain') throw new SessionError('quest-item-uncertain');
          throw error;
        }
      });
    }
    if (!Number.isInteger(mapIndex) || mapIndex < 0 || mapIndex > 0x7fffffff) throw new SessionError('quest-item-unavailable');
    if (QUEST_FIRST_AID.has(itemId)) {
      return runQuestSceneOperation(scene, 'use-item', signal,
        (socket, questSignal) => useQuestFirstAid(scene, socket, questSignal, inventoryId, itemId, mapIndex));
    }
    if (itemId === QUEST_RESTART_DOOR) {
      return runQuestSceneOperation(scene, 'use-item', signal,
        (socket, questSignal) => useQuestRestartDoor(scene, socket, questSignal, inventoryId, mapIndex));
    }
    if (itemId === QUEST_CLEAR_COUNT_DOOR || itemId === QUEST_REGION_UNLOCK_ITEM) {
      return runQuestSceneOperation(scene, 'use-item', signal,
        (socket, questSignal) => useQuestWorldProgressItem(scene, socket, questSignal, inventoryId, itemId, mapIndex));
    }
    if (itemId === QUEST_BOSS_COMPASS || QUEST_EX_PASSES.has(itemId)) {
      return runQuestSceneOperation(scene, 'use-item', signal,
        (socket, questSignal) => useQuestGrantItem(scene, socket, questSignal, inventoryId, itemId, mapIndex, onQuestObtained));
    }
    return runQuestSceneOperation(scene, 'use-item', signal, async (socket, questSignal) => {
      let dispatched = false;
      let fenced = false;
      let consumed = false;
      let invalid = false;
      let rejection = null;
      const updated = new Set();
      const unsubscribe = socket.observe([QUEST_FIND_AT_UPDATE_REPLY, QUEST_ITEM_CONSUMED_REPLY, QUEST_ERROR_REPLY], (reply) => {
        if (invalid) return;
        try {
          if (reply.command === QUEST_FIND_AT_UPDATE_REPLY) {
            const update = readQuestFindAtUpdateReply(reply);
            if (rejection !== null || consumed || updated.has(update.inventoryId)) throw new SessionError('protocol');
            updated.add(update.inventoryId);
            const row = questData?.rows.find(({ inventoryId }) => inventoryId === update.inventoryId);
            if (row?.status === QUEST_PENDING && row.questId === 0) {
              Object.assign(row, { findSeconds: update.findSeconds, receivedAt: performance.now(), findAtUpdated: true });
              // An earlier query may have been silent. The new deadline supersedes it.
              attemptedDiscoveries.delete(row.inventoryId);
              scene.failedDiscoveries.delete(row.inventoryId);
            }
          } else if (reply.command === QUEST_ITEM_CONSUMED_REPLY) {
            if (readQuestItemReply(reply).inventoryId !== inventoryId) return;
            if (consumed || rejection !== null) throw new SessionError('protocol');
            consumed = true;
            removeAvatarItem(inventoryId);
          } else {
            if (consumed || rejection !== null || updated.size) throw new SessionError('protocol');
            rejection = readQuestErrorReply(reply);
          }
        } catch {
          invalid = true;
        }
      });

      try {
        questSignal.throwIfAborted();
        socket.send(QUEST_ITEM_USE_REQUEST, [inventoryId, mapIndex]);
        dispatched = true;
        // Without a pending search, Ruby restores the item and only answers the ordered Ping.
        await finishQuestObservation(socket, questSignal, unsubscribe);
        fenced = true;
        if (invalid || Boolean(updated.size) !== consumed) throw new SessionError('protocol');
        if (rejection !== null) throw new SessionError('quest-item-rejected', rejection);
        return consumed ? Object.freeze({ inventoryId, itemId }) : null;
      } catch (error) {
        if (!dispatched || error.kind === 'quest-item-rejected') throw error;
        if (!fenced) scene.itemFenceUncertain = true;
        if (!consumed) blockedQuestItems.add(inventoryId);
        throw new SessionError('quest-item-uncertain');
      } finally {
        unsubscribe();
      }
    });
  }

  async function searchQuestScene(scene, mapId, timerIndex, signal) {
    if (signal?.aborted) throw new SessionError('cancelled');
    if (questScene !== scene || scene.state !== 'open' || !initialData) throw new SessionError('network');
    if (scene.operation) throw new SessionError('busy');
    if (activeSceneAdventure(scene)) throw new SessionError('quest-adventure-active');
    if (searchUncertain) throw new SessionError('search-uncertain');
    const tutorialFlag = initialData.tutorialQuestProgress?.tutorialQuestFlag;
    const ordinary = mapId >= 1 && mapId <= Math.min(questData.questFlag + 1, LAST_ORDINARY_SEARCH_MAP);
    const tutorial = mapId >= FIRST_TUTORIAL_SEARCH_MAP && mapId <= Math.min(tutorialFlag + 1, LAST_TUTORIAL_SEARCH_MAP);
    if (!Number.isInteger(mapId) || (!ordinary && !tutorial)
        || !Number.isInteger(timerIndex) || timerIndex < 0 || timerIndex > MAX_QUEST_SEARCH_TIMER) {
      throw new SessionError('search-unavailable');
    }
    return runQuestSceneOperation(scene, 'search', signal, async (socket, questSignal) => {
      const known = new Set(questData.rows.map(({ inventoryId }) => inventoryId));
      const alreadyOwnedEnergy = scene.energyOwned;
      try {
        const result = await sendQuestSearch(socket, questSignal, mapId, timerIndex, known, () => {
          searchUncertain = true;
          ownQuestEnergy(scene);
        });
        questSignal.throwIfAborted();
        if (result.rejection !== undefined) {
          searchUncertain = false;
          scene.energyOwned = alreadyOwnedEnergy;
          throw new SessionError('search-rejected', result.rejection);
        }
        if (questData.rows.length >= MAX_QUEST_ROWS) throw new SessionError('search-uncertain');
        const { row, energy: { energy, remainingSeconds, receivedAt } } = result;
        questData.rows.push(row);
        Object.assign(initialData.avatar, { energy, energyRemainingSeconds: remainingSeconds, energyReceivedAt: receivedAt });
        searchUncertain = false;
        publishAvatar();
        const dueAt = questDiscoveryDue(row, questData.receivedAt);
        return { row: Object.freeze(dueAt === null ? { ...row } : { ...row, dueAt }), energy };
      } catch (error) {
        if (searchUncertain) throw new SessionError('search-uncertain');
        throw error;
      }
    });
  }

  function maintainAdventure() {
    const current = adventure;
    if (!current?.connected || questRequest || current.heartbeat || current.battle?.busy
        || !['encounter', 'progress', 'uncertain'].includes(current.state)) return;
    const { socket } = current.channel;
    current.heartbeat = socket.ask(3, [], [3], { allowOther: true }).then((pong) => pong.done()).catch(() => {
      if (['encounter', 'progress', 'entering'].includes(current.state)) current.state = 'uncertain';
      if (current.state === 'uncertain') return closeChannel(current.channel);
    }).finally(() => { current.heartbeat = null; });
  }

  function activeBattle() {
    if (!initialData) throw new SessionError('network');
    if (adventure?.state === 'uncertain') throw new SessionError('quest-battle-uncertain');
    if (questRequest) throw new SessionError('busy');
    if (adventure?.state !== 'encounter' || !adventure.battle) {
      throw new SessionError('quest-battle-unavailable');
    }
    return adventure.battle;
  }

  function availableNextLands(current) {
    if (current.battle) return current.battle.nextLands;
    if ((!current.emptyTerrain && !current.fixedGemTreasure) || current.run.progress === null) return [];
    return nextBattleLands(current.run.positions, current.slot, current.run.progress);
  }

  function reconcileQuestRewards(receipt) {
    const avatar = initialData?.avatar;
    const deltas = { exp: null, gems: null, level: null };
    if (!avatar) return deltas;

    const { deckCollection } = initialData;
    const grants = [];
    for (const { inventoryId, cardId } of receipt.cards ?? []) {
      if (deckCollection && !hasCharacterInventory(inventoryId)) grants.push(Object.freeze({ inventoryId, cardId }));
      confirmedQuestAwards.add(inventoryId);
    }
    if (grants.length) {
      initialData.deckCollection = Object.freeze({ ...deckCollection, binder: Object.freeze([...deckCollection.binder, ...grants]) });
    }
    // Avatar#get_item and Avatar#get_slot_card: the rows the Lobby lists on the next visit.
    for (const { item, inventoryId, itemId, kind, cardId } of receipt.grants ?? []) {
      if (item) rememberItemGrant({ inventoryId, itemId });
      else rememberLobbySlotGrant({ inventoryId, cardId, slotKind: kind });
    }
    if (!receipt.avatar) return deltas;
    const nextLevel = receipt.avatar.level;
    const leveled = nextLevel !== null && nextLevel !== avatar.level;
    if (questScene?.energyOwned && (leveled || receipt.avatar.energy !== null)) ownQuestEnergy(questScene);
    if (leveled) {
      // check_level_up can refill AP without an update. It can also leave the cap unchanged,
      // in which case the subsequent Lobby refresh only needs to report current AP.
      const capUnchanged = Number.isInteger(avatar.level) && Number.isInteger(nextLevel)
        && avatar.level >= 1 && nextLevel > avatar.level && nextLevel <= ENERGY_CAP_GROWTH_LEVELS.at(-1)
        && !ENERGY_CAP_GROWTH_LEVELS.some((level) => level > avatar.level && level <= nextLevel);
      avatar.energy = null;
      avatar.energyRemainingSeconds = null;
      avatar.energyReceivedAt = null;
      if (verifiedLobbyCap?.level === nextLevel) avatar.energyMax = verifiedLobbyCap.energyMax;
      else if (!capUnchanged) avatar.energyMax = null;
    }
    for (const field of Object.keys(deltas)) {
      const absolute = receipt.avatar[field];
      if (absolute === null) continue;
      if (Number.isInteger(avatar[field])) deltas[field] = absolute - avatar[field];
      avatar[field] = absolute;
    }
    if (receipt.avatar.energy !== null) avatar.energy = receipt.avatar.energy;
    return deltas;
  }

  function reconcileSceneLandProgress(scene, current, receipt) {
    const row = questData?.rows.find(({ inventoryId }) => inventoryId === receipt.inventoryId);
    const deck = initialData?.deckChoices?.find(({ index }) => index === receipt.deckIndex);
    if (questScene !== scene || scene.adventure !== current || current.state !== 'encounter'
        || row?.status !== QUEST_IN_PROGRESS || row.questId !== receipt.questId || row.deckIndex !== receipt.deckIndex
        || deck?.status !== 1 || boundQuestDecks.get(receipt.inventoryId)?.index !== receipt.deckIndex) {
      throw new SessionError('protocol');
    }
    rememberQuestDeckWounds({ deckIndex: receipt.deckIndex, status: QUEST_IN_PROGRESS, damage: receipt.damage });
    const deltas = reconcileQuestRewards(receipt);
    publishAvatar();
    return { ...receipt, deltas, deckRestored: null };
  }

  function reconcileQuestSettlement(selected, receipt) {
    const avatar = initialData?.avatar;
    const deltas = reconcileQuestRewards(receipt);
    let deckRestored = null;
    if (!questData || !avatar) return { ...receipt, deltas, deckRestored };
    for (const field of ['questFlag', 'questClearNum']) {
      if (receipt.map[field] !== null) questData[field] = receipt.map[field];
    }

    const finished = questData.rows.findIndex((row) => row.inventoryId === receipt.inventoryId);
    if (finished >= 0) questData.rows.splice(finished, 1);
    const deck = boundQuestDecks.get(receipt.inventoryId);
    boundQuestDecks.delete(receipt.inventoryId);
    // Original quest_all_clear releases the already-bound deck before sending SC24.
    if (deck?.index === selected.deckIndex && !avatar.questDecks.some(({ index }) => index === deck.index)) {
      avatar.questDecks = [...avatar.questDecks, deck].sort((first, second) => first.index - second.index);
      updateQuestDeckStatus(deck.index, 0); // Original CDS_NONE after a verified Quest finish.
      deckRestored = { ...deck };
    }
    return { ...receipt, deltas, deckRestored };
  }

  const timer = setInterval(async () => {
    maintainQuestScene();
    maintainAdventure();
    maintainMatchChannel();
    maintainRaid();
    try {
      const replies = await Promise.all([
        auth.ask(6, [], [7], { allowOther: true }),
        ...channels.map((channel) => {
          const { socket, pong } = channel;
          if (socket.dropped || profileRequest?.channel === channel || channel.heartbeat
              || (channel === data && dataReadQueue)) return null;
          const heartbeat = socket.ask(3, [], [pong], { allowOther: true }).finally(() => {
            if (channel.heartbeat === heartbeat) channel.heartbeat = null;
          });
          channel.heartbeat = heartbeat;
          return heartbeat;
        }),
      ]);
      for (const reply of replies) reply?.done();
    } catch (error) {
      void stop(error.kind === 'timeout' ? 'expired' : 'network');
    }
  }, HEARTBEAT);

  if (resumable) {
    for (const { socket } of channels) socket.keepOnDrop(() => Boolean(matchEntry || raidEntry));
  }

  // Lobby, Data and GlobalChat are kept on a drop (SessionSocket.keepOnDrop). Losing Auth is TitleCtrl's
  // getServerDisconnectedHandler: the reload alert over the current view.
  Promise.race([
    auth.closed.then((reason) => (reason === 'network' ? 'disconnected' : reason)),
    ...channels.map(({ socket }) => socket.closed),
  ]).then((reason) => stop(reason));
  return {
    playerId,
    get ending() { return Boolean(closing); },
    get hasQuestInProgress() { return questData?.rows.some(row => row.status === QUEST_IN_PROGRESS) ?? false; },
    resumable,
    lobbyVerified: true,
    dataVerified: true,
    chatVerified: true,
    get initialData() { return initialData; },
    readMatchChannels,
    readMatchChannelChatLog: () => matchChannelChat.map(({ text }) => text).join('\n'),
    readMatchChannelChatEntries: () => Object.freeze(matchChannelChat.slice()),
    enterRaid,
    // GlobalChatCtrl.addHelpList: RaidHelpSendPanel sends the player ID as the key and the vortex's hash.
    sendRaidHelp(hash) {
      try {
        auth.assertOpen();
        if (!globalChat || typeof hash !== 'string' || !hash) return false;
        globalChat.socket.send(GLOBAL_CHAT_ADD_HELP_REQUEST, [String(playerId), hash]);
        return true;
      } catch { return false; }
    },
    subscribeRaidHelp(listener, { signal } = {}) {
      if (signal?.aborted || typeof listener !== 'function') return () => {};
      const stop = () => { raidHelpListeners.delete(listener); };
      raidHelpListeners.add(listener);
      signal?.addEventListener('abort', stop, { once: true });
      return stop;
    },
    enterMatchChannel,
    leaveMatchChannel,
    createMatchRoom,
    startQuickMatch,
    cancelQuickMatch,
    selectMatchDeck,
    cancelMatchRoom,
    joinMatchRoom,
    watchMatchRoom,
    cancelMatchWatch,
    finishMatchWatch,
    returnFromMatchDuel,
    returnFromMatchWatch,
    readMatchRoomAvatar,
    readLibraryCatalog,
    readLibraryStory,
    setLibraryFavoriteCharacter,
    getLibraryFavoriteState: () => libraryFavoriteState,
    readLibraryResultPortraits: () => libraryResultPortraits,
    setLibraryResultPortrait,
    getLibraryResultPortraitState: () => libraryResultPortraitState,
    readAchievementRecords() {
      return achievementRecords.read();
    },
    /** RankingData.getList()[tab]: the ranking model a RankingArea tab reads. */
    readLobbyRanking: tab => lobbyRankings[tab] ?? null,
    subscribeLobbyRanking(listener, { signal } = {}) {
      if (signal?.aborted || typeof listener !== 'function') return () => {};
      return subscribeSessionValue(lobbyRankingSubscriptions, listener, signal);
    },
    setLobbyRankingBlockNames(names) { lobbyRankingBlockNames = new Set(names); },
    subscribeAchievementRecords(listener, options) {
      return achievementRecords.subscribe(listener, options);
    },
    readAvatarItems() {
      return avatarItemSnapshot;
    },
    // BaseItemListPanel.init sorts the shared inventory (unstable sortOn) each time an item panel is built:
    // the item page, the shop, the first quick item window and every duel's ResultScene.
    sortAvatarItems() {
      if (avatarItemStatus !== 'ready') return avatarItemSnapshot;
      avatarItems = flashItemMap([...avatarItems.values()]);
      publishAvatarItems();
      return avatarItemSnapshot;
    },
    subscribeAvatarItems(listener, { signal } = {}) {
      if (!initialData || signal?.aborted || typeof listener !== 'function') return () => {};
      const subscription = { listener, unsubscribe() {
        avatarItemSubscriptions.delete(subscription);
        signal?.removeEventListener('abort', subscription.unsubscribe);
      } };
      avatarItemSubscriptions.add(subscription);
      signal?.addEventListener('abort', subscription.unsubscribe, { once: true });
      notifyLobbyListener(listener, avatarItemSnapshot);
      return subscription.unsubscribe;
    },
    // LobbyCtrl.serialCodeSend and infectionCollaboSerialSend only need the connection: the panel closes at once and
    // the answer (SC57, SC58 or error 90) arrives as a Lobby event.
    sendLobbySerialCode(serial, pass = '') {
      if (typeof serial !== 'string' || typeof pass !== 'string' || !serial || !initialData?.avatar || !lobby.verified) return false;
      try {
        auth.assertOpen();
        lobby.socket.send(LOBBY_EVENT_SERIAL_REQUEST, [serial, pass]);
        return true;
      } catch {
        return false;
      }
    },
    // DeckArea's name field: DeckEditor.renameDeck renames the local deck and LobbyServer sends CS7 without a reply.
    renameLobbyDeck(index, name) {
      const decks = initialData?.deckChoices;
      const deck = Array.isArray(decks) ? decks.find(choice => choice.index === index) : null;
      if (!deck || typeof name !== 'string' || /[",]/.test(name) || new TextEncoder().encode(name).length > LOBBY_MAX_DECK_NAME_BYTES
          || !initialData?.avatar || !lobby.verified) return false;
      try {
        auth.assertOpen();
        lobby.socket.send(LOBBY_DECK_NAME_REQUEST, [index, name]);
      } catch {
        return false;
      }
      initialData.deckChoices = Object.freeze(decks.map(choice => (choice === deck ? Object.freeze({ ...choice, name }) : choice)));
      publishAvatar();
      return true;
    },
    // LobbyCtrl.copyCard only sends CS31; the answer (SC40 or error 73) arrives as a Lobby event.
    sendLobbyCopyCard(cardId) {
      if (!Number.isSafeInteger(cardId) || cardId <= 0 || !initialData?.avatar || !lobby.verified) return false;
      try {
        auth.assertOpen();
        lobby.socket.send(LOBBY_COPY_CARD_REQUEST, [cardId]);
        return true;
      } catch {
        return false;
      }
    },
    sendLobbyInfectionSerial(serial) {
      if (typeof serial !== 'string' || !serial || !initialData?.avatar || !lobby.verified) return false;
      try {
        auth.assertOpen();
        lobby.socket.send(LOBBY_INFECTION_SERIAL_REQUEST, [serial]);
        return true;
      } catch {
        return false;
      }
    },
    canUseLobbyAvatarItem,
    useLobbyAvatarItem,
    setLobbyAvatarPart: (inventoryId, options) => writeLobbyAvatarPart('set', inventoryId, options),
    dropLobbyAvatarPart: (inventoryId, options) => writeLobbyAvatarPart('drop', inventoryId, options),
    buyLobbyShopItem,
    buyLobbyShopPart,
    buyLobbyShopEventCard,
    buyLobbyShopWeaponCard,
    buyLobbyShopCharacterCard,
    getLobbyShopPurchaseState() {
      if (lobbyCommerceUncertain) return 'uncertain';
      return lobbyCommerce?.shop ? 'pending' : 'idle';
    },
    readLobbyEventCards() {
      return lobbySlotSnapshots.get(LOBBY_EVENT_SLOT);
    },
    subscribeLobbyEventCards(listener, { signal } = {}) {
      return subscribeLobbySlotCards(LOBBY_EVENT_SLOT, listener, signal);
    },
    readLobbyWeaponCards() {
      return lobbySlotSnapshots.get(LOBBY_WEAPON_SLOT);
    },
    subscribeLobbyWeaponCards(listener, { signal } = {}) {
      return subscribeLobbySlotCards(LOBBY_WEAPON_SLOT, listener, signal);
    },
    combineLobbyWeapon,
    saveLobbyWeaponBinderPositions,
    getLobbyWeaponSynthesisState: () => weaponSynthesisState,
    drawLobbyDarkroom,
    getLobbyDarkroomDrawState() {
      if (lobbyCommerceUncertain) return 'uncertain';
      return lobbyCommerce && !lobbyCommerce.shop ? 'pending' : 'idle';
    },
    readAvatarParts() {
      return avatarPartSnapshot;
    },
    subscribeAvatarParts(listener, { signal } = {}) {
      if (!initialData || signal?.aborted || typeof listener !== 'function') return () => {};
      const unsubscribe = subscribeSessionValue(avatarPartSubscriptions, listener, signal);
      notifyLobbyListener(listener, avatarPartSnapshot);
      return unsubscribe;
    },
    checkLobbyItemEntry,
    async readLobbyFriendPage(type, offset, { signal, refresh = false, friendView = false } = {}) {
      if (!Number.isInteger(type) || type < 0 || type > 2 || !Number.isInteger(offset) || offset < 0 || offset > 0x7fffffff) {
        throw new SessionError('friend-data-unavailable');
      }
      const key = `${type}:${offset}`;
      if (signal?.aborted) throw new SessionError('cancelled');
      function cachedPage() {
        if (refresh === true || (friendView === true && friendOrder.needsPageRead(type, offset, performance.now()))) return;
        return cachedFriendPage(key);
      }
      const existing = cachedPage();
      if (existing) return existing;
      return readFriendData(signal, key, async request => {
        const cached = cachedPage();
        if (cached) return cached;
        const avatarId = initialData.avatar.id;
        const viewedAt = friendView === true ? performance.now() : undefined;
        const page = await request(DATA_FRIEND_PAGE_REQUEST, [type, offset, FRIEND_PAGE_SIZE], DATA_FRIEND_PAGE_REPLY,
          readFriendPageReply, value => value.type === type && value.offset === offset);
        const before = hasIncomingLobbyFriendRequest();
        for (const row of page.rows) {
          friendChangedRows.delete(row.playerId);
          if (row.avatarId > 0 && isChatBlockLink(row)) chatBlockAvatars.add(row.avatarId);
        }
        friendPages.set(key, { avatarId, page, revision: friendRevision, receivedAt: performance.now() });
        friendOrder.page(page, viewedAt);
        publishFriendRequests(before);
        return page;
      });
    },
    async searchLobbyFriends(query, { signal } = {}) {
      if (typeof query !== 'string' || query.length < 3 || query.length > 12 || /[\p{Cc}\p{Cs}]/u.test(query)) {
        throw new SessionError('friend-search-invalid');
      }
      return readFriendData(signal, 'search', async request => {
        const results = await request(DATA_FRIEND_SEARCH_REQUEST, [query], DATA_FRIEND_SEARCH_REPLY, readFriendSearchReply);
        const known = new Set(knownFriendRows().map(({ avatarId }) => avatarId));
        const rows = results.filter(row => {
          if (row.playerId === playerId || known.has(row.avatarId)) return false;
          known.add(row.avatarId);
          return true;
        });
        const snapshot = Object.freeze(rows);
        friendSearchRows = snapshot;
        friendSearchReceivedAt = performance.now();
        const ordered = await friendOrder.search(results, snapshot);
        const current = friendSearchRows === snapshot ? null : new Set(friendSearchRows);
        const visible = current ? ordered.filter(row => current.has(row)) : ordered;
        return Object.freeze({ count: results.length, rows: Object.freeze(visible) });
      });
    },
    clearLobbyFriendSearchOrder() {
      friendOrder.clear();
    },
    readLobbyFriendAvatar(avatarId, { signal } = {}) {
      return readReferencedFriendAvatar(avatarId, referencesFriendAvatar, signal);
    },
    hasIncomingLobbyFriendRequest,
    subscribeLobbyFriendRequests(listener, { signal } = {}) {
      if (!initialData || signal?.aborted || typeof listener !== 'function') return () => {};
      const unsubscribe = subscribeSessionValue(friendSubscriptions, listener, signal);
      notifyLobbyListener(listener, hasIncomingLobbyFriendRequest());
      return unsubscribe;
    },
    changeLobbyFriend,
    getLobbyFriendWriteState() {
      if (friendWrite?.uncertain) return 'uncertain';
      return friendWrite ? 'pending' : 'idle';
    },
    subscribeLobbyFriendChanges(listener, { signal } = {}) {
      if (!initialData || signal?.aborted || typeof listener !== 'function') return () => {};
      return subscribeSessionValue(friendChangeSubscriptions, listener, signal);
    },
    refreshLobbyAvatar,
    recordLobbyTutorialTopic(type, { signal } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (!initialData.avatar || !Number.isInteger(type) || type < 1 || type > 14 || type === 7) {
        throw new SessionError('lobby-tutorial-unavailable');
      }
      // The original manual menu only records films started by playMovie(), including repeats.
      auth.send(AUTH_TUTORIAL_PLAYED_REQUEST, [signedByte(type)]);
    },
    checkLobbyAchievements({ signal, onBatchReady } = {}) {
      const profileBusy = profileRequest && (profileRequest.channel !== lobby || profileRequest.owner?.kind !== 'friend-write');
      if (!(signal instanceof AbortSignal) || signal.aborted || checkedLobbyShows.has(signal) || !initialData?.avatar
        || !lobby.verified || profileBusy || questRequest || questReturn || questScene || adventure) return false;
      try {
        auth.assertOpen();
        lobby.socket.send(LOBBY_ACHIEVEMENT_CHECK, [signedByte(1)]);
        checkedLobbyShows.add(signal);
        if (typeof onBatchReady === 'function') finishLobbyAchievementBatch(signal, onBatchReady);
        return true;
      } catch {
        return false;
      }
    },
    subscribeLobbyAchievementEvents(listener, { signal } = {}) {
      if (!initialData || signal?.aborted || typeof listener !== 'function') return () => {};
      const subscription = {
        listener,
        unsubscribe() {
          lobbyAchievementSubscriptions.delete(subscription);
          signal?.removeEventListener('abort', subscription.unsubscribe);
        },
      };
      lobbyAchievementSubscriptions.add(subscription);
      signal?.addEventListener('abort', subscription.unsubscribe, { once: true });
      for (const receipt of [...pendingLobbyAchievements]) {
        if (!lobbyAchievementSubscriptions.has(subscription)) break;
        if (pendingLobbyAchievements.has(receipt)) notifyLobbyListener(listener, receipt);
      }
      return subscription.unsubscribe;
    },
    acknowledgeLobbyAchievement(receipt) {
      const closed = ['achievement', 'new-achievement', 'quest-present', 'lobby-notice'].includes(receipt?.kind)
        && pendingLobbyAchievements.delete(receipt);
      if (closed && receipt.kind === 'achievement') lobbyRecordShown = true;
      return closed;
    },
    // NoticePanel.checkInfo: once the last notice closes, LobbyCtrl.clearNotice(num - selections) drops the shown
    // rows. The selectable records are already claimed one by one with their own CS51, so they are not counted.
    clearLobbyNotices() {
      const count = lobbyNoticeRows.length;
      if (!count || !initialData?.avatar || !lobby.verified ||
          [...pendingLobbyAchievements].some(receipt => noticeRowReceipts.has(receipt))) return false;
      // NoticePanel sets _isUpdAchievement for each shown record reward and asks for the record rows after the clear.
      const records = lobbyRecordShown;
      try {
        auth.assertOpen();
        lobby.socket.send(LOBBY_NOTICE_CLEAR, [count, '']);
        if (records) lobby.socket.send(LOBBY_ACHIEVEMENT_INFO_REQUEST, []);
      } catch {
        return false;
      }
      lobbyNoticeRows = [];
      publishedNoticeRows = 0;
      lobbyRecordShown = false;
      return true;
    },
    getLobbyAchievementRewardState(receipt) {
      const state = lobbyRewardEntry(receipt)?.state;
      return state === 'available' && !isSolePendingLobbyReward(receipt.achievementId) ? 'unavailable' : state ?? 'unavailable';
    },
    claimLobbyAchievementReward(receipt, choice, { signal } = {}) {
      return claimLobbyReward(receipt, choice, signal);
    },
    subscribeAvatar(listener, { signal } = {}) {
      if (!initialData || signal?.aborted || typeof listener !== 'function') return () => {};
      const subscription = {
        listener,
        unsubscribe() {
          avatarSubscriptions.delete(subscription);
          signal?.removeEventListener('abort', subscription.unsubscribe);
        },
      };
      avatarSubscriptions.add(subscription);
      signal?.addEventListener('abort', subscription.unsubscribe, { once: true });
      return subscription.unsubscribe;
    },
    get avatarRegistrationState() { return initialData ? registrationState : 'unavailable'; },
    get avatarRegistrationOptions() { return initialData?.registration ? registrationOptions : null; },
    async checkAvatarName(name, { signal } = {}) {
      assertAvatarRegistration('available', signal);
      validateAvatarName(name);
      let namePending = false;
      try {
        await withRegistrationChannel(lobby, signal, async (socket, requestSignal) => {
          const code = await requestAvatarName(socket, name, requestSignal, () => { namePending = true; });
          namePending = false;
          if (code !== 0) throw new SessionError(code === 1 ? 'avatar-name-taken' : 'avatar-name-invalid', code);
        });
      } catch (error) {
        if (namePending) {
          registrationState = 'uncertain';
          throw new SessionError('avatar-name-uncertain');
        }
        throw error;
      }
    },
    // RegistView.registration sends Lobby CS10 alone: the name was checked when NameInput was confirmed.
    async createAvatar(selection, { signal } = {}) {
      assertAvatarRegistration('available', signal);
      const fields = avatarRegistrationFields(selection ?? {}, registrationOptions);

      let createSent = false;
      registrationState = 'creating';
      try {
        return await withRegistrationChannel(lobby, signal, async (socket, requestSignal) => {
          const reply = await submitAvatarRegistration(socket, fields, requestSignal, {
            markSent() { createSent = true; },
            markProfile() { registrationLobbyPatch = {}; },
          });
          requestSignal.throwIfAborted();
          if (!reply) {
            createSent = false;
            throw new SessionError('avatar-create-rejected');
          }
          Object.assign(reply.avatar, registrationLobbyPatch);
          confirmedAvatar = reply;
          registrationState = 'confirmed';
          return { avatarId: reply.avatar.id, name: reply.avatar.name };
        });
      } catch (error) {
        registrationState = createSent ? 'uncertain' : 'available';
        if (createSent) throw new SessionError('avatar-create-uncertain');
        throw error;
      } finally {
        registrationLobbyPatch = null;
        if (registrationState !== 'confirmed') registrationPartEvents.length = 0;
      }
    },
    async enterAvatarTutorial({ signal } = {}) {
      assertAvatarRegistration('confirmed', signal);
      let notified = false;
      registrationState = 'activating';
      try {
        return await withRegistrationChannel(data, signal, async (socket, requestSignal) => {
          // The original client rebinds the new avatar on Data before playing the tutorial.
          // This command has no profile reply. The profile comes from the verified Lobby SC4.
          socket.send(DATA_AVATAR_CREATED_REQUEST, []);
          notified = true;
          const pong = await socket.ask(3, [], [data.pong], { signal: requestSignal, allowOther: true });
          pong.done();
          requestSignal.throwIfAborted();
          socket.assertOpen();
          const { questData: profileQuests, avatarItemInventory: profileItems,
            avatarPartInventory: profileParts, slotInventory: profileSlots, ...profile } = confirmedAvatar;
          initialData = { ...initialData, ...profile, registration: null };
          questData = profileQuests;
          replaceAvatarItems(profileItems);
          confirmedAvatar = null;
          registrationState = 'active';
          replaceAvatarParts(profileParts);
          replaceLobbySlotInventory(profileSlots);
          for (const event of registrationPartEvents) recordAvatarPartEvent(event);
          registrationPartEvents.length = 0;
          publishAvatar();
          return profile.avatar;
        });
      } catch (error) {
        registrationState = notified ? 'uncertain' : 'confirmed';
        if (notified) {
          confirmedAvatar = null;
          registrationPartEvents.length = 0;
          throw new SessionError('avatar-tutorial-uncertain');
        }
        throw error;
      }
    },
    recordAvatarTutorialChapter(type, { signal } = {}) {
      assertAvatarRegistration('active', signal);
      if (![1, 2, 3].includes(type)) throw new SessionError('avatar-registration-unavailable');
      // Auth CS9 stores the chapter when the original movie starts and has no reply.
      auth.send(AUTH_TUTORIAL_PLAYED_REQUEST, [signedByte(type)]);
    },
    get deckEditState() {
      if (!initialData) return 'unavailable';
      if (deckGrowthState === 'uncertain') return 'uncertain';
      return deckEditState ?? (editableDeck()?.cards.length < CHARACTER_DECK_SIZE ? 'available' : 'unavailable');
    },
    getLobbyDeckGrowthState: () => deckGrowthState,
    levelUpLobbyDeckCard,
    async addDeckCard(inventoryId, { signal, deckIndex = 1, position, verify = false } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (questRequest || questReturn || profileRequest) throw new SessionError('busy');
      const reconcile = verify === true;
      const deck = editableDeck(reconcile ? deckIndex : 1, reconcile);
      if (deckEditState || !deck || deck.cards.length >= CHARACTER_DECK_SIZE
          || (position !== undefined && position !== deck.cards.length)) {
        throw new SessionError('deck-edit-unavailable');
      }
      const candidate = initialData.deckCollection.binder.find((card) => card.inventoryId === inventoryId);
      if (!candidate) throw new SessionError('deck-card-unavailable');
      const ticket = Object.freeze({
        playerId, avatarId: initialData.avatar.id, inventoryId: candidate.inventoryId, cardId: candidate.cardId,
        deckIndex: deck.index, position: deck.cards.length, previousCards: deck.cards,
      });
      return writeDeckCard(ticket, { signal, reconcile: reconcile ? reconcileDeckAppend : undefined });
    },
    async removeDeckCard(inventoryId, { signal, deckIndex, position, returnedInventoryIds } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (questRequest || questReturn || profileRequest) throw new SessionError('busy');
      if (deckEditState || !Number.isInteger(deckIndex) || deckIndex < 1) throw new SessionError('deck-edit-unavailable');
      const deck = editableDeck(deckIndex, true);
      const candidate = deck?.cards.find(card => card.inventoryId === inventoryId);
      if (!candidate || candidate.position !== position) throw new SessionError('deck-card-unavailable');
      if (returnedInventoryIds !== undefined && (!Array.isArray(returnedInventoryIds)
        || !returnedInventoryIds.includes(inventoryId) || returnedInventoryIds.length > deck.cards.length)) {
        throw new SessionError('deck-card-unavailable');
      }
      const ticket = Object.freeze({
        playerId, avatarId: initialData.avatar.id, inventoryId: candidate.inventoryId, cardId: candidate.cardId,
        deckIndex: deck.index, position: candidate.position, previousCards: deck.cards,
        returnedInventoryIds: returnedInventoryIds && Object.freeze(returnedInventoryIds.slice()),
      });
      return writeDeckCard(ticket, { signal, mode: 'remove', reconcile: reconcileDeckRemoval });
    },
    editDeckSlot,
    async swapDeckCards(inventoryId, targetInventoryId, { signal, deckIndex, position, targetPosition } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (questRequest || questReturn || profileRequest) throw new SessionError('busy');
      if (deckEditState || !Number.isInteger(deckIndex) || deckIndex < 1) throw new SessionError('deck-edit-unavailable');
      const deck = editableDeck(deckIndex, true);
      const source = deck?.cards.find(card => card.inventoryId === inventoryId);
      const target = deck?.cards.find(card => card.inventoryId === targetInventoryId);
      if (!source || !target || source.position !== position || target.position !== targetPosition) {
        throw new SessionError('deck-card-unavailable');
      }
      const ticket = Object.freeze({
        playerId, avatarId: initialData.avatar.id, inventoryId: source.inventoryId, cardId: source.cardId,
        targetInventoryId: target.inventoryId, targetCardId: target.cardId,
        deckIndex: deck.index, position, targetPosition, previousCards: deck.cards,
      });
      return writeDeckCard(ticket, { signal, mode: 'swap', reconcile: reconcileDeckSwap });
    },
    get questAdventure() {
      if (!adventure) return null;
      const { inventoryId, slot, state, channel, run } = adventure;
      const nextLands = ['encounter', 'progress'].includes(state) ? availableNextLands(adventure) : [];
      return {
        inventoryId, slot, state: nextLands.length ? 'between-lands' : state, closed: channel.socket.closed,
        nextLands, progress: run.progress, damage: run.damage?.slice() ?? null, emptyTerrain: adventure.emptyTerrain === true,
        fixedGemTreasure: adventure.fixedGemTreasure ? { ...adventure.fixedGemTreasure } : null,
      };
    },
    get questBattle() { return adventure?.battle?.snapshot() ?? null; },
    get questSettlement() { return adventure?.battle?.settlement ?? null; },
    async readQuestInventory({ signal } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (!initialData.avatar) return null;
      if (!questData) throw new SessionError('protocol');
      return { ...questData, rows: questData.rows.map((row) => ({ ...row })) };
    },
    async openQuestScene({ signal, continuity = false } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (!initialData.avatar || !questData) throw new SessionError('protocol');

      let scene;
      try {
        return await readFromQuest(async (socket, confirm, questSignal, channel) => {
          scene = { channel, state: 'opening', subscriptions: new Set(), failedDiscoveries: new Set(), senders: new Map() };
          questScene = scene;
          channel.retained = true;
          return readQuestInventoryPushes(socket, confirm, questSignal, { sceneChannel: channel });
        }, signal, async (liveRows) => {
          const { socket } = scene.channel;
          socket.assertOpen();
          const rows = mergeQuestSceneRows(questData.rows, liveRows.map(({ senderName, ...row }) => {
            if (senderName) scene.senders.set(row.inventoryId, { questId: row.questId, name: senderName });
            return row;
          }));
          for (const row of liveRows) {
            if (questConfirmations.get(row.inventoryId) === row.questId) questConfirmations.delete(row.inventoryId);
          }
          questData.rows = rows;
          if (continuity) {
            const entries = [];
            const unsubscribe = socket.observe([QUEST_CONTINUITY_JOURNAL], reply => entries.push(reply.takeRest(4 * 1024 * 1024)));
            try {
              questPageId ??= Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
                byte => byte.toString(16).padStart(2, '0')).join('');
              const reply = await socket.ask(QUEST_CONTINUITY_COMMAND, [questPageId],
                [QUEST_CONTINUITY_COMMAND], { signal, allowOther: true });
              scene.continuity = true;
              unsubscribe();
              const info = readQuestContinuity(reply);
              const { checkpoint } = info;
              if (checkpoint && (info.battle || info.progress != null)) scene.resumeOffer = { info, entries };
            } finally {
              unsubscribe();
            }
          }
          scene.state = 'open';
          if (scene.continuity) trackQuestVisibility(scene);
          // QuestCtrl inherits DuelCtrl#getServerDisconnectedHandler but never enters DuelCtrl.GAME_STAGE, so a lost
          // Quest connection is only marked: the map, a run through its lands and a battle stay without a message,
          // and later requests go unanswered.
          if (!scene.continuity) socket.keepOnDrop(() => !scene.closeTask);
          publishQuestScene(scene);
          scheduleQuestDiscovery(scene);
          return {
            get snapshot() { return scene.snapshot; },
            get battleClock() { return scene.clock; },
            ...(scene.continuity ? {
              get resumeOffer() {
                return scene.resumeOffer ? {
                  inventoryId: scene.resumeOffer.info.checkpoint.inventoryId,
                  questId: scene.resumeOffer.info.checkpoint.questId,
                  battle: scene.resumeOffer.info.battle,
                  backgroundResume: scene.resumeOffer.info.backgroundResume,
                } : null;
              },
              async continueAdventure({ signal } = {}) {
                if (!scene.resumeOffer) return;
                const { info, entries } = scene.resumeOffer;
                await restoreQuestAdventure(scene, info, entries, signal ?? new AbortController().signal);
                scene.resumeOffer = null;
                publishQuestScene(scene);
                scheduleQuestDiscovery(scene);
              },
              async discardAdventure({ signal } = {}) {
                const offer = scene.resumeOffer;
                if (!offer) return;
                await abandonQuestScene(scene, offer.info.checkpoint, signal);
              },
              async abandonBattle({ signal } = {}) {
                const current = scene.adventure;
                if (current?.state !== 'encounter') throw new SessionError('quest-abort-unavailable');
                await abandonQuestScene(scene, current.selected, signal, current);
              },
              pauseBattle: ({ signal } = {}) => setQuestBattlePause(scene, true, signal),
              resumeBattle: ({ signal } = {}) => setQuestBattlePause(scene, false, signal),
            } : {}),
            subscribe(listener, { signal } = {}) {
              if (scene.state !== 'open' || signal?.aborted || typeof listener !== 'function') return () => {};
              const subscription = {
                listener,
                unsubscribe() {
                  scene.subscriptions.delete(subscription);
                  signal?.removeEventListener('abort', subscription.unsubscribe);
                },
              };
              scene.subscriptions.add(subscription);
              signal?.addEventListener('abort', subscription.unsubscribe, { once: true });
              return subscription.unsubscribe;
            },
            search: (mapId, timerIndex, { signal } = {}) => searchQuestScene(scene, mapId, timerIndex, signal),
            canUseAvatarItem: (inventoryId) => canUseQuestSceneAvatarItem(scene, inventoryId),
            useAvatarItem: (inventoryId, options) => useQuestSceneAvatarItem(scene, inventoryId, options),
            acknowledge: (inventoryId, { signal } = {}) => acknowledgeQuestScene(scene, inventoryId, signal),
            selectDeck: (delta, { signal } = {}) => selectQuestSceneDeck(scene, delta, signal),
            start: (inventoryId, { signal } = {}) => startQuestScene(scene, inventoryId, signal),
            drop: (inventoryId, { signal } = {}) => dropQuestScene(scene, inventoryId, signal),
            abort: (inventoryId, { signal } = {}) => abortQuestScene(scene, inventoryId, signal),
            present: (inventoryId, avatarId, { signal } = {}) => presentQuestScene(scene, inventoryId, avatarId, signal),
            enterLand: (slot, { signal } = {}) => enterQuestSceneLand(scene, slot, signal),
            confirmTerrainReward: ({ signal } = {}) => confirmQuestSceneTerrainReward(scene, signal),
            readyBattle: ({ signal, encounterKey } = {}) => runQuestSceneBattle(scene, 'ready', signal,
              (battle, active) => battle.ready(active), undefined, encounterKey),
            async chooseMove(direction, { signal, moveTurn, encounterKey } = {}) {
              if (!Number.isInteger(direction) || direction < -1 || direction > DIRECTION_CHARA_CHANGE
                  || direction === DIRECTION_PENDING) throw new SessionError('protocol');
              return runQuestSceneBattle(scene, 'direction', signal, (battle, active) => battle.choose(direction, active), moveTurn, encounterKey);
            },
            async chooseCharacter(index, { signal, moveTurn, encounterKey } = {}) {
              if (!Number.isInteger(index) || index < 0 || index >= CHARACTER_DECK_SIZE) throw new SessionError('quest-character-unavailable');
              return runQuestSceneBattle(scene, 'character', signal, (battle, active) => battle.chooseCharacter(index, active), moveTurn, encounterKey);
            },
            async rotateMoveCard(cardId, { signal, moveTurn, encounterKey } = {}) {
              if (!validQuestCardId(cardId)) throw new SessionError('quest-card-unavailable');
              return runQuestSceneBattle(scene, 'rotate', signal, (battle, active) => battle.rotateMoveCard(cardId, active), moveTurn, encounterKey);
            },
            async addMoveCard(cardId, { signal, moveTurn, encounterKey } = {}) {
              if (!validQuestCardId(cardId)) throw new SessionError('quest-card-unavailable');
              return runQuestSceneBattle(scene, 'add', signal, (battle, active) => battle.addCard(cardId, undefined, active), moveTurn, encounterKey);
            },
            async removeMoveCard(cardId, { signal, moveTurn, encounterKey } = {}) {
              if (!validQuestCardId(cardId)) throw new SessionError('quest-card-unavailable');
              return runQuestSceneBattle(scene, 'remove', signal, (battle, active) => battle.removeCard(cardId, active), moveTurn, encounterKey);
            },
            commitMove: ({ signal, moveTurn, encounterKey } = {}) => runQuestSceneBattle(scene, 'commit', signal,
              (battle, active) => battle.commit(active), moveTurn, encounterKey),
            async addBattleCard(cardId, { signal, exchangeKey, encounterKey } = {}) {
              if (!validQuestCardId(cardId)) throw new SessionError('quest-card-unavailable');
              return runQuestSceneBattle(scene, 'combat-add', signal, (battle, active) => battle.addBattleCard(cardId, undefined, active), exchangeKey, encounterKey);
            },
            async removeBattleCard(cardId, { signal, exchangeKey, encounterKey } = {}) {
              if (!validQuestCardId(cardId)) throw new SessionError('quest-card-unavailable');
              return runQuestSceneBattle(scene, 'combat-remove', signal, (battle, active) => battle.removeBattleCard(cardId, active), exchangeKey, encounterKey);
            },
            async rotateBattleCard(cardId, { signal, exchangeKey, encounterKey } = {}) {
              if (!validQuestCardId(cardId)) throw new SessionError('quest-card-unavailable');
              return runQuestSceneBattle(scene, 'combat-rotate', signal, (battle, active) => battle.rotateBattleCard(cardId, active), exchangeKey, encounterKey);
            },
            commitBattle: ({ signal, exchangeKey, encounterKey } = {}) => runQuestSceneBattle(scene, 'combat-commit', signal,
              (battle, active) => battle.commitBattle(active), exchangeKey, encounterKey),
            nextBattleReward: (options) => runQuestSceneReward(scene, 'next', options),
            guessBattleReward: async (direction, options) => {
              if (direction !== 'high' && direction !== 'low') throw new SessionError('quest-reward-unavailable');
              return runQuestSceneReward(scene, direction, options);
            },
            takeBattleReward: (options) => runQuestSceneReward(scene, 'take', options),
            useBattleRewardItem: (inventoryId, options) => runQuestSceneReward(scene, 'item', options, inventoryId),
            returnFromBattle: ({ signal, encounterKey } = {}) => returnFromQuestSceneBattle(scene, signal, encounterKey),
            close: () => closeQuestScene(scene),
            closed: socket.closed.then(async (reason) => {
              if (scene.closeTask) return scene.closeTask.then(() => 'closed', () => 'network');
              scene.state = 'return-uncertain';
              disposeQuestSceneOperations(scene, 'network');
              await stopQuestSceneAdventure(scene, 'network');
              if (scene.continuity && questScene === scene) questScene = undefined;
              return scene.failure ?? reason;
            }),
          };
        }, (reply) => {
          if (scene && continuity && reply.command === QUEST_HEARTBEAT_COMMAND) {
            scene.lastQuestPong = performance.now();
            return true;
          }
          if (scene && continuity && reply.command === QUEST_CONTINUITY_CLOCK) {
            scene.clock = readQuestBattleClock(reply);
            publishQuestScene(scene);
            return true;
          }
          return receiveQuestItemGrant(scene, reply);
        });
      } catch (error) {
        if (scene) await closeQuestScene(scene);
        throw error;
      }
    },
    async readQuestMaps({ signal } = {}) {
      return readFromQuest(readQuestMapList, signal);
    },
    async readQuestServiceInventory({ signal } = {}) {
      return readFromQuest(readQuestInventoryPushes, signal);
    },
    async startQuestSearch({ signal } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (questRequest) throw new SessionError('busy');
      if (searchUncertain) throw new SessionError('search-uncertain');

      const mapId = questData?.questFlag + 1;
      if (!initialData.avatar || !Number.isInteger(mapId) || mapId < 1 || mapId > MAX_QUEST_MAP_ID) {
        throw new SessionError('protocol');
      }
      const inventoryIds = questData.rows.map(({ inventoryId }) => inventoryId);
      let sent = false;
      try {
        return await readFromQuest(
          (socket, confirm, questSignal) => submitQuestSearch(socket, confirm, questSignal, mapId, inventoryIds, () => {
            sent = true;
            searchUncertain = true;
          }),
          signal,
          (result) => {
            if (result.rejection !== undefined) {
              searchUncertain = false;
              throw new SessionError('search-rejected', result.rejection);
            }
            const { row, energy } = result;
            questData.rows.push(row);
            initialData.avatar.energy = energy;
            searchUncertain = false;
            return { row: { ...row }, energy };
          },
        );
      } catch (error) {
        // Replaying a search without a result could create another row and spend more energy.
        if (sent && searchUncertain) throw new SessionError('search-uncertain');
        throw error;
      }
    },
    async checkQuestDiscovery(inventoryId, { signal } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (!questData || !Number.isInteger(inventoryId) || inventoryId < 1 || inventoryId > 0x7fffffff) {
        throw new SessionError('protocol');
      }
      const index = questData.rows.findIndex((row) => row.inventoryId === inventoryId);
      if (index < 0) return null;
      const row = questData.rows[index];
      if (row.status !== QUEST_PENDING) return row.questId > 0 ? { ...row } : null;

      return readFromQuest(
        (socket, confirm, questSignal) => readQuestDiscovery(socket, confirm, questSignal, row),
        signal,
        (confirmed) => {
          if (!confirmed) return null;
          questData.rows[index] = confirmed;
          return { ...confirmed };
        },
      );
    },
    async startQuest(inventoryId, deckIndex, { signal } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (questRequest) throw new SessionError('busy');
      assertQuestDeckCurrent();
      if (questStartUncertain) throw new SessionError('quest-start-uncertain');
      if (!questData || !Number.isInteger(inventoryId) || inventoryId < 1 || inventoryId > 0x7fffffff
          || !Number.isInteger(deckIndex) || deckIndex < 1 || deckIndex > 127) {
        throw new SessionError('protocol');
      }
      const index = questData.rows.findIndex((row) => row.inventoryId === inventoryId);
      const selected = questData.rows[index];
      const avatar = initialData.avatar;
      const deck = avatar?.questDecks?.find(({ index }) => index === deckIndex);
      if (!isStartableQuest(selected) || !deck) {
        throw new SessionError('quest-start-unavailable');
      }

      let sent = false;
      try {
        return await readFromQuest(
          (socket, confirm, questSignal) => submitQuestStart(socket, confirm, questSignal, selected, deckIndex, () => {
            sent = true;
            questStartUncertain = true;
          }),
          signal,
          (result) => {
            const started = applyQuestStart(index, selected, deck, result);
            return { ...started, row: { ...started.row } };
          },
        );
      } catch (error) {
        // Only a verified rejection can make it safe to send another start.
        if (sent && questStartUncertain) throw new SessionError('quest-start-uncertain');
        throw error;
      }
    },
    async enterQuestLand(inventoryId, slot, { signal, emptyTerrain = false, fixedGemTreasure = false } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      assertQuestAvailable();
      assertQuestDeckCurrent();
      if (!questData || !Number.isInteger(inventoryId) || inventoryId < 1 || inventoryId > 0x7fffffff
          || !Number.isInteger(slot) || slot < 0 || slot > 2 || typeof emptyTerrain !== 'boolean'
          || typeof fixedGemTreasure !== 'boolean' || (emptyTerrain && fixedGemTreasure)) {
        throw new SessionError('protocol');
      }
      const index = questData.rows.findIndex((row) => row.inventoryId === inventoryId);
      const selected = questData.rows[index];
      // Only a successful CS13 associates a deck in this login's cached inventory.
      if (selected?.status !== QUEST_IN_PROGRESS || !Number.isInteger(selected.deckIndex)
          || selected.deckIndex < 1 || selected.deckIndex > 127) {
        throw new SessionError('quest-land-unavailable');
      }

      let current;
      try {
        return await readFromQuest(
          async (socket, confirm, questSignal, channel) => {
            const run = questRun();
            let authoredTreasure = null;
            if (emptyTerrain || fixedGemTreasure) {
              const catalogSignal = AbortSignal.any([questSignal, AbortSignal.timeout(3500)]);
              run.positions = await readQuestRoute(selected.questId, catalogSignal).catch(() => null);
              questSignal.throwIfAborted();
              const authored = run.positions?.get(slot);
              authoredTreasure = fixedGemTreasure ? authored?.fixedGemTreasure ?? null : null;
              if (!(emptyTerrain ? authored?.emptyTerrain : authoredTreasure)
                  || !nextBattleLands(run.positions, slot, 0).length) {
                throw new SessionError('quest-land-unavailable');
              }
            }
            const rows = await readQuestInventoryPushes(socket, confirm, questSignal);
            if (!rows.some((row) => row.inventoryId === inventoryId && row.questId === selected.questId
                && row.status === QUEST_IN_PROGRESS)) throw new SessionError('quest-land-unavailable');
            const result = await submitQuestLand(socket, questSignal, selected, slot, () => {
              current = { inventoryId, slot, channel, selected, connected: true, state: 'entering', run };
              channel.retained = true;
              adventure = current;
              void socket.closed.then(() => {
                current.connected = false;
                if (['entering', 'encounter', 'progress'].includes(current.state)) current.state = 'uncertain';
              });
            }, (encounter) => {
              current.playerCards = encounter.playerCardIds.slice();
              current.battle = observeQuestBattle(socket, selected, slot, encounter, current.run,
                (receipt) => reconcileQuestSettlement(selected, receipt));
            }, { emptyTerrain, fixedGemTreasure: authoredTreasure });
            if (result.rejection !== undefined) {
              adventure = null;
              channel.retained = false;
            } else if (result.emptyTerrain || result.fixedGemTreasure) {
              current.run.progress = result.progress;
              current.nonCombatObserver = observeNonCombatTerrain(socket, selected, result, () => {
                if (['entering', 'progress'].includes(current.state)) current.state = 'uncertain';
              });
              current.emptyTerrain = result.emptyTerrain === true;
              current.fixedGemTreasure = result.fixedGemTreasure ? { ...result.fixedGemTreasure } : null;
            } else if (result.finish) {
              if (current.state !== 'closed') current.state = 'finished';
              channel.retained = false;
            }
            return result;
          },
          signal,
          (result) => {
            if (result.rejection !== undefined) {
              if (result.deleted) questData.rows.splice(index, 1);
              throw new SessionError('quest-land-rejected', result.rejection);
            }
            if (result.finish) questData.rows.splice(index, 1);
            else {
              current.channel.socket.assertOpen();
              if (current.state === 'uncertain') throw new SessionError('quest-land-uncertain');
              if (result.fixedGemTreasure) initialData.avatar.gems = result.fixedGemTreasure.balance;
              current.state = result.encounter ? 'encounter' : 'progress';
            }
            return result;
          },
        );
      } catch (error) {
        if (current && adventure === current) {
          if (current.state !== 'closed' && current.state !== 'finished') current.state = 'uncertain';
          throw new SessionError('quest-land-uncertain');
        }
        throw error;
      }
    },
    async enterNextQuestLand(slot, { signal } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      if (questRequest || questReturn || adventure?.battle?.busy) throw new SessionError('busy');
      if (adventure?.state === 'uncertain') throw new SessionError('quest-land-uncertain');
      const current = adventure;
      if (!validQuestSlot(slot) || !['encounter', 'progress'].includes(current?.state) || !current.connected
          || !availableNextLands(current).some((land) => land.slot === slot)) {
        throw new SessionError('quest-land-unavailable');
      }
      const previousBattle = current.battle;
      const previousObserver = previousBattle ?? current.nonCombatObserver;
      const previousState = current.state;

      auth.assertOpen();
      for (const { socket } of channels) socket.assertOpen();
      const { socket } = current.channel;
      const controller = new AbortController();
      const cancel = () => controller.abort(new SessionError('cancelled'));
      signal?.addEventListener('abort', cancel, { once: true });
      const timeout = setTimeout(() => controller.abort(new SessionError('timeout')), TIMEOUT);
      let dispatched = false;
      current.state = 'entering';
      const task = (async () => {
        if (current.heartbeat) await bounded(current.heartbeat, controller.signal);
        const pong = await socket.ask(3, [], [3], { signal: controller.signal, allowOther: true });
        pong.done();
        if (current.state !== 'entering' || !availableNextLands(current).some((land) => land.slot === slot)) {
          throw new SessionError('quest-land-unavailable');
        }

        const damage = current.run.damage?.slice();
        const result = await submitQuestLand(socket, controller.signal, current.selected, slot,
          () => { dispatched = true; }, (encounter) => {
            if ((current.playerCards && !sameValues(encounter.playerCardIds, current.playerCards))
                || (damage && !sameValues(encounter.playerDamage, damage))) {
              throw new SessionError('protocol');
            }
            current.playerCards ??= encounter.playerCardIds.slice();
            current.run.damage ??= encounter.playerDamage.slice();
            current.battle = observeQuestBattle(socket, current.selected, slot, encounter, current.run,
              (receipt) => reconcileQuestSettlement(current.selected, receipt));
            current.slot = slot;
            current.emptyTerrain = false;
            current.fixedGemTreasure = null;
            current.nonCombatObserver = null;
            void previousObserver.stop('closed');
          });
        controller.signal.throwIfAborted();
        if (result.rejection !== undefined && !result.deleted) throw new SessionError('quest-land-rejected', result.rejection);
        if (!result.encounter) throw new SessionError('protocol');
        return result;
      })();
      questRequest = { controller, task };
      try {
        const result = await task;
        if (current.state !== 'entering') throw new SessionError('network');
        current.state = 'encounter';
        return result;
      } catch (error) {
        if (current.state === 'closed') throw error;
        if (current.battle === previousBattle) previousObserver.resume();
        if (dispatched && error.kind !== 'quest-land-rejected') {
          current.state = 'uncertain';
          throw new SessionError('quest-land-uncertain');
        }
        if (current.state === 'entering') current.state = previousState;
        throw error;
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', cancel);
        questRequest = null;
      }
    },
    async readyQuestBattle({ signal } = {}) {
      return activeBattle().ready(signal);
    },
    async chooseQuestMove(direction, { signal } = {}) {
      if (!Number.isInteger(direction) || direction < -1 || direction > DIRECTION_CHARA_CHANGE
          || direction === DIRECTION_PENDING) throw new SessionError('protocol');
      return activeBattle().choose(direction, signal);
    },
    async chooseQuestCharacter(index, { signal } = {}) {
      if (!Number.isInteger(index) || index < 0 || index > 2) throw new SessionError('quest-character-unavailable');
      return activeBattle().chooseCharacter(index, signal);
    },
    async addQuestMoveCard(cardId, up, { signal } = {}) {
      if (!validQuestCardId(cardId) || typeof up !== 'boolean') {
        throw new SessionError('quest-card-unavailable');
      }
      return activeBattle().addCard(cardId, up, signal);
    },
    async removeQuestMoveCard(cardId, { signal } = {}) {
      if (!validQuestCardId(cardId)) {
        throw new SessionError('quest-card-unavailable');
      }
      return activeBattle().removeCard(cardId, signal);
    },
    async commitQuestMove({ signal } = {}) {
      return activeBattle().commit(signal);
    },
    async addQuestBattleCard(cardId, up, { signal } = {}) {
      if (!validQuestCardId(cardId) || typeof up !== 'boolean') throw new SessionError('quest-card-unavailable');
      return activeBattle().addBattleCard(cardId, up, signal);
    },
    async removeQuestBattleCard(cardId, { signal } = {}) {
      if (!validQuestCardId(cardId)) throw new SessionError('quest-card-unavailable');
      return activeBattle().removeBattleCard(cardId, signal);
    },
    async commitQuestBattle({ signal } = {}) {
      return activeBattle().commitBattle(signal);
    },
    async returnFromQuest({ signal } = {}) {
      if (signal?.aborted) throw new SessionError('cancelled');
      if (!initialData) throw new SessionError('network');
      const current = adventure;
      if (questRequest || questReturn || current?.battle?.busy) throw new SessionError('busy');
      if (current?.state === 'return-uncertain') throw new SessionError('quest-return-uncertain');
      const settlement = current?.battle?.settlement;
      if (!settlement?.canReturn || current.state !== 'encounter' || !current.connected) {
        throw new SessionError('quest-return-unavailable');
      }

      const controller = new AbortController();
      const cancel = () => controller.abort(new SessionError('cancelled'));
      signal?.addEventListener('abort', cancel, { once: true });
      current.state = 'returning';
      const task = current.channel.socket.releaseQuest(controller.signal);
      questReturn = { controller, task };
      try {
        await task;
        controller.signal.throwIfAborted();
        await current.battle.stop('closed');
        controller.signal.throwIfAborted();
        adventure = null;
        return settlement;
      } catch (error) {
        if (current.state === 'closed') throw error;
        current.state = 'return-uncertain';
        throw new SessionError('quest-return-uncertain');
      } finally {
        questReturn = null;
        signal?.removeEventListener('abort', cancel);
      }
    },
    closed,
    close: () => stop('closed'),
  };
}

// AuthServer sends the selected request before dispatching the title connect event.
function notifyAuthSent(callback) {
  try { callback?.(); } catch { /* Presentation cannot interrupt an already-sent request. */ }
}

export async function registerAccount(username, password, { signal, onAuthSent } = {}) {
  if (signal?.aborted) throw new SessionError('cancelled');
  if (typeof username !== 'string' || typeof password !== 'string'
      || !LOGIN_FIELD.test(username) || !LOGIN_FIELD.test(password)) {
    throw new SessionError('account-register-invalid');
  }

  const registration = new AbortController();
  const cancel = () => registration.abort(new SessionError('cancelled'));
  signal?.addEventListener('abort', cancel, { once: true });
  let auth;
  let dispatched = false;
  let result;
  try {
    const verifierPromise = createRegistrationVerifier(username, password);
    password = '';
    const { salt, verifier } = await bounded(verifierPromise, registration.signal);
    registration.signal.throwIfAborted();
    auth = new SessionSocket(AUTH_PORT);
    await auth.open(registration.signal);
    // Original CS5 has no email field. Ruby supplies the platform email on its side.
    const reply = await auth.ask(AUTH_REGISTER_REQUEST, [username, salt, verifier, SERVER_SB], [AUTH_REGISTER_REPLY], {
      signal: registration.signal,
      onSend: () => {
        dispatched = true;
        notifyAuthSent(onAuthSent);
      },
    });
    result = reply.int();
    reply.done();
    if (result < 0 || result > 7) throw new SessionError('protocol');
  } catch (error) {
    if (dispatched) throw new SessionError('account-register-uncertain');
    throw error instanceof SessionError ? error : new SessionError('protocol');
  } finally {
    signal?.removeEventListener('abort', cancel);
    await auth?.close();
  }

  if (result === 1) throw new SessionError('account-name-taken', result);
  if (result !== 0) throw new SessionError('account-register-rejected', result);
}

export async function startSession(username, password, options = {}) {
  const { signal } = options;
  if (signal?.aborted) throw new SessionError('cancelled');
  if (typeof username !== 'string' || typeof password !== 'string'
    || !LOGIN_FIELD.test(username) || !LOGIN_FIELD.test(password)) {
    throw new SessionError('credentials');
  }
  return connectSession({ ...options, username, password, ticket: undefined });
}

export function resumeWebSession(ticket, options = {}) {
  if (!/^[a-f0-9]{64}$/.test(ticket)) return Promise.reject(new SessionError('protocol'));
  return connectSession({ ...options, ticket });
}

async function connectSession({ username, password, ticket, takeOver = false, signal, onAuthSent, onAuthenticated, onWebEnrolment, keepQuests = false }) {
  let auth;
  let sessionKeyBytes;
  const channels = [];
  const startupAvatarPatch = {};
  const startupLobbyEvents = [];
  const achievementRecords = createAchievementRecords();
  const rankingSink = { receive: null };
  let lobbyStartupComplete = false;
  let publishLobbyAvatar = (patch, command, marker, event) => {
    Object.assign(startupAvatarPatch, patch);
    if (command === LOBBY_DECK_LEVEL_REPLY) lobbyStartupComplete = true;
    if (event && event.kind !== 'gems') startupLobbyEvents.push(event);
  };
  function receiveLobbyAvatar(patch, command, marker, event) {
    if (event) achievementRecords.apply(event);
    if (event?.kind === 'achievement-rows' || event?.kind === 'failed-achievement' || event?.kind === 'drop-achievement') return;
    publishLobbyAvatar(patch, command, marker, event);
  }
  function receiveDataAchievement(event) {
    achievementRecords.apply(event);
    if (event.kind === 'achievement' || event.kind === 'new-achievement') startupLobbyEvents.push(event);
  }
  const startup = new AbortController();
  const startupSignal = startup.signal;
  const rejectStartup = (error) => startup.abort(error);
  const cancelStartup = () => rejectStartup(new SessionError('cancelled'));
  signal?.addEventListener('abort', cancelStartup, { once: true });

  function finishStartup() {
    signal?.removeEventListener('abort', cancelStartup);
    auth?.finishStartup();
    for (const { socket } of channels) {
      socket.finishStartup();
      socket.keepOnDrop();
    }
  }

  try {
    auth = new SessionSocket(AUTH_PORT, rejectStartup);
    await auth.open(startupSignal);

    let playerId;
    let sessionKey;
    let resumable = Boolean(ticket);
    if (ticket) {
      const fields = takeOver ? [ticket, 1] : [ticket];
      const reply = await auth.ask(AUTH_WEB_RESUME, fields, [AUTH_WEB_RESUME], {
        signal: startupSignal, skip: [7], onSend: () => notifyAuthSent(onAuthSent),
      });
      const result = reply.uint();
      playerId = reply.uint();
      sessionKey = reply.string(40, true);
      reply.done();
      if (result !== 0) throw new SessionError(result === 2 ? 'busy' : 'credentials');
    } else {
      const exchange = createAuthExchange();
      const challenge = authReply(await auth.ask(1, [username, exchange.publicKey], [1, 3, 4, 8, 9], {
        signal: startupSignal, skip: [7], onSend: () => notifyAuthSent(onAuthSent),
      }), 1);
      const salt = challenge.string(64);
      const serverPublicKey = challenge.string(66);
      challenge.done();
      const { proof, sessionKey: key, verify } = await bounded(
        exchange.answer(username, password, salt, serverPublicKey), startupSignal,
      );
      password = '';
      sessionKey = key;

      const certificate = authReply(await auth.ask(2, [proof], [2, 3, 4, 8, 9], {
        signal: startupSignal, skip: [7],
      }), 2);
      const cert = certificate.string(40);
      playerId = certificate.uint();
      certificate.done();
      if (!await bounded(Promise.resolve(verify(cert)), startupSignal)) throw new SessionError('protocol');
    }
    if (!playerId || !/^[0-9a-f]{40}$/.test(sessionKey)) throw new SessionError('protocol');
    sessionKeyBytes = Uint8Array.from(sessionKey.match(/../g), (pair) => Number.parseInt(pair, 16));
    // AuthServer.scErrorNo after login: 7 (ERROR_DOUBLE_LOGIN, another login pushed this one out) shuts every
    // server and shows the reload alert; 8 (ERROR_LOCK_ACOUNT) closes Auth with an Error alert; other codes only log.
    auth.expireOn(8, (reply) => {
      const code = reply.int();
      reply.done();
      return code === 7 ? 'double-login' : code === 8 ? 'locked' : null;
    });
    startupSignal.throwIfAborted();
    auth.assertOpen();
    if (typeof onAuthenticated === 'function') {
      try {
        void Promise.resolve(onAuthenticated()).catch(() => {});
      } catch {
        // A presentation callback cannot interrupt the remaining service connections.
      }
    }

    if (!ticket && onWebEnrolment) {
      try {
        const enrolmentSignal = AbortSignal.any([startupSignal, AbortSignal.timeout(5000)]);
        const reply = await auth.ask(AUTH_WEB_ENROL, [], [AUTH_WEB_ENROL], { signal: enrolmentSignal, skip: [7] });
        const code = reply.string(64);
        reply.done();
        if (/^[a-f0-9]{64}$/.test(code)) resumable = await onWebEnrolment(code, startupSignal);
      } catch {
        // Auth completed. A device-session service outage must not block ordinary login.
      }
    }

    let initialData;
    for (const { port, pong } of CHANNELS) {
      startupSignal.throwIfAborted();
      const channel = { port, pong, verified: false, keepQuests: port === DATA_PORT && keepQuests };
      let onPushedReply;
      if (port === LOBBY_PORT) {
        onPushedReply = (reply) => channel.verified && observeLobbyAvatar(reply, receiveLobbyAvatar);
      } else if (port === DATA_PORT) {
        onPushedReply = (reply) => {
          if (channel.waitingForProfile) throw new SessionError('protocol');
          if (!channel.verified) return false;
          if (reply.command === DATA_RANK_REPLY || reply.command in DATA_RANK_LIST_REPLIES) {
            // RankingData: the Lobby ranking panel's replies; before the session opens nothing asked for them.
            try { rankingSink.receive?.(reply); } catch { /* A bad ranking reply changes nothing. */ }
            return true;
          }
          try {
            if (reply.command === DATA_ACHIEVEMENT_BASELINE_REPLY && channel.recordBaselineAllowed) {
              achievementRecords.receiveBaseline(reply);
              return true;
            }
            return observeAchievementReply(reply, DATA_ACHIEVEMENT_REPLIES, (event) => {
              achievementRecords.apply(event);
              // DataServer reports them as well; before the session opens they wait with the other startup events.
              if (event.kind === 'achievement' || event.kind === 'new-achievement') publishLobbyAvatar(undefined, undefined, undefined, event);
            });
          } catch {
            return true;
          }
        };
      }
      channel.socket = new SessionSocket(port, rejectStartup, onPushedReply);
      channels.push(channel);
      const data = await confirmChannel(channel, playerId, sessionKeyBytes, startupSignal, receiveDataAchievement);
      if (data) initialData = data;
    }
    startupSignal.throwIfAborted();
    auth.assertOpen();
    for (const { socket } of channels) socket.assertOpen();
    finishStartup();
    if (initialData.avatar) Object.assign(initialData.avatar, startupAvatarPatch);
    else achievementRecords.reset();
    return activeSession(auth, channels, playerId, sessionKeyBytes, initialData, (receiver) => {
      publishLobbyAvatar = receiver;
    }, lobbyStartupComplete, startupLobbyEvents, achievementRecords, rankingSink, resumable);
  } catch (error) {
    finishStartup();
    achievementRecords.close();
    sessionKeyBytes?.fill(0);
    await closeSession(auth, channels);
    throw error instanceof SessionError ? error : new SessionError('protocol');
  }
}
