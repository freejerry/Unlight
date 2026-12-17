// DialogueTextField: the embedded minchoB at 18 px, shown by TransitionTextField's burn, one character a frame.
// QuestView, GameView and RaidView run the stage at 24 × Unlight.SPEED frames a second, and SleepThread waits
// its milliseconds / SPEED.
export const SPEED = 1.7;
export const DIALOGUE_FRAME_MS = 1000 / (24 * SPEED);

const wait = (ms, signal) => new Promise(resolve => {
  if (signal.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** Dialogue#keywordReplace: the player's avatar name stands in for ${avatar_name}. */
export function replaceAvatarName(text, avatarName) {
  const value = String(text ?? '');
  return value.length && avatarName ? value.replace(/\$\{avatar_name\}/gi, avatarName) : value;
}

/** A paragraph styled as a DialogueTextField; `className` places it. */
export function createDialogueText(parent, className) {
  const text = parent.ownerDocument.createElement('p');
  text.className = `dialogue-text ${className}`;
  text.setAttribute('aria-live', 'polite');
  parent.append(text);
  return text;
}

/**
 * TransitionThread: the characters come in one a frame, the newest blurred until the next arrives. The text keeps
 * its full layout from the start, so a line never re-wraps as it grows. Resolves once every character is sharp.
 */
export async function burnDialogue(text, value, signal) {
  const glyphs = Array.from(value);
  const add = className => {
    const span = text.ownerDocument.createElement('span');
    if (className) span.className = className;
    text.append(span);
    return span;
  };
  text.replaceChildren();
  const shown = add();
  const glowing = add('dialogue-glyph');
  const rest = add('dialogue-unread');
  rest.textContent = value;
  for (let count = 0; count < glyphs.length && !signal.aborted; count += 1) {
    shown.textContent = glyphs.slice(0, count).join('');
    glowing.textContent = glyphs[count];
    rest.textContent = glyphs.slice(count + 1).join('');
    await wait(DIALOGUE_FRAME_MS, signal);
  }
  shown.textContent = value;
  glowing.textContent = rest.textContent = '';
}
