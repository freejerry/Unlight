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
    /// Connections that sent command 7, in the order it ran.
    order: Mutex<Vec<u64>>,
    /// Connections that sent command 9: they close and linger after their unbind.
    lingering: Mutex<Vec<u64>>,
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
            // Note the order of the turn's reads.
            7 => self.order.lock().unwrap().push(ctx.id),
            // Who am I.
            8 => ctx.send(vec![0, 8, ctx.id as u8]),
            // Close, and keep running after the unbind (a duel playing on).
            9 => {
                self.lingering.lock().unwrap().push(ctx.id);
                ctx.close();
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

    fn lingers(&self, _conn: &(), ctx: &ConnCtx<()>) -> bool {
        self.lingering.lock().unwrap().contains(&ctx.id)
    }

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

/// Commands of different connections found by one poll run in the order
/// their bytes arrived: `_RunEpollOnce` walks `epoll_wait`'s ready list,
/// which keeps the order the descriptors became ready (N52-1).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn reads_of_one_turn_run_in_arrival_order() {
    let (toy, addr) = start().await;
    let mut conns = Vec::new();
    for _ in 0..6 {
        let mut c = TcpStream::connect(&addr).await.unwrap();
        c.write_all(&frame(8)).await.unwrap();
        let id = reply(&mut c).await[2] as u64;
        conns.push((id, c));
    }
    for round in 0..5 {
        toy.order.lock().unwrap().clear();
        // a different order each round, never the accept order
        let mut sent = Vec::new();
        {
            let _busy = unlight_server::net::reactor().await;
            for k in 0..conns.len() {
                let i = (conns.len() - 1 - k + round) % conns.len();
                let (id, c) = &mut conns[i];
                c.write_all(&frame(7)).await.unwrap();
                sent.push(*id);
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(*toy.order.lock().unwrap(), sent, "round {round}");
    }
}

/// The same when the whole process was frozen while the bytes came (a
/// SIGSTOP, a long blocking call): every task notices its socket at once,
/// and the arrival order still decides (N52-1).
#[test]
fn reads_found_after_a_freeze_run_in_arrival_order() {
    for workers in [1, 4] {
        if workers == 1 {
            let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
            rt.block_on(frozen(workers));
        } else {
            let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(workers).enable_all().build().unwrap();
            rt.block_on(frozen(workers));
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
/// `_CleanupSockets` closes the descriptor at the unbind: what lingers after it
/// (a Quest duel playing on) does not keep the TCP connection open.
async fn a_lingering_connection_object_has_closed_its_socket() {
    let (_toy, addr) = start().await;
    let mut a = TcpStream::connect(&addr).await.unwrap();
    a.write_all(&frame(9)).await.unwrap();
    let mut b = [0u8; 16];
    let n = tokio::time::timeout(Duration::from_secs(2), a.read(&mut b)).await.expect("socket left open while lingering");
    assert!(matches!(n, Ok(0) | Err(_)));
}

async fn frozen(workers: usize) {
    {
        let (toy, addr) = start().await;
        let mut conns = Vec::new();
        for _ in 0..6 {
            let mut c = TcpStream::connect(&addr).await.unwrap();
            c.write_all(&frame(8)).await.unwrap();
            let id = reply(&mut c).await[2] as u64;
            conns.push((id, c.into_std().unwrap()));
        }
        for round in 0..5 {
            toy.order.lock().unwrap().clear();
            let mut plan = Vec::new();
            for k in 0..conns.len() {
                let i = (conns.len() - 1 - k + round) % conns.len();
                plan.push(i);
            }
            let sent: Vec<u64> = plan.iter().map(|&i| conns[i].0).collect();
            let socks: Vec<std::net::TcpStream> = plan.iter().map(|&i| conns[i].1.try_clone().unwrap()).collect();
            let write = move || {
                std::thread::spawn(move || {
                    for mut s in socks {
                        use std::io::Write;
                        s.write_all(&frame(7)).unwrap();
                        std::thread::sleep(Duration::from_millis(2));
                    }
                })
            };
            // the runtime is frozen while the bytes arrive: every worker blocks
            if workers == 1 {
                let writer = write();
                std::thread::sleep(Duration::from_millis(40));
                writer.join().unwrap();
            } else {
                let barrier = Arc::new(std::sync::Barrier::new(workers + 1));
                let blocks: Vec<_> = (0..workers)
                    .map(|_| {
                        let b = barrier.clone();
                        tokio::spawn(async move {
                            b.wait();
                            std::thread::sleep(Duration::from_millis(40));
                        })
                    })
                    .collect();
                barrier.wait();
                write().join().unwrap();
                for b in blocks {
                    b.await.unwrap();
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
            assert_eq!(*toy.order.lock().unwrap(), sent, "workers {workers} round {round}");
        }
    }
}
