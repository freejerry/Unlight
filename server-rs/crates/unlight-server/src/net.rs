//! Connection handling shared by every service (`protocol/ulserver.rb`).
//!
//! Each TCP connection runs in one task that owns the service's connection
//! state, so handlers run one at a time per connection like EventMachine's
//! callbacks. Other connections reach it through a control channel (used for
//! push-out on double login and the periodic keep-alive).

use std::future::Future;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};
use unlight_protocol::{data2command, encode_server_frame, Crypt, Inbound};

use crate::constants::COMMAND_ERROR_MAX;

static NEXT_CONN_ID: AtomicU64 = AtomicU64::new(1);

/// Sent with a push-out to the connection being pushed out. Ruby's `login`
/// runs the old connection's `pushout` (its logout) before `regist_connection`
/// of the new one; the new connection waits until the old one has handled the
/// push-out and dropped this (also when the old connection is already gone).
#[derive(Debug)]
pub struct Ack(tokio::sync::oneshot::Sender<String>);

impl Ack {
    /// The old connection's `logout` raised: the exception goes on in the
    /// pushing connection's login, as the call did in the original.
    pub fn raise(self, msg: String) {
        let _ = self.0.send(msg);
    }
}

/// An `Ack` and the future that resolves once it was dropped (`None`) or
/// raised (the exception's message).
pub fn ack_pair() -> (Ack, impl Future<Output = Option<String>>) {
    let (tx, rx) = tokio::sync::oneshot::channel();
    (Ack(tx), async move { rx.await.ok() })
}

/// How the process was told to stop: `Signal.trap(:TERM){exit_server}` of
/// `ULServer.setup`, or an `Interrupt` that ends `EM.run`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Stop {
    Running,
    /// SIGTERM: `exit_server`, then the reactor unbinds every connection.
    Term,
    /// SIGINT: the reactor unbinds every connection.
    Interrupt,
}

fn stop_channel() -> &'static watch::Sender<Stop> {
    static STOP: std::sync::OnceLock<watch::Sender<Stop>> = std::sync::OnceLock::new();
    STOP.get_or_init(|| watch::channel(Stop::Running).0)
}

/// Whether a stop signal arrived (the TERM trap runs between two Ruby steps, also during the start).
pub fn stop_requested() -> bool {
    *stop_channel().borrow() != Stop::Running
}

/// Tell every `serve` loop of the process to stop.
pub fn request_stop(how: Stop) {
    // Kept also while no server listens yet (a signal during the start).
    stop_channel().send_replace(how);
}

/// EventMachine 1.2.7 `EventMachine_t::SetRlimitNofile`: the soft RLIMIT_NOFILE becomes `n` (lowered too, when
/// it was higher), the hard limit is raised to `n` when below it; a refused `setrlimit` (no privilege) changes nothing.
pub fn set_rlimit_nofile(n: u64) {
    #[cfg(unix)]
    unsafe {
        let mut rl = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut rl) != 0 {
            return;
        }
        rl.rlim_cur = n as libc::rlim_t;
        if (n as libc::rlim_t) > rl.rlim_max {
            rl.rlim_max = n as libc::rlim_t;
        }
        let _ = libc::setrlimit(libc::RLIMIT_NOFILE, &rl);
    }
}

/// `Signal.trap(:TERM){exit_server}` in `ULServer.setup`: from here a TERM
/// stops the server the way the original does. Before it, Ruby's default
/// handler ends the process at once, as the default action does here.
pub fn install_term_trap() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        // Registered now (not in the task), so a TERM from this point on is kept.
        let Ok(mut term) = signal(SignalKind::terminate()) else { return };
        tokio::spawn(async move {
            if term.recv().await.is_some() {
                request_stop(Stop::Term);
            }
        });
    }
}

/// Wait for SIGINT, USR1, USR2 or ALRM and stop the servers the way the original does.
pub fn spawn_signal_watch() {
    tokio::spawn(async {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{signal, SignalKind};
            // Ruby raises SignalException for USR1, USR2 and ALRM (no trap set): like INT's
            // Interrupt it leaves `EM.run`, whose teardown unbinds every connection.
            let (Ok(mut usr1), Ok(mut usr2), Ok(mut alrm)) =
                (signal(SignalKind::user_defined1()), signal(SignalKind::user_defined2()), signal(SignalKind::alarm()))
            else {
                return;
            };
            tokio::select! {
                _ = tokio::signal::ctrl_c() => request_stop(Stop::Interrupt),
                _ = usr1.recv() => request_stop(Stop::Interrupt),
                _ = usr2.recv() => request_stop(Stop::Interrupt),
                _ = alrm.recv() => request_stop(Stop::Interrupt),
            }
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
            request_stop(Stop::Interrupt);
        }
    });
}

