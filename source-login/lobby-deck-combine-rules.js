// Weapon synthesis tray rules ported from CombineEditDeck.as (checkCardSetList, getNowUseMaxNum,
// checkMaterialListTop and getCombineArray). A tray is [{ row, quantity }] with the base at index 0.

export const COMBINE_LIST_MAX = 5; // CombineEditDeck.LIST_MAX
export const COMBINE_USE_MAX_NUM = 10; // CombineEditDeck.USE_MAX_NUM

export const SET_SUCCESS = 0;
export const SET_ERR_LIST_OVER = 1;
export const SET_ERR_SAME_CARD = 2;
export const SET_ERR_CANT_USE = 3;
export const SET_ERR_NOT_BASE = 4;
export const SET_ERR_CANT_SET = 5;
export const SET_ERR_NOT_MAT = 6;
export const SET_ERR_CANT_CHANGE = 7;
export const SET_ERR_BASE_IS_ONE = 8;
export const SET_ERR_CANT_MORE = 9;
export const SET_ERR_USE_YET = 10;
export const SET_ERR_CANT_MORE_PSV = 11;
export const SET_ERR_SAME_CHARA = 12;

// CombineEditDeck.ERR_MASSAGES with the LOCALE_TCN strings.
const ERROR = '錯誤';
const ALERT = '警告';
export const COMBINE_SET_MESSAGES = Object.freeze([
  null,
  { title: ERROR, message: '清單已滿' },
  { title: ERROR, message: '已在清單中' },
  { title: ERROR, message: '此卡片無法用來合成' },
  { title: ERROR, message: '此卡片無法當作基底卡' },
  { title: ALERT, message: '此卡片與基底卡不合' },
  { title: ERROR, message: '此卡片無法當作素材使用' },
  { title: ALERT, message: '此組合並不會產生效果' },
  { title: ERROR, message: '基底卡只能選擇一張' },
  { title: ALERT, message: '此卡片無法再追加' },
  { title: ALERT, message: '此卡片還無法使用' },
  { title: ALERT, message: '被動技能無法再增加' },
  { title: ERROR, message: '已經變成__CNAME__的専用武器了' },
]);

// Const.as
const WEAPON_TYPE_NORMAL = 0;
const WEAPON_TYPE_MATERIAL = 1;
const WEAPON_TYPE_CMB_WEAPON = 2;
const CMB_BASE_WC_CHANGE_ID = 5000;
const CMB_BASE_PARAM_UP_IDS = [5001, 5002, 5003, 5004];
const CMB_BASE_PARAM_SHIFT_IDS = [5005, 5006, 5007, 5008];
const CMB_MONSTER_PARAM_UP_IDS = [5009, 5010, 5011, 5012, 5013, 5014, 5015, 5016, 5017, 5018, 5019, 5020];
const CMB_BASE_PARAM_MAX_UP_IDS = [5021, 5022, 5023];
const CMB_BASE_PARAM_MAX_UP_NUM = [3, 4, 5];
const CMB_GET_EXP_IDS = [5024, 5025, 5026, 5027, 5028, 5029];
const CMB_CREST_MATERIAL_IDS = [6000, 6001, 6002, 6003, 6004, 6005];
const CMB_CHARA_CREST_MATERIAL_SET = { 6004: '38', 6005: '35' };
const CMB_PASSIVE_MATERIAL_IDS = [7000, 7001, 7002, 7003, 7004, 7005];
const CMB_PASSIVE_MATERIAL_SET = { 7000: 0, 7001: 1, 7002: 2, 7003: 3, 7004: 9, 7005: 13 };
const CMB_PASSIVE_SET_IDS = [43, 44, 45, 46, 47, 48, 49, 50, 51, 120, 121, 122, 129, 130, 131];
const CMB_COUNT_DEFAULT_MAX = 10;
const CMB_BLOCK_WC_ID_START = 22;
const CMB_BLOCK_WC_ID_END = 300;
const CMB_BASE_PARAM_UPPER_LIMIT = 9;
const CMB_BASE_PARAM_LOWER_LIMIT = -2;
const CMB_ADD_PARAM_UPPER_LIMIT = 20;
const CMB_CREST_CAN_USE_LV = 5;
const CMB_CREST_CAN_USE_NUM = 2;
const SC_LEVEL_MAX = 20;

