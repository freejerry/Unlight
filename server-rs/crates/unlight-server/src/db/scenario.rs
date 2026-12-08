//! Lobby character scenarios: `model/scenario.rb` (`Scenario#eval_script`)
//! and the `lobby_chara` script methods of `model/avatar.rb`.
//!
//! The script lines carry Ruby literals that the original passes to `eval`;
//! strings, symbols, integers, `nil`, booleans and arrays of those are read
//! here, anything else is an error.

use std::collections::HashMap;
use std::sync::Arc;

use crate::db::live_avatar::LiveAvatar;
use crate::time;

/// A value of an evaluated script line.
#[derive(Debug, Clone, PartialEq)]
pub enum Lit {
    Nil,
    Bool(bool),
    Int(i64),
    Str(String),
    Sym(String),
    Arr(Vec<Lit>),
}

impl Lit {
    /// `to_s`.
    pub fn to_s(&self) -> String {
        match self {
            Lit::Nil => String::new(),
            Lit::Bool(b) => b.to_string(),
            Lit::Int(i) => i.to_string(),
            Lit::Str(s) | Lit::Sym(s) => s.clone(),
            Lit::Arr(a) => format!("[{}]", a.iter().map(Lit::inspect).collect::<Vec<_>>().join(", ")),
        }
    }

    fn inspect(&self) -> String {
        match self {
            Lit::Nil => "nil".into(),
            Lit::Str(s) => format!("{s:?}"),
            Lit::Sym(s) => format!(":{s}"),
            other => other.to_s(),
        }
    }

    /// `self[i]`: an Array element, a String or Symbol character, an Integer bit.
    fn index(&self, i: usize) -> anyhow::Result<Lit> {
        Ok(match self {
            Lit::Arr(a) => a.get(i).cloned().unwrap_or(Lit::Nil),
            Lit::Str(t) | Lit::Sym(t) => t.chars().nth(i).map_or(Lit::Nil, |c| Lit::Str(c.to_string())),
            Lit::Int(v) => Lit::Int(if i >= 63 { (*v < 0) as i64 } else { (v >> i) & 1 }),
            Lit::Nil => anyhow::bail!("undefined method `[]' for nil:NilClass"),
            Lit::Bool(b) => anyhow::bail!("undefined method `[]' for {b}:{}Class", if *b { "True" } else { "False" }),
        })
    }

    /// The class name in a coercion message (`nil`, `true` and `false` by value).
    pub fn type_name(&self) -> &'static str {
        match self {
            Lit::Nil => "nil",
            Lit::Bool(true) => "true",
            Lit::Bool(false) => "false",
            Lit::Int(_) => "Integer",
            Lit::Str(_) => "String",
            Lit::Sym(_) => "Symbol",
            Lit::Arr(_) => "Array",
        }
    }

    /// `inspect:Class` of a NoMethodError message.
    pub fn inspect_class(&self) -> String {
        let class = match self {
            Lit::Nil => "NilClass",
            Lit::Bool(true) => "TrueClass",
            Lit::Bool(false) => "FalseClass",
            other => other.type_name(),
        };
        format!("{}:{class}", self.inspect())
    }

    /// Sequel's typecast for an integer column: `Integer(v)`, or the raw
    /// value when that fails (raise_on_typecast_failure is off); true is
    /// written as 1.
    pub fn typecast_int(&self) -> IntBind {
        match self {
            Lit::Nil => IntBind::Null,
            Lit::Int(i) => IntBind::Int(*i),
            Lit::Bool(b) => IntBind::Int(*b as i64),
            Lit::Str(s) => crate::scripts::ruby_integer(s).map_or_else(|| IntBind::Text(s.clone()), IntBind::Int),
            // `Integer(v)` fails and the raw value is kept: its SQL literal goes in.
            other => other.sql_literal(),
        }
    }

    /// Sequel's SQL literal of a scalar (a String stays text for SQLite).
    pub fn sql_literal(&self) -> IntBind {
        match self {
            Lit::Nil => IntBind::Null,
            Lit::Int(i) => IntBind::Int(*i),
            Lit::Bool(b) => IntBind::Int(*b as i64),
            Lit::Str(s) => IntBind::Text(s.clone()),
            // `` `s` ``: a column reference, which a VALUES list or an unknown name rejects.
            Lit::Sym(s) => IntBind::Err(format!("SQLite3::SQLException: no such column: {s}")),
            // `(a, b)`: one element is that element, none is a syntax error, more a row value.
            Lit::Arr(a) => match a.len() {
                0 => IntBind::Err("SQLite3::SQLException: near \")\": syntax error".into()),
                1 => a[0].sql_literal(),
                _ => IntBind::Err("SQLite3::SQLException: row value misused".into()),
            },
        }
    }

    /// The pieces `Array#join` makes of this element (nested arrays are joined in).
    fn join_into(&self, out: &mut Vec<String>) {
        match self {
            // An empty nested Array still makes an (empty) element: `[[],"a"].join(",")` is ",a".
            Lit::Arr(a) if a.is_empty() => out.push(String::new()),
            Lit::Arr(a) => a.iter().for_each(|x| x.join_into(out)),
            other => out.push(other.to_s()),
        }
    }
}

