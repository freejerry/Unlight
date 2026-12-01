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
