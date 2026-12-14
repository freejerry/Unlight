// Title: the original event_title art and vector logo, the Login/Register panel and News, laid out for any window.
import { registerAccount, SessionError, startSession } from '/session.js';
import { readNews } from '/news.js';
import { h } from '../lib/dom.js';
import { loadVectorArt } from '/source-login/vector-art.js';
import { playScene, sound } from '../lib/audio.js';
import { alertDialog } from '../lib/dialog.js';
import { layout, onLayout } from '../lib/layout.js';

const FIELD = /^[A-Za-z0-9_.\-]{1,16}$/;
const failureMessages = {
  credentials: '認證失敗',
  network: '無法連線至遊戲服務。請稍後再試。',
  timeout: '遊戲服務未及時回覆。請再試一次。',
  protocol: '無法驗證遊戲服務的回覆。請再試一次。',
  cancelled: '登入已取消。',
  expired: '工作階段已逾時。請重新登入。',
  locked: '帳號已被鎖定。',
  'double-login': '已從其他地方登入。',
};
const registrationFailures = {
  ...failureMessages,
  cancelled: '建立帳號已取消。',
  'account-register-invalid': '請確認帳號和密碼的格式。',
  'account-name-taken': '此帳號名稱已有人使用。',
  'account-register-rejected': '遊戲服務未接受這次建立帳號。',
  'account-register-uncertain': '尚未確認帳號是否已建立。請先嘗試登入。',
};

// The title background (event_title's picture) and the logo's vector frame, as baked for the classic title.
const TITLE_ART = '/source-login/title-art/';
let logoArt = null;
const loadLogo = () => (logoArt ??= loadVectorArt(`${TITLE_ART}logo.json`).catch(() => { logoArt = null; throw new Error('logo'); }));

