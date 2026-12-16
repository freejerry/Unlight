// Card growth (RequirementsView, source-login/lobby-deck-growth.js) redrawn for the fluid deck: the growth tree,
// the material panel and the LEVELUP result on the original growth art, laid out for any window. The exchange is
// the same session.levelUpLobbyDeckCard call, with the same batch limit, chaos-conversion warning and refusals.
import { renderCharacterCard, UNKNOWN_CHARACTER_CARD } from '/source-login/character-card.js';
import { h } from '../lib/dom.js';
import { sound } from '../lib/audio.js';
import { alertDialog, confirmDialog } from '../lib/dialog.js';

const ART = '/source-login/lobby-deck-growth-art/';
const EXCHANGE_LIMIT = 10; // RequirementsView._EXCH_MAX
let manifest;

function loadArt(signal) {
  manifest ??= fetch(`${ART}index.json`, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    .then(response => (response.ok ? response.json() : Promise.reject(new Error('growth art'))))
    .catch(error => { manifest = undefined; throw error; });
  return manifest;
}

const img = (layer, dx = 0, dy = 0) => {
  const node = h('img', { src: ART + layer.file, alt: '', draggable: false });
  Object.assign(node.style, { left: `${layer.x - dx}px`, top: `${layer.y - dy}px`, width: `${layer.width}px`, height: `${layer.height}px` });
  return node;
};

// A native-size block of the original art scaled by the CSS variable --g (design pixels per art pixel).
function block(width, height, ...children) {
  const inner = h('div.g-art', { style: { width: `${width}px`, height: `${height}px` } }, ...children);
  return h('div.g-block', { style: { '--bw': String(width), '--bh': String(height) } }, inner);
}

/**
 * Open the growth view for one character card of the binder. Resolves when it closes; `changed` tells the caller
 * whether the inventory changed.
 */
export async function openDeckGrowth(host, { session, source, loadCards, signal }) {
  const art = await loadArt(signal);
  const { layers, arrows, buttons, effects } = art;
  const recipes = source.card.growth.upgrades;
  const ids = [...new Set([source.cardId, ...recipes.flatMap(recipe => [recipe.cardId, ...recipe.requirements.map(row => row.cardId)])])]
    .filter(id => id > 0);
  const definitions = await loadCards(ids, signal);
  const definition = id => (id === 0 ? UNKNOWN_CHARACTER_CARD : definitions.get(id) ?? (id === source.cardId ? source.card : null));
  const binderCount = cardId => session.initialData?.deckCollection?.binder?.filter(row => row.cardId === cardId).length ?? 0;

  return new Promise(resolve => {
    const scope = new AbortController();
    const life = AbortSignal.any([signal, scope.signal]);
    let changed = false;
    let selected = null;
    let amount = 1;
    let pending = false;

    const face = (cardId, options = {}) => {
      const canvas = h('canvas.g-face', { width: 168, height: 240 });
      const card = definition(cardId);
      if (card) void renderCharacterCard(canvas, card, { signal: life, ...options }).catch(() => {});
      return canvas;
    };
    const chainLayer = count => effects?.chain?.lockedByCount?.[count] ?? (count === 1 ? effects?.chain?.locked : null);

    // ---- Tree: RequirementsView#createCards' branch block (arrow for the branch count, half-size targets at their
    // original places, origin 38,64) beside the source card.
    const POSITIONS = [[246], [142, 350], [38, 246, 454], [142, 246, 350, 454], [38, 142, 246, 350, 454]];
    const positions = recipes.length ? POSITIONS[recipes.length - 1] ?? [] : [];
    const half = (layer, x, y) => {
      const node = img(layer);
      Object.assign(node.style, { left: `${x + layer.x / 2}px`, top: `${y + layer.y / 2}px`, width: `${layer.width / 2}px`, height: `${layer.height / 2}px` });
      return node;
    };
    const targets = recipes.map((recipe, index) => {
      const x = (positions[index] ?? 38) - 38;
      const y = 96;
      const count = recipe.chainCount ?? recipe.requirements.length;
      const chain = recipe.cardId === 0 ? null : chainLayer(count);
      const card = definition(recipe.cardId);
      const name = card ? `${card.name}${card.kind !== 2 ? ` Lv${card.level}` : ''}` : `卡片 #${recipe.cardId}`;
      const canvas = face(recipe.cardId);
      Object.assign(canvas.style, { left: `${x}px`, top: `${y}px`, width: '84px', height: '120px' });
      // As in RequirementsView: the frame and the focus frame lie under the card face, the chains over it.
      const parts = recipe.cardId === 0 ? [] : [half(buttons.target.up, x, y), Object.assign(half(layers.targetFocus, x, y), { className: 'g-focus' })];
      parts.push(canvas);
      if (chain) parts.push(half(chain, x, y));
      const hit = recipe.cardId === 0 ? null : h('button.g-target', { type: 'button', 'aria-label': name, 'aria-pressed': 'false',
        style: { left: `${x - 2}px`, top: `${y - 2}px`, width: '88px', height: '124px' }, on: { click: () => choose(recipe) } });
      return { recipe, parts, hit };
    });
    const arrow = arrows[recipes.length];
    const branches = block(510, 216, arrow ? img(arrow, 38, 64) : null,
      targets.map(entry => h('div.g-branch', { dataset: { cardId: String(entry.recipe.cardId) } }, entry.parts, entry.hit)));
    branches.classList.add('g-branches');
    const sourceBlock = block(168, 240, face(source.cardId));
    sourceBlock.classList.add('g-source');
    const tree = h('section.g-tree', { 'aria-label': '成長樹' }, branches, sourceBlock);

    // ---- Materials and exchange -----------------------------------------------------------------------------------
    const detail = h('section.g-detail', { hidden: true, 'aria-label': '為釋放所需的卡片' });
    const quantity = h('output.g-quantity');
    const increase = h('button.g-step', { type: 'button', 'aria-label': '增加數量', on: { click: () => step(1) } }, img(buttons.increase.up, buttons.increase.up.x, buttons.increase.up.y));
    const decrease = h('button.g-step', { type: 'button', 'aria-label': '減少數量', on: { click: () => step(-1) } }, img(buttons.decrease.up, buttons.decrease.up.x, buttons.decrease.up.y));
    const unlock = h('button.g-unlock', { type: 'button', 'aria-label': '釋放', on: { click: () => void exchange() } },
      img(buttons.upgrade.up, buttons.upgrade.up.x, buttons.upgrade.up.y), img(buttons.upgrade.over, buttons.upgrade.over.x, buttons.upgrade.over.y));
    unlock.lastChild.classList.add('over');
    const status = h('p.g-status', { role: 'status', hidden: true });

    function maximum() {
      if (!selected?.requirements?.length) return 0;
      return Math.min(EXCHANGE_LIMIT, ...selected.requirements.map(row => Math.floor(binderCount(row.cardId) / row.count)));
    }
    function sync() {
      const max = maximum();
      amount = Math.max(1, Math.min(max, amount));
      quantity.textContent = String(amount);
      const off = max < 1 || pending;
      unlock.disabled = off;
      increase.disabled = off || amount >= max;
      decrease.disabled = off || amount <= 1;
      quantity.dataset.enough = String(max >= 1);
    }
    function step(delta) {
      if (pending) return;
      sound('click');
      amount += delta;
      sync();
    }

    function choose(recipe) {
      if (pending || selected === recipe) return;
      sound('choice');
      selected = recipe;
      amount = 1;
      for (const { recipe: entry, hit } of targets) {
        hit?.setAttribute('aria-pressed', String(entry === recipe));
        hit?.parentNode.toggleAttribute('data-selected', entry === recipe);
      }
      detail.hidden = !recipe.requirements.length;
      if (!recipe.requirements.length) return;
      const materials = recipe.requirements.map((requirement, index) => {
        const owned = binderCount(requirement.cardId);
        const x = 422 - 100 * index;
        const cell = h('div.g-material', { style: { left: `${x}px`, top: '103px' } }, face(requirement.cardId));
        return [cell,
          h('span.g-required', { style: { left: `${x - 9}px`, top: '45px' }, dataset: { enough: String(owned >= requirement.count) } }, String(requirement.count)),
          h('span.g-owned', { style: { left: `${x - 10}px`, top: '208px' } }, `所持數x${owned}`)];
      });
      const target = definition(recipe.cardId);
      detail.replaceChildren(
        h('div.g-panel', null, block(569, 240, img(layers.detail, 0, 304), img(layers.numbers, 0, 304), materials)),
        h('div.g-result-card', null,
          h('div.g-detail-card', null, block(168, 240, face(recipe.cardId))),
          h('div.g-detail-side', null,
            h('b.g-detail-name', null, target ? `${target.name}${target.kind !== 2 ? ` Lv${target.level}` : ''}` : ''),
            h('div.g-qty', null, decrease, quantity, increase),
            unlock, status)));
      sync();
    }

    async function exchange() {
      if (pending || unlock.disabled || !selected) return;
      const max = maximum();
      if (max < 1) return;
      sound('click');
      if (selected.chaosConversion) {
        const target = definition(selected.cardId);
        const from = definition(source.cardId);
        if (!target?.name || !await confirmDialog('警告', `要將${from?.name ?? ''} R${from?.level ?? ''}換成${target.name}嗎？`)) return;
      }
      pending = true;
      status.hidden = true;
      sync();
      const receipts = new Map();
      const onReceipt = receipt => {
        if (receipts.has(receipt.inventoryId)) return;
        receipts.set(receipt.inventoryId, receipt);
        sound('growth');
      };
      let outcome = 'confirmed';
      try {
        const reply = await session.levelUpLobbyDeckCard({ sourceCardId: source.cardId, targetCardId: selected.cardId, quantity: amount },
          { signal: life, onReceipt });
        for (const receipt of reply.receipts ?? [reply]) onReceipt(receipt);
        if (reply.rejectedQuantity) outcome = 'rejected';
      } catch (error) {
        if (life.aborted) return;
        for (const receipt of error.batch?.receipts ?? []) onReceipt(receipt);
        if (error.kind === 'deck-growth-unavailable' || error.kind === 'busy') {
          pending = false;
          sync();
          return;
        }
        outcome = error.kind === 'deck-growth-rejected' ? 'rejected' : 'uncertain';
      }
      pending = false;
      if (receipts.size) {
        changed = true;
        await showResult(selected, receipts.size, outcome);
        close();
        return;
      }
      sync();
      if (outcome === 'rejected') await alertDialog('合成結果', '合成失敗');
      else {
        status.textContent = '卡片成長尚未確認。請重新登入查看。';
        status.hidden = false;
      }
    }

    // ---- Result: level-up.png with the target card unchaining (effects.chain open frames) -----------------------
    function showResult(recipe, count, outcome) {
      return new Promise(done => {
        const chains = recipe.chainCount ?? recipe.requirements.length;
        const locked = chainLayer(chains);
        const chain = locked ? img(locked, -28, -35) : null;
        const ok = h('button.g-ok', { type: 'button', 'aria-label': 'OK', on: { click: () => { sound('click'); dialog.close(); } } },
          img(buttons.ok.up, buttons.ok.up.x, buttons.ok.up.y), Object.assign(img(buttons.ok.over, buttons.ok.over.x, buttons.ok.over.y), { className: 'over' }));
        const card = h('div.g-levelup-card', null, face(recipe.cardId));
        const panel = block(224, 312, img(layers.result, layers.result.x, layers.result.y), card, chain, ok);
        const note = outcome === 'uncertain' ? '部分卡片成長尚未確認。請重新登入查看。' : outcome === 'rejected' ? '部分卡片合成失敗。' : '';
        const dialog = h('dialog.g-levelup', { 'aria-label': '成長結果' }, panel,
          count > 1 ? h('p.g-count', null, `×${count}`) : null, note ? h('p.g-note', null, note) : null);
        dialog.addEventListener('cancel', event => event.preventDefault());
        dialog.addEventListener('close', () => { dialog.remove(); done(); });
        root.append(dialog);
        dialog.showModal();
        ok.focus();
        const frames = effects?.chain?.openByCount?.[chains] ?? (chains === 1 ? effects?.chain?.open : null);
        if (!chain || !frames?.length || matchMedia('(prefers-reduced-motion: reduce)').matches) {
          if (chain) chain.hidden = true;
          return;
        }
        const perFrame = 1000 / effects.chain.framesPerSecond;
        let start;
        const tick = now => {
          if (!dialog.isConnected) return;
          start ??= now + 300;
          const frame = Math.floor((now - start) / perFrame);
          if (frame >= frames.length) { chain.hidden = true; return; }
          const layer = frame >= 0 ? frames[frame] : null;
          if (layer) {
            chain.hidden = false;
            chain.src = ART + layer.file;
            Object.assign(chain.style, { left: `${layer.x + 28}px`, top: `${layer.y + 35}px`, width: `${layer.width}px`, height: `${layer.height}px` });
          } else if (frame >= 0) chain.hidden = true;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }

    const back = h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { if (!pending) { sound('back'); close(); } } } }, '‹ 牌組');
    const root = h('div.growth', { role: 'dialog', 'aria-label': '卡片成長' },
      h('header.s-head', null, back, h('h1.s-title.display', null, 'Growth', h('small', null, '卡片成長')), h('span.spacer')),
      h('div.g-main', null, tree, detail));
    host.append(root);
    targets.find(entry => entry.hit)?.hit.focus({ preventScroll: true });

    function close() {
      scope.abort();
      root.remove();
      resolve({ changed });
    }
    signal.addEventListener('abort', () => { root.remove(); resolve({ changed }); }, { once: true });
  });
}
