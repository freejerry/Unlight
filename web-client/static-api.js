// The /api catalogues of tools/legacy-web/serve.py for a static build. build_static.py writes each master table
// that a handler reads to <base>static-api/*.json; this module answers the same queries from those files, with the
// handler's validation and response body, so a page on a static host reads exactly what serve.py would send.
import { deploySettings } from './deploy.js';

const MAX_QUEST_IDS = 127;
const MAX_ACTION_CARD_IDS = 64;
const MAX_QUEST_CHARACTER_CARD_IDS = 6;
const MAX_QUEST_FEAT_IDS = 8;
const MAX_QUEST_PASSIVE_IDS = 8;
const MAX_DECK_CHARACTER_CARD_IDS = 64;
const CARD_FIELDS = ['name', 'abName', 'kind', 'level', 'slot', 'ap', 'dp'];

class HttpError extends Error {
  constructor(status, text) {
    super(text);
    this.status = status;
  }
}

const badRequest = text => new HttpError(400, text);
const unavailable = text => new HttpError(503, text);

// str.isascii() and str.isdecimal() with at most ten digits.
const decimal = value => /^[0-9]{1,10}$/.test(value);
const positive = value => decimal(value) && Number(value) > 0 && Number(value) <= 2 ** 31 - 1;
const unique = values => [...new Set(values.map(Number))];

/** The catalogue handlers, keyed by path below /api/. `table(name)` resolves to a static-api JSON file. */
export const handlers = {
  async services(_query, table) {
    return table('services');
  },

  async assets(_query, table) {
    return table('assets');
  },

  async 'match-channel-config'(_query, table) {
    const config = await table('match-channel-config');
    if (config === null) throw new HttpError(404, '404: Not Found');
    return config;
  },

  async 'quest-catalog'(query, table) {
    const values = query.getAll('id');
    const mapValues = query.getAll('map');
    const requested = [...values, ...mapValues];
    if (!requested.length || values.length > MAX_QUEST_IDS || mapValues.length > 1 || requested.some(value => !decimal(value))) {
      throw badRequest('Pass positive quest IDs or one map ID.');
    }
    if (requested.some(value => !positive(value))) throw badRequest('Pass positive quest IDs or one map ID.');
    const { quests, maps } = await table('quests');
    const area = mapValues.length ? maps[Number(mapValues[0])] ?? null : null;
    return { quests: unique(values).filter(id => id in quests).map(id => quests[id]), map: area };
  },

  async 'raid-profound-catalog'(query, table) {
    const values = query.getAll('id');
    if (values.length < 1 || values.length > MAX_QUEST_IDS || values.some(value => !positive(value))) {
      throw badRequest('Pass positive Profound data IDs.');
    }
    const profounds = await table('raid-profounds');
    return { profounds: unique(values).filter(id => id in profounds).map(id => profounds[id]) };
  },

  async 'raid-reward-catalog'(query, table) {
    const levels = query.getAll('level');
    const items = query.getAll('item');
    if (levels.length > 1 || items.length > MAX_QUEST_IDS || levels.some(value => !decimal(value))
      || items.some(value => !/^[1-4]_[0-9]{1,10}_[0-2]$/.test(value))) {
      throw badRequest('Pass one treasure level and TYPE_ID_SLOTTYPE items.');
    }
    const rewards = await table('raid-rewards');
    if (rewards === null) throw unavailable('Raid reward data is unavailable.');
    const [characterHp, deckCharacters] = await Promise.all([table('character-hp'), table('deck-characters')]);
    const names = {};
    const cards = {};
    for (const value of new Set(items)) {
      const [kind, itemId, slotType] = value.split('_').map(Number);
      const name = rewardName(rewards.names, kind, itemId, slotType);
      if (name !== null) names[value] = name;
      if (kind === 1 && itemId in characterHp && itemId in (deckCharacters ?? {})) {
        cards[value] = { id: itemId, hp: characterHp[itemId], ...pick(deckCharacters[itemId], CARD_FIELDS) };
      } else if (kind === 2 && (slotType === 0 || slotType === 2)) {
        const catalogue = await table(slotType === 0 ? 'weapon-cards' : 'event-cards');
        if (catalogue === null) throw unavailable('Raid reward data is unavailable.');
        const card = catalogue[itemId];
        if (card) cards[value] = { ...card, kind: slotType };
      }
    }
    const bonus = levels.length ? rewards.bonus[Number(levels[0])] ?? { found: [], rank: [] } : null;
    return { names, cards, bonus };
  },

  async 'action-card-catalog'(query, table) {
    const values = query.getAll('id');
    if (values.length < 1 || values.length > MAX_ACTION_CARD_IDS || values.some(value => !positive(value))) {
      throw badRequest('Pass positive action card IDs.');
    }
    const cards = await table('action-cards');
    return { cards: unique(values).filter(id => id in cards).map(id => cards[id]) };
  },

  async 'quest-character-cards'(query, table) {
    const values = idList(query, 'ids', MAX_QUEST_CHARACTER_CARD_IDS,
      'Pass one comma-separated list of character card IDs.', 'Pass up to six positive character card IDs.');
    const [characterHp, deckCharacters] = await Promise.all([table('character-hp'), table('deck-characters')]);
    const definitions = deckCharacters ?? {};
    const cards = [];
    for (const id of unique(values)) {
      if (!(id in characterHp)) continue;
      const card = { id, hp: characterHp[id] };
      if (definitions[id]) Object.assign(card, pick(definitions[id], CARD_FIELDS));
      cards.push(card);
    }
    return { cards };
  },

  async 'quest-feat-catalog'(query, table) {
    const values = idList(query, 'ids', MAX_QUEST_FEAT_IDS,
      'Pass one comma-separated list of feat IDs.', 'Pass up to eight positive feat IDs.');
    const feats = await table('quest-feats');
    if (feats === null) throw unavailable('Quest feat metadata is unavailable.');
    return { feats: unique(values).filter(id => id in feats).map(id => feats[id]) };
  },

  async 'quest-passive-catalog'(query, table) {
    const values = idList(query, 'ids', MAX_QUEST_PASSIVE_IDS,
      'Pass one comma-separated list of passive IDs.', 'Pass up to eight positive passive IDs.');
    const passives = await table('quest-passives');
    if (passives === null) throw unavailable('Quest passive metadata is unavailable.');
    return { passives: unique(values).filter(id => id in passives).map(id => passives[id]) };
  },

  async 'avatar-starter-catalog'(_query, table) {
    const starters = await table('avatar-starters');
    if (starters === null) throw unavailable('Avatar starter metadata is unavailable.');
    return starters;
  },

  async 'deck-character-catalog'(query, table) {
    const groups = ['ids', 'eventIds', 'weaponIds'].map(name => query.getAll(name));
    if (!groups.some(group => group.length) || groups.some(group => group.length > 1)) {
      throw badRequest('Pass character, event or weapon card IDs.');
    }
    const [ids, eventIds, weaponIds] = groups.map(group => {
      if (!group.length) return [];
      const values = group[0].split(',');
      // str.split(",", 64) leaves any further commas in the 65th value, which fails the same check.
      if (values.length > MAX_DECK_CHARACTER_CARD_IDS || values.some(value => !positive(value))) {
        throw badRequest('Pass up to 64 positive IDs per list.');
      }
      return unique(values);
    });
    const deckCharacters = await table('deck-characters');
    if (ids.length && deckCharacters === null) throw unavailable('Deck character metadata is unavailable.');
    const result = { cards: ids.filter(id => id in deckCharacters).map(id => deckCharacters[id]) };
    for (const [key, requested, name] of [['events', eventIds, 'event-cards'], ['weapons', weaponIds, 'weapon-cards']]) {
      if (!requested.length) continue;
      const slotCards = await table(name);
      if (slotCards === null) throw unavailable('Deck slot card metadata is unavailable.');
      result[key] = requested.filter(id => id in slotCards).map(id => slotCards[id]);
    }
    return result;
  },

  async 'deck-character-names'(_query, table) {
    const names = await table('deck-character-names');
    if (names === null) throw unavailable('Character names are unavailable.');
    return names;
  },

  async 'library-catalog'(_query, table) {
    const catalog = await table('library-catalog');
    if (catalog === null) throw unavailable('Library metadata is unavailable.');
    return catalog;
  },
};

