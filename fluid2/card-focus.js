// fluid2, phone screens only (a window at most 500 px high): a battle's character card is looked at in the middle of
// the frame instead of where it stands.
//
// - The player's card in the bottom-left corner: a tap brings it to the middle, as high as the screen; a tap on the
//   brought card turns it (the card's own flip button); a tap anywhere else puts it back.
// - A reserve tab or an opponent's tab: the tab opens its card, which comes out of the tab straight to the middle (the
//   tab itself stays where it rests: frame.css); a tap elsewhere puts it back and closes the tab.
//
// Nothing here changes what the battle does: the card, its flip and the tabs are the original ones; only where the
// card is drawn while it is looked at changes (the `translate` and `scale` properties, which the flip's `transform`
// animation composes with).
import { pageZoom, viewportRect } from './stage-zoom.js';

const PHONE = matchMedia("(max-height: 500px)");
const MOVE_MS = 240;
const EASE = "cubic-bezier(.2, .7, .2, 1)";
// The tab does not slide on phones (frame.css), so the card moves on as soon as the tab has opened.
const TAB_OPEN_MS = 0;

let focused = null;

function pair(value, fallback) {
  if (!value || value === "none") return fallback;
  const parts = value.split(/\s+/).map(Number.parseFloat);
  return [parts[0] || 0, parts[1] ?? (fallback.length === 2 ? 0 : parts[0])];
}

function bring(card, { close, onReturn } = {}) {
  if (focused) release(focused, { immediate: true });
  const layer = card.closest(".quest-battle-layer");
  // The backdrop is a sibling of the battle's layers, so their depths compare with it.
  const battle = layer?.parentElement ?? card.parentElement;
  const style = getComputedStyle(card);
  const fromTranslate = pair(style.translate, [0, 0]);
  const fromScale = pair(style.scale, [1, 1])[0];
  const box = viewportRect(card);
  const frame = viewportRect(document.body);
  const z = pageZoom(card);
  const scale = fromScale * (frame.height * 0.94) / box.height;
  // The card turns and scales about its transform origin; its centre moves by (centre - origin) * (scale - 1).
  const [originX, originY] = style.transformOrigin.split(" ").map(Number.parseFloat);
  const centreX = card.offsetWidth / 2;
  const centreY = card.offsetHeight / 2;
  const dx = (frame.left + frame.width / 2 - (box.left + box.width / 2)) / z;
  const dy = (frame.top + frame.height / 2 - (box.top + box.height / 2)) / z;
  const toTranslate = [
    fromTranslate[0] + dx - (centreX - originX) * (scale - fromScale),
    fromTranslate[1] + dy - (centreY - originY) * (scale - fromScale),
  ];
  const keyframes = [
    { translate: `${fromTranslate[0]}px ${fromTranslate[1]}px`, scale: String(fromScale) },
    { translate: `${toTranslate[0]}px ${toTranslate[1]}px`, scale: String(scale) },
  ];
  const motion = card.animate(keyframes, { duration: MOVE_MS, easing: EASE, fill: "forwards" });

  const backdrop = document.createElement("div");
  backdrop.className = "fluid2-card-focus-backdrop";
  battle.append(backdrop);
  const layerDepth = layer?.style.zIndex;
  if (layer) layer.style.zIndex = "1001";

  const state = { card, motion, backdrop, layer, layerDepth, close, onReturn, keyframes };
  focused = state;
  // Taps on the backdrop are handled with every other tap outside the card (the document's click listener below).
  backdrop.addEventListener("contextmenu", event => event.preventDefault());
  return state;
}

function release(state, { immediate = false } = {}) {
  if (focused !== state) return;
  focused = null;
  state.backdrop.remove();
  const finish = () => {
    state.motion.cancel();
    if (state.layer) state.layer.style.zIndex = state.layerDepth ?? "";
  };
  if (immediate || !state.card.isConnected) {
    finish();
    state.close?.();
    return;
  }
  state.onReturn?.(MOVE_MS);
  const back = state.card.animate([...state.keyframes].reverse(), { duration: MOVE_MS, easing: EASE, fill: "forwards" });
  back.finished.then(() => {
    back.cancel();
    finish();
    state.close?.();
  }, () => {
    finish();
    state.close?.();
  });
}

// Quest deck cards use the same full-frame motion on every screen size.
export function focusQuestDeckCard(card, close, onReturn) {
  const state = bring(card, { close, onReturn });
  return () => release(state, { immediate: true });
}

document.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  if (focused && !focused.card.isConnected) release(focused, { immediate: true });
  // While a card is in the middle, a tap anywhere but on it (the letterbox beside the frame too) puts it back.
  if (focused && !focused.card.contains(event.target)) {
    event.preventDefault();
    event.stopPropagation();
    release(focused);
    return;
  }
  if (!PHONE.matches) return;
  // The player's card in its corner: the first tap brings it to the middle instead of turning it.
  const own = event.target.closest("#quest-battle-player-character");
  if (own && !focused) {
    event.preventDefault();
    event.stopPropagation();
    bring(own);
    return;
  }
  // A reserve or opponent tab: let it open its card, then bring the card on.
  const trigger = event.target.closest("[data-reserve-trigger], [data-opponent-trigger]");
  if (trigger && !focused) {
    const tab = trigger.closest(".quest-battle-reserve-tab, .quest-battle-opponent-tab");
    // The tab may open a moment later (its card is made on first use): look again for a while.
    const started = performance.now();
    const look = () => {
      if (focused) return;
      const card = tab?.querySelector(".quest-battle-character-inspect");
      if (!card || tab.dataset.state !== "expanded") {
        if (performance.now() - started < 1000) setTimeout(look, 50);
        return;
      }
      // Closing the tab again (its trigger, as a second tap would) puts the card away as the tab always does.
      bring(card, { close: () => { if (tab.dataset.state === "expanded") trigger.click(); } });
    };
    setTimeout(look, TAB_OPEN_MS);
  }
}, true);

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && focused) release(focused);
}, true);

// A screen that changes away from phone size, or a card that leaves the battle, ends the look at once.
PHONE.addEventListener("change", () => { if (focused) release(focused, { immediate: true }); });
