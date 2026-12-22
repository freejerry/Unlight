// Coordinates are in the landscape frame (1360 × 680), before the game's root zoom.
// The hand is a full-width dock of whole card slots from the character card's edge, with the OK column and the chat
// (the avatar as its watermark) to its right; skills, HP and timers follow the field's edges.
const rect = (x, y, width, height, scale) => ({ x, y, width, height, scale });
const point = (x, y) => ({ x, y });

// Opening artwork uses the authored 760 × 680 stage. Enlarge its footer, names and roster together.
export const openingLayout = { scale: 1.5, footerHeight: 97 };

export const layout = {
  id: '02', name: '下方手牌・右側聊天', arena: point(115, 0), field: [0, 990],
  hand: rect(168, 464, 1032, 180, 2.0), character: point(0, 440), avatar: point(1220, 230),
  reserve: point(168, 646), log: rect(990, 34, 370, 406),
  playerTable: { inset: 56, top: 304, height: 132 },
  opponentTable: { inset: 56, top: 84, height: 132 },
  // Both skill rows (user 2026-12-22: 10 % larger); the player's grows upward over the field, the hand keeps its height.
  skillScale: 1.1,
};
