import { mountRaidBattleEntry, prepareOpeningArtwork, prepareQuestBattleStage } from './quest-battle-entry.js';
import { loadExperienceTable } from './avatar-layer.js';

async function readOpeningData(path, signal) {
  const response = await fetch(path, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`Raid opening data returned HTTP ${response.status}`);
  return response.json();
}

// sc_one_to_one_duel_finish from RaidController#duel_finish_handler never offers the bonus game.
const SETTLED_REWARD = Object.freeze({
  snapshot: Object.freeze({ phase: 'claimed', round: 0, rank: null, choices: Object.freeze([]), baseDice: null, rolledDice: null,
    decision: null, award: null, claim: null, items: Object.freeze([]), itemUse: null, itemBaseDiceReceived: false,
    canUseItem: false, canNext: false, canTake: false, canGuess: false }),
  subscribe: () => () => {},
});

/** RaidView.loading: the stage, cards and stands of the boss duel a verified sc_determine_session opened. */
export async function prepareRaidOpening(duel, {
  raidView, sourceAvatar, signal, onBattleFinish, onBattleSound, returnFromBattle, raidHud, session, loading,
}) {
  const { opening, play, avatarBefore } = duel;
  const { stage, playerCardIds, opponentCardIds, deckSize, distance, opponentName } = opening;
  const ids = [...new Set([...playerCardIds, ...opponentCardIds].filter(id => id > 0))];
  const readSignal = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const experienceTable = avatarBefore && loadExperienceTable(signal);
  async function readRewardLevel({ totalExp }) {
    const table = await experienceTable;
    if (!table || avatarBefore.level >= table.levelMax || !Number.isSafeInteger(totalExp) || totalExp < 0) return null;
    const nextExp = table.thresholds?.[avatarBefore.level];
    const exp = avatarBefore.exp + totalExp;
    if (!Number.isSafeInteger(nextExp) || nextExp <= 0 || !Number.isSafeInteger(exp) || exp < nextExp) return null;
    const level = avatarBefore.level + 1;
    return { level, apAdded: table.apBonusLevels?.includes(level) ?? level === 2 };
  }
  async function loadCards(cardIds, { signal: cardSignal = signal } = {}) {
    const query = new URLSearchParams({ ids: cardIds.join(',') });
    const { cards } = await readOpeningData(`/api/deck-character-catalog?${query}`, cardSignal);
    return new Map(cards.filter(card => cardIds.includes(card.id)).map(card => [card.id, card]));
  }
  const [{ battle }, definitions] = await Promise.all([
    readOpeningData('/source-login/quest-art/sources.json', readSignal),
    loadCards(ids, { signal: readSignal }),
  ]);
  const layers = battle.stages[stage]?.layers;
  if (!layers?.length || !await prepareQuestBattleStage(layers)) throw new Error('Original Raid stage art is unavailable.');
  if (definitions.size !== ids.length) throw new Error('Raid opening card data is incomplete.');
  signal.throwIfAborted();
  const encounter = {
    key: opening.roomId, stage, playerCardIds, opponentCardIds, opponentName,
    playerDamage: opening.playerDamage, opponentDamage: opening.opponentDamage,
    duel: { deckSize, distance, multi: opening.rule === 1 },
    // RaidServer queues the one start dialogue, which RaidController sends empty.
    openingDialogues: { player: opening.startDialogue ?? '', foe: '' },
  };
  // Keep the loading overlay in place until the prepared duel stage is mounted.
  const prepared = await prepareOpeningArtwork(battle, Promise.resolve(definitions), signal, undefined, { raid: true, progress: loading?.progress });
  signal.throwIfAborted();
  return view => {
    // RaidView.loading shows the DuelTable's ResultScene, whose WindowItemListPanel.init sorts the items.
    session?.sortAvatarItems?.();
    return mountRaidBattleEntry(view, raidView, {
      assets: battle, layers, encounter, definitions, signal, matchPlay: play, sourceAvatar,
      loadCards, onBattleFinish, onBattleSound, returnFromBattle, readMatchReward: () => SETTLED_REWARD, readRewardLevel, raidHud, prepared, loading,
    });
  };
}
