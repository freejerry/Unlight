//! The Rust Feat condition generators against what the original Ruby
//! `Feat` model generates for every Feats.csv condition
//! (tools/dump_feat_conditions.rb).

use unlight_server::rule::feat::{gen_ai_card, gen_ai_dist, gen_ai_phase, gen_check, Cond, Feat, FeatRow};

#[test]
fn feat_conditions_match_ruby() {
    let raw = include_str!("fixtures/duel/feat_conditions.json");
    let rows: Vec<serde_json::Value> = serde_json::from_str(raw).unwrap();
    assert!(rows.len() > 900);
    for r in &rows {
        let cond = r[0].as_str().unwrap();
        let head = r[1].as_str().unwrap();
        assert_eq!(gen_check(cond), r[2].as_str().unwrap(), "check of {cond}");
        assert_eq!(gen_ai_dist(cond), r[3].as_str().unwrap(), "ai_dist of {cond}");
        let card: Vec<(String, i64, i64)> = r[4]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| (a[0].as_str().unwrap().to_string(), a[1].as_i64().unwrap(), a[2].as_i64().unwrap()))
            .collect();
        assert_eq!(gen_ai_card(cond), card, "ai_card of {cond}");
        assert_eq!(gen_ai_phase(head), r[5].as_str().unwrap(), "ai_phase of {head}");
        // every generated check parses
        let c = Cond::parse(r[2].as_str().unwrap());
        assert_eq!(c.terms.is_empty(), r[2].as_str().unwrap().is_empty());
        Feat::new(FeatRow { condition: cond.into(), caption: Some(head.into()), ..Default::default() });
    }
}
