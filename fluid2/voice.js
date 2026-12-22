// Voice.as, BaseSound.as and sound/voice/*.as with CONFIG::VOICE_ON, as the TCN build compiles them. The voices load
// from /public/sound/voice/…; the mirrored assets carry none, so these requests end as in Flash, without sound.
import { getPreferences, subscribePreferences } from './preferences.js';
import { BufferSound } from './web-audio.js';

/** Const.VOICE_SITUATION_*: [mode, situation]. */
export const VOICE_SITUATION = Object.freeze({
  recover: ['battle', 'recover'],
  changeIn: ['battle', 'change_in'],
  changeOut: ['battle', 'change_out'],
  initiative: ['battle', 'initiative'],
  feat: ['battle', 'feat'],
  win: ['battle', 'win'],
  lose: ['battle', 'lose'],
  draw: ['battle', 'draw'],
  heavyDamageAttack: ['battle', 'heavy_damage_atk'],
  heavyDamageDefence: ['battle', 'heavy_damage_def'],
  cat: ['battle', 'nya'],
});

/** Const.VOICE_PLAYING_METHOD_*. */
export const VOICE_METHOD = Object.freeze({ additional: 0, interrupt: 1, forced: 2, exclusive: 3 });

const MIN_RARITY = 6;
const RELATIVE = new Map([
  [1, [2, 13]], [2, [1, 14]], [3, [10, 18]], [4, [5, 7]], [5, [4, 8]], [7, [4, 15]], [10, [3, 18]], [11, [16, 26]],
  [12, [14, 17]], [13, [1, 14]], [14, [2, 13]], [15, [6, 19]], [16, [11, 26]], [19, [15, 25]], [21, [32, 39]],
  [24, [9, 25]], [31, [9, 23]], [34, [31, 41]],
]);
const RELEASING_CHARA = new Set([1, 2, 3, 4, 5, 7, 10, 11, 12, 13, 14, 15, 16, 19, 21, 24, 31, 34]);
const RELEASING_DIALOGUE = new Set([106, 107, 108, 109, 110, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 271, 272, 274,
  275, 276, 277, 278, 279, 292, 293, 294, 295, 296, 297, 298, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 484, 126, 127,
  128, 129, 130, 309, 310, 311, 312, 313, 314, 315, 316, 317, 318, 319, 320, 111, 112, 113, 114, 115, 280, 281, 282, 283, 284,
  285, 286, 287, 288, 289, 290, 291, 151, 152, 153, 154, 155, 336, 337, 338, 339, 340, 341, 342, 343, 344, 345, 356, 357, 358,
  359, 360, 361, 166, 167, 168, 169, 170, 354, 355, 171, 172, 173, 174, 175, 362, 363, 364, 366, 367, 368, 369, 370, 161, 162,
  163, 164, 165, 350, 351, 352, 353, 136, 137, 138, 139, 140, 322, 323, 324, 325, 326, 176, 177, 178, 179, 180, 371, 372, 373,
  374, 375, 221, 222, 223, 224, 225, 431, 432, 433, 434, 435, 196, 197, 198, 199, 200, 398, 399, 400, 401, 402, 403, 156, 157,
  158, 159, 160, 346, 347, 348, 349, 181, 182, 183, 184, 185, 376, 377, 378, 379, 380, 206, 207, 208, 209, 210, 412, 413, 414,
  415, 256, 257, 258, 259, 260, 467, 468, 469, 470, 471, 485, 486, 487, 488, 489, 490, 491, 492, 499, 508, 518, 546]);
const RELEASING_STORY = new Set([1, 2, 3, 12, 13, 15, 22, 26, 27, 44, 52, 55, 83, 91, 98, 7, 16, 32, 57, 94, 4, 14, 25, 48, 10,
  20, 30, 68, 104, 35, 45, 53, 72, 37, 46, 54, 73, 11, 23, 33, 71, 5, 19, 29, 80, 109, 24, 42, 56, 40, 51, 92, 9, 18, 31, 69,
  36, 43, 49, 75, 101, 95, 105]);
// Voice.playCharaVoice under a cat: the cat's own voice folder.
const CAT_CHARA_ID = 99999;

const pad = id => String(id).padStart(5, '0').slice(-5);

/** CharaVoice.GenerateUrl. */
export function charaVoiceUrl(charaId, [mode, situation], situationId = 0, otherCharaId = 0) {
  // CharaVoice.relativeCheck: a battle line about a related character has its own file.
  const name = mode === 'battle' && RELATIVE.get(charaId)?.includes(otherCharaId) ? `related${situation}` : situation;
  const base = `/public/sound/voice/chara/jp/${pad(charaId)}/${mode}/${name}`;
  const url = name.includes('related') ? `${base}${pad(otherCharaId)}.mp3` : `${base}${situationId !== 0 ? situationId : ''}.mp3`;
  // GenerateUrl's DEBUG log line: a capture that defines this list sees every line asked for, played or queued.
  globalThis.__unlightVoiceUrls?.push(url);
  return url;
}

