import { renderLobbyAvatar } from './lobby-avatar.js';
import { mountMatchBattleOpening, prepareQuestBattleStage } from './quest-battle-entry.js';

async function readOpeningData(path, signal) {
  const response = await fetch(path, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`Match opening data returned HTTP ${response.status}`);
  return response.json();
}

export async function prepareMatchOpening({ room, role, opening, play }, { document, session, sourceAvatar, signal }) {
  const { stage, playerCardIds, opponentCardIds, deckSize, distance, multi, opponentName } = opening;
  const ids = [...new Set([...playerCardIds, ...opponentCardIds].filter(id => id > 0))];
  const opponentAvatarId = room.players[role === 'host' ? 1 : 0].id;
  const opponentAvatar = document.createElement('canvas');
  const query = new URLSearchParams({ ids: ids.join(',') });
  const readSignal = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const [{ battle }, match, { cards }] = await Promise.all([
    readOpeningData('/source-login/quest-art/sources.json', readSignal),
    readOpeningData('/source-login/match-art/index.json', readSignal),
    readOpeningData(`/api/deck-character-catalog?${query}`, readSignal),
    session.readMatchRoomAvatar(opponentAvatarId, { signal: readSignal }).then(profile =>
      renderLobbyAvatar(opponentAvatar, profile.equippedPartIds, { signal: readSignal, fadeOnly: true })),
  ]);
  const layers = battle.stages[stage]?.layers;
  if (!layers?.length || !match.gameOpening?.down?.frames?.length || !await prepareQuestBattleStage(layers)) {
    throw new Error('Original Match opening art is unavailable.');
  }
  const definitions = new Map(cards.filter(card => ids.includes(card.id)).map(card => [card.id, card]));
  if (definitions.size !== ids.length) throw new Error('Match opening card data is incomplete.');
  signal.throwIfAborted();
  const assets = { ...battle, opening: { ...battle.opening, down: match.gameOpening.down } };
  const encounter = {
    key: room.id, stage, playerCardIds, opponentCardIds, opponentName,
    playerDamage: playerCardIds.map(() => 0), opponentDamage: opponentCardIds.map(() => 0),
    duel: { deckSize, distance, multi },
  };
  return view => mountMatchBattleOpening(view, {
    assets, layers, encounter, definitions, sourceAvatar, opponentAvatar, signal, matchPlay: play,
  });
}
