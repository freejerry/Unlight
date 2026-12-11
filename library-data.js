import { readFields } from './wire.js';

const CATALOG_FIELDS = ['characters', 'reborn', 'monsters', 'cards', 'stories'];
const MAX_STORY_WIRE_BYTES = 128 * 1024;
const MAX_STORY_CONTENT_BYTES = 128 * 1024;
const MAX_STORY_BYTES = MAX_STORY_CONTENT_BYTES + 4096;

export async function loadLibraryCatalog(signal) {
  const response = await fetch('/api/library-catalog', { redirect: 'error', signal });
  if (!response.ok) throw new Error('Library catalogue unavailable.');
  const catalog = await response.json();
  const entries = CATALOG_FIELDS.map(field => {
    if (!Array.isArray(catalog?.[field])) throw new Error('Invalid Library catalogue.');
    return [field, Object.freeze(catalog[field].map(Object.freeze))];
  });
  return Object.freeze(Object.fromEntries(entries));
}

export function availableLibraryStory(catalog, profile, storyId) {
  const collection = profile?.deckCollection;
  if (!Array.isArray(collection?.binder)) return null;
  const decks = profile.deckChoices?.length ? profile.deckChoices : [collection.deck];
  const story = catalog.stories.find(row => row.id === storyId);
  const target = catalog.cards.find(card => card.storyId === storyId);
  if (!story || !target) return null;

  const owned = new Set([...collection.binder, ...decks.flatMap(deck => deck?.cards ?? [])].map(card => card.cardId));
  if (owned.has(target.id)) return story;
  if (target.rarity < 5) return null;

  // An owned normal rare story opens lower rarities for the same character on the chronology tab.
  const datedStories = new Set(catalog.stories.filter(row => row.ageNo !== '').map(row => row.id));
  return catalog.cards.some(card => card.kind === 0 && card.characterId === target.characterId
    && card.rarity >= target.rarity && datedStories.has(card.storyId) && owned.has(card.id)) ? story : null;
}

export async function readLibraryStoryReply(reply, signal) {
  const compressed = reply.takeRest(MAX_STORY_WIRE_BYTES);
  const bytes = new Uint8Array(MAX_STORY_BYTES);
  const source = new ReadableStream({ start(controller) { controller.enqueue(compressed); controller.close(); } });
  const reader = source.pipeThrough(new DecompressionStream('deflate')).getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let length = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      try {
        if (length + value.length > bytes.length) throw new Error('Story is too large.');
        bytes.set(value, length);
        length += value.length;
      } finally {
        value.fill(0);
      }
    }
    signal.throwIfAborted();
    const fields = readFields(bytes.subarray(0, length));
    const id = fields.int();
    const bookType = fields.int();
    const title = fields.string(1024, true);
    const content = fields.string(MAX_STORY_CONTENT_BYTES, true);
    const image = fields.string(128, true);
    const ageNo = fields.string(128, true);
    const version = fields.int();
    fields.done();
    if (id < 1 || bookType < 0 || bookType > 2 || version < 0
      || (image !== '' && !/^[a-zA-Z0-9_-]+\.swf$/.test(image))) throw new Error('Invalid story data.');
    return Object.freeze({ id, bookType, title, content, image, ageNo, version });
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
    bytes.fill(0);
  }
}