function idList(query, name, maximum, missing, invalid) {
  const groups = query.getAll(name);
  if (groups.length !== 1) throw badRequest(missing);
  const values = groups[0].split(',');
  if (values.length > maximum || values.some(value => !positive(value))) throw badRequest(invalid);
  return values;
}

function pick(source, fields) {
  return Object.fromEntries(fields.map(field => [field, source[field]]));
}

/** native_raid_reward_name: TG_CHARA_CARD 1, TG_SLOT_CARD 2 (SCT_WEAPON 0, SCT_EVENT 2), TG_AVATAR_ITEM 3, TG_AVATAR_PART 4. */
function rewardName(names, kind, itemId, slotType) {
  const table = { 1: names.cards, 2: { 0: names.weapons, 2: names.events }[slotType], 3: names.items, 4: names.parts }[kind];
  return table?.[itemId] ?? null;
}

/** Answers one /api request path and query string as serve.py would: `{ status, body }`, body JSON or text. */
export async function answer(path, search, table) {
  const handler = Object.hasOwn(handlers, path) ? handlers[path] : null;
  try {
    if (!handler) throw new HttpError(404, '404: Not Found');
    return { status: 200, body: await handler(new URLSearchParams(search), table) };
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return { status: error.status, body: error.message };
  }
}

/** Reads static-api tables relative to `root` with the given fetch, once each. */
export function tableReader(root, read = fetch) {
  const tables = new Map();
  return name => {
    if (!tables.has(name)) {
      const reading = read(new URL(`${name}.json`, root)).then(response => {
        if (!response.ok) throw new Error(`Static catalogue ${name} unavailable.`);
        return response.json();
      });
      reading.catch(() => tables.delete(name));
      tables.set(name, reading);
    }
    return tables.get(name);
  };
}

/** Serves same-origin GET requests for static catalogues. Writes go to the live API. */
export function installStaticApi(settings = deploySettings) {
  const base = settings.base ?? '/';
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const table = tableReader(new URL(`${base}static-api/`, location.href), nativeFetch);
  const prefix = `${base}api/`;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : null;
    const method = init?.method ?? request?.method ?? 'GET';
    const url = new URL(request?.url ?? String(input), location.href);
    if (method.toUpperCase() !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(prefix)) {
      return nativeFetch(input, init);
    }
    const signal = init?.signal ?? request?.signal;
    signal?.throwIfAborted();
    if (settings.routeProbe) {
      // Test builds only (build_static.py --test-route-probe): send the request first, so a checker that holds or
      // fails /api requests still can; preview_static.py lets an untouched one through with X-Static-Api: pass.
      const probe = await nativeFetch(input, { ...init, headers: { 'X-Static-Api-Probe': '1' } });
      if (probe.headers.get('X-Static-Api') !== 'pass') return probe;
    }
    const { status, body } = await answer(url.pathname.slice(prefix.length), url.search, table);
    signal?.throwIfAborted();
    const json = typeof body !== 'string';
    return new Response(json ? JSON.stringify(body) : body, {
      status, headers: { 'Content-Type': json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8' },
    });
  };
}

if (deploySettings.staticApi && globalThis.location) installStaticApi();
