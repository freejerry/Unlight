// Answers /api queries from a static build with web-client/static-api.js, for check_static_api.py.
// Usage: node static_api_answers.mjs <site directory>  (reads a JSON array of "path?query" strings on stdin)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { answer, installStaticApi, tableReader } from '../../web-client/static-api.js';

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

globalThis.location = new URL('https://static-api.test/');
const sessionResponse = new Response(null, { status: 204 });
globalThis.fetch = async (input, options) => {
  assert.equal(String(input instanceof Request ? new URL(input.url).pathname : input), '/api/fluid2/session');
  assert.equal(options?.method ?? input.method, 'POST');
  return sessionResponse;
};
installStaticApi();
assert.equal(await fetch('/api/fluid2/session', { method: 'POST' }), sessionResponse);
assert.equal(await fetch(new Request(new URL('/api/fluid2/session', location), { method: 'POST' })), sessionResponse);

process.stdout.write(JSON.stringify(results));
