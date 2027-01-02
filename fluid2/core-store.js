// Content-addressed bytes survive page/worker restarts. The catalog is published in
// one transaction only after every referenced file has been verified and committed.
let connection;
async function database() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('unlight-fluid2-core', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('files');
        request.result.createObjectStore('catalog');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => { connection = undefined; };
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
    }).catch(error => { connection = undefined; throw error; });
  }
  return connection;
}

async function transaction(stores, mode, run) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    tx.onabort = () => reject(tx.error ?? new Error('Core storage unavailable'));
    tx.oncomplete = () => resolve(request?.result);
    const request = run(tx);
  });
}

export const installedCatalog = (key = 'active') => transaction('catalog', 'readonly', tx => tx.objectStore('catalog').get(key));
export const stageCatalog = catalog => transaction('catalog', 'readwrite', tx => tx.objectStore('catalog').put(catalog, 'pending'));
export const savedHashes = () => transaction('files', 'readonly', tx => tx.objectStore('files').getAllKeys());
export const savedFile = hash => transaction('files', 'readonly', tx => tx.objectStore('files').get(hash));
export const saveFile = (hash, bytes) => transaction('files', 'readwrite', tx => tx.objectStore('files').put(bytes, hash));

export function publishCatalog(catalog, obsolete) {
  return transaction(['catalog', 'files'], 'readwrite', tx => {
    const files = tx.objectStore('files');
    for (const hash of obsolete) files.delete(hash);
    tx.objectStore('catalog').delete('pending');
    return tx.objectStore('catalog').put(catalog, 'active');
  });
}

// _redirects maps shared /fluid2/ art directories to their /source-login/ originals.
export const assetKey = path => path.replace(/^\/fluid2\//, '/source-login/');
