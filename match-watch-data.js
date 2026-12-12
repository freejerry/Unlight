// Ruby WatchServer (watchcommand.rb) replays the GameServer events that the host's duel recorded.
// Its SC table repeats gamecommand.rb with sc_watch_cancel inserted at 5, without the sealed event (Game SC51)
// and with five spectator commands appended. Field layouts match Game except where noted below.

export const WATCH_ERROR_REPLY = 4;
export const WATCH_CANCEL_REPLY = 5;
export const WATCH_MESSAGE_REPLY = 6;
export const WATCH_MESSAGE_STR_DATA_REPLY = 7;
export const WATCH_SESSION_REPLY = 8;
export const WATCH_DUEL_START_REPLY = 11;
export const WATCH_FINISH_EVENT_REPLY = 92;
export const WATCH_CHARA_BUFF_REPLY = 93;
export const WATCH_RESET_DECK_REPLY = 94;
export const WATCH_INITIATIVE_DISTANCE_REPLY = 95;
export const WATCH_ROOM_OUT_REPLY = 96;

export const WATCH_START_REQUEST = 4;
export const WATCH_COMMAND_GET_START_REQUEST = 5;
export const WATCH_FINISH_REQUEST = 6;
export const WATCH_CANCEL_REQUEST = 9;

const WATCH_DAMAGE_REPLY = 44; // sc_entrant_damaged_event: damage is a char here, an int in Game.
const WATCH_PARTY_DAMAGE_REPLY = 45; // sc_entrant_party_damaged_event: likewise.
const WATCH_CHANGE_CHARA_CARD_REPLY = 82; // A CharaCard ID, as Quest sends; Game sends a passive ID.
const MAX_INT32 = 0x7fffffff;

/** The Game SC number of a Watch SC event, or null for Watch-only and settlement commands. */
export function gameReplyForWatch(command) {
  if (command === WATCH_MESSAGE_REPLY || command === WATCH_MESSAGE_STR_DATA_REPLY) return command - 1;
  // Watch SC12/13 duel finishes are never sent: the spectator receives SC92 instead.
  if (command >= 14 && command <= 51) return command - 1;
  if (command >= 52 && command <= 91) return command;
  return null;
}

export function watchReplyForGame(command) {
  if (command === 5 || command === 6) return command + 1;
  if (command >= 13 && command <= 50) return command + 1;
  if (command >= 52 && command <= 91) return command;
  return null;
}

export const isWatchCharaCardChange = command => command === WATCH_CHANGE_CHARA_CARD_REPLY;

/** Present Watch damage chars through the Game int reader used by the battle core. */
export function adaptWatchReply(reply) {
  const charIndex = reply.command === WATCH_DAMAGE_REPLY ? 0 : reply.command === WATCH_PARTY_DAMAGE_REPLY ? 1 : -1;
  if (charIndex < 0) return reply;
  let ints = 0;
  return { ...reply, int: () => (ints++ === charIndex ? reply.byte() : reply.int()) };
}

function numberList(value, { masked = false } = {}) {
  if (value === '') return Object.freeze([]);
  return Object.freeze(value.split(',').map((item, index) => {
    const id = Number(item);
    if (String(id) !== item || id < 0 || id > MAX_INT32 || (!masked && index === 0 && id === 0)) {
      throw new Error('Invalid Watch number list.');
    }
    return id;
  }));
}

/** WatchController#do_determine_session: player B's id and name, both rosters, the dialogue and both damage lists. */
export function readWatchSession(reply) {
  const opponentPlayerId = reply.int();
  const opponentName = reply.string(1024);
  const playerCardIds = numberList(reply.string(1024));
  const opponentCardIds = numberList(reply.string(1024), { masked: true });
  const startDialogue = reply.string(64 * 1024, true);
  const startDialogueId = reply.int();
  const stage = reply.byte();
  const playerDamage = numberList(reply.string(1024, true), { masked: true });
  const opponentDamage = numberList(reply.string(1024, true), { masked: true });
  reply.done();
  const rule = playerCardIds.length === 3 ? 1 : 0;
  if (opponentPlayerId <= 0 || ![1, 3].includes(playerCardIds.length) || opponentCardIds.length !== playerCardIds.length
      || opponentCardIds[0] <= 0 || startDialogueId < 0 || stage < 0
      || playerDamage.length !== playerCardIds.length || opponentDamage.length !== opponentCardIds.length) {
    throw new Error('Invalid Watch session.');
  }
  return Object.freeze({ opponentPlayerId, opponentName, playerCardIds, opponentCardIds, startDialogue, startDialogueId,
    stage, rule, playerDamage, opponentDamage });
}

/** sc_three_to_three_duel_start: Watch always sends this form, with multi false for 1vs1. */
export function readWatchStart(reply, rule) {
  const deckSize = reply.byte();
  const playerEventDeckSize = reply.byte();
  const opponentEventDeckSize = reply.byte();
  const distance = reply.byte();
  const multi = reply.byte();
  reply.done();
  if ([deckSize, playerEventDeckSize, opponentEventDeckSize].some(size => size < 0)
    || distance < 1 || distance > 3 || multi !== rule) throw new Error('Invalid Watch duel start.');
  return Object.freeze({ deckSize, playerEventDeckSize, opponentEventDeckSize, distance, multi: multi === 1 });
}

/** sc_watch_duel_finish_event: whether the duel ended normally and the winner's avatar name. */
export function readWatchFinish(reply) {
  const end = reply.byte();
  const winnerName = reply.string(1024, true);
  reply.done();
  if (end !== 0 && end !== 1) throw new Error('Invalid Watch finish.');
  return Object.freeze({ end: end === 1, winnerName });
}

/** sc_set_chara_buff_event: the side and its "id,value,turn,index" buffs, joined by "_". */
export function readWatchCharaBuff(reply) {
  const player = reply.byte();
  const text = reply.string(64 * 1024, true);
  reply.done();
  if (player !== 0 && player !== 1) throw new Error('Invalid Watch buff.');
  const buffs = text === '' ? [] : text.split('_').map((item) => {
    const values = item.split(',').map(Number);
    if (values.length !== 4 || values.some((value) => !Number.isInteger(value) || value < 0 || value > MAX_INT32)) {
      throw new Error('Invalid Watch buff.');
    }
    const [id, value, turn, index] = values;
    return Object.freeze({ id, value, turn, index });
  });
  return Object.freeze({ player: player === 1, buffs: Object.freeze(buffs) });
}

/** sc_reset_deck_num_event: the shared action deck's remaining count when the spectator joins. */
export function readWatchDeckReset(reply) {
  const count = reply.int();
  reply.done();
  if (count < 0) throw new Error('Invalid Watch deck count.');
  return count;
}

/** sc_set_initi_and_dist_event. WatchRealDuel sends its unset @initi, so the flag reads false. */
export function readWatchInitiative(reply) {
  const initiative = reply.byte();
  const distance = reply.int();
  reply.done();
  if ((initiative !== 0 && initiative !== 1) || distance < 1 || distance > 3) throw new Error('Invalid Watch distance.');
  return Object.freeze({ initiative: initiative === 1, distance });
}
