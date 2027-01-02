import { playStoryVoice } from './voice.js';
import { stageRect } from './stage-zoom.js';
import { focusForKeyboard } from './input-focus.js';

const assets = new URL('./lobby-story-art/', import.meta.url);
const frameMs = 1000 / 24;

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

function draw(parent, layer) {
  const image = add(parent, 'img', null, 'lobby-library-story-art');
  image.src = new URL(layer.url ?? layer.file, assets).href;
  image.alt = '';
  image.draggable = false;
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

// A single unpunctuated passage may span more than a screen. Split only at
// a rendered line break so the next tap continues at the first unread glyph.
function splitPassage(sentences, index, bottom) {
  const { node, text } = sentences[index];
  let low = 0;
  let high = text.length;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (characterBounds(node.firstChild, mid).top < bottom) low = mid;
    else high = mid;
  }
  if (high === text.length || !text.slice(high).trim()) return;
  const next = node.cloneNode(false);
  next.append(node.firstChild.splitText(high));
  node.after(next);
  sentences[index].text = node.textContent;
  sentences.splice(index + 1, 0, { node: next, text: next.textContent });
}

function paintPage(reader, viewport, flow, rawContent, mark, signal) {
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
  let pageStart = 0;

  reader.dataset.sentence = '0';
  reader.dataset.revealing = 'false';
  reader.dataset.page = '0';

  function showMark(node, text) {
    if (!mark) return;
    const last = characterBounds(node, text.trimEnd().length - 1);
    if (!last || !last.height) return;
    const origin = stageRect(reader);
    mark.style.left = (last.right - origin.left) + 'px';
    mark.style.top = ((last.bottom + last.top) / 2 - origin.top) + 'px';
    mark.hidden = false;
  }

  // Measure in the same logical coordinates as scrollTop, even on a rotated stage.
  function pageMetrics() {
    const line = Number.parseFloat(win.getComputedStyle(viewport).lineHeight);
    const rows = Math.max(1, Math.floor(viewport.clientHeight / line));
    const top = stageRect(body).top;
    const row = y => Math.max(0, Math.floor((y - top) / line));
    return { top, line, rows, row };
  }

  function nextScroll(sentence) {
    const { top, line, rows, row } = pageMetrics();
    const { node, text } = sentence;
    const first = row(characterBounds(node.firstChild, text.search(/\S/)).top);
    const last = row(characterBounds(node.firstChild, text.trimEnd().length - 1).top);
    if (last < Math.round(viewport.scrollTop / line) + rows) return viewport.scrollTop;
    if (last >= first + rows) splitPassage(sentences, complete, top + (first + rows) * line);
    const scroll = first * line;
    if (scroll > viewport.scrollTop + 1) {
      pageStart = complete;
      reader.dataset.page = String(++page);
    }
    return scroll;
  }

  // A resize changes wrapping, not the reader's place or the current reveal.
  const resize = new win.ResizeObserver(() => {
    const current = active ?? sentences[complete - 1];
    if (!current || !viewport.clientHeight) return;
    const { line, rows, row } = pageMetrics();
    const start = sentences[pageStart];
    const first = start.node === active?.node ? stageRect(start.node)
      : characterBounds(start.node.firstChild, start.text.search(/\S/));
    const end = row(stageRect(current.node).bottom - line / 2);
    viewport.scrollTop = Math.max(row(first.top), end + 1 - rows) * line;
    if (active) active.scroll = viewport.scrollTop;
    else showMark(current.node.firstChild, current.text);
  });
  resize.observe(viewport);
  resize.observe(body);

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
    const scroll = nextScroll(sentence);
    const { node, text } = sentence;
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
      viewport.scrollTop = scroll;
      animation = flow.animate([
        { transform: `translateY(${distance}px)` }, { transform: 'translateY(0)' },
      ], { duration: .5 * distance + .2, easing: 'cubic-bezier(.075,.82,.165,1)' });
      void animation.finished.then(reveal, () => {});
    } else reveal();
  }

  signal.addEventListener('abort', () => {
    resize.disconnect();
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    animation?.cancel();
  }, { once: true });
  return advance;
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
      focusForKeyboard(target?.isConnected ? target : host.querySelector('h1'));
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
    const header = add(panel, 'header', null, 'lobby-library-story-header');
    const title = add(header, 'h2', 'title');
    const exit = add(header, 'button', 'exit', 'lobby-library-story-exit');
    exit.type = 'button';
    exit.setAttribute('aria-label', '關閉故事');
    exit.textContent = '×';
    const illustration = add(panel, 'div', 'illustration');
    const controller = new AbortController();
    const reading = controller.signal;
    const record = { panel, controller, layers, focus, music: false };
    current = record;
    let advanceButton;
    exit.addEventListener('click', () => close(), { signal: reading });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const focus = panel.ownerDocument.activeElement;
        focusForKeyboard(advanceButton && (event.shiftKey ? focus !== advanceButton : focus === exit) ? advanceButton : exit);
      }
    }, { signal: reading });
    // The previous layer is inert. Keep Escape and Tab inside the reader after a pointer click too.
    panel.focus({ preventScroll: true });

    void (async () => {
      try {
        const [manifest, story] = await Promise.all([
          readManifest(reading), session.readLibraryStory(storyId, { signal: reading }),
        ]);
        if (reading.aborted) return;
        if (story?.id !== storyId) throw new Error('Mismatched story.');
        title.textContent = story.title;
        panel.setAttribute('aria-labelledby', title.id);
        if (manifest.layers.logo) draw(header, manifest.layers.logo);
        const skin = manifest.buttons.exit;
        exit.replaceChildren();
        for (const key of ['up', 'over', 'down']) {
          const layer = skin[key];
          if (layer) draw(exit, layer).dataset.skin = key;
        }
        const baked = Object.hasOwn(manifest.baked, story.image) ? manifest.baked[story.image].file : null;
        const image = manifest.illustrations?.[story.image] ?? (baked ? { file: `illustrations/${baked}` } : null);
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
        const flow = add(text, 'div', 'flow');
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
        if (mark) draw(mark, markArt).dataset.readGlyph = 'true';
        advanceButton = add(panel, 'button', 'text', 'lobby-library-story-advance');
        advanceButton.type = 'button';
        advanceButton.setAttribute('aria-label', '繼續閱讀');
        const advance = paintPage(panel, text, flow, story.content, mark, reading);
        advanceButton.addEventListener('click', advance, { signal: reading });
        panel.dataset.storyState = 'ready';
        if (panel.ownerDocument.activeElement === panel) focusForKeyboard(advanceButton);
      } catch {
        if (reading.aborted) return;
        panel.dataset.storyState = 'unavailable';
        const error = add(panel, 'p', 'error');
        error.setAttribute('role', 'status');
        error.textContent = '暫時無法讀取故事。';
        focusForKeyboard(exit);
      }
    })();
  }

  return { open };
}