/// An exception outside every `rescue` in a reactor callback: it leaves
/// `EM.run`, and the uncaught exception ends the server process.
/// Set while a handler runs a long synchronous loop: EventMachine's single
/// reactor thread then serves no other connection of the process.
static STALLED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static UNSTALLED: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// Runs `f` on this thread while every other connection of the process
/// waits before its next command, as the blocked reactor makes them wait.
pub fn reactor_stall<T>(f: impl FnOnce() -> T) -> T {
    STALLED.store(true, Ordering::SeqCst);
    let multi = tokio::runtime::Handle::try_current()
        .is_ok_and(|h| h.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread);
    let r = if multi { tokio::task::block_in_place(f) } else { f() };
    STALLED.store(false, Ordering::SeqCst);
    UNSTALLED.notify_waiters();
    r
}

async fn wait_reactor() {
    loop {
        let n = UNSTALLED.notified();
        if !STALLED.load(Ordering::SeqCst) {
            return;
        }
        n.await;
    }
}

/// Test aid, no effect on the wire: with `UL_CMD_TRACE=<file>` every received
/// command is appended there as `service command body_len`, to see which
/// commands a client flow sent.
fn trace_command(service: &str, cmd: u16, len: usize) {
    use std::io::Write;
    static TRACE: std::sync::OnceLock<Option<std::sync::Mutex<std::fs::File>>> = std::sync::OnceLock::new();
    let t = TRACE.get_or_init(|| {
        let path = std::env::var_os("UL_CMD_TRACE")?;
        std::fs::OpenOptions::new().create(true).append(true).open(path).ok().map(std::sync::Mutex::new)
    });
    if let Some(f) = t {
        if let Ok(mut f) = f.lock() {
            // One write per line, so that services sharing the file do not interleave.
            let _ = f.write_all(format!("{service} {cmd} {len}\n").as_bytes());
        }
    }
}

/// Set once an exception left `EM.run`: no callback runs any more, the teardown
/// (`~EventMachine_t` deleting each descriptor) unbinds every connection without
/// writing anything queued, then the uncaught exception ends the process.
static CRASHED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The process is stopping (a trapped signal): the trap, then the
/// reactor's teardown, run with no timer callback in between.
static STOPPING: AtomicBool = AtomicBool::new(false);

pub fn crashed() -> bool {
    CRASHED.load(Ordering::SeqCst)
}

/// Wakes connections that wait after their unbind (lingering duels).
static CRASH_NOTIFY: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// The callback that raised stops where it is (the caller checks `crashed()`),
/// and `serve` tears the reactor down.
pub fn reactor_crash(service: &str, msg: &str) {
    tracing::error!("{service}: uncaught exception, server process ends: {msg}");
    CRASHED.store(true, Ordering::SeqCst);
    CRASH_NOTIFY.notify_waiters();
    request_stop(Stop::Interrupt);
}

/// Ruby's `rescue => e` around a command or a timer: a panic (an exception
/// the duel engine raised) becomes the error the caller logs, and the
/// connection goes on.
pub(crate) async fn rescued<T>(fut: impl Future<Output = anyhow::Result<T>>) -> anyhow::Result<T> {
    use std::task::Poll;
    let mut fut = std::pin::pin!(fut);
    std::future::poll_fn(|cx| {
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| fut.as_mut().poll(cx))) {
            Ok(Poll::Pending) => Poll::Pending,
            Ok(Poll::Ready(r)) => Poll::Ready(r),
            Err(p) => Poll::Ready(Err(anyhow::anyhow!(crate::rule::panic_message(p)))),
        }
    })
    .await
}

/// Per-connection I/O context handed to service handlers.
pub struct ConnCtx<C> {
    pub id: u64,
    pub ip: String,
    crypt: Crypt,
    out: mpsc::UnboundedSender<Vec<u8>>,
    /// What the current callback sent: written once it returns.
    pending: Vec<Vec<u8>>,
    control_tx: ControlTx<C>,
    closing: bool,
    keep_pending: bool,
    /// Closed from a timer callback: its frames are written before the socket goes.
    write_before_close: bool,
}

impl<C> ConnCtx<C> {
    /// Frame and queue a server payload (`ULServer#send_data`).
    ///
    /// Frames are written once the current handler returns, so database
    /// changes made by the handler are visible before the client sees the reply.
    pub fn send(&mut self, payload: Vec<u8>) {
        // `@crypt.encrypt(data)` runs first: a zero-length key raises
        // ZeroDivisionError in the sending handler (its rescue sees it).
        if self.crypt.is_empty_key() && !payload.is_empty() {
            panic!("divided by 0");
        }
        // After `close_connection` what is sent is dropped.
        if self.closing && !self.keep_pending {
            return;
        }
        self.pending.push(encode_server_frame(&payload, &self.crypt));
    }