function signedByte(value) {
  return value & 0x80 ? -(value & 0x7f) : value & 0x7f;
}

// WeaponCard#getMatAddParamIdx, decoded like WeaponCard#param_to_point in the original Ruby.
export function materialAddParams(packed) {
  const value = Number.isInteger(packed) ? packed >>> 0 : 0;
  return [signedByte(value >>> 24 & 0xff), signedByte(value >>> 16 & 0xff), signedByte(value >>> 8 & 0xff), signedByte(value & 0xff)];
}

// The WeaponCard properties CombineEditDeck reads, for one physical row and its owned count (WeaponCard#num).
export function flashWeaponCard(row, num = 1) {
  const definition = row?.card ?? {};
  const data = row?.combined === true ? row.combinedData ?? {} : {};
  const restrictionText = typeof data.restriction === 'string' ? data.restriction
    : typeof definition.restriction === 'string' ? definition.restriction : '';
  const restriction = restrictionText.split('|');
  const id = row?.cardId;
  const isCharaSpecial = restriction[0] !== '';
  const isNormalCharaSpecial = id >= CMB_BLOCK_WC_ID_START && id <= CMB_BLOCK_WC_ID_END;
  const weaponType = definition.weaponType;
  const level = Number.isInteger(data.level) ? data.level : 0;
  return {
    id, weaponType, restriction, level, num, isCharaSpecial, isNormalCharaSpecial,
    isNormalWeapon: weaponType === WEAPON_TYPE_NORMAL && !isCharaSpecial && !isNormalCharaSpecial,
    base: Array.isArray(data.base) ? Array.from(data.base) : [0, 0, 0, 0],
    baseMax: Number.isInteger(data.baseMax) ? data.baseMax : 0,
    add: Array.isArray(data.add) ? Array.from(data.add) : [0, 0, 0, 0],
    addMaxParam: level + (isCharaSpecial ? 5 : 0),
    passiveNumMax: Number.isInteger(data.passiveSlots) ? data.passiveSlots : 0,
    passiveNum: Array.isArray(data.counts) ? data.counts.filter(count => count > 0).length : 0,
    passiveId: Array.isArray(data.passiveIds) ? Array.from(data.passiveIds)
      : Array.isArray(definition.passiveIds) ? Array.from(definition.passiveIds) : [],
    materialUseMaxNum: Number.isInteger(definition.materialUseCount) ? definition.materialUseCount : CMB_COUNT_DEFAULT_MAX,
    matAdd: materialAddParams(definition.materialAddParams),
  };
}

