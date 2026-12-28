const pendingLogout = 'fluid2-device-logout-pending';

function savedLogout(value) {
  try {
    if (value === undefined) return localStorage.getItem(pendingLogout) === '1';
    if (value) localStorage.setItem(pendingLogout, '1');
    else localStorage.removeItem(pendingLogout);
  } catch { /* Storage is optional, including in private browsing. */ }
}

async function requestSession(action, signal, ticket) {
  return fetch('/api/fluid2/session', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, ticket }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000),
  });
}

export async function requestResumeTicket(signal) {
  if (savedLogout()) {
    await finishLogout(signal);
    return null;
  }
  const response = await requestSession('resume', signal);
  if (response.status === 204) return null;
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) {
    throw new Error('Session service unavailable.');
  }
  const { ticket, supports_takeover } = await response.json();
  if (!/^[0-9a-f]{64}$/.test(ticket)) throw new Error('Invalid session response.');
  return { ticket, supportsTakeover: supports_takeover === true };
}

async function retrySessionRequest(request, signal) {
  try {
    return await request();
  } catch {
    signal?.throwIfAborted();
    return request();
  }
}

export async function enrolDevice(ticket, signal) {
  const deadline = AbortSignal.timeout(10000);
  const enrolSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const response = await retrySessionRequest(async () => {
    const result = await requestSession('enrol', enrolSignal, ticket);
    if (result.status >= 500) throw new Error('Session service unavailable.');
    return result;
  }, enrolSignal);
  if (response.status !== 204) return false;
  savedLogout(false);
  // The cookie is HttpOnly. A new request confirms the browser accepted and sent it.
  return Boolean(await retrySessionRequest(() => requestResumeTicket(enrolSignal), enrolSignal));
}

async function finishLogout(signal) {
  const response = await requestSession('logout', signal);
  if (response.status !== 204) throw new Error('Could not revoke device session.');
  savedLogout(false);
}

export async function revokeDevice() {
  savedLogout(true);
  await finishLogout();
}
