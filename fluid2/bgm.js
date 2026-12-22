import { getPreferences, subscribePreferences } from "./preferences.js";
import { armAudio, audioContext, audioOutput, BufferSound, loadBuffer } from "./web-audio.js";

const stage = document.getElementById("stage");
const theme = "/public/sound/bgm/ulbgm01.mp3";
const sceneTracks = {
  tutorial: "/public/sound/bgm/bgm011.mp3",
  lobby: "/public/sound/bgm/ulbgm02.mp3",
  darkroom: "/public/sound/bgm/bgm012.mp3",
  story: "/public/sound/bgm/bgm013.mp3",
  match: "/public/sound/bgm/ulbgm03.mp3",
  quest: "/public/sound/bgm/ulbgm03.mp3",
  // QuestView#questFinishHandler: TitleCtrl.playBGM loops the title track through the boss story.
  "quest-story": theme,
};
// DuelBGM.as uses the same castle track for stage IDs 0, 10, and 11.
const duelTracks = ["000", "001", "002", "003", "004", "005", "006", "007", "008", "009", "000", "000", "010"];
const questCueFiles = new Map([
  ["deck-init-start", "ulse05_a.mp3"], ["deck-init-loop", "ulse05_b.mp3"],
  ["deal", "ulse06.mp3"], ["dice", "ulse07.mp3"], ["rotate", "ulse08.mp3"],
  ["slash", "ulse09.mp3"], ["bullet", "ulse10_f.mp3"], ["event-card", "ulse11.mp3"], ["phase", "ulse12.mp3"],
  ["feat", "ulse13.mp3"],
  ["lose", "ulse15.mp3"], ["win", "ulse16.mp3"],
  ["bonus-select", "ulse17.mp3"], ["bonus-success", "ulse18.mp3"], ["bonus-failure", "ulse19.mp3"],
  ["deck-set", "ulse20_a.mp3"], ["deck-card", "ulse21.mp3"], ["lobby-choice", "ulse22.mp3"], ["flip", "ulse23.mp3"],
  ["deck-growth", "ulse24.mp3"],
  ["reveal-locked", "ulse28.mp3"], ["reveal", "ulse29.mp3"], ["trap", "ulse20.mp3"],
]);
// fluid2: battle cues play from decoded buffers (web-audio.js). A media element per overlapping cue (a dice roll throws
// one per die) stalled phones, and iOS played every element at full volume, so the overlapping dice clipped. The
// buffers share one bus with a limiter.
const effectBuffers = new Map();
const playingEffects = new Map();
let effectBus;
let duelTrack = duelTracks[0];
const titleMusic = createAudio(theme, audioVolume("bgm"));
const clickSound = createAudio("/public/sound/se/ulse01.mp3", audioVolume("se"), true);
const alertUrl = "/public/sound/se/ulse02.mp3";
let music = titleMusic;
let active = true;
const sceneFades = new Map();
let titleFade;
let warmingMusic = false;
let musicRequest = 0;
let alertPlayback;
const entryObserver = new MutationObserver(playSceneMusic);

function audioVolume(key) {
  return getPreferences()[key] / 100;
}

function createAudio(path, volume, cache = false) {
  return new BufferSound(path, volume, { cache });
}

function mountMusic(audio, scene) {
  audio.loop = true;
  audio.dataset.bgmScene = scene;
  audio.addEventListener("playing", () => confirmMusicPlaying(audio));
  audio.addEventListener("seeked", () => confirmMusicPlaying(audio));
}

function setMusicVolume(audio, volume) {
  audio.volume = volume;
}

function updateMusicVolume(audio) {
  const departure = audio === titleMusic ? titleFade : sceneFades.get(audio);
  const fade = (10 - (departure?.step ?? 0)) / 10;
  setMusicVolume(audio, warmingMusic ? 0 : audioVolume("bgm") * fade);
}

function discardSceneMusic(audio) {
  audio.remove();
}

function finishSceneFade(audio) {
  clearInterval(sceneFades.get(audio)?.timer);
  sceneFades.delete(audio);
  setMusicVolume(audio, 0);
  discardSceneMusic(audio);
}

