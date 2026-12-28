//! Port of the BaseEvent machinery (rule/event/event.rb) and Context
//! (rule/context.rb). Ruby generates one method per EventRule with
//! `module_eval`; [`World::ev`] runs the same generated code for any rule, so
//! the context chains, act counters, suspension, resumption and hook lists
//! behave exactly as in the original, re-entrancy included.

use super::defs::{rule, Dur, Kind, Name, DEFS};
use super::{Obj, World, V};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum St {
    Active,
    Return,
    Suspend,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Frame {
    pub obj: Obj,
    #[serde(deserialize_with = "super::snapshot::name")]
    pub method: Name,
}

/// One context chain: Ruby's `[status, [obj, class, method], ...]`.
/// `st == None` is a cleared (empty) array.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Chain {
    pub st: Option<St>,
    pub frames: Vec<Frame>,
}

/// A hook entry `[method(:f), priority]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum Hook {
    /// `method(func)` of the object owning the hook event.
    Func(Obj, #[serde(deserialize_with = "super::snapshot::name")] Name),
    /// `method(:remove_<kind>_hook_<event>)`.
    Remove(Obj, #[serde(deserialize_with = "super::snapshot::name")] Name),
}

/// A start/finish listener: a Ruby Method of a duel object, or an outside
/// listener (controller or test harness) identified by number.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum Listener {
    Method(Obj, #[serde(deserialize_with = "super::snapshot::name")] Name),
    Ext(u32),
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct EvState {
    pub ctx: Option<usize>,
    pub before: Vec<(Hook, i64)>,
    pub after: Vec<(Hook, i64)>,
    pub proxy: Option<Hook>,
    pub start_handlers: Vec<Listener>,
    pub start_done: Vec<Listener>,
    pub finish_handlers: Vec<Listener>,
    pub counter: i64,
    pub timer: Option<i64>,
    pub act_counter: usize,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum HookList {
    Before,
    After,
}

impl World {
    // The Quest service freezes its World clock while its player is away.
    pub(crate) fn quest_countdown(&self, now: i64) -> Option<(Name, i64, i64)> {
        [
            "move_card_drop_phase", "attack_card_drop_phase", "deffence_card_drop_phase",
            "chara_change_phase", "dead_chara_change_phase",
        ].into_iter().find_map(|name| {
            let state = self.states.get(&(Obj::Duel, name))?;
            let chain = self.chains.get(state.ctx?)?;
            if chain.st.is_none() || chain.frames.last().is_none_or(|frame| frame.method != name) {
                return None;
            }
            let started = state.timer?;
            let Dur::Sec(seconds) = rule(name).dur else { return None };
            Some((name, started, (started + seconds * 1_000_000 - now).max(0)))
        })
    }

    pub(crate) fn quest_player_phase(&self) -> Option<(Name, i64)> {
        let (phase, started, _) = self.quest_countdown(self.now)?;
        let player = &self.ents[0];
        let ready = match phase {
            "move_card_drop_phase" => !player.init_done,
            "attack_card_drop_phase" => self.duel.initi[0] == 0 && !player.attack_done,
            "deffence_card_drop_phase" => self.duel.initi[1] == 0 && !player.deffence_done,
            "chara_change_phase" | "dead_chara_change_phase" => player.change_need && !player.change_done,
            _ => false,
        };
        ready.then_some((phase, started))
    }

    pub(crate) fn reset_quest_countdown(&mut self, phase: Name) {
        self.st(Obj::Duel, phase).timer = Some(self.now);
    }

    pub(crate) fn st(&mut self, obj: Obj, name: Name) -> &mut EvState {
        self.states.entry((obj, name)).or_default()
    }

    /// Runs every `<event>_init` of the object's class (BaseEvent#initialize).
    pub(crate) fn init_events(&mut self, obj: Obj) {
        let class = obj.class_key();
        if let Some(list) = DEFS.classes.get(class) {
            for &n in list {
                self.ev_init(obj, n);
            }
        }
    }

    /// `<event>_init`.
    pub(crate) fn ev_init(&mut self, obj: Obj, name: Name) {
        let s = self.st(obj, name);
        s.ctx = None;
        let done = std::mem::take(&mut s.start_done);
        s.start_handlers.extend(done);
        let mut seen = Vec::new();
        s.start_handlers.retain(|l| {
            if seen.contains(l) {
                false
            } else {
                seen.push(*l);
                true
            }
        });
        s.counter = 0;
        s.timer = None;
        s.act_counter = 0;
    }

    pub fn add_start_listener(&mut self, obj: Obj, name: Name, l: Listener) {
        self.st(obj, name).start_handlers.push(l);
    }

    pub fn remove_start_listener(&mut self, obj: Obj, name: Name, l: Listener) {
        self.st(obj, name).start_handlers.retain(|x| *x != l);
    }

    pub fn add_finish_listener(&mut self, obj: Obj, name: Name, l: Listener) {
        self.st(obj, name).finish_handlers.push(l);
    }

    pub fn remove_finish_listener(&mut self, obj: Obj, name: Name, l: Listener) {
        self.st(obj, name).finish_handlers.retain(|x| *x != l);
    }

    /// `remove_all_event_listener`.
    pub(crate) fn remove_all_event_listener(&mut self, obj: Obj) {
        if let Some(list) = DEFS.classes.get(obj.class_key()) {
            for &n in list {
                let s = self.st(obj, n);
                s.start_handlers.clear();
                s.start_done.clear();
                s.finish_handlers.clear();
            }
        }
    }

    /// `remove_all_hook`.
    pub(crate) fn remove_all_hook(&mut self, obj: Obj) {
        if let Some(list) = DEFS.classes.get(obj.class_key()) {
            for &n in list {
                let s = self.st(obj, n);
                s.before.clear();
                s.after.clear();
                s.proxy = None;
            }
        }
    }

    fn chain_st(&self, ctx: Option<usize>) -> Option<St> {
        ctx.and_then(|c| self.chains[c].st)
    }

    fn ctx_of_ev(&mut self, obj: Obj, name: Name) -> Option<usize> {
        self.st(obj, name).ctx
    }

    fn ctx_is_empty(&self, ctx: Option<usize>) -> bool {
        ctx.is_none_or(|c| self.chains[c].st.is_none())
    }

    // ---------------------------------------------------------------- Context

    /// `event_start`: joins the active (or returning) chain or opens a new one.
    fn event_start(&mut self, obj: Obj, method: Name) -> usize {
        let cx = obj.ctx_index(self);
        let frame = Frame { obj, method };
        let list = self.ctxs[cx].clone();
        if let Some(&c) = list.iter().find(|&&c| self.chains[c].st == Some(St::Active)) {
            self.chains[c].frames.push(frame);
            return c;
        }
        if let Some(&c) = list.iter().find(|&&c| self.chains[c].st == Some(St::Return)) {
            self.chains[c].st = Some(St::Active);
            self.chains[c].frames.push(frame);
            return c;
        }
        self.chains.push(Chain { st: Some(St::Active), frames: vec![frame] });
        let c = self.chains.len() - 1;
        self.ctxs[cx].push(c);
        c
    }

    fn event_suspend(&mut self, c: usize) {
        match self.chains[c].st {
            Some(St::Active) | Some(St::Return) => self.chains[c].st = Some(St::Suspend),
            _ => panic!("This event is not active. Can't suspend."),
        }
    }

    fn event_finish(&mut self, obj: Obj, c: Option<usize>, init: Name) {
        let Some(c) = c else { return };
        if !matches!(self.chains[c].st, Some(St::Active) | Some(St::Return)) {
            return;
        }
        self.chains[c].frames.pop();
        if self.chains[c].frames.is_empty() {
            let cx = obj.ctx_index(self);
            self.ctxs[cx].retain(|&x| x != c);
            self.chains[c].st = None;
            self.ev_init(obj, init);
        } else {
            self.chains[c].st = Some(St::Return);
            self.ev_init(obj, init);
            let parent = *self.chains[c].frames.last().unwrap();
            self.st(parent.obj, parent.method).act_counter += 1;
            if self.resumed.contains(&obj) {
                self.ev(parent.obj, parent.method, vec![]);
            }
        }
    }

    /// `event_resume` (MultiDuel#update / AI#update).
    pub fn event_resume(&mut self, obj: Obj) {
        self.resumed.insert(obj);
        let cx = obj.ctx_index(self);
        for c in self.ctxs[cx].clone() {
            if self.chains[c].st == Some(St::Suspend) {
                self.chains[c].st = Some(St::Active);
                let f = *self.chains[c].frames.last().unwrap();
                self.ev(f.obj, f.method, vec![]);
            }
        }
        let chains = &self.chains;
        self.ctxs[cx].retain(|&c| chains[c].st.is_some());
        self.resumed.remove(&obj);
    }

    /// The check_list string of the object's context.
    pub fn context_string(&self, obj: Obj) -> String {
        let cx = obj.ctx_index(self);
        let mut s = String::new();
        for &c in &self.ctxs[cx] {
            let a: Vec<String> =
                self.chains[c].frames.iter().map(|f| format!("{}::{}", f.obj.class_name(), f.method)).collect();
            s.push_str(&a.join("->"));
            s.push('\n');
        }
        s
    }

    fn context_check(&self, obj: Obj, cond: &str) -> bool {
        self.context_string(obj).contains(cond)
    }

    // ---------------------------------------------------------------- Checks

    /// `list_check?`: true when one group has every pair true.
    pub(crate) fn list_check(&mut self, obj: Obj, list: &[Vec<(Name, Name)>]) -> bool {
        let mut ret = true;
        for b in list {
            ret = true;
            for &(d, m) in b {
                let o = self.dist_get(obj, d);
                if !self.pred(o, m) {
                    ret = false;
                    break;
                }
            }
            if ret {
                break;
            }
        }
        ret
    }

    // ---------------------------------------------------------------- Hooks

    fn hook_list(&mut self, obj: Obj, name: Name, l: HookList) -> &mut Vec<(Hook, i64)> {
        let s = self.st(obj, name);
        match l {
            HookList::Before => &mut s.before,
            HookList::After => &mut s.after,
        }
    }

    fn call_hook(&mut self, h: Hook, args: Vec<V>) -> V {
        match h {
            Hook::Func(o, f) => self.call_func(o, f, args),
            Hook::Remove(o, n) => {
                self.remove_hook(o, n);
                V::Nil
            }
        }
    }

    /// `send_all_hook`, including its restart when the list changes size.
    fn send_all_hook(&mut self, obj: Obj, name: Name, l: HookList) {
        let mut li = self.hook_list(obj, name, l).clone();
        let mut all_end = true;
        let mut renamed = self.rekey_log.len();
        while all_end {
            let mut i = 0;
            while i < li.len() {
                self.call_hook(li[i].0, vec![]);
                // The copied Method objects stay bound to a replaced card's object.
                if self.rekey_log.len() != renamed {
                    for &(old, new) in &self.rekey_log[renamed..] {
                        for e in li.iter_mut() {
                            match &mut e.0 {
                                Hook::Func(o, _) | Hook::Remove(o, _) if *o == old => *o = new,
                                _ => {}
                            }
                        }
                    }
                    renamed = self.rekey_log.len();
                }
                let live = self.hook_list(obj, name, l).len();
                if li.len() == live {
                    if i + 1 == li.len() {
                        all_end = false;
                    }
                } else {
                    li = self.hook_list(obj, name, l).clone();
                    break;
                }
                i += 1;
            }
            if li.is_empty() {
                all_end = false;
            }
        }
    }

    /// `remove_<kind>_hook_<event>`.
    fn remove_hook(&mut self, obj: Obj, name: Name) {
        let r = rule(name);
        if !self.list_check(obj, &r.goals) {
            return;
        }
        let (target, hooked, pri) = r.hook.unwrap();
        let t = self.dist_get(obj, target);
        let entry = (Hook::Func(obj, r.func), pri);
        match r.kind {
            Kind::Before => self.hook_list(t, hooked, HookList::Before).retain(|e| *e != entry),
            Kind::After => self.hook_list(t, hooked, HookList::After).retain(|e| *e != entry),
            Kind::Proxy => self.st(t, hooked).proxy = None,
            Kind::Instant => unreachable!(),
        }
        self.ev_init(obj, name);
        let t = self.dist_get(obj, target);
        let rm = (Hook::Remove(obj, name), -1);
        self.hook_list(t, hooked, HookList::Before).retain(|e| *e != rm);
    }

    /// Moves everything the engine keeps for `old` (event states, its hooks
    /// in other objects' lists, its listener methods, context frames) to
    /// `new`: the Ruby object goes on living under another name while a new
    /// object takes its place.
    pub(crate) fn rekey_obj(&mut self, old: Obj, new: Obj) {
        let keys: Vec<(Obj, Name)> = self.states.keys().filter(|k| k.0 == old).cloned().collect();
        for k in keys {
            let st = self.states.remove(&k).unwrap();
            self.states.insert((new, k.1), st);
        }
        let hook = |h: &mut Hook| match h {
            Hook::Func(o, _) | Hook::Remove(o, _) if *o == old => *o = new,
            _ => {}
        };
        let listener = |l: &mut Listener| match l {
            Listener::Method(o, _) if *o == old => *o = new,
            _ => {}
        };
        for st in self.states.values_mut() {
            st.before.iter_mut().for_each(|e| hook(&mut e.0));
            st.after.iter_mut().for_each(|e| hook(&mut e.0));
            if let Some(p) = st.proxy.as_mut() {
                hook(p);
            }
            st.start_handlers.iter_mut().for_each(listener);
            st.start_done.iter_mut().for_each(listener);
            st.finish_handlers.iter_mut().for_each(listener);
        }
        for c in self.chains.iter_mut() {
            for f in c.frames.iter_mut() {
                if f.obj == old {
                    f.obj = new;
                }
            }
        }
        if self.resumed.remove(&old) {
            self.resumed.insert(new);
        }
        self.rekey_log.push((old, new));
    }

    /// The `delete_if` of `delete_feat_hook`: drop the hook entries of event
    /// `name` that call its function on `obj`.
    pub(crate) fn delete_func_hook(&mut self, obj: Obj, name: Name) {
        let r = rule(name);
        let Some((target, hooked, _)) = r.hook else { panic!("undefined method `+' for nil:NilClass") };
        let t = self.dist_get(obj, target);
        let f = Hook::Func(obj, r.func);
        match r.kind {
            Kind::Before => self.hook_list(t, hooked, HookList::Before).retain(|e| e.0 != f),
            Kind::After => self.hook_list(t, hooked, HookList::After).retain(|e| e.0 != f),
            _ => panic!("undefined method `{hooked}_proxy_hook_func'"),
        }
    }

    fn start_event_do(&mut self, obj: Obj, name: Name) {
        loop {
            let s = self.st(obj, name);
            if s.start_handlers.is_empty() {
                break;
            }
            let m = s.start_handlers.remove(0);
            self.call_listener(m, obj, None);
            self.st(obj, name).start_done.push(m);
        }
    }

    fn finish_handlers(&mut self, obj: Obj, name: Name, ret: &V) {
        let mut i = 0;
        while let Some(&h) = self.st(obj, name).finish_handlers.get(i) {
            self.call_listener(h, obj, Some(ret));
            i += 1;
        }
    }

    pub(crate) fn call_listener(&mut self, l: Listener, src: Obj, ret: Option<&V>) {
        match l {
            Listener::Method(o, m) => {
                let mut args = vec![V::Obj(src)];
                if let Some(r) = ret {
                    args.push(r.clone());
                }
                self.call_func(o, m, args);
            }
            Listener::Ext(id) if id >= super::CTRL_BASE => {
                if let Some(f) = self.ctrl_ext {
                    f(self, id - super::CTRL_BASE, src, ret);
                }
            }
            Listener::Ext(id) => {
                if let Some(f) = self.ext {
                    f(self, id, src, ret);
                }
            }
        }
    }

    // ---------------------------------------------------------------- Events

    /// Calls the generated event method `name` of `obj` (e.g.
    /// `three_to_three_duel`, `move_card_add_action`, `check_poison_state_event`).
    pub fn ev(&mut self, obj: Obj, name: Name, args: Vec<V>) -> V {
        let r = rule(name);
        if !r.contexts.is_empty() && !r.contexts.iter().any(|c| self.context_check(obj, c)) {
            return V::Nil;
        }
        let mut guarded = false;
        let mut ret = V::Nil;
        let ok = r.guards.is_empty() || self.list_check(obj, &r.guards);
        if ok {
            match r.kind {
                Kind::Instant => {
                    let ctx = self.ctx_of_ev(obj, name);
                    if self.ctx_is_empty(ctx) {
                        let c = self.event_start(obj, name);
                        self.st(obj, name).ctx = Some(c);
                    }
                    let ctx = self.ctx_of_ev(obj, name);
                    if self.chain_st(ctx) == Some(St::Active) {
                        if r.start {
                            self.start_event_do(obj, name);
                        }
                        match r.dur {
                            Dur::Times(_) => self.st(obj, name).counter += 1,
                            Dur::Sec(_) => {
                                let now = self.now;
                                self.st(obj, name).timer.get_or_insert(now);
                            }
                            Dur::None => {}
                        }
                        self.send_all_hook(obj, name, HookList::Before);
                        ret = match self.st(obj, name).proxy {
                            Some(p) => self.call_hook(p, args),
                            None => self.call_func(obj, r.func, args),
                        };
                        self.send_all_hook(obj, name, HookList::After);
                    }
                    if !r.acts.is_empty() {
                        let cx = self.ctx_of_ev(obj, name);
                        let st = self.chain_st(cx);
                        if matches!(st, Some(St::Active) | Some(St::Return)) {
                            for (i, &act) in r.acts.iter().enumerate() {
                                if self.st(obj, name).act_counter == i {
                                    self.ev(obj, act, vec![]);
                                    let cx = self.ctx_of_ev(obj, name);
                                    if self.chain_st(cx) == Some(St::Active) {
                                        self.st(obj, name).act_counter += 1;
                                    }
                                }
                            }
                        }
                    }
                }
                Kind::Before | Kind::After | Kind::Proxy => {
                    if r.start {
                        self.start_event_do(obj, name);
                    }
                    let (target, hooked, pri) = r.hook.unwrap();
                    let t = self.dist_get(obj, target);
                    let entry = (Hook::Func(obj, r.func), pri);
                    match r.kind {
                        Kind::Before => {
                            let l = self.hook_list(t, hooked, HookList::Before);
                            if !l.contains(&entry) {
                                l.insert(0, entry);
                            }
                            l.sort_by_key(|e| e.1);
                        }
                        Kind::After => {
                            let l = self.hook_list(t, hooked, HookList::After);
                            if !l.contains(&entry) {
                                l.push(entry);
                            }
                            l.sort_by_key(|e| e.1);
                        }
                        _ => self.st(t, hooked).proxy = Some(entry.0),
                    }
                    if !r.goals.is_empty() {
                        self.hook_list(t, hooked, HookList::Before).insert(0, (Hook::Remove(obj, name), -1));
                    }
                }
            }
        } else {
            let ctx = self.ctx_of_ev(obj, name);
            if self.ctx_is_empty(ctx) {
                let c = self.event_start(obj, name);
                self.st(obj, name).ctx = Some(c);
            }
            guarded = true;
        }
        if r.kind == Kind::Instant {
            let ctx = self.ctx_of_ev(obj, name);
            let st = self.chain_st(ctx);
            let last_is_me = ctx.is_some_and(|c| self.chains[c].frames.last().is_none_or(|f| f.method == name));
            if matches!(st, Some(St::Active) | Some(St::Return)) && last_is_me {
                if !r.goals.is_empty() {
                    let goal = self.list_check(obj, &r.goals)
                        || match r.dur {
                            Dur::Times(n) => self.st(obj, name).counter >= n,
                            Dur::Sec(n) => {
                                let now = self.now;
                                let t = *self.st(obj, name).timer.get_or_insert(now);
                                now - t > n * 1_000_000
                            }
                            Dur::None => false,
                        };
                    if goal {
                        if r.finish && !guarded {
                            self.finish_handlers(obj, name, &ret);
                        }
                        let ctx = self.ctx_of_ev(obj, name);
                        self.event_finish(obj, ctx, name);
                    } else {
                        self.st(obj, name).act_counter = 0;
                        let ctx = self.ctx_of_ev(obj, name).unwrap();
                        self.event_suspend(ctx);
                    }
                } else {
                    if r.finish && !guarded {
                        self.finish_handlers(obj, name, &ret);
                    }
                    let ctx = self.ctx_of_ev(obj, name);
                    self.event_finish(obj, ctx, name);
                    self.ev_init(obj, name);
                }
            }
        }
        ret
    }
}
