import { assetKey, installedCatalog, publishCatalog, savedHashes, saveFile, stageCatalog } from './core-store.js';

const listURL = '/fluid2/core-files.json';
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
const digest = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));

async function fetchBytes(path, signal, size, received) {
  // The worker must not localize this request or return the previous version.
  const response = await fetch(path, {
    cache: 'no-store', redirect: 'error', headers: { 'X-Unlight-Install': '1' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!response.ok) throw new Error(`Asset HTTP ${response.status}`);
  if (!received) return response.arrayBuffer();
  if (!response.body) {
    const body = await response.arrayBuffer();
    received(body.byteLength);
    return body;
  }
  // Measure the incoming chunks, including long audio files, before verification
  // and storage. The known decoded size lets us keep just one buffer per file.
  const reader = response.body.getReader();
  const data = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > size) {
        await reader.cancel();
        throw new Error('Oversized asset');
      }
      data.set(value, offset);
      offset += value.byteLength;
      received(value.byteLength);
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== size) throw new Error('Incomplete asset');
  return data.buffer;
}

// A transient connection drop during a large install should cost a retry of
// one file. Never retry quota failures or accept a mismatched response.
async function fetchFile(file, signal, received) {
  for (let attempt = 0; ; attempt++) {
    try {
      const bytes = await fetchBytes(file.path, signal, file.size, received);
      if (bytes.byteLength !== file.size || await digest(bytes) !== file.hash) throw new Error('Invalid asset');
      return bytes;
    } catch (error) {
      if (attempt === 2 || signal.aborted || !navigator.onLine) throw error;
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
      signal.throwIfAborted();
    }
  }
}

export function planFiles(files, saved) {
  const missing = new Map();
  const unique = new Set();
  const paths = new Set();
  let bytes = 0;
  if (!Array.isArray(files) || !files.length) throw new Error('Empty file list');
  for (const [path, size, hash] of files) {
    if (!/^\/(fluid2|source-login|public)\/[\w./-]+$/.test(path) || path.includes('..') ||
        !Number.isSafeInteger(size) || size < 0 || !/^[a-f\d]{64}$/.test(hash) || paths.has(assetKey(path))) {
      throw new Error('Invalid file list');
    }
    paths.add(assetKey(path));
    unique.add(hash);
    if (saved.has(hash) || missing.has(hash)) continue;
    missing.set(hash, { path, size, hash });
    bytes += size;
  }
  return { missing: [...missing.values()], bytes, obsolete: [...saved].filter(hash => !unique.has(hash)) };
}

export async function inspectAssets(signal) {
  const version = document.querySelector('meta[name="unlight-core-files"]')?.content;
  const current = await installedCatalog();
  let catalog = version && current?.version === version ? current : await installedCatalog('pending');
  const needsList = !version || catalog?.version !== version;
  if (needsList) {
    const body = await fetchBytes(listURL, signal);
    const stamp = await digest(body);
    if (version && stamp !== version) throw new Error('File list changed during login');
    catalog = { version: stamp, files: JSON.parse(new TextDecoder().decode(body)) };
  }
  const plan = planFiles(catalog.files, new Set(await savedHashes()));
  if (needsList && version) await stageCatalog(catalog);
  return { ...plan, catalog, changed: current?.version !== catalog.version, updating: !!current };
}

// Each write is its own checkpoint. With bounded concurrency, a slow download
// never needs to hold the entire library (or thousands of open requests) in RAM.
export async function installAssets(plan, signal, progress, received) {
  const stop = new AbortController();
  const active = AbortSignal.any([signal, stop.signal]);
  let next = 0, done = 0;
  async function download() {
    while (next < plan.missing.length) {
      active.throwIfAborted();
      const file = plan.missing[next++];
      // Checkpoint each verified file before reporting it as downloaded.
      const bytes = await fetchFile(file, active, received);
      await saveFile(file.hash, bytes);
      done += file.size;
      progress?.(done);
    }
  }
  const jobs = Array.from({ length: Math.min(6, plan.missing.length) }, download);
  try {
    await Promise.all(jobs);
  } catch (error) {
    stop.abort();
    await Promise.allSettled(jobs);
    throw error;
  }
  active.throwIfAborted();
  if (plan.changed || plan.obsolete.length) await publishCatalog(plan.catalog, plan.obsolete);
}
