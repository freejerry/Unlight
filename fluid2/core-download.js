import { megabytes } from './asset-preload.js';
import { inspectAssets, installAssets } from './core-assets.js';
import { LANG } from './language.js';
import { openDialog } from './input-focus.js';

const messages = {
  zh: {
    first: '下載遊戲資源', update: '更新遊戲資源',
    size: n => `需下載 ${n} MB`,
    notice: '請保持網路暢通，建議使用 Wi-Fi。\n下載期間請勿關閉 App，以免中斷下載。',
    confirm: '確認', retry: '重試',
    failed: '下載中斷', network: '請確認網路連線後重試。已下載完成的檔案會保留。',
    storage: '儲存空間不足，請先釋出空間再重試。', worker: '無法啟用本機素材庫，請重新開啟 App 後再試。',
  },
  en: {
    first: 'Download game files', update: 'Update game files',
    size: n => `${n} MB to download`, notice: 'Use a stable connection, preferably Wi-Fi.\nKeep the app open to avoid interruptions.',
    confirm: 'Confirm', retry: 'Retry',
    failed: 'Download interrupted', network: 'Check your connection and retry. Completed files are saved.',
    storage: 'Free up storage space and try again.', worker: 'Local storage unavailable. Reopen the app and try again.',
  },
  ja: {
    first: 'ゲームデータのダウンロード', update: 'ゲームデータの更新',
    size: n => `ダウンロード容量 ${n} MB`, notice: '安定した Wi-Fi 環境をおすすめします。\n中断を防ぐため、アプリを閉じないでください。',
    confirm: '確認', retry: '再試行',
    failed: 'ダウンロード中断', network: '通信環境を確認して再試行してください。保存済みのファイルは保持されます。',
    storage: '空き容量を確保して再試行してください。', worker: 'ローカル保存を利用できません。アプリを開き直してください。',
  },
};
const workerURL = new URL('./i18n-sw.js', import.meta.url).href;

// A registration alone does not guarantee the page is controlled by our worker.
// Require its acknowledgement before allowing a single game screen to mount.
async function activateCatalog(version, signal) {
  const worker = navigator.serviceWorker?.controller;
  if (worker?.scriptURL !== workerURL) throw new Error('worker');
  const channel = new MessageChannel();
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  try {
    await new Promise((resolve, reject) => {
      timeout.onabort = () => reject(new Error('worker'));
      channel.port1.onmessage = ({ data }) => data?.version === version ? resolve() : reject(new Error('worker'));
      worker.postMessage({ type: 'unlight-core-ready', lang: LANG }, [channel.port2]);
    });
  } finally {
    timeout.onabort = null;
    channel.port1.close();
  }
}

async function confirmDownload(signal, title, amount, info, label) {
  signal.throwIfAborted();
  const dialog = document.getElementById('core-download');
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('#core-size').textContent = amount;
  dialog.querySelector('#core-notice').textContent = info;
  const button = dialog.querySelector('button');
  button.textContent = label;
  const actions = new AbortController();
  const options = { signal: actions.signal };
  // Older WebViews can dismiss a nested modal even when cancel is prevented.
  // Keep the prompt reachable until the player confirms or the session ends.
  dialog.addEventListener('cancel', event => event.preventDefault(), options);
  dialog.addEventListener('close', () => {
    if (!signal.aborted && !dialog.open) openDialog(dialog);
  }, options);
  try {
    openDialog(dialog);
    await new Promise((resolve, reject) => {
      button.addEventListener('click', () => resolve(), options);
      signal.addEventListener('abort', () => reject(signal.reason), options);
    });
  } finally {
    actions.abort();
    dialog.close();
  }
}

async function prepare(signal, progress) {
  const m = messages[LANG];
  for (;;) {
    try {
      if (navigator.serviceWorker?.controller?.scriptURL !== workerURL || !globalThis.indexedDB || !crypto.subtle) {
        throw new Error('worker');
      }
      const plan = await inspectAssets(signal);
      let transfer;
      if (plan.bytes) {
        const estimate = await navigator.storage?.estimate?.().catch(() => null);
        if (estimate && estimate.quota - estimate.usage < plan.bytes) throw new DOMException('Storage', 'QuotaExceededError');
        await confirmDownload(signal, plan.updating ? m.update : m.first, m.size(megabytes(plan.bytes)), m.notice, m.confirm);
        void navigator.storage?.persist?.().catch(() => {});
        transfer = progress.startDownload(plan.bytes, plan.missing.length);
      }
      await installAssets(plan, signal, transfer?.saved, transfer?.received);
      await activateCatalog(plan.catalog.version, signal);
      return;
    } catch (error) {
      signal.throwIfAborted();
      const info = error.name === 'QuotaExceededError' ? m.storage : error.message === 'worker' ? m.worker : m.network;
      await confirmDownload(signal, m.failed, '', info, m.retry);
    } finally {
      progress.endDownload();
    }
  }
}

export function prepareCoreAssets(signal, progress) {
  return navigator.locks
    ? navigator.locks.request('unlight-fluid2-core', { signal }, () => prepare(signal, progress))
    : prepare(signal, progress);
}
