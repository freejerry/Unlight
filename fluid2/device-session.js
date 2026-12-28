let enabled = false;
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

export function canEnrolDevice() {
  return enabled;
}

export async function requestResumeTicket(signal) {
  if (savedLogout()) {
    await finishLogout(signal);
    return null;
  }
  const response = await requestSession('resume', signal);
  if (response.status === 404 || response.status === 405 || response.status === 403) return null;
  if (!response.ok) throw new Error('Session service unavailable.');
  if (response.status === 204) {
    enabled = true;
    return null;
  }
  if (!response.headers.get('content-type')?.startsWith('application/json')) return null;
  const { ticket } = await response.json();
  if (!/^[0-9a-f]{64}$/.test(ticket)) throw new Error('Invalid session response.');
  enabled = true;
  return ticket;
}

export async function enrolDevice(ticket, signal) {
  const response = await requestSession('enrol', signal, ticket);
  if (response.status === 204) savedLogout(false);
  return response.status === 204;
}

async function finishLogout(signal) {
  const response = await requestSession('logout', signal);
  if (response.status !== 204) throw new Error('Could not revoke device session.');
  savedLogout(false);
  enabled = true;
}

export async function revokeDevice() {
  if (!enabled) return;
  savedLogout(true);
  await finishLogout();
}
