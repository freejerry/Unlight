import { drawPanel } from '/panel.js';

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

function paint(panel) {
  const state = panels.get(panel);
  if (!state) return;
  const { width, height } = panel.getBoundingClientRect();
  if (!width || !height) return;
  if (!image) {
    ensureSkin();
    return;
  }
  if (state.canvas && state.width === width && state.height === height && state.ratio === pixelRatio) return;

  const canvas = state.canvas ?? document.createElement('canvas');
  try {
    drawPanel(canvas, image, width, height, guides, pixelRatio);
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
  Object.assign(state, { canvas, width, height, ratio: pixelRatio });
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

function syncPanels() {
  const current = new Set(Number.isInteger(pixelRatio) ? [] : stage.querySelectorAll('.stage-panel'));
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
  pixelRatio = window.devicePixelRatio || 1;
  window.matchMedia(`(resolution: ${pixelRatio}dppx)`).addEventListener('change', watchResolution, { once: true });
  mounts.disconnect();
  if (!Number.isInteger(pixelRatio)) mounts.observe(postLogin, { childList: true, subtree: true });
  syncPanels();
}

function containsPanel(nodes) {
  return Array.from(nodes).some(node => node instanceof Element
    && (node.matches('.stage-panel') || node.querySelector('.stage-panel')));
}

// Shop builds the purchase panel after its catalog loads. Ignore ordinary updates within a mounted panel.
const mounts = new MutationObserver(changes => {
  if (changes.some(({ addedNodes, removedNodes }) => containsPanel(addedNodes) || containsPanel(removedNodes))) syncPanels();
});
watchResolution();
