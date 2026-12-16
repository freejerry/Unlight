// Scene music and click sounds with the same files and volume settings as the classic client.
import { getPreferences, subscribePreferences } from '/source-login/preferences.js';

const tracks = {
  title: '/public/sound/bgm/ulbgm01.mp3',
  tutorial: '/public/sound/bgm/bgm011.mp3',
  lobby: '/public/sound/bgm/ulbgm02.mp3',
  darkroom: '/public/sound/bgm/bgm012.mp3',
  story: '/public/sound/bgm/bgm013.mp3',
  match: '/public/sound/bgm/ulbgm03.mp3',
  quest: '/public/sound/bgm/ulbgm03.mp3',
  // RaidView#initBGM plays the Match track over the vortex map (RaidCtrl hands it to DuelCtrl.playMatchBGM).
  raid: '/public/sound/bgm/ulbgm03.mp3',
};
// DuelBGM.as: one track per duel stage (castle, forest, road, lakeside, graveyard, village, wilderness, ruins, town,
// plain); stages 10 and 11 reuse the castle track and 12 is the boss track.
const duelTracks = ['000', '001', '002', '003', '004', '005', '006', '007', '008', '009', '000', '000', '010'];
const effects = {
  click: '/public/sound/se/ulse02.mp3',
  alert: '/public/sound/se/ulse02.mp3',
  choice: '/public/sound/se/ulse22.mp3',
  back: '/public/sound/se/ulse01.mp3',
  growth: '/public/sound/se/ulse24.mp3',
  // The battle cues, by the names source-login/bgm.js gives them.
  'deck-init-start': '/public/sound/se/ulse05_a.mp3',
  'deck-init-loop': '/public/sound/se/ulse05_b.mp3',
  deal: '/public/sound/se/ulse06.mp3',
  dice: '/public/sound/se/ulse07.mp3',
  rotate: '/public/sound/se/ulse08.mp3',
  slash: '/public/sound/se/ulse09.mp3',
  bullet: '/public/sound/se/ulse10_f.mp3',
  'event-card': '/public/sound/se/ulse11.mp3',
  phase: '/public/sound/se/ulse12.mp3',
  feat: '/public/sound/se/ulse13.mp3',
  lose: '/public/sound/se/ulse15.mp3',
  win: '/public/sound/se/ulse16.mp3',
  'bonus-select': '/public/sound/se/ulse17.mp3',
  'bonus-success': '/public/sound/se/ulse18.mp3',
  'bonus-failure': '/public/sound/se/ulse19.mp3',
  flip: '/public/sound/se/ulse23.mp3',
  'reveal-locked': '/public/sound/se/ulse28.mp3',
  reveal: '/public/sound/se/ulse29.mp3',
};
let music = null;
let scene = null;
let unlocked = false;
let wanted = null;

const volume = kind => getPreferences()[kind] / 100;

function start(audio) {
  audio.volume = volume('bgm');
  const playing = audio.play();
  playing?.catch(() => { /* Autoplay is blocked until the first gesture. */ });
}

/** The duel track of a stage (DuelCtrl.playDuelBGM: `new DuelBGM(stageNo)`); a Quest boss land plays the boss track. */
export function playDuelScene(stage, { boss = false } = {}) {
  const track = boss ? duelTracks[12] : duelTracks[stage] ?? duelTracks[0];
  playScene(`duel:${track}`);
}

export function playScene(name) {
  wanted = name;
  if (scene === name && music) return;
  const url = name.startsWith('duel:') ? `/public/sound/bgm/bgm${name.slice(5)}.mp3` : tracks[name];
  const previous = music;
  if (previous) fadeOut(previous);
  scene = name;
  if (!url) { music = null; return; }
  music = new Audio(url);
  music.loop = true;
  if (unlocked) start(music);
}

function fadeOut(audio, ms = 1200) {
  const from = audio.volume;
  const began = performance.now();
  const step = now => {
    const t = Math.min(1, (now - began) / ms);
    audio.volume = from * (1 - t);
    if (t < 1) requestAnimationFrame(step);
    else audio.pause();
  };
  requestAnimationFrame(step);
}

const lastPlayed = new Map();
/** Plays an effect; `gap` (ms) drops a repeat of the same cue that follows too closely (a burst of dealt cards). */
export function sound(name, { gap = 0 } = {}) {
  const url = effects[name];
  if (!url || !volume('se')) return;
  const now = performance.now();
  if (gap && now - (lastPlayed.get(name) ?? -Infinity) < gap) return;
  lastPlayed.set(name, now);
  const audio = new Audio(url);
  audio.volume = volume('se');
  audio.play()?.catch(() => {});
}

/** Fetches effects ahead of their first use so the first card of a battle is not silent while its file loads. */
export function preloadSounds(names) {
  for (const name of names) if (effects[name]) void fetch(effects[name]).catch(() => {});
}

export function musicBlocked() {
  return !unlocked;
}

function unlock() {
  if (unlocked) return;
  unlocked = true;
  if (music) start(music);
  else if (wanted) playScene(wanted);
}
for (const event of ['pointerdown', 'keydown', 'touchend']) addEventListener(event, unlock, { capture: true });

subscribePreferences(next => {
  if (music) music.volume = next.bgm / 100;
});
