//! The Rust duel engine replays fixture quest duels exactly like the Ruby
//! engine: traces recorded from the original server (tools/legacy-server
//! `characterize`, seed 2026 from the frontend branch's fixture; seeds 1, 11
//! and 15 recorded the same way with a 30000-tick limit).

use std::path::Path;

fn check(seed: u64) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let csv = root.join("../../../app/server/data/csv/ja");
    let want: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(root.join(format!("tests/fixtures/duel/trace-{seed}.json"))).unwrap())
            .unwrap();
    let got = unlight_server::rule::trace::run(&csv, seed, 30000).unwrap();
    let (w, g) = (want["trace"].as_array().unwrap(), got["trace"].as_array().unwrap());
    for (i, (a, b)) in w.iter().zip(g).enumerate() {
        assert_eq!(a, b, "seed {seed}: event {i} differs");
    }
    assert_eq!(w.len(), g.len(), "seed {seed}: trace length");
    assert_eq!(want["outcome"], got["outcome"]);
}

#[test]
fn seed_2026() {
    check(2026);
}

#[test]
fn seed_1_timeout() {
    check(1);
}

#[test]
fn seed_11() {
    check(11);
}

#[test]
fn seed_15() {
    check(15);
}

/// Duels with real chara cards (tools/legacy/duel_feat.rb), one fixture per
/// file `<A ids>_<B ids>_<ai rank>_<seed>.json` (ids joined with '-').
#[test]
fn feat_duels() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let csv = root.join("../../../app/server/data/csv/ja");
    let mut n = 0;
    for f in std::fs::read_dir(root.join("tests/fixtures/duel/feat")).unwrap() {
        let path = f.unwrap().path();
        let name = path.file_stem().unwrap().to_str().unwrap().to_string();
        let p: Vec<&str> = name.split('_').collect();
        let ids = |s: &str| s.split('-').map(|v| v.parse().unwrap()).collect::<Vec<i64>>();
        let fd = unlight_server::rule::trace::FeatDuel { sides: [ids(p[0]), ids(p[1])], ai_rank: p[2].parse().unwrap(), ctrl: false };
        let seed: u64 = p[3].parse().unwrap();
        let want: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let got = unlight_server::rule::trace::run_with(&csv, seed, 30000, Some(fd)).unwrap();
        let (w, g) = (want["trace"].as_array().unwrap(), got["trace"].as_array().unwrap());
        for (i, (a, b)) in w.iter().zip(g).enumerate() {
            assert_eq!(a, b, "{name}: event {i} differs");
        }
        assert_eq!(w.len(), g.len(), "{name}: trace length");
        n += 1;
    }
    assert!(n > 0);
}

/// Feat duels with the DuelController bridge (`DUEL_CTRL=1`): the trace plus
/// every `sc_` command the controller sends, `[tick, name, args]`.
#[test]
fn ctrl_duels() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let csv = root.join("../../../app/server/data/csv/ja");
    let mut n = 0;
    for f in std::fs::read_dir(root.join("tests/fixtures/duel/ctrl")).unwrap() {
        let path = f.unwrap().path();
        let name = path.file_stem().unwrap().to_str().unwrap().to_string();
        let p: Vec<&str> = name.split('_').collect();
        let ids = |s: &str| s.split('-').map(|v| v.parse().unwrap()).collect::<Vec<i64>>();
        let fd = unlight_server::rule::trace::FeatDuel { sides: [ids(p[0]), ids(p[1])], ai_rank: p[2].parse().unwrap(), ctrl: true };
        let seed: u64 = p[3].parse().unwrap();
        let want: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let got = unlight_server::rule::trace::run_with(&csv, seed, 30000, Some(fd)).unwrap();
        for key in ["trace", "ctrl"] {
            let (w, g) = (want[key].as_array().unwrap(), got[key].as_array().unwrap());
            for (i, (a, b)) in w.iter().zip(g).enumerate() {
                assert_eq!(a, b, "{name}: {key} {i} differs");
            }
            assert_eq!(w.len(), g.len(), "{name}: {key} length");
        }
        n += 1;
    }
    assert!(n > 0);
}
