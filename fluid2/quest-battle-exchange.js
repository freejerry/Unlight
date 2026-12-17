import { BATTLE_CARD_ART } from './battle-card.js';
import { playQuestBattleEffect } from './bgm.js';
import { sweepQuestTableCards } from './quest-battle-move.js';
import { bounceOut, questDiceEye } from './quest-dice-roll.js';
import { BATTLE_FPS, SPEED, waitStageFrames } from './stage-clock.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// StandCharaImage uses independent sine opacity and Bounce.easeInOut scale tweens.
const damageOpacityEase = `linear(${Array.from({ length: 33 }, (_, i) =>
  (1 - Math.cos(i * Math.PI / 64)).toFixed(6)).join(', ')})`;
// 88 intervals place the boundaries of the original piecewise bounce on stops.
const damageScaleEase = `linear(${Array.from({ length: 89 }, (_, i) => {
  const half = i / 44 - 1;
  return ((1 + Math.sign(half) * bounceOut(Math.abs(half))) / 2).toFixed(6);
}).join(', ')})`;

function append(parent, tag, id, className) {
  const node = document.createElement(tag);
  if (id) node.id = id;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

// DropTable.setAttackPhase: every range lights against a hidden foe, or while hidden with no true distance known;
// otherwise Duel.attakType reads the true distance of a hidden player, else the shown one.
function attackTable({ playerInFog, opponentInFog, truthDistance }, distance) {
  if (opponentInFog || (playerInFog && !Number(truthDistance))) return 'atk_all';
  return (playerInFog ? Number(truthDistance) : distance) === 1 ? 'atk' : 'atk_l';
}

function presentation(exchange, distance, fog = {}) {
  const { phase, playerAttacks, attackCards, defenceCards, cards, defenceStartedAt, attackStartedAt, phaseBanner } = exchange;
  const second = exchange.index === 2;
  // In the turn a spectator joined, the core states the PhaseArea bar itself (it follows the restated initiative).
  const banner = normal => phaseBanner ?? normal;
  if (playerAttacks === null) return null;
  if (cards || exchange.dice || exchange.duelFinish || ['complete', 'terminal', 'uncertain'].includes(phase)) return { role: 'result' };
  if (defenceCards) return null;
  if (phase === 'attack' || (phase === 'committing' && playerAttacks)) {
    return { role: 'attack', banner: banner(second ? 'def_b' : 'atk_a'), table: attackTable(fog, distance),
      timer: !attackCards, side: 'player' };
  }
  if (phase === 'defense' || (phase === 'committing' && !playerAttacks)) {
    return { role: 'defense', banner: banner(second ? 'atk_b' : 'def_a'), table: 'def', timer: !defenceCards, side: 'player' };
  }
  if (Number.isFinite(defenceStartedAt) && playerAttacks) {
    return { role: 'waiting', ...(phaseBanner ? { banner: phaseBanner } : {}), table: 'wait_atk', timer: !defenceCards, side: 'opponent' };
  }
  if (Number.isFinite(attackStartedAt) && !playerAttacks) {
    return { role: 'waiting', banner: banner(second ? 'atk_b' : 'def_a'), table: 'wait_def', timer: !attackCards, side: 'opponent' };
  }
  return null;
}

/** StandCharaImage.playHitEffect: the hit sound, the damage number with its label, and the stand's hit and blood effects. */
export function createQuestDamageEffect(battle, root, { art, sprite, place, animate, wait, playHit }) {
  let damageLabel;
  void art.then(value => { damageLabel = value?.damage?.label; }, () => {});

  function mountDamageCaption(hit, x) {
    const number = append(root, 'span', undefined, 'quest-battle-damage-number');
    const parts = [number];
    number.setAttribute('aria-hidden', 'true');
    number.textContent = String(hit.damage);
    place(number, x - 240, 139, 250, 120);
    if (damageLabel) {
      const marker = sprite(root, { ...damageLabel, x: x + 23, y: 216 }, BATTLE_CARD_ART);
      if (marker) parts.push(marker);
    }
    return parts;
  }

  async function animateDamageCaption(parts, hitSignal, startedAt) {
    try {
      await Promise.all(parts.flatMap(node => [
        animate(node, [{ opacity: 0 }, { opacity: 1 }], 200, hitSignal, 300, damageOpacityEase, startedAt),
        animate(node, [{ scale: 4 }, { scale: 1 }], 250, hitSignal, 300, damageScaleEase, startedAt),
      ]));
      await wait(2200, hitSignal);
      if (hitSignal.aborted) return;
      await Promise.all(parts.map(node =>
        animate(node, [{ opacity: 1 }, { opacity: 0 }], 220, hitSignal, 0, damageOpacityEase)));
    } finally {
      for (const part of parts) part.remove();
    }
  }

  function showDamage(hit, distance, hitSignal) {
    if (!hitSignal || hitSignal.aborted) return;
    playQuestBattleEffect(distance === 1 ? 'slash' : 'bullet', hitSignal);
    if (reduced()) return;
    // Flash starts the caption and shake in parallel. Use the same document timeline origin for both.
    const startedAt = performance.now();
    const x = (hit.player ? [288, 184, 80, 184] : [472, 576, 680, 576])[distance - 1];
    const captionParts = Number.isFinite(x) ? mountDamageCaption(hit, x) : [];
    if (captionParts.length) void animateDamageCaption(captionParts, hitSignal, startedAt).catch(() => {});
    if (playHit) void Promise.resolve().then(() => !hitSignal.aborted
      && playHit({ hit, distance, battle, signal: hitSignal, captionParts, startedAt })).catch(() => {});
  }

  return showDamage;
}

export function createQuestBattleExchange(battle, {
  signal, isCurrent, assets, status, hands, move, combatControls, showTable, hideDropTable, showPhase, cutIn, startTimer, updateHp,
  initialHp, revealCards, revealOpponentCards, revealWatchDropCards, drawOpponent, layer, sprite, place, animate, wait, loadDiceArt, playDiceRoll, playFeats,
  playHit, playHeal, presentBonus, getEffectSignal, playAttackPose, cardPlacement, playTransform, playTransformCinematic, onSettled,
  presentBuff, onDamage, playResolutionDeal, matchPlay = false, fadeResultTimer = false, holdOpeningInput = false,
}) {
  const root = layer(battle, 'quest-battle-exchange', 26, 'quest-battle-exchange');
  const points = layer(root, 'quest-battle-combat-points', 0, 'quest-battle-combat-points');
  const rollArt = loadDiceArt().catch(() => null);
  const showDamage = createQuestDamageEffect(battle, root, { art: rollArt, sprite, place, animate, wait, playHit });
  let receipt;
  let shown;
  let tableAwaitingExit = false;
  const queuedDeals = new Set();
  let stopTimer;
  let inputEntrance;
  // The foe's drop phase: GameView runs one server command per loop and joins its view threads first, so the foe's
  // card adds (SC entrant battle card add) wait for the phase start's PhaseTimer OnBattleThread and DropTable
  // threads. Counts that arrive earlier are held here and drawn once that entrance has finished.
  let foeEntrance;
  let heldOpponentCount;
  let holdingOpponentCount = false;
  let clearCutIn;
  let cutInExit;
  let seenReveal = false;
  let revealTask = Promise.resolve();
  let phaseReveal;
  let opponentDisclosed = false;
  let latestState;
  const phaseCloses = new Set();
  let tableCloseTask;
  let rolled = false;
  let extraRolls = 0;
  let lastFeatSequence = 0;
  let healthEventCount = 0;
  let earlyHp = [];
  let earlyLines = [];
  const afterDefenceLines = [];
  let interrupted = false;
  let holdingFeatResult = false;
  let presentationTail = Promise.resolve();
  let transformedActor;
  let pointsKey;
  let resultFinished;
  let visible = true;
  const health = { ...initialHp };

  function live() { return visible && !signal.aborted && isCurrent(); }

  function summary(exchange) {
    if (!receipt) {
      receipt = append(root, 'section', 'quest-battle-exchange-result', 'sr-only');
      receipt.setAttribute('aria-label', '攻防結果');
    }
    receipt.dataset.playerAttacks = String(exchange.playerAttacks);
    receipt.dataset.turn = String(exchange.turn);
    receipt.dataset.exchangeIndex = String(exchange.index);
    return receipt;
  }

  function paintPoints(state, visible) {
    const layout = assets?.points;
    const { player, opponent } = state.points ?? {};
    const key = visible ? `${player}:${opponent}` : '';
    if (pointsKey === key) return;
    pointsKey = key;
    points.replaceChildren();
    if (!layout || !visible) return;
    for (const [side, value, center] of [['player', player, layout.playerX], ['opponent', opponent, layout.foeX]]) {
      if (!Number.isInteger(value) || value < 0 || value > 9999) continue;
      const strip = append(points, 'div', `quest-battle-${side}-points`, 'quest-battle-point-line');
      strip.dataset.value = String(value);
      strip.setAttribute('aria-label', `${side === 'player' ? '我方' : '對手'}點數 ${value}`);
      const digits = String(value);
      const spacing = layout.digitWidth;
      const extra = Math.max(0, digits.length - 2) * spacing / 2;
      const left = center - digits.length * spacing / 2 + (side === 'player' ? -extra : extra);
      [...digits].forEach((digit, index) => {
        const glyph = layout.digits[Number(digit)];
        if (glyph) sprite(strip, { ...glyph, x: glyph.x + left + index * spacing, y: glyph.y + layout.y });
      });
    }
  }

  function openFoeEntrance(entrance = foeEntrance) {
    if (!entrance || entrance.open) return;
    entrance.open = true;
    entrance.resolve();
    if (entrance !== foeEntrance || !holdingOpponentCount) return;
    holdingOpponentCount = false;
    if (live()) drawOpponent(heldOpponentCount);
  }

  // The foe's drop stage of this exchange has begun (SC attack/defence phase start) but its entrance has not finished.
  function holdsFoeDrops(exchange) {
    if (interrupted || foeEntrance?.open) return false;
    if (exchange.playerAttacks === true) return Number.isFinite(exchange.defenceStartedAt);
    if (exchange.playerAttacks === false) return Number.isFinite(exchange.attackStartedAt);
    return false;
  }

  // The foe's drop phase as it looked before its finish: shown when the finish arrives before that phase was drawn.
  function foeDropPhase(exchange) {
    return { ...exchange, phase: 'waiting', phaseBanner: undefined, cards: undefined, dice: undefined, duelFinish: undefined,
      ...(exchange.playerAttacks ? { defenceCards: undefined } : { attackCards: undefined }) };
  }

  function showOpponentCount(exchange, count) {
    if (count !== undefined && holdsFoeDrops(exchange)) {
      heldOpponentCount = count;
      holdingOpponentCount = true;
      return;
    }
    holdingOpponentCount = false;
    drawOpponent(count);
  }

  signal?.addEventListener('abort', () => openFoeEntrance(), { once: true });

  function paintRole(exchange, distance) {
    const next = presentation(exchange, distance, battle.dataset);
    if (next?.role !== 'waiting' || interrupted) openFoeEntrance();
    if (!next) {
      if (shown && (exchange.attackCards || exchange.defenceCards)) {
        inputEntrance = undefined;
        stopTimer?.freeze?.();
        shown.timer = false;
        combatControls.hidden = true;
        move.setCombatRole(undefined);
      }
      return;
    }
    const ownDrop = ['attack', 'defense'].includes(next.role);
    const activeInput = ownDrop && exchange.inputAvailable !== false;
    if (revealOpponentCards && (ownDrop ? exchange.submitted : exchange.opponentSubmitted)) next.timer = false;
    const roleChanged = next.role !== shown?.role;
    if (roleChanged || !next.timer || interrupted) inputEntrance = undefined;
    const entrance = holdOpeningInput && ownDrop && roleChanged && next.timer && !interrupted ? {} : undefined;
    if (entrance) inputEntrance = entrance;
    let foeReady;
    if (next.role === 'waiting' && roleChanged && !interrupted) {
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      const gate = { open: false, promise, resolve };
      foeEntrance = gate;
      foeReady = () => {
        const open = () => openFoeEntrance(gate);
        if (gate.table) void gate.table.then(open, open);
        else open();
      };
    }
    battle.dataset.combatRole = next.role;
    const label = { attack: '攻擊階段', defense: '防禦階段', waiting: '等待對手', result: '結算攻防' }[next.role];
    if (exchange.phase === 'uncertain') {
      status.value = '無法確認攻防操作。';
      status.className = 'quest-battle-status';
    } else if (shown?.role !== next.role) status.value = label;
    combatControls.hidden = !activeInput;
    move.setCombatRole(activeInput && !inputEntrance ? next.role : undefined);
    let tableEntrance;
    if (next.table !== shown?.table || (tableAwaitingExit && interrupted)) {
      tableAwaitingExit = Boolean(hideDropTable && !interrupted && next.role === 'result' && exchange.cards);
      tableEntrance = showTable(next.table ?? 'blank', tableAwaitingExit);
    }
    if (foeReady) foeEntrance.table = tableEntrance;
    if (next.banner !== undefined && next.banner !== shown?.banner) showPhase(next.banner, activeInput);
    if (next.side !== shown?.side) {
      cutInExit = clearCutIn?.();
      clearCutIn = next.side ? cutIn(next.side) : undefined;
    }
    if (fadeResultTimer && interrupted) {
      stopTimer?.();
      stopTimer = undefined;
    } else if (next.timer !== shown?.timer || next.role !== shown?.role) {
      const closingDrop = next.role !== 'result' && next.role === shown?.role && !next.timer;
      const sweepingTable = fadeResultTimer && next.role === 'result' && exchange.cards;
      if (closingDrop || sweepingTable) stopTimer?.freeze?.();
      else {
        stopTimer?.();
        // The preceding exchange's determine-points phase hid PhaseTimer before this exchange begins.
        const revealFromHidden = !shown && exchange.index === 2;
        const ready = entrance ? () => {
          // DuelTable joins the timer and status-table threads before it binds Done and enables the hand.
          const enable = () => {
            if (!live() || inputEntrance !== entrance) return;
            inputEntrance = undefined;
            const current = latestState?.exchange ?? exchange;
            if (interrupted || current.inputAvailable === false || current.submitted || current.phase !== next.role) return;
            move.setCombatRole(next.role);
          };
          if (tableEntrance) void tableEntrance.then(enable, enable);
          else enable();
        } : undefined;
        stopTimer = next.timer ? startTimer(activeInput ? move.onTimeout : undefined, revealFromHidden, ready ?? foeReady) : undefined;
        if (!next.timer) foeReady?.();
        foeReady = undefined;
      }
    }
    // A role repaint that starts no timer still lets the held foe cards through after the table entrance.
    foeReady?.();
    if (ownDrop && next.role !== shown?.role) playQuestBattleEffect('phase', signal);
    shown = next;
  }

  function showDiceReceipt(exchange) {
    const parent = summary(exchange);
    for (const [key, label, values] of [
      ['attack', '攻擊骰', exchange.dice.attackDice], ['defense', '防禦骰', exchange.dice.defenceDice],
    ]) {
      const group = append(parent, 'ol', `quest-battle-${key}-dice`, 'quest-battle-dice-record');
      group.setAttribute('aria-label', label);
      for (const value of values) {
        const die = append(group, 'li');
        die.dataset.value = String(value);
        die.dataset.eye = String(questDiceEye(value));
        die.textContent = die.dataset.eye;
      }
    }
  }

  async function drawResultSymbols(art, playerDice, foeDice, playerAttacks) {
    if (!art) return;
    const board = layer(root, 'quest-battle-dice-symbols', 2, 'quest-battle-dice-symbols');
    const markers = [];
    const rows = [];
    for (const [dice, own, attacker] of [[playerDice, true, playerAttacks], [foeDice, false, !playerAttacks]]) {
      const source = (attacker ? art.attack : art.defense)?.normal;
      if (!source?.file) continue;
      const positions = [];
      for (const [original, value] of dice.entries()) {
        const eye = questDiceEye(value);
        if (eye !== 1 && eye < 6) continue;
        const index = positions.length;
        const iniX = (own ? 270 : 680) - (original % 3) * 80;
        const iniY = 470 - Math.floor(original / 3) * 50;
        const x = 263 + (index % 5) * 60;
        const y = own ? 380 + Math.floor(index / 5) * 60 : 280 - Math.floor(index / 5) * 60;
        const marker = sprite(board, { ...source, x: x + source.x, y: y + source.y }, BATTLE_CARD_ART);
        marker.dataset.side = own ? 'player' : 'opponent';
        positions.push(marker);
        markers.push(animate(marker, [{ translate: `${iniX - x}px ${iniY - y}px` }, { translate: '0 0' }], 300, signal));
      }
      rows.push({ markers: positions, attacker, art: attacker ? art.attack : art.defense });
    }
    await Promise.all(markers);
    if (!live()) {
      board.remove();
      return;
    }
    const successes = dice => dice.filter(value => [1, 6, 7].includes(questDiceEye(value))).length;
    const pairs = Math.min(successes(playerDice), successes(foeDice));
    await Promise.all(rows.flatMap(row => row.markers.map(async (marker, index) => {
      const frames = index < pairs ? row.art.cancel : row.attacker ? row.art.hit : undefined;
      if (frames?.frames?.length) {
        const x = Number.parseFloat(marker.style.left) - row.art.normal.x;
        const y = Number.parseFloat(marker.style.top) - row.art.normal.y;
        if (!reduced()) await wait(index * 100, signal);
        const playFrames = async () => {
          for (const frame of frames.frames) {
            if (!live() || !marker.isConnected) return;
            if (frame?.file) {
              marker.src = `${BATTLE_CARD_ART}${frame.file}`;
              place(marker, x + frame.x, y + frame.y, frame.width, frame.height);
            }
            if (!reduced()) await waitStageFrames(BATTLE_FPS / frames.framesPerSecond, signal);
          }
        };
        // DiceResult's hit command starts an internal movie clip and returns. Only a paired crash blocks the hold.
        if (index < pairs) await playFrames();
        else void playFrames();
      } else if (index < pairs) await animate(marker, [{ opacity: 1 }, { opacity: 0, scale: 1.2 }], 500, signal, index * 100);
      if (index < pairs) marker.hidden = true;
    })));
    // DiceResult waits with SleepThread before fading unmatched results.
    if (!reduced() && successes(playerDice) !== successes(foeDice)) await wait(Math.trunc(500 / SPEED), signal);
    if (live()) await animate(board, [{ opacity: 1 }, { opacity: 0 }], 300, signal);
    board.remove();
  }

  async function sweepPlayedCards(reveal) {
    root.dataset.sweepState = 'moving';
    await sweepQuestTableCards(hands, reveal, { signal, isCurrent: live, animate, wait, audience: Boolean(revealWatchDropCards) });
    if (live()) root.dataset.sweepState = 'settled';
  }

  async function closeTableArtwork() {
    if (!tableAwaitingExit || !live() || interrupted) return;
    await hideDropTable();
    tableAwaitingExit = false;
  }

  async function closeBattlePoints() {
    if (!live() || !points.children.length) return;
    await animate(points, [{ opacity: 1 }, { opacity: 0 }], 200, signal);
    if (live()) points.replaceChildren();
  }

  async function showDice({ playerAttacks, attackDice, defenceDice }) {
    await tableCloseTask;
    if (!live() || !attackDice.length || !defenceDice.length) return;
    if (playAttackPose) {
      void Promise.resolve().then(() => live() && playAttackPose({ battle, playerAttacks, signal })).catch(() => false);
    }
    const playerDice = playerAttacks ? attackDice : defenceDice;
    const foeDice = playerAttacks ? defenceDice : attackDice;
    // DiceManager adds each roll to the top of the stage, above the character cards.
    const canvas = append(battle, 'canvas', 'quest-battle-dice-roll', 'quest-battle-dice-roll');
    canvas.setAttribute('aria-hidden', 'true');
    const removeRoll = () => canvas.remove();
    signal.addEventListener('abort', removeRoll, { once: true });
    try {
      try {
        await playDiceRoll(canvas, { playerDice, foeDice, playerAttacks }, { signal,
          onThrow: () => playQuestBattleEffect('dice', signal) });
      } catch { /* A missing visual renderer does not change the authoritative dice record. */ }
      // DuelTable pauses after both rolls. SleepThread scales its 500 ms before passing it to Thread.sleep(uint).
      if (!reduced() && live()) await wait(Math.trunc(500 / SPEED), signal);
      if (live()) await Promise.all([
        animate(canvas, [{ opacity: 1 }, { opacity: 0 }], 500, signal).then(removeRoll),
        rollArt.then(art => live() && drawResultSymbols(art?.diceResult, playerDice, foeDice, playerAttacks)),
      ]);
    } finally {
      signal.removeEventListener('abort', removeRoll);
      removeRoll();
    }
  }

  function addHealthReceipt(exchange, { kind, player, value, nonHostile }) {
    const parent = summary(exchange);
    const heal = kind === 'heal';
    const id = heal ? 'quest-battle-heal-events' : 'quest-battle-damage-events';
    let list = parent.querySelector(`#${id}`);
    if (!list) {
      list = append(parent, 'ol', id);
      list.setAttribute('aria-label', heal ? '回復紀錄' : '受傷紀錄');
    }
    const row = append(list, 'li');
    row.dataset.player = String(player);
    row.dataset[heal ? 'healing' : 'damage'] = String(value);
    if (!heal) row.dataset.nonHostile = String(nonHostile);
    row.textContent = `${player ? '我方' : '對手'} ${value}`;
  }

  function recordHealthEvents(exchange) {
    const updates = [];
    const events = exchange.healthEvents;
    for (; healthEventCount < events.length; healthEventCount += 1) {
      const event = events[healthEventCount];
      if (event.beforeCombat) continue; // The Move scene already presented this transformation.
      if (event.kind === 'damage' || event.kind === 'heal') addHealthReceipt(exchange, event);
      const placement = event.recoveryCardId && cardPlacement(event.recoveryCardId);
      updates.push({ event, placement, index: healthEventCount });
    }
    return updates;
  }

  async function showHp({ event, placement }, distance) {
    if (placement) await placement;
    if (!live() || interrupted) return;
    const { kind, player, value, nonHostile } = event;
    const side = player ? 'player' : 'opponent';
    // A status change keeps its place in the source order of this exchange.
    if (kind === 'buff') return presentBuff?.(event.buffSequence);
    // A duel bonus holds the queue while its notice plays, as BonusMessScene does in the view sequence.
    if (kind === 'bonus') return presentBonus?.(event.bonusSequence);
    if (kind === 'transform-cinematic') return playTransformCinematic(event);
    await transformedActor;
    if (!live() || interrupted) return;
    if (kind === 'transform') {
      const transform = await playTransform(event);
      if (transform) {
        health[side] = transform.hp;
        transformedActor = transform.ready;
      }
      return;
    }
    if (kind === 'absolute') {
      if (health[side] === value) return;
      health[side] = value;
    } else if (Number.isInteger(health[side])) {
      health[side] = kind === 'heal' ? health[side] + value : Math.max(0, health[side] - value);
    }
    // Resolve the stand after any preceding same-slot replacement in this exchange.
    const effectSignal = kind !== 'absolute' && value > 0 ? getEffectSignal(side) : null;
    const hit = kind === 'damage' && value > 0;
    if (hit) {
      void Promise.resolve().then(() => showDamage({ player, damage: value, nonHostile }, distance, effectSignal)).catch(() => {});
      // StandChara's DamageEvent handlers pick a line from both entrants' hit points after this damage.
      onDamage?.({ side, nonHostile, health: { ...health } });
    } else if (kind === 'heal' && playHeal && effectSignal) {
      void playHeal({ side, amount: value, battle, signal: effectSignal }).catch(() => false);
    }
    await updateHp({ ...health });
    // HP.as queues a SleepThread after the gauge and number, before the next view command.
    if (hit) await wait(Math.trunc(1000 / SPEED), signal);
  }

  function takeFeats(exchange, events) {
    const found = [];
    for (const feat of events ?? []) {
      if (feat.turn !== exchange.turn || feat.exchangeKey !== root.dataset.exchangeKey || feat.sequence <= lastFeatSequence) continue;
      lastFeatSequence = feat.sequence;
      found.push(feat);
    }
    return found;
  }

  function queuePresentation(exchange, feats, distance, deals = []) {
    const hpUpdates = recordHealthEvents(exchange);
    if (interrupted) {
      earlyHp = [];
      for (const line of earlyLines.splice(0)) line.play();
      return;
    }
    const steps = [];
    if (exchange.cards || exchange.boundary) steps.push(...earlyLines.splice(0));
    if (exchange.cards && playFeats && !matchPlay) {
      for (const feat of takeFeats(exchange, feats)) {
        steps.push({ order: feat.presentationOrder, play: () => playFeats(feat) });
      }
    }
    if (exchange.dice && !rolled) {
      rolled = true;
      showDiceReceipt(exchange);
      steps.push({ order: exchange.dice.presentationOrder, play: () => showDice(exchange.dice) });
    }
    if (playResolutionDeal && (exchange.cards || exchange.boundary)) {
      const key = exchange.key ?? `${exchange.turn}:${exchange.index}`;
      for (const deal of deals) {
        if (deal.exchangeKey !== key || deal.presentationOrder === undefined || queuedDeals.has(deal.sequence)) continue;
        queuedDeals.add(deal.sequence);
        steps.push({ order: deal.presentationOrder, play: () => playResolutionDeal(deal) });
      }
    }
    // A feat's extra roll (Entrant.dice_roll_event) is a whole roll of its own, on the feat owner's side.
    for (const dice of (exchange.extraDice ?? []).slice(extraRolls)) {
      extraRolls += 1;
      steps.push({ order: dice.presentationOrder, play: () => showDice(dice) });
    }
    // Direct damage can follow a feat whose receipt is still held until the final card reveal.
    // sc_duel_bonus_event precedes the SC110 of the feat that earned it, and that feat waits for the reveal here.
    const beforeReveal = hpUpdates.some(({ event }) => (event.kind === 'damage' && event.value > 0
      && (event.nonHostile || exchange.defenceCards)) || (event.kind === 'bonus' && playFeats && !matchPlay));
    if (!exchange.cards && !exchange.boundary && (earlyHp.length || beforeReveal)) earlyHp.push(...hpUpdates);
    else {
      for (const [index, hp] of [...earlyHp, ...hpUpdates].entries()) {
        const wasBuffered = index < earlyHp.length || (hp.event.kind === 'heal' && hp.event.beforeReveal);
        const afterTable = wasBuffered ? undefined : tableCloseTask;
        steps.push({
          // A pre-reveal damage receipt receives its ordinal in the finalized SC55 ledger.
          order: exchange.healthEvents[hp.index]?.presentationOrder,
          async play() {
            await afterTable;
            if (live() && !interrupted) await showHp(hp, distance);
          },
        });
      }
      earlyHp = [];
    }
    // QuestView drains each source command's visual sequence before shifting the next command.
    const order = step => step.order ?? Number.MAX_SAFE_INTEGER;
    if (steps.length && root.dataset.presentation === 'settled') root.dataset.presentation = 'settling';
    const reveal = revealTask;
    for (const step of steps.sort((left, right) => order(left) - order(right))) {
      presentationTail = presentationTail.then(async () => {
        await reveal;
        if (step.always || (live() && !interrupted)) await step.play();
      });
    }
  }

  // A pre-dice Creator change (SC112/SC111 between SC54 and SC55): QuestView runs the damage, the feats and the change
  // from their own commands, and Determine Battle Point's reveal and sweep only afterwards.
  function flushPreReveal(exchange, feats, distance) {
    if (!exchange.preRevealTransform || seenReveal || matchPlay || interrupted) return;
    const steps = [];
    if (playFeats) {
      for (const feat of takeFeats(exchange, feats)) {
        if (feat.presentationOrder !== undefined) steps.push({ order: feat.presentationOrder, play: () => playFeats(feat) });
      }
    }
    const events = exchange.healthEvents;
    const pending = earlyHp.splice(0);
    for (; healthEventCount < events.length && events[healthEventCount].beforeReveal; healthEventCount += 1) {
      const event = events[healthEventCount];
      if (event.beforeCombat) continue;
      if (event.kind === 'damage' || event.kind === 'heal') addHealthReceipt(exchange, event);
      const placement = event.recoveryCardId && cardPlacement(event.recoveryCardId);
      pending.push({ event, placement, index: healthEventCount });
    }
    for (const hp of pending) {
      steps.push({
        order: events[hp.index]?.presentationOrder,
        async play() { if (live() && !interrupted) await showHp(hp, distance); },
      });
    }
    if (!steps.length) return;
    if (root.dataset.presentation === 'settled') root.dataset.presentation = 'settling';
    const reveal = revealTask;
    const order = step => step.order ?? Number.MAX_SAFE_INTEGER;
    for (const step of steps.sort((left, right) => order(left) - order(right))) {
      presentationTail = presentationTail.then(async () => {
        await reveal;
        if (live() && !interrupted) await step.play();
      });
    }
    // The final reveal (SC55) queues behind these.
    const tail = presentationTail;
    revealTask = revealTask.then(() => tail);
  }

  async function whenPresented() {
    if (root.dataset.presentation !== 'settled') root.dataset.presentation = 'settling';
    let queued, table, reveal, exit;
    do {
      queued = presentationTail;
      table = tableCloseTask;
      reveal = revealTask;
      exit = cutInExit;
      await Promise.all([queued, table, reveal, exit]);
      await transformedActor;
    } while (live() && (queued !== presentationTail || table !== tableCloseTask || reveal !== revealTask || exit !== cutInExit));
    if (!live()) return false;
    root.dataset.presentation = 'settled';
    return true;
  }

  async function settle(exchange) {
    if (!await whenPresented()) return;
    const result = summary(exchange);
    result.dataset.state = exchange.phase;
    result.dataset.boundary = exchange.boundary;
    hands.playerTable.hidden = true;
    hands.opponentTable.hidden = true;
    onSettled?.(exchange);
  }

  function closeDropPhase(stage, reveal, opponentDropped, exchange, distance) {
    if (!reveal || phaseCloses.has(stage)) return;
    phaseCloses.add(stage);
    opponentDisclosed ||= opponentDropped;
    // The drop-finish command runs after the foe's phase entrance (and its held card adds), as in Game's queue.
    const closeInput = () => {
      inputEntrance = undefined;
      stopTimer?.freeze?.();
      combatControls.hidden = true;
      move.setCombatRole(undefined);
    };
    const waitsForFoe = opponentDropped && !foeEntrance?.open && !interrupted;
    if (!waitsForFoe) closeInput();
    // Game's table opens the opponent's cards in each drop-finish command, before the next view command.
    const pending = revealTask.then(async () => {
      if (waitsForFoe && live() && !interrupted) {
        // Game's queue runs the foe's phase start (table, PhaseTimer reveal) before its card adds and the finish,
        // even when all of them arrive together: draw that phase first if this exchange has not shown it yet.
        if (!foeEntrance) {
          const waiting = foeDropPhase(exchange);
          if (presentation(waiting, distance, battle.dataset)?.role === 'waiting') paintRole(waiting, distance);
          else openFoeEntrance();
        }
        await foeEntrance?.promise;
        if (live()) closeInput();
      }
      if (holdingOpponentCount && live()) {
        holdingOpponentCount = false;
        drawOpponent(heldOpponentCount);
      }
      if (!live() || interrupted) return;
      if (revealWatchDropCards || opponentDropped) {
        root.dataset.revealStage = stage;
        if (revealWatchDropCards) await revealWatchDropCards(reveal);
        else await revealOpponentCards(reveal);
      } else if (!reduced()) await wait(300, signal);
    });
    revealTask = phaseReveal = pending;
    if (stage === 'defense') {
      for (const play of afterDefenceLines.splice(0)) revealTask = revealTask.then(play);
    }
    void pending.then(() => {
      if (phaseReveal !== pending || !live()) return;
      phaseReveal = undefined;
      update(latestState);
    });
  }

  function update(state) {
    const exchange = state?.exchange;
    if (!exchange || !live()) return;
    latestState = state;
    interrupted = ['uncertain', 'closed'].includes(exchange.phase) || ['uncertain', 'closed'].includes(state.phase);
    root.dataset.exchangeKey = exchange.key ?? `${exchange.turn}:${exchange.index}`;
    battle.dataset.exchangeIndex = String(exchange.index);
    battle.dataset.exchangePhase = exchange.phase;
    if (exchange.playerAttacks !== null) battle.dataset.playerAttacks = String(exchange.playerAttacks);
    const distance = state.result?.distance ?? Number(battle.dataset.distance);
    const finalReveal = exchange.cards && !seenReveal;
    const gameFeats = finalReveal && playFeats ? takeFeats(exchange, state.feats?.used) : [];
    if (gameFeats.length) holdingFeatResult = true;
    const interruptedFeat = interrupted && holdingFeatResult;
    if (interruptedFeat) holdingFeatResult = false;
    const hadPointTray = Boolean(shown && shown.role !== 'result');
    if (revealOpponentCards) {
      if (Number.isSafeInteger(exchange.opponentTableCount) && !seenReveal && !exchange.cards) {
        showOpponentCount(exchange, opponentDisclosed ? undefined : exchange.opponentTableCount);
      }
      closeDropPhase('attack', exchange.attackCards, exchange.playerAttacks === false, exchange, distance);
      closeDropPhase('defense', exchange.defenceCards, exchange.playerAttacks === true, exchange, distance);
    }
    if ((!phaseReveal && !holdingFeatResult) || interrupted) paintRole(exchange, distance);
    if (interruptedFeat) paintPoints(exchange, false);
    else if (!seenReveal) {
      // SC54 freezes input. Confirmed points remain live until SC55 starts the ordered table close.
      const showPoints = (shown && shown.role !== 'result') || (exchange.cards && hadPointTray);
      paintPoints(exchange, showPoints);
    }
    if (!revealOpponentCards && Number.isSafeInteger(exchange.opponentTableCount) && !seenReveal && !exchange.cards) {
      showOpponentCount(exchange, exchange.opponentTableCount);
    }
    flushPreReveal(exchange, state.feats?.used, distance);
    if (finalReveal) {
      seenReveal = true;
      if (!revealOpponentCards) root.dataset.revealStage = 'final';
      revealTask = revealTask.then(async () => {
        if (!live() || (matchPlay && interrupted)) return;
        // SC80 precedes SC25. FeatScene joins the insertion, then the clip continues over the table sweep.
        // A bonus that arrived before the reveal (the feat bonus precedes SC80) finishes its notice first.
        const early = gameFeats.length ? exchange.healthEvents.filter(event => event.kind === 'bonus' && event.beforeReveal).at(-1) : null;
        if (early) await presentBonus?.(early.bonusSequence);
        for (const feat of gameFeats) {
          if (!live() || interrupted) return;
          await playFeats(feat);
        }
        if (!live() || (matchPlay && interrupted)) return;
        root.dataset.revealStage = 'final';
        return revealCards(exchange.cards);
      });
      tableCloseTask = revealTask.then(() => {
        if (live() && !(gameFeats.length && interrupted)) return sweepPlayedCards(exchange.cards);
      }).then(() => {
        // PhaseTimer's SC25 fade joins the clear before the next result command may roll dice.
        const timer = fadeResultTimer && live() && !interrupted ? stopTimer : undefined;
        const timerExit = timer?.hide?.().then(() => {
          if (stopTimer === timer) stopTimer = undefined;
        });
        if (!holdingFeatResult) return Promise.all([closeBattlePoints(), closeTableArtwork(), timerExit]);
        holdingFeatResult = false;
        if (!live() || interrupted) return;
        // Duel determines the points after the player and foe sweeps. Only then does DuelTable hide the phase HUD.
        paintRole(latestState.exchange, distance);
        return Promise.all([closeBattlePoints(), closeTableArtwork(), cutInExit, timerExit]);
      });
    }
    queuePresentation(exchange, state.feats?.used, distance, state.extraDeals);
    if ((exchange.phase === 'terminal' || exchange.phase === 'complete') && exchange.boundary && !resultFinished) {
      resultFinished = true;
      void settle(exchange);
    }
    if (exchange.duelFinish) summary(exchange).dataset.duelResult = String(exchange.duelFinish.result);
    if (exchange.questFinish) summary(exchange).dataset.questResult = String(exchange.questFinish.result);
  }

  return {
    update,
    holdCardDeal(exchange) {
      // Done stays available during the flight. Freeze the displayed clock on the real submission or phase close.
      if (exchange.submitted || (shown?.role === 'attack' && exchange.attackCards)
          || (shown?.role === 'defense' && exchange.defenceCards) || exchange.cards || exchange.boundary) {
        inputEntrance = undefined;
        stopTimer?.freeze?.();
      }
    },
    pendingPresentation() { return presentationTail; },
    /**
     * A server log line that arrived inside this exchange: the command queue writes it after the events received
     * before it. Returns false when nothing here will play it.
     */
    queueLine(order, write, afterDefenceDrop = false) {
      if (!live() || interrupted) return false;
      const play = () => { try { write(); } catch { /* The log left with the battle. */ } };
      if (afterDefenceDrop && !seenReveal) {
        if (phaseCloses.has('defense')) revealTask = revealTask.then(play);
        else afterDefenceLines.push(play);
        return true;
      }
      if (!latestState?.exchange) return false;
      const { cards, boundary } = latestState.exchange;
      if (!cards && !boundary) earlyLines.push({ order, play, always: true });
      else presentationTail = presentationTail.then(play);
      return true;
    },
    whenPresented,
    /** The scene presented an HP change that arrived outside this exchange. */
    setHp(side, value) { health[side] = value; },
    archive(turn, index) {
      visible = false;
      stopTimer?.();
      points.remove();
      const suffix = `${turn}-${index}`;
      root.id = `quest-battle-exchange-archive-${suffix}`;
      if (receipt) {
        receipt.id = `quest-battle-exchange-history-${suffix}`;
        for (const id of ['quest-battle-attack-dice', 'quest-battle-defense-dice', 'quest-battle-damage-events', 'quest-battle-heal-events']) {
          const node = receipt.querySelector(`#${id}`);
          if (node) node.id = `${id}-${suffix}`;
        }
      }
      return root;
    },
  };
}