function clearSceneFades(scene) {
  for (const audio of sceneFades.keys()) {
    if (scene === undefined || scene === audio.dataset.bgmScene) finishSceneFade(audio);
  }
}

function fadeSceneMusic(duration = 2000) {
  const audio = music;
  music = null;
  musicRequest += 1;
  delete stage.dataset.musicState;
  if (audio.paused || audio.readyState < audio.HAVE_FUTURE_DATA) {
    finishSceneFade(audio);
    return;
  }
  // BaseSound fades in ten steps over the duration selected by the scene.
  const departure = { step: 0, timer: setInterval(() => {
    departure.step += 1;
    if (departure.step === 10) finishSceneFade(audio);
    else updateMusicVolume(audio);
  }, duration / 10) };
  sceneFades.set(audio, departure);
}

function clearTitleFade() {
  clearInterval(titleFade?.timer);
  titleFade = undefined;
}

export function fadeTitleMusic() {
  if (!active || music !== titleMusic || titleFade) return;
  const departure = { step: 0 };
  titleFade = departure;
  if (!titleMusic.paused) {
    // TitleCtrl.stopBGM delegates to BaseSound.fade(0, 2), which ticks ten times.
    departure.timer = setInterval(() => {
      departure.step += 1;
      updateMusicVolume(titleMusic);
      if (departure.step === 10) {
        clearInterval(departure.timer);
        titleMusic.pause();
        if (music === titleMusic) delete stage.dataset.musicState;
      }
    }, 200);
  } else {
    departure.step = 10;
    delete stage.dataset.musicState;
  }
  return () => {
    if (titleFade !== departure || music !== titleMusic) return;
    clearTitleFade();
    updateMusicVolume(titleMusic);
    playSceneMusic();
  };
}

function reportAudioError(error) {
  if (error.name !== "NotAllowedError" && error.name !== "AbortError") {
    console.warn("Title audio unavailable", error);
  }
}

function playAudio(audio, onPlaying, onError = reportAudioError) {
  try {
    void Promise.resolve(audio.play()).then(onPlaying).catch(onError);
  } catch (error) {
    onError(error);
  }
}

function sceneEntered() {
  return stage.dataset.screen !== "title" || stage.dataset.entry === "entering" || stage.dataset.entry === "ready";
}

function confirmMusicPlaying(audio = music) {
  if (!active || !audio || audio !== music || !sceneEntered() || audio.paused || audio.seeking
      || audio.readyState < audio.HAVE_FUTURE_DATA) return;
  if (audioContext().state !== "running") return;
  updateMusicVolume(audio);
  stage.dataset.musicState = "playing";
}

function requestMusic() {
  const request = ++musicRequest;
  const entered = sceneEntered();
  const audio = music;
  playAudio(audio, () => confirmMusicPlaying(audio), error => {
    if (!active || request !== musicRequest) return;
    if (entered && error.name === "NotAllowedError") stage.dataset.musicState = "blocked";
    reportAudioError(error);
  });
}

function effectOutput() {
  const context = audioContext();
  if (context.state !== "running") return null;
  if (!effectBus) {
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = .002;
    limiter.release.value = .1;
    limiter.connect(audioOutput());
    effectBus = limiter;
  }
  return effectBus;
}

function effectBuffer(cue) {
  const file = questCueFiles.get(cue);
  if (!file) return null;
  if (!effectBuffers.has(cue)) {
    const entry = { buffer: null };
    effectBuffers.set(cue, entry);
    loadBuffer(`/public/sound/se/${file}`).then(buffer => { entry.buffer = buffer; }, () => effectBuffers.delete(cue));
  }
  return effectBuffers.get(cue).buffer;
}

function playEffectBuffer(buffer, output, volume, signal, repeats) {
  const effectContext = audioContext();
  const gain = effectContext.createGain();
  gain.gain.value = volume;
  gain.connect(output);
  let source;
  function finish() {
    playingEffects.delete(gain);
    signal?.removeEventListener("abort", stop);
    gain.disconnect();
  }
  function stop() {
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* already stopped */ }
    }
    finish();
  }
  function start() {
    source = effectContext.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.onended = () => {
      if (repeats <= 0) return finish();
      repeats -= 1;
      start();
    };
    source.start();
  }
  playingEffects.set(gain, stop);
  signal?.addEventListener("abort", stop, { once: true });
  start();
}

