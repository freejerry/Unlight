//! Port of `model/feat.rb`: a feat's condition string ("LM:A2+") is turned
//! into the same check code the Ruby model generates and `instance_eval`s.
//! `gen_check` / `gen_ai_dist` / `gen_ai_card` / `gen_ai_phase` return exactly
//! the Ruby strings (tested against tools/dump_feat_conditions.rb output);
//! `Cond::parse` turns the check code into terms the engine evaluates.

use std::sync::LazyLock;

use regex::Regex;

use super::deck::{ARW, DEF, MOVE, SPC, SWD};
use super::World;

/// One Feats row.
#[derive(Clone, Debug, Default)]
pub struct FeatRow {
    pub id: i64,
    pub feat_no: i64,
    pub pow: i64,
    pub dice_attribute: String,
    pub caption: String,
    pub condition: String,
}

/// A feat with its generated conditions.
#[derive(Clone, Debug)]
pub struct Feat {
    pub row: FeatRow,
    pub cond: Cond,
    /// Ruby's `ai_dist_condition_f<id>` result without range_free.
    pub ai_dist: Vec<i64>,
    pub ai_card: Vec<(AiCardFn, i64, i64)>,
    /// `ai_phase_condition_f<id>`: the phases whose caption marker matched.
    pub ai_phase: Vec<&'static str>,
}

impl Feat {
    pub fn new(row: FeatRow) -> Feat {
        let cond = Cond::parse(&gen_check(&row.condition));
        let ai_dist = parse_ai_dist(&gen_ai_dist(&row.condition));
        let ai_card = gen_ai_card(&row.condition)
            .into_iter()
            .map(|(f, a, b)| {
                let f = match f.as_str() {
                    "greater_card" => AiCardFn::Greater,
                    "below_card" => AiCardFn::Below,
                    "greater_card_set" => AiCardFn::GreaterSet,
                    "search_card" => AiCardFn::Search,
                    "search_wld_card" => AiCardFn::SearchWld,
                    "wild_card" => AiCardFn::Wild,
                    _ => panic!("unknown ai card fn {f}"),
                };
                (f, a, b)
            })
            .collect();
        let ai_phase = PHASES.iter().filter(|(re, _)| re.is_match(&row.caption)).map(|(_, p)| *p).collect();
        Feat { row, cond, ai_dist, ai_card, ai_phase }
    }

