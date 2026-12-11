// Traditional Chinese battle log lines, ported from DuelMessage.as (CONFIG::LOCALE_TCN).
// Ruby sends `sc_message_str_data("id:a,b,...")`; the client formats it and appends it to the Game log.

const STATE_SET = [
  '',
  '__NAME__ 得到「毒」狀態',
  '__NAME__ 得到「麻痺」狀態',
  '__NAME__ 得到「攻擊力增加」狀態',
  '__NAME__ 得到「攻擊力減少」狀態',
  '__NAME__ 得到「防禦力增加」狀態',
  '__NAME__ 得到「防禦力減少」狀態',
  '__NAME__ 得到「狂戰士」狀態',
  '__NAME__ 得到「暈眩」狀態',
  '__NAME__ 得到「封印」狀態',
  '__NAME__ 得到「自壞」狀態',
  '__NAME__ 得到「不死」狀態',
  '__NAME__ 得到「恐怖」狀態',
  '__NAME__ 得到「增加移動力」狀態',
  '__NAME__ 得到「減少移動力」狀態',
  '__NAME__ 得到「再生」狀態',
  '__NAME__ 得到「咒縛」狀態',
  '__NAME__ 得到「混沌」狀態',
  '__NAME__ 得到「聖痕」狀態',
  '__NAME__ 得到「能力降低」狀態',
  '__NAME__ 得到「棍術」狀態',
  '__NAME__ 得到「詛咒」狀態',
  '__NAME__ 得到「臨界」狀態',
  '__NAME__ 得到「不死II」狀態',
  '__NAME__ 得到「猛毒」狀態',
  '__NAME__ 得到「操想」狀態。',
  '__NAME__ 得到「標靶」狀態。',
  '__NAME__ 得到「斷絕」狀態。',
  '__NAME__ 得到「傀儡」狀態',
];

// ConstraintEvent flags and their action names, in getActionsStr order.
const CONSTRAINT_ACTIONS = [[1, '前進'], [2, '後退'], [4, '不移動、回復'], [8, '換角']];

const DUEL_MSGDLG_MAX = 28;

// AS3 String.replace with a string pattern replaces only the first occurrence, like JS.
const put = (template, key, value) => template.replace(key, () => String(value));

/** Format one `sc_message_str_data` payload. Returns null for ids the original leaves out of the log. */
export function formatDuelMessage(str) {
  const parts = String(str).split(':');
  const id = Number.parseInt(parts.shift(), 10);
  const data = parts.length > 0 ? parts[0].split(',') : [];
  if (!(id >= 0 && id < DUEL_MSGDLG_MAX)) return null;
  switch (id) {
    case 0: return put('開始遊戲與 __NAME__', '__NAME__', data[0]);
    case 1: return put(put('觀看 __PL_NAME__ 對 __FOE_NAME__ 的對戰', '__PL_NAME__', data[0]), '__FOE_NAME__', data[1]);
    case 2: return '開始Duel';
    case 3: return '開始Multi Duel';
    case 4: return put('__NAME__ 取得主動權', '__NAME__', data[0]);
    case 5:
      // The AS3 comparison `msgData[0] == 4` coerces the string.
      return Number(data[0]) === 4
        ? '距離變成不明了。\n與實際距離不符的行動將被無效化。\n這個狀態，將在其中一方對對手造成傷害後解除。'
        : put('現在的距離 __POINT__', '__POINT__', data[0]);
    case 6: return '變換戰鬥角色';
    case 7: {
      const point = Number.parseInt(data[0], 10);
      return point > 0 ? put(' 決定攻擊力 __POINT__ 點', '__POINT__', point) : '沒有攻擊';
    }
    case 8: return put('__NAME__ 放棄攻擊', '__NAME__', data[0]);
    case 9: return put('__POINT__回合結束', '__POINT__', Number.parseInt(data[0], 10));
    case 10: return null;
    case 11: {
      const template = STATE_SET[Number.parseInt(data[0], 10)];
      return template === undefined ? null : put(template, '__NAME__', data[1]) || null;
    }
    case 12: return put(put(put('__PL_NAME__對__BOSS_NAME__造成__POINT__傷害', '__PL_NAME__', data[0]), '__BOSS_NAME__', data[1]), '__POINT__', data[2]);
    case 13: return put(put('__BOSS_NAME__回復__POINT__', '__BOSS_NAME__', data[0]), '__POINT__', data[1]);
    case 14: return put(put('所有玩家的攻擊給予__BOSS_NAME__合計__POINT__傷害', '__BOSS_NAME__', data[0]), '__POINT__', data[1]);
    case 15: return put('SCORE:__POINT__', '__POINT__', data[0]);
    case 16: return put('__NAME__中陷阱', '__NAME__', data[0]);
    case 17: return put('__NAME__中陷阱，銷毀手牌', '__NAME__', data[0]);
    case 18: return put('結界發揮效果，__NAME__成為無敵狀態', '__NAME__', data[0]);
    case 19: return '因為小公主的效果，傷害被無效了。';
    case 20: return '因為深紅的魔女的效果，傷害變成2倍了。';
    case 21: return put(put('__NAME__迴避了__POINT__點的傷害。', '__NAME__', data[1]), '__POINT__', data[0]);
    case 22: {
      const flag = Number.parseInt(data[0], 10);
      const actions = CONSTRAINT_ACTIONS.filter(([bit]) => (flag & bit) === bit).map(([, name]) => name).join(', ');
      return put(put('__NAME__目前為禁止 __ACTIONS__状態', '__NAME__', data[1]), '__ACTIONS__', actions);
    }
    case 23: return put('__NAME__的武器能力已提昇', '__NAME__', data[0]);
    case 24: return put('__NAME__在近距離時的防禦性能提升了', '__NAME__', data[0]);
    case 25: return put('__NAME__在遠距離時的防禦性能提升了', '__NAME__', data[0]);
    case 26: return '布偶追加攻擊';
    case 27: return '布偶破壞';
    default: return null;
  }
}

// HP.as (CONFIG::LOCALE_TCN): the client writes these lines itself when the active character's HP changes.
// A spectator reads the player's name where a duelist reads 你 or 對手.
const HIT_POINT_LINES = {
  damage: ['你受到了__POINT__點傷害', '對手受到了__POINT__點傷害', '__NAME__受到__POINT__點傷害'],
  heal: ['你的HP回復了__POINT__點', '對手的HP恢復了__POINT__點', '__NAME__HP __POINT__回復'],
  absolute: ['你的HP變回到__POINT__了', '對手的HP變回到__POINT__了', '__NAME__的HP變回到__POINT__了'],
};

/** HP#playerHPDown and its five siblings: nothing is written unless the amount is positive. */
export function formatHitPointMessage(kind, player, value, name) {
  const lines = HIT_POINT_LINES[kind];
  if (!lines || !Number.isInteger(value) || value <= 0) return null;
  const line = name === undefined ? lines[player ? 0 : 1] : lines[2].replace('__NAME__', name);
  return line.replace('__POINT__', String(value));
}
