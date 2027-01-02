import { currentLanguage, translateText } from './i18n.js';
import { focusForKeyboard, openDialog } from './input-focus.js';

const labels = {
  name: { zh: '名字', en: 'Name', ja: '名前' },
  duration: { zh: '效果時間', en: 'Duration', ja: '効果時間' },
  location: { zh: '使用場所', en: 'Use location', ja: '使用場所' },
  count: { zh: '擁有數', en: 'Owned', ja: '所持数' },
  effect: { zh: '效果', en: 'Effect', ja: '効果' },
  fullEffect: { zh: '查看全文', en: 'Read more', ja: '全文を表示' },
  close: { zh: '關閉', en: 'Close', ja: '閉じる' },
};

export function mountItemDetails(container, { dialogHost, idPrefix, signal, canOpenEffect = () => true }) {
  const document = container.ownerDocument;
  const language = currentLanguage();
  const label = key => labels[key][language];
  function add(parent, tag, id, className) {
    const node = document.createElement(tag);
    if (id) node.id = `${idPrefix}-${id}`;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  const paper = add(container, 'div', 'paper', 'item-layout-detail-paper');
  const header = add(paper, 'div', 'header', 'item-layout-detail-header');
  add(header, 'span', null, 'item-layout-info-label').textContent = label('name');
  const title = add(header, 'h2', 'name', 'item-layout-name');
  const summary = add(paper, 'div', 'summary', 'item-layout-summary');
  const stats = add(summary, 'dl', 'stats', 'item-layout-stats');
  function stat(id) {
    const row = add(stats, 'div');
    add(row, 'dt', null, 'item-layout-info-label').textContent = label(id);
    return add(row, 'dd', id);
  }
  const durationField = stat('duration');
  const locationField = stat('location');
  const countField = stat('count');
  const countValue = add(countField, 'span', 'count-value');

  const effect = add(paper, 'div', 'effect', 'item-layout-effect');
  add(effect, 'h3', null, 'item-layout-info-label').textContent = label('effect');
  const captionField = add(effect, 'p', 'caption', 'item-layout-caption');
  const more = add(effect, 'button', 'effect-more', 'item-layout-button item-layout-effect-more');
  more.textContent = label('fullEffect');
  more.type = 'button';
  more.hidden = true;
  more.setAttribute('aria-haspopup', 'dialog');

  const dialog = add(dialogHost, 'dialog', 'effect-dialog', 'message-dialog item-layout-effect-dialog');
  const dialogTitle = add(dialog, 'h2', 'effect-title');
  const dialogBody = add(dialog, 'div', null, 'message-dialog-body');
  add(dialogBody, 'span', null, 'message-dialog-flourishes').setAttribute('aria-hidden', 'true');
  const message = add(dialogBody, 'p', 'effect-message');
  dialog.setAttribute('aria-labelledby', dialogTitle.id);
  dialog.setAttribute('aria-describedby', message.id);
  const form = add(dialogBody, 'form');
  form.method = 'dialog';
  const close = add(form, 'button');
  close.textContent = label('close');
  close.type = 'submit';

  function syncOverflow() {
    more.hidden = !captionField.textContent || captionField.scrollHeight <= captionField.clientHeight + 1;
  }
  const observer = new ResizeObserver(syncOverflow);
  observer.observe(captionField);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  document.fonts?.addEventListener('loadingdone', syncOverflow, { signal });
  more.addEventListener('click', () => {
    if (dialog.open || more.hidden || !canOpenEffect()) return;
    dialogTitle.textContent = title.textContent;
    message.textContent = captionField.textContent;
    openDialog(dialog);
  }, { signal });
  dialog.addEventListener('close', () => focusForKeyboard(more), { signal });

  function setDuration(value) {
    durationField.textContent = translateText(value ?? '');
  }

  function setDetails({ name = '', duration = '', location = '', count = '', caption = '' } = {}) {
    title.textContent = translateText(name);
    title.title = title.textContent;
    if (title.textContent) container.setAttribute('aria-labelledby', title.id);
    else container.removeAttribute('aria-labelledby');
    setDuration(duration);
    locationField.textContent = translateText(location);
    countValue.textContent = count;
    captionField.textContent = translateText(caption);
    syncOverflow();
  }

  return { setDetails, setDuration, countField, countValue };
}