/// A value bound in place of `?`.
#[derive(Debug, Clone, PartialEq)]
pub enum IntBind {
    Null,
    Int(i64),
    Text(String),
    /// A literal the statement fails on (SQLite's message).
    Err(String),
}

impl IntBind {
    pub fn bind<'q>(
        self,
        q: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>,
    ) -> anyhow::Result<sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>> {
        Ok(match self {
            IntBind::Null => q.bind(None::<i64>),
            IntBind::Int(i) => q.bind(i),
            IntBind::Text(t) => q.bind(t),
            IntBind::Err(e) => anyhow::bail!(e),
        })
    }
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        // Ruby's blanks include `\v`.
        while self.s.get(self.i).is_some_and(|c| c.is_ascii_whitespace() || *c == 0x0b) {
            self.i += 1;
        }
    }

    /// Blanks that do not end a statement (not newlines).
    fn ws_inline(&mut self) {
        while self.s.get(self.i).is_some_and(|c| matches!(c, b' ' | b'\t' | 0x0b | 0x0c | b'\r')) {
            self.i += 1;
        }
    }

    fn fail<T>(&self) -> anyhow::Result<T> {
        anyhow::bail!("scenario script: unsupported Ruby expression {:?}", String::from_utf8_lossy(self.s))
    }

    fn value(&mut self) -> anyhow::Result<Lit> {
        self.ws();
        match self.s.get(self.i).copied() {
            Some(b'[') => {
                self.i += 1;
                let mut out = Vec::new();
                loop {
                    self.ws();
                    if self.s.get(self.i) == Some(&b']') {
                        self.i += 1;
                        return Ok(Lit::Arr(out));
                    }
                    out.push(self.value()?);
                    self.ws();
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b']') => {}
                        _ => return self.fail(),
                    }
                }
            }
            Some(q @ (b'"' | b'\'')) => {
                self.i += 1;
                let mut out = Vec::new();
                loop {
                    let Some(c) = self.s.get(self.i).copied() else { return self.fail() };
                    self.i += 1;
                    if c == q {
                        break;
                    }
                    if c == b'#' && q == b'"' && matches!(self.s.get(self.i), Some(b'{' | b'$' | b'@')) {
                        return self.fail();
                    }
                    if c != b'\\' {
                        out.push(c);
                        continue;
                    }
                    let Some(e) = self.s.get(self.i).copied() else { return self.fail() };
                    self.i += 1;
                    if q == b'\'' {
                        if e != b'\'' && e != b'\\' {
                            out.push(b'\\');
                        }
                        out.push(e);
                        continue;
                    }
                    // `\nnn` (octal, up to 3 digits) and `\xh` / `\xhh`.
                    if (b'0'..=b'7').contains(&e) {
                        let mut v = (e - b'0') as u32;
                        for _ in 0..2 {
                            match self.s.get(self.i) {
                                Some(&d @ b'0'..=b'7') => {
                                    v = v * 8 + (d - b'0') as u32;
                                    self.i += 1;
                                }
                                _ => break,
                            }
                        }
                        out.push(v as u8);
                        continue;
                    }
                    if e == b'x' {
                        let mut v = 0u32;
                        let mut k = 0;
                        while k < 2 {
                            match self.s.get(self.i).and_then(|d| (*d as char).to_digit(16)) {
                                Some(d) => {
                                    v = v * 16 + d;
                                    self.i += 1;
                                    k += 1;
                                }
                                None => break,
                            }
                        }
                        if k == 0 {
                            // "invalid hex escape" is a SyntaxError.
                            return self.fail();
                        }
                        out.push(v as u8);
                        continue;
                    }
                    out.push(match e {
                        b'n' => b'\n',
                        b't' => b'\t',
                        b'r' => b'\r',
                        b's' => b' ',
                        b'e' => 0x1b,
                        b'a' => 7,
                        b'b' => 8,
                        b'v' => 0x0b,
                        b'f' => 0x0c,
                        b'u' | b'c' | b'C' | b'M' => return self.fail(),
                        other => other,
                    });
                }
                Ok(Lit::Str(String::from_utf8_lossy(&out).into_owned()))
            }
            Some(b':') => {
                self.i += 1;
                let st = self.i;
                while self.s.get(self.i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') {
                    self.i += 1;
                }
                // `:1a` is a SyntaxError; `:a?` and `:a!` are Symbols.
                if st == self.i || self.s[st].is_ascii_digit() {
                    return self.fail();
                }
                if matches!(self.s.get(self.i), Some(b'?' | b'!')) && self.s.get(self.i + 1) != Some(&b'=') {
                    self.i += 1;
                } else if self.s.get(self.i) == Some(&b'=') && !matches!(self.s.get(self.i + 1), Some(b'=' | b'~' | b'>')) {
                    // `:a=` (a setter name).
                    self.i += 1;
                }
                Ok(Lit::Sym(String::from_utf8_lossy(&self.s[st..self.i]).into_owned()))
            }
            Some(c) if c.is_ascii_digit() || c == b'-' || c == b'+' => {
                // Ruby integer literals: 0x / 0b / 0o / 0d prefixes, a leading 0 is
                // octal, and a single `_` only between digits.
                let neg = c == b'-';
                if c == b'-' || c == b'+' {
                    self.i += 1;
                    if !self.s.get(self.i).is_some_and(|c| c.is_ascii_digit()) {
                        return self.fail();
                    }
                }
                let lower = |k: usize| self.s.get(k).map(|c| c.to_ascii_lowercase());
                let (radix, skip) = if self.s.get(self.i) == Some(&b'0') {
                    match lower(self.i + 1) {
                        Some(b'x') => (16, 2),
                        Some(b'b') => (2, 2),
                        Some(b'o') => (8, 2),
                        Some(b'd') => (10, 2),
                        Some(b'_' | b'0'..=b'9') => (8, 1),
                        _ => (10, 0),
                    }
                } else {
                    (10, 0)
                };
                self.i += skip;
                let mut v: i64 = 0;
                let mut digits = 0;
                let mut last_us = skip == 1 && self.s.get(self.i) == Some(&b'_');
                if last_us {
                    self.i += 1;
                }
                loop {
                    match self.s.get(self.i).copied() {
                        Some(b'_') if !last_us && digits > 0 => {
                            last_us = true;
                        }
                        Some(d) if d.is_ascii_alphanumeric() => {
                            let Some(x) = (d as char).to_digit(radix) else { break };
                            v = match v.checked_mul(radix as i64).and_then(|v| v.checked_add(x as i64)) {
                                Some(v) => v,
                                None => return self.fail(),
                            };
                            digits += 1;
                            last_us = false;
                        }
                        _ => break,
                    }
                    self.i += 1;
                }
                // `1_`, `1__0`, `0x`, `09` and a float or rational are not integers here.
                let next_alnum = self.s.get(self.i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_');
                let float = self.s.get(self.i) == Some(&b'.') && self.s.get(self.i + 1).is_some_and(|c| c.is_ascii_digit());
                if last_us || next_alnum || float || (digits == 0 && skip != 1) {
                    return self.fail();
                }
                Ok(Lit::Int(if neg { -v } else { v }))
            }
            _ => {
                for (word, lit) in [("nil", Lit::Nil), ("true", Lit::Bool(true)), ("false", Lit::Bool(false))] {
                    if self.s[self.i..].starts_with(word.as_bytes())
                        && !self.s.get(self.i + word.len()).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_')
                    {
                        self.i += word.len();
                        return Ok(lit);
                    }
                }
                self.fail()
            }
        }
    }
}