    /// `Feat.dice_attribute(id)` (`"".split(",")` is `[]`).
    pub fn dice_attribute(&self) -> Vec<String> {
        if self.row.dice_attribute.is_empty() {
            return vec![];
        }
        let mut v: Vec<String> = self.row.dice_attribute.split(',').map(str::to_string).collect();
        while v.last().is_some_and(|s| s.is_empty()) {
            v.pop();
        }
        v
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AiCardFn {
    Greater,
    Below,
    GreaterSet,
    Search,
    SearchWld,
    Wild,
}

/// One `&&` term of a generated check.
#[derive(Clone, Debug, PartialEq)]
pub enum Term {
    /// `(range_free || owner.distance == n)` (eq) or `!= n`.
    Dist { eq: bool, n: i64 },
    Greater { t: i64, n: i64 },
    NotGreater { t: i64, n: i64 },
    Below { t: i64, n: i64 },
    Search { t: i64, n: i64, count: i64 },
    SearchWld { n: i64, count: i64 },
    TypeSet { signs: String, n: i64 },
    /// `owner.table_count >= n`
    TableCount { n: i64 },
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cond {
    pub terms: Vec<Term>,
}

struct Pat {
    re: Regex,
    code: &'static str,
    ai: &'static str,
}

fn pat(re: &str, code: &'static str, ai: &'static str) -> Pat {
    Pat { re: Regex::new(re).unwrap(), code, ai }
}

static COND_DIST: LazyLock<Vec<Pat>> = LazyLock::new(|| {
    vec![
        pat(r"^S:", "owner.distance == 1", "[1]"),
        pat(r"^M:", "owner.distance == 2", "[2]"),
        pat(r"^L:", "owner.distance == 3", "[3]"),
        pat(r"(^LM:)|(^ML:)", "owner.distance != 1", "[2, 3]"),
        pat(r"(^MS:)|(^SM:)", "owner.distance != 3", "[1, 2]"),
        pat(r"(^LS:)|(^SL:)", "owner.distance != 2", "[1, 3]"),
        pat(r"(^LMS:)|(^MLS:)", "", "[1, 2, 3]"),
    ]
});

static COND_CARD: LazyLock<Vec<Pat>> = LazyLock::new(|| {
    vec![
        pat(r"S([1-9])[+]", "owner.greater_check(__FEAT__,ActionCard::SWD,${1})", "greater_card,1,${1}"),
        pat(r"A([1-9])[+]", "owner.greater_check(__FEAT__,ActionCard::ARW,${1})", "greater_card,2,${1}"),
        pat(r"E([1-9])[+]", "owner.greater_check(__FEAT__,ActionCard::SPC,${1})", "greater_card,5,${1}"),
        pat(r"D([1-9])[+]", "owner.greater_check(__FEAT__,ActionCard::DEF,${1})", "greater_card,3,${1}"),
        pat(r"M([1-9])[+]", "owner.greater_check(__FEAT__,ActionCard::MOVE,${1})", "greater_card,4,${1}"),
        pat(r"(\[([SAEDM]+)\])([1-9])[+]", "owner.greater_check_type_set(__FEAT__,\"${2}\",${3})", "greater_card_set,${1},${3}"),
        pat(r"S([1-9])[-]", "owner.below_check(__FEAT__,ActionCard::SWD,${1})", "below_card,1,${1}"),
        pat(r"A([1-9])[-]", "owner.below_check(__FEAT__,ActionCard::ARW,${1})", "below_card,2,${1}"),
        pat(r"E([1-9])[-]", "owner.below_check(__FEAT__,ActionCard::SPC,${1})", "below_card,5,${1}"),
        pat(r"D([1-9])[-]", "owner.below_check(__FEAT__,ActionCard::DEF,${1})", "below_card,3,${1}"),
        pat(r"M([1-9])[-]", "owner.below_check(__FEAT__,ActionCard::MOVE,${1})", "below_card,4,${1}"),
        pat(r"S([1-9])([^+\-*]|\z)", "owner.search_check(__FEAT__,ActionCard::SWD,${1})", "search_card,1,${1}"),
        pat(r"A([1-9])([^+\-*]|\z)", "owner.search_check(__FEAT__,ActionCard::ARW,${1})", "search_card,2,${1}"),
        pat(r"E([1-9])([^+\-*]|\z)", "owner.search_check(__FEAT__,ActionCard::SPC,${1})", "search_card,5,${1}"),
        pat(r"D([1-9])([^+\-*]|\z)", "owner.search_check(__FEAT__,ActionCard::DEF,${1})", "search_card,3,${1}"),
        pat(r"M([1-9])([^+\-*]|\z)", "owner.search_check(__FEAT__,ActionCard::MOVE,${1})", "search_card,4,${1}"),
        pat(r"W([1-9])([^+\-*]|\z)", "owner.search_check_wld_card(__FEAT__,${1})", "search_wld_card,${1}"),
        pat(r"S([1-9])[^+\-]([1-9])", "owner.search_check(__FEAT__,ActionCard::SWD,${1},${2})", "search_card,1,${1},${2}"),
        pat(r"A([1-9])[^+\-]([1-9])", "owner.search_check(__FEAT__,ActionCard::ARW,${1},${2})", "search_card,2,${1},${2}"),
        pat(r"E([1-9])[^+\-]([1-9])", "owner.search_check(__FEAT__,ActionCard::SPC,${1},${2})", "search_card,5,${1},${2}"),
        pat(r"D([1-9])[^+\-]([1-9])", "owner.search_check(__FEAT__,ActionCard::DEF,${1},${2})", "search_card,3,${1},${2}"),
        pat(r"M([1-9])[^+\-]([1-9])", "owner.search_check(__FEAT__,ActionCard::MOVE,${1},${2})", "search_card,4,${1},${2}"),
        pat(r"W([1-9])[^+\-]([1-9])", "owner.search_check_wld_card(__FEAT__,${1},${2})", "search_wld_card,${1},${2}"),
        pat(r"W[*]([1-9])", "owner.table_count >= ${1}", "wild_card,${1}"),
        pat(r"S([0])", "!(owner.greater_check(__FEAT__,ActionCard::SWD,1))", ""),
        pat(r"A([0])", "!(owner.greater_check(__FEAT__,ActionCard::ARW,1))", ""),
        pat(r"E([0])", "!(owner.greater_check(__FEAT__,ActionCard::SPC,1))", ""),
        pat(r"D([0])", "!(owner.greater_check(__FEAT__,ActionCard::DEF,1))", ""),
        pat(r"M([0])", "!(owner.greater_check(__FEAT__,ActionCard::MOVE,1))", ""),
    ]
});

static PHASES: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    vec![
        (Regex::new("攻撃:").unwrap(), "attack"),
        (Regex::new("防御:").unwrap(), "deffence"),
        (Regex::new("移動:").unwrap(), "move"),
    ]
});

const WILD_TYPE_AND_CERTAIN_VALUE: usize = 23;
const WILD_CARD: usize = 31;

/// `matched.sub!(re, template)`: replace the first match inside the matched text.
fn sub(re: &Regex, matched: &str, template: &str) -> String {
    re.replacen(matched, 1, template).into_owned()
}

/// Walks COND_CARD like the Ruby generators: the first match of each pattern,
/// then repeated matches in the post-match. `None` entries keep Ruby's nils,
/// which matter for the wild-card index rule in `condition_check_gen`. The
/// first match uses `first(pattern, s)`; repeats use the plain template.
fn card_matches(s: &mut Vec<Option<String>>, str: &str, ai: bool, first: impl Fn(&Pat, &[Option<String>]) -> String) {
    for e in COND_CARD.iter() {
        let plain = if ai { e.ai } else { e.code };
        let m = e.re.find(str);
        s.push(m.map(|m| m.as_str().to_string()));
        if let Some(cur) = s.last().cloned().flatten() {
            let t = first(e, s);
            *s.last_mut().unwrap() = Some(sub(&e.re, &cur, &t));
        }
        let mut post = m.map(|m| &str[m.end()..]);
        while let Some(p) = post {
            let m2 = e.re.find(p);
            s.push(m2.map(|m| sub(&e.re, m.as_str(), plain)));
            post = m2.map(|m| &p[m.end()..]);
        }
    }
}

fn finish(s: Vec<Option<String>>) -> Vec<String> {
    s.into_iter().flatten().filter(|x| !x.is_empty()).collect()
}

/// `Feat.condition_check_gen`.
pub fn gen_check(str: &str) -> String {
    let mut s: Vec<Option<String>> = vec![];
    for e in COND_DIST.iter() {
        let m = e.re.find(str).map(|m| m.as_str().to_string());
        s.push(m.map(|m| {
            let r = sub(&e.re, &m, e.code);
            if !r.trim().is_empty() {
                format!("(range_free || {r})")
            } else {
                r
            }
        }));
    }
    card_matches(&mut s, str, false, |e, s| {
        let another = s.len() == WILD_CARD + 1 && s.get(WILD_TYPE_AND_CERTAIN_VALUE).is_some_and(|x| x.is_some());
        if another {
            format!("{}+1", e.code)
        } else {
            e.code.to_string()
        }
    });
    finish(s).join(" && ")
}

/// `Feat.ai_dist_cond_gen`.
pub fn gen_ai_dist(str: &str) -> String {
    let mut s: Vec<Option<String>> = vec![];
    for e in COND_DIST.iter() {
        let m = e.re.find(str).map(|m| m.as_str().to_string());
        s.push(m.map(|m| {
            let r = sub(&e.re, &m, e.ai);
            if !r.trim().is_empty() && r != "[1, 2, 3]" {
                format!("range_free ? [1, 2, 3] : {r}")
            } else {
                r
            }
        }));
    }
    let mut s = finish(s);
    if s.is_empty() {
        s.push("true".into());
    }
    s.join("")
}

/// `Feat.ai_card_cond_gen` (after its `str.delete!("M0","E0","S0","A0")`,
/// which deletes every "0").
pub fn gen_ai_card(str: &str) -> Vec<(String, i64, i64)> {
    let str = str.replace('0', "");
    let mut s: Vec<Option<String>> = vec![];
    card_matches(&mut s, &str, true, |e, _| e.ai.to_string());
    let mut ret = vec![];
    for x in finish(s) {
        let a: Vec<&str> = x.split(',').collect();
        let t = a.get(3).map(|v| ruby_to_i(v)).unwrap_or(1);
        for _ in 0..t {
            ret.push((a[0].to_string(), a.get(1).map(|v| ruby_to_i(v)).unwrap_or(0), a.get(2).map(|v| ruby_to_i(v)).unwrap_or(0)));
        }
    }
    ret
}

/// `Feat.ai_phase_cond_gen` as Ruby code (only used by tests).
pub fn gen_ai_phase(caption: &str) -> String {
    PHASES
        .iter()
        .filter(|(re, _)| re.is_match(caption))
        .map(|(_, p)| format!(":{p} == phase"))
        .collect::<Vec<_>>()
        .join("")
}

fn ruby_to_i(s: &str) -> i64 {
    let s = s.trim_start();
    let (neg, d) = match s.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, s.strip_prefix('+').unwrap_or(s)),
    };
    let n: i64 = d.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0);
    if neg {
        -n
    } else {
        n
    }
}