export const dialogueVoiceUrl = id => `/public/sound/voice/dialogue/jp/${id}.mp3`;
export const storyVoiceUrl = id => `/public/sound/voice/story/jp/${id}.mp3`;

// BaseSound._playList is static: every voice shares one list.
const playList = [];
const channels = new Set();
let currentVoice = null;
// fluid2: a buffer, not an <audio> element (web-audio.js: no media controls on the lock screen).
let createElement = url => new BufferSound(url);

const voiceVolume = () => getPreferences().cv / 100;

if (typeof window !== 'undefined') {
  // SoundCtrl.CVVolume: the playing voice channels follow the option at once.
  subscribePreferences(next => { for (const channel of channels) channel.volume = next.cv / 100; });
}

/** BaseSound with its voice half: the sound loads as it is made, and a channel once made keeps `playing` true. */
class VoiceSound {
  constructor(url) {
    this.sound = createElement(url);
    this.channel = null;
    this.complete = null;
  }

  get playing() {
    return this.channel !== null;
  }

  playVoice() {
    const audio = this.sound;
    audio.volume = voiceVolume();
    this.channel = audio;
    channels.add(audio);
    // Sound.SOUND_COMPLETE; a file that never loads ends the channel too (BaseSound.errorHandler only logs it).
    const complete = this.complete = () => {
      audio.removeEventListener('ended', complete);
      audio.removeEventListener('error', complete);
      channels.delete(audio);
      if (this.complete === complete) this.playNext();
    };
    audio.addEventListener('ended', complete, { once: true });
    audio.addEventListener('error', complete, { once: true });
    const played = audio.play?.();
    if (played?.catch) played.catch(() => {});
  }

  // BaseSound.playNextHandler: the list plays from its end.
  playNext() {
    if (!playList.length) return;
    this.sound = createElement(playList.pop());
    this.playVoice();
  }

  stopSound() {
    if (!this.channel) return;
    this.channel.pause?.();
    channels.delete(this.channel);
    this.complete = null;
  }

  playingMethod(url, method) {
    if (method === VOICE_METHOD.additional) playList.unshift(url);
    else if (method === VOICE_METHOD.interrupt) playList.push(url);
    else if (method === VOICE_METHOD.forced) {
      playList.splice(0, playList.length, url);
      this.stopSound();
    } else if (method === VOICE_METHOD.exclusive && !this.playing) playList.unshift(url);
  }
}

/**
 * Voice.playCharaVoice. `duel` is the player's side of Duel.instance: the current card's rarity, and whether that
 * character is controlled (BUFF_CONTROL) or a cat.
 */
export function playCharaVoice(duel, charaId, situation, situationId = 0, otherCharaId = 0, method = 0) {
  if (!RELEASING_CHARA.has(charaId) || !(duel?.rarity >= MIN_RARITY)) return;
  // Voice.isReleasingDefeatVoice: a win, lose or draw line only for a character with related ones.
  if (/win|lose|draw/.test(situation[1]) && !RELATIVE.has(charaId)) return;
  if (duel.controlled) return;
  const [id, line, lineId, other] = duel.cat ? [CAT_CHARA_ID, VOICE_SITUATION.cat, 0, 0]
    : [charaId, situation, situationId, otherCharaId];
  if (currentVoice?.playing) {
    currentVoice.playingMethod(charaVoiceUrl(id, line, lineId, other), method);
    return;
  }
  currentVoice = new VoiceSound(charaVoiceUrl(id, line, lineId, other));
  currentVoice.playVoice();
}

/** Voice.playDialogueVoice: its own sound, apart from the current voice. */
export function playDialogueVoice(dialogueId, rarity) {
  if (!RELEASING_DIALOGUE.has(dialogueId) || !(rarity >= MIN_RARITY)) return;
  new VoiceSound(dialogueVoiceUrl(dialogueId)).playVoice();
}

/** Voice.stopCurrentVoice. */
export function stopCurrentVoice() {
  currentVoice?.stopSound();
}

/** Voice.playStoryVoice. */
export function playStoryVoice(storyId) {
  if (!RELEASING_STORY.has(storyId)) return;
  stopCurrentVoice();
  currentVoice = new VoiceSound(storyVoiceUrl(storyId));
  currentVoice.playVoice();
}

/** For tests: replace the audio element factory and forget the shared state. */
export function resetVoicesForTest(factory) {
  if (factory) createElement = factory;
  playList.length = 0;
  channels.clear();
  currentVoice = null;
}
