import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkCombineCardSet, combineInventoryIds, flashWeaponCard, invalidCombineMaterials, materialAddParams, materialQuantityLimit,
  SET_ERR_BASE_IS_ONE, SET_ERR_CANT_CHANGE, SET_ERR_CANT_MORE, SET_ERR_CANT_MORE_PSV, SET_ERR_CANT_SET, SET_ERR_CANT_USE,
  SET_ERR_LIST_OVER, SET_ERR_NOT_BASE, SET_ERR_SAME_CHARA, SET_ERR_USE_YET, SET_SUCCESS,
} from '../../source-login/lobby-deck-combine-rules.js';

// Masters as served by the gateway catalog (WeaponCards.csv): weaponType, material_use_cnt, material_add_param.
const master = (id, weaponType, extra = {}) => ({ id, weaponType, restriction: '', materialUseCount: 10, materialAddParams: 0,
  passiveIds: [], ...extra });
const masters = {
  1: master(1, 0, { materialAddParams: 0x01000000 }), 9: master(9, 0, { materialAddParams: 16777216 }),
  21: master(21, 0, { restriction: '1' }), 208: master(208, 0), 5000: master(5000, 1, { materialUseCount: 1 }),
  5001: master(5001, 1), 5005: master(5005, 1), 5009: master(5009, 1, { materialAddParams: 0x02000000 }),
  5021: master(5021, 1, { materialUseCount: 1 }), 5022: master(5022, 1, { materialUseCount: 1 }), 5025: master(5025, 1),
  6001: master(6001, 1, { materialUseCount: 1 }), 6003: master(6003, 1, { materialUseCount: 1 }),
  6004: master(6004, 1, { materialUseCount: 1 }), 7000: master(7000, 1, { materialUseCount: 1 }),
  7001: master(7001, 1, { materialUseCount: 1 }), 9005: master(9005, 2), 10002: master(10002, 2, { restriction: '3', passiveIds: [43] }),
  10037: master(10037, 2, { restriction: '38' }),
};
let nextId = 15300;
const plain = (cardId, extra = {}) => ({ inventoryId: nextId++, cardId, kind: 0, deckIndex: 0, combined: false, card: masters[cardId], ...extra });
const combined = (cardId, data) => ({ ...plain(cardId), combined: true, combinedData: { level: 1, exp: 5, base: [1, 0, 0, -1],
  baseMax: 2, add: [0, 0, 0, 0], addMax: 20, counts: [0, 0], maxCounts: [0, 0], passiveSlots: 0, passivePasses: [], ...data } });

function tray(...entries) {
  const list = entries.map(entry => (Array.isArray(entry) ? { row: entry[0], quantity: entry[1] } : { row: entry, quantity: 1 }));
  return { list, cards: list.map(({ row }) => flashWeaponCard(row, 10)) };
}
const check = (entries, row, owned = 10) => { const { list, cards } = tray(...entries); return checkCombineCardSet(list, cards, row, owned); };

test('material add params decode the four signed bytes like WeaponCard#param_to_point', () => {
  assert.deepEqual(materialAddParams(0x01000000), [1, 0, 0, 0]);
  assert.deepEqual(materialAddParams(0x81020304), [-1, 2, 3, 4]);
  assert.deepEqual(materialAddParams(undefined), [0, 0, 0, 0]);
});

test('base card choice follows the first branch of checkCardSetList', () => {
  assert.equal(check([], plain(5000)).code, SET_ERR_NOT_BASE);
  assert.equal(check([], plain(21)).code, SET_SUCCESS); // only 22-300 is isNormalCharaSpecial
  assert.equal(check([], plain(208)).code, SET_ERR_CANT_USE);
  assert.equal(check([], plain(1)).code, SET_SUCCESS);
  assert.equal(check([], combined(9005)).code, SET_SUCCESS);
});

test('an ordinary base only takes the synthesis mineral', () => {
  const knife = plain(1);
  assert.equal(check([knife], plain(5000)).code, SET_SUCCESS);
  assert.equal(check([knife], plain(5025)).code, SET_ERR_CANT_SET);
  assert.equal(check([knife], plain(9)).code, SET_ERR_CANT_SET);
  assert.equal(check([knife], plain(1)).code, SET_ERR_BASE_IS_ONE);
});