/// `eval(src)` of one literal.
fn eval(src: &str) -> anyhow::Result<Lit> {
    let mut p = Parser { s: src.as_bytes(), i: 0 };
    // Statements split by `;` or newlines; the program's value is the last one's (nil for none).
    let mut v = Lit::Nil;
    loop {
        p.ws_inline();
        // `__END__` alone on its line ends the program.
        let line_start = p.i == 0 || p.s[p.i - 1] == b'\n';
        let rest = &p.s[p.i..];
        if line_start && rest.starts_with(b"__END__") && matches!(rest.get(7), None | Some(b'\n') | Some(b'\r')) {
            if rest.get(7) != Some(&b'\r') || matches!(rest.get(8), None | Some(b'\n')) {
                break;
            }
        }
        match p.s.get(p.i) {
            None => break,
            // A comment runs to the end of its line.
            Some(b'#') => {
                while p.s.get(p.i).is_some_and(|c| *c != b'\n') {
                    p.i += 1;
                }
            }
            Some(b';' | b'\n') => p.i += 1,
            Some(_) => {
                let a = p.value()?;
                p.ws_inline();
                // `a == b` / `a != b` of two literals.
                let op = (p.s.get(p.i).copied(), p.s.get(p.i + 1).copied());
                v = match op {
                    (Some(c @ (b'=' | b'!')), Some(b'=')) if p.s.get(p.i + 2) != Some(&b'=') => {
                        p.i += 2;
                        let b = p.value()?;
                        p.ws_inline();
                        Lit::Bool((a == b) == (c == b'='))
                    }
                    _ => a,
                };
                if !matches!(p.s.get(p.i), None | Some(b';' | b'\n' | b'#')) {
                    return p.fail();
                }
            }
        }
    }
    Ok(v)
}

