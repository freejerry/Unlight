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
    /// `FEAT_NO_NIL` for a NULL column (Ruby keeps nil).
    pub feat_no: i64,
    /// NULL columns stay nil until they are used.
    pub pow: Option<i64>,
    pub dice_attribute: Option<String>,
    pub caption: Option<String>,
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
        let ai_phase =
            PHASES.iter().filter(|(re, _)| re.is_match(row.caption.as_deref().unwrap_or(""))).map(|(_, p)| *p).collect();
        Feat { row, cond, ai_dist, ai_card, ai_phase }
    }

    /// `Feat.pow(id)`: a nil pow fails in the arithmetic that uses it.
    pub fn pow(&self) -> i64 {
        self.row.pow.unwrap_or_else(|| panic!("nil can't be coerced into Integer (Feat {} pow)", self.row.id))
    }

    /// `caption`: `include?` on a nil caption raises.
    pub fn caption(&self) -> &str {
        self.row.caption.as_deref().unwrap_or_else(|| panic!("undefined method `include?' for nil:NilClass (Feat {})", self.row.id))
    }

    /// `Feat.dice_attribute(id)` (`"".split(",")` is `[]`, `nil.split` raises).
    pub fn dice_attribute(&self) -> Vec<String> {
        let da = self.row.dice_attribute.as_deref().unwrap_or_else(|| panic!("undefined method `split' for nil:NilClass (Feat {})", self.row.id));
        if da.is_empty() {
            return vec![];
        }
        let mut v: Vec<String> = da.split(',').map(str::to_string).collect();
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
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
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

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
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

use crate::db::achievement::ruby_to_i;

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
            Regex::new(r"^(!\()?owner\.([0-9A-Za-z_]+)\(__FEAT__,(?:ActionCard::([0-9A-Za-z_]+)|\x22([0-9A-Za-z_]+)\x22)?,?([0-9,]*)\)\)?$").unwrap()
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

/// Ruby's `String#split(sep)` with a one character separator: trailing empty
/// fields are dropped.
fn ruby_split(s: &str, sep: char) -> Vec<&str> {
    let mut v: Vec<&str> = s.split(sep).collect();
    while v.last().is_some_and(|x| x.is_empty()) {
        v.pop();
    }
    v
}

/// `CharaCardEvent#easing_condition_all_type`: the feat condition with every
/// needed value of 2 or more moved by `num`, or one card type dropped when
/// no value is above 1. Ruby's NoMethodErrors are panics with its message.
pub fn easing_condition_all_type(condition: &str, num: i64) -> String {
    static COND_PTN: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"([ASDMEW]|\[.*\])([0-9]?)([+=-]?)(?:\*([0-9]))?").unwrap());
    const REDUCTION_TYPE_PRIORITY: [&str; 6] = ["D", "M", "S", "A", "E", "W"];
    if condition.is_empty() {
        return String::new();
    }
    let parts = ruby_split(condition, ':');
    let Some(dist_cond) = parts.first() else { panic!("undefined method `split' for nil:NilClass") };
    let Some(ac_cond) = parts.get(1) else { panic!("undefined method `split' for nil:NilClass") };
    // (type_sign, value, op, num)
    let mut list: Vec<(String, i64, String, Option<String>)> = vec![];
    for c_str in ruby_split(ac_cond, ',') {
        let Some(ma) = COND_PTN.captures(c_str) else { panic!("undefined method `[]' for nil:NilClass") };
        list.push((
            ma[1].to_string(),
            ruby_to_i(&ma[2]),
            ma[3].to_string(),
            ma.get(4).map(|m| m.as_str().to_string()),
        ));
    }
    if !list.iter().any(|c| c.1 > 1) {
        for t in REDUCTION_TYPE_PRIORITY {
            if let Some(k) = list.iter().position(|c| c.0 == t) {
                list.remove(k);
                break;
            }
        }
    } else {
        for c in list.iter_mut() {
            if c.0 != "W" && num < 0 && c.1 > 1 {
                c.1 += if c.2 == "-" { -num } else { num };
                c.1 = c.1.clamp(1, 9);
            }
        }
    }
    let ac: Vec<String> = list
        .iter()
        .map(|c| match (&c.3, c.0 == "W") {
            (Some(n), true) => {
                let mut r = "W1+,".repeat(ruby_to_i(n).max(0) as usize);
                r.pop();
                r
            }
            _ => format!("{}{}{}", c.0, c.1, c.2),
        })
        .collect();
    format!("{}:{}", dist_cond, ac.join(","))
}

/// `Feat.sign_to_string`: the condition with the card signs as the kanji
/// the client shows on the card back.
pub fn sign_to_string(condition_str: &str) -> String {
    let (dist, ac): (Option<String>, Option<String>) = if condition_str.contains(':') {
        let p = ruby_split(condition_str, ':');
        (p.first().map(|x| x.to_string()), p.get(1).map(|x| x.to_string()))
    } else {
        (Some(String::new()), Some(condition_str.to_string()))
    };
    let mut dist_str = match dist {
        Some(d) => d,
        None => panic!("undefined method `gsub!' for nil:NilClass"),
    };
    if !dist_str.is_empty() {
        dist_str = dist_str.replace('L', "遠").replace('M', "中").replace('S', "近");
        dist_str.push(':');
    }
    let Some(ac_str) = ac else { panic!("undefined method `gsub!' for nil:NilClass") };
    let ac_str = ac_str
        .replace('S', "近")
        .replace('A', "遠")
        .replace('E', "特")
        .replace('D', "防")
        .replace('M', "移")
        .replace('W', "無");
    dist_str + &ac_str
}

impl World {
    /// `Feat.check_feat(id, owner, range_free)`.
    pub fn check_feat(&mut self, feat_id: i64, e: usize, range_free: bool) -> bool {
        let m = self.m.clone();
        let f = m.feat(feat_id);
        self.check_cond(&f.cond, f.row.feat_no, e, range_free)
    }

    /// A generated condition evaluated for `feat_no`.
    pub fn check_cond(&mut self, cond: &Cond, feat_no: i64, e: usize, range_free: bool) -> bool {
        // An empty generated `condisin_fN` returns nil: the feat never fires.
        if cond.terms.is_empty() {
            return false;
        }
        for t in &cond.terms {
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
    fn easing_matches_ruby_on_samples() {
        // (condition, eased, sign_to_string) from the Ruby methods.
        for (c, e, s) in [
            ("M:S3+,A3+", "M:S2+,A2+", "中:近2+,遠2+"),
            ("MS:E2+M2+", "MS:E1+", "中近:特1+"),
            (":S3+", ":S2+", "近2+"),
            ("LM:W1*2,S2", "LM:W1+,W1+,S1", "遠中:無1+,無1+,近1"),
            ("LM:[SA]1+,W*0", "LM:[SA]1+", "遠中:[近遠]1+"),
            ("LM:S2=*3", "LM:S1=", "遠中:近1="),
            ("LMS:E1+,A4-", "LMS:E1+,A5-", "遠中近:特1+,遠5-"),
            ("S:S6+,A0,M0", "S:S5+,A0,M0", "近:近5+,遠0,移0"),
            ("", "", ""),
        ] {
            assert_eq!(easing_condition_all_type(c, -1), e, "{c}");
            assert_eq!(sign_to_string(e), s, "{c}");
        }
        assert_eq!(easing_condition_all_type("LMS:D1", -1), "LMS:");
    }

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

/// A NULL `feats.feat_no`: as a hash key or in `include?`/`case` it matches no
/// feat number, and packing it into a field raises, as nil does in Ruby.
pub const FEAT_NO_NIL: i64 = i64::MIN;
