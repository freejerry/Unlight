import { playStoryVoice } from './voice.js';
import { stageRect } from './stage-zoom.js';
import { focusForKeyboard } from './input-focus.js';
const assets = new URL('./lobby-story-art/', import.meta.url);
const frameMs = 1000 / 24;
const viewport = [38, 113, 695, 475];

// StoryTextArea uses these punctuation boundaries on TCN content. The checked-in
// story format uses <br> for line breaks, with a file newline after each tag.
export function libraryStorySentences(content) {
  return content.replace(/\r\n?/g, '\n').replace(/<br>\n?/g, '\n').replace(/<\/?p>/g, '')
    .replace(/(。)([^　])/g, '$1\0$2')
    .replace(/(』)([^」])/g, '$1\0$2')
    .replace(/(？)([^」])/g, '$1\0$2')
    .replace(/(！)([^」])/g, '$1\0$2')
    .replace(/(）)([^」])/g, '$1\0$2')
    .replace(/」/g, '$&\0')
    .split('\0').filter(sentence => sentence.trim().length > 0);
}

function add(parent, type, id, className) {
  const node = parent.ownerDocument.createElement(type);
  if (id) node.id = `lobby-library-story-${id}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function draw(parent, layer, className = '') {
  const image = add(parent, 'img', null, `lobby-library-story-art ${className}`);
  image.src = new URL(layer.url ?? layer.file, assets).href;
  image.alt = '';
  image.draggable = false;
  image.style.left = `${layer.x}px`;
  image.style.top = `${layer.y}px`;
  if (layer.width && layer.height) place(image, layer.x, layer.y, layer.width, layer.height);
  return image;
}

async function readJson(name, signal) {
  const response = await fetch(new URL(name, assets), {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error('Library story artwork unavailable.');
  return response.json();
}

// The story illustrations (story.image names a SWF of the original) are baked to JPEG or PNG; this maps the names.
async function readManifest(signal) {
  const [manifest, sources] = await Promise.all([
    readJson('index.json', signal), readJson('illustration-sources.json', signal).catch(() => ({})),
  ]);
  return { ...manifest, baked: sources.images ?? {} };
}

function characterBounds(node, index) {
  if (!node || index < 0) return null;
  const range = node.ownerDocument.createRange();
  range.setStart(node, index);
  range.setEnd(node, index + 1);
  return stageRect(range);
}

// TransitionTextField shifts the previous paragraph when a new paragraph starts
// beyond the current view. Measure the original <br> starts after the story font loads.
function storyParagraphs(sentences, viewport, body) {
  const bounds = stageRect(viewport);
  const bodyTop = stageRect(body).top;
  const height = bounds.bottom - bounds.top;
  const paragraphs = [{ offset: -1, top: 0, page: 0 }];
  let start = true;
  let offset = 0;
  let page = 0;
  let nextEnd = height;
  let glyphInset;

  for (const sentence of sentences) {
    const { text, node } = sentence;
    for (let index = 0; index < text.length; index++) {
      if (start) {
        const glyph = characterBounds(node.firstChild, index);
        if (glyph?.height) {
          glyphInset ??= glyph.top - bodyTop;
          const top = glyph.top - bounds.top - glyphInset;
          if (top >= nextEnd) {
            const previous = paragraphs.at(-1);
            previous.page = ++page;
            nextEnd = previous.top + height;
          }
          paragraphs.push({ offset: offset + index, top, page });
        }
      }
      start = text[index] === '\n';
    }
    offset += text.length;
    sentence.end = offset;
  }
  return paragraphs;
}

function paintPage(reader, viewport, flow, rawContent, mark, markArt, signal) {
  const win = reader.ownerDocument.defaultView;
  const reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
  const body = add(flow, 'div', 'body');
  const sentences = libraryStorySentences(rawContent).map(text => {
    const node = add(body, 'span', null, 'lobby-library-story-unread');
    node.textContent = text;
    node.setAttribute('aria-hidden', 'true');
    return { text, node };
  });
  let complete = 0;
  let active;
  let frame;
  let animation;
  let page = 0;
  let paragraphs;

  reader.dataset.sentence = '0';
  reader.dataset.revealing = 'false';
  reader.dataset.page = '0';

  function showMark(node, text) {
    if (!mark) return;
    const last = characterBounds(node, text.trimEnd().length - 1);
    if (!last || !last.height) return;
    const origin = stageRect(reader);
    // The Flash glyph location uses the mincho line's baseline. Its four-pixel
    // descent at 20 px is outside that position.
    place(mark, last.left - origin.left + markArt.x, last.bottom - 4 - origin.top + markArt.y,
      markArt.width, markArt.height);
    mark.hidden = false;
  }

  function finish() {
    if (!active) return;
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    animation?.cancel();
    animation = undefined;
    const { node, text, scroll } = active;
    viewport.scrollTop = scroll;
    node.textContent = text;
    active = null;
    complete += 1;
    reader.dataset.sentence = String(complete);
    reader.dataset.revealing = 'false';
    reader.dataset.finished = String(complete === sentences.length);
    showMark(node.firstChild, text);
  }

  function advance() {
    if (signal.aborted) return;
    if (active) {
      finish();
      return;
    }
    const sentence = sentences[complete];
    if (!sentence) return;
    const { node, text } = sentence;
    paragraphs ??= storyParagraphs(sentences, viewport, body);
    const paragraph = paragraphs.findLast(entry => entry.offset <= sentence.end);
    let scroll = viewport.scrollTop;
    if (paragraph.page > page) {
      scroll = paragraph.top;
      reader.dataset.page = String(++page);
    }
    active = { ...sentence, scroll };
    reader.dataset.revealing = 'true';
    if (mark) mark.hidden = true;
    node.removeAttribute('aria-hidden');
    node.classList.remove('lobby-library-story-unread');
    if (reduce.matches) {
      finish();
      return;
    }

    const shown = add(node, 'span');
    const glowing = add(node, 'span', null, 'lobby-library-story-glyph');
    const remaining = add(node, 'span', null, 'lobby-library-story-unread');
    remaining.setAttribute('aria-hidden', 'true');
    remaining.textContent = text;
    node.firstChild.remove();

    function reveal() {
      let begin;
      const glyphs = Array.from(text);
      function tick(time) {
        if (signal.aborted || !active) return;
        begin ??= time;
        const count = Math.floor((time - begin) / frameMs);
        if (count >= glyphs.length) return finish();
        shown.textContent = glyphs.slice(0, count).join('');
        glowing.textContent = glyphs[count];
        remaining.textContent = glyphs.slice(count + 1).join('');
        frame = win.requestAnimationFrame(tick);
      }
      frame = win.requestAnimationFrame(tick);
    }

    const distance = scroll - viewport.scrollTop;
    if (distance > 0) {
      const originalScroll = viewport.scrollTop;
      viewport.scrollTop = scroll;
      animation = flow.animate([
        { transform: `translateY(${distance}px)` }, { transform: 'translateY(0)' },
      ], { duration: .5 * Math.abs(scroll - originalScroll) + .2, easing: 'cubic-bezier(.075,.82,.165,1)' });
      void animation.finished.then(reveal, () => {});
    } else reveal();
  }

  signal.addEventListener('abort', () => {
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    animation?.cancel();
  }, { once: true });
  return advance;
}

function moveFocus(target) {
  focusForKeyboard(target);
}

export function mountLobbyLibraryStory(host, { session, signal, onStoryMusic, onRaidHelpUpdate }) {
  let current;

  function close(restore = true) {
    if (!current) return;
    const { panel, controller, layers, focus, music } = current;
    current = undefined;
    controller.abort();
    panel.remove();
    for (const [layer, inert] of layers) layer.inert = inert;
    if (music) onStoryMusic?.(false);
    // StoryClip's hide thread turns RaidHelpView back on.
    onRaidHelpUpdate?.(true);
    if (restore && !signal.aborted && !host.inert) {
      const target = focus?.isConnected ? focus : host.ownerDocument.getElementById(focus?.id);
      moveFocus(target?.isConnected ? target : host.querySelector('h1'));
    }
  }

  signal.addEventListener('abort', () => close(false), { once: true });

  function open(storyId, focus) {
    if (current || signal.aborted || host.inert || !Number.isSafeInteger(storyId) || storyId < 1) return;
    // StoryClip.getShowThread turns RaidHelpView off while a story is open.
    onRaidHelpUpdate?.(false);
    const layers = [...host.children].map(layer => [layer, layer.inert]);
    for (const [layer] of layers) layer.inert = true;
    const panel = add(host, 'section', 'reader');
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '閱讀故事');
    panel.dataset.storyId = String(storyId);
    panel.dataset.storyState = 'loading';
    add(panel, 'div', null, 'lobby-library-story-dim');
    const controller = new AbortController();
    const reading = controller.signal;
    const record = { panel, controller, layers, focus, music: false };
    current = record;
    let exit;
    let advanceButton;
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const focus = panel.ownerDocument.activeElement;
        moveFocus(advanceButton && (event.shiftKey ? focus !== advanceButton : focus === exit) ? advanceButton : exit ?? panel);
      }
    }, { signal: reading });
    moveFocus(panel);

    void (async () => {
      try {
        const [manifest, story] = await Promise.all([
          readManifest(reading), session.readLibraryStory(storyId, { signal: reading }),
        ]);
        if (reading.aborted) return;
        if (story?.id !== storyId) throw new Error('Mismatched story.');
        const illustration = add(panel, 'div', 'illustration', 'lobby-library-story-layer');
        draw(panel, manifest.layers.frame);
        if (manifest.layers.logo) draw(panel, manifest.layers.logo);
        const skin = manifest.buttons.exit;
        exit = add(panel, 'button', 'exit', 'lobby-library-story-exit');
        exit.type = 'button';
        exit.setAttribute('aria-label', '關閉故事');
        place(exit, ...skin.hit);
        for (const key of ['up', 'over', 'down']) {
          const layer = skin[key];
          if (!layer) continue;
          draw(exit, { ...layer, x: layer.x - skin.hit[0], y: layer.y - skin.hit[1] }).dataset.skin = key;
        }
        exit.addEventListener('click', () => close(), { signal: reading });
        const baked = Object.hasOwn(manifest.baked, story.image) ? manifest.baked[story.image].file : null;
        const image = manifest.illustrations?.[story.image] ?? (baked
          ? { url: new URL(`illustrations/${baked}`, assets).href, x: 20, y: 96, width: 720, height: 512 } : null);
        if (image) {
          panel.dataset.illustration = 'loading';
          const picture = draw(illustration, image);
          picture.hidden = true;
          void picture.decode().then(() => {
            if (reading.aborted) return;
            panel.dataset.illustration = 'ready';
            picture.hidden = false;
          }, () => {
            if (!reading.aborted) panel.dataset.illustration = 'unavailable';
          });
        }

        const text = add(panel, 'div', 'text-viewport');
        place(text, ...viewport);
        const flow = add(text, 'div', 'flow');
        const title = add(flow, 'h2', 'title');
        title.textContent = story.title;
        panel.setAttribute('aria-labelledby', title.id);
        record.music = true;
        onStoryMusic?.(true);
        // StoryClip.init: Voice.playStoryVoice after the story music; closing the story leaves the voice playing.
        playStoryVoice(story.id);
        const fonts = panel.ownerDocument.fonts;
        if (fonts) {
          await Promise.allSettled([
            fonts.load('25px "Unlight Story Title"'), fonts.load('20px "Unlight Story Body"'),
          ]);
        }
        if (reading.aborted) return;
        const markArt = manifest.layers.readMark;
        const mark = markArt ? add(panel, 'div', 'read-mark') : null;
        if (mark) {
          const glyph = draw(mark, { ...markArt, x: 0, y: 0 });
          glyph.dataset.readGlyph = 'true';
          mark.hidden = true;
        }
        advanceButton = add(panel, 'button', 'text', 'lobby-library-story-advance');
        advanceButton.type = 'button';
        advanceButton.setAttribute('aria-label', '繼續閱讀');
        place(advanceButton, ...viewport);
        const advance = paintPage(panel, text, flow, story.content, mark, markArt, reading);
        advanceButton.addEventListener('click', advance, { signal: reading });
        panel.dataset.storyState = 'ready';
        if (panel.ownerDocument.activeElement === panel) moveFocus(advanceButton);
      } catch {
        if (reading.aborted) return;
        panel.dataset.storyState = 'unavailable';
        const error = add(panel, 'p', 'error');
        error.setAttribute('role', 'status');
        error.textContent = '暫時無法讀取故事。';
        if (!exit) {
          exit = add(panel, 'button', 'exit', 'lobby-library-story-exit-fallback');
          exit.type = 'button';
          exit.textContent = '關閉';
          exit.addEventListener('click', () => close(), { signal: reading });
          moveFocus(exit);
        }
      }
    })();
  }

  return { open };
}
