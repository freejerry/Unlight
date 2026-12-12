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
};
const effects = {
  click: '/public/sound/se/ulse02.mp3',
  alert: '/public/sound/se/ulse02.mp3',
  choice: '/public/sound/se/ulse22.mp3',
  back: '/public/sound/se/ulse01.mp3',
  growth: '/public/sound/se/ulse24.mp3',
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

export function playScene(name) {
  wanted = name;
  if (scene === name && music) return;
  const url = tracks[name];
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

export function sound(name) {
  const url = effects[name];
  if (!url || !volume('se')) return;
  const audio = new Audio(url);
  audio.volume = volume('se');
  audio.play()?.catch(() => {});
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
