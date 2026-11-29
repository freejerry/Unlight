const cardArt = new URL('./card-art/', import.meta.url);
let loading;
let artwork;

function loadWeaponModifiers() {
  loading ??= fetch(new URL('index.json', cardArt), {
    redirect: 'error', signal: AbortSignal.timeout(5000),
  }).then(async response => {
    if (!response.ok) throw new Error('Weapon modifier artwork unavailable');
    const { weaponModifiers: source } = await response.json();
    if (!source?.glyphs || !source.anchors || source.atlas?.file !== 'weapon-modifiers.png') return;
    const url = new URL(source.atlas.file, cardArt);
    const image = new Image();
    image.src = url.href;
    await image.decode();
    artwork = { ...source, url: url.href };
    return artwork;
  }).catch(() => {}).finally(() => { loading = undefined; });
  return loading;
}

const labels = { attack: '攻擊', defence: '防禦', near: '近距', far: '遠距', equal: '' };

function appendStat(holder, art, stat, near, far) {
  const [anchorX, anchorY] = art.anchors[stat];
  const draw = (range, modifier, shift = 0) => {
    if (!modifier) return;
    const glyph = art.glyphs[range]?.[modifier];
    if (!glyph) return;
    const { x, y, width, height, sx, sy, layers } = glyph;
    const sprite = holder.ownerDocument.createElement('span');
    sprite.dataset.stat = stat;
    sprite.dataset.range = range;
    sprite.dataset.modifier = String(modifier);
    sprite.setAttribute('role', 'img');
    sprite.setAttribute('aria-label', `${labels[range]}${labels[stat]} ${modifier > 0 ? '+' : ''}${modifier}`);
    Object.assign(sprite.style, {
      left: `${anchorX + x}px`, top: `${anchorY + y + shift}px`, width: `${width}px`, height: `${height}px`,
      backgroundImage: `url("${art.url}")`, backgroundPosition: `-${sx}px -${sy}px`,
    });
    for (const layer of layers ?? []) {
      const part = holder.ownerDocument.createElement('span');
      part.className = 'quest-battle-weapon-glyph-layer';
      part.setAttribute('aria-hidden', 'true');
      part.style.backgroundPosition = `-${layer.sx}px -${layer.sy}px`;
      if (layer.multiply) part.style.mixBlendMode = 'multiply';
      sprite.append(part);
    }
    holder.append(sprite);
  };

  if (near === far) draw('equal', near);
  else {
    draw('near', near, far ? art.anchors.nearStackOffsetY : 0);
    draw('far', far);
  }
}

export function mountQuestBattleWeaponModifiers(parent, { index, cardId, signal }) {
  const root = parent.ownerDocument.createElement('div');
  root.className = 'quest-battle-weapon-modifiers';
  root.hidden = true;
  parent.append(root);
  let signature;
  let generation = 0;

  return function update(power) {
    if (signal.aborted) return;
    const values = power?.index === index && power.cardId === cardId
      ? [power.nearAttack, power.farAttack, power.nearDefence, power.farDefence] : [];
    const next = values.every(Number.isSafeInteger) && values.some(Boolean) ? values.join(',') : '';
    if (next === signature) return;
    signature = next;
    const request = ++generation;
    root.replaceChildren();
    root.hidden = true;
    if (!next) return;

    function paint(art) {
      if (signal.aborted || request !== generation) return;
      if (!art) { signature = undefined; return; }
      appendStat(root, art, 'attack', values[0], values[1]);
      appendStat(root, art, 'defence', values[2], values[3]);
      root.hidden = !root.childElementCount;
    }
    if (artwork) paint(artwork);
    else void loadWeaponModifiers().then(paint);
  };
}
