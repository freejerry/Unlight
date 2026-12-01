//! Prints the fixture duel trace (see `rule::trace`) as
//! `CHARACTERIZATION <json>`, like tools/legacy-server/duel.rb, so
//! `compare_trace.py` can check it against the original Ruby engine.
//!
//!   duel-trace <csv_root> <seed> [max_ticks]   (csv_root = app/server/data/csv/ja)

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = std::path::Path::new(&args[1]);
    let seed: u64 = args[2].parse().unwrap();
    let max_ticks: i64 = args.get(3).map(|a| a.parse().unwrap()).unwrap_or(3000);
    match unlight_server::rule::trace::run(root, seed, max_ticks) {
        Ok(t) => println!("CHARACTERIZATION {t}"),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
