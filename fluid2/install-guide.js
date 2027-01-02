import { rememberedLanguage } from './language.js';
import { loadVectorArt } from './vector-art.js';

const share = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9H4v13h16V9h-4M12 15V2m-4 4 4-4 4 4"/></svg>';
const add = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 7v10M7 12h10"/></svg>';
const menu = '<svg viewBox="0 0 24 24" aria-hidden="true"><path stroke-width="4" d="M12 5v.1M12 12v.1M12 19v.1"/></svg>';

const copy = {
  zh: {
    mobile: '請先加入主畫面', desktop: '請先安裝到桌面', computer: '電腦',
    install: '安裝 Unlight2', done: '安裝完成', platforms: '選擇裝置',
    open: '請從主畫面開啟 Unlight2 進入遊戲。', launch: '請從桌面開啟 Unlight2 進入遊戲。',
    fallback: '找不到「加入主畫面」時，請用 Safari 開啟本頁。',
    ios: ['點選瀏覽器的 <b>' + share + '分享</b>', '選擇 <b>' + add + '加入主畫面</b>', '若有「打開為網頁 App」請開啟，再點 <b>加入</b>'],
    android: ['在 Chrome 點選右上角 <b>' + menu + '更多</b>', '選擇 <b>加到主畫面</b> 或 <b>安裝並建立捷徑</b>', '點選 <b>安裝</b> 並確認'],
    mac: ['用 Safari 開啟本頁', '從 <b>檔案</b> 選單選擇 <b>加入 Dock 中</b>', '按一下 <b>加入</b>，在 Dock 找到遊戲圖示'],
    pc: ['用 Chrome 開啟本頁，點選右上角 <b>' + menu + '更多</b>', '選擇 <b>投放、儲存及分享</b>', '選擇 <b>將頁面安裝為應用程式</b> 並確認'],
  },
  en: {
    mobile: 'Add to your Home Screen', desktop: 'Install on your desktop', computer: 'Desktop',
    install: 'Install Unlight2', done: 'Installed', platforms: 'Choose a device',
    open: 'Open Unlight2 from your Home Screen to play.', launch: 'Open the Unlight2 app to play.',
    fallback: 'If Add to Home Screen is missing, open this page in Safari.',
    ios: ['In your browser, tap <b>' + share + 'Share</b>', 'Tap <b>' + add + 'Add to Home Screen</b>', 'Enable <b>Open as Web App</b> if shown, then tap <b>Add</b>'],
    android: ['Open this page in Chrome and tap <b>' + menu + 'More</b>', 'Choose <b>Add to Home screen</b>', 'Tap <b>Install</b> and confirm'],
    mac: ['Open this page in Safari', 'Choose <b>File → Add to Dock</b>', 'Click <b>Add</b> to place the app in the Dock'],
    pc: ['Open this page in Chrome and click <b>' + menu + 'More</b>', 'Choose <b>Cast, save, and share</b>', 'Select <b>Install page as app</b> and confirm'],
  },
  ja: {
    mobile: 'ホーム画面に追加', desktop: 'デスクトップにインストール', computer: 'パソコン',
    install: 'Unlight2 をインストール', done: 'インストール完了', platforms: '端末を選択',
    open: 'ホーム画面から Unlight2 を起動してください。', launch: 'Unlight2 アプリを起動してください。',
    fallback: '「ホーム画面に追加」がない場合は Safari で開いてください。',
    ios: ['ブラウザの<b>' + share + '共有</b>をタップ', '<b>' + add + 'ホーム画面に追加</b>をタップ', '「Webアプリとして開く」があればオンにして<b>追加</b>'],
    android: ['Chrome でこのページを開き、右上の <b>' + menu + 'メニュー</b>をタップ', '<b>ホーム画面に追加</b>を選択', '<b>インストール</b>をタップして確認'],
    mac: ['Safari でこのページを開く', '<b>ファイル → Dock に追加</b>を選択', '<b>追加</b>をクリックして Dock に登録'],
    pc: ['Chrome でこのページを開き、右上の <b>' + menu + 'メニュー</b>をクリック', '<b>キャスト、保存、共有</b>を選択', '<b>ページをアプリとしてインストール</b>を選択して確認'],
  },
};

const lang = rememberedLanguage() || navigator.language.split('-')[0];
const t = copy[lang] || copy.zh;
document.documentElement.lang = t === copy.zh ? 'zh-Hant-TW' : lang;
const mac = /Mac/.test(navigator.platform);
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (mac && navigator.maxTouchPoints > 1);
const safari = /Version\/.+Safari\//.test(navigator.userAgent) && !/CriOS|EdgiOS|FxiOS/.test(navigator.userAgent);
const device = ios ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'desktop';

export function showGuide() {
  document.body.innerHTML = `
    <main>
      <div class="art"><div class="logo" aria-hidden="true">UNLIGHT</div></div>
      <section aria-labelledby="heading">
        <h1 id="heading"></h1>
        <button class="install" hidden>${t.install}</button>
        <div class="platforms" role="group" aria-label="${t.platforms}">
          <button data-device="ios">iPhone / iPad</button>
          <button data-device="android">Android</button>
          <button data-device="desktop">${t.computer}</button>
        </div>
        <ol></ol>
        <p class="fallback" hidden>${t.fallback}</p>
        <footer role="status"><img width="44" height="44" src="/fluid/pwa/apple-touch-icon.png" alt=""><span></span></footer>
      </section>
    </main>`;
  const buttons = document.querySelectorAll('[data-device]');
  const install = document.querySelector('.install');
  let selected = device;
  let direct = window.top === window && typeof navigator.install === 'function';
  let prompt;
  let installed = false;

  function render() {
    const desktop = selected === 'desktop';
    const steps = desktop ? (mac && !ios && safari ? t.mac : t.pc) : t[selected];
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.device === selected));
    document.querySelector('h1').textContent = installed ? t.done : desktop ? t.desktop : t.mobile;
    document.querySelector('.platforms').hidden = installed;
    document.querySelector('ol').hidden = installed;
    document.querySelector('ol').innerHTML = steps.map(step => `<li><span>${step}</span></li>`).join('');
    document.querySelector('.fallback').hidden = installed || selected !== 'ios' || safari;
    install.hidden = installed || device !== selected || !(direct || prompt);
    document.querySelector('footer span').textContent = desktop ? t.launch : t.open;
  }

  function complete() {
    installed = true;
    selected = device;
    prompt = null;
    render();
  }

  for (const button of buttons) button.onclick = () => {
    selected = button.dataset.device;
    render();
  };
  install.onclick = async () => {
    install.disabled = true;
    try {
      if (direct) {
        await navigator.install();
        complete();
      } else if (prompt) {
        const event = prompt;
        prompt = null;
        await event.prompt();
        // Only appinstalled confirms completion for this one-shot prompt.
      }
    } catch (error) {
      // Keep manual steps on failure. Never prompt again without a new tap.
      if (error.name !== 'AbortError') direct = false;
    } finally {
      install.disabled = false;
      render();
    }
  };
  render();

  // Use the title's existing butterfly wordmark, with light lettering on the dark backdrop.
  loadVectorArt('/source-login/title-art/logo.json', {
    prepareFrame: frame => ({ ...frame, svg: frame.svg.replaceAll('#251f1c', '#f9eed6').replaceAll('#efefef', '#c0a37d') }),
  }).then(logo => document.querySelector('.logo').replaceChildren(logo.rasterize(0).image))
    .catch(() => { /* Keep the text fallback. */ });

  return {
    offer(event) { prompt = event; render(); },
    complete,
  };
}
