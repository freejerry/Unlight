//! Connection handling shared by every service (`protocol/ulserver.rb`).
//!
//! Each TCP connection runs in one task that owns the service's connection
//! state, so handlers run one at a time per connection like EventMachine's
//! callbacks. Other connections reach it through a control channel (used for
//! push-out on double login and the periodic keep-alive).

use std::future::Future;
use std::net::SocketAddr;
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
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
    pending: Vec<Vec<u8>>,
    /// EventMachine's outbound page queue: what a handler sent and the reactor has not written yet.
    backlog: std::collections::VecDeque<Vec<u8>>,
    control_tx: ControlTx<C>,
    closing: bool,
    keep_pending: bool,
    /// Closed from a timer callback: its frames are written before the socket goes.
    write_before_close: bool,
    /// This read came with EPOLLOUT armed (pages were queued at the start of the
    /// turn): epoll runs `Read()` and then `Write()`, so what was queued before
    /// a `close_connection` is still written (up to 16 pages).
    write_after_read: bool,
    /// The turn whose poll first writes the pages in `backlog`: a send calls
    /// `Modify()`, and `_ModifyDescriptors` arms EPOLLOUT before that turn's
    /// poll, so pages queued by a timer are armed in the same turn, and
    /// pages queued by a read callback in the next one. The oldest
    /// unwritten page decides it.
    pages_turn: u64,
    /// The turn in which the connection was closed.
    close_turn: Option<u64>,
    /// How many control messages had been sent to this connection when it
    /// was closed: the ones before were sent by its callback ahead of the
    /// `close_connection` (Match's `leave` reaches its own player through its queue).
    close_mark: Option<u64>,
    /// The close's turn writes the queued pages (`Write()` after `Read()`).
    close_writes: bool,
    /// A message sent ahead of the close is being handled: its sends are queued.
    pre_close: bool,
}