    /// The connection's current crypt, for frames other code encodes ahead
    /// (Ruby encrypts each `send_data` with the key of that moment).
    pub fn crypt(&self) -> &Crypt {
        &self.crypt
    }

    /// A frame `encode_frame` encoded earlier, written now (after
    /// `close_connection` it is dropped, as `send` does).
    pub fn send_frame(&mut self, frame: Vec<u8>) {
        if self.closing && !self.keep_pending {
            return;
        }
        self.pending.push(frame);
    }

    /// The callback returned: what it sent goes to the socket.
    fn flush(&mut self) {
        if crashed() || crate::db::trap_raised() {
            // The process is going away: queued data never reaches the socket.
            self.pending.clear();
            return;
        }
        for f in self.pending.drain(..) {
            let _ = self.out.send(f);
        }
    }

    /// `set_session_key`: encryption applies to the following frames in both directions.
    pub fn set_session_key(&mut self, key: &str) {
        self.crypt = Crypt::from_hex(key);
        self.control_tx.1.store(self.crypt.is_empty_key(), Ordering::SeqCst);
    }

    /// The session key packed to no bytes (see `Crypt::is_empty_key`).
    pub fn session_key_empty(&self) -> bool {
        self.crypt.is_empty_key()
    }

    pub fn clear_session_key(&mut self) {
        self.crypt = Crypt::none();
        self.control_tx.1.store(false, Ordering::SeqCst);
    }

    /// `close_connection`: the connection closes and what the current
    /// handler queued is discarded (unless `deliver_on_close` was called first).
    pub fn close(&mut self) {
        self.closing = true;
        if !self.keep_pending {
            self.pending.clear();
        }
    }

    /// The current handler runs from a timer, not from a read: what was sent
    /// before a `close_connection` is written before the socket goes, and the
    /// control messages already queued for this connection are handled first.
    pub fn deliver_on_close(&mut self) {
        self.keep_pending = true;
    }

    pub fn is_closing(&self) -> bool {
        self.closing
    }

    /// Sender other connections use to reach this one.
    pub fn control_sender(&self) -> ControlTx<C> {
        self.control_tx.clone()
    }
}

