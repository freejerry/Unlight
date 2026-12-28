const cookieName = '__Host-unlight-fluid2';

export async function onRequestPost({ request, env }) {
  const origin = new URL(request.url).origin;
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (request.headers.get('origin') !== origin) return new Response(null, { status: 403, headers });
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, { status: 415, headers });
  }
  const body = await request.text();
  if (body.length > 2048) return new Response(null, { status: 413, headers });
  const cookie = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(`${cookieName}=`));
  const forwarded = { 'content-type': 'application/json', origin };
  if (cookie) forwarded.cookie = cookie;
  try {
    const gateway = env.FLUID2_SESSION_ORIGIN || 'https://unlight-gateway.onrender.com';
    const result = await fetch(new URL('/api/fluid2/session', gateway), {
      method: 'POST', body, headers: forwarded, redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    const setCookie = result.headers.get('set-cookie');
    if (setCookie?.startsWith(`${cookieName}=`)) headers.set('set-cookie', setCookie);
    if (result.headers.get('content-type')?.startsWith('application/json')) {
      headers.set('content-type', 'application/json');
    }
    return new Response(result.body, { status: result.status, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
