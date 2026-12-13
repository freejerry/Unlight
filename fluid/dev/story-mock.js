// Plays a Quest story with sample dialogues: /fluid/dev/story.html?no=1&card=1 (storyNo, first character card).
import { startLayout } from '../lib/layout.js';
import { battleStands } from '/source-login/battle-card.js';
import { playFluidQuestStory } from '../screens/quest-story.js';

startLayout();
const query = new URLSearchParams(location.search);
const storyNo = Number(query.get('no') ?? 1);
const cardId = Number(query.get('card') ?? 1);
const controller = new AbortController();
const reply = await fetch(`/api/deck-character-catalog?ids=${cardId}`).then((r) => r.json());
const characters = new Map(reply.cards.map((card) => [card.id, card]));
const stands = await battleStands(controller.signal, characters);
const dialogues = [
  { type: 1, content: 'ここが魔女の谷か……。\n思っていたよりも静かな場所だな。' },
  { type: 3, content: '${avatar_name}、油断しないで。何かが目覚めようとしている。' },
  { type: 1, content: '分かっている。行こう。' },
];
window.storyState = 'playing';
await playFluidQuestStory({ storyNo, dialogues, stand: stands?.[cardId], avatarName: 'Fltest01', signal: controller.signal });
window.storyState = 'done';