/// One original server (`AuthServer`, `LobbyServer`, ...).
pub trait Service: Send + Sync + 'static {
    type Conn: Send + 'static;
    type Control: Send + 'static;

    /// Class name used in logs (`@@class_name`).
    fn name(&self) -> &'static str;

    /// Size of the Ruby `@func_list` (number of receive commands).
    fn command_count(&self) -> usize;

    fn new_conn(&self) -> Self::Conn;

    /// Dispatch one decoded command.
    fn handle(
        &self,
        conn: &mut Self::Conn,
        ctx: &mut ConnCtx<Self::Control>,
        cmd: Inbound,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;

    /// A message from another connection or a timer.
    fn control(
        &self,
        conn: &mut Self::Conn,
        ctx: &mut ConnCtx<Self::Control>,
        msg: Self::Control,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;

    /// `negotiation(nil)` of a short body: `@player = Player[nil]` is nil before the connection closes.
    fn negotiation_nil(&self, _conn: &mut Self::Conn) {}

    /// After `negotiation_nil`, still inside the same callback: shared
    /// state other sockets read (the Match online list's `@player`).
    fn negotiation_nil_shared(&self, _conn: &mut Self::Conn) -> impl Future<Output = ()> + Send {
        async {}
    }

    /// `ULServer#logout`, used when a client sends too many invalid commands.
    fn logout(&self, conn: &mut Self::Conn, ctx: &mut ConnCtx<Self::Control>) -> impl Future<Output = ()> + Send;

    /// `unbind`: the socket closed.
    fn unbind(&self, conn: &mut Self::Conn, ctx: &mut ConnCtx<Self::Control>) -> impl Future<Output = ()> + Send;

    /// What an override of `exit_server` does before `super` (MatchServer) or instead of it (AuthServer).
    /// An error is the exception that leaves the trap before the online players are logged out.
    fn exit_server(&self) -> impl Future<Output = anyhow::Result<()>> + Send {
        async { Ok(()) }
    }

    /// `ULServer.exit_server`: `@@online_list.clone.each_value{|o| o.logout if o}` (AuthServer does not call it).
    fn exit_logs_out(&self) -> bool {
        true
    }

    /// The connections `exit_server`'s `@@online_list.clone.each_value{|o| o.logout}`
    /// logs out, in that order: one per player id a connection is registered under.
    fn exit_order(&self) -> Vec<u64> {
        Vec::new()
    }

    /// After `unbind`: true while something the connection object owns keeps
    /// running in the original without the socket (a raid duel whose logout
    /// raised stays in `MultiDuel.update`). Its control messages go on.
    fn lingers(&self, _conn: &Self::Conn, _ctx: &ConnCtx<Self::Control>) -> bool {
        false
    }

    /// After a command or control message raised: Ruby's avatar object already
    /// holds what the achievement engine changed before the raise.
    fn after_error(&self, _conn: &mut Self::Conn, _ctx: &mut ConnCtx<Self::Control>) -> impl Future<Output = ()> + Send {
        async {}
    }

    /// After each command, control message, logout or unbind: the server's
    /// `MultiDuel.update` / `AI.update` lists take on what it created or ended.
    fn after(&self, _conn: &mut Self::Conn, _ctx: &mut ConnCtx<Self::Control>) -> impl Future<Output = ()> + Send {
        async {}
    }
}

pub async fn serve<S: Service>(service: Arc<S>, listener: TcpListener) -> anyhow::Result<()> {
    tracing::info!("{}: Start. {}", service.name(), listener.local_addr()?);
    let mut stop = stop_channel().subscribe();
    // What the connections are told: (stop, whether `exit_server` logs them out first).
    let (conn_stop, _) = watch::channel((Stop::Running, false));
    let mut conns = tokio::task::JoinSet::new();
    // Each connection holds a clone until it is past `exit_server`'s logouts.
    let (exit_tx, mut exit_rx) = mpsc::channel::<()>(1);
    // A signal during the start (the CPU decks) was trapped already: it stops the server at once.
    let stopped_early = *stop.borrow_and_update() != Stop::Running;
    while !stopped_early {
        tokio::select! {
            accepted = listener.accept() => {
                let (stream, addr) = match accepted {
                    Ok(a) => a,
                    Err(e) => {
                        tracing::warn!("{}: accept failed {e}", service.name());
                        continue;
                    }
                };
                if crashed() || STOPPING.load(Ordering::SeqCst) {
                    continue;
                }
                let service = service.clone();
                let stop = conn_stop.subscribe();
                let exit = exit_tx.clone();
                let id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
                let live = LiveGuard::new(id);
                conns.spawn(async move {
                    if let Err(e) = run_conn(service.clone(), stream, addr, stop, exit, id, live).await {
                        tracing::warn!("{}: connection error {e}", service.name());
                    }
                });
            }
            Some(_) = conns.join_next(), if !conns.is_empty() => {}
            _ = stop.changed() => break,
        }
    }
    let how = *stop.borrow();
    STOPPING.store(true, Ordering::SeqCst);
    let mut logout = false;
    // The TERM trap runs between two callbacks, and its logouts before any other.
    let reactor = if how == Stop::Term { Some(reactor_lock().await) } else { None };
    if how == Stop::Term {
        crate::db::set_in_trap(true);
        tokio::select! {
            r = service.exit_server() => match r {
                Ok(()) => logout = service.exit_logs_out(),
                Err(e) => tracing::error!("{}: [exit_server] {e:#}", service.name()),
            },
            // The ThreadError leaves `exit_server` where it is.
            _ = crate::db::trap_raised_wait() => {}
        }
    }
    if logout {
        *EXIT_ORDER.lock().unwrap() = service.exit_order().into();
    }
    let _ = conn_stop.send((how, logout));
    drop(exit_tx);
    while exit_rx.recv().await.is_some() {}
    // `exit` leaves the trap: the reactor's unbinds run outside it.
    crate::db::set_in_trap(false);
    drop(reactor);
    while conns.join_next().await.is_some() {}
    if crashed() {
        // The exception that left `EM.run` ends the process.
        std::process::exit(1);
    }
    Ok(())
}

/// What woke a connection's task.
enum Ev<C> {
    Readable,
    Control(C),
    Stop,
}

/// Every callback of a process (a read, a timer, an unbind) runs one after
/// the other, as on EventMachine's single reactor thread: a callback runs
/// to its end before another starts. Whatever runs a callback holds this
/// lock for its whole run.
static REACTOR: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The reactor held for one callback.
pub struct ReactorGuard(#[allow(dead_code)] tokio::sync::MutexGuard<'static, ()>);

async fn reactor_lock() -> ReactorGuard {
    ReactorGuard(REACTOR.lock().await)
}

/// Control messages sent and not yet handled. In the original the sender
/// called into the other connection directly (`pushout`, `sc_keep_alive`,
/// a duel update, a chat line), inside its own callback; here the other
/// connection's task runs it, as part of the sender's callback, before the
/// next callback starts.
static IN_FLIGHT: AtomicU64 = AtomicU64::new(0);
static SETTLED: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// A control message on its way; dropping it (handled, or its connection
/// gone) settles it.
pub struct Lent<C>(Option<C>);

impl<C> Lent<C> {
    fn take(mut self) -> C {
        self.0.take().unwrap()
    }
}

impl<C> Drop for Lent<C> {
    fn drop(&mut self) {
        if IN_FLIGHT.fetch_sub(1, Ordering::SeqCst) == 1 {
            SETTLED.notify_waiters();
        }
    }
}

/// Sender other connections and timers use to reach a connection.
/// The second field mirrors whether the connection's session key packs to no
/// bytes: its `send_data` raises, which a timer walking `@@check_list` sees.
pub struct ControlTx<C>(mpsc::UnboundedSender<Lent<C>>, Arc<std::sync::atomic::AtomicBool>);

impl<C> Clone for ControlTx<C> {
    fn clone(&self) -> Self {
        Self(self.0.clone(), self.1.clone())
    }
}

impl<C> std::fmt::Debug for ControlTx<C> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ControlTx")
    }
}

