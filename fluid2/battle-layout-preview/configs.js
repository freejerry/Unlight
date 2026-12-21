// Coordinates are in the landscape frame (1360 × 680), before the game's root zoom.
// The surrounding rails form one continuous frame; the original arena sits inside its opening.
const rect = (x, y, width, height, scale = 1.65) => ({ x, y, width, height, scale });
const point = (x, y) => ({ x, y });
const moves = (x, y, columns = 4, step = 94) => Array.from({ length: 4 }, (_, i) => point(x + (i % columns) * step, y + Math.floor(i / columns) * step));

export const layouts = [
  {
    id: '01', name: '中央戰場・下方手牌', arena: point(300, 0), field: [204, 1156],
    hand: [rect(210, 472, 940, 168, 1.8)], character: point(18, 142), avatar: point(39, 394), foe: point(1174, 72),
    reserve: point(18, 72), reserveStack: true, moves: moves(1168, 302, 2), done: point(1228, 563), touch: point(1256, 203),
  },
  {
    // dock: the hand is a full-width dock of whole card slots from the character card's edge, with the OK column and the
    // chat (avatar as its watermark) to its right; skills, HP and timers follow the field's edges.
    id: '02', name: '下方手牌・右側聊天', dock: true, arena: point(115, 0), field: [0, 990],
    hand: [rect(168, 464, 1032, 180, 2.0)], character: point(0, 440), avatar: point(1220, 230),
    reserve: point(168, 646), log: rect(990, 34, 370, 406),
    playerTable: { inset: 56, top: 304, height: 132 },
    opponentTable: { inset: 56, top: 84, height: 132 },
  },
  {
    id: '03', name: '左側手牌・下方操作', arena: point(540, 0), field: [475, 1360],
    hand: [rect(12, 46, 451, 454, 1.9)], character: point(1178, 433), avatar: point(491, 490),
    reserve: point(829, 648), log: rect(635, 475, 528, 140), moves: moves(113, 519), done: point(29, 563), touch: point(268, 633),
  },
  {
    id: '04', name: '右側角色與操作', arena: point(150, 0), field: [0, 1140],
    hand: [rect(164, 472, 963, 168, 1.78)], character: point(1169, 60), avatar: point(18, 486),
    reserve: point(1169, 305), reserveStack: true, moves: moves(1166, 383, 2), done: point(1230, 599), touch: point(108, 434),
  },
  {
    id: '05', name: '兩側手牌・中央操作', arena: point(300, 0), field: [288, 1072],
    hand: [rect(12, 46, 264, 390, 1.65), rect(1084, 46, 264, 390, 1.65)], character: point(17, 437), avatar: point(1209, 494),
    reserve: point(189, 648), moves: moves(414, 491), done: point(894, 566), touch: point(600, 625),
  },
  {
    id: '06', name: '上方手牌・下移戰場', arena: point(300, 188), field: [204, 1156],
    hand: [rect(12, 8, 1336, 165, 1.72)], character: point(18, 224), avatar: point(38, 531), foe: point(1174, 206),
    reserve: point(18, 468), reserveStack: true, moves: moves(1168, 350, 2), done: point(1222, 593), touch: point(1254, 272),
  },
  {
    id: '07', name: '右下 L 形手牌', arena: point(66, 0), field: [0, 840],
    hand: [rect(852, 45, 493, 410, 1.8), rect(192, 472, 680, 168, 1.78)], character: point(12, 433), avatar: point(895, 490),
    reserve: point(186, 648), moves: moves(1044, 474, 2, 94), done: point(1275, 590), touch: point(1180, 418),
  },
  {
    id: '08', name: '可展開的全幅手牌', arena: point(300, 0), field: [204, 1156],
    hand: [rect(210, 472, 940, 168, 1.8)], expandedHand: [rect(12, 464, 1336, 184, 1.95)],
    character: point(18, 222), avatar: point(40, 22), foe: point(1174, 58), reserve: point(18, 155), reserveStack: true,
    moves: moves(1168, 195, 2), done: point(1224, 388), touch: point(1256, 103),
  },
  {
    id: '09', name: '左側指令・右側角色', arena: point(300, 0), field: [204, 1156],
    hand: [rect(210, 472, 940, 168, 1.8)], character: point(1174, 142), avatar: point(1195, 394), foe: point(18, 72),
    reserve: point(1174, 72), reserveStack: true, moves: moves(15, 302, 2), done: point(72, 563), touch: point(103, 203),
  },
  {
    id: '10', name: '雙拇指手牌・中央指令', arena: point(300, 0), field: [204, 1156],
    hand: [rect(12, 472, 450, 168, 1.75), rect(898, 472, 450, 168, 1.75)], character: point(18, 142), avatar: point(1197, 219), foe: point(1174, 72),
    reserve: point(18, 72), reserveStack: true, moves: moves(481, 478), done: point(649, 590), touch: point(675, 555),
  },
];
