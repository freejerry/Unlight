// Coordinates are in the landscape frame (1360 × 680), before the game's root zoom.
// Each rectangle uses the original stage elements; the arena origin moves the entire game stage together.
const rect = (x, y, width, height, scale = 1.65) => ({ x, y, width, height, scale });
const point = (x, y) => ({ x, y });
const moves = (x, y, columns = 4, step = 94) => Array.from({ length: 4 }, (_, i) => point(x + (i % columns) * step, y + Math.floor(i / columns) * step));

export const layouts = [
  {
    id: '01', name: '全幅下方手牌', arena: point(300, 0), field: [190, 1140],
    hand: [rect(12, 466, 1130, 178, 1.8)], character: rect(18, 65, 168, 240), avatar: point(18, 315),
    reserve: point(18, 648), moves: moves(1163, 379, 2), done: point(1220, 590), touch: point(1247, 312),
  },
  {
    id: '02', name: '右側直排手牌', arena: point(60, 0), field: [0, 880],
    hand: [rect(880, 45, 468, 470, 1.9)], character: rect(12, 438, 168, 240), avatar: point(708, 489),
    reserve: point(186, 648), log: rect(190, 474, 490, 138), moves: moves(890, 535, 4), done: point(1276, 568), touch: point(1080, 632),
  },
  {
    id: '03', name: '左側直排手牌', arena: point(540, 0), field: [467, 1360],
    hand: [rect(12, 45, 455, 470, 1.9)], character: rect(1178, 438, 168, 240), avatar: point(476, 486),
    reserve: point(798, 648), log: rect(637, 474, 513, 138), moves: moves(116, 535, 4), done: point(26, 568), touch: point(251, 632),
  },
  {
    id: '04', name: '右側操作列', arena: point(150, 0), field: [0, 1120],
    hand: [rect(12, 468, 1018, 176, 1.78)], character: rect(1157, 54, 168, 240), avatar: point(1027, 61),
    reserve: point(24, 648), moves: moves(1125, 374, 2), done: point(1222, 596), touch: point(1110, 300),
  },
  {
    id: '05', name: '左右分列手牌', arena: point(300, 0), field: [282, 1080],
    hand: [rect(10, 45, 272, 395, 1.65), rect(1080, 45, 270, 395, 1.65)], character: rect(22, 438, 168, 240), avatar: point(1205, 480),
    reserve: point(214, 648), moves: moves(414, 490), done: point(891, 567), touch: point(600, 628),
  },
  {
    id: '06', name: '上方手牌／下移戰場', arena: point(300, 195), field: [188, 1150],
    hand: [rect(15, 7, 1330, 156, 1.72)], character: rect(16, 210, 168, 240), avatar: point(1208, 190),
    reserve: point(20, 648), moves: moves(1155, 382, 2), done: point(1214, 596), touch: point(1255, 331),
  },
  {
    id: '07', name: 'L 形手牌', arena: point(66, 0), field: [0, 842],
    hand: [rect(842, 46, 506, 390, 1.8), rect(192, 462, 830, 180, 1.8)], character: rect(10, 440, 168, 240), avatar: point(748, 80),
    reserve: point(188, 648), moves: moves(1062, 451, 2), done: point(1260, 597), touch: point(1140, 392),
  },
  {
    id: '08', name: '可展開的大手牌區', arena: point(300, 0), field: [190, 1162],
    hand: [rect(208, 473, 938, 169, 1.72)],
    expandedHand: [rect(12, 464, 1336, 185, 2.0)], character: rect(18, 118, 168, 240), avatar: point(1194, 13),
    reserve: point(20, 648), moves: moves(1162, 274, 2), done: point(1220, 165), touch: point(1096, 205),
  },
  {
    id: '09', name: '左拇指指令／右側角色', arena: point(300, 0), field: [210, 1174],
    hand: [rect(244, 465, 902, 180, 1.8)], character: rect(1174, 439, 168, 240), avatar: point(1192, 113),
    reserve: point(699, 648), moves: moves(22, 260, 2), done: point(70, 486), touch: point(103, 593),
  },
  {
    id: '10', name: '對角雙手牌區', arena: point(300, 0), field: [282, 1080],
    hand: [rect(12, 45, 270, 375, 1.7), rect(1080, 289, 270, 355, 1.7)], character: rect(12, 439, 168, 240), avatar: point(938, 486),
    reserve: point(216, 648), moves: moves(1115, 62, 2), done: point(213, 510), touch: point(630, 592),
  },
];