impl<C> ControlTx<C> {
    pub fn send(&self, msg: C) -> Result<(), C> {
        IN_FLIGHT.fetch_add(1, Ordering::SeqCst);
        self.0.send(Lent(Some(msg))).map_err(|e| e.0.take())
    }

    pub fn is_closed(&self) -> bool {
        self.0.is_closed()
    }

    /// `s.sc_keep_alive` from a timer raises ZeroDivisionError for this
    /// connection (an empty session key): the timer's rescue then skips
    /// every later connection of that firing.
    pub fn send_raises(&self) -> bool {
        self.1.load(Ordering::SeqCst)
    }
}

async fn settled() {
    loop {
        let n = SETTLED.notified();
        if IN_FLIGHT.load(Ordering::SeqCst) == 0 {
            return;
        }
        n.await;
    }
}

/// One periodic timer of a service.
pub struct Timer;

impl Timer {
    pub fn new() -> Self {
        Self
    }

    /// Waits until `t`.
    pub async fn sleep_until(&self, t: tokio::time::Instant) {
        tokio::time::sleep_until(t).await;
    }

    /// Kept for callers that schedule ahead and wait elsewhere.
    pub fn arm(&self, _t: tokio::time::Instant) {}

    pub async fn sleep(&self, d: std::time::Duration) {
        self.sleep_until(tokio::time::Instant::now() + d).await;
    }
}

impl Default for Timer {
    fn default() -> Self {
        Self::new()
    }
}

/// Hold the reactor for the callback of `timer`.
pub async fn timer_reactor(_timer: &Timer) -> ReactorGuard {
    reactor().await
}

/// Hold the reactor for one timer callback.
pub async fn reactor() -> ReactorGuard {
    let g = reactor_lock().await;
    if crashed() || STOPPING.load(Ordering::SeqCst) {
        // The reactor is gone (or going): no timer fires any more.
        drop(g);
        return std::future::pending().await;
    }
    settled().await;
    g
}

/// Waits for the reactor, handling the control messages that reach this
/// connection meanwhile (they belong to the callback before). `None`: the
/// process was told to stop first.
async fn lock_reactor<S: Service>(
    service: &S,
    conn: &mut S::Conn,
    ctx: &mut ConnCtx<S::Control>,
    control_rx: &mut mpsc::UnboundedReceiver<Lent<S::Control>>,
    stop: Option<&mut watch::Receiver<(Stop, bool)>>,
) -> Option<ReactorGuard> {
    let mut stop = stop;
    let g = {
        let mut lock = std::pin::pin!(reactor_lock());
        loop {
            tokio::select! {
                biased;
                g = &mut lock => {
                    // After an exception left `EM.run` no further callback runs.
                    if stop.is_some() && crashed() {
                        return None;
                    }
                    break g;
                }
                Some(msg) = control_rx.recv() => {
                    run_control(service, conn, ctx, control_rx, msg).await;
                }
                _ = async { match stop.as_mut() { Some(s) => { let _ = s.changed().await; } None => std::future::pending().await } } => return None,
            }
        }
    };
    let mut done = std::pin::pin!(settled());
    loop {
        tokio::select! {
            biased;
            _ = &mut done => return Some(g),
            Some(msg) = control_rx.recv() => {
                run_control(service, conn, ctx, control_rx, msg).await;
            }
        }
    }
}

