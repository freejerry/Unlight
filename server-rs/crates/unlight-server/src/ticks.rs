//! The server-wide `MultiDuel.update` (0.3 s) and `AI.update` (1 s)
//! EventMachine timers of the Game, Quest and Raid servers.
//!
//! `MultiDuel.update` and `AI.update` walk `@@current_list.each` over the
//! live array, so:
//! - every duel (and every AI) of the process is updated on the same tick,
//!   in the order the objects were created;
//! - an object that leaves the list during its update (`destruct`,
//!   `finish_ai`) makes `each` skip the one after it;
//! - an exception stops the walk for this tick (the timer's `rescue` logs it).
//!
//! The walk here reads entry `i` under the lock, runs it, and goes on with
//! `i + 1`; the services update the lists right after each update, command
//! or control message, before the walk goes on.

use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Duel,
    Ai,
}

/// An entry: the object (`serial`) and what holds it (`owner`: the
/// connection or the duel).
pub trait Key: Clone + Send + 'static {
    fn owner(&self) -> u64;
    fn serial(&self) -> u64;
}

pub struct Lists<K> {
    duel: Vec<K>,
    ai: Vec<K>,
}

impl<K> Default for Lists<K> {
    fn default() -> Self {
        Lists { duel: Vec::new(), ai: Vec::new() }
    }
}

pub type Shared<K> = Arc<Mutex<Lists<K>>>;

pub fn shared<K>() -> Shared<K> {
    Arc::new(Mutex::new(Lists::default()))
}

impl<K: Key> Lists<K> {
    fn list(&mut self, kind: Kind) -> &mut Vec<K> {
        match kind {
            Kind::Duel => &mut self.duel,
            Kind::Ai => &mut self.ai,
        }
    }

    /// Makes `owner`'s entry of `kind` the object `want`: `@@current_list.delete`
    /// of any other object it holds, then `@@current_list << obj` if it is not listed.
    pub fn sync(&mut self, kind: Kind, owner: u64, want: Option<u64>, make: impl FnOnce(u64) -> K) {
        let l = self.list(kind);
        l.retain(|k| k.owner() != owner || Some(k.serial()) == want);
        if let Some(s) = want {
            if !l.iter().any(|k| k.owner() == owner && k.serial() == s) {
                l.push(make(s));
            }
        }
    }

    /// Drops the entries whose owner is gone.
    pub fn retain_owners(&mut self, keep: impl Fn(u64) -> bool) {
        self.duel.retain(|k| keep(k.owner()));
        self.ai.retain(|k| keep(k.owner()));
    }

    pub fn holds(&self, owner: u64) -> bool {
        self.duel.iter().chain(self.ai.iter()).any(|k| k.owner() == owner)
    }

    fn remove(&mut self, kind: Kind, i: usize, serial: u64) {
        let l = self.list(kind);
        if l.get(i).is_some_and(|k| k.serial() == serial) {
            l.remove(i);
        }
    }
}

/// What one update did.
pub enum Ran {
    Ok,
    /// It raised: the walk stops here.
    Raised,
    /// The object's holder is gone (its connection closed): the entry is dropped.
    Gone,
}

/// Runs both timers on one task, as EventMachine runs them on one thread.
/// Each timer is scheduled again once its walk is done
/// (`EM::PeriodicTimer#fire` calls the block, then `schedule`); when both are
/// due the duel walk goes first.
pub fn spawn<K, F, Fut>(lists: Shared<K>, duel: Duration, ai: Duration, run: F)
where
    K: Key,
    F: Fn(Kind, K) -> Fut + Send + 'static,
    Fut: Future<Output = Ran> + Send,
{
    tokio::spawn(async move {
        let start = tokio::time::Instant::now();
        let (mut next_duel, mut next_ai) = (start + duel, start + ai);
        // Two timers, both scheduled at all times: a walk that ends with the
        // other one due lets it run before the turn's reads.
        let (duel_timer, ai_timer) = (crate::net::Timer::new(), crate::net::Timer::new());
        duel_timer.arm(next_duel);
        ai_timer.arm(next_ai);
        loop {
            let kind = if next_duel <= next_ai { Kind::Duel } else { Kind::Ai };
            let timer = if kind == Kind::Duel { &duel_timer } else { &ai_timer };
            tokio::time::sleep_until(if kind == Kind::Duel { next_duel } else { next_ai }).await;
            // The whole walk is one timer callback on the reactor.
            let _reactor = crate::net::timer_reactor(timer).await;
            let mut i = 0;
            loop {
                let Some(k) = lists.lock().unwrap().list(kind).get(i).cloned() else { break };
                match run(kind, k.clone()).await {
                    Ran::Ok => i += 1,
                    Ran::Raised => break,
                    Ran::Gone => lists.lock().unwrap().remove(kind, i, k.serial()),
                }
            }
            let next = tokio::time::Instant::now() + if kind == Kind::Duel { duel } else { ai };
            timer.arm(next);
            match kind {
                Kind::Duel => next_duel = next,
                Kind::Ai => next_ai = next,
            }
        }
    });
}

/// An entry of a server whose duels live in their connection's task.
pub struct ConnKey<C> {
    pub conn: u64,
    pub serial: u64,
    pub tx: crate::net::ControlTx<C>,
}

impl<C> Clone for ConnKey<C> {
    fn clone(&self) -> Self {
        ConnKey { conn: self.conn, serial: self.serial, tx: self.tx.clone() }
    }
}

impl<C: Send + 'static> Key for ConnKey<C> {
    fn owner(&self) -> u64 {
        self.conn
    }
    fn serial(&self) -> u64 {
        self.serial
    }
}

/// Spawns the timers of a server whose duels live in their connection's
/// task: an update is a control message, `tick(kind, serial, ack)`, and the
/// connection acks whether it raised.
pub fn spawn_conn<C, T>(lists: Shared<ConnKey<C>>, duel: Duration, ai: Duration, tick: T)
where
    C: Send + 'static,
    T: Fn(Kind, u64, tokio::sync::oneshot::Sender<bool>) -> C + Send + Sync + 'static,
{
    let tick = Arc::new(tick);
    spawn(lists, duel, ai, move |kind, k: ConnKey<C>| {
        let tick = tick.clone();
        async move {
            let (ack, done) = tokio::sync::oneshot::channel();
            if k.tx.send(tick(kind, k.serial, ack)).is_err() {
                return Ran::Gone;
            }
            match done.await {
                Ok(true) => Ran::Raised,
                _ => Ran::Ok,
            }
        }
    });
}
