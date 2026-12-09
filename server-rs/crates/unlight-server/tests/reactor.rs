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
    peers: Mutex<Vec<(u64, ControlTx<u8>)>>,
    /// Connections that sent command 4: their unbind reaches themselves
    /// (as Match's `leave` delivers `sc_channel_exit_success` to its own player).
    big: Mutex<Vec<u64>>,
    /// Connections unbound so far.
    unbound: AtomicUsize,
    /// The unbinds, in order.
    unbinds: Mutex<Vec<u64>>,
    /// Connections that sent command 7, in the order it ran.
    order: Mutex<Vec<u64>>,
    /// Connections that sent command 9: they close and linger after their unbind.
    lingering: Mutex<Vec<u64>>,
}

impl Service for Toy {
    type Conn = ();
    type Control = u8;

    fn name(&self) -> &'static str {
        "ToyServer"
    }

    fn command_count(&self) -> usize {
        16
    }

    fn new_conn(&self) {}

    async fn handle(&self, _conn: &mut (), ctx: &mut ConnCtx<u8>, cmd: Inbound) -> anyhow::Result<()> {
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
                    let _ = tx.send(0);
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
            // Join the peers quietly.
            13 => self.peers.lock().unwrap().push((ctx.id, ctx.control_sender())),
            // Push the first peer out.
            11 => {
                let first = self.peers.lock().unwrap().first().map(|p| p.1.clone());
                if let Some(tx) = first {
                    let _ = tx.send(1);
                }
            }
            // A line to the first peer, then a long callback.
            12 => {
                let first = self.peers.lock().unwrap().first().map(|p| p.1.clone());
                if let Some(tx) = first {
                    let _ = tx.send(3);
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            // A line to the first peer.
            14 => {
                let first = self.peers.lock().unwrap().first().map(|p| p.1.clone());
                if let Some(tx) = first {
                    let _ = tx.send(3);
                }
            }
            // Push the first peer out; its last line goes through its own queue (Match's `leave`).
            16 => {
                let first = self.peers.lock().unwrap().first().map(|p| p.1.clone());
                if let Some(tx) = first {
                    let _ = tx.send(4);
                }
            }
            // A long callback, then a line to the first peer.
            15 => {
                tokio::time::sleep(Duration::from_millis(300)).await;
                let first = self.peers.lock().unwrap().first().map(|p| p.1.clone());
                if let Some(tx) = first {
                    let _ = tx.send(3);
                }
            }
            // Match's logout: a last line to itself through its own queue, then the close.
            10 => {
                let _ = ctx.control_sender().send(3);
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

    async fn control(&self, _conn: &mut (), ctx: &mut ConnCtx<u8>, msg: u8) -> anyhow::Result<()> {
        match msg {
            // A pushout: a last word, then the close.
            1 => {
                ctx.send(vec![0, 4]);
                ctx.close();
            }
            // A line from another connection.
            3 => ctx.send(vec![0, 9]),
            // A pushout whose last line goes through the connection's own queue.
            4 => {
                let _ = ctx.control_sender().send(3);
                ctx.close();
            }
            _ => {
                tokio::time::sleep(Duration::from_millis(30)).await;
                self.marks.fetch_add(1, Ordering::SeqCst);
            }
        }
        Ok(())
    }

    async fn logout(&self, _conn: &mut (), _ctx: &mut ConnCtx<u8>) {}

    fn lingers(&self, _conn: &(), ctx: &ConnCtx<u8>) -> bool {
        self.lingering.lock().unwrap().contains(&ctx.id)
    }

    async fn unbind(&self, _conn: &mut (), ctx: &mut ConnCtx<u8>) {
        self.unbound.fetch_add(1, Ordering::SeqCst);
        self.unbinds.lock().unwrap().push(ctx.id);
        if self.big.lock().unwrap().contains(&ctx.id) {
            let _ = ctx.control_sender().send(0);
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

/// The tests share one reactor (it is per process): one at a time.
fn serial() -> std::sync::MutexGuard<'static, ()> {
    static S: Mutex<()> = Mutex::new(());
    S.lock().unwrap_or_else(|e| e.into_inner())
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
    let _serial = serial();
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
    let _serial = serial();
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
    let _serial = serial();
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
    let _serial = serial();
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
    let _serial = serial();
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
    let _serial = serial();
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
    let _serial = serial();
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
    let _serial = serial();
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
    let _serial = serial();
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

/// The descriptors the last poll returned stay linked at the head of the
/// ready list (level-triggered epoll): X's read ran earlier in the turn,
/// so its new data is read in the next before Y's, though Y's came first
/// (N52-1).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_last_poll_s_descriptors_come_first_in_the_next() {
    let _serial = serial();
    let (toy, addr) = start().await;
    let mut x = TcpStream::connect(&addr).await.unwrap();
    let mut y = TcpStream::connect(&addr).await.unwrap();
    let mut w = TcpStream::connect(&addr).await.unwrap();
    x.write_all(&frame(8)).await.unwrap();
    let xi = reply(&mut x).await[2] as u64;
    y.write_all(&frame(8)).await.unwrap();
    let yi = reply(&mut y).await[2] as u64;
    for _ in 0..3 {
        toy.order.lock().unwrap().clear();
        {
            let _busy = unlight_server::net::reactor().await;
            // a command with no reply: no write event of X's in the next turn
            x.write_all(&frame(13)).await.unwrap();
            tokio::time::sleep(Duration::from_millis(10)).await;
            w.write_all(&frame(5)).await.unwrap();
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tokio::time::sleep(Duration::from_millis(60)).await;
        y.write_all(&frame(7)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        x.write_all(&frame(7)).await.unwrap();
        assert_eq!(reply(&mut w).await, vec![0, 5]);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(*toy.order.lock().unwrap(), vec![xi, yi]);
    }
    // After an idle poll the order is the data's again.
    toy.order.lock().unwrap().clear();
    {
        let _busy = unlight_server::net::reactor().await;
        y.write_all(&frame(7)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
        x.write_all(&frame(7)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(*toy.order.lock().unwrap(), vec![yi, xi]);
}

/// A connection accepted in a turn is added to epoll at the next turn's
/// start: its first data comes after what became ready during the accept's
/// turn (N54-2).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_new_connection_s_first_read_waits_for_the_turn_after_its_accept() {
    let _serial = serial();
    let (toy, addr) = start().await;
    let mut w = TcpStream::connect(&addr).await.unwrap();
    let mut v = TcpStream::connect(&addr).await.unwrap();
    let mut z = TcpStream::connect(&addr).await.unwrap();
    z.write_all(&frame(8)).await.unwrap();
    let zi = reply(&mut z).await[2] as u64;
    for _ in 0..3 {
        toy.order.lock().unwrap().clear();
        w.write_all(&frame(5)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        // During W's callback: Y connects and sends, V's long command, then Z's.
        let mut y = TcpStream::connect(&addr).await.unwrap();
        y.write_all(&frame(7)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(10)).await;
        v.write_all(&frame(5)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        z.write_all(&frame(7)).await.unwrap();
        assert_eq!(reply(&mut w).await, vec![0, 5]);
        assert_eq!(reply(&mut v).await, vec![0, 5]);
        tokio::time::sleep(Duration::from_millis(150)).await;
        let order = toy.order.lock().unwrap().clone();
        assert_eq!(order.len(), 2);
        assert_eq!(order[0], zi, "{order:?}");
        drop(y);
    }
}

/// Pages queued for X during a turn are armed by the next turn's
/// `_ModifyDescriptors`, after the data that came during the turn: a
/// pushout read then runs first, and X's write sends the line and the
/// pushout's last word before the close (N54-3).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_pushout_in_the_turn_of_x_s_write_still_writes_its_last_word() {
    let _serial = serial();
    let (_toy, addr) = start().await;
    let mut x = TcpStream::connect(&addr).await.unwrap();
    x.write_all(&frame(13)).await.unwrap();
    x.write_all(&frame(8)).await.unwrap();
    reply(&mut x).await;
    let mut w = TcpStream::connect(&addr).await.unwrap();
    let mut y = TcpStream::connect(&addr).await.unwrap();
    w.write_all(&frame(8)).await.unwrap();
    reply(&mut w).await;
    y.write_all(&frame(8)).await.unwrap();
    reply(&mut y).await;
    w.write_all(&frame(12)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(60)).await;
    y.write_all(&frame(11)).await.unwrap();
    assert_eq!(reply(&mut x).await, vec![0, 9]);
    assert_eq!(reply(&mut x).await, vec![0, 4]);
    let mut b = [0u8; 8];
    let n = tokio::time::timeout(Duration::from_secs(2), x.read(&mut b)).await.unwrap();
    assert!(matches!(n, Ok(0) | Err(_)));
}

/// X is pushed out by a read earlier in the turn whose poll found X's own
/// data: X's event still runs its read (N54-4).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_connection_pushed_out_in_the_turn_of_its_data_still_reads_it() {
    let _serial = serial();
    let (toy, addr) = start().await;
    for _ in 0..5 {
        toy.peers.lock().unwrap().clear();
        toy.order.lock().unwrap().clear();
        let mut x = TcpStream::connect(&addr).await.unwrap();
        x.write_all(&frame(13)).await.unwrap();
        x.write_all(&frame(8)).await.unwrap();
        let xi = reply(&mut x).await[2] as u64;
        let mut w = TcpStream::connect(&addr).await.unwrap();
        let mut y = TcpStream::connect(&addr).await.unwrap();
        w.write_all(&frame(8)).await.unwrap();
        reply(&mut w).await;
        y.write_all(&frame(8)).await.unwrap();
        reply(&mut y).await;
        w.write_all(&frame(5)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(60)).await;
        y.write_all(&frame(11)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(1)).await;
        x.write_all(&frame(7)).await.unwrap();
        assert_eq!(reply(&mut w).await, vec![0, 5]);
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(*toy.order.lock().unwrap(), vec![xi]);
    }
}

/// D42: Y's read queues a line for X; X's logout, read in a later turn,
/// queues its own last line (through its own queue, as Match's `leave`)
/// and closes. When that turn finds X readable and writable, `Read()` then
/// `Write()` sends both before the unbind.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_logout_in_the_turn_after_a_peer_s_line_writes_both() {
    let _serial = serial();
    let (toy, addr) = start().await;
    // Y's long callback holds the turn in which X's logout arrives (2 lines);
    // Y's line already written when X's logout comes: its own line is dropped.
    // X's logout came during Y's long callback, before Y's line to X: the
    // next turn finds X readable and writable too (3 lines in Ruby's order).
    for (cmd, delay, lines) in [(12u16, 60u64, 2usize), (15, 60, 2), (14, 20, 1)] {
        toy.peers.lock().unwrap().clear();
        let mut x = TcpStream::connect(&addr).await.unwrap();
        x.write_all(&frame(13)).await.unwrap();
        x.write_all(&frame(8)).await.unwrap();
        reply(&mut x).await;
        let mut y = TcpStream::connect(&addr).await.unwrap();
        y.write_all(&frame(8)).await.unwrap();
        reply(&mut y).await;
        y.write_all(&frame(cmd)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(delay)).await;
        x.write_all(&frame(10)).await.unwrap();
        let mut got = Vec::new();
        let mut b = vec![0u8; 64];
        loop {
            match tokio::time::timeout(Duration::from_secs(2), x.read(&mut b)).await.unwrap() {
                Ok(0) | Err(_) => break,
                Ok(n) => got.extend_from_slice(&b[..n]),
            }
        }
        assert_eq!(got.len(), lines * 7, "cmd {cmd} delay {delay}: {got:?}");
    }
}

/// N54-3 (Match): as above, the pushed-out connection's last line goes
/// through its own queue (`leave` delivers to its own player) ahead of the close.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_pushout_s_last_line_through_its_own_queue_is_still_written() {
    let _serial = serial();
    let (_toy, addr) = start().await;
    let mut x = TcpStream::connect(&addr).await.unwrap();
    x.write_all(&frame(13)).await.unwrap();
    x.write_all(&frame(8)).await.unwrap();
    reply(&mut x).await;
    let mut w = TcpStream::connect(&addr).await.unwrap();
    let mut y = TcpStream::connect(&addr).await.unwrap();
    w.write_all(&frame(8)).await.unwrap();
    reply(&mut w).await;
    y.write_all(&frame(8)).await.unwrap();
    reply(&mut y).await;
    w.write_all(&frame(12)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(60)).await;
    y.write_all(&frame(16)).await.unwrap();
    assert_eq!(reply(&mut x).await, vec![0, 9]);
    assert_eq!(reply(&mut x).await, vec![0, 9]);
    let mut b = [0u8; 8];
    let n = tokio::time::timeout(Duration::from_secs(2), x.read(&mut b)).await.unwrap();
    assert!(matches!(n, Ok(0) | Err(_)));
}

/// D43: X (with a page queued for the next turn, or idle) and then Y close
/// while the reactor is busy: the next turn's poll returns X's end of stream
/// first, and `_CleanupSockets` deletes the closed descriptors in accept order.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ends_of_stream_are_unbound_in_the_order_they_came() {
    let _serial = serial();
    let (toy, addr) = start().await;
    for round in 0..6 {
        toy.peers.lock().unwrap().clear();
        let mut x = TcpStream::connect(&addr).await.unwrap();
        x.write_all(&frame(13)).await.unwrap();
        x.write_all(&frame(8)).await.unwrap();
        let xi = reply(&mut x).await[2] as u64;
        let mut y = TcpStream::connect(&addr).await.unwrap();
        y.write_all(&frame(8)).await.unwrap();
        let yi = reply(&mut y).await[2] as u64;
        let mut w = TcpStream::connect(&addr).await.unwrap();
        w.write_all(&frame(8)).await.unwrap();
        reply(&mut w).await;
        toy.unbinds.lock().unwrap().clear();
        // With a line queued for X, or both idle (W's callback alone).
        w.write_all(&frame(if round % 2 == 0 { 12 } else { 5 })).await.unwrap();
        tokio::time::sleep(Duration::from_millis(60)).await;
        drop(x);
        tokio::time::sleep(Duration::from_millis(5)).await;
        drop(y);
        tokio::time::sleep(Duration::from_millis(400)).await;
        let u: Vec<u64> = toy.unbinds.lock().unwrap().iter().copied().filter(|&i| i == xi || i == yi).collect();
        assert_eq!(u, vec![xi, yi]);
    }
}

/// N56-1: X half-closes during W's turn, which then queues a line for X: in the
/// next turn X's event is readable and writable, so `Read()` finds the end
/// of the stream and `Write()` still sends the line before the close.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_half_closed_client_still_gets_the_pages_of_its_fin_s_turn() {
    let _serial = serial();
    let (toy, addr) = start().await;
    for _ in 0..3 {
        toy.peers.lock().unwrap().clear();
        let mut x = TcpStream::connect(&addr).await.unwrap();
        x.write_all(&frame(13)).await.unwrap();
        x.write_all(&frame(8)).await.unwrap();
        reply(&mut x).await;
        let mut w = TcpStream::connect(&addr).await.unwrap();
        w.write_all(&frame(8)).await.unwrap();
        reply(&mut w).await;
        w.write_all(&frame(15)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(60)).await;
        x.shutdown().await.unwrap();
        let mut got = Vec::new();
        let mut b = vec![0u8; 64];
        loop {
            match tokio::time::timeout(Duration::from_secs(2), x.read(&mut b)).await.unwrap() {
                Ok(0) | Err(_) => break,
                Ok(n) => got.extend_from_slice(&b[..n]),
            }
        }
        assert_eq!(got, vec![0, 0, 0, 2, 0, 9, 10]);
    }
}