/// One control message, with what EventMachine does around it.
async fn run_control<S: Service>(
    service: &S,
    conn: &mut S::Conn,
    ctx: &mut ConnCtx<S::Control>,
    control_rx: &mut mpsc::UnboundedReceiver<Lent<S::Control>>,
    msg: Lent<S::Control>,
) {
    // Dropped (settled) once everything below is done.
    let mut msg = msg;
    let inner = msg.0.take().unwrap();
    if let Err(e) = rescued(service.control(conn, ctx, inner)).await {
        tracing::error!("{}: [control] fatal error {e:#}", service.name());
        service.after_error(conn, ctx).await;
    }
    if ctx.closing && ctx.keep_pending {
        while let Ok(more) = control_rx.try_recv() {
            if let Err(e) = rescued(service.control(conn, ctx, more.take())).await {
                tracing::error!("{}: [control] fatal error {e:#}", service.name());
                service.after_error(conn, ctx).await;
            }
        }
    }
    service.after(conn, ctx).await;
    ctx.flush();
    if ctx.closing && ctx.keep_pending {
        ctx.write_before_close = true;
    }
    ctx.keep_pending = false;
    drop(msg);
}


/// The connections whose task has not finished its unbind yet, by accept
/// order (`EventMachine`'s descriptor list keeps it).
static LIVE: std::sync::Mutex<std::collections::BTreeSet<u64>> = std::sync::Mutex::new(std::collections::BTreeSet::new());
/// `exit_server`'s `each_value` order: what is left of it.
static EXIT_ORDER: std::sync::Mutex<std::collections::VecDeque<u64>> = std::sync::Mutex::new(std::collections::VecDeque::new());
/// Woken when `LIVE` or `EXIT_ORDER` changes.
static TURN: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// Takes a connection out of `LIVE` when its task is done with the unbind
/// (or ends early).
struct LiveGuard(u64);

impl LiveGuard {
    fn new(id: u64) -> Self {
        LIVE.lock().unwrap().insert(id);
        Self(id)
    }
}

impl Drop for LiveGuard {
    fn drop(&mut self) {
        LIVE.lock().unwrap().remove(&self.0);
        TURN.notify_waiters();
    }
}

/// Drop this connection's places in `EXIT_ORDER` (its `each_value` ended).
fn exit_order_leave(id: u64) {
    EXIT_ORDER.lock().unwrap().retain(|c| *c != id);
    TURN.notify_waiters();
}

/// `exit_server` logs the online players out one entry after the other, in
/// `@@online_list` order; the dying reactor then unbinds.

async fn exit_logouts<S: Service>(
    service: &S,
    conn: &mut S::Conn,
    ctx: &mut ConnCtx<S::Control>,
    stop: &watch::Receiver<(Stop, bool)>,
) {
    if stop.borrow().1 {
        // `serve` holds the reactor for the whole `exit_server`.
        loop {
            let turn = TURN.notified();
            let mut turn = std::pin::pin!(turn);
            turn.as_mut().enable();
            let mine = {
                let mut q = EXIT_ORDER.lock().unwrap();
                // An entry whose connection is gone has nothing to log out here.
                let live = LIVE.lock().unwrap();
                while q.front().is_some_and(|h| !live.contains(h)) {
                    q.pop_front();
                }
                match q.front() {
                    Some(h) if *h == ctx.id => Some(true),
                    _ if q.contains(&ctx.id) => Some(false),
                    _ => None,
                }
            };
            match mine {
                None => break,
                Some(false) => {
                    turn.await;
                    continue;
                }
                Some(true) => {}
            }
            // A logout that raised in the trap ended `exit_server`'s `each_value`.
            if crate::db::trap_raised() || crashed() {
                exit_order_leave(ctx.id);
                break;
            }
            let raised = tokio::select! {
                _ = async {
                    logout_rescued(service, conn, ctx).await;
                    service.after(conn, ctx).await;
                } => false,
                _ = crate::db::trap_raised_wait() => true,
            };
            EXIT_ORDER.lock().unwrap().pop_front();
            TURN.notify_waiters();
            if raised {
                exit_order_leave(ctx.id);
                break;
            }
        }
        // The trap ends in `exit` (or a ThreadError): `~EventMachine_t` frees
        // the descriptors with their pages, and nothing more is written.
        ctx.pending.clear();
    }
}

