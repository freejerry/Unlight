//! The duel EventRule definitions (`app/server/src/rule/event/*.rb`), dumped by
//! `tools/dump_duel_events.rb` into `protocol/duel_events.json`.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde_json::Value;

pub type Name = &'static str;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Instant,
    Before,
    After,
    Proxy,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dur {
    None,
    Times(i64),
    Sec(i64),
}

/// `[["receiver", :method], ...]`: every pair must hold.
pub type Cond = Vec<(Name, Name)>;

#[derive(Debug)]
pub struct Rule {
    pub name: Name,
    pub func: Name,
    pub contexts: Vec<Name>,
    pub guards: Vec<Cond>,
    pub goals: Vec<Cond>,
    pub kind: Kind,
    /// Hook target receiver, hooked event and priority.
    pub hook: Option<(Name, Name, i64)>,
    pub dur: Dur,
    pub start: bool,
    pub finish: bool,
    pub acts: Vec<Name>,
}

pub fn leak(s: &str) -> Name {
    static POOL: LazyLock<std::sync::Mutex<std::collections::HashSet<&'static str>>> = LazyLock::new(Default::default);
    let mut p = POOL.lock().unwrap();
    if let Some(v) = p.get(s) {
        return v;
    }
    let v: &'static str = Box::leak(s.to_string().into_boxed_str());
    p.insert(v);
    v
}

pub struct Defs {
    pub rules: HashMap<Name, Rule>,
    /// Events each class registers (`regist_event`), in order.
    pub classes: HashMap<Name, Vec<Name>>,
    /// Event lists such as CHARA_STATE_EVENT_NO (None for Ruby nil).
    pub lists: HashMap<Name, Vec<Option<Vec<Value>>>>,
}

fn conds(v: &Value) -> Vec<Cond> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|g| g.as_array().unwrap().iter().map(|p| (leak(p[0].as_str().unwrap()), leak(p[1].as_str().unwrap()))).collect())
        .collect()
}

pub static DEFS: LazyLock<Defs> = LazyLock::new(|| {
    let v: Value = serde_json::from_str(include_str!("../../../../protocol/duel_events.json")).unwrap();
    let mut rules = HashMap::new();
    for (name, r) in v["rules"].as_object().unwrap() {
        let kind = match r["type"].as_str().unwrap() {
            "instant" => Kind::Instant,
            "before" => Kind::Before,
            "after" => Kind::After,
            "proxy" => Kind::Proxy,
            k => panic!("unknown event type {k}"),
        };
        let dur = match r["duration"][0].as_str().unwrap() {
            "times" => Dur::Times(r["duration"][1].as_i64().unwrap()),
            "sec" => Dur::Sec(r["duration"][1].as_i64().unwrap()),
            _ => Dur::None,
        };
        let hook = r["hook"].as_array().map(|h| (leak(h[0].as_str().unwrap()), leak(h[1].as_str().unwrap()), h[2].as_i64().unwrap()));
        let name = leak(name);
        rules.insert(
            name,
            Rule {
                name,
                func: leak(r["func"].as_str().unwrap()),
                contexts: r["contexts"].as_array().unwrap().iter().map(|c| leak(c.as_str().unwrap())).collect(),
                guards: conds(&r["guards"]),
                goals: conds(&r["goals"]),
                kind,
                hook,
                dur,
                start: r["start"].as_bool().unwrap(),
                finish: r["finish"].as_bool().unwrap(),
                acts: r["acts"].as_array().unwrap().iter().map(|a| leak(a.as_str().unwrap())).collect(),
            },
        );
    }
    let classes = v["classes"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, l)| (leak(k), l.as_array().unwrap().iter().map(|n| leak(n.as_str().unwrap())).collect()))
        .collect();
    let lists = v["lists"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, l)| (leak(k), l.as_array().unwrap().iter().map(|e| e.as_array().cloned()).collect()))
        .collect();
    Defs { rules, classes, lists }
});

pub fn rule(name: &str) -> &'static Rule {
    DEFS.rules.get(name).unwrap_or_else(|| panic!("unknown duel event {name}"))
}

/// Event names of one entry of a list such as CHARA_STATE_EVENT_NO.
/// `LIST[i]` with Ruby's index: a negative `i` counts from the end.
pub fn list_entry(list: &str, i: i64) -> Option<&'static Vec<Value>> {
    let l = &DEFS.lists[list];
    crate::db::live_avatar::ruby_index(l.len(), i).and_then(|k| l[k].as_ref())
}

/// `list_events` with a Ruby index (negative counts from the end).
pub fn list_events_rb(list: &str, i: i64) -> Vec<Name> {
    // `LIST[nil]` (a NULL feat_no) raises TypeError.
    if i == super::feat::FEAT_NO_NIL {
        panic!("no implicit conversion from nil to integer");
    }
    list_entry(list, i).map(|e| e.iter().filter_map(|n| n.as_str().map(leak)).collect()).unwrap_or_default()
}

pub fn list_events(list: &str, i: usize) -> Vec<Name> {
    DEFS.lists[list].get(i).and_then(|e| e.as_ref()).map(|e| e.iter().filter_map(|n| n.as_str().map(leak)).collect()).unwrap_or_default()
}