fn parse_ai_dist(s: &str) -> Vec<i64> {
    let list = s.rsplit(": ").next().unwrap_or(s);
    if list == "true" {
        return vec![];
    }
    list.trim_matches(['[', ']']).split(", ").map(|v| v.parse().unwrap()).collect()
}

fn type_of(name: &str) -> i64 {
    match name {
        "SWD" => SWD,
        "ARW" => ARW,
        "SPC" => SPC,
        "DEF" => DEF,
        "MOVE" => MOVE,
        _ => panic!("type {name}"),
    }
}

impl Cond {
    /// Parses generated check code back into terms.
    pub fn parse(code: &str) -> Cond {
        static CALL: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r"^(!\()?owner\.(\w+)\(__FEAT__,(?:ActionCard::(\w+)|\x22(\w+)\x22)?,?([\d,]*)\)\)?$").unwrap()
        });
        let mut terms = vec![];
        if code.is_empty() {
            return Cond { terms };
        }
        for t in code.split(" && ") {
            if let Some(r) = t.strip_prefix("(range_free || owner.distance ") {
                let r = r.trim_end_matches(')');
                let (op, n) = r.split_once(' ').unwrap();
                terms.push(Term::Dist { eq: op == "==", n: n.parse().unwrap() });
            } else if let Some(r) = t.strip_prefix("owner.table_count >= ") {
                let n = r.split('+').map(|v| v.parse::<i64>().unwrap()).sum();
                terms.push(Term::TableCount { n });
            } else {
                let c = CALL.captures(t).unwrap_or_else(|| panic!("feat condition term {t}"));
                let not = c.get(1).is_some();
                let nums: Vec<i64> =
                    c[5].split(',').filter(|x| !x.is_empty()).map(|v| v.parse().unwrap()).collect();
                let ty = c.get(3).map(|m| type_of(m.as_str()));
                terms.push(match (&c[2], not) {
                    ("greater_check", false) => Term::Greater { t: ty.unwrap(), n: nums[0] },
                    ("greater_check", true) => Term::NotGreater { t: ty.unwrap(), n: nums[0] },
                    ("below_check", _) => Term::Below { t: ty.unwrap(), n: nums[0] },
                    ("search_check", _) => {
                        Term::Search { t: ty.unwrap(), n: nums[0], count: nums.get(1).copied().unwrap_or(1) }
                    }
                    ("search_check_wld_card", _) => {
                        Term::SearchWld { n: nums[0], count: nums.get(1).copied().unwrap_or(1) }
                    }
                    ("greater_check_type_set", _) => Term::TypeSet { signs: c[4].to_string(), n: nums[0] },
                    (f, _) => panic!("feat condition fn {f}"),
                });
            }
        }
        Cond { terms }
    }
}

