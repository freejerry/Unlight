import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { coreMime } from './fluid2/core-paths.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const read = path => readFileSync(resolve(root, path));
const sha = data => createHash('sha256').update(data).digest('hex');

export function buildAssets(output = resolve(root, 'fluid2')) {
  const paths = ['fluid2', 'public', 'source-login'].flatMap(folder =>
    readdirSync(resolve(root, folder), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => resolve(entry.parentPath ?? entry.path, entry.name).slice(root.length).replaceAll('\\', '/'))
  ).filter(coreMime).sort();
  const files = paths.map(path => {
    const bytes = read(path);
    return ['/' + path, bytes.length, sha(bytes)];
  });
  if (!files.length) throw new Error('No fluid2 assets found');
  const list = JSON.stringify(files);
  writeFileSync(resolve(output, 'core-files.json'), list);
  const unique = new Map(files.map(([, bytes, hash]) => [hash, bytes]));
  const size = [...unique.values()].reduce((a, b) => a + b, 0);
  console.log(`fluid2: ${files.length} paths, ${unique.size} files, ${size} bytes`);

  // Keep the large game dialogue tables out of the title's language gate.
  const text = ['index.html', 'login-entry.js', 'login.js', 'news.js', 'error-strings.js',
    'stage.js', 'cache-clear.js', 'news-feed.js', 'announce.js'].map(p => read('fluid2/' + p).toString()).join('\n')
    + read('public/news.xml');
  for (const lang of ['en', 'ja']) {
    const { strings, patterns } = JSON.parse(read('source-login/i18n/' + lang + '.json'));
    const titleStrings = Object.fromEntries(Object.entries(strings).filter(([key]) => text.includes(key)));
    writeFileSync(resolve(output, 'title-' + lang + '.json'), JSON.stringify({ strings: titleStrings, patterns }));
  }
  return sha(list);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildAssets();