impl<C> ConnCtx<C> {
    /// Frame and queue a server payload (`ULServer#send_data`).
    ///
    /// Like EventMachine, frames are written once the current handler
    /// returns, so database changes made by the handler are visible before
    /// the client sees the reply.
    pub fn send(&mut self, payload: Vec<u8>) {
        // `@crypt.encrypt(data)` runs first: a zero-length key raises
        // ZeroDivisionError in the sending handler (its rescue sees it).
        if self.crypt.is_empty_key() && !payload.is_empty() {
            panic!("divided by 0");
        }
        // After `close_connection` EventMachine drops what is sent.
        if self.closing && !self.keep_pending && !self.pre_close {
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
        if self.closing && !self.keep_pending && !self.pre_close {
            return;
        }
        self.pending.push(frame);
    }

    fn flush(&mut self) {
        if crashed() {
            self.pending.clear();
            self.backlog.clear();
            return;
        }
        if crate::db::trap_raised() {
            // The reactor is being torn down: queued data never reaches the socket.
            self.pending.clear();
            return;
        }
        if !self.pending.is_empty() && self.backlog.is_empty() {
            self.pages_turn = em_turn(|t| if t.poll.is_none() { t.seq } else { t.seq + 1 });
        }
        self.backlog.extend(self.pending.drain(..));
        self.sync_armed();
    }

    /// EPOLLOUT is armed while pages wait.
    fn sync_armed(&self) {
        let mut a = WRITE_ARMED.lock().unwrap();
        if self.backlog.is_empty() {
            a.remove(&self.id);
        } else {
            a.insert(self.id, self.pages_turn);
        }
    }

    fn clear_backlog(&mut self) {
        self.backlog.clear();
        self.sync_armed();
    }

    /// The descriptor's write event is still to come in this turn's poll
    /// (EPOLLOUT was armed for it): its `Write()` sends what is queued now.
    fn write_event_pending(&self) -> bool {
        !self.backlog.is_empty()
            && self.pages_turn <= turn_seq()
            && em_turn(|t| t.poll.is_some() && t.ready.iter().any(|&(_, i)| i == self.id))
    }

    /// One reactor turn's write: `ConnectionDescriptor::_WriteOutboundData` hands at most 16 outbound
    /// pages (one per `send_data`) to `writev`.
    fn write_pages(&mut self) {
        // After the crash `~EventMachine_t` deletes the descriptors with their pages.
        if crashed() {
            self.backlog.clear();
            return;
        }
        for _ in 0..16 {
            let Some(f) = self.backlog.pop_front() else { break };
            let _ = self.out.send(f);
        }
        self.sync_armed();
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

    /// `close_connection`: EventMachine closes at once and discards what the
    /// current handler queued, so those frames never reach the client.
    /// (Unless `deliver_on_close` was called first.)
    pub fn close(&mut self) {
        let writes = (self.write_after_read || self.write_event_pending()) && !self.keep_pending;
        if !self.closing {
            self.close_turn = Some(turn_seq());
            self.close_mark = Some(self.control_tx.2.load(Ordering::SeqCst));
            self.close_writes = writes;
        }
        self.closing = true;
        if writes {
            self.flush();
        }
        if !self.keep_pending {
            self.pending.clear();
        }
    }

    /// The current handler runs from a timer, not from a read: EventMachine
    /// writes what was sent before a `close_connection` in its next poll,
    /// before it drops the socket. A close then keeps the queued frames, and
    /// the control messages already queued for this connection are handled
    /// before it closes.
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
    stamp_arrivals(&listener);
    // `evma_create_tcp_server` listens with a backlog of 100.
    unsafe {
        libc::listen(listener.as_raw_fd(), 100);
    }
    let listener = tokio::io::unix::AsyncFd::new(listener.into_std()?)?;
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
            ready = listener.readable() => {
                let Ok(mut ready) = ready else { continue };
                // `AcceptorDescriptor::Read` runs in a reactor turn like any read:
                // while a callback blocks the reactor, connections wait in the
                // listen backlog.
                let waiting = WaitingRead::new(0);
                let g = loop {
                    let g = reactor_lock().await;
                    if crashed() || STOPPING.load(Ordering::SeqCst) {
                        break None;
                    }
                    settled().await;
                    if read_may_run(waiting.0) == May::Run {
                        break Some(g);
                    }
                    drop(g);
                    wait_turn().await;
                };
                drop(waiting);
                let Some(g) = g else { continue };
                // It accepts up to `SimultaneousAcceptCount` (10) connections per turn.
                for _ in 0..10 {
                    let (stream, addr) = match ready.get_inner().accept() {
                        Ok(a) => a,
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            ready.clear_ready();
                            break;
                        }
                        // EventMachine handles a failed accept itself and keeps serving.
                        Err(e) => {
                            tracing::warn!("{}: accept failed {e}", service.name());
                            break;
                        }
                    };
                    let Ok(stream) = stream.set_nonblocking(true).and_then(|_| TcpStream::from_std(stream)) else { continue };
                    let service = service.clone();
                    let stop = conn_stop.subscribe();
                    let exit = exit_tx.clone();
                    // EventMachine adds the descriptor to its list at the accept.
                    let id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
                    let live = LiveGuard::new(id);
                    // `Add` puts it in `NewDescriptors`: epoll gets it at the next turn's start.
                    ADDED.lock().unwrap().insert(id, turn_seq() + 1);
                    let polled = Polled::new(id, stream.as_raw_fd());
                    conns.spawn(async move {
                        if let Err(e) = CURRENT_CONN.scope(id, run_conn(service.clone(), stream, addr, stop, exit, id, live, polled)).await {
                            tracing::warn!("{}: connection error {e}", service.name());
                        }
                    });
                }
                drop(g);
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
    Read(usize),
    Control(C),
    Stop,
}

/// EventMachine runs every callback of a process (a read, a timer, an
/// unbind) on one reactor thread, one after the other: a callback runs to its
/// end before any other connection's starts. Whatever runs a callback holds
/// this lock for its whole run.
static REACTOR: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// When the last callback (a read, a write or a timer) started.
static LAST_CB: std::sync::Mutex<Option<tokio::time::Instant>> = std::sync::Mutex::new(None);
/// The first moment the reactor was seen free after it: EventMachine sat
/// in `epoll_wait` then, so the descriptors linked from the poll before
/// that had no data left there were dropped from the ready list.
static IDLE_AFTER: std::sync::Mutex<Option<tokio::time::Instant>> = std::sync::Mutex::new(None);

fn callback_starts() {
    *LAST_CB.lock().unwrap() = Some(tokio::time::Instant::now());
}

/// Tasks waiting for the reactor.
static WAITERS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

struct Waiting;

impl Waiting {
    fn new() -> Self {
        WAITERS.fetch_add(1, Ordering::SeqCst);
        Waiting
    }
}

impl Drop for Waiting {
    fn drop(&mut self) {
        WAITERS.fetch_sub(1, Ordering::SeqCst);
    }
}

/// The reactor held for one callback.
pub struct ReactorGuard(Option<tokio::sync::MutexGuard<'static, ()>>);

impl Drop for ReactorGuard {
    fn drop(&mut self) {
        drop(self.0.take());
        // Nothing waits to run and the turn's poll is done: EventMachine
        // sits in its next `epoll_wait`.
        if WAITERS.load(Ordering::SeqCst) == 0 && em_turn(|t| t.ready.is_empty()) {
            let now = tokio::time::Instant::now();
            let cb = *LAST_CB.lock().unwrap();
            let mut ia = IDLE_AFTER.lock().unwrap();
            if ia.map_or(true, |i| cb.is_some_and(|c| i < c)) {
                *ia = Some(now);
            }
        }
    }
}

async fn reactor_lock() -> ReactorGuard {
    let w = Waiting::new();
    let g = REACTOR.lock().await;
    drop(w);
    ReactorGuard(Some(g))
}

/// When this turn's `epoll_wait` began: the first idle moment after the
/// last callback, or now if the reactor has been busy since.
fn epoll_wait_began(now: tokio::time::Instant) -> tokio::time::Instant {
    let cb = *LAST_CB.lock().unwrap();
    match *IDLE_AFTER.lock().unwrap() {
        Some(i) if cb.map_or(true, |c| i > c) => i.min(now),
        _ => now,
    }
}

/// Control messages sent and not yet handled. In the original the sender
/// called into the other connection directly (`pushout`, `sc_keep_alive`,
/// a duel update, a chat line), inside its own callback; here the other
/// connection's task runs it, as part of the sender's callback, before the
/// reactor serves the next one.
static IN_FLIGHT: AtomicU64 = AtomicU64::new(0);
static SETTLED: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// A control message on its way; dropping it (handled, or its connection
/// gone) settles it.
/// The message, its number among those sent to the connection, and whether
/// the connection's own callback sent it.
pub struct Lent<C>(Option<C>, u64, bool);

tokio::task_local! {
    /// The connection whose task is running (its callbacks run there).
    static CURRENT_CONN: u64;
}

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
/// The third field counts the messages sent so far, the fourth is the connection's id.
pub struct ControlTx<C>(mpsc::UnboundedSender<Lent<C>>, Arc<std::sync::atomic::AtomicBool>, Arc<AtomicU64>, u64);

impl<C> Clone for ControlTx<C> {
    fn clone(&self) -> Self {
        Self(self.0.clone(), self.1.clone(), self.2.clone(), self.3)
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
        let seq = self.2.fetch_add(1, Ordering::SeqCst);
        let own = CURRENT_CONN.try_with(|c| *c == self.3).unwrap_or(false);
        self.0.send(Lent(Some(msg), seq, own)).map_err(|e| e.0.take())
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

/// The deadlines of the timers that are scheduled (`EventMachine`'s
/// `Timers` multimap): (deadline, timer id).
static DUE: std::sync::Mutex<std::collections::BTreeSet<(tokio::time::Instant, u64)>> =
    std::sync::Mutex::new(std::collections::BTreeSet::new());
static NEXT_TIMER: AtomicU64 = AtomicU64::new(1);
/// Woken when a timer leaves `DUE` (its callback starts, or it is dropped).
static TIMER_RAN: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// One periodic timer. Each turn of `EM.run` runs every timer that is due
/// (earliest deadline first) before it reads the sockets.
pub struct Timer {
    id: u64,
    at: std::sync::Mutex<Option<tokio::time::Instant>>,
}

impl Timer {
    pub fn new() -> Self {
        Self { id: NEXT_TIMER.fetch_add(1, Ordering::Relaxed), at: std::sync::Mutex::new(None) }
    }

    fn leave(&self) {
        if let Some(t) = self.at.lock().unwrap().take() {
            DUE.lock().unwrap().remove(&(t, self.id));
            TIMER_RAN.notify_waiters();
        }
    }

    /// Schedules the timer at `t` and waits for it.
    pub async fn sleep_until(&self, t: tokio::time::Instant) {
        self.arm(t);
        tokio::time::sleep_until(t).await;
    }

    /// Schedules the timer at `t` (its task waits for it elsewhere).
    pub fn arm(&self, t: tokio::time::Instant) {
        self.leave();
        *self.at.lock().unwrap() = Some(t);
        DUE.lock().unwrap().insert((t, self.id));
    }

    pub async fn sleep(&self, d: std::time::Duration) {
        self.sleep_until(tokio::time::Instant::now() + d).await;
    }
}

impl Default for Timer {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for Timer {
    fn drop(&mut self) {
        self.leave();
    }
}

/// The turn of `EM.run` in progress. `start` is the loop time its timers
/// were judged by (`_RunTimers` runs those due by then, earliest first);
/// `poll` is when it polled the sockets (None while its timers run). A
/// timer that comes due later waits for the next turn, after the reads
/// that turn's poll found.
struct EmTurn {
    start: tokio::time::Instant,
    poll: Option<tokio::time::Instant>,
    /// Counts the turns.
    seq: u64,
    /// What `epoll_wait` returned at `poll`: the ready descriptors in the
    /// order of the kernel's ready list (the key is the place in it). Each
    /// leaves once its event ran (or the connection left the reactor's reads).
    ready: std::collections::BTreeSet<(tokio::time::Instant, u64)>,
    /// The descriptors whose event ran in this turn, with their place.
    delivered: std::collections::BTreeMap<u64, tokio::time::Instant>,
    /// Those of the turn before: a level-triggered descriptor `epoll_wait`
    /// returned stays linked at the head of the ready list, so if it is
    /// ready again at the next poll it comes before every descriptor that
    /// became ready since, in the same order as before.
    prev: std::collections::BTreeMap<u64, tokio::time::Instant>,
}

/// The sockets of the connections still reading: what the turn's poll looks at.
static FDS: std::sync::Mutex<std::collections::BTreeMap<u64, std::os::fd::RawFd>> =
    std::sync::Mutex::new(std::collections::BTreeMap::new());

impl EmTurn {
    /// The next turn of `EM.run` starts (its timers first).
    fn next_turn(&mut self, now: tokio::time::Instant) {
        self.start = now;
        self.seq += 1;
        self.poll = None;
        self.prev = std::mem::take(&mut self.delivered);
    }

    /// `_AddNewDescriptors`, `_ModifyDescriptors` and `_RunEpollOnce`: the
    /// poll of this turn. The kernel's ready list holds, in this order:
    /// - the descriptors the previous poll returned that are ready again
    ///   (level-triggered ones are linked back at its head), as they were;
    /// - the others by when they became ready: a socket when its data came;
    ///   one accepted in the turn before when `_AddNewDescriptors` adds it
    ///   at this turn's start (accept order), and one whose pages were
    ///   queued when `_ModifyDescriptors` arms EPOLLOUT right after.
    fn open_poll(&mut self, now: tokio::time::Instant) {
        self.poll = Some(now);
        self.ready.clear();
        let began = epoll_wait_began(now);
        let armed = WRITE_ARMED.lock().unwrap();
        let mut added = ADDED.lock().unwrap();
        let mut eofs = EOF_AT.lock().unwrap();
        for (&id, &fd) in FDS.lock().unwrap().iter() {
            let a = arrival(fd).or_else(|| match eofs.get(&id) {
                Some(&t) => Some(t),
                None if at_eof(fd) => {
                    eofs.insert(id, now);
                    Some(now)
                }
                None => None,
            });
            let w = armed.get(&id).is_some_and(|&s| s <= self.seq);
            if a.is_none() && !w {
                continue;
            }
            // Still linked from the poll before: ready when `epoll_wait` looked again.
            let linked = self.prev.get(&id).filter(|_| w || a.is_some_and(|a| a < began));
            let key = if let Some(&k) = linked {
                k
            } else if added.get(&id).is_some_and(|&s| s >= self.seq) {
                now
            } else if let Some(a) = a {
                a.min(now)
            } else {
                now + std::time::Duration::from_nanos(1)
            };
            self.ready.insert((key, id));
        }
        let seq = self.seq;
        added.retain(|_, s| *s > seq);
    }

    /// May this waiting read take part in this turn's poll? Not once its
    /// descriptor's event ran in it: what is left waits for the next turn.
    /// Nor before `_AddNewDescriptors` added it to epoll.
    fn in_poll(&self, r: tokio::time::Instant, id: u64, p: tokio::time::Instant) -> bool {
        r <= p && !self.delivered.contains_key(&id) && !ADDED.lock().unwrap().get(&id).is_some_and(|&s| s > self.seq)
    }

    /// Reads of this turn's poll not run yet, other than `me`'s.
    fn polled_pending(&self, me: Option<u64>) -> bool {
        let Some(p) = self.poll else { return false };
        if self.ready.iter().any(|&(_, id)| Some(id) != me) {
            return true;
        }
        let closing = CLOSING.lock().unwrap();
        READS.lock().unwrap().iter().any(|&(r, id)| Some(id) != me && self.in_poll(r, id, p) && !closing.contains(&id))
    }
}

/// Connections whose outbound pages wait for a write: the turn whose
/// `_ModifyDescriptors` arms EPOLLOUT for them.
static WRITE_ARMED: std::sync::Mutex<std::collections::BTreeMap<u64, u64>> = std::sync::Mutex::new(std::collections::BTreeMap::new());
/// Connections accepted and not yet added to epoll: the turn whose
/// `_AddNewDescriptors` adds them.
static ADDED: std::sync::Mutex<std::collections::BTreeMap<u64, u64>> = std::sync::Mutex::new(std::collections::BTreeMap::new());
/// A key after every place in a ready list: a write event waits for its
/// descriptor's place in the poll.
fn after_all() -> tokio::time::Instant {
    tokio::time::Instant::now() + std::time::Duration::from_secs(10 * 365 * 86400)
}

/// A connection's socket in the turn's poll while its task reads it.
struct Polled(u64);

impl Polled {
    fn new(id: u64, fd: std::os::fd::RawFd) -> Self {
        FDS.lock().unwrap().insert(id, fd);
        Self(id)
    }
}

impl Drop for Polled {
    fn drop(&mut self) {
        stop_polling(self.0);
    }
}

/// The connection's reads leave the turn's poll (its task stops reading).
/// The poll that first found a connection's end of stream (which carries no
/// receive stamp): its place among the ready descriptors. Ends of stream
/// found by the same poll keep the descriptors' accept order (their FINs
/// come microseconds apart, closer than the tasks' wakeups can tell).
static EOF_AT: std::sync::Mutex<std::collections::BTreeMap<u64, tokio::time::Instant>> = std::sync::Mutex::new(std::collections::BTreeMap::new());

/// Where a connection that found its end of stream waits in the turn.
fn note_eof(id: u64) -> tokio::time::Instant {
    EOF_AT.lock().unwrap().get(&id).copied().unwrap_or_else(tokio::time::Instant::now)
}

/// Nothing left to read but the end of the stream (or an error).
fn at_eof(fd: std::os::fd::RawFd) -> bool {
    let mut byte = [0u8; 1];
    let n = unsafe { libc::recv(fd, byte.as_mut_ptr().cast(), 1, libc::MSG_PEEK | libc::MSG_DONTWAIT) };
    n == 0 || (n < 0 && std::io::Error::last_os_error().kind() != std::io::ErrorKind::WouldBlock)
}

fn stop_polling(id: u64) {
    FDS.lock().unwrap().remove(&id);
    EOF_AT.lock().unwrap().remove(&id);
    WRITE_ARMED.lock().unwrap().remove(&id);
    ADDED.lock().unwrap().remove(&id);
    let mut t = EM_TURN.lock().unwrap();
    if let Some(t) = t.as_mut() {
        t.ready.retain(|&(_, i)| i != id);
    }
    drop(t);
    TURN_MOVED.notify_waiters();
}

/// The turn in progress (its number).
fn turn_seq() -> u64 {
    em_turn(|t| t.seq)
}
static EM_TURN: std::sync::Mutex<Option<EmTurn>> = std::sync::Mutex::new(None);
/// Reads waiting for the reactor: (when the data was found, connection id).
static READS: std::sync::Mutex<std::collections::BTreeSet<(tokio::time::Instant, u64)>> =
    std::sync::Mutex::new(std::collections::BTreeSet::new());
/// Woken when the turn moves on, or a waiting read leaves.
static TURN_MOVED: tokio::sync::Notify = tokio::sync::Notify::const_new();

fn em_turn<R>(f: impl FnOnce(&mut EmTurn) -> R) -> R {
    let mut t = EM_TURN.lock().unwrap();
    let now = tokio::time::Instant::now();
    let t = t.get_or_insert(EmTurn { start: now, poll: None, seq: 0, ready: Default::default(), delivered: Default::default(), prev: Default::default() });
    // A ready descriptor whose task never came for its read does not hold the reactor up.
    if t.poll.is_some_and(|p| now.duration_since(p) > std::time::Duration::from_millis(200)) && !t.ready.is_empty() {
        let reads = READS.lock().unwrap();
        t.ready.retain(|&(_, id)| reads.iter().any(|&(_, i)| i == id));
    }
    f(t)
}

/// A read waiting for the reactor (removed when dropped).
struct WaitingRead((tokio::time::Instant, u64));

impl WaitingRead {
    fn new(id: u64) -> Self {
        Self::at(id, tokio::time::Instant::now())
    }

    /// A read whose descriptor became ready at `t` (its place in the turn).
    fn at(id: u64, t: tokio::time::Instant) -> Self {
        let k = (t, id);
        READS.lock().unwrap().insert(k);
        Self(k)
    }
}

/// When the oldest unread byte of `fd` reached the socket, on the reactor's
/// clock (the kernel's receive stamp; the listener sets `SO_TIMESTAMPNS`).
/// `epoll_wait` hands the ready descriptors over in the order they became
/// ready, and `_RunEpollOnce` runs their reads in that order.
fn arrival(fd: std::os::fd::RawFd) -> Option<tokio::time::Instant> {
    let mut byte = [0u8; 1];
    let mut iov = libc::iovec { iov_base: byte.as_mut_ptr().cast(), iov_len: 1 };
    let mut cbuf = [0u64; 16];
    let mut msg: libc::msghdr = unsafe { std::mem::zeroed() };
    msg.msg_iov = &mut iov;
    msg.msg_iovlen = 1;
    msg.msg_control = cbuf.as_mut_ptr().cast();
    msg.msg_controllen = std::mem::size_of_val(&cbuf) as _;
    let n = unsafe { libc::recvmsg(fd, &mut msg, libc::MSG_PEEK | libc::MSG_DONTWAIT) };
    if n <= 0 {
        return None;
    }
    let mut c = unsafe { libc::CMSG_FIRSTHDR(&msg) };
    while !c.is_null() {
        let h = unsafe { &*c };
        if h.cmsg_level == libc::SOL_SOCKET && h.cmsg_type == libc::SCM_TIMESTAMPNS {
            let ts: libc::timespec = unsafe { std::ptr::read_unaligned(libc::CMSG_DATA(c).cast()) };
            let mut now: libc::timespec = unsafe { std::mem::zeroed() };
            unsafe { libc::clock_gettime(libc::CLOCK_REALTIME, &mut now) };
            let inst = tokio::time::Instant::now();
            let age = (now.tv_sec as i128 - ts.tv_sec as i128) * 1_000_000_000 + (now.tv_nsec as i128 - ts.tv_nsec as i128);
            let age = std::time::Duration::from_nanos(age.clamp(0, u64::MAX as i128) as u64);
            return Some(inst.checked_sub(age).unwrap_or(inst));
        }
        c = unsafe { libc::CMSG_NXTHDR(&msg, c) };
    }
    None
}

/// Receive stamps for a socket (the accepted ones inherit the listener's;
/// one accepted before the listener had it gets it at its start).
fn stamp_arrivals(sock: &impl AsRawFd) {
    let on: libc::c_int = 1;
    unsafe {
        libc::setsockopt(
            sock.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_TIMESTAMPNS,
            (&on as *const libc::c_int).cast(),
            std::mem::size_of::<libc::c_int>() as _,
        );
    }
}

/// Connections whose read closed them in the current turn and that wait
/// for `_CleanupSockets` (they do not wait for each other).
static CLOSING: std::sync::Mutex<std::collections::BTreeSet<u64>> = std::sync::Mutex::new(std::collections::BTreeSet::new());

/// A descriptor closed by a read in this turn (`Close()` on a read error,
/// `ScheduleClose` at the end of the stream): it stays part of the turn
/// until `_CleanupSockets` unbinds it, after every read of the turn's
/// poll, and before the next turn's timers and reads.
struct ClosingInTurn(WaitingRead);

impl ClosingInTurn {
    fn new(id: u64) -> Self {
        let at = em_turn(|t| t.poll.unwrap_or(t.start));
        CLOSING.lock().unwrap().insert(id);
        let k = (at, id);
        READS.lock().unwrap().insert(k);
        Self(WaitingRead(k))
    }

    /// A connection accepted before this one closed in this turn too and is not unbound yet.
    fn earlier_closing(&self) -> bool {
        let me = self.0 .0 .1;
        CLOSING.lock().unwrap().iter().any(|&i| i < me)
    }

    /// Other reads of this turn's poll still to run.
    fn others_pending(&self) -> bool {
        let me = self.0 .0;
        em_turn(|t| t.polled_pending(Some(me.1)))
    }
}

impl Drop for ClosingInTurn {
    fn drop(&mut self) {
        CLOSING.lock().unwrap().remove(&self.0 .0 .1);
    }
}

impl Drop for WaitingRead {
    fn drop(&mut self) {
        READS.lock().unwrap().remove(&self.0);
        TURN_MOVED.notify_waiters();
    }
}

/// What a read waiting for the reactor does next.
#[derive(PartialEq)]
enum May {
    Run,
    Wait,
}

/// In this turn's poll, is `me` the next read? The poll's ready list and
/// the reads waiting that came by then, earliest first.
fn next_of_poll(t: &mut EmTurn, me: (tokio::time::Instant, u64), p: tokio::time::Instant) -> May {
    let closing = CLOSING.lock().unwrap();
    let reads = READS.lock().unwrap();
    // A descriptor in the ready list takes its place there.
    let listed = |id: u64| t.ready.iter().any(|&(_, i)| i == id);
    let first = t
        .ready
        .iter()
        .chain(reads.iter().filter(|&&(r, id)| t.in_poll(r, id, p) && !closing.contains(&id) && !listed(id)))
        .min()
        .copied();
    if first.map_or(true, |f| f.1 == me.1) {
        let key = t.ready.iter().find(|&&(_, i)| i == me.1).map_or(me.0, |&(k, _)| k);
        t.ready.retain(|&(_, i)| i != me.1);
        t.delivered.entry(me.1).or_insert(key);
        callback_starts();
        May::Run
    } else {
        May::Wait
    }
}

/// Holding the reactor, may the read `me` run now? Reads the current
/// turn polled run in it, in the order their descriptors became ready;
/// a later read starts the next turn, whose due timers go first.
fn read_may_run(me: (tokio::time::Instant, u64)) -> May {
    em_turn(|t| {
        let now = tokio::time::Instant::now();
        if let Some(p) = t.poll {
            if t.in_poll(me.0, me.1, p) || t.ready.iter().any(|&(_, id)| id == me.1) {
                return next_of_poll(t, me, p);
            }
            if t.polled_pending(Some(me.1)) {
                return May::Wait;
            }
            t.next_turn(now);
            TURN_MOVED.notify_waiters();
        }
        if DUE.lock().unwrap().first().is_some_and(|&(d, _)| d <= t.start) {
            return May::Wait;
        }
        t.open_poll(now);
        TURN_MOVED.notify_waiters();
        next_of_poll(t, me, now)
    })
}

/// Holding the reactor, may `timer`'s callback run now?
fn timer_may_run(timer: &Timer) -> bool {
    let Some(mine) = *timer.at.lock().unwrap() else { return true };
    em_turn(|t| {
        let now = tokio::time::Instant::now();
        if let Some(p) = t.poll {
            // The reads this turn polled come first (and the unbinds of those it closed).
            let closing = CLOSING.lock().unwrap();
            if !t.ready.is_empty() || READS.lock().unwrap().iter().any(|&(r, id)| r <= p && (closing.contains(&id) || !t.delivered.contains_key(&id))) {
                return false;
            }
            drop(closing);
            t.next_turn(now);
            TURN_MOVED.notify_waiters();
        }
        let first = DUE.lock().unwrap().first().copied();
        let earlier = |start| first.is_some_and(|(d, id)| id != timer.id && d <= start);
        if mine > t.start {
            // Not due when this turn began: its other timers, then its
            // poll, then the next turn.
            if earlier(t.start) {
                return false;
            }
            if !READS.lock().unwrap().is_empty() {
                t.open_poll(now);
                TURN_MOVED.notify_waiters();
                return false;
            }
            t.next_turn(now);
        }
        !earlier(t.start)
    })
}

/// Waits until the turn moves on or a timer starts.
async fn wait_turn() {
    let moved = TURN_MOVED.notified();
    let ran = TIMER_RAN.notified();
    tokio::select! {
        _ = moved => {}
        _ = ran => {}
        _ = tokio::time::sleep(std::time::Duration::from_millis(5)) => {}
    }
}

/// Hold the reactor for the callback of `timer`.
pub async fn timer_reactor(timer: &Timer) -> ReactorGuard {
    loop {
        let g = reactor().await;
        if timer_may_run(timer) {
            callback_starts();
            timer.leave();
            TURN_MOVED.notify_waiters();
            return g;
        }
        drop(g);
        wait_turn().await;
    }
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

/// Holds the reactor for the read `waiting` in its turn. `None`: the
/// process was told to stop first.
async fn read_turn<S: Service>(
    service: &S,
    conn: &mut S::Conn,
    ctx: &mut ConnCtx<S::Control>,
    control_rx: &mut mpsc::UnboundedReceiver<Lent<S::Control>>,
    stop: &mut watch::Receiver<(Stop, bool)>,
    waiting: &WaitingRead,
) -> Option<ReactorGuard> {
    loop {
        let g = lock_reactor(service, conn, ctx, control_rx, Some(&mut *stop)).await?;
        if crashed() || STOPPING.load(Ordering::SeqCst) {
            return Some(g);
        }
        match read_may_run(waiting.0) {
            May::Run => return Some(g),
            May::Wait => {
                drop(g);
                wait_turn().await;
            }
        }
    }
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
                    run_own(service, conn, ctx, control_rx).await;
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
                run_own(service, conn, ctx, control_rx).await;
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

/// What the chunk's commands sent to this connection itself through its
/// queue: in Ruby a direct `send_data` of that callback. No other callback
/// runs while this read holds the reactor, so every message waiting now
/// is one of them. Sent before the close, it is queued like the callback's
/// other pages (and written when the close's turn writes them).
async fn run_own<S: Service>(
    service: &S,
    conn: &mut S::Conn,
    ctx: &mut ConnCtx<S::Control>,
    control_rx: &mut mpsc::UnboundedReceiver<Lent<S::Control>>,
) {
    while let Ok(msg) = control_rx.try_recv() {
        ctx.pre_close = msg.2 && ctx.closing && ctx.close_writes && ctx.close_mark.is_some_and(|m| msg.1 < m);
        run_control(service, conn, ctx, control_rx, msg).await;
        ctx.pre_close = false;
    }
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
        ctx.clear_backlog();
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
    polled: Polled,
) -> anyhow::Result<()> {
    let _ = stream.set_nodelay(true);
    stamp_arrivals(&stream);
    let ip = addr.ip().to_string();
    tracing::info!("{}: [Connected IP:] {ip}", service.name());
    let (mut rd, mut wr) = stream.into_split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    // Set when the descriptor is deleted: EventMachine writes without blocking
    // (`writev` of what the socket takes) and drops the pages still queued, so
    // a peer that stopped reading never holds the close (or the reactor) up.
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
    let control_tx = ControlTx(control_tx, Default::default(), Default::default(), id);
    let mut ctx = ConnCtx {
        id,
        ip,
        crypt: Crypt::none(),
        out: out_tx,
        pending: Vec::new(),
        backlog: Default::default(),
        control_tx,
        closing: false,
        keep_pending: false,
        write_before_close: false,
        write_after_read: false,
        pages_turn: 0,
        close_turn: None,
        close_mark: None,
        close_writes: false,
        pre_close: false,
    };
    let mut conn = service.new_conn();
    let mut buf = vec![0u8; 16 * 1024];
    let mut errors = 0u32;
    // The reactor turn found the socket readable while pages were still queued.
    let mut early: Option<usize> = None;
    // Readiness is checked without reading: EventMachine reads only when the
    // reactor reaches the descriptor, so what arrives meanwhile comes in the
    // same chunk.
    let mut pk = [0u8; 1];
    // A read error in a turn closes at once and unbinds in that same turn.
    let mut closed_in_turn = None;
    // The end of the stream (or a reset) was seen before the reactor reached
    // this descriptor: its turn's `Read` finds it.
    let mut eof_unread = false;
    // The write turn found the socket readable: its read runs in that turn.
    let mut carried: Option<ReactorGuard> = None;
    let mut stopped = false;
    // The reactor is going away: `~EventMachine_t` unbinds the descriptors in accept order.
    let mut teardown = false;
    // Closed by another callback of this turn while its data was in this
    // turn's poll: its event still runs `Read()` (what it sends is dropped).
    let mut read_closed = false;
    'conn: while !ctx.closing || read_closed {
        if early.is_none() && !read_closed && !ctx.backlog.is_empty() {
            // A reactor turn with EPOLLOUT armed (every server calls `EM.epoll`): the socket
            // is read first if it is readable, then up to 16 pages are written.
            // A read that finds the end of the stream closes; the rest of the queue is lost.
            // EPOLLOUT is armed for the turn after the one that queued the pages
            // (`_ModifyDescriptors`), so that turn comes first, its due timers before it.
            // The descriptor is ready from `_ModifyDescriptors` on, or from
            // its data's arrival if that came first.
            // Its place is the one the turn's poll gives it.
            let waiting = WaitingRead::at(ctx.id, after_all());
            let got = read_turn(&*service, &mut conn, &mut ctx, &mut control_rx, &mut stop, &waiting).await;
            drop(waiting);
            let Some(g) = got else {
                exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
                teardown = true;
                break;
            };
            wait_reactor().await;
            if ctx.closing {
                // Another callback closed it meanwhile (a pushout). Closed earlier
                // in this turn, its event still runs `Read()` (each chunk is
                // dispatched; what it sends is dropped) and then `Write()`.
                // Pages are written when EPOLLOUT was armed by the close's turn;
                // younger ones die with the descriptor at that turn's end.
                if ctx.close_turn == Some(turn_seq()) {
                    for _ in 0..10 {
                        let polled = {
                            let mut fut = std::pin::pin!(tokio::task::unconstrained(rd.read(&mut buf)));
                            std::future::poll_fn(|cx| std::task::Poll::Ready(fut.as_mut().poll(cx))).await
                        };
                        let n = match polled {
                            std::task::Poll::Ready(Ok(n)) if n > 0 => n,
                            _ => break,
                        };
                        if dispatch(&*service, &mut conn, &mut ctx, &buf[..n], &mut errors).await {
                            break;
                        }
                        ctx.flush();
                    }
                }
                if ctx.close_turn.is_some_and(|c| c < ctx.pages_turn) {
                    ctx.clear_backlog();
                } else {
                    ctx.write_pages();
                }
                closed_in_turn = Some(g);
                break;
            }
            let polled = {
                let mut fut = std::pin::pin!(tokio::task::unconstrained(rd.peek(&mut pk)));
                std::future::poll_fn(|cx| std::task::Poll::Ready(fut.as_mut().poll(cx))).await
            };
            let polled = match polled {
                std::task::Poll::Ready(r) => Some(r),
                std::task::Poll::Pending => None,
            };
            match polled {
                Some(Ok(0)) | Some(Err(_)) => {
                    ctx.write_pages();
                    ctx.clear_backlog();
                    ctx.closing = true;
                    closed_in_turn = Some(g);
                    break;
                }
                Some(Ok(n)) => {
                    early = Some(n);
                    ctx.write_after_read = true;
                    carried = Some(g);
                }
                None => {
                    ctx.write_pages();
                    drop(g);
                    continue;
                }
            }
        }
        let ev = if let Some(n) = early.take() { Ev::Read(n) } else if std::mem::take(&mut read_closed) { Ev::Read(0) } else { tokio::select! {
            // The end of the stream schedules the close; the unbind follows in the same turn.
            // (Not closed yet: until its turn's `Read()` finds it, what others send is queued.)
            n = rd.peek(&mut pk) => match n { Ok(0) | Err(_) => { eof_unread = true; break } Ok(n) => Ev::Read(n) },
            Some(msg) = control_rx.recv() => Ev::Control(msg),
            _ = stop.changed() => Ev::Stop,
        } };
        match ev {
            Ev::Read(_) => {
                let reactor_guard = match carried.take() {
                    Some(g) => g,
                    None => {
                        // The turn's due timers run before its reads.
                        let at = arrival(rd.as_ref().as_raw_fd()).unwrap_or_else(tokio::time::Instant::now);
                        let waiting = WaitingRead::at(ctx.id, at);
                        let got = read_turn(&*service, &mut conn, &mut ctx, &mut control_rx, &mut stop, &waiting).await;
                        drop(waiting);
                        let Some(g) = got else {
                            exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
                            teardown = true;
                            break;
                        };
                        wait_reactor().await;
                        // Pages queued for it meanwhile (by the turn its data
                        // came during) armed EPOLLOUT for this turn: the event
                        // runs `Read()`, then `Write()`.
                        // (This read is the descriptor's event of this poll.)
                        if !ctx.backlog.is_empty() && ctx.pages_turn <= turn_seq() {
                            ctx.write_after_read = true;
                        }
                        g
                    }
                };
                // `ConnectionDescriptor::Read` reads the socket up to 10 times in
                // one turn and dispatches each chunk, also after a handler called
                // close_connection (what is sent then is dropped).
                // (Each read is polled outside tokio's task budget: the chunk's
                // handlers can spend it, and a read refused for that would end
                // the turn's `Read()` early while data is waiting (N54-3).)
                let first = {
                    let mut fut = std::pin::pin!(tokio::task::unconstrained(rd.read(&mut buf)));
                    std::future::poll_fn(|cx| std::task::Poll::Ready(fut.as_mut().poll(cx))).await
                };
                let mut n = match first {
                    std::task::Poll::Ready(Ok(m)) if m > 0 => m,
                    // `r < 0`: `Close()` at once; the descriptor is unbound at the end of this turn.
                    std::task::Poll::Ready(Err(_)) => {
                        ctx.closing = true;
                        closed_in_turn = Some(reactor_guard);
                        break 'conn;
                    }
                    // the end of the stream with nothing read: the close is scheduled
                    // and `_CleanupSockets` unbinds at the end of this turn
                    std::task::Poll::Ready(Ok(_)) => {
                        ctx.closing = true;
                        closed_in_turn = Some(reactor_guard);
                        break 'conn;
                    }
                    std::task::Poll::Pending => continue 'conn,
                };
                let mut reads = 1;
                loop {
                    // `receive_data`: the chunk is parsed (and decrypted) as a whole,
                    // then `do_command` runs every command, also after a handler
                    // closed the connection.
                    if dispatch(&*service, &mut conn, &mut ctx, &buf[..n], &mut errors).await {
                        break 'conn;
                    }
                    run_own(&*service, &mut conn, &mut ctx, &mut control_rx).await;
                    // EventMachine writes what the chunk's commands sent once
                    // `receive_data` returns; a `close_connection` during the chunk
                    // discarded all of it (`close` cleared the queue).
                    ctx.flush();
                    if reads >= 10 {
                        break;
                    }
                    let polled = {
                        let mut fut = std::pin::pin!(tokio::task::unconstrained(rd.read(&mut buf)));
                        std::future::poll_fn(|cx| std::task::Poll::Ready(fut.as_mut().poll(cx))).await
                    };
                    match polled {
                        // The end of the stream is found again by the next turn's read.
                        std::task::Poll::Ready(Ok(m)) if m > 0 => {
                            n = m;
                            reads += 1;
                        }
                        // `r < 0` (a reset after the data): `Close()` now, and
                        // `_CleanupSockets` unbinds at the end of this same turn.
                        std::task::Poll::Ready(Err(_)) => {
                            ctx.closing = true;
                            closed_in_turn = Some(reactor_guard);
                            break 'conn;
                        }
                        _ => break,
                    }
                }
                // A timer that closed the connection while this read waited for the
                // reactor ran in the same turn: its pages go out in this turn's write.
                if ctx.write_after_read || ctx.write_before_close {
                    ctx.write_after_read = false;
                    ctx.write_before_close = false;
                    ctx.write_pages();
                }
                if ctx.closing {
                    // `close_connection` from this read: unbound by this turn's `_CleanupSockets`.
                    if !crashed() {
                        closed_in_turn = Some(reactor_guard);
                    }
                    break 'conn;
                }
            }
            // Part of the callback that sent it.
            Ev::Control(msg) => {
                run_control(&*service, &mut conn, &mut ctx, &mut control_rx, msg).await;
                run_own(&*service, &mut conn, &mut ctx, &mut control_rx).await;
                if ctx.closing && !ctx.write_before_close && ctx.close_turn == Some(turn_seq()) {
                    let fd = rd.as_ref().as_raw_fd();
                    read_closed = em_turn(|t| match t.poll {
                        Some(p) => t.ready.iter().any(|&(_, i)| i == ctx.id) || (!t.delivered.contains_key(&ctx.id) && arrival(fd).is_some_and(|a| a <= p)),
                        None => false,
                    });
                }
            }
            Ev::Stop => {
                exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
                stopped = true;
                teardown = true;
                break;
            }
        }
    }

    drop(polled);
    // A close (the end of the stream, or a handler's close_connection)
    // unbinds in a later reactor turn. A TERM trapped before that turn logs
    // this connection's player out with the others, and the dying reactor
    // then unbinds it in accept order.
    let mut held = closed_in_turn.take();
    if held.is_none() && eof_unread && !teardown && !crashed() {
        // EventMachine's `Read` finds the end of the stream in a turn, like any read.
        let waiting = WaitingRead::at(ctx.id, note_eof(ctx.id));
        held = read_turn(&*service, &mut conn, &mut ctx, &mut control_rx, &mut stop, &waiting).await;
        drop(waiting);
        if !ctx.closing {
            ctx.close_turn = Some(turn_seq());
        }
        ctx.closing = true;
        // Pages queued for it meanwhile armed EPOLLOUT for this turn: after
        // `Read()` finds the end of the stream, `Write()` still writes them (N56-1).
        if held.is_some() && !crashed() && !ctx.backlog.is_empty() && ctx.pages_turn <= turn_seq() {
            ctx.write_pages();
        }
        if held.is_none() && !crashed() {
            exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
            stopped = true;
            teardown = true;
        } else {
            wait_reactor().await;
        }
    }
    // Closed by another connection's read callback (a pushout) in this turn's
    // poll: `_CleanupSockets` unbinds it at the end of the turn too.
    if held.is_none()
        && !teardown
        && !crashed()
        && !ctx.write_before_close
        && ctx.close_turn.is_some_and(|c| c == turn_seq())
        && em_turn(|t| t.poll.is_some())
    {
        held = lock_reactor(&*service, &mut conn, &mut ctx, &mut control_rx, Some(&mut stop)).await;
        if held.is_none() && !crashed() {
            exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
            stopped = true;
            teardown = true;
        } else if held.is_some() {
            wait_reactor().await;
        }
    }
    // `_CleanupSockets` runs after every read of the turn's poll.
    let mut in_turn = None;
    if let Some(g) = held.take() {
        let c = ClosingInTurn::new(ctx.id);
        let mut g = Some(g);
        // `_CleanupSockets` then deletes the closed descriptors in the order of
        // its descriptor list (accept order).
        while !crashed() && !STOPPING.load(Ordering::SeqCst) && (c.others_pending() || c.earlier_closing()) {
            drop(g.take());
            wait_turn().await;
            match lock_reactor(&*service, &mut conn, &mut ctx, &mut control_rx, Some(&mut stop)).await {
                Some(n) => {
                    wait_reactor().await;
                    g = Some(n);
                }
                None => break,
            }
        }
        if g.is_none() && !crashed() {
            exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
            stopped = true;
            teardown = true;
        }
        held = g;
        in_turn = Some(c);
    }
    if held.is_none() && !teardown && !crashed() {
        match lock_reactor(&*service, &mut conn, &mut ctx, &mut control_rx, Some(&mut stop)).await {
            Some(g) => held = Some(g),
            None if crashed() => {}
            None => {
                exit_logouts(&*service, &mut conn, &mut ctx, &stop).await;
                stopped = true;
                teardown = true;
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
        // EventMachine's next poll writes what a timer callback sent before its
        // close_connection; the descriptor is cleaned up (unbind) after that.
        if ctx.write_before_close {
            // The poll after the timer's close: a readable socket is read
            // first (up to 10 chunks, each dispatched; what they send is
            // dropped), then up to 16 pages are written.
            ctx.flush();
            for _ in 0..10 {
                let polled = {
                    let mut fut = std::pin::pin!(tokio::task::unconstrained(rd.read(&mut buf)));
                    std::future::poll_fn(|cx| std::task::Poll::Ready(fut.as_mut().poll(cx))).await
                };
                let n = match polled {
                    std::task::Poll::Ready(Ok(n)) if n > 0 => n,
                    _ => break,
                };
                if dispatch(&*service, &mut conn, &mut ctx, &buf[..n], &mut errors).await {
                    break;
                }
                ctx.flush();
            }
            ctx.write_pages();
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
        // The descriptor is gone: EventMachine deletes it with its unwritten
        // pages, and what unbind sends to it is never written.
        ctx.pending.clear();
        ctx.clear_backlog();
        // Unbound: the next closed descriptor's turn in `_CleanupSockets`.
        drop(in_turn.take());
    }
    drop(live);
    // `_CleanupSockets` closes the descriptor with the unbind: a connection
    // object that lingers (a duel playing on) does so without its socket.
    ctx.out = mpsc::unbounded_channel().0;
    gone.notify_one();
    let _ = writer.await;
    drop(rd);
    // The reactor stops (EM.stop) or crashes: nothing lingers past it.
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