/// One entry of `@command_set`: the controller method and its arguments.
#[derive(Debug, Clone, PartialEq)]
pub enum Cmd {
    /// `[:sc_lobby_chara_dialogue, [txt]]`
    Dialogue(String),
    /// `[:sc_lobby_chara_select_panel, [labels]]`
    Panel(String),
    /// `[:stop, jump labels]`; `None` is the bare `[:stop]` of a script that is not running.
    Stop(Option<Vec<Lit>>),
    /// `[:finish_lobby_chara_command_set, []]`
    Finish,
    /// `[:flag_check_lobby_chara, [flag[0..-2], flag[-1]]]`: two arguments for a method of one.
    FlagCheck,
    /// `[:flag_set_lobby_chara, flag]`, by the number of arguments the splat makes.
    FlagSet(usize),
    /// `[:jump_lobby_chara, [label]]`
    Jump(String),
    /// `[:give_item_lobby_chara, [set]]`
    GiveItem(Lit),
}

pub type ScriptSet = (Arc<Vec<Cmd>>, Arc<HashMap<String, i64>>);

/// `/^Name:(.*)\n$/`
fn tagged<'a>(s: &'a str, tag: &str) -> Option<&'a str> {
    s.strip_prefix(tag)?.strip_suffix('\n')
}