/// `logout` where nothing rescues it: an exception (a panic too) leaves `EM.run`.
async fn logout_rescued<S: Service>(service: &S, conn: &mut S::Conn, ctx: &mut ConnCtx<S::Control>) {
    if let Err(e) = rescued(async {
        service.logout(conn, ctx).await;
        Ok(())
    })
    .await
    {
        reactor_crash(service.name(), &format!("{e:#}"));
    }
}

/// `@crypt.encrypt(data)` and the frame header, done where the `sc_` call
/// runs: a zero-length key raises ZeroDivisionError there.
pub fn encode_frame(payload: &[u8], crypt: &Crypt) -> Vec<u8> {
    if crypt.is_empty_key() && !payload.is_empty() {
        panic!("divided by 0");
    }
    encode_server_frame(payload, crypt)
}

/// `receive_data` of one chunk: the chunk is parsed (and decrypted) as a
/// whole, then `do_command` runs every command, also after a handler closed
/// the connection. `true` when an exception left `EM.run`.
async fn dispatch<S: Service>(service: &S, conn: &mut S::Conn, ctx: &mut ConnCtx<S::Control>, data: &[u8], errors: &mut u32) -> bool {
    let cmds = data2command(data, &ctx.crypt);
    if ctx.crypt.is_empty_key() && !cmds.is_empty() {
        // `@crypt.decrypt` of the first command with a zero-length key raises
        // ZeroDivisionError in `data2command`, outside every rescue.
        reactor_crash(service.name(), "divided by 0");
        ctx.flush();
        return true;
    }
    for cmd in cmds {
        let Some(cmd) = cmd else {
            // `cmd[0] > @func_list.size` on a nil command number raises
            // outside do_command's rescue: the exception leaves EM.run.
            reactor_crash(service.name(), "undefined method `>' for nil:NilClass");
            ctx.flush();
            return true;
        };
        let count = service.command_count();
        trace_command(service.name(), cmd.cmd, cmd.body.len());
        crate::rule::rng::kernel_reseed();
        if cmd.cmd as usize > count {
            tracing::error!("{}: [invalid comanndNo.] >> {}", service.name(), cmd.cmd);
            if *errors > COMMAND_ERROR_MAX {
                tracing::error!("{}: [ErrorMAX disconnect!] >> {}", service.name(), cmd.cmd);
                logout_rescued(service, conn, ctx).await;
                if crashed() {
                    ctx.flush();
                    return true;
                }
            } else {
                *errors += 1;
            }
        } else if cmd.cmd == 0 && cmd.body.len() < 4 && service.name() != "AuthServer" {
            // `negotiation(nil)`: the truncated id reads as nil, `Player[nil]`
            // finds nobody and the connection is closed.
            tracing::error!("<UID:>{}: [negotiatin fail] :0", service.name());
            service.negotiation_nil(conn);
            service.negotiation_nil_shared(conn).await;
            ctx.close();
        } else if let Err(e) = rescued(service.handle(conn, ctx, cmd)).await {
            if let Some(u) = e.downcast_ref::<Uncaught>() {
                // A ScriptError (not a StandardError) passes do_command's rescue.
                reactor_crash(service.name(), &u.0);
                ctx.flush();
                return true;
            }
            tracing::error!("{}: [docommand:] fatal error {e:#}", service.name());
            service.after_error(conn, ctx).await;
        }
        service.after(conn, ctx).await;
    }
    false
}

/// An exception that is not a StandardError (a SyntaxError from `eval`):
/// `rescue => e` does not catch it, so it leaves `EM.run`.
#[derive(Debug)]
pub struct Uncaught(pub String);

impl std::fmt::Display for Uncaught {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Uncaught {}


async fn run_conn<S: Service>(
    service: Arc<S>,
    stream: TcpStream,
    addr: SocketAddr,
    mut stop: watch::Receiver<(Stop, bool)>,
    exit: mpsc::Sender<()>,
    id: u64,
    live: LiveGuard,
) -> anyhow::Result<()> {
    let _ = stream.set_nodelay(true);
    let ip = addr.ip().to_string();
    tracing::info!("{}: [Connected IP:] {ip}", service.name());
    let (rd, mut wr) = stream.into_split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    // Set when the connection is gone: what the socket does not take at once
    // is dropped, so a peer that stopped reading never holds the close up.
    let gone = Arc::new(tokio::sync::Notify::new());
    let gone_w = gone.clone();
    let writer = tokio::spawn(async move {
        let mut deleted = false;
        'frames: while let Some(frame) = out_rx.recv().await {
            let mut rest = &frame[..];
            while !rest.is_empty() {
                match wr.try_write(rest) {
                    Ok(n) => rest = &rest[n..],
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        if deleted {
                            break 'frames;
                        }
                        tokio::select! {
                            r = wr.writable() => if r.is_err() { break 'frames },
                            _ = gone_w.notified() => deleted = true,
                        }
                    }
                    Err(_) => break 'frames,
                }
            }
        }
        let _ = wr.shutdown().await;
    });

