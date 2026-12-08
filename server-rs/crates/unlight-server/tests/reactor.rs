//! EventMachine runs every callback of a server process on one reactor
//! thread: a command handler runs to its end before another connection's
//! starts, and what it does to another connection (a direct call such as
//! `sc_keep_alive` or a chat line) is done before the next callback.

use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use unlight_protocol::{encode_client_frame, Crypt, Inbound};
use unlight_server::net::{serve, ConnCtx, ControlTx, Service};

#[derive(Default)]
struct Toy {
    counter: AtomicI64,
    active: AtomicUsize,
    max_active: AtomicUsize,
    marks: AtomicI64,
    peers: Mutex<Vec<(u64, ControlTx<()>)>>,
    /// Connections that sent command 4: their unbind reaches themselves
    /// (as Match's `leave` delivers `sc_channel_exit_success` to its own player).
    big: Mutex<Vec<u64>>,
    /// Connections unbound so far.
    unbound: AtomicUsize,
}

impl Service for Toy {
    type Conn = ();
    type Control = ();

    fn name(&self) -> &'static str {
        "ToyServer"
    }

    fn command_count(&self) -> usize {
        10
    }

    fn new_conn(&self) {}

    async fn handle(&self, _conn: &mut (), ctx: &mut ConnCtx<()>, cmd: Inbound) -> anyhow::Result<()> {
        match cmd.cmd {
            // Read, wait on the database, write: no other handler may run in between.
            1 => {
                let a = self.active.fetch_add(1, Ordering::SeqCst) + 1;
                self.max_active.fetch_max(a, Ordering::SeqCst);
                let v = self.counter.load(Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(2)).await;
                self.counter.store(v + 1, Ordering::SeqCst);
                self.active.fetch_sub(1, Ordering::SeqCst);
                ctx.send(vec![0, 1]);
            }
            // Register, then reach every other connection.
            2 => {
                let me = ctx.id;
                let peers: Vec<_> = {
                    let mut p = self.peers.lock().unwrap();
                    p.push((me, ctx.control_sender()));
                    p.iter().filter(|(id, _)| *id != me).map(|(_, tx)| tx.clone()).collect()
                };
                for tx in peers {
                    let _ = tx.send(());
                }
                ctx.send(vec![0, 2]);
            }
            // Far more output than the socket buffers take.
            4 => {
                self.big.lock().unwrap().push(ctx.id);
                for _ in 0..64 {
                    ctx.send(vec![7u8; 256 * 1024]);
                }
            }
            // A long callback: the reactor is busy.
            5 => {
                tokio::time::sleep(Duration::from_millis(300)).await;
                ctx.send(vec![0, 5]);
            }
            // How many connections were unbound.
            6 => ctx.send(vec![0, 6, self.unbound.load(Ordering::SeqCst) as u8]),
            // What the other connections' part left.
            3 => ctx.send(vec![0, 3, self.marks.load(Ordering::SeqCst) as u8]),
            _ => {}
        }
        Ok(())
    }

    async fn control(&self, _conn: &mut (), _ctx: &mut ConnCtx<()>, _msg: ()) -> anyhow::Result<()> {
        tokio::time::sleep(Duration::from_millis(30)).await;
        self.marks.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    async fn logout(&self, _conn: &mut (), _ctx: &mut ConnCtx<()>) {}

    async fn unbind(&self, _conn: &mut (), ctx: &mut ConnCtx<()>) {
        self.unbound.fetch_add(1, Ordering::SeqCst);
        if self.big.lock().unwrap().contains(&ctx.id) {
            let _ = ctx.control_sender().send(());
        }
    }
}

async fn start() -> (Arc<Toy>, String) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap().to_string();
    let toy = Arc::new(Toy::default());
    tokio::spawn(serve(toy.clone(), l));
    (toy, addr)
}

fn frame(cmd: u16) -> Vec<u8> {
    encode_client_frame(&cmd.to_be_bytes(), &Crypt::none())
}