export function mountTitle(host, { signal, onSession, notice }) {
  playScene('title');
  const back = h('div.title-art', { 'aria-hidden': 'true' }, h('div.title-art-fill'), h('div.title-art-main'));
  const logo = h('canvas.title-logo', { 'aria-label': 'Unlight', role: 'img' });
  const username = h('input.input#fluid-username', { type: 'text', autocomplete: 'username', autocapitalize: 'off', spellcheck: false, maxLength: 16, required: true });
  const email = h('input.input#fluid-email', { type: 'email', autocomplete: 'email', maxLength: 64 });
  const password = h('input.input#fluid-password', { type: 'password', autocomplete: 'current-password', maxLength: 16, required: true });
  const confirm = h('input.input#fluid-confirm', { type: 'password', autocomplete: 'new-password', maxLength: 16 });
  const submit = h('button.btn.flex.title-submit', { type: 'submit' }, 'Login');
  const toggle = h('button.title-toggle.display', { type: 'button' }, 'Create New Account');
  const status = h('p.title-status', { role: 'status' });
  const heading = h('h1.flex-panel-title', null, 'Login');
  const emailRow = h('label.field.title-field', { for: 'fluid-email', hidden: true }, h('span', null, 'Email:'), email);
  const confirmRow = h('label.field.title-field', { for: 'fluid-confirm', hidden: true }, h('span', null, '確認'), confirm);
  const form = h('form.flex-panel.title-login', { novalidate: true, 'aria-labelledby': 'fluid-login-title' },
    heading,
    h('div.flex-panel-body', null,
      h('label.field.title-field', { for: 'fluid-username' }, h('span', null, 'Name:'), username),
      emailRow,
      h('label.field.title-field', { for: 'fluid-password' }, h('span', null, 'Pass:'), password),
      confirmRow,
      h('div.title-actions', null, submit, toggle),
      status));
  heading.id = 'fluid-login-title';
  const newsBody = h('div.title-news-body', { tabindex: '0' }, h('p.dim', null, '正在讀取最新消息…'));
  const news = h('section.glass.title-news', { 'aria-label': 'News' },
    h('header', null, 'News', h('span.spacer'), h('button.icon-btn.title-news-toggle', { type: 'button', 'aria-label': '收合消息', on: { click: () => news.toggleAttribute('data-collapsed') } }, '–')),
    newsBody);
  const footer = h('p.title-copyright', null, 'Copyright 2019 CPA All Rights Reserved. · Unlight 原作 CPA · ',
    h('a', { href: 'https://creativecommons.org/licenses/by-nd/4.0/', rel: 'license' }, 'CC BY-ND 4.0'),
    ' · ', h('a', { href: '/source-login/' }, '原版介面'));
  if (layout() !== 'wide') news.dataset.collapsed = '';
  const root = h('section.screen.title', { dataset: { mode: 'login' } }, back, h('div.title-logo-wrap', null, logo), form, news, footer);
  host.append(root);

  let registering = false;
  let pending = null;
  function setMode(next) {
    registering = next;
    root.dataset.mode = next ? 'register' : 'login';
    heading.textContent = next ? 'Register' : 'Login';
    submit.textContent = next ? 'Register' : 'Login';
    toggle.textContent = next ? 'Login Form' : 'Create New Account';
    emailRow.hidden = !next;
    confirmRow.hidden = !next;
    password.autocomplete = next ? 'new-password' : 'current-password';
    status.textContent = '';
  }
  toggle.addEventListener('click', () => { sound('back'); setMode(!registering); });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    sound('back');
    const name = username.value.trim();
    const pass = password.value;
    if (!FIELD.test(name) || !FIELD.test(pass)) {
      await alertDialog('Error', '帳號與密碼請使用 1–16 個英數字、底線、點或連字號。');
      return;
    }
    if (registering && pass !== confirm.value) {
      await alertDialog('Error', '請確認密碼欄位。');
      confirm.focus();
      return;
    }
    const controller = new AbortController();
    pending = controller;
    form.inert = true;
    status.textContent = registering ? '建立帳號中…' : '跟伺服器連接中…';
    try {
      if (registering) {
        await registerAccount(name, pass, { signal: controller.signal });
        await alertDialog('Information', '登錄完畢');
        status.textContent = '跟伺服器連接中…';
      }
      const session = await startSession(name, pass, { signal: controller.signal });
      password.value = '';
      confirm.value = '';
      if (!signal.aborted) onSession(session);
    } catch (error) {
      const table = registering ? registrationFailures : failureMessages;
      const kind = error instanceof SessionError && Object.hasOwn(table, error.kind) ? error.kind : 'network';
      let message = table[kind];
      if ((kind === 'account-name-taken' || kind === 'account-register-rejected') && error.code > 0 && error.code <= 7) {
        const details = ['「名字無效」', '「郵件地址無效」', '無法與伺服器連線。請按下更新鈕,重新登錄。']
          .filter((_, index) => error.code & (1 << index));
        message = ['在以下的註冊項目裏有錯誤', ...details].join('\n');
      }
      status.textContent = '';
      if (!registering) password.value = '';
      await alertDialog('Error', message);
      (kind === 'account-name-taken' ? username : password).focus();
    } finally {
      pending = null;
      form.inert = false;
    }
  });

  // Art: the JPEG fills the window twice, once blurred to cover any shape and once whole on top.
  {
    const url = `${TITLE_ART}event_title.jpg`;
    const probe = new Image();
    probe.src = url;
    probe.decode().then(() => {
      if (signal.aborted) return;
      for (const layer of back.children) layer.style.backgroundImage = `url("${url}")`;
      root.dataset.art = 'ready';
    }, () => {});
  }
  const drawLogo = async () => {
    const box = logo.parentElement.getBoundingClientRect();
    const scale = Math.max(0.5, Math.min(4, (box.width * devicePixelRatio) / 560));
    try {
      const frame = (await loadLogo()).rasterize(0, { scale });
      if (signal.aborted) return;
      logo.width = frame.width;
      logo.height = frame.height;
      logo.getContext('2d').drawImage(frame.image, 0, 0);
      logo.style.aspectRatio = `${frame.width} / ${frame.height}`;
      root.dataset.logo = 'ready';
    } catch { /* The title stays usable without the logo. */ }
  };
  requestAnimationFrame(drawLogo);
  let resizeTimer;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawLogo, 250); };
  addEventListener('resize', onResize);
  onLayout(() => requestAnimationFrame(drawLogo), signal);

  void fetch('/public/news.xml', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) })
    .then(response => (response.ok ? response.text() : Promise.reject(new Error(response.status))))
    .then(text => {
      const content = readNews(text);
      newsBody.replaceChildren(content.textContent.trim() ? content : h('p.dim', null, '目前沒有最新消息。'));
    })
    .catch(() => newsBody.replaceChildren(h('p.dim', null, '暫時無法讀取最新消息。')));

  signal.addEventListener('abort', () => {
    pending?.abort();
    removeEventListener('resize', onResize);
    root.dataset.leaving = '';
    setTimeout(() => root.remove(), 400);
  }, { once: true });
  if (notice) void alertDialog('Error', notice);
  requestAnimationFrame(() => username.focus({ preventScroll: true }));
  return root;
}
