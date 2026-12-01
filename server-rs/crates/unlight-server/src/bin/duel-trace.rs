//! Prints the fixture duel trace (see `rule::trace`) as
//! `CHARACTERIZATION <json>`, like tools/legacy-server/duel.rb, so
//! `compare_trace.py` can check it against the original Ruby engine.
//!
//!   duel-trace <csv_root> <seed> [max_ticks]   (csv_root = app/server/data/csv/ja)
//!   duel-trace <csv_root> <seed> <max_ticks> <A cc ids> <B cc ids> [ai_rank]
//!     real chara cards, like tools/legacy/duel_feat.rb (ids comma separated)

use unlight_server::rule::trace::{run_with, FeatDuel};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = std::path::Path::new(&args[1]);
    let seed: u64 = args[2].parse().unwrap();
    let max_ticks: i64 = args.get(3).map(|a| a.parse().unwrap()).unwrap_or(3000);
    let ids = |s: &String| s.split(',').map(|v| v.parse().unwrap()).collect::<Vec<i64>>();
    let feat = args.get(5).map(|b| FeatDuel {
        sides: [ids(&args[4]), ids(b)],
        ai_rank: args.get(6).map(|a| a.parse().unwrap()).unwrap_or(10),
        ctrl: false,
    });
    match run_with(root, seed, max_ticks, feat) {
        Ok(t) => println!("CHARACTERIZATION {t}"),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