/// One reply frame: its payload.
async fn reply(s: &mut TcpStream) -> Vec<u8> {
    let mut len = [0u8; 4];
    s.read_exact(&mut len).await.unwrap();
    let n = u32::from_be_bytes(len) as usize;
    let mut body = vec![0u8; n + 1];
    s.read_exact(&mut body).await.unwrap();
    body.pop();
    body
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn handlers_of_different_connections_never_interleave() {
    let (toy, addr) = start().await;
    let mut tasks = Vec::new();
    for _ in 0..4 {
        let addr = addr.clone();
        tasks.push(tokio::spawn(async move {
            let mut s = TcpStream::connect(&addr).await.unwrap();
            for _ in 0..10 {
                s.write_all(&frame(1)).await.unwrap();
                reply(&mut s).await;
            }
        }));
    }
    for t in tasks {
        t.await.unwrap();
    }
    assert_eq!(toy.max_active.load(Ordering::SeqCst), 1);
    assert_eq!(toy.counter.load(Ordering::SeqCst), 40);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn what_a_callback_does_to_another_connection_is_done_before_the_next_callback() {
    let (toy, addr) = start().await;
    let mut a = TcpStream::connect(&addr).await.unwrap();
    let mut b = TcpStream::connect(&addr).await.unwrap();
    a.write_all(&frame(2)).await.unwrap();
    reply(&mut a).await;
    b.write_all(&frame(2)).await.unwrap();
    reply(&mut b).await;
    // B reached A; A's part takes 30 ms, and the next callback comes after it.
    b.write_all(&frame(3)).await.unwrap();
    assert_eq!(reply(&mut b).await, vec![0, 3, 1]);
    assert_eq!(toy.marks.load(Ordering::SeqCst), 1);
}

/// A peer that stops reading and half-closes: EventMachine drops the pages it
/// could not write when the descriptor goes, so the other connections go on.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_peer_that_stops_reading_does_not_hold_the_reactor() {
    let (_toy, addr) = start().await;
    let sock = tokio::net::TcpSocket::new_v4().unwrap();
    sock.set_recv_buffer_size(4096).unwrap();
    let mut a = sock.connect(addr.parse().unwrap()).await.unwrap();
    a.write_all(&frame(4)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(500)).await;
    a.shutdown().await.unwrap();
    tokio::time::sleep(Duration::from_millis(500)).await;
    let mut b = TcpStream::connect(&addr).await.unwrap();
    b.write_all(&frame(1)).await.unwrap();
    let r = tokio::time::timeout(Duration::from_secs(5), reply(&mut b)).await;
    assert_eq!(r.expect("B's reply while A is unread"), vec![0, 1]);
    drop(a);
}

/// EventMachine reads a socket only when the reactor reaches it: a command
/// that arrives in two pieces while another callback runs is read, and
/// parsed, as one chunk.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_command_split_while_the_reactor_is_busy_arrives_whole() {
    let (_toy, addr) = start().await;
    let mut a = TcpStream::connect(&addr).await.unwrap();
    let mut b = TcpStream::connect(&addr).await.unwrap();
    b.set_nodelay(true).unwrap();
    a.write_all(&frame(5)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    let f = frame(1);
    b.write_all(&f[..3]).await.unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    b.write_all(&f[3..]).await.unwrap();
    assert_eq!(reply(&mut a).await, vec![0, 5]);
    let r = tokio::time::timeout(Duration::from_secs(3), reply(&mut b)).await;
    assert_eq!(r.expect("B's command read whole"), vec![0, 1]);
}

/// A peer that closes (FIN, or RST) and another connection's command found in
/// the same reactor turn: EventMachine's `Read` schedules the close and
/// `_CleanupSockets` unbinds it at the end of the turn, after every read of
/// that turn's poll. So the command still sees the closing peer (R51-3).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[allow(deprecated)] // SO_LINGER 0 sends the reset
async fn a_close_found_in_a_turn_unbinds_after_that_turn_s_reads() {
    for rst in [false, true] {
        let (toy, addr) = start().await;
        let a = TcpStream::connect(&addr).await.unwrap();
        let mut b = TcpStream::connect(&addr).await.unwrap();
        b.write_all(&frame(6)).await.unwrap();
        assert_eq!(reply(&mut b).await, vec![0, 6, 0]);
        {
            // another callback holds the reactor while both arrive
            let _busy = unlight_server::net::reactor().await;
            if rst {
                a.set_linger(Some(Duration::ZERO)).unwrap();
            }
            drop(a);
            tokio::time::sleep(Duration::from_millis(30)).await;
            b.write_all(&frame(6)).await.unwrap();
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        assert_eq!(reply(&mut b).await, vec![0, 6, 0], "rst {rst}: the command ran before the unbind");
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(toy.unbound.load(Ordering::SeqCst), 1);
    }
}

/// Data then a reset in one read: the same, the unbind waits for the turn's other reads.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[allow(deprecated)] // SO_LINGER 0 sends the reset
async fn data_and_reset_in_one_read_unbind_after_that_turn_s_reads() {
    let (toy, addr) = start().await;
    let mut a = TcpStream::connect(&addr).await.unwrap();
    let mut b = TcpStream::connect(&addr).await.unwrap();
    b.write_all(&frame(6)).await.unwrap();
    assert_eq!(reply(&mut b).await, vec![0, 6, 0]);
    {
        let _busy = unlight_server::net::reactor().await;
        a.write_all(&frame(9)).await.unwrap();
        a.set_linger(Some(Duration::ZERO)).unwrap();
        drop(a);
        tokio::time::sleep(Duration::from_millis(30)).await;
        b.write_all(&frame(6)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    assert_eq!(reply(&mut b).await, vec![0, 6, 0]);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(toy.unbound.load(Ordering::SeqCst), 1);
}
