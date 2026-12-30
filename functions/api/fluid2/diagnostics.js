import {
  DIAGNOSTIC_EVENTS, DIAGNOSTIC_FILES, DIAGNOSTIC_MAX_AGE, DIAGNOSTIC_STEPS, DIAGNOSTIC_TRAIL_LIMIT,
  DISPLAY_MODES, NAVIGATION_TYPES, QUEST_SCREENS,
} from '../../../fluid2/diagnostic-events.js';

const bodyLimit = 4096;
const releasePattern = /^\d{4}\.\d{1,2}\.\d{1,2}\.\d{1,8}$/;
const headers = { 'cache-control': 'no-store' };

async function readReport(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(bodyLimit);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
      if (length + value.length > bodyLimit) {
        void reader.cancel().catch(() => {});
        throw new RangeError('Diagnostic report too large');
      }
      bytes.set(value, length);
      length += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

function sentryEndpoint(dsn) {
  const address = new URL(dsn);
  const path = address.pathname.match(/^(.*)\/(\d+)\/?$/);
  if (address.protocol !== 'https:' || !address.username || address.password || !path || address.search || address.hash) {
    throw new TypeError('Invalid Sentry DSN');
  }
  const endpoint = new URL(address.origin);
  endpoint.pathname = `${path[1]}/api/${path[2]}/envelope/`;
  return endpoint;
}

function sourceLocation(frame) {
  if (!DIAGNOSTIC_FILES.has(frame?.file) || !Number.isInteger(frame.line) || frame.line < 1 || frame.line > 1_000_000) return;
  return { file: frame.file, line: frame.line,
    ...(Number.isInteger(frame.column) && frame.column >= 0 && frame.column <= 1_000_000 ? { column: frame.column } : {}) };
}

export async function onRequestPost({ request, env }) {
  const respond = status => new Response(null, { status, headers });
  if (request.headers.get('origin') !== new URL(request.url).origin) return respond(403);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return respond(415);
  const dsn = env.FLUID2_SENTRY_DSN?.trim();
  if (!dsn) return respond(204);
  if (Number(request.headers.get('content-length')) > bodyLimit) return respond(413);

  let report;
  try { report = await readReport(request); }
  catch (error) { return respond(error instanceof RangeError ? 413 : 400); }
  if (!report || typeof report.kind !== 'string' || !Object.hasOwn(DIAGNOSTIC_EVENTS, report.kind) || !QUEST_SCREENS.has(report.screen)
      || !DISPLAY_MODES.has(report.displayMode) || !NAVIGATION_TYPES.has(report.navigationType)
      || typeof report.id !== 'string' || !/^[0-9a-f]{32}$/.test(report.id)
      || !Array.isArray(report.trail) || report.trail.length > DIAGNOSTIC_TRAIL_LIMIT) return respond(400);

  const now = Date.now();
  const frame = sourceLocation(report.frame);
  const breadcrumbs = report.trail.flatMap(entry => {
    if (!Array.isArray(entry)) return [];
    const [step, timestamp] = entry;
    if (!DIAGNOSTIC_STEPS.has(step) || !Number.isSafeInteger(timestamp)
        || timestamp < now - DIAGNOSTIC_MAX_AGE || timestamp > now + 60_000) return [];
    return [{ category: 'fluid2.quest', message: step, timestamp: timestamp / 1000 }];
  });
  const validRelease = value => typeof value === 'string' && releasePattern.test(value);
  const event = {
    event_id: report.id,
    timestamp: Number.isSafeInteger(report.timestamp) && report.timestamp >= now - DIAGNOSTIC_MAX_AGE
      && report.timestamp <= now + 60_000 ? report.timestamp / 1000 : now / 1000,
    platform: 'javascript',
    logger: 'fluid2.quest',
    level: report.kind === 'quest-script-error' || report.kind === 'quest-unhandled-rejection' ? 'error' : 'warning',
    logentry: { formatted: DIAGNOSTIC_EVENTS[report.kind] },
    fingerprint: ['fluid2', report.kind, ...(frame ? [frame.file, String(frame.line)] : [])],
    ...(validRelease(report.release) ? { release: `fluid2@${report.release}` } : {}),
    tags: { screen: report.screen, navigation_type: report.navigationType, display_mode: report.displayMode },
    breadcrumbs: { values: breadcrumbs },
    contexts: { quest_page: {
      ...(validRelease(report.previousRelease) ? { previous_release: report.previousRelease } : {}),
      ...(frame ? { source_file: frame.file, source_line: frame.line, source_column: frame.column } : {}),
    } },
  };
  let endpoint;
  try { endpoint = sentryEndpoint(dsn); }
  catch {
    console.warn('Fluid2 diagnostics: invalid Sentry DSN');
    return respond(503);
  }
  try {
    const body = [JSON.stringify({ event_id: event.event_id, dsn }), '{"type":"event"}', JSON.stringify(event)].join('\n');
    const response = await fetch(endpoint.href, {
      method: 'POST',
      headers: { 'content-type': 'application/x-sentry-envelope' },
      body,
      // Older Pages runtimes reject 'error'. The status check below rejects redirect responses.
      redirect: 'manual',
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok && response.status !== 429) console.warn('Fluid2 diagnostics: Sentry returned HTTP', response.status);
    return respond(response.ok ? 204 : response.status === 429 ? 429 : 503);
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? 'timeout' : error instanceof TypeError ? 'type error' : 'other error';
    console.warn('Fluid2 diagnostics: Sentry request failed', reason);
    return respond(503);
  }
}