function prepareQuestCue(cue) {
  effectBuffer(cue);
}

export function selectQuestDuelMusic(stageNumber, isBoss) {
  duelTrack = isBoss ? duelTracks[12] : duelTracks[stageNumber] ?? duelTracks[0];
  for (const cue of questCueFiles.keys()) prepareQuestCue(cue);
}

export function playQuestBattleEffect(cue, signal, repeats = 0) {
  const volume = audioVolume("se");
  if (!active || !volume || signal?.aborted) return;
  const output = effectOutput();
  const buffer = output && effectBuffer(cue);
  // Before its file has loaded (or before any gesture) a cue is silent, as a media element would have been then.
  if (!buffer) return;
  try {
    playEffectBuffer(buffer, output, volume, signal, repeats);
  } catch (error) {
    reportAudioError(error);
  }
}

function playSceneMusic() {
  if (!active || !sceneEntered()) return;
  const scene = stage.dataset.soundscape ?? "title";
  if (scene === "quest" || scene === "lobby") prepareQuestCue("flip");
  if (scene === "lobby") {
    prepareQuestCue("deck-set");
    prepareQuestCue("deck-card");
    prepareQuestCue("deck-growth");
    prepareQuestCue("lobby-choice");
  }
  if (scene === "title" && music === titleMusic && titleFade) return;
  entryObserver.disconnect();
  const wasWarming = warmingMusic;
  warmingMusic = false;
  const departingScene = music?.dataset.bgmScene;
  if (scene === "silent") {
    if (["lobby", "match", "quest", "quest-duel", "match-duel", "quest-story"].includes(departingScene)) fadeSceneMusic();
    else {
      musicRequest += 1;
      music?.pause();
      delete stage.dataset.musicState;
    }
    return;
  }
  if ((scene === "story" && departingScene === "lobby") || (scene === "lobby" && departingScene === "story")) {
    fadeSceneMusic(1000);
  } else if ((scene === "quest" && (departingScene === "lobby" || departingScene === "quest-duel"))
      || (departingScene === "quest" && (scene === "lobby" || scene === "quest-duel"))
      || (scene === "lobby" && (departingScene === "quest-duel" || departingScene === "darkroom"))
      // QuestView#storyTelling: TitleCtrl.stopBGM fades the title track over two seconds while the quest track starts.
      || (scene === "quest" && departingScene === "quest-story")
      // RegistView.exit: LobbyCtrl.stopRegistBGM is BaseSound.fade(0, 2) while the tutorial track starts.
      || (scene === "tutorial" && departingScene === "onboarding")) {
    fadeSceneMusic();
  }
  // LobbyCtrl.playBGM removes the outgoing lobby channel before playing the tutorial track.
  if (scene === "tutorial") clearSceneFades("lobby");
  const path = scene === "quest-duel" || scene === "match-duel"
    ? `/public/sound/bgm/bgm${duelTrack}.mp3` : sceneTracks[scene] ?? theme;
  if (scene === "title" && music !== titleMusic) {
    musicRequest += 1;
    if (music) discardSceneMusic(music);
    clearSceneFades();
    music = titleMusic;
    clearTitleFade();
    updateMusicVolume(titleMusic);
    titleMusic.currentTime = 0;
    delete stage.dataset.musicState;
  } else if (scene !== "title" && (!music || music === titleMusic)) {
    // A scene starts at frame zero; a same-track reentry retires the previous channel.
    musicRequest += 1;
    if (music === titleMusic && !titleFade) titleMusic.pause();
    clearSceneFades(scene);
    music = createAudio(path, audioVolume("bgm"));
    mountMusic(music, scene);
    delete stage.dataset.musicState;
  } else if (music.getAttribute("src") !== path) {
    musicRequest += 1;
    music.pause();
    music.src = path;
    delete stage.dataset.musicState;
  } else if (wasWarming) {
    music.currentTime = 0;
  }
  music.dataset.bgmScene = scene;
  resumeMusicOutput();
  if ((music.paused || wasWarming) && !music.error) requestMusic();
}