/// `/^\s*"(.*)"\s*$/`
fn dialogue(s: &str) -> Option<&str> {
    let ws = |c: char| matches!(c, ' ' | '\t' | '\n' | '\x0b' | '\x0c' | '\r');
    let rest = s.trim_start_matches(ws).strip_prefix('"')?;
    let end = rest.rfind('"')?;
    (rest[end + 1..].chars().all(ws) && !rest[..end].contains('\n')).then(|| &rest[..end])
}

/// `@@script_set`: the command lists this process evaluated, by scenario id.
static SCRIPT_SET: std::sync::LazyLock<std::sync::Mutex<HashMap<Option<i64>, ScriptSet>>> =
    std::sync::LazyLock::new(Default::default);

/// `Scenario#get_script_set`. `@@script_str_set` is never written (its `==`
/// typo), so a script is evaluated every time; a nil script compares equal to
/// the nil entry and gets whatever this process evaluated last for the id.
fn get_script_set(id: Option<i64>, script: Option<&str>) -> anyhow::Result<ScriptSet> {
    match script {
        Some(script) => {
            let set = eval_script(script)?;
            SCRIPT_SET.lock().unwrap().insert(id, set.clone());
            Ok(set)
        }
        // `scr.first` on nil.
        None => SCRIPT_SET.lock().unwrap().get(&id).cloned().ok_or_else(|| anyhow::anyhow!("undefined method `first' for nil:NilClass")),
    }
}

/// `Scenario#eval_script`: the command list and the jump labels.
pub fn eval_script(script: &str) -> anyhow::Result<ScriptSet> {
    let mut cmds = Vec::new();
    let mut jumps = HashMap::new();
    for line in script.split_inclusive('\n') {
        let s = line.replace('\r', "");
        if let Some(t) = dialogue(&s) {
            cmds.push(Cmd::Dialogue(t.replace("AVATAR_NAME", "@avatar.name if @avatar")));
        } else if let Some(t) = tagged(&s, "Panel:") {
            let Lit::Arr(set) = eval(&format!("[{t}]"))? else { unreachable!() };
            let mut texts = Vec::new();
            let mut labels = Vec::new();
            // `panel_to_proc` (`s[1]`), then `stop_to_proc` (`s[0]`).
            for e in &set {
                e.index(1)?.join_into(&mut texts);
            }
            for e in &set {
                labels.push(e.index(0)?);
            }
            cmds.push(Cmd::Panel(texts.join(",")));
            cmds.push(Cmd::Stop(Some(labels)));
        } else if let Some(t) = s.strip_prefix('=') {
            let label = t.strip_suffix('\n').unwrap_or(t);
            if label.is_empty() {
                cmds.push(Cmd::Finish);
            } else {
                jumps.insert(label.to_string(), cmds.len() as i64);
            }
        } else if let Some(t) = tagged(&s, "FlagCheck:") {
            eval(&format!("[{t}]"))?;
            cmds.push(Cmd::FlagCheck);
        } else if let Some(t) = tagged(&s, "FlagSet:") {
            cmds.push(Cmd::FlagSet(match eval(t)? {
                Lit::Arr(a) => a.len(),
                Lit::Nil => 0,
                _ => 1,
            }));
        } else if let Some(t) = tagged(&s, "Jump:") {
            cmds.push(Cmd::Jump(t.replace(['[', ']'], "")));
        } else if let Some(t) = tagged(&s, "GiveItem:") {
            cmds.push(Cmd::GiveItem(eval(t)?));
        }
    }
    Ok((Arc::new(cmds), Arc::new(jumps)))
}

/// A scenario as its inventory reads it: (id, chara_id, script, priority).
pub type ScenarioRow = (Option<i64>, Option<i64>, Option<String>, Option<i64>);

/// `@lobby_chara_script_list`, `@lobby_chara_jump_list` and `@lobby_chara_scr_i` of an avatar.
#[derive(Debug, Default)]
pub struct LobbyScript {
    pub list: Option<Arc<Vec<Cmd>>>,
    pub jump: Option<Arc<HashMap<String, i64>>>,
    pub i: Option<i64>,
}

