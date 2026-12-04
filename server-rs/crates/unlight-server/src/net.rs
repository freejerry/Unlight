//! Connection handling shared by every service (`protocol/ulserver.rb`).
//!
//! Each TCP connection runs in one task that owns the service's connection
//! state, so handlers run one at a time per connection like EventMachine's
//! callbacks. Other connections reach it through a control channel (used for
//! push-out on double login and the periodic keep-alive).

use std::future::Future;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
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

/// Tell every `serve` loop of the process to stop.
pub fn request_stop(how: Stop) {
    let _ = stop_channel().send(how);
}

/// Wait for SIGTERM or SIGINT and stop the servers the way the original does.
pub fn spawn_signal_watch() {
    tokio::spawn(async {
        #[cfg(unix)]
        {
            let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) else { return };
            tokio::select! {
                _ = term.recv() => request_stop(Stop::Term),
                _ = tokio::signal::ctrl_c() => request_stop(Stop::Interrupt),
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

pub fn reactor_crash(service: &str, msg: &str) -> ! {
    tracing::error!("{service}: uncaught exception, server process ends: {msg}");
    std::process::exit(1)
}

/// Ruby's `rescue => e` around a command or a timer: a panic (an exception
/// the duel engine raised) becomes the error the caller logs, and the
/// connection goes on.
async fn rescued<T>(fut: impl Future<Output = anyhow::Result<T>>) -> anyhow::Result<T> {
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
    control_tx: mpsc::UnboundedSender<C>,
    closing: bool,
    keep_pending: bool,
}

impl<C> ConnCtx<C> {
    /// Frame and queue a server payload (`ULServer#send_data`).
    ///
    /// Like EventMachine, frames are written once the current handler
    /// returns, so database changes made by the handler are visible before
    /// the client sees the reply.
    pub fn send(&mut self, payload: Vec<u8>) {
        // After `close_connection` EventMachine drops what is sent.
        if self.closing && !self.keep_pending {
            return;
        }
        self.pending.push(encode_server_frame(&payload, &self.crypt));
    }

    fn flush(&mut self) {
        for f in self.pending.drain(..) {
            let _ = self.out.send(f);
        }
    }

    /// `set_session_key`: encryption applies to the following frames in both directions.
    pub fn set_session_key(&mut self, key: &str) {
        self.crypt = Crypt::from_hex(key);
    }

    pub fn clear_session_key(&mut self) {
        self.crypt = Crypt::none();
    }

    /// `close_connection`: EventMachine closes at once and discards what the
    /// current handler queued, so those frames never reach the client.
    /// (Unless `deliver_on_close` was called first.)
    pub fn close(&mut self) {
        self.closing = true;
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
    pub fn control_sender(&self) -> mpsc::UnboundedSender<C> {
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

    /// How often `exit_server`'s `@@online_list.clone.each_value{|o| o.logout}`
    /// reaches this connection: once per player id it is registered under.
    fn exit_logouts(&self, _conn_id: u64) -> usize {
        1
    }

    /// After `unbind`: true while something the connection object owns keeps
    /// running in the original without the socket (a raid duel whose logout
    /// raised stays in `MultiDuel.update`). Its control messages go on.
    fn lingers(&self, _conn: &Self::Conn, _ctx: &ConnCtx<Self::Control>) -> bool {
        false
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
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                // EventMachine handles a failed accept itself and keeps serving.
                let (stream, addr) = match accepted {
                    Ok(a) => a,
                    Err(e) => {
                        tracing::warn!("{}: accept failed {e}", service.name());
                        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                        continue;
                    }
                };
                let service = service.clone();
                let stop = conn_stop.subscribe();
                conns.spawn(async move {
                    if let Err(e) = run_conn(service.clone(), stream, addr, stop).await {
                        tracing::warn!("{}: connection error {e}", service.name());
                    }
                });
            }
            Some(_) = conns.join_next(), if !conns.is_empty() => {}
            _ = stop.changed() => break,
        }
    }
    let how = *stop.borrow();
    let mut logout = false;
    if how == Stop::Term {
        match service.exit_server().await {
            Ok(()) => logout = service.exit_logs_out(),
            Err(e) => tracing::error!("{}: [exit_server] {e:#}", service.name()),
        }
    }
    let _ = conn_stop.send((how, logout));
    while conns.join_next().await.is_some() {}
    Ok(())
}

async fn run_conn<S: Service>(
    service: Arc<S>,
    stream: TcpStream,
    addr: SocketAddr,
    mut stop: watch::Receiver<(Stop, bool)>,
) -> anyhow::Result<()> {
    let _ = stream.set_nodelay(true);
    let ip = addr.ip().to_string();
    tracing::info!("{}: [Connected IP:] {ip}", service.name());
    let (mut rd, mut wr) = stream.into_split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let writer = tokio::spawn(async move {
        while let Some(frame) = out_rx.recv().await {
            if wr.write_all(&frame).await.is_err() {
                break;
            }
        }
        let _ = wr.shutdown().await;
    });

    let (control_tx, mut control_rx) = mpsc::unbounded_channel();
    let mut ctx = ConnCtx {
        id: NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed),
        ip,
        crypt: Crypt::none(),
        out: out_tx,
        pending: Vec::new(),
        control_tx,
        closing: false,
        keep_pending: false,
    };
    let mut conn = service.new_conn();
    let mut buf = vec![0u8; 16 * 1024];
    let mut errors = 0u32;

    'conn: while !ctx.closing {
        tokio::select! {
            n = rd.read(&mut buf) => {
                let n = match n { Ok(0) | Err(_) => break, Ok(n) => n };
                wait_reactor().await;
                // `receive_data`: the chunk is parsed (and decrypted) as a whole,
                // then `do_command` runs every command, also after a handler
                // closed the connection.
                for cmd in data2command(&buf[..n], &ctx.crypt) {
                    let Some(cmd) = cmd else {
                        // `cmd[0] > @func_list.size` on a nil command number raises
                        // outside do_command's rescue: the exception leaves EM.run.
                        reactor_crash(service.name(), "undefined method `>' for nil:NilClass");
                    };
                    let count = service.command_count();
                    trace_command(service.name(), cmd.cmd, cmd.body.len());
                    if cmd.cmd as usize > count {
                        tracing::error!("{}: [invalid comanndNo.] >> {}", service.name(), cmd.cmd);
                        if errors > COMMAND_ERROR_MAX {
                            tracing::error!("{}: [ErrorMAX disconnect!] >> {}", service.name(), cmd.cmd);
                            service.logout(&mut conn, &mut ctx).await;
                        } else {
                            errors += 1;
                        }
                    } else if cmd.cmd == 0 && cmd.body.len() < 4 && service.name() != "AuthServer" {
                        // `negotiation(nil)`: the truncated id reads as nil, `Player[nil]`
                        // finds nobody and the connection is closed.
                        tracing::error!("<UID:>{}: [negotiatin fail] :0", service.name());
                        ctx.close();
                    } else if let Err(e) = rescued(service.handle(&mut conn, &mut ctx, cmd)).await {
                        tracing::error!("{}: [docommand:] fatal error {e:#}", service.name());
                    }
                    service.after(&mut conn, &mut ctx).await;
                }
                // EventMachine writes what the chunk's commands sent once
                // `receive_data` returns; a `close_connection` during the chunk
                // discarded all of it (`close` cleared the queue).
                ctx.flush();
                if ctx.closing {
                    break 'conn;
                }
            }
            Some(msg) = control_rx.recv() => {
                wait_reactor().await;
                if let Err(e) = rescued(service.control(&mut conn, &mut ctx, msg)).await {
                    tracing::error!("{}: [control] fatal error {e:#}", service.name());
                }
                if ctx.closing && ctx.keep_pending {
                    while let Ok(msg) = control_rx.try_recv() {
                        if let Err(e) = rescued(service.control(&mut conn, &mut ctx, msg)).await {
                            tracing::error!("{}: [control] fatal error {e:#}", service.name());
                        }
                    }
                }
                service.after(&mut conn, &mut ctx).await;
                ctx.flush();
                ctx.keep_pending = false;
            }
            _ = stop.changed() => {
                // `exit_server` logs the online players out; the dying reactor then unbinds below.
                if stop.borrow().1 {
                    for _ in 0..service.exit_logouts(ctx.id) {
                        service.logout(&mut conn, &mut ctx).await;
                        service.after(&mut conn, &mut ctx).await;
                    }
                    ctx.flush();
                }
                break;
            }
        }
    }

    service.unbind(&mut conn, &mut ctx).await;
    service.after(&mut conn, &mut ctx).await;
    ctx.flush();
    while service.lingers(&conn, &ctx) {
        tokio::select! {
            msg = control_rx.recv() => {
                let Some(msg) = msg else { break };
                if let Err(e) = rescued(service.control(&mut conn, &mut ctx, msg)).await {
                    tracing::error!("{}: [control] fatal error {e:#}", service.name());
                }
                service.after(&mut conn, &mut ctx).await;
                ctx.flush();
            }
            _ = stop.changed() => break,
        }
    }
    drop(ctx);
    let _ = writer.await;
    Ok(())
}