function warmMusic() {
  if (!music || music.error) return;
  // Silent until the title is entered (updateMusicVolume while warming): the gesture starts the context.
  resumeMusicOutput();
  warmingMusic = true;
  if (music.paused) requestMusic();
}

let watchingContext = false;
function resumeMusicOutput() {
  try {
    const context = armAudio();
    if (!watchingContext) {
      watchingContext = true;
      context.addEventListener("statechange", () => confirmMusicPlaying());
    }
  } catch (error) {
    reportAudioError(error);
  }
}

function armTitleAlert() {
  if (alertPlayback) return;
  const context = armAudio();
  const gain = context.createGain();
  gain.gain.value = audioVolume("se");
  gain.connect(audioOutput());
  // The login reply can arrive after the button's browser activation expires.
  const buffer = loadBuffer(alertUrl).catch(error => {
    reportAudioError(error);
    return null;
  });
  alertPlayback = { context, gain, buffer };
}

export function playTitleAlert() {
  const playback = alertPlayback;
  if (!active || !playback || !audioVolume("se")) return;
  void playback.buffer.then(buffer => {
    if (playback !== alertPlayback || !buffer || !audioVolume("se")) return;
    const sound = playback.context.createBufferSource();
    sound.buffer = buffer;
    sound.connect(playback.gain);
    sound.onended = () => sound.disconnect();
    sound.start();
  }).catch(reportAudioError);
}

export function playLobbyClick() {
  if (!active || !audioVolume("se")) return;
  try {
    armTitleAlert(); // The original lobby click and alert both use Click2SE.
  } catch (error) {
    reportAudioError(error);
  }
  playTitleAlert();
}

export function playBackClick() {
  if (!active || clickSound.error || !audioVolume("se")) return;
  clickSound.currentTime = 0;
  playAudio(clickSound);
}

function watchEntry() {
  entryObserver.observe(stage, { attributes: true, attributeFilter: ["data-entry"] });
  playSceneMusic();
}

function playOnGesture(event) {
  if (!active || !event.isTrusted) return;
  if (event.type !== "pointerdown") resumeMusicOutput();
  if (event.type === "pointerdown" && event.pointerType !== "mouse") return;
  if (event.type === "pointerup" && event.pointerType === "mouse") return;
  if (sceneEntered()) playSceneMusic();
  else if (navigator.userActivation?.isActive !== false) warmMusic();
}

for (const event of ["pointerdown", "pointerup", "touchend", "keydown", "click"]) {
  window.addEventListener(event, playOnGesture, { capture: true, passive: true });
}
stage.addEventListener("game-screen-change", playSceneMusic);
document.getElementById("login-submit").addEventListener("click", event => {
  if (!active || !event.isTrusted) return;
  try {
    armTitleAlert();
  } catch (error) {
    reportAudioError(error);
  }
  playBackClick();
});
window.addEventListener("pagehide", () => {
  active = false;
  musicRequest += 1;
  warmingMusic = false;
  clearTitleFade();
  delete stage.dataset.musicState;
  entryObserver.disconnect();
  alertPlayback?.gain.disconnect();
  alertPlayback = null;
  // The sounds stop once web-audio.js has faded the output (stopping them at once is heard as a click).
  setTimeout(() => {
    if (active) return;
    clearSceneFades();
    titleMusic.pause();
    if (music && music !== titleMusic) music.pause();
    clickSound.pause();
    for (const stop of playingEffects.values()) stop();
  }, 100);
});
window.addEventListener("pageshow", event => {
  if (event.persisted) {
    active = true;
    watchEntry();
  }
});

subscribePreferences((next, previous) => {
  if (next.bgm !== previous.bgm && active) {
    updateMusicVolume(titleMusic);
    if (music && music !== titleMusic) updateMusicVolume(music);
    for (const audio of sceneFades.keys()) updateMusicVolume(audio);
  }
  if (next.se !== previous.se) {
    clickSound.volume = audioVolume("se");
    if (alertPlayback) alertPlayback.gain.gain.value = audioVolume("se");
    for (const gain of playingEffects.keys()) gain.gain.value = audioVolume("se");
  }
});

mountMusic(titleMusic, "title");
watchEntry();
