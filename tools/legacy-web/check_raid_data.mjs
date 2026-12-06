import assert from 'node:assert/strict';
import test from 'node:test';
import { RAID_DATA_INVENTORY_REPLY, RAID_PEERS, readRaidProfoundInventory } from '../../web-client/raid-data.js';
import { readReply } from '../../web-client/wire.js';

const int = value => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(value); return bytes; };
const text = value => Buffer.concat([int(Buffer.byteLength(value)), Buffer.from(value)]);

test('the Raid services keep their original ports', () => {
  assert.deepEqual(RAID_PEERS.map(({ service, port }) => [service, port]),
    [['raid', 12050], ['data', 12100], ['chat', 12090], ['rank', 12070]]);
});

test('sc_resend_profound_inventory reads the Profound and then the holder inventory in raiddatacommand.rb order', () => {
  // Built from the command definition: data_id, hash, close_at, created_at, state, map_id, pos_idx, copy_type,
  // set_defeat_reward, now_damage, finder_id, finder_name, inv_id, profound_id, deck_id, three card damages,
  // damage_count, inv_state, deck_status.
  const command = Buffer.alloc(2);
  command.writeUInt16BE(RAID_DATA_INVENTORY_REPLY);
  const body = Buffer.concat([command, int(3), text('abc123'), text('2026-12-01 10:00:00 +0900'), text('2026-12-01 07:00:00 +0900'),
    int(1), int(2), int(4), int(0), Buffer.from([1]), int(120), int(77), text('發現者'), int(9), int(5), int(1),
    int(0), int(2), int(0), int(3), int(1), int(0)]);
  assert.deepEqual(readRaidProfoundInventory(readReply(body)), {
    dataId: 3, hash: 'abc123', closeAt: '2026-12-01 10:00:00 +0900', createdAt: '2026-12-01 07:00:00 +0900', state: 1,
    mapId: 2, positionIndex: 4, copyType: 0, defeatReward: true, damage: 120, finderId: 77, finderName: '發現者',
    inventoryId: 9, profoundId: 5, deckId: 1, cardDamage: [0, 2, 0], damageCount: 3, inventoryState: 1, deckStatus: 0,
  });
  assert.throws(() => readRaidProfoundInventory(readReply(Buffer.concat([body, Buffer.from([0])]))));
});

test('the Raid count plate counts held vortices that are neither over nor given up', async () => {
  const { battleProfoundCount } = await import('../../web-client/raid-data.js');
  // ProfoundInventory.battleProfoundCount: !isFinished (2), !isVanished (3, 4), inventory state != GIVE_UP (7).
  const rows = [[0, 0], [1, 2], [2, 3], [3, 3], [4, 3], [1, 7], [1, 5]].map(([state, inventoryState]) => ({ state, inventoryState }));
  assert.equal(battleProfoundCount(rows), 3);
  assert.equal(battleProfoundCount([]), 0);
});

