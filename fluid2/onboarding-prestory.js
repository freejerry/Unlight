import { LANG } from './language.js';

const FRAME_MS = 1000 / 24;
const LAST_FRAME = 496;
const FADE_IN = 29;
const FADE_OUT = 25;

// The localized PreStory movies share this JPEG. They animate its opacity from 0 to 166/256 through frame 337.
const illustrationUrl = new URL('./prestory-illustration.jpg', import.meta.url);
const CAPTIONS = {
  zh: [
    ['蘇醒吧，蘇醒吧。'],
    ['我的無明之子啊。', '吾將降大任于你。'],
    ['吾之怒火將蔓延到全世界。', '你要負責傳道者的指派。', '當他從黃泉之際歸來，將會成為黑暗的統治者。'],
    ['但是，為了重返人間，指引者必不可少。', '你要跟隨他的心之所向，你要跟隨他的心之所向。', '執行任務重返人間。'],
  ],
  ja: [
    ['目覚めよ。目覚めよ。'],
    ['無明の吾子よ。', 'お前に使命をあたえよう。'],
    ['我が怒りの炎はこれから世界を焼く。', 'その布告者<ヘラルド>を選ぶのだ。', '彼は黄泉より戻りし時、漆黒の統治者となろう。'],
    ['しかし、現世の復活のためには導き手が必要なのだ。', 'お前は彼が心の赴くところへ付き従い、', '地上への帰還を果たすのだ。'],
  ],
  en: [
    ['Awake! Awake!'],
    ['My lost child', 'I bestow on you a mission of great importance!'],
    [
      'The flames of anger have burnt this Universe\nand now we look to a time of rebirth!',
      'You shall chose from the Under World a Herald\nto undertake a Quest.',
      'And then he shall rule the Under World when he is reborn.',
    ],
    ['But for us to revive this World, we will need a guide.', 'Now you shall follow him on his Quest\nuntil the time he is reborn.'],
  ],
};
const CUES = [
  { starts: [2], end: 86 },
  { starts: [87, 114], end: 197 },
  { starts: [198, 225, 252], end: 337 },
  { starts: [338, 365, 392], end: 495 },
];
const ENGLISH_END = { starts: [338, 365], end: 485 };

function captionAnimation(element, start, end) {
  const span = end - start;
  return element.animate([
    { opacity: 0, offset: 0 },
    { opacity: 1, offset: FADE_IN / span },
    { opacity: 1, offset: 1 - FADE_OUT / span },
    { opacity: 0, offset: 1 },
  ], { delay: (start - 1) * FRAME_MS, duration: span * FRAME_MS, fill: 'both' });
}

export function playOnboardingPrestory(holder, { signal, onEnd }) {
  const { ownerDocument: document } = holder;
  holder.dataset.frameKeep = '';
  const artwork = document.createElement('div');
  artwork.className = 'regist-prestory-art';
  artwork.setAttribute('aria-hidden', 'true');
  const illustration = document.createElement('img');
  illustration.src = illustrationUrl.href;
  illustration.alt = '';
  illustration.draggable = false;
  artwork.append(illustration);

  const copy = document.createElement('div');
  copy.className = 'regist-prestory-copy';
  copy.dataset.i18nSkip = '';
  const english = LANG === 'en';
  const captionTracks = CAPTIONS[LANG].flatMap((lines, index) => {
    const paragraph = document.createElement('p');
    paragraph.className = 'regist-prestory-caption';
    copy.append(paragraph);
    const { starts, end } = english && index === CUES.length - 1 ? ENGLISH_END : CUES[index];
    return lines.map((text, lineIndex) => {
      const line = document.createElement('span');
      line.textContent = text;
      paragraph.append(line);
      return { line, start: starts[lineIndex], end };
    });
  });
  holder.prepend(artwork, copy);

  const animations = [];
  let timer;
  let stopped = false;

  function stop(freeze) {
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    for (const animation of animations) {
      const node = animation.effect.target;
      if (freeze) node.style.opacity = getComputedStyle(node).opacity;
      animation.cancel();
    }
  }

  function cancel() { stop(false); }
  signal.addEventListener('abort', cancel, { once: true });

  void illustration.decode().then(() => {
    if (stopped || signal.aborted) return;
    const startTime = document.timeline.currentTime;
    const hold = { opacity: 166 / 256, offset: 336 / LAST_FRAME };
    const artworkFrames = english
      ? [{ opacity: 0 }, hold, { opacity: hold.opacity, offset: 486 / LAST_FRAME }, { opacity: 0, offset: 486 / LAST_FRAME }, { opacity: 0 }]
      : [{ opacity: 0 }, hold, { opacity: hold.opacity }];
    animations.push(artwork.animate(artworkFrames, { duration: LAST_FRAME * FRAME_MS, fill: 'both' }));
    for (const { line, start, end } of captionTracks) animations.push(captionAnimation(line, start, end));
    for (const animation of animations) animation.startTime = startTime;
    timer = setTimeout(onEnd, LAST_FRAME * FRAME_MS);
  }, () => {
    if (!stopped && !signal.aborted) onEnd();
  });

  return () => stop(true);
}
