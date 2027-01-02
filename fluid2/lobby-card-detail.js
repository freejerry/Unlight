import { lobbyCardAbNames } from './character-card.js';
import { focusQuestDeckCard } from './card-focus.js';
import { currentLanguage, t } from './i18n.js';
import { focusForKeyboard } from './input-focus.js';
import { stageRect } from './stage-zoom.js';

const identityFields = [
  ['name', '名字', 'Name', '名前'], ['name-en', '英文名稱', 'English name', '英語名'],
  ['alias', '異名', 'Alias', '異名'], ['voice', 'CV'],
];
const descriptionField = ['caption', '卡片說明', 'Description', 'カードの説明'];
const characterFields = [
  ['level', 'LEVEL'], ['hp', 'HP'], ['atk', 'ATK'], ['def', 'DEF'],
  ['rarity', 'RARITY'], ['cost', 'COST'], ['id', 'ID'],
];
const slotFields = [
  ['color', '屬性', 'Attribute', '属性'], ['cost', 'COST'],
  ['durability', '耐久力', 'Durability', '耐久力'], ['restriction', '角色限制', 'Character', 'キャラクター制限'],
  ['level', '等級限制', 'Level limit', 'レベル制限'], ['timing', '使用時機', 'Timing', '使用タイミング'],
];

function label(zh, en, ja) {
  const language = currentLanguage();
  return (language === 'en' ? en : language === 'ja' ? ja : undefined) ?? t(zh);
}

function fieldsMarkup(prefix, fields) {
  return fields.map(([key, ...labels]) => `
    <div data-field="${key}" hidden>
      <dt${key === 'caption' ? ' class="sr-only"' : ''}>${label(...labels)}</dt>
      <dd id="${prefix}-${key}"></dd>
    </div>`).join('');
}

export function lobbyCardDetailMarkup(prefix, { hasSlots = false } = {}) {
  const title = label('卡片資料', 'Card details', 'カード情報');
  return `
    <section id="${prefix}-details" class="lobby-card-detail" aria-label="${title}">
      <div class="lobby-card-detail-inspection">
        <div class="lobby-card-detail-preview-frame">
          <div id="${prefix}-preview" class="lobby-card-detail-preview" inert></div>
          <button type="button" id="${prefix}-enlarge" class="lobby-card-detail-enlarge"
            aria-haspopup="dialog" aria-label="${label('放大卡片', 'Enlarge card', 'カードを拡大')}" disabled></button>
        </div>
      </div>
      <p id="${prefix}-inspection-empty" class="lobby-card-detail-empty">${label('選擇一張卡片', 'Select a card', 'カードを選択')}</p>
      <div id="${prefix}-facts" class="lobby-card-detail-facts" tabindex="0" role="region" aria-label="${title}" hidden>
        <div class="lobby-card-detail-identity">
          <dl id="${prefix}-card-identity" class="lobby-card-detail-parameters" data-card-identity>
            ${fieldsMarkup(`${prefix}-card`, identityFields)}
          </dl>
          ${hasSlots ? `<dl id="${prefix}-slot-identity" class="lobby-card-detail-parameters" hidden>
            ${fieldsMarkup(`${prefix}-slot`, [identityFields[0]])}
          </dl>` : ''}
        </div>
        <div id="${prefix}-card-fields" class="lobby-card-detail-sheet" data-character-detail>
          <dl class="lobby-card-detail-parameters lobby-card-detail-character-fields">
            ${fieldsMarkup(`${prefix}-card`, characterFields)}
          </dl>
          <dl class="lobby-card-detail-caption">${fieldsMarkup(`${prefix}-card`, [descriptionField])}</dl>
        </div>
        ${hasSlots ? `<div id="${prefix}-slot-details" class="lobby-card-detail-sheet" hidden>
          <dl class="lobby-card-detail-parameters">${fieldsMarkup(`${prefix}-slot`, slotFields)}</dl>
          <dl class="lobby-card-detail-caption">${fieldsMarkup(`${prefix}-slot`, [descriptionField])}</dl>
        </div>` : ''}
      </div>
      <div class="lobby-card-detail-footer">
        <div id="${prefix}-preview-actions" class="lobby-card-detail-actions"></div>
        <div id="${prefix}-card-actions" class="lobby-card-detail-extra-actions"></div>
      </div>
    </section>`;
}