impl LiveAvatar {
    /// `get_lobby_chara_scenario`: the scenario to play (its id and script).
    async fn get_lobby_chara_scenario(&mut self) -> anyhow::Result<Option<(Option<i64>, Option<String>)>> {
        self.sync().await?;
        let fav = self.row.favorite_chara_id;
        tracing::info!("<UID:{}>: [get_lobby_chara_scenario]fav_id:{}", self.id(), fav.map_or(String::new(), |f| f.to_string()));
        if self.scenario_invs.is_none() {
            let sids: Vec<(Option<i64>,)> =
                sqlx::query_as("SELECT i.scenario_id FROM scenario_inventories i WHERE i.avatar_id = ? ORDER BY i.id")
                    .bind(self.id())
                    .fetch_all(&self.pool)
                    .await?;
            self.scenario_invs = Some(sids.into_iter().map(|(s,)| (s, None)).collect());
        }
        // `s.scenario` (`Scenario[scenario_id]`), loaded once per inventory object.
        // (priority, id, script)
        let mut ret: Vec<(Option<i64>, Option<i64>, Option<String>)> = Vec::new();
        for k in 0..self.scenario_invs.as_ref().unwrap().len() {
            let (sid, memo) = self.scenario_invs.as_ref().unwrap()[k].clone();
            let row = match memo {
                Some(r) => r,
                None => {
                    let r: ScenarioRow = match crate::db::model_cache::lookup_opt(&self.pool, &crate::db::model_cache::SCENARIO, sid).await? {
                        Some(r) => (Some(r.i64("id")?), r.get("chara_id")?, r.get("script")?, r.get("priority")?),
                        None => (None, None, None, None),
                    };
                    // A nil `scenario` is looked up again next time.
                    if r.0.is_some() {
                        self.scenario_invs.as_mut().unwrap()[k].1 = Some(r.clone());
                    }
                    r
                }
            };
            let (id, chara_id, script, priority) = row;
            if id.is_none() {
                anyhow::bail!("undefined method `chara_id' for nil:NilClass");
            }
            if fav == chara_id {
                ret.push((priority, id, script));
            }
        }
        if ret.is_empty() {
            // Scenario.get_scenarios(favorite_chara_id)
            type Full = (Option<i64>, Option<String>, Option<i64>, Option<i64>, Option<String>, Option<String>);
            let all: Vec<Full> = sqlx::query_as(
                "SELECT id, script, count, priority, CAST(event_start_at AS varchar(255)), CAST(event_end_at AS varchar(255)) \
                 FROM scenarios WHERE chara_id IS ?",
            )
            .bind(fav)
            .fetch_all(&self.pool)
            .await?;
            let t = time::now();
            for (id, script, count, priority, start, end) in all {
                let open = match start.as_deref().and_then(time::parse) {
                    None => true,
                    Some(st) => {
                        st < t && {
                            let Some(e) = end.as_deref().and_then(time::parse) else {
                                anyhow::bail!("undefined method `>' for nil:NilClass")
                            };
                            e > t
                        }
                    }
                };
                if open {
                    let Some(count) = count else { anyhow::bail!("undefined method `>' for nil:NilClass") };
                    if count > 0 {
                        ret.push((priority, id, script));
                    }
                }
            }
        }
        // sort!{|a, b| b.priority <=> a.priority}
        if ret.len() > 1 && ret.iter().any(|r| r.0.is_none()) && ret.iter().any(|r| r.0.is_some()) {
            anyhow::bail!("comparison of Unlight::Scenario with Unlight::Scenario failed");
        }
        ret.sort_by(|a, b| b.0.cmp(&a.0));
        Ok(ret.into_iter().next().map(|(_, id, script)| (id, script)))
    }