impl World {
    /// `Feat.check_feat(id, owner, range_free)`.
    pub fn check_feat(&mut self, feat_id: i64, e: usize, range_free: bool) -> bool {
        let m = self.m.clone();
        let f = m.feat(feat_id);
        let feat_no = f.row.feat_no;
        for t in &f.cond.terms {
            let ok = match *t {
                Term::Dist { eq, n } => range_free || ((self.ents[e].distance == n) == eq),
                Term::Greater { t, n } => self.greater_check(e, feat_no, t, n),
                Term::NotGreater { t, n } => !self.greater_check(e, feat_no, t, n),
                Term::Below { t, n } => self.below_check(e, feat_no, t, n),
                Term::Search { t, n, count } => self.search_check(e, feat_no, t, n, count),
                Term::SearchWld { n, count } => self.search_check_wld_card(e, feat_no, n, count),
                Term::TypeSet { ref signs, n } => !self.get_max_value_type(e, signs, n, false).is_empty(),
                Term::TableCount { n } => self.ents[e].table.len() as i64 >= n,
            };
            if !ok {
                return false;
            }
        }
        true
    }

    /// `Entrant#greater_check`.
    pub fn greater_check(&mut self, e: usize, feat_no: i64, t: i64, point: i64) -> bool {
        if self.ents[e].rakshasa && t != super::deck::SWD {
            return false;
        }
        let mut ret = false;
        let mut value = 0;
        for (counter, c) in self.ents[e].table.clone().into_iter().enumerate() {
            let v = self.cards[c].battle_point(t);
            if v > 0 {
                value += v;
                self.ents[e].feat_on_list_or(feat_no, 1 << counter);
            }
            if value >= point {
                ret = true;
            }
        }
        ret
    }