export function paintLobbyCharacterDetails(panel, card, { name = card?.name, id = card?.id, selected = Boolean(card) } = {}) {
  const [nameEn, alias] = lobbyCardAbNames(card?.abName ?? '');
  const voice = card && ((card.kind === 0 && card.rarity > 5) || card.kind === 13) ? card.voiceActor : '';
  const values = {
    name, 'name-en': nameEn, alias, voice,
    level: card?.level, hp: card?.hp, atk: card?.ap, def: card?.dp,
    rarity: card?.rarity, cost: card?.deckCost, id, caption: card?.caption,
  };
  for (const row of panel.querySelectorAll('[data-card-identity] > [data-field], [data-character-detail] [data-field]')) {
    const field = row.dataset.field;
    const value = String(values[field] ?? '');
    row.lastElementChild.textContent = value;
    row.hidden = !selected || (!value && field !== 'caption' && !row.parentElement.hasAttribute('data-card-identity'));
  }
}

export function mountLobbyCardDetailZoom(panel, { host, signal, canOpen = () => true, onClose }) {
  const preview = panel.querySelector('.lobby-card-detail-preview');
  const frame = preview.parentElement;
  const trigger = frame.querySelector('.lobby-card-detail-enlarge');
  let closePopup;

  function close() { closePopup?.(); }

  function setCard(name) {
    trigger.disabled = !name;
    if (!name) close();
    const action = label('放大卡片', 'Enlarge card', 'カードを拡大');
    trigger.setAttribute('aria-label', name ? `${action} ${name}` : action);
  }

  trigger.addEventListener('click', () => {
    if (trigger.disabled || closePopup || !canOpen()) return;
    const bounds = stageRect(preview);
    const { offsetWidth: width, offsetHeight: height } = preview;
    if (!bounds.width || !width || !height) return;

    const layer = host.ownerDocument.createElement('div');
    layer.className = 'quest-battle-layer lobby-card-detail-popup';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-label', trigger.getAttribute('aria-label'));
    layer.tabIndex = -1;
    const background = Array.from(host.children, node => [node, node.inert]);
    host.append(layer);
    const origin = stageRect(layer);
    const originalStyle = preview.getAttribute('style');
    layer.append(preview);
    Object.assign(preview.style, {
      left: `${bounds.left - origin.left + (bounds.width - width) / 2}px`,
      top: `${bounds.top - origin.top + (bounds.height - height) / 2}px`,
      scale: String(bounds.width / width),
    });
    preview.inert = false;
    for (const [node] of background) node.inert = true;
    layer.focus({ preventScroll: true });

    let restored = false;
    function beginReturn(duration) {
      if (preview.inert) return;
      preview.inert = true;
      if (!signal?.aborted) onClose?.(duration);
    }

    function restore() {
      if (restored) return;
      restored = true;
      closePopup = undefined;
      beginReturn(0);
      if (originalStyle === null) preview.removeAttribute('style');
      else preview.setAttribute('style', originalStyle);
      frame.prepend(preview);
      layer.remove();
      for (const [node, wasInert] of background) node.inert = wasInert;
      if (!signal?.aborted && !trigger.disabled) focusForKeyboard(trigger);
    }

    const stopFocus = focusQuestDeckCard(preview, restore, beginReturn);
    closePopup = () => {
      stopFocus();
      restore();
    };
  }, { signal });
  signal?.addEventListener('abort', close, { once: true });

  return { setCard, close, get open() { return Boolean(closePopup); } };
}
