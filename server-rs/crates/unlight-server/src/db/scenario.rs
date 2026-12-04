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

    /// The pieces `Array#join` makes of this element (nested arrays are joined in).
    fn join_into(&self, out: &mut Vec<String>) {
        match self {
            Lit::Arr(a) => a.iter().for_each(|x| x.join_into(out)),
            other => out.push(other.to_s()),
        }
    }
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.s.get(self.i).is_some_and(|c| c.is_ascii_whitespace()) {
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
                    out.push(match e {
                        b'n' => b'\n',
                        b't' => b'\t',
                        b'r' => b'\r',
                        b's' => b' ',
                        b'0' => 0,
                        b'e' => 0x1b,
                        b'a' => 7,
                        b'b' => 8,
                        b'v' => 0x0b,
                        b'f' => 0x0c,
                        b'u' | b'x' | b'c' | b'C' | b'M' | b'1'..=b'7' => return self.fail(),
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
                if st == self.i {
                    return self.fail();
                }
                Ok(Lit::Sym(String::from_utf8_lossy(&self.s[st..self.i]).into_owned()))
            }
            Some(c) if c.is_ascii_digit() || c == b'-' || c == b'+' => {
                let st = self.i;
                self.i += 1;
                while self.s.get(self.i).is_some_and(|c| c.is_ascii_digit() || *c == b'_') {
                    self.i += 1;
                }
                let t: String = String::from_utf8_lossy(&self.s[st..self.i]).replace('_', "");
                match t.parse::<i64>() {
                    Ok(v) if !matches!(self.s.get(self.i), Some(b'.' | b'e' | b'x' | b'r' | b'i')) => Ok(Lit::Int(v)),
                    _ => self.fail(),
                }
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
    let v = p.value()?;
    p.ws();
    if p.i != p.s.len() {
        return p.fail();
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
            for e in &set {
                let Lit::Arr(e) = e else {
                    anyhow::bail!("scenario script: unsupported Panel entry {}", e.inspect())
                };
                e.get(1).unwrap_or(&Lit::Nil).join_into(&mut texts);
                labels.push(e.first().cloned().unwrap_or(Lit::Nil));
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

/// `@lobby_chara_script_list`, `@lobby_chara_jump_list` and `@lobby_chara_scr_i` of an avatar.
#[derive(Debug, Default)]
pub struct LobbyScript {
    pub list: Option<Arc<Vec<Cmd>>>,
    pub jump: Option<Arc<HashMap<String, i64>>>,
    pub i: Option<i64>,
}

impl LiveAvatar {
    /// `get_lobby_chara_scenario`: the script of the scenario to play.
    async fn get_lobby_chara_scenario(&self) -> anyhow::Result<Option<String>> {
        let fav = self.row.favorite_chara_id;
        tracing::info!("<UID:{}>: [get_lobby_chara_scenario]fav_id:{}", self.id(), fav.map_or(String::new(), |f| f.to_string()));
        type Row = (Option<i64>, Option<i64>, Option<String>, Option<i64>);
        let sids: Vec<(Option<i64>,)> =
            sqlx::query_as("SELECT i.scenario_id FROM scenario_inventories i WHERE i.avatar_id = ? ORDER BY i.id")
                .bind(self.id())
                .fetch_all(&self.pool)
                .await?;
        // `s.scenario` (`Scenario[scenario_id]`), loaded once per inventory.
        // (priority, script)
        let mut ret: Vec<(Option<i64>, Option<String>)> = Vec::new();
        for (sid,) in sids {
            let (id, chara_id, script, priority): Row =
                match crate::db::model_cache::lookup_opt(&self.pool, &crate::db::model_cache::SCENARIO, sid).await? {
                    Some(r) => (Some(r.i64("id")?), r.get("chara_id")?, r.get("script")?, r.get("priority")?),
                    None => (None, None, None, None),
                };
            if id.is_none() {
                anyhow::bail!("undefined method `chara_id' for nil:NilClass");
            }
            if fav == chara_id {
                ret.push((priority, script));
            }
        }
        if ret.is_empty() {
            // Scenario.get_scenarios(favorite_chara_id)
            type Full = (Option<String>, Option<i64>, Option<i64>, Option<String>, Option<String>);
            let all: Vec<Full> = sqlx::query_as(
                "SELECT script, count, priority, CAST(event_start_at AS varchar(255)), CAST(event_end_at AS varchar(255)) \
                 FROM scenarios WHERE chara_id IS ?",
            )
            .bind(fav)
            .fetch_all(&self.pool)
            .await?;
            let t = time::now();
            for (script, count, priority, start, end) in all {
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
                        ret.push((priority, script));
                    }
                }
            }
        }
        // sort!{|a, b| b.priority <=> a.priority}
        if ret.len() > 1 && ret.iter().any(|r| r.0.is_none()) && ret.iter().any(|r| r.0.is_some()) {
            anyhow::bail!("comparison of Unlight::Scenario with Unlight::Scenario failed");
        }
        ret.sort_by(|a, b| b.0.cmp(&a.0));
        match ret.into_iter().next() {
            Some((_, Some(script))) => Ok(Some(script)),
            Some((_, None)) => anyhow::bail!("undefined method `each_line' for nil:NilClass"),
            None => Ok(None),
        }
    }

    /// `start_lobby_chara_script`; `None` without a scenario.
    pub async fn start_lobby_chara_script(&mut self) -> anyhow::Result<Option<Cmd>> {
        let reload = match &self.lobby_script.list {
            None => true,
            Some(l) => Some(l.len() as i64) == self.lobby_script.i,
        };
        if reload {
            let Some(script) = self.get_lobby_chara_scenario().await? else { return Ok(None) };
            let (list, jump) = eval_script(&script)?;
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
        let Lit::Int(genr) = args[0] else { return Ok(()) };
        let int = |l: Option<&Lit>, default: i64| match l {
            None => Ok(default),
            Some(Lit::Int(v)) => Ok(*v),
            Some(other) => Err(anyhow::anyhow!("scenario script: unsupported GiveItem argument {}", other.inspect())),
        };
        let (id, num, sct) = (int(args.get(1), 0)?, int(args.get(2), 1)?, int(args.get(3), 0)?);
        self.ach.get_treasures(genr, id, Some(sct), num, true).await?;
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