    /// `Entrant#below_check`.
    pub fn below_check(&mut self, e: usize, feat_no: i64, t: i64, point: i64) -> bool {
        let mut ret = true;
        let mut value = 0;
        let mut tmp = 0;
        for (counter, c) in self.ents[e].table.clone().into_iter().enumerate() {
            let v = self.cards[c].battle_point(t);
            if v > 0 {
                if value + v > point {
                    ret = false;
                }
                value += v;
                tmp |= 1 << counter;
            }
        }
        self.ents[e].feat_on_list_or(feat_no, tmp);
        if !ret {
            self.ents[e].feat_on_list_xor(feat_no, tmp);
        }
        ret
    }

    /// `Entrant#search_check`.
    pub fn search_check(&mut self, e: usize, feat_no: i64, t: i64, point: i64, n: i64) -> bool {
        let mut ret = false;
        let mut num = 0;
        for (counter, c) in self.ents[e].table.clone().into_iter().enumerate() {
            if self.cards[c].battle_point(t) == point {
                self.ents[e].feat_on_list_or(feat_no, 1 << counter);
                num += 1;
            }
            if num >= n {
                ret = true;
            }
        }
        ret
    }

    /// `Entrant#search_check_wld_card`.
    pub fn search_check_wld_card(&mut self, e: usize, feat_no: i64, point: i64, n: i64) -> bool {
        let mut ret = false;
        let mut num = 0;
        for (counter, c) in self.ents[e].table.clone().into_iter().enumerate() {
            let card = &mut self.cards[c];
            let up = card.up();
            let hit = if up { card.u_value == point } else { card.b_value == point };
            if hit {
                self.ents[e].feat_on_list_or(feat_no, 1 << counter);
                num += 1;
            }
            if num >= n {
                ret = true;
            }
        }
        ret
    }

    /// `Entrant#get_max_value_type`.
    pub fn get_max_value_type(&mut self, e: usize, signs: &str, base_line: i64, min: bool) -> Vec<i64> {
        let mut values = vec![];
        let mut types = vec![];
        let mut total = 0;
        for ch in signs.chars() {
            let t = match ch {
                'S' => SWD,
                'A' => ARW,
                'E' => SPC,
                'D' => DEF,
                'M' => MOVE,
                _ => panic!("type sign {ch}"),
            };
            let v = self.table_point_check(e, t);
            values.push(v);
            types.push(t);
            total += v;
        }
        if total < base_line {
            return vec![];
        }
        let max = values.iter().copied().max().unwrap_or(0);
        let result = if !min {
            max
        } else {
            let mut r = base_line;
            while r <= max {
                if values.contains(&r) {
                    break;
                }
                r += 1;
            }
            r
        };
        if result == 0 {
            return vec![];
        }
        values.iter().zip(types).filter(|(v, _)| **v == result).map(|(_, t)| t).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generators_match_ruby_on_samples() {
        assert_eq!(
            gen_check("LM:A2+"),
            "(range_free || owner.distance != 1) && owner.greater_check(__FEAT__,ActionCard::ARW,2)"
        );
        assert_eq!(gen_ai_dist("LM:A2+"), "range_free ? [1, 2, 3] : [2, 3]");
        assert_eq!(gen_ai_card("LM:A2+"), vec![("greater_card".to_string(), 2, 2)]);
    }
}