// CombineEditDeck#getCardIdList compares WeaponCard ids. Every combined row is its own WeaponCard.
export function combineCardKey(row) {
  return row?.combined === true ? `physical:${row.inventoryId}` : `master:${row?.cardId}`;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function useLimit(card, nowMax) {
  return Math.min(nowMax, card.materialUseMaxNum, card.num);
}

// CombineEditDeck#getNowUseMaxNum. cards[i] is flashWeaponCard(tray[i].row, owned).
export function nowUseMaxNum(tray, cards, idx) {
  if (idx === 0) return 1;
  const baseWc = cards[0];
  let total = sum(baseWc.base);
  let baseMax = baseWc.baseMax;
  const baseParams = [...baseWc.base];
  const addParams = [...baseWc.add];
  const plusParams = [0, 0, 0, 0];
  const minusParams = baseParams.map(value => Math.abs(CMB_BASE_PARAM_LOWER_LIMIT - value));
  for (let i = 1; i < tray.length; i++) {
    const cardId = tray[i].row.cardId;
    const useNum = tray[i].quantity;
    let at;
    if ((at = CMB_BASE_PARAM_UP_IDS.indexOf(cardId)) !== -1) {
      total += useNum;
      baseParams[at] += useNum;
      plusParams[at] += useNum;
    } else if ((at = CMB_BASE_PARAM_SHIFT_IDS.indexOf(cardId)) !== -1) {
      baseParams[at] = Math.max(CMB_BASE_PARAM_LOWER_LIMIT, baseParams[at] - useNum);
    } else if ((at = CMB_BASE_PARAM_MAX_UP_IDS.indexOf(cardId)) !== -1) {
      baseMax = CMB_BASE_PARAM_MAX_UP_NUM[at];
    } else if (CMB_MONSTER_PARAM_UP_IDS.includes(cardId) || cards[i].isNormalWeapon) {
      for (let x = 0; x < 4; x++) addParams[x] += cards[i].matAdd[x] * useNum;
    }
  }
  const check = cards[idx];
  const checkUseNum = tray[idx].quantity;
  let at;
  let ret = 1;
  if ((at = CMB_BASE_PARAM_UP_IDS.indexOf(check.id)) !== -1) {
    ret = Math.min(baseMax - total + checkUseNum, CMB_BASE_PARAM_UPPER_LIMIT - baseParams[at] + checkUseNum);
  } else if ((at = CMB_BASE_PARAM_SHIFT_IDS.indexOf(check.id)) !== -1) {
    ret = minusParams[at];
  } else if (CMB_MONSTER_PARAM_UP_IDS.includes(check.id) || check.isNormalWeapon) {
    ret = CMB_ADD_PARAM_UPPER_LIMIT;
    for (let x = 0; x < 4; x++) {
      // AS3 int division by zero gives a non-finite Number that never passes the checks below.
      const checkNum = Math.floor((baseWc.addMaxParam - addParams[x]) / check.matAdd[x]) + checkUseNum;
      if (checkNum > 0 && check.matAdd[x] > 0 && ret > checkNum) ret = checkNum;
    }
  }
  return ret;
}

// CombineSetClip#useNumUpdate: the quantity buttons' maximum.
export function materialQuantityLimit(tray, cards, idx) {
  return idx === 0 ? 1 : useLimit(cards[idx], nowUseMaxNum(tray, cards, idx));
}

function baseParamCheck(tray, cards, candidate) {
  const baseWc = cards[0];
  let total = sum(baseWc.base);
  let baseMax = baseWc.baseMax;
  const plusParams = [0, 0, 0, 0];
  const minusParams = [0, 0, 0, 0];
  const apply = (cardId, useNum) => {
    let at;
    if ((at = CMB_BASE_PARAM_UP_IDS.indexOf(cardId)) !== -1) {
      total += useNum;
      plusParams[at] += useNum;
    } else if ((at = CMB_BASE_PARAM_SHIFT_IDS.indexOf(cardId)) !== -1) {
      minusParams[at] -= useNum;
    } else if ((at = CMB_BASE_PARAM_MAX_UP_IDS.indexOf(cardId)) !== -1) {
      baseMax = CMB_BASE_PARAM_MAX_UP_NUM[at];
    }
  };
  for (let i = 1; i < tray.length; i++) apply(tray[i].row.cardId, tray[i].quantity);
  apply(candidate.id, 1);
  if (total > baseMax) return false;
  let at;
  if ((at = CMB_BASE_PARAM_UP_IDS.indexOf(candidate.id)) !== -1) {
    return baseWc.base[at] + plusParams[at] <= CMB_BASE_PARAM_UPPER_LIMIT;
  }
  if ((at = CMB_BASE_PARAM_SHIFT_IDS.indexOf(candidate.id)) !== -1) {
    return baseWc.base[at] + minusParams[at] >= CMB_BASE_PARAM_LOWER_LIMIT;
  }
  return true;
}

function nowBaseTotalMax(tray, cards) {
  let max = cards[0].baseMax;
  for (let i = 1; i < tray.length; i++) {
    const at = CMB_BASE_PARAM_MAX_UP_IDS.indexOf(tray[i].row.cardId);
    if (at !== -1) max = CMB_BASE_PARAM_MAX_UP_NUM[at];
  }
  return max;
}

function addParamCheck(tray, cards, candidate) {
  const baseWc = cards[0];
  const params = [...baseWc.add];
  for (let i = 1; i < tray.length; i++) {
    if (CMB_MONSTER_PARAM_UP_IDS.includes(tray[i].row.cardId) || cards[i].isNormalWeapon) {
      for (let j = 0; j < 4; j++) params[j] += cards[i].matAdd[j] * tray[i].quantity;
    }
  }
  for (let i = 0; i < 4; i++) {
    if (candidate.matAdd[i] > 0) {
      params[i] += candidate.matAdd[i];
      if (params[i] > baseWc.addMaxParam) return false;
    }
  }
  return true;
}

function checkPassive(cards, candidate) {
  const baseWc = cards[0];
  if (baseWc.passiveNumMax < 1) return SET_ERR_USE_YET;
  if (baseWc.passiveNumMax - baseWc.passiveNum < 1) return SET_ERR_CANT_MORE_PSV;
  const setPsvId = CMB_PASSIVE_SET_IDS[CMB_PASSIVE_MATERIAL_SET[candidate.id]];
  return baseWc.passiveId.includes(setPsvId) ? SET_ERR_CANT_MORE : SET_SUCCESS;
}

function checkCrest(tray, cards, candidate) {
  const baseWc = cards[0];
  if (baseWc.level < CMB_CREST_CAN_USE_LV) return { code: SET_ERR_USE_YET };
  let matCnt = 0;
  let isCharaFixCrest = false;
  for (let i = 1; i < tray.length; i++) {
    const cardId = tray[i].row.cardId;
    if (CMB_CREST_MATERIAL_IDS.includes(cardId)) matCnt++;
    if (CMB_CHARA_CREST_MATERIAL_SET[cardId]) isCharaFixCrest = true;
  }
  const fixCharaId = CMB_CHARA_CREST_MATERIAL_SET[candidate.id] ?? '';
  if (isCharaFixCrest && CMB_CREST_MATERIAL_IDS.includes(candidate.id)) return { code: SET_ERR_CANT_CHANGE };
  if (matCnt > 0 && fixCharaId) return { code: SET_ERR_CANT_CHANGE };
  if (fixCharaId !== '' && baseWc.restriction.includes(fixCharaId)) return { code: SET_ERR_SAME_CHARA, charaId: Number(fixCharaId) };
  if (CMB_CREST_MATERIAL_IDS.includes(candidate.id)) matCnt++;
  return { code: matCnt > CMB_CREST_CAN_USE_NUM ? SET_ERR_CANT_MORE : SET_SUCCESS };
}

// CombineEditDeck#checkCardSetList and #addNumCheck. Returns { code, index?, charaId? }; index names the tray
// entry whose quantity grows when the card is already listed (EditCardEvent.BINDER_TO_COMBINE_WEAPON_ADD).
export function checkCombineCardSet(tray, cards, row, owned) {
  const keys = tray.map(entry => combineCardKey(entry.row));
  const candidate = flashWeaponCard(row, owned);
  let code = SET_SUCCESS;
  if (keys.length >= COMBINE_LIST_MAX) code = SET_ERR_LIST_OVER;
  if (candidate.isNormalCharaSpecial) code = SET_ERR_CANT_USE;
  if (code !== SET_SUCCESS) return { code };
  if (!keys.length) return { code: candidate.weaponType === WEAPON_TYPE_MATERIAL ? SET_ERR_NOT_BASE : SET_SUCCESS };
  const baseWc = cards[0];
  const listed = keys.indexOf(combineCardKey(row));
  if (listed !== -1) {
    if (listed === 0) return { code: SET_ERR_BASE_IS_ONE };
    const max = useLimit(cards[listed], nowUseMaxNum(tray, cards, listed));
    return tray[listed].quantity + 1 <= max ? { code: SET_SUCCESS, index: listed } : { code: SET_ERR_CANT_MORE };
  }
  const id = candidate.id;
  if (baseWc.weaponType === WEAPON_TYPE_NORMAL) {
    return { code: id === CMB_BASE_WC_CHANGE_ID ? SET_SUCCESS : SET_ERR_CANT_SET };
  }
  const combinedBase = baseWc.weaponType === WEAPON_TYPE_CMB_WEAPON;
  if (CMB_BASE_PARAM_UP_IDS.includes(id) || CMB_BASE_PARAM_SHIFT_IDS.includes(id)) {
    return { code: baseParamCheck(tray, cards, candidate) ? SET_SUCCESS : SET_ERR_CANT_CHANGE };
  }
  const maxUp = CMB_BASE_PARAM_MAX_UP_IDS.indexOf(id);
  if (maxUp !== -1) {
    return { code: nowBaseTotalMax(tray, cards) === CMB_BASE_PARAM_MAX_UP_NUM[maxUp] - 1 ? SET_SUCCESS : SET_ERR_CANT_CHANGE };
  }
  if (CMB_MONSTER_PARAM_UP_IDS.includes(id) || candidate.isNormalWeapon) {
    if (!combinedBase) return { code: SET_ERR_CANT_SET };
    return { code: addParamCheck(tray, cards, candidate) ? SET_SUCCESS : SET_ERR_CANT_CHANGE };
  }
  if (CMB_CREST_MATERIAL_IDS.includes(id)) return combinedBase ? checkCrest(tray, cards, candidate) : { code: SET_ERR_CANT_SET };
  if (CMB_PASSIVE_MATERIAL_IDS.includes(id)) return { code: combinedBase ? checkPassive(cards, candidate) : SET_ERR_CANT_SET };
  if (CMB_GET_EXP_IDS.includes(id)) {
    if (!combinedBase) return { code: SET_ERR_CANT_SET };
    return { code: baseWc.level >= SC_LEVEL_MAX ? SET_ERR_CANT_MORE : SET_SUCCESS };
  }
  if (id === CMB_BASE_WC_CHANGE_ID) return { code: SET_ERR_CANT_SET };
  return { code: SET_SUCCESS };
}

// CombineEditDeck#checkMaterialListTop: the materials put back into the Binder after a material leaves the tray.
export function invalidCombineMaterials(tray, cards) {
  if (!tray.length) return [];
  const baseWc = cards[0];
  let canBaseTotalMax = baseWc.baseMax;
  for (let i = 1; i < tray.length; i++) {
    const at = CMB_BASE_PARAM_MAX_UP_IDS.indexOf(tray[i].row.cardId);
    if (at !== -1 && canBaseTotalMax === CMB_BASE_PARAM_MAX_UP_NUM[at] - 1) canBaseTotalMax = CMB_BASE_PARAM_MAX_UP_NUM[at];
  }
  const removed = [];
  for (let i = 1; i < tray.length; i++) {
    const cardId = tray[i].row.cardId;
    let at;
    if (baseWc.weaponType === WEAPON_TYPE_NORMAL) {
      if (cardId !== CMB_BASE_WC_CHANGE_ID) removed.push(i);
    } else if ((at = CMB_BASE_PARAM_MAX_UP_IDS.indexOf(cardId)) !== -1) {
      if (canBaseTotalMax < CMB_BASE_PARAM_MAX_UP_NUM[at]) removed.push(i);
    } else if (CMB_CREST_MATERIAL_IDS.includes(cardId)) {
      if (baseWc.level < CMB_CREST_CAN_USE_LV) removed.push(i);
    } else if ((at = CMB_BASE_PARAM_UP_IDS.indexOf(cardId)) !== -1) {
      const setNum = tray[i].quantity;
      if (sum(baseWc.base) + setNum > canBaseTotalMax || baseWc.base[at] + setNum > CMB_BASE_PARAM_UPPER_LIMIT) removed.push(i);
    }
  }
  return removed;
}

// CombineEditDeck#getCombineArray: each entry's own inventory, then further Binder copies of that card.
export function combineInventoryIds(tray, binderRows) {
  const ids = [];
  for (const { row, quantity } of tray.slice(0, COMBINE_LIST_MAX)) {
    ids.push(row.inventoryId);
    if (quantity <= 1) continue;
    let count = 1;
    for (const copy of binderRows) {
      // WeaponCardDeck#getCardList matches WeaponCard ids, and a combined row has its own.
      if (copy.cardId !== row.cardId || copy.combined === true || row.combined === true) continue;
      if (!ids.includes(copy.inventoryId)) {
        ids.push(copy.inventoryId);
        count++;
      }
      if (quantity <= count) break;
    }
  }
  return ids;
}
