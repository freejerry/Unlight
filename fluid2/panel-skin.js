import { drawPanel } from '/panel.js';
import { pageZoom, stageRect } from './stage-zoom.js';

const guides = { left: 42, right: 78, top: 60, bottom: 64 };
const stage = document.getElementById('stage');
const postLogin = document.getElementById('post-login');
const panels = new Map();
const resized = new ResizeObserver(entries => {
  for (const { target } of entries) paint(target);
});
let pixelRatio;
let image;
let imageLoad;
let resolution;

function paint(panel) {
  const state = panels.get(panel);
  if (!state) return;
  // The F12 full-screen zoom draws each stage pixel on more device pixels.
  const scale = pixelRatio * pageZoom(panel);
  const { width, height } = stageRect(panel);
  if (!width || !height) return;
  if (!image) {
    ensureSkin();
    return;
  }
  if (state.canvas && state.width === width && state.height === height && state.ratio === scale) return;

  const canvas = state.canvas ?? document.createElement('canvas');
  try {
    drawPanel(canvas, image, width, height, guides, scale, { smooth: true });
  } catch {
    canvas.remove();
    state.canvas = null;
    return;
  }
  if (!state.canvas) {
    canvas.className = 'stage-panel-skin';
    canvas.setAttribute('aria-hidden', 'true');
    panel.prepend(canvas);
  }
  Object.assign(state, { canvas, width, height, ratio: scale });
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
  return Number.isInteger(ratio) ? null : '.stage-panel:not(.message-plate)';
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

let lastZoom = pageZoom();
function resizeViewport() {
  const zoom = pageZoom();
  if ((window.devicePixelRatio || 1) !== pixelRatio || zoom !== lastZoom) watchResolution();
  lastZoom = zoom;
}

function containsPanel(nodes, selector) {
  return Array.from(nodes).some(node => node instanceof Element
    && (node.matches(selector) || node.querySelector(selector)));
}

// Ignore ordinary updates within an already mounted panel.
const mounts = new MutationObserver(changes => {
  const selector = panelSelector();
  if (selector && changes.some(({ addedNodes, removedNodes }) => containsPanel(addedNodes, selector)
      || containsPanel(removedNodes, selector))) syncPanels();
});
watchResolution();
window.addEventListener('resize', resizeViewport);