test('the extracted Raid art matches its index and the raid_base chat timeline', async () => {
  const { readFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const root = new URL('../../source-login/raid-art/', import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
  for (const [file, { sha256 }] of Object.entries(index.files)) {
    assert.equal(createHash('sha256').update(await readFile(new URL(file, root))).digest('hex'), sha256, file);
  }
  // "open" ends with the plate at x 0, the deck arrows moved 376 px and Close at x 368; "close" restores frame 1.
  assert.deepEqual(index.chat.open.at(-1), { plateX: 0, deckX: 376, open: false, closeX: 368 });
  assert.deepEqual(index.chat.close.at(-1), { plateX: -368, deckX: 0, open: true, closeX: null });
  assert.deepEqual([index.chat.open.length, index.chat.close.length, index.chat.frameRate], [9, 10, 24]);
  // RaidMap.MAP_NAMES order is the map index of a Profound row.
  assert.deepEqual(index.map.regions.map(({ name }) => name),
    ['map_a', 'map_b', 'map_c0', 'map_c1', 'map_c2', 'map_c3', 'map_c4', 'map_d', 'map_e', 'map_f', 'map_g', 'map_h']);
  assert.deepEqual(index.deck.halfOrigin, [425, 545]);
  for (const key of ['code', 'deckBack', 'deckNext', 'chatOpen', 'chatClose', 'sortTime', 'sortName', 'sortRare', 'listBack', 'listNext']) {
    assert.ok(index.buttons[key].up.file in index.files && index.buttons[key].over.file in index.files, key);
  }
});

test('the Raid list reads times, rest time, boss HP and sort orders as RaidList does', async () => {
  const raid = await import('../../web-client/raid-data.js');
  // Avatar#send_prf_info: strftime("%a %b %d %H:%M:%S %Z %Y").
  assert.equal(raid.parseRaidTime('Wed Dec 02 01:52:42 UTC 2026'), Date.UTC(2026, 11, 2, 1, 52, 42));
  assert.equal(raid.parseRaidTime('Wed Dec 02 10:52:42 +0900 2026'), Date.UTC(2026, 11, 2, 1, 52, 42));
  assert.equal(raid.parseRaidTime(''), null);
  const close = Date.UTC(2026, 11, 2, 12);
  assert.equal(raid.formatProfoundRest(close, close - (11 * 3600 + 58 * 60 + 9) * 1000), '11:58');
  assert.equal(raid.formatProfoundRest(close, close - (59 * 60 + 7) * 1000), '59:07');
  assert.equal(raid.formatProfoundRest(close, close + 1), '00:00');
  assert.equal(raid.isProfoundNearClosed(close, close - 2 * 3600 * 1000 + 1), true);
  assert.equal(raid.isProfoundNearClosed(close, close - 2 * 3600 * 1000), false);
  assert.deepEqual(raid.profoundBossHp(3000, 3200), { now: 0, max: 3000 });
  assert.deepEqual(raid.profoundBossHp(0, 0), { now: 0, max: 0 });
  const rows = [
    { profoundId: 3, state: 1, rarity: 4, finderId: 9, closeAtTime: close + 30 },
    { profoundId: 1, state: 1, rarity: 6, finderId: 7, closeAtTime: close + 10 },
    { profoundId: 2, state: 3, rarity: 1, finderId: 7, closeAtTime: close },
    { profoundId: 4, state: 2, rarity: 1, finderId: 7, closeAtTime: close + 20 },
  ];
  const order = type => raid.sortProfounds(rows, type, 7, close).map(({ profoundId }) => profoundId);
  assert.deepEqual(order(raid.PROFOUND_SORT.id), [1, 3, 4]);
  assert.deepEqual(order(raid.PROFOUND_SORT.time), [1, 4, 3]);
  assert.deepEqual(order(raid.PROFOUND_SORT.rare), [4, 3, 1]);
  assert.deepEqual(order(raid.PROFOUND_SORT.finder), [1, 4, 3]);
  assert.deepEqual([0, 5, 7].map(inventoryState => raid.isProfoundListed({ inventoryState })), [true, false, false]);
});

test('vortices take the cells ProfoundPositionsManager gives them', async () => {
  const { readFile } = await import('node:fs/promises');
  const { createVortexPositions } = await import('../../web-client/raid-data.js');
  const index = JSON.parse(await readFile(new URL('../../source-login/raid-art/index.json', import.meta.url), 'utf8'));
  const positions = createVortexPositions(index.map);
  const region = index.map.regions[1];
  const left = Math.trunc(region.x - 80 / 2);
  const top = Math.trunc(region.y - 30 / 2);
  assert.deepEqual(positions.place(11, 1, 0), [left, top]);
  // Cell 1 is an odd column: half a step lower. A taken cell passes the vortex on to the next one.
  assert.deepEqual(positions.place(12, 1, 1), [left + 40, top + 15]);
  assert.deepEqual(positions.place(13, 1, 1), [left + 80, top]);
  assert.deepEqual(positions.place(14, 1, 9), [left + 160, top + 30]);
  assert.deepEqual(positions.place(15, 1, 9), [left + 120, top + 15]);
  positions.release(12, 1);
  assert.deepEqual(positions.place(16, 1, 1), [left + 40, top + 15]);
  assert.equal(positions.place(17, 99, 0), null);
  for (const kind of ['normal', 'another', 'event']) {
    assert.equal(index.vortices[kind].swirl.length, 8, kind);
    assert.equal(index.vortices[kind].rare.length, 10, kind);
  }
});

test('the detail panel reads its clock, ranking pages and damage rows as the Flash models do', async () => {
  const raid = await import('../../web-client/raid-data.js');
  const { deflateSync } = await import('node:zlib');
  // TimeFormat.toString.
  assert.equal(raid.formatRaidClock((11 * 3600 + 58 * 60 + 24) * 1000), '11:58:24');
  assert.equal(raid.formatRaidClock((58 * 60 + 4) * 1000), '58:04');
  assert.equal(raid.formatRaidClock(0), '00:00');
  assert.equal(raid.formatRaidClock(((24 + 3) * 3600 + 5 * 60) * 1000), '1d03h05m');
  // sc_update_ranking_list: deflated prf_id, start char and "name,arrow,point" triples.
  const list = Buffer.concat([int(26), Buffer.from([5]), text('甲_rename,1,7500,乙,0,30')]);
  const packed = Buffer.concat([Buffer.from([0, raid.RAID_RANK_LIST_REPLY]), deflateSync(list)]);
  const page = await raid.readRaidRankingList(readReply(packed));
  assert.deepEqual(page, { profoundId: 26, start: 5, rows: [['甲_rename', '1', '7500'], ['乙', '0', '30']] });
  const asked = [];
  let clock = 0;
  const ranking = raid.createProfoundRanking({
    requestList: (offset, count) => asked.push(['list', offset, count]), requestMine: () => asked.push(['mine']), now: () => clock,
  });
  assert.deepEqual(ranking.getRanking(5, 5).names, Array(5).fill('------'));
  ranking.getRanking(5, 5);
  assert.deepEqual(asked, [['list', 5, 5]]);
  ranking.updateData(page.start, page.rows);
  assert.deepEqual(ranking.getRanking(5, 5), { names: ['甲', '乙', '------', '------', '------'], arrows: [1, 0, 0, 0, 0],
    points: [7500, 30, 0, 0, 0] });
  // An empty list is one row with an empty name: rank 1 keeps its entry, the other four are cleared.
  ranking.updateData(5, [['', undefined, undefined]]);
  assert.deepEqual(ranking.getRanking(5, 5).names, ['甲', '------', '------', '------', '------']);
  // The own rank is asked the first time it is read; a changed rank within the hundred reloads the pages.
  assert.deepEqual(ranking.peek(), { rank: 0, point: 0 });
  assert.equal(ranking.myRank, 0);
  assert.equal(ranking.myRank, 0);
  ranking.updateMyRank(1, 7500);
  ranking.getRanking(5, 5);
  assert.deepEqual(asked, [['list', 5, 5], ['mine'], ['list', 5, 5]]);
  clock = 15 * 60 * 1000 + 1;
  ranking.getRanking(5, 5);
  assert.deepEqual(asked.slice(3), [['list', 5, 5], ['mine']]);
  ranking.resetRanking();
  assert.equal(ranking.myRank, 1);
  assert.deepEqual(asked.at(-1), ['mine']);
  // sc_send_boss_damage: message type 0 is damage, 1 a repair.
  const row = type => readReply(Buffer.concat([Buffer.from([0, raid.RAID_DATA_BOSS_DAMAGE_REPLY]), int(26), int(120),
    text(`26:${type}:甲,龍鯉,120`), int(1), Buffer.from([1])]));
  assert.deepEqual(raid.readRaidBossDamage(row(0)), { profoundId: 26, damage: 120, text: '26:0:甲,龍鯉,120', state: 1,
    stateUpdate: true, repair: false });
  assert.equal(raid.readRaidBossDamage(row(1)).repair, true);
});

test('resent Profound rows, pasted codes and sc_send_profound_hash follow RaiddataServer and RaidCodePanel', async () => {
  const raid = await import('../../web-client/raid-data.js');
  const row = (state, inventoryState = 2) => ({ state, inventoryState });
  // RaiddataServer.scResendProfoundInventory with Profound.getResendStatus.
  assert.equal(raid.profoundResendChange(undefined, row(0)), 'add');
  assert.equal(raid.profoundResendChange(row(0), row(3)), 'vanish');
  assert.equal(raid.profoundResendChange(row(1), row(4)), 'vanish');
  assert.equal(raid.profoundResendChange(row(1), row(2)), 'finish');
  assert.equal(raid.profoundResendChange(row(0), row(1)), 'update');
  assert.equal(raid.profoundResendChange(row(1), row(1)), 'same');
  assert.equal(raid.profoundResendChange(row(2), row(2)), 'same');
  // A give-up counts only while the Profound state stays as it was.
  assert.equal(raid.profoundResendChange(row(1), row(1, 7)), 'vanish');
  assert.equal(raid.profoundResendChange(row(1, 7), row(1, 7)), 'same');
  assert.equal(raid.profoundResendChange(row(1, 5), row(1, 7)), 'same');
  assert.equal(raid.profoundResendChange(row(1), row(2, 7)), 'finish');
  // RaidCodePanel.hash.
  assert.equal(raid.raidCodeFromInput(''), '');
  assert.equal(raid.raidCodeFromInput('69eac654e24'), '69eac654e24');
  assert.equal(raid.raidCodeFromInput('https://example.test/?pn69eac654e24&x=1'), '69eac654e24');
  assert.equal(raid.raidCodeFromInput('http://pn.example.test/#pnabc'), 'abc');
  // sc_send_profound_hash: prf_id, hash, copy_type and the defeat reward switch.
  const packed = Buffer.concat([Buffer.from([0, raid.RAID_DATA_HASH_REPLY]), int(46), text('69eac654e24'), int(1), Buffer.from([1])]);
  assert.deepEqual(raid.readRaidHash(readReply(packed)), { profoundId: 46, hash: '69eac654e24', copyType: 1, defeatReward: true });
  assert.throws(() => raid.readRaidHash(readReply(Buffer.concat([packed.subarray(0, -1), Buffer.from([2])]))), /flag/);
  assert.equal(raid.RAID_DATA_UPDATE_BOSS_HP_REQUEST, 12);
  assert.equal(raid.RAID_DATA_CHANGE_CONFIG_REQUEST, 16);
});

test('the start panel art keeps raid_turn_ch geometry and StartBattlePanel boxes', async () => {
  const { readFile } = await import('node:fs/promises');
  const index = JSON.parse(await readFile(new URL('../../source-login/raid-art/index.json', import.meta.url), 'utf8'));
  assert.deepEqual([index.layers.startPanel.width, index.layers.startPanel.height], [352, 144]);
  assert.deepEqual(index.startPanel.origin, [230, 250]);
  assert.equal(index.startPanel.turns, 18);
  assert.deepEqual(index.startPanel.turnBox, [45, 67, 40, 18]);
  assert.equal(index.startPanel.dropdownRows, 5);
  assert.deepEqual(index.buttons.startOk.hit, [96.05, 109, 159.95, 30]);
  assert.deepEqual(index.buttons.startClose.hit, [328, 0, 24, 24]);
  const strings = await import('../../source-login/error-strings.js');
  assert.equal(Object.keys(strings.ERROR_STRINGS).length, 113);
});

test('RaidServer duel replies map onto the Game numbering of gamecommand.rb', async () => {
  const raid = await import('../../web-client/raid-data.js');
  // name: [Game number, Raid number] read from gamecommand.rb and raidcommand.rb.
  const replies = { sc_error_no: [4, 4], sc_message_str_data: [6, 8], sc_one_to_one_duel_finish: [11, 12],
    sc_three_to_three_duel_finish: [12, 13], sc_duel_start_turn_phase: [13, 14], sc_duel_finish_turn_phase: [29, 30],
    sc_entrant_constraint_event: [46, 47], sc_set_field_status_event: [66, 67], sc_duel_bonus_event: [67, 96],
    sc_set_turn_event: [68, 97], sc_card_lock_event: [69, 68], sc_entrant_stuffed_toys_set_event: [91, 90],
    sc_reward_final_result: [96, 95], sc_use_item: [97, 98] };
  for (const [name, [game, wire]] of Object.entries(replies)) {
    assert.equal(raid.raidReplyForGame(game), wire, name);
    assert.equal(raid.gameReplyForRaid(wire), game, name);
  }
  const mapped = new Set();
  for (let game = 0; game < 110; game += 1) {
    const wire = raid.raidReplyForGame(game);
    if (wire === null) continue;
    assert.equal(raid.gameReplyForRaid(wire), game);
    assert.equal(mapped.has(wire), false);
    mapped.add(wire);
  }
  assert.equal(mapped.size, 89);
  // Game's own opening, inventory and achievement replies have no duel counterpart on RaidServer.
  for (const game of [5, 7, 8, 9, 10, 98, 99, 100]) assert.equal(raid.raidReplyForGame(game), null);
  for (const wire of [5, 6, 7, 9, 10, 11, 99, 100, 105, 106, 107, 108]) assert.equal(raid.gameReplyForRaid(wire), null);
  // cs_start_ok … cs_retry_reward, then cs_avatar_use_item.
  assert.deepEqual([7, 8, 20, 24, 25, 6, 26].map(raid.raidRequestForGame), [6, 7, 19, 23, 4, null, null]);
  assert.equal(raid.RAID_BOSS_DUEL_START_REQUEST, 5);

  // sc_determine_session(-1, "Boss", cards, boss cards, "", stage, three damages each).
  const session = Buffer.concat([Buffer.from([0, raid.RAID_SESSION_REPLY]), int(-1), text('Boss'), text('10'), text('30129'), text(''),
    Buffer.from([4]), int(3), int(0), int(0), int(120), int(0), int(0)]);
  assert.deepEqual(raid.readRaidSession(readReply(session)), { opponentPlayerId: -1, opponentName: 'Boss', playerCardIds: [10],
    opponentCardIds: [30129], startDialogue: '', stage: 4, playerDamage: [3], opponentDamage: [120] });
  const start = Buffer.concat([Buffer.from([0, raid.RAID_DUEL_START_REPLY]), Buffer.from([40, 6, 18, 2, 1])]);
  assert.deepEqual(raid.readRaidDuelStart(readReply(start)), { deckSize: 40, playerEventDeckSize: 6, opponentEventDeckSize: 18,
    distance: 2, multi: true });
});

test('a Raid time-up reads as a duel result and has its own result clip', async () => {
  const { readFile } = await import('node:fs/promises');
  const { readQuestDuelFinishReply } = await import('../../web-client/quest-data.js');
  const finish = result => readQuestDuelFinishReply(readReply(Buffer.concat([Buffer.from([0, 41, result]),
    ...[2, 15, 0, 100, 100, 2, 15].map(int), Buffer.from([0])])));
  assert.deepEqual(finish(6), { result: 6, bonus: false });
  assert.throws(() => finish(7));
  const index = JSON.parse(await readFile(new URL('../../source-login/quest-result-art/index.json', import.meta.url), 'utf8'));
  assert.equal(index.outcomes.timeup.frames.length, 24);
  const view = await readFile(new URL('../../source-login/quest-battle-result.js', import.meta.url), 'utf8');
  assert.match(view, /resultNames = \['win', 'lose', 'draw', 'lose', 'lose', 'lose', 'timeup'\]/);
  const stands = JSON.parse(await readFile(new URL('../../source-login/battle-card-art/index.json', import.meta.url), 'utf8'));
  for (const id of ['30001', '30019', '30129', '30135']) assert.ok(stands.stands[id]?.stand?.file, id);
});

test('the Raid duel HUD art carries every selectable end turn and the label boxes', async () => {
  const { readFile } = await import('node:fs/promises');
  const { battle } = JSON.parse(await readFile(new URL('../../source-login/quest-art/sources.json', import.meta.url), 'utf8'));
  const { raid } = battle.hud;
  assert.equal(Object.keys(raid.endTurn).length, 20);
  for (const art of Object.values(raid.endTurn)) assert.deepEqual([art.width, art.height], [47, 23]);
  assert.deepEqual([raid.point.x, raid.point.y], [512, 632]);
  assert.deepEqual([raid.score.x, raid.score.y, raid.time.x, raid.time.y, raid.time.width], [510, 645, 620, 30, 150]);
});

test('a Raid boss status limit list keeps one row per status and value and drops the ones that ran out', async () => {
  const { applyBossBuffLimit } = await import('../../source-login/quest-battle-buff.js');
  const list = [];
  applyBossBuffLimit(list, { buffId: 1, value: 1, turn: 5, limitTime: 300 }, 1000);
  applyBossBuffLimit(list, { buffId: 3, value: 2, turn: 9, limitTime: 0 }, 1000);
  assert.deepEqual(list, [{ buffId: 1, value: 1, turn: 5, limitAt: 301000 }, { buffId: 3, value: 2, turn: 9, limitAt: null }]);
  applyBossBuffLimit(list, { buffId: 1, value: 1, turn: 3, limitTime: 60 }, 2000);
  assert.deepEqual(list[0], { buffId: 1, value: 1, turn: 3, limitAt: 62000 });
  applyBossBuffLimit(list, { buffId: 1, value: 2, turn: 3, limitTime: 60 }, 63499);
  assert.equal(list.length, 3);
  applyBossBuffLimit(list, { buffId: 5, value: 1, turn: 1, limitTime: 60 }, 63500);
  assert.deepEqual(list.map(({ buffId, value }) => [buffId, value]), [[3, 2], [1, 2], [5, 1]]);
});

test('the Rage Ranking pawns cover every QuestCharaImage source and the enraged stands keep the stand box', async () => {
  const { readFile } = await import('node:fs/promises');
  const { battle } = JSON.parse(await readFile(new URL('../../source-login/quest-art/sources.json', import.meta.url), 'utf8'));
  const { rage } = battle.hud.raid;
  assert.equal(Object.keys(rage.pawns).length, 106);
  assert.equal(rage.pawns[4009].file, rage.pawns[9].file);
  assert.equal(rage.pawns[4021].file, rage.pawns[0].file);
  assert.notEqual(rage.pawns[4001].file, rage.pawns[1].file);
  assert.deepEqual([rage.x, rage.shownX, rage.y, rage.step], [775, 732, 175, 34]);
  const { stands, provenance } = JSON.parse(await readFile(new URL('../../source-login/battle-card-art/index.json', import.meta.url), 'utf8'));
  const enraged = Object.values(stands).filter(pose => pose.hate);
  assert.equal(enraged.length, 11);
  for (const { hate, stand } of enraged) {
    assert.deepEqual([hate.x, hate.y, hate.width, hate.height], [stand.x, stand.y, stand.width, stand.height]);
    assert.equal(provenance[hate.file].colorTransform, '128r+128 128g+0 128b+0');
  }
});

test('Raid comments and vortex log lines follow RaidChatCtrl and ProfoundLogs', async () => {
  const raid = await import('../../web-client/raid-data.js');
  const { deflateSync } = await import('node:zlib');
  // sc_update_comment: deflated prf_id, "name:comment" joined by commas, last_id.
  const packed = Buffer.concat([Buffer.from([0, raid.RAID_CHAT_COMMENT_REPLY]),
    deflateSync(Buffer.concat([int(7), text('甲:早安,乙_rename:hi'), int(42)]))]);
  const reply = await raid.readRaidComments(readReply(packed));
  assert.deepEqual(reply, { profoundId: 7, comments: ['甲:早安', '乙_rename:hi'], lastId: 42 });
  assert.deepEqual(raid.formatProfoundMessage('7:0:Alice,南瓜王,120'), { profoundId: 7, line: 'Alice對南瓜王造成120傷害' });
  assert.deepEqual(raid.formatProfoundMessage('7:1:南瓜王,30'), { profoundId: 7, line: '南瓜王回復30' });
  assert.deepEqual(raid.formatProfoundMessage('7:2:x'), { profoundId: 7, line: null });
  const updates = [];
  const logs = raid.createProfoundLogs({ onUpdate: id => updates.push(id) });
  assert.deepEqual(logs.lines(raid.PROFOUND_LOG.all), []);
  assert.equal(logs.lastId(), 0);
  logs.select(7);
  logs.receive(reply);
  logs.addLog(7, 'Alice對南瓜王造成120傷害');
  logs.addLog(0, 'dropped');
  assert.equal(logs.lastId(), 42);
  assert.deepEqual(logs.lines(raid.PROFOUND_LOG.chat), [{ text: '甲:早安', comment: true }, { text: '乙:hi', comment: true }]);
  assert.deepEqual(logs.lines(raid.PROFOUND_LOG.profound), [{ text: 'Alice對南瓜王造成120傷害', comment: false }]);
  assert.equal(logs.lines(raid.PROFOUND_LOG.all).length, 3);
  assert.deepEqual(updates, [7, 7, 7, 7]);
  // More than five comments wait in a stock that keeps the last ten; the timer shows them.
  const many = Array.from({ length: 12 }, (_, index) => `n:${index}`);
  logs.receive({ profoundId: 7, comments: many, lastId: 60 });
  assert.equal(logs.lines(raid.PROFOUND_LOG.chat).length, 2);
  assert.equal(logs.lastId(7), 60);
  logs.popStock();
  assert.deepEqual(logs.lines(raid.PROFOUND_LOG.chat).slice(2).map(({ text }) => text), many.slice(2));
  logs.select(8);
  assert.deepEqual(logs.lines(raid.PROFOUND_LOG.all), []);
  for (let index = 0; index < 1005; index += 1) logs.addLog(8, String(index));
  assert.equal(logs.lines(raid.PROFOUND_LOG.profound).length, 999);
  assert.equal(logs.lines(raid.PROFOUND_LOG.profound)[0].text, '6');
});

test('Raid reentry keeps each vortex log and committed cursor within one login', async () => {
  const { createProfoundLogs, PROFOUND_LOG, readRaidComments } = await import('../../web-client/raid-data.js');
  // Original Ruby RaidChat SC4 for CS5(vortex 71, cursor 0). CS5(71, 2) only returned Pong.
  const packed = Buffer.from('0004789c63606070676060307dd6b0f4d9d489cf76ac79b17299a1a15590a3a78ba79f937fa89f8b0e8a941158cad9df2f24c8df07a89109006af51984', 'hex');
  const reply = await readRaidComments(readReply(packed));
  const session = { playerId: 10 };
  const staleUpdates = [];
  const first = createProfoundLogs({ session, onUpdate: id => staleUpdates.push(id) });
  first.select(reply.profoundId);
  first.receive(reply);
  first.addLog(reply.profoundId, '先前的傷害');
  first.receive({ ...reply, comments: ['等待名稱:離場前尚未處理'], lastId: 3 }, () => {});
  // The in-flight scene can keep polling, even while it waits to apply this packet.
  assert.equal(first.lastId(), 3);
  const beforeExit = staleUpdates.slice();

  const reentered = createProfoundLogs({ session });
  assert.equal(reentered.selected, 0);
  assert.equal(reentered.lastId(), 0);
  assert.deepEqual(reentered.lines(PROFOUND_LOG.all), []);
  reentered.select(72);
  assert.equal(reentered.lastId(), 0);
  reentered.select(reply.profoundId);
  assert.equal(reentered.lastId(), 2);
  assert.deepEqual(reentered.lines(PROFOUND_LOG.chat).map(({ text }) => text), reply.comments);
  assert.deepEqual(reentered.lines(PROFOUND_LOG.all).map(({ text }) => text), [...reply.comments, '先前的傷害']);
  assert.deepEqual(staleUpdates, beforeExit);

  const signedInAgain = createProfoundLogs({ session: { playerId: session.playerId } });
  signedInAgain.select(reply.profoundId);
  assert.equal(signedInAgain.lastId(), 0);
  assert.deepEqual(signedInAgain.lines(PROFOUND_LOG.all), []);
});

test('Queued Raid comments retain their singleton timer across a scene change', async () => {
  const { createProfoundLogs, PROFOUND_LOG } = await import('../../web-client/raid-data.js');
  const session = {};
  const first = createProfoundLogs({ session });
  const comments = Array.from({ length: 12 }, (_, index) => `甲:${index}`);
  assert.equal(first.stockDelay(10000), 5000);
  first.receive({ profoundId: 7, comments, lastId: 60 });
  const reentered = createProfoundLogs({ session });
  reentered.select(7);
  assert.equal(reentered.lastId(), 60);
  assert.equal(reentered.stockDelay(14000), 1000);
  assert.deepEqual(reentered.lines(PROFOUND_LOG.chat), []);
  assert.equal(reentered.stockDelay(20500), 0);
  reentered.popStock(20500);
  assert.equal(reentered.stockDelay(20500), 4500);
  assert.deepEqual(reentered.lines(PROFOUND_LOG.chat).map(({ text }) => text), comments.slice(2));
  reentered.popStock(25000);
  assert.equal(reentered.lines(PROFOUND_LOG.chat).length, 10);
});

test('Profound notices follow ProfoundNotice.setNotice and the notice panel rules', async () => {
  const raid = await import('../../web-client/raid-data.js');
  const { deflateSync } = await import('node:zlib');
  const notices = raid.createProfoundNotices();
  // Avatar#get_profound_notice: "type:body" commands joined by "|"; a command of another type still counts for the reload list.
  const added = notices.add('18:9_渦_王_3_2-40,1&甲_rename&60,2&乙&40|17:9,3_1_1_0-3_2_2_0+5_0_30_0-0-1_5_1_0|16:9,渦_王_甲_rename|3:x|15:4,丙_rename,新渦,龍,500|');
  assert.deepEqual(added, { updateIds: [9, 9, 9, 0, 4], rankingRequests: [9] });
  // A second copy of a finished Profound's notices is dropped but counted.
  assert.deepEqual(notices.add('16:9,渦_王_甲|19:2,舊渦,蛇'), { updateIds: [9, 2], rankingRequests: [] });
  const shown = [];
  for (let notice = notices.next(); notice; notice = notices.next(notice.id)) shown.push(notice);
  assert.deepEqual(shown.map(({ profoundId, type }) => [profoundId, type]), [[2, 19], [4, 15], [9, 16], [9, 17], [9, 17], [9, 17], [9, 17], [9, 18]]);
  assert.deepEqual(shown[1], { id: shown[1].id, type: 15, profoundId: 4, finderName: '丙', name: '新渦', bossName: '龍', bossHp: 500 });
  assert.deepEqual([shown[2].name, shown[2].bossName, shown[2].finderName], ['渦', '王', '甲']);
  // One reward notice a reward, made in found, participation, defeat and rank order; the unstable sort of the
  // list decides the order they show in.
  assert.deepEqual(shown.slice(3, 7).map(({ treasure }) => `${treasure.type}_${treasure.id}_${treasure.num}_${treasure.slotType}`).sort(),
    ['1_5_1_0', '3_1_1_0', '3_2_2_0', '5_0_30_0']);
  // The stock finish of one vortex: win, one participation, one defeat and one rank reward, then the ranking.
  const stock = raid.createProfoundNotices();
  stock.add('16:7,南瓜王_南瓜王_甲|17:7,3_9_1_0-3_2_1_0-3_4_1_0-|18:7_南瓜王_南瓜王_19_1-4006');
  const order = [];
  for (let notice = stock.next(); notice; notice = stock.next(notice.id)) order.push(notice.treasure?.id ?? notice.type);
  assert.deepEqual(order, [16, 2, 4, 9, 18]);
  const last = shown.at(-1);
  assert.deepEqual([last.treasureLevel, last.selfRank, last.selfDamage], [3, 2, 40]);
  assert.deepEqual(last.ranking, [{ rank: 1, name: '甲', damage: 60 }, { rank: 2, name: '乙', damage: 40 }]);
  assert.equal(notices.takeCount(), 6);
  assert.equal(notices.takeCount(), 0);

  const again = raid.createProfoundNotices();
  again.add('18:9_渦_王_3_0-0');
  const packed = Buffer.concat([Buffer.from([0, raid.RAID_RANK_RESULT_REPLY]), deflateSync(text('9+18+1&我&70+1&我&70,2&乙&40'))]);
  const updated = again.setRanking(await raid.readRaidResultRanking(readReply(packed)));
  assert.deepEqual([updated.selfRank, updated.selfDamage, updated.ranking.length], [1, 70, 2]);
  assert.equal(again.setRanking('8+18+1&我&70+1&我&70'), null);

  const names = { '3_2_0': '古代妙藥', '2_7_0': '劍' };
  assert.equal(raid.profoundRewardName({ type: 3, id: 2, num: 2, slotType: 0 }, names), '古代妙藥×2');
  assert.equal(raid.profoundRewardName({ type: 2, id: 7, num: 1, slotType: 0 }, names), '劍');
  assert.equal(raid.profoundRewardName({ type: 5, id: 0, num: 30, slotType: 0 }, names), '30Gem');
  // pageSet: fewer than ten rows show no arrow; a list of ten still offers an empty second page.
  assert.deepEqual(raid.profoundNoticePage(1, 9), { page: 0, back: false, next: false });
  assert.deepEqual(raid.profoundNoticePage(0, 10), { page: 0, back: false, next: true });
  assert.deepEqual(raid.profoundNoticePage(1, 10), { page: 1, back: true, next: false });
  assert.deepEqual(raid.profoundNoticePage(1, 15), { page: 1, back: true, next: true });
  assert.deepEqual(raid.profoundNoticePage(2, 15), { page: 2, back: true, next: false });
});

test('sc_send_help reads the key, the name and the hash of globalchatcommand.rb', async () => {
  const raid = await import('../../web-client/raid-data.js');
  const command = Buffer.alloc(2);
  command.writeUInt16BE(raid.GLOBAL_CHAT_SEND_HELP_REPLY);
  const help = raid.readRaidHelp(readReply(Buffer.concat([command, text('42'), text('求援者_rename'), text('e6ef8456860')])));
  // GlobalchatServer.scSendHelp casts the key with int(); GlobalChatCtrl drops "_rename" later.
  assert.deepEqual({ ...help }, { playerId: 42, name: '求援者_rename', hash: 'e6ef8456860' });
  assert.equal(raid.GLOBAL_CHAT_ADD_HELP_REQUEST, 4);
});

test('a comment by a blocked name stays out of the vortex logs as ProfoundLogs.setMessagePrfId does', async () => {
  const raid = await import('../../web-client/raid-data.js');
  const logs = raid.createProfoundLogs({ isBlocked: name => name === '壞人' });
  logs.select(7);
  logs.receive({ profoundId: 7, comments: ['壞人:嗨', '朋友:壞人:你好'], lastId: 2 });
  assert.deepEqual(logs.lines(raid.PROFOUND_LOG.chat).map(({ text }) => text), ['朋友:壞人:你好']);
  assert.equal(logs.lastId(), 2);
});

test('the Raid chat scroll bar skins are copied as they are with the thumb grid of UL.css', async () => {
  const { readFile } = await import('node:fs/promises');
  const index = JSON.parse(await readFile(new URL('../../source-login/raid-art/index.json', import.meta.url), 'utf8'));
  const { width, thumbGrid, ...skins } = index.chatScroll;
  assert.deepEqual([width, thumbGrid], [16, { left: 2, right: 5, top: 3, bottom: 9 }]);
  assert.deepEqual(Object.keys(skins), ['up', 'upOver', 'down', 'downOver', 'thumb', 'thumbOver', 'track']);
  for (const file of Object.values(skins)) assert.equal(index.files[file].sha256, index.files[file].sourceSha256, file);
});