    /// `start_lobby_chara_script`; `None` without a scenario.
    pub async fn start_lobby_chara_script(&mut self) -> anyhow::Result<Option<Cmd>> {
        let reload = match &self.lobby_script.list {
            None => true,
            Some(l) => Some(l.len() as i64) == self.lobby_script.i,
        };
        if reload {
            let Some((id, script)) = self.get_lobby_chara_scenario().await? else { return Ok(None) };
            let (list, jump) = get_script_set(id, script.as_deref())?;
            self.lobby_script = LobbyScript { list: Some(list), jump: Some(jump), i: Some(0) };
        }
        self.run_lobby_chara_script().map(Some)
    }

    /// `run_lobby_chara_script`.
    pub fn run_lobby_chara_script(&mut self) -> anyhow::Result<Cmd> {
        let Some(list) = &self.lobby_script.list else { return Ok(Cmd::Stop(None)) };
        let Some(i) = self.lobby_script.i else { anyhow::bail!("no implicit conversion from nil to integer") };
        let Some(c) = list.get(i as usize).cloned() else { anyhow::bail!("undefined method `first' for nil:NilClass") };
        if !matches!(c, Cmd::Stop(_)) {
            self.lobby_script.i = Some(i + 1);
            tracing::info!("<UID:{}>: [run_lobby_chara_scr]scr_list[{i}]:{c:?}", self.id());
        }
        Ok(c)
    }

    /// `finish_lobby_chara_script`.
    pub fn finish_lobby_chara_script(&mut self) {
        self.lobby_script.list = None;
        self.lobby_script.jump = None;
    }

    /// `jump_lobby_chara(j)`.
    pub fn jump_lobby_chara(&mut self, j: &str) -> anyhow::Result<()> {
        let Some(jump) = &self.lobby_script.jump else { anyhow::bail!("undefined method `[]' for nil:NilClass") };
        self.lobby_script.i = jump.get(j).copied();
        Ok(())
    }

    /// `give_item_lobby_chara(*item)`: `get_treasures(genr, id, sct, num)`.
    pub async fn give_item_lobby_chara(&mut self, item: &Lit) -> anyhow::Result<()> {
        let args: Vec<Lit> = match item {
            Lit::Arr(a) => a.clone(),
            Lit::Nil => Vec::new(),
            other => vec![other.clone()],
        };
        if !(2..=4).contains(&args.len()) {
            anyhow::bail!("wrong number of arguments (given {}, expected 2..4)", args.len());
        }
        let num = args.get(2).cloned().unwrap_or(Lit::Int(1));
        let sct = args.get(3).cloned().unwrap_or(Lit::Int(0));
        self.ach_live().get_treasures_lit(&args[0], &args[1], &sct, &num).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn script_lines_become_commands() {
        let script = "\"Hello AVATAR_NAME\"\r\nPanel:[\"a\",\"Yes\"],[\"b\",\"No\"]\n=a\n  \"Good\"  \nJump:[end]\n=b\nGiveItem:[3, 1, 2]\nFlagSet:[\"k\",\"v\"]\nFlagCheck:[\"k\",\"== v\"],\"a\"\n=end\n=\n";
        let (cmds, jumps) = eval_script(script).unwrap();
        assert_eq!(
            *cmds,
            vec![
                Cmd::Dialogue("Hello @avatar.name if @avatar".into()),
                Cmd::Panel("Yes,No".into()),
                Cmd::Stop(Some(vec![Lit::Str("a".into()), Lit::Str("b".into())])),
                Cmd::Dialogue("Good".into()),
                Cmd::Jump("end".into()),
                Cmd::GiveItem(Lit::Arr(vec![Lit::Int(3), Lit::Int(1), Lit::Int(2)])),
                Cmd::FlagSet(2),
                Cmd::FlagCheck,
                Cmd::Finish,
            ]
        );
        assert_eq!(jumps.get("a"), Some(&3));
        assert_eq!(jumps.get("b"), Some(&5));
        assert_eq!(jumps.get("end"), Some(&8));
    }

    #[test]
    fn last_line_without_newline_only_matches_dialogue_and_labels() {
        let (cmds, jumps) = eval_script("Jump:[x]").unwrap();
        assert!(cmds.is_empty() && jumps.is_empty());
        let (cmds, _) = eval_script("=").unwrap();
        assert_eq!(*cmds, vec![Cmd::Finish]);
    }
}

#[cfg(test)]
mod literal_tests {
    use super::{eval, Lit};