    let (control_tx, mut control_rx) = mpsc::unbounded_channel();
    let control_tx = ControlTx(control_tx, Default::default());
    let mut ctx = ConnCtx {
        id,
        ip,
        crypt: Crypt::none(),
        out: out_tx,
        pending: Vec::new(),
        control_tx,
        closing: false,
        keep_pending: false,
        write_before_close: false,
    };
    let mut conn = service.new_conn();
    let mut buf = vec![0u8; 16 * 1024];
    let mut errors = 0u32;
    let mut stopped = false;
    // The process is going away: every connection is unbound in accept order.
    let mut teardown = false;
    // The reactor held by the callback that ended the connection: its unbind follows.
    let mut held: Option<ReactorGuard> = None;
    'conn: while !ctx.closing {
        let ev = tokio::select! {
            _ = rd.readable() => Ev::Readable,
            Some(msg) = control_rx.recv() => Ev::Control(msg),
            _ = stop.changed() => Ev::Stop,
        };
        match ev {
            Ev::Readable => {
                let Some(g) = lock_reactor(&*service, &mut conn, &mut ctx, &mut control_rx, Some(&mut stop)).await else {
                    exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
                    teardown = true;
                    break;
                };
                wait_reactor().await;
                if ctx.closing {
                    // Closed by another connection's callback meanwhile (a pushout).
                    held = Some(g);
                    break;
                }
                // Up to 10 reads per wakeup; each chunk is parsed as a whole and
                // its commands run in order, also after a handler closed the connection.
                let mut ended = false;
                for _ in 0..10 {
                    let n = match rd.try_read(&mut buf) {
                        Ok(0) => {
                            ended = true;
                            break;
                        }
                        Ok(n) => n,
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
                        Err(_) => {
                            ended = true;
                            break;
                        }
                    };
                    if dispatch(&*service, &mut conn, &mut ctx, &buf[..n], &mut errors).await {
                        break 'conn;
                    }
                    ctx.flush();
                }
                if ended {
                    ctx.closing = true;
                }
                if ctx.closing {
                    if !crashed() {
                        held = Some(g);
                    }
                    break 'conn;
                }
                drop(g);
            }
            // Part of the callback that sent it.
            Ev::Control(msg) => run_control(&*service, &mut conn, &mut ctx, &mut control_rx, msg).await,
            Ev::Stop => {
                exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
                stopped = true;
                teardown = true;
                break;
            }
        }
    }

    drop(exit);
    if teardown || crashed() {
        held = None;
        loop {
            let turn = TURN.notified();
            let mut turn = std::pin::pin!(turn);
            turn.as_mut().enable();
            if LIVE.lock().unwrap().first() == Some(&ctx.id) {
                break;
            }
            tokio::select! {
                _ = turn => {}
                Some(msg) = control_rx.recv() => run_control(&*service, &mut conn, &mut ctx, &mut control_rx, msg).await,
            }
        }
    }
    {
        let _reactor = match held {
            Some(g) => Some(g),
            None => lock_reactor(&*service, &mut conn, &mut ctx, &mut control_rx, None).await,
        };
        // A timer callback's close keeps what it sent before it: written before the socket goes.
        if ctx.write_before_close {
            ctx.flush();
        }
        // Every server's `unbind` wraps its logout in `rescue => e; puts e.message`.
        if let Err(e) = rescued(async {
            service.unbind(&mut conn, &mut ctx).await;
            Ok(())
        })
        .await
        {
            println!("{e}");
        }
        service.after(&mut conn, &mut ctx).await;
        // The socket is gone: what unbind sends to it is never written.
        ctx.pending.clear();
    }
    drop(live);
    // A connection object that lingers (a duel playing on) does so without its socket.
    ctx.out = mpsc::unbounded_channel().0;
    gone.notify_one();
    let _ = writer.await;
    drop(rd);
    // The process stops or crashes: nothing lingers past it.
    while !stopped && service.lingers(&conn, &ctx) && !crashed() {
        tokio::select! {
            _ = CRASH_NOTIFY.notified() => break,
            msg = control_rx.recv() => {
                let Some(msg) = msg else { break };
                run_control(&*service, &mut conn, &mut ctx, &mut control_rx, msg).await;
            }
            _ = stop.changed() => break,
        }
    }
    drop(ctx);
    Ok(())
}