test('a combined base checks each material family', () => {
  const base = combined(9005, { level: 3, exp: 35, passiveSlots: 1 });
  assert.equal(check([base], plain(5000)).code, SET_ERR_CANT_SET);
  assert.equal(check([base], plain(5025)).code, SET_SUCCESS);
  assert.equal(check([combined(9005, { level: 20 })], plain(5025)).code, SET_ERR_CANT_MORE);
  // base total 0 against baseMax 2: two +1 materials fit, a third does not.
  assert.deepEqual(check([base, plain(5001)], plain(5001)), { code: SET_SUCCESS, index: 1 }, 'listed copies grow');
  assert.equal(check([base, [plain(5001), 2]], plain(5001)).code, SET_ERR_CANT_MORE);
  assert.equal(check([base], plain(5022)).code, SET_ERR_CANT_CHANGE, 'max up needs the previous step');
  assert.equal(check([base], plain(5021)).code, SET_SUCCESS);
  assert.equal(check([base, plain(5021)], plain(5022)).code, SET_SUCCESS);
  // add params cap at level (3); the monster material adds 2 near ATK.
  assert.equal(check([base], plain(5009)).code, SET_SUCCESS);
  assert.equal(check([base, [plain(5009), 1]], plain(1)).code, SET_SUCCESS);
  assert.equal(check([base, [plain(5009), 1], plain(1)], plain(9)).code, SET_ERR_CANT_CHANGE);
  assert.equal(check([base, plain(5001), plain(5005), plain(5009), plain(5025)], plain(1)).code, SET_ERR_LIST_OVER);
});

test('crest and passive materials follow checkCrest and checkPassive', () => {
  const low = combined(9005, { level: 4 });
  const ready = combined(9005, { level: 5, passiveSlots: 1 });
  assert.equal(check([low], plain(6001)).code, SET_ERR_USE_YET);
  assert.equal(check([ready], plain(6001)).code, SET_SUCCESS);
  assert.equal(check([ready, plain(6001)], plain(6003)).code, SET_SUCCESS);
  assert.equal(check([ready, plain(6001), plain(6003)], plain(6001)).code, SET_ERR_CANT_MORE, 'material_use_cnt is 1');
  assert.equal(check([ready, plain(6001)], plain(6004)).code, SET_ERR_CANT_CHANGE);
  assert.equal(check([ready, plain(6004)], plain(6001)).code, SET_ERR_CANT_CHANGE);
  assert.deepEqual(check([combined(10037, { level: 5, restriction: '38' })], plain(6004)), { code: SET_ERR_SAME_CHARA, charaId: 38 });
  assert.equal(check([combined(9005, { level: 2 })], plain(7001)).code, SET_ERR_USE_YET);
  assert.equal(check([ready], plain(7001)).code, SET_SUCCESS);
  const full = combined(9005, { level: 3, passiveSlots: 1, counts: [5, 0], maxCounts: [5, 0], passivePasses: [1] });
  assert.equal(check([full], plain(7000)).code, SET_ERR_CANT_MORE_PSV);
  // Flash compares CMB_PASSIVE_SET ids with the weapon's passive list, innate ones included (#10002 has 43).
  const blackKing = combined(10002, { level: 5, passiveSlots: 1, passiveIds: [43], restriction: '3' });
  assert.equal(check([blackKing], plain(7000)).code, SET_ERR_CANT_MORE);
  assert.equal(check([blackKing], plain(7001)).code, SET_SUCCESS);
});

test('quantity limits follow getNowUseMaxNum, material_use_cnt and the owned count', () => {
  const base = combined(9005, { level: 3, base: [0, 0, 0, 0], baseMax: 3 });
  const { list, cards } = tray(base, plain(5001), plain(5025));
  assert.equal(materialQuantityLimit(list, cards, 1), 3);
  assert.equal(materialQuantityLimit(list, cards, 2), 1, 'EXP materials have no special maximum');
  const monster = tray(base, plain(5009));
  assert.equal(materialQuantityLimit(monster.list, monster.cards, 1), 1, 'floor((3-0)/2)');
  const owned = { list: [{ row: base, quantity: 1 }, { row: plain(5001), quantity: 1 }] };
  owned.cards = owned.list.map(({ row }, index) => flashWeaponCard(row, index ? 2 : 1));
  assert.equal(materialQuantityLimit(owned.list, owned.cards, 1), 2);
});

test('removing the max-up step returns the base-up materials it allowed', () => {
  const base = combined(9005, { level: 3, base: [2, 0, 0, 0], baseMax: 2 });
  const { list, cards } = tray(base, [plain(5001), 1]);
  assert.deepEqual(invalidCombineMaterials(list, cards), [1]);
  const allowed = tray(base, plain(5021), [plain(5001), 1]);
  assert.deepEqual(invalidCombineMaterials(allowed.list, allowed.cards), []);
});

test('getCombineArray lists each entry and then further Binder copies of that card', () => {
  const base = combined(9005);
  const first = plain(5025);
  const binder = [base, plain(5025), first, plain(5025), combined(5025)];
  const ids = combineInventoryIds([{ row: base, quantity: 1 }, { row: first, quantity: 3 }], binder);
  assert.deepEqual(ids, [base.inventoryId, first.inventoryId, binder[1].inventoryId, binder[3].inventoryId]);
});