    #[test]
    fn ruby_statements_and_blanks() {
        let cases: [(&str, Lit); 16] = [
            ("\x0b5", Lit::Int(5)),
            ("5\x0b", Lit::Int(5)),
            ("[\x0b1]", Lit::Arr(vec![Lit::Int(1)])),
            (";", Lit::Nil),
            ("5;", Lit::Int(5)),
            ("__END__", Lit::Nil),
            (":a=", Lit::Sym("a=".into())),
            (":a!=1", Lit::Bool(true)),
            ("# c\n5", Lit::Int(5)),
            ("5 # c", Lit::Int(5)),
            ("1;2", Lit::Int(2)),
            ("[1,\n2]", Lit::Arr(vec![Lit::Int(1), Lit::Int(2)])),
            ("\n", Lit::Nil),
            ("5\n__END__\nxx", Lit::Int(5)),
            ("5==5", Lit::Bool(true)),
            ("[1]!=[1]", Lit::Bool(false)),
        ];
        for (src, want) in cases {
            assert_eq!(eval(src).unwrap(), want, "{src:?}");
        }
    }

    #[test]
    fn ruby_literals() {
        let int = |s: &str| match eval(s).unwrap() {
            Lit::Int(v) => v,
            o => panic!("{o:?}"),
        };
        assert_eq!(int("010"), 8);
        assert_eq!(int("0_7"), 7);
        assert_eq!(int("0x1F"), 31);
        assert_eq!(int("-0b101"), -5);
        assert_eq!(int("1_000"), 1000);
        assert_eq!(int("0"), 0);
        for bad in ["09", "1__0", "1_", "0x", "1.5", "2r"] {
            assert!(eval(bad).is_err(), "{bad}");
        }
        assert_eq!(eval(r#""\012a\x41\0""#).unwrap(), Lit::Str("\na A\0".replace(' ', "")));
        let Lit::Arr(set) = eval(r#"["ab", :cd, 5]"#).unwrap() else { panic!() };
        assert_eq!(set[0].index(1).unwrap(), Lit::Str("b".into()));
        assert_eq!(set[1].index(0).unwrap(), Lit::Str("c".into()));
        assert_eq!(set[2].index(0).unwrap(), Lit::Int(1));
        assert_eq!(set[2].index(1).unwrap(), Lit::Int(0));
        assert!(Lit::Nil.index(0).is_err());
        // Empty programs are nil; `0o` and `:1a` are SyntaxErrors.
        for blank in ["", "  ", "# note"] {
            assert_eq!(eval(blank).unwrap(), Lit::Nil, "{blank:?}");
        }
        assert_eq!(eval("5 # five").unwrap(), Lit::Int(5));
        for bad in ["0o", "0O", ":1a"] {
            assert!(eval(bad).is_err(), "{bad}");
        }
        assert_eq!(eval(":a?").unwrap(), Lit::Sym("a?".into()));
        // `[[],"a"].join(",")` is ",a"; `[1,[[],2]].join(",")` is "1,,2".
        let join = |s: &str| {
            let mut out = Vec::new();
            eval(s).unwrap().join_into(&mut out);
            out.join(",")
        };
        assert_eq!(join(r#"[[],"a"]"#), ",a");
        assert_eq!(join("[1,[[],2]]"), "1,,2");
        assert_eq!(join("[[],[]]"), ",");
        assert_eq!(Lit::Str("05".into()).typecast_int(), super::IntBind::Int(5));
        assert_eq!(Lit::Str("5x".into()).typecast_int(), super::IntBind::Text("5x".into()));
        assert_eq!(Lit::Bool(true).typecast_int(), super::IntBind::Int(1));
    }
}
