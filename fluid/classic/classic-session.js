// Runs inside the classic frame. Signing in returns the session the framing page already holds (scoped to the frame),
// so the classic client never opens a second connection.
const bridge = () => window.parent.fluidClassicBridge;

export async function classicStartSession(_username, _password, { signal, onAuthSent, onAuthenticated } = {}) {
  const current = bridge();
  if (!current?.session) throw new (window.parent.fluidSessionModule.SessionError)('network');
  signal?.throwIfAborted();
  try { onAuthSent?.(); } catch { /* presentation only */ }
  try { void Promise.resolve(onAuthenticated?.()).catch(() => {}); } catch { /* presentation only */ }
  return current.session;
}

export async function classicRegisterAccount() {
  throw new (window.parent.fluidSessionModule.SessionError)('account-register-rejected');
}
