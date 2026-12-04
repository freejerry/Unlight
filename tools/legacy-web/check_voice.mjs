// Voice.as, CharaVoice.as and BaseSound.as as voice.js ports them: file names, release gates and the shared list.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  charaVoiceUrl, playCharaVoice, playDialogueVoice, playStoryVoice, resetVoicesForTest, VOICE_METHOD, VOICE_SITUATION,
} from '../../source-login/voice.js';

function fakeAudio() {
  const made = [];
  const factory = url => {
    const listeners = new Map();
    const audio = {
      url, volume: 1, played: false, paused: false,
      addEventListener(type, listener) { listeners.set(type, listener); },
      removeEventListener(type) { listeners.delete(type); },
      play() { audio.played = true; return Promise.resolve(); },
      pause() { audio.paused = true; },
      end() { listeners.get('ended')?.(); },
      fail() { listeners.get('error')?.(); },
    };
    made.push(audio);
    return audio;
  };
  return { made, factory };
}

const duel = { rarity: 10, controlled: false, cat: false };

test('file names follow CharaVoice.GenerateUrl, with related lines for the listed partners', () => {
  // URLs a DEBUG Flash logged in Quest duels (roster 10, 20, 30 against map 108 Quest 10432).
  assert.equal(charaVoiceUrl(1, VOICE_SITUATION.draw), '/public/sound/voice/chara/jp/00001/battle/draw.mp3');
  assert.equal(charaVoiceUrl(1, VOICE_SITUATION.lose, 1, 20020), '/public/sound/voice/chara/jp/00001/battle/lose1.mp3');
  assert.equal(charaVoiceUrl(2, VOICE_SITUATION.heavyDamageDefence), '/public/sound/voice/chara/jp/00002/battle/heavy_damage_def.mp3');
  assert.equal(charaVoiceUrl(1, VOICE_SITUATION.feat, 1), '/public/sound/voice/chara/jp/00001/battle/feat1.mp3');
  // VOICE_RELATIVE [1, [2, 13]]: a win over character 2 is relatedwin with the partner's id and no line number.
  assert.equal(charaVoiceUrl(1, VOICE_SITUATION.win, 2, 2), '/public/sound/voice/chara/jp/00001/battle/relatedwin00002.mp3');
  assert.equal(charaVoiceUrl(99999, VOICE_SITUATION.cat), '/public/sound/voice/chara/jp/99999/battle/nya.mp3');
});

test('release lists, rarity, control and cats gate the lines as Voice.playCharaVoice does', () => {
  const { made, factory } = fakeAudio();
  resetVoicesForTest(factory);
  playCharaVoice({ ...duel, rarity: 5 }, 1, VOICE_SITUATION.initiative);
  playCharaVoice(duel, 6, VOICE_SITUATION.initiative); // character 6 has no released voice
  playCharaVoice({ ...duel, controlled: true }, 1, VOICE_SITUATION.initiative);
  assert.equal(made.length, 0);
  // isReleasingDefeatVoice: win, lose and draw only for characters with related lines (all released ones here).
  playCharaVoice({ ...duel, cat: true }, 1, VOICE_SITUATION.win, 1, 3);
  assert.deepEqual(made.map(({ url }) => url), ['/public/sound/voice/chara/jp/99999/battle/nya.mp3']);
  assert.equal(made[0].played, true);
});

test('the first voice keeps playing true, so later lines only join the shared list', () => {
  const { made, factory } = fakeAudio();
  resetVoicesForTest(factory);
  playCharaVoice(duel, 1, VOICE_SITUATION.heavyDamageDefence, 0, 0, VOICE_METHOD.exclusive);
  // EXCLUSIVE while playing is dropped; ADDITIONAL is unshifted and INTERRUPT pushed, and the list plays from its end.
  playCharaVoice(duel, 1, VOICE_SITUATION.initiative, 0, 0, VOICE_METHOD.exclusive);
  playCharaVoice(duel, 1, VOICE_SITUATION.draw, 0, 0, VOICE_METHOD.additional);
  playCharaVoice(duel, 1, VOICE_SITUATION.feat, 3, 0, VOICE_METHOD.interrupt);
  assert.equal(made.length, 1);
  made[0].fail(); // a missing file ends the channel like SOUND_COMPLETE
  made[1].end();
  assert.deepEqual(made.map(({ url }) => url.split('/').at(-1)), ['heavy_damage_def.mp3', 'feat3.mp3', 'draw.mp3']);
  made[2].end();
  // The list is empty and the voice still counts as playing: a new line waits in the list for a completion.
  playCharaVoice(duel, 1, VOICE_SITUATION.initiative, 0, 0, VOICE_METHOD.additional);
  assert.equal(made.length, 3);
});

test('dialogue and story voices check their own release lists', () => {
  const { made, factory } = fakeAudio();
  resetVoicesForTest(factory);
  playDialogueVoice(106, 5);
  playDialogueVoice(105, 10);
  playDialogueVoice(106, 6);
  playStoryVoice(6);
  playStoryVoice(7);
  assert.deepEqual(made.map(({ url }) => url), ['/public/sound/voice/dialogue/jp/106.mp3', '/public/sound/voice/story/jp/7.mp3']);
});
