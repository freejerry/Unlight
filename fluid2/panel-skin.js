import { drawPanel, panelLayout } from '/panel.js';
import { pageZoom, stageRect } from './stage-zoom.js';

const guides = { left: 42, right: 78, top: 60, bottom: 64 };
const stage = document.getElementById('stage');
const postLogin = document.getElementById('post-login');
const panels = new Map();
const resized = new ResizeObserver(entries => {
  for (const { target } of entries) paint(target);
});
let pixelRatio;
let scale = 1;
let image;
let imageLoad;
let resolution;
let shopRepaint;

function shopSkinBox(rect) {
  // The stage can be centered between device pixels. Match the two snapped
  // panel edges so Chromium does not resample an independently rounded canvas.
  const left = Math.round(rect.left * scale);
  const top = Math.round(rect.top * scale);
  const right = Math.round(rect.right * scale);
  const bottom = Math.round(rect.bottom * scale);
  return {
    left,
    top,
    width: (right - left) / scale,
    height: (bottom - top) / scale,
    offsetX: left / scale - rect.left,
    offsetY: top / scale - rect.top,
  };
}

function drawShopPanel(canvas, rect, box) {
  canvas.width = Math.round(box.width * scale);
  canvas.height = Math.round(box.height * scale);
  // Software Canvas2D keeps the clipped joins opaque when accelerated draws antialias their edges.
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas2D is unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";

  const { slices } = panelLayout(image, rect.width, rect.height, guides, 1);
  for (const { source, destination: [x, y, width, height] } of slices) {
    const left = (rect.left + x) * scale;
    const top = (rect.top + y) * scale;
    const right = (rect.left + x + width) * scale;
    const bottom = (rect.top + y + height) * scale;
    const snappedLeft = Math.round(left);
    const snappedTop = Math.round(top);
    // Give each slice whole device pixels while sampling the art at its stage coordinates.
    context.save();
    context.beginPath();
    context.rect(snappedLeft - box.left, snappedTop - box.top, Math.round(right) - snappedLeft, Math.round(bottom) - snappedTop);
    context.clip();
    context.drawImage(image, ...source, left - box.left, top - box.top, right - left, bottom - top);
    context.restore();
  }
}

function positionShopCanvas(canvas, rect, { width, height, offsetX, offsetY }) {
  const integerRatio = Number.isInteger(scale);
  // At integer DPR, lay out on a whole CSS pixel and composite the fractional remainder.
  const left = integerRatio ? Math.round(rect.left) - rect.left : offsetX;
  const top = integerRatio ? Math.round(rect.top) - rect.top : offsetY;
  const transform = integerRatio ? `translate3d(${offsetX - left}px, ${offsetY - top}px, 0)` : '';
  Object.assign(canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, transform });
}

function paint(panel) {
  const state = panels.get(panel);
  if (!state) return;
  // The F12 full-screen zoom draws each stage pixel on more device pixels.
  scale = pixelRatio * pageZoom(panel);
  const rect = stageRect(panel);
  if (!rect.width || !rect.height) return;
  const shop = panel.id === 'lobby-shop-buy-confirm';
  if (shop && [scale, rect.left, rect.top].every(Number.isInteger)) {
    state.canvas?.remove();
    state.canvas = null;
    return;
  }
  if (!image) {
    ensureSkin();
    return;
  }
  const box = shop ? shopSkinBox(rect) : rect;
  const { width, height, offsetX, offsetY } = box;
  if (state.canvas && state.width === width && state.height === height && state.ratio === scale
      && state.offsetX === offsetX && state.offsetY === offsetY) return;

  const canvas = state.canvas ?? document.createElement('canvas');
  try {
    if (shop) drawShopPanel(canvas, rect, box);
    else drawPanel(canvas, image, width, height, guides, scale, { smooth: true });
  } catch {
    canvas.remove();
    state.canvas = null;
    return;
  }
  if (shop) positionShopCanvas(canvas, rect, box);
  if (!state.canvas) {
    canvas.className = 'stage-panel-skin';
    canvas.setAttribute('aria-hidden', 'true');
    panel.prepend(canvas);
  }
  Object.assign(state, { canvas, width, height, offsetX, offsetY, ratio: scale });
}

async function loadSkin() {
  const source = new Image();
  source.src = '/source-login/assets/panel_gene.png';
  await source.decode();
  image = source;
  for (const panel of panels.keys()) paint(panel);
}

function ensureSkin() {
  imageLoad ??= loadSkin().catch(() => {
    // A later show or resize can retry without removing the authored CSS skin.
    imageLoad = undefined;
  });
}

function panelSelector() {
  const ratio = pixelRatio * pageZoom();
  if (!Number.isInteger(ratio)) return '.stage-panel:not(.message-plate)';
  // An integer DPR can still put the centered Shop at a fractional CSS origin.
  return ratio > 1 ? '#lobby-shop-buy-confirm' : null;
}

function syncPanels() {
  const selector = panelSelector();
  const current = new Set(selector ? stage.querySelectorAll(selector) : []);
  for (const [panel, { canvas }] of panels) {
    if (current.has(panel)) continue;
    resized.unobserve(panel);
    canvas?.remove();
    panels.delete(panel);
  }
  for (const panel of current) {
    if (!panels.has(panel)) {
      panels.set(panel, {});
      resized.observe(panel);
    }
    if (image) paint(panel);
  }
  // Preload even if every panel is hidden, and leave the CSS skin in place until painting succeeds.
  if (current.size && !image) ensureSkin();
}

function watchResolution() {
  resolution?.removeEventListener('change', watchResolution);
  pixelRatio = window.devicePixelRatio || 1;
  resolution = window.matchMedia(`(resolution: ${pixelRatio}dppx)`);
  resolution.addEventListener('change', watchResolution, { once: true });
  mounts.disconnect();
  if (panelSelector()) mounts.observe(postLogin, { childList: true, subtree: true });
  syncPanels();
}

function scheduleShopRepaint() {
  if (shopRepaint !== undefined) return;
  const shop = document.getElementById('lobby-shop-buy-confirm');
  if (!panels.has(shop) || shop.hidden) return;
  shopRepaint = window.requestAnimationFrame(() => {
    shopRepaint = undefined;
    paint(shop);
  });
}

let lastZoom = 1;
function resizeViewport() {
  if ((window.devicePixelRatio || 1) !== pixelRatio || pageZoom() !== lastZoom) watchResolution();
  else scheduleShopRepaint();
  lastZoom = pageZoom();
}

function containsPanel(nodes, selector) {
  return Array.from(nodes).some(node => node instanceof Element
    && (node.matches(selector) || node.querySelector(selector)));
}

// Shop builds the purchase panel after its catalog loads. Ignore ordinary updates within a mounted panel.
const mounts = new MutationObserver(changes => {
  const selector = panelSelector();
  if (selector && changes.some(({ addedNodes, removedNodes }) => containsPanel(addedNodes, selector)
      || containsPanel(removedNodes, selector))) syncPanels();
});
watchResolution();
window.addEventListener('resize', resizeViewport);
window.addEventListener('scroll', scheduleShopRepaint, { passive: true });
