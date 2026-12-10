// Answers /api queries from a static build with web-client/static-api.js, for check_static_api.py.
// Usage: node static_api_answers.mjs <site directory>  (reads a JSON array of "path?query" strings on stdin)
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { answer, tableReader } from '../../web-client/static-api.js';

const site = pathToFileURL(`${process.argv[2].replace(/\/?$/, '/')}static-api/`);
const read = async url => {
  try {
    const body = await readFile(url);
    return { ok: true, json: async () => JSON.parse(body.toString('utf8')) };
  } catch {
    return { ok: false };
  }
};
const table = tableReader(site, read);
let input = '';
for await (const chunk of process.stdin) input += chunk;
const results = [];
for (const request of JSON.parse(input)) {
  const [path, search = ''] = request.split('?');
  results.push(await answer(path.replace(/^\/api\//, ''), search, table));
}
process.stdout.write(JSON.stringify(results));
