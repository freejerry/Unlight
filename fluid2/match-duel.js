import { renderLobbyAvatar } from './lobby-avatar.js';
import { mountMatchBattleOpening, prepareOpeningArtwork, prepareQuestBattleStage } from './quest-battle-entry.js';
import { loadExperienceTable } from './avatar-layer.js';

async function readOpeningData(path, signal) {
  const response = await fetch(path, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`Match opening data returned HTTP ${response.status}`);
  return response.json();
}

export async function prepareMatchOpening(duel, { document, session, sourceAvatar, signal, onBattleFinish, onBattleSound, onAlert, returnFromBattle, loading }) {
  const { room, role, opening, play, avatarBefore } = duel;
  const { stage, playerCardIds, opponentCardIds, deckSize, distance, multi, opponentName } = opening;
  const ids = [...new Set([...playerCardIds, ...opponentCardIds].filter(id => id > 0))];
  const audience = role === 'audience';
  // A spectator watches the host as its player A against the guest.
  const opponentAvatarId = room.players[role === 'guest' ? 0 : 1].id;
  const opponentAvatar = document.createElement('canvas');
  const readSignal = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const renderParticipant = (canvas, avatarId) => session.readMatchRoomAvatar(avatarId, { signal: readSignal })
    .then(profile => renderLobbyAvatar(canvas, profile.equippedPartIds, { signal: readSignal, fadeOnly: true }));
  // Opening#initializeAvatarClip loads the host on the right and the guest on the left for a spectator.
  const hostAvatar = audience ? document.createElement('canvas') : null;
  const experienceTable = avatarBefore && loadExperienceTable(signal);
  async function readRewardLevel({ totalExp }) {
    const table = await experienceTable;
    if (!table || avatarBefore.level >= table.levelMax || !Number.isSafeInteger(totalExp) || totalExp < 0) return null;
    const nextExp = table.thresholds?.[avatarBefore.level];
    const exp = avatarBefore.exp + totalExp;
    if (!Number.isSafeInteger(nextExp) || nextExp <= 0 || !Number.isSafeInteger(exp) || exp < nextExp) return null;
    // ResultAvatarLevelUpImage displays the first crossed level when an award crosses several thresholds.
    const level = avatarBefore.level + 1;
    return { level, apAdded: table.apBonusLevels?.includes(level) ?? level === 2 };
  }
  async function loadCards(ids, { signal: cardSignal = signal } = {}) {
    const query = new URLSearchParams({ ids: ids.join(',') });
    const { cards } = await readOpeningData(`/api/deck-character-catalog?${query}`, cardSignal);
    return new Map(cards.filter(card => ids.includes(card.id)).map(card => [card.id, card]));
  }
  const [{ battle }, match, definitions] = await Promise.all([
    readOpeningData('/source-login/quest-art/sources.json', readSignal),
    readOpeningData('/source-login/match-art/index.json', readSignal),
    loadCards(ids, { signal: readSignal }),
    audience ? renderParticipant(opponentAvatar, opponentAvatarId).catch(() => {}) : renderParticipant(opponentAvatar, opponentAvatarId),
    audience && renderParticipant(hostAvatar, room.players[0].id).catch(() => {}),
  ]);
  const layers = battle.stages[stage]?.layers;
  if (!layers?.length || !match.gameOpening?.down?.frames?.length || !await prepareQuestBattleStage(layers)) {
    throw new Error('Original Match opening art is unavailable.');
  }
  if (definitions.size !== ids.length) throw new Error('Match opening card data is incomplete.');
  signal.throwIfAborted();
  const assets = { ...battle, opening: { ...battle.opening, down: match.gameOpening.down } };
  const encounter = {
    key: room.id, stage, playerCardIds, opponentCardIds, opponentName,
    // WatchServer#do_determine_session restates the damage taken before a spectator joined.
    playerDamage: opening.playerDamage ?? playerCardIds.map(() => 0),
    opponentDamage: opening.opponentDamage ?? opponentCardIds.map(() => 0),
    duel: { deckSize, distance, multi },
    // GameServer and WatchServer queue one Dialogue, which OpeningPop shows in the player's balloon.
    openingDialogues: { player: opening.startDialogue ?? '', foe: '', playerId: opening.startDialogueId ?? 0 },
  };
  // The loading overlay remains until the prepared duel stage is mounted.
  const prepared = await prepareOpeningArtwork(assets, Promise.resolve(definitions), signal, undefined, { progress: loading?.progress });
  signal.throwIfAborted();
  return view => {
    // GameView.loading shows the DuelTable's ResultScene, whose WindowItemListPanel.init sorts the items.
    session.sortAvatarItems?.();
    return mountMatchBattleOpening(view, {
      assets, layers, encounter, definitions, signal, matchPlay: play,
      sourceAvatar: audience ? opponentAvatar : sourceAvatar, opponentAvatar: audience ? hostAvatar : opponentAvatar,
      watch: audience ? { ownerName: room.players[0].name, leave: () => duel.leave() } : undefined,
      loadCards, onBattleFinish, onBattleSound, onAlert, returnFromBattle, readMatchReward: () => duel.reward, readRewardLevel,
      avatarName: session.initialData?.avatar?.name ?? '', prepared, loading,
    });
  };
}
