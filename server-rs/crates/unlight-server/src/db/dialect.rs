//! Rewrites the SQLite dialect the queries are written in for MySQL and PostgreSQL.
//!
//! What changes (and why the result means the same thing):
//! - `?` becomes `$1, $2, ...` (PostgreSQL).
//! - `x IS ?` / `x IS NOT ?` (SQLite's NULL-safe comparison) becomes `IS NOT DISTINCT FROM` /
//!   `IS DISTINCT FROM` (PostgreSQL) or `<=> ?` / `<=> ? IS FALSE` (MySQL).
//! - Identifiers: backticks become double quotes (PostgreSQL), double quotes backticks (MySQL);
//!   a single-quoted alias (`AS 'nil'`) becomes an identifier.
//! - `CAST(x AS TEXT|varchar)` keeps SQLite's byte order: PostgreSQL adds `COLLATE "C"`, MySQL
//!   casts to CHAR in the session collation `utf8mb4_0900_bin`. `AS BLOB` becomes bytes,
//!   `AS INTEGER` a 64-bit integer, `AS REAL` a double.
//! - `ORDER BY` puts NULLs where SQLite does (first ascending, last descending): PostgreSQL gets
//!   `NULLS FIRST` / `NULLS LAST`; MySQL already sorts so.
//! - `rowid` is the `id` column (every table has `id integer PRIMARY KEY AUTOINCREMENT`).
//! - DDL: SQLite's declared types become the closest exact type (64-bit integers, doubles, text
//!   in byte order); the declared type is kept as the column comment, which `columns` reads back.

use super::sql::Backend;
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Clone, Debug)]
pub struct Translated {
    pub sql: String,
    /// The statement changes the schema.
    pub ddl: bool,
    /// `INSERT INTO table`: the table.
    pub insert_into: Option<String>,
    /// The INSERT names the `id` column (PostgreSQL then moves the id sequence past it).
    pub explicit_id: bool,
    /// Statements to run after this one (PostgreSQL column comments).
    pub after: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
enum Tok {
    Ws(String),
    Word(String),
    Num(String),
    Str(String),   // contents, unescaped
    Ident(String), // quoted identifier, contents
    Param,
    Punct(String),
}

fn tokenize(s: &str) -> Vec<Tok> {
    let b: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c.is_whitespace() {
            let st = i;
            while i < b.len() && b[i].is_whitespace() {
                i += 1;
            }
            out.push(Tok::Ws(b[st..i].iter().collect()));
        } else if c == '-' && b.get(i + 1) == Some(&'-') {
            while i < b.len() && b[i] != '\n' {
                i += 1;
            }
            out.push(Tok::Ws(" ".into()));
        } else if c == '\'' {
            let mut v = String::new();
            i += 1;
            while i < b.len() {
                if b[i] == '\'' {
                    if b.get(i + 1) == Some(&'\'') {
                        v.push('\'');
                        i += 2;
                        continue;
                    }
                    break;
                }
                v.push(b[i]);
                i += 1;
            }
            i += 1;
            out.push(Tok::Str(v));
        } else if c == '"' || c == '`' || c == '[' {
            let close = if c == '[' { ']' } else { c };
            let mut v = String::new();
            i += 1;
            while i < b.len() {
                if b[i] == close {
                    if close != ']' && b.get(i + 1) == Some(&close) {
                        v.push(close);
                        i += 2;
                        continue;
                    }
                    break;
                }
                v.push(b[i]);
                i += 1;
            }
            i += 1;
            out.push(Tok::Ident(v));
        } else if c == '?' {
            i += 1;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            out.push(Tok::Param);
        } else if c.is_ascii_digit() || (c == '.' && b.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let st = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == '.') {
                if (b[i] == 'e' || b[i] == 'E') && matches!(b.get(i + 1), Some('+') | Some('-')) {
                    i += 1;
                }
                i += 1;
            }
            out.push(Tok::Num(b[st..i].iter().collect()));
        } else if c.is_alphanumeric() || c == '_' {
            let st = i;
            while i < b.len() && (b[i].is_alphanumeric() || b[i] == '_' || b[i] == '$') {
                i += 1;
            }
            out.push(Tok::Word(b[st..i].iter().collect()));
        } else {
            let two: String = b[i..(i + 2).min(b.len())].iter().collect();
            if ["<=", ">=", "<>", "!=", "||", "==", "<<", ">>"].contains(&two.as_str()) {
                out.push(Tok::Punct(two));
                i += 2;
            } else {
                out.push(Tok::Punct(c.to_string()));
                i += 1;
            }
        }
    }
    out
}

fn is_kw(t: &Tok, k: &str) -> bool {
    matches!(t, Tok::Word(w) if w.eq_ignore_ascii_case(k))
}

fn is_p(t: &Tok, p: &str) -> bool {
    matches!(t, Tok::Punct(x) if x == p)
}

/// The next non-space token at or after `i`.
fn next_nw(t: &[Tok], mut i: usize) -> Option<usize> {
    while i < t.len() {
        if !matches!(t[i], Tok::Ws(_)) {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn quote_ident(b: Backend, s: &str) -> String {
    match b {
        Backend::Postgres => format!("\"{}\"", s.replace('"', "\"\"")),
        _ => format!("`{}`", s.replace('`', "``")),
    }
}

fn quote_str(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

static CACHE: std::sync::LazyLock<Mutex<HashMap<(Backend, String), Translated>>> = std::sync::LazyLock::new(Default::default);

pub fn translate(b: Backend, sql: &str) -> Translated {
    if b == Backend::Sqlite {
        return Translated { sql: sql.to_string(), ddl: false, insert_into: None, explicit_id: false, after: vec![] };
    }
    let key = (b, sql.to_string());
    if let Some(t) = CACHE.lock().unwrap().get(&key) {
        return t.clone();
    }
    let t = translate_uncached(b, sql);
    let mut c = CACHE.lock().unwrap();
    if c.len() > 20_000 {
        c.clear();
    }
    c.insert(key, t.clone());
    t
}

/// SQLite storage-class tests on integer columns. On MySQL and PostgreSQL those columns are
/// BIGINT and hold only integers or NULL (the import turns SQLite's `''` cells into NULL), so:
/// - the Sequel Boolean read `CASE ... typeof(x) ... END` is `x <> 0` as 1/0, NULL kept;
/// - `CASE WHEN typeof(x) = 'integer' THEN x END` is `x`;
/// - `NULLIF(x, '')` is `x`.
static STORAGE_TESTS: std::sync::LazyLock<Vec<(regex::Regex, &'static str)>> = std::sync::LazyLock::new(|| {
    vec![
        (
            regex::Regex::new(
                r"\(CASE WHEN (\w+) IS NULL THEN NULL WHEN typeof\(\w+\) IN \('integer', 'real'\) THEN \(\w+ <> 0\)\s+WHEN lower\(CAST\(\w+ AS TEXT\)\) IN \('0', 'false', 'f', 'no', 'n'\) THEN 0 ELSE 1 END\)",
            )
            .unwrap(),
            "(CASE WHEN $1 IS NULL THEN NULL WHEN $1 <> 0 THEN 1 ELSE 0 END)",
        ),
        (regex::Regex::new(r"CASE WHEN typeof\((\w+)\) = 'integer' THEN \w+ END").unwrap(), "$1"),
        (regex::Regex::new(r"NULLIF\((\w+), ''\)").unwrap(), "$1"),
    ]
});

/// SQLite's Unix-time functions (only the acceptance checkers use them, through the SQL bridge):
/// `strftime('%s', x)` is the seconds as text, `unixepoch()` the current seconds.
static TIME_FUNCS: std::sync::LazyLock<[(regex::Regex, &'static str, &'static str); 2]> = std::sync::LazyLock::new(|| {
    [
        (
            regex::Regex::new(r"strftime\('%s',\s*([\w.]+)\)").unwrap(),
            "CAST(FLOOR(EXTRACT(EPOCH FROM CAST($1 AS TIMESTAMP))) AS TEXT)",
            "CAST(FLOOR(UNIX_TIMESTAMP($1)) AS CHAR)",
        ),
        (
            regex::Regex::new(r"unixepoch\(\)").unwrap(),
            "CAST(FLOOR(EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)) AS BIGINT)",
            "UNIX_TIMESTAMP()",
        ),
    ]
});

fn translate_uncached(b: Backend, sql: &str) -> Translated {
    let mut sql = std::borrow::Cow::Borrowed(sql);
    for (re, rep) in STORAGE_TESTS.iter() {
        if re.is_match(&sql) {
            sql = std::borrow::Cow::Owned(re.replace_all(&sql, *rep).into_owned());
        }
    }
    for (re, pg, my) in TIME_FUNCS.iter() {
        if re.is_match(&sql) {
            let rep = if b == Backend::Postgres { *pg } else { *my };
            sql = std::borrow::Cow::Owned(re.replace_all(&sql, rep).into_owned());
        }
    }
    let toks = tokenize(&sql);
    let first = next_nw(&toks, 0).map(|i| toks[i].clone());
    let second = first.as_ref().and_then(|_| next_nw(&toks, next_nw(&toks, 0).unwrap() + 1)).map(|i| toks[i].clone());
    let ddl = first.as_ref().is_some_and(|f| is_kw(f, "CREATE") || is_kw(f, "ALTER") || is_kw(f, "DROP"));
    if ddl {
        if second.as_ref().is_some_and(|s| is_kw(s, "TABLE")) && first.as_ref().is_some_and(|f| is_kw(f, "CREATE")) {
            return ddl_create_table(b, &toks);
        }
        if first.as_ref().is_some_and(|f| is_kw(f, "ALTER")) {
            return ddl_alter(b, &toks);
        }
        if b == Backend::MySql && toks.iter().any(|t| is_kw(t, "INDEX")) && first.as_ref().is_some_and(|f| is_kw(f, "CREATE")) {
            return Translated { sql: mysql_index(&toks), ddl: true, insert_into: None, explicit_id: false, after: vec![] };
        }
    }
    let mut insert_into = None;
    let mut explicit_id = false;
    if first.as_ref().is_some_and(|f| is_kw(f, "INSERT")) {
        let mut i = next_nw(&toks, 0).unwrap() + 1;
        while let Some(j) = next_nw(&toks, i) {
            if is_kw(&toks[j], "INTO") {
                if let Some(k) = next_nw(&toks, j + 1) {
                    insert_into = match &toks[k] {
                        Tok::Word(w) | Tok::Ident(w) => Some(w.clone()),
                        _ => None,
                    };
                    if let Some(l) = next_nw(&toks, k + 1).filter(|&l| is_p(&toks[l], "(")) {
                        explicit_id = toks[l + 1..]
                            .iter()
                            .take_while(|t| !is_p(t, ")"))
                            .any(|t| matches!(t, Tok::Word(w) | Tok::Ident(w) if w.eq_ignore_ascii_case("id")));
                    }
                }
                break;
            }
            i = j + 1;
        }
    }
    let toks = if first.as_ref().is_some_and(|f| is_kw(f, "SELECT")) { complete_order(toks) } else { toks };
    let out = rewrite(b, &toks);
    Translated { sql: out, ddl, insert_into, explicit_id, after: vec![] }
}

/// The main expression rewrite (not DDL).
fn rewrite(b: Backend, toks: &[Tok]) -> String {
    let mut out = String::new();
    let mut n = 0; // parameter number
    // ORDER BY state: depth of the ORDER BY clause and whether the current term has a direction.
    let mut order: Vec<i32> = Vec::new(); // stack of paren depths with an open ORDER BY
    let mut depth: i32 = 0;
    // CAST stack: paren depth of each open CAST(
    let mut casts: Vec<i32> = Vec::new();
    let mut i = 0;
    let param = |n: &mut usize| -> String {
        *n += 1;
        match b {
            Backend::Postgres => format!("${n}"),
            _ => "?".into(),
        }
    };
    let close_term = |out: &mut String, b: Backend| {
        // end of an ORDER BY term: add the NULL placement SQLite uses
        if b == Backend::Postgres {
            let trimmed = out.trim_end();
            let ws = out[trimmed.len()..].to_string();
            let mut s = trimmed.to_string();
            let up = s.to_ascii_uppercase();
            // the id column is never NULL
            let last = up.rsplit([' ', ',']).next().unwrap_or("");
            if last == "ID" || last.ends_with(".ID") || last == "\"ID\"" {
                *out = format!("{s}{ws}");
                return;
            }
            if up.ends_with(" DESC") {
                s.push_str(" NULLS LAST");
            } else {
                s.push_str(" NULLS FIRST");
            }
            s.push_str(&ws);
            *out = s;
        }
    };
    while i < toks.len() {
        let t = &toks[i];
        // ORDER BY term ends
        if let Some(&od) = order.last() {
            let ends = depth == od
                && (is_p(t, ",")
                    || is_kw(t, "LIMIT")
                    || is_kw(t, "OFFSET")
                    || (is_p(t, ";"))
                    || matches!(t, Tok::Word(w) if w.eq_ignore_ascii_case("UNION")));
            let closes = is_p(t, ")") && depth == od;
            if ends || closes {
                close_term(&mut out, b);
                if !is_p(t, ",") {
                    order.pop();
                }
            }
        }
        match t {
            Tok::Ws(w) => out.push_str(w),
            Tok::Param => out.push_str(&param(&mut n)),
            Tok::Str(s) => {
                // `AS 'alias'`
                let prev = out.trim_end();
                if prev.to_ascii_uppercase().ends_with(" AS") && b == Backend::Postgres {
                    out.push_str(&quote_ident(b, s));
                } else {
                    out.push_str(&quote_str(s));
                }
            }
            Tok::Ident(s) => out.push_str(&quote_ident(b, s)),
            Tok::Num(s) => out.push_str(s),
            Tok::Punct(p) => {
                if p == "(" {
                    depth += 1;
                } else if p == ")" {
                    if casts.last() == Some(&depth) {
                        casts.pop();
                        out.push(')');
                        if b == Backend::Postgres && out.ends_with("AS TEXT)") {
                            out.push_str(" COLLATE \"C\"");
                        }
                        depth -= 1;
                        i += 1;
                        continue;
                    }
                    depth -= 1;
                }
                if p == "==" {
                    out.push('=');
                } else {
                    out.push_str(p);
                }
            }
            Tok::Word(w) => {
                let up = w.to_ascii_uppercase();
                if up == "IS" {
                    // IS [NOT] ?
                    let j = next_nw(toks, i + 1);
                    let (not, k) = match j {
                        Some(j) if is_kw(&toks[j], "NOT") => (true, next_nw(toks, j + 1)),
                        _ => (false, j),
                    };
                    if let Some(k) = k {
                        if matches!(toks[k], Tok::Param) {
                            let p = param(&mut n);
                            match (b, not) {
                                (Backend::Postgres, false) => out.push_str(&format!("IS NOT DISTINCT FROM {p}")),
                                (Backend::Postgres, true) => out.push_str(&format!("IS DISTINCT FROM {p}")),
                                (_, false) => out.push_str(&format!("<=> {p}")),
                                (_, true) => out.push_str(&format!("<=> {p} IS FALSE")),
                            }
                            i = k + 1;
                            continue;
                        }
                    }
                    out.push_str(w);
                } else if up == "CAST" && next_nw(toks, i + 1).is_some_and(|j| is_p(&toks[j], "(")) {
                    out.push_str(w);
                    let j = next_nw(toks, i + 1).unwrap();
                    out.push('(');
                    depth += 1;
                    casts.push(depth);
                    i = j + 1;
                    continue;
                } else if up == "AS" && casts.last() == Some(&depth) {
                    // the type of a CAST
                    let j = next_nw(toks, i + 1).unwrap();
                    let ty = match &toks[j] {
                        Tok::Word(t) => t.to_ascii_uppercase(),
                        _ => String::new(),
                    };
                    let mut k = j + 1;
                    // skip a length: varchar(255)
                    if let Some(p) = next_nw(toks, k) {
                        if is_p(&toks[p], "(") {
                            let mut q = p + 1;
                            while q < toks.len() && !is_p(&toks[q], ")") {
                                q += 1;
                            }
                            k = q + 1;
                        }
                    }
                    let mapped = match (b, ty.as_str()) {
                        (Backend::Postgres, "TEXT" | "VARCHAR" | "STRING" | "CHAR") => "TEXT",
                        (Backend::Postgres, "BLOB") => "BYTEA",
                        (Backend::Postgres, "INTEGER" | "INT" | "BIGINT") => "BIGINT",
                        (Backend::Postgres, "REAL" | "FLOAT" | "DOUBLE") => "DOUBLE PRECISION",
                        (Backend::MySql, "TEXT" | "VARCHAR" | "STRING" | "CHAR") => "CHAR",
                        (Backend::MySql, "BLOB") => "BINARY",
                        (Backend::MySql, "INTEGER" | "INT" | "BIGINT") => "SIGNED",
                        (Backend::MySql, "REAL" | "FLOAT" | "DOUBLE") => "DOUBLE",
                        _ => "",
                    };
                    if mapped.is_empty() {
                        out.push_str(w);
                        i += 1;
                        continue;
                    }
                    if b == Backend::Postgres && mapped == "BYTEA" {
                        // text -> bytes: PostgreSQL has no cast from text to bytea that keeps the bytes
                        // (CAST of a text runs the escape parser); rewrite `CAST(x AS BLOB)` as
                        // `convert_to(CAST(x AS TEXT), 'UTF8')`. The `CAST(` is already out.
                        let start = out.rfind("CAST(").or_else(|| out.rfind("cast(")).unwrap();
                        let inner = out[start + 5..].to_string();
                        out.truncate(start);
                        out.push_str(&format!("convert_to(CAST({} AS TEXT), 'UTF8'", inner.trim_end()));
                        // the closing paren closes convert_to
                        casts.pop();
                        i = k;
                        continue;
                    }
                    out.push_str("AS ");
                    out.push_str(mapped);
                    i = k;
                    continue;
                } else if up == "ORDER" && next_nw(toks, i + 1).is_some_and(|j| is_kw(&toks[j], "BY")) {
                    let j = next_nw(toks, i + 1).unwrap();
                    out.push_str(w);
                    out.push(' ');
                    if let Tok::Word(by) = &toks[j] {
                        out.push_str(by);
                    }
                    order.push(depth);
                    i = j + 1;
                    continue;
                } else if up == "IN"
                    && next_nw(toks, i + 1).is_some_and(|j| is_p(&toks[j], "(") && next_nw(toks, j + 1).is_some_and(|k| is_p(&toks[k], ")")))
                {
                    // SQLite's empty list: `x IN ()` is false, `x NOT IN ()` true.
                    let k = next_nw(toks, next_nw(toks, i + 1).unwrap() + 1).unwrap();
                    let trimmed = out.trim_end();
                    let negated = trimmed.to_ascii_uppercase().ends_with("NOT");
                    if negated {
                        out.truncate(trimmed.len() - 3);
                    }
                    match (b, negated) {
                        (Backend::Postgres, false) => out.push_str("= ANY ('{}')"),
                        (Backend::Postgres, true) => out.push_str("<> ALL ('{}')"),
                        (_, false) => out.push_str("IN (SELECT NULL FROM DUAL WHERE 1 = 0)"),
                        (_, true) => out.push_str("NOT IN (SELECT NULL FROM DUAL WHERE 1 = 0)"),
                    }
                    i = k + 1;
                    continue;
                } else if up == "ROWID" || up == "_ROWID_" {
                    out.push_str("id");
                } else if up == "GLOB" && b == Backend::Postgres {
                    out.push_str("SIMILAR TO");
                } else if b == Backend::MySql && (up == "CONDITION" || up == "LOOP") {
                    // columns of the schema (feats.condition, achievements.loop) that MySQL reserves
                    out.push_str(&quote_ident(b, w));
                } else {
                    out.push_str(w);
                }
            }
        }
        i += 1;
    }
    if !order.is_empty() {
        close_term(&mut out, b);
    }
    out
}

const CLAUSES: [&str; 9] = ["FROM", "WHERE", "GROUP", "HAVING", "ORDER", "LIMIT", "OFFSET", "UNION", "WINDOW"];

/// SQLite returns rows in the order it reads them: a table, or an index lookup on equal keys, in
/// rowid order, and its sorter keeps that order among equal sort keys (the plans of all queries
/// here, without ANALYZE statistics, are such reads). MySQL and PostgreSQL promise no order, so
/// a single-table SELECT gets SQLite's order spelled out: `ORDER BY id` when it has none, `, id`
/// after its sort keys, and the GROUP BY keys for grouped rows (SQLite groups with a sorter, so
/// groups come in key order). Joins and aggregates without GROUP BY are left alone.
fn complete_order(toks: Vec<Tok>) -> Vec<Tok> {
    // top-level clause positions
    let mut depth = 0;
    let mut at: HashMap<&'static str, usize> = HashMap::new();
    let mut select_aggregate = false;
    let mut from_pos = None;
    for (i, t) in toks.iter().enumerate() {
        if is_p(t, "(") {
            depth += 1;
        } else if is_p(t, ")") {
            depth -= 1;
        } else if depth == 0 {
            if let Tok::Word(w) = t {
                let up = w.to_ascii_uppercase();
                if let Some(c) = CLAUSES.iter().find(|c| **c == up) {
                    at.entry(c).or_insert(i);
                    if *c == "FROM" && from_pos.is_none() {
                        from_pos = Some(i);
                    }
                } else if up == "DISTINCT" || up == "JOIN" {
                    return toks;
                } else if from_pos.is_none()
                    && ["COUNT", "SUM", "MIN", "MAX", "AVG", "TOTAL", "GROUP_CONCAT"].contains(&up.as_str())
                    && next_nw(&toks, i + 1).is_some_and(|j| is_p(&toks[j], "("))
                {
                    select_aggregate = true;
                }
            } else if is_p(t, ";") {
                at.entry("END").or_insert(i);
            }
        }
    }
    if at.contains_key("UNION") || at.contains_key("WINDOW") {
        return toks;
    }
    let Some(from) = from_pos else { return toks };
    let end = *at.get("END").unwrap_or(&toks.len());
    let from_end = ["WHERE", "GROUP", "HAVING", "ORDER", "LIMIT", "OFFSET"].iter().filter_map(|c| at.get(c)).copied().min().unwrap_or(end);
    let from_toks: Vec<&Tok> = toks[from + 1..from_end].iter().filter(|t| !matches!(t, Tok::Ws(_))).collect();
    if from_toks.iter().any(|t| is_p(t, ",") || is_p(t, "(")) {
        return toks;
    }
    let (table, alias) = match from_toks.as_slice() {
        [Tok::Word(t) | Tok::Ident(t)] => (t.clone(), None),
        [Tok::Word(t) | Tok::Ident(t), Tok::Word(a) | Tok::Ident(a)] => (t.clone(), Some(a.clone())),
        [Tok::Word(t) | Tok::Ident(t), Tok::Word(k), Tok::Word(a) | Tok::Ident(a)] if k.eq_ignore_ascii_case("AS") => (t.clone(), Some(a.clone())),
        _ => return toks,
    };
    let group = at.get("GROUP").copied();
    if select_aggregate && group.is_none() {
        return toks;
    }
    let has_id = SCHEMA_DECLS.contains_key(&(table.clone(), "id".to_string()));
    let id_ref = match &alias {
        Some(a) => format!("{a}.id"),
        None => "id".to_string(),
    };
    // the tie-break terms
    let extra: Vec<Tok> = match group {
        Some(g) => {
            // GROUP BY keys: from after BY to the next clause
            let by = next_nw(&toks, g + 1).unwrap_or(g);
            let stop = ["HAVING", "ORDER", "LIMIT", "OFFSET"].iter().filter_map(|c| at.get(c)).copied().filter(|&p| p > by).min().unwrap_or(end);
            let mut v = toks[by + 1..stop].to_vec();
            while matches!(v.first(), Some(Tok::Ws(_))) {
                v.remove(0);
            }
            while matches!(v.last(), Some(Tok::Ws(_))) {
                v.pop();
            }
            v
        }
        None if has_id => tokenize(&id_ref),
        None => return toks,
    };
    let limit = ["LIMIT", "OFFSET"].iter().filter_map(|c| at.get(c)).copied().min().unwrap_or(end);
    let mut out = toks[..limit].to_vec();
    // trailing spaces before LIMIT stay after the insertion
    let mut tail_ws = Vec::new();
    while matches!(out.last(), Some(Tok::Ws(_))) {
        tail_ws.insert(0, out.pop().unwrap());
    }
    match at.get("ORDER") {
        Some(&o) => {
            // already ordered by id: SQLite's order is fully given
            let terms: Vec<String> = split_top(&toks[next_nw(&toks, o + 1).unwrap_or(o) + 1..limit])
                .iter()
                .map(|t| detok(t).trim().to_ascii_lowercase().replace('`', ""))
                .collect();
            if group.is_none() && terms.iter().any(|t| t == "id" || t == "id asc" || *t == id_ref.to_ascii_lowercase()) {
                return toks;
            }
            out.push(Tok::Punct(",".into()));
            out.push(Tok::Ws(" ".into()));
            out.extend(extra.into_iter().map(|t| if matches!(t, Tok::Ws(_)) { Tok::Ws(" ".into()) } else { t }));
        }
        None => {
            out.push(Tok::Ws(" ".into()));
            out.extend(tokenize("ORDER BY "));
            out.extend(extra.into_iter().map(|t| if matches!(t, Tok::Ws(_)) { Tok::Ws(" ".into()) } else { t }));
        }
    }
    if tail_ws.is_empty() && limit < toks.len() {
        tail_ws.push(Tok::Ws(" ".into()));
    }
    out.extend(tail_ws);
    out.extend_from_slice(&toks[limit..]);
    out
}

/// The SQLite declared type of a column definition (`varchar(255)`, `integer`, `Boolean`, ...),
/// mapped for the backend.
fn map_type(b: Backend, decl: &str, unique: bool, pk: bool) -> String {
    let base = decl.split('(').next().unwrap_or("").trim().to_ascii_lowercase();
    let text = match b {
        Backend::Postgres => "TEXT COLLATE \"C\"".to_string(),
        _ => {
            if unique || pk {
                "VARCHAR(768)".to_string()
            } else {
                "LONGTEXT".to_string()
            }
        }
    };
    match base.as_str() {
        "integer" | "int" | "bigint" | "smallint" | "mediumint" | "tinyint" | "bignum" | "boolean" | "bool" | "bit" | "numeric" => {
            "BIGINT".to_string()
        }
        "float" | "double" | "real" | "double precision" | "decimal" => match b {
            Backend::Postgres => "DOUBLE PRECISION".into(),
            _ => "DOUBLE".into(),
        },
        "blob" | "bytea" => match b {
            Backend::Postgres => "BYTEA".into(),
            _ => "LONGBLOB".into(),
        },
        _ => text,
    }
}

/// One column definition `name decl constraints...` as tokens.
fn column_def(b: Backend, table: &str, col: &[Tok], after: &mut Vec<String>) -> String {
    let idx: Vec<usize> = (0..col.len()).filter(|&i| !matches!(col[i], Tok::Ws(_))).collect();
    if idx.is_empty() {
        return String::new();
    }
    let name = match &col[idx[0]] {
        Tok::Word(w) | Tok::Ident(w) => w.clone(),
        _ => return rewrite(b, col),
    };
    // a table constraint (PRIMARY KEY (...), UNIQUE (...))
    if ["PRIMARY", "UNIQUE", "CONSTRAINT", "FOREIGN", "CHECK"].contains(&name.to_ascii_uppercase().as_str()) && matches!(col[idx[0]], Tok::Word(_)) {
        return rewrite(b, col);
    }
    // the declared type: words (and a parenthesised length) up to a constraint keyword
    let mut decl = String::new();
    let mut k = 1;
    while k < idx.len() {
        let t = &col[idx[k]];
        match t {
            Tok::Word(w)
                if !["NOT", "NULL", "PRIMARY", "UNIQUE", "DEFAULT", "CHECK", "REFERENCES", "COLLATE", "CONSTRAINT", "AUTOINCREMENT"]
                    .contains(&w.to_ascii_uppercase().as_str()) =>
            {
                if !decl.is_empty() {
                    decl.push(' ');
                }
                decl.push_str(w);
                k += 1;
            }
            Tok::Punct(p) if p == "(" && !decl.is_empty() => {
                decl.push('(');
                k += 1;
                while k < idx.len() && !is_p(&col[idx[k]], ")") {
                    if let Tok::Num(n) = &col[idx[k]] {
                        decl.push_str(n);
                    } else if is_p(&col[idx[k]], ",") {
                        decl.push(',');
                    }
                    k += 1;
                }
                decl.push(')');
                k += 1;
            }
            _ => break,
        }
    }
    let rest: Vec<Tok> = if k < idx.len() { col[idx[k]..].to_vec() } else { vec![] };
    let up: Vec<String> = rest.iter().filter_map(|t| if let Tok::Word(w) = t { Some(w.to_ascii_uppercase()) } else { None }).collect();
    let pk = up.contains(&"PRIMARY".to_string());
    let autoinc = up.contains(&"AUTOINCREMENT".to_string());
    let unique = up.contains(&"UNIQUE".to_string());
    let qname = quote_ident(b, &name);
    if pk && autoinc {
        let comment = match b {
            Backend::MySql => format!(" COMMENT {}", quote_str(&decl)),
            _ => {
                after.push(format!("COMMENT ON COLUMN {}.{} IS {}", quote_ident(b, table), qname, quote_str(&decl)));
                String::new()
            }
        };
        return match b {
            Backend::Postgres => format!("{qname} BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"),
            _ => format!("{qname} BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY{comment}"),
        };
    }
    let ty = map_type(b, &decl, unique, pk);
    // constraints: DEFAULT (x) etc. go through the expression rewrite
    let mut cons = rewrite(b, &rest);
    if b == Backend::MySql {
        // MySQL: a TEXT/BLOB column can only have an expression default `DEFAULT (x)` (as SQLite writes them).
        cons = cons.replace("AUTOINCREMENT", "AUTO_INCREMENT");
    }
    let comment = match b {
        Backend::MySql => format!(" COMMENT {}", quote_str(&decl)),
        _ => {
            after.push(format!("COMMENT ON COLUMN {}.{} IS {}", quote_ident(b, table), qname, quote_str(&decl)));
            String::new()
        }
    };
    format!("{qname} {ty} {}{comment}", cons.trim()).trim_end().to_string()
}

/// Split the tokens of a parenthesised list at top-level commas.
fn split_top(t: &[Tok]) -> Vec<Vec<Tok>> {
    let mut out = vec![Vec::new()];
    let mut d = 0;
    for x in t {
        if is_p(x, "(") {
            d += 1;
        } else if is_p(x, ")") {
            d -= 1;
        }
        if d == 0 && is_p(x, ",") {
            out.push(Vec::new());
        } else {
            out.last_mut().unwrap().push(x.clone());
        }
    }
    out
}

fn ddl_create_table(b: Backend, toks: &[Tok]) -> Translated {
    let open = toks.iter().position(|t| is_p(t, "(")).unwrap_or(toks.len());
    let close = toks.iter().rposition(|t| is_p(t, ")")).unwrap_or(toks.len());
    // CREATE TABLE [IF NOT EXISTS] name
    let head: Vec<Tok> = toks[..open].to_vec();
    let table = head
        .iter()
        .rev()
        .find_map(|t| match t {
            Tok::Word(w) | Tok::Ident(w) if !["TABLE", "EXISTS"].contains(&w.to_ascii_uppercase().as_str()) => Some(w.clone()),
            _ => None,
        })
        .unwrap_or_default();
    let mut after = Vec::new();
    if open >= close {
        return Translated { sql: rewrite(b, toks), ddl: true, insert_into: None, explicit_id: false, after };
    }
    let cols: Vec<String> = split_top(&toks[open + 1..close]).iter().map(|c| column_def(b, &table, c, &mut after)).collect();
    let mut sql = format!("{}({})", rewrite(b, &head), cols.join(", "));
    if b == Backend::MySql {
        sql.push_str(" ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin");
    }
    Translated { sql, ddl: true, insert_into: None, explicit_id: false, after }
}

fn ddl_alter(b: Backend, toks: &[Tok]) -> Translated {
    // ALTER TABLE t ADD [COLUMN] def
    let nw: Vec<usize> = (0..toks.len()).filter(|&i| !matches!(toks[i], Tok::Ws(_))).collect();
    let mut after = Vec::new();
    if nw.len() > 4 && is_kw(&toks[nw[3]], "ADD") {
        let table = match &toks[nw[2]] {
            Tok::Word(w) | Tok::Ident(w) => w.clone(),
            _ => String::new(),
        };
        let start = if is_kw(&toks[nw[4]], "COLUMN") { nw[5] } else { nw[4] };
        let def = column_def(b, &table, &toks[start..], &mut after);
        return Translated {
            sql: format!("ALTER TABLE {} ADD COLUMN {def}", quote_ident(b, &table)),
            ddl: true,
            insert_into: None,
            explicit_id: false,
            after,
        };
    }
    Translated { sql: rewrite(b, toks), ddl: true, insert_into: None, explicit_id: false, after }
}

/// `table.column` -> SQLite declared type, from the original schema and the model migrations.
static SCHEMA_DECLS: std::sync::LazyLock<HashMap<(String, String), String>> = std::sync::LazyLock::new(|| {
    let mut m = HashMap::new();
    let mut sqls: Vec<String> = include_str!("../../../../fixtures/schema.sql").split(';').map(str::to_string).collect();
    let mig: serde_json::Value = serde_json::from_str(include_str!("../../../../protocol/model_migrations.json")).unwrap();
    for e in mig.as_array().unwrap() {
        for c in e["create"].as_array().into_iter().flatten() {
            sqls.push(c.as_str().unwrap().to_string());
        }
        for a in e["add"].as_array().into_iter().flatten() {
            for c in a["sql"].as_array().into_iter().flatten() {
                sqls.push(c.as_str().unwrap().to_string());
            }
        }
    }
    let table = regex::Regex::new(r"(?:CREATE TABLE|ALTER TABLE) `(\w+)`").unwrap();
    let col = regex::Regex::new(r"`(\w+)` (\w+(?:\(\d+\))?)").unwrap();
    for s in sqls {
        let Some(t) = table.captures(&s) else { continue };
        let t = t[1].to_string();
        for c in col.captures_iter(&s) {
            if c[1] != *t {
                m.insert((t.clone(), c[1].to_string()), c[2].to_string());
            }
        }
    }
    m
});

fn is_text_decl(d: &str) -> bool {
    let base = d.split('(').next().unwrap_or("").to_ascii_lowercase();
    !matches!(
        base.as_str(),
        "integer" | "int" | "bigint" | "smallint" | "mediumint" | "tinyint" | "bignum" | "boolean" | "bool" | "bit" | "numeric" | "float" | "double"
            | "real" | "decimal"
    )
}

/// MySQL `CREATE INDEX` on a text column (LONGTEXT) needs a prefix length; it changes nothing for
/// lookups (a unique text column is VARCHAR(768) and needs none).
fn mysql_index(toks: &[Tok]) -> String {
    let on = toks.iter().position(|t| is_kw(t, "ON")).unwrap_or(0);
    let table = toks[on..].iter().find_map(|t| match t {
        Tok::Word(w) | Tok::Ident(w) if !w.eq_ignore_ascii_case("ON") => Some(w.clone()),
        _ => None,
    });
    let open = toks.iter().rposition(|t| is_p(t, "(")).unwrap_or(toks.len());
    let mut out = rewrite(Backend::MySql, &toks[..open + 1]);
    let close = toks.iter().rposition(|t| is_p(t, ")")).unwrap_or(toks.len());
    let cols: Vec<String> = split_top(&toks[open + 1..close])
        .iter()
        .map(|c| {
            let name = c.iter().find_map(|t| match t {
                Tok::Word(w) | Tok::Ident(w) => Some(w.clone()),
                _ => None,
            });
            let text = match (&table, &name) {
                (Some(t), Some(n)) => SCHEMA_DECLS.get(&(t.clone(), n.clone())).is_some_and(|d| is_text_decl(d)),
                _ => false,
            };
            let unique = match (&table, &name) {
                (Some(t), Some(n)) => UNIQUE_COLS.contains(&(t.clone(), n.clone())),
                _ => false,
            };
            let r = rewrite(Backend::MySql, c);
            if text && !unique {
                format!("{}(191)", r.trim())
            } else {
                r
            }
        })
        .collect();
    out.push_str(&cols.join(", "));
    out.push(')');
    out
}

/// Columns declared UNIQUE in the original schema (VARCHAR(768) on MySQL).
static UNIQUE_COLS: std::sync::LazyLock<std::collections::HashSet<(String, String)>> = std::sync::LazyLock::new(|| {
    let text = include_str!("../../../../fixtures/schema.sql");
    let table = regex::Regex::new(r"CREATE TABLE `(\w+)`").unwrap();
    let col = regex::Regex::new(r"`(\w+)` [\w()]+ UNIQUE").unwrap();
    let mut out = std::collections::HashSet::new();
    for s in text.split(';') {
        let Some(t) = table.captures(s) else { continue };
        for c in col.captures_iter(s) {
            out.insert((t[1].to_string(), c[1].to_string()));
        }
    }
    out
});

/// The SQLite declared type of `table.column` in the original schema.
pub fn schema_decl(table: &str, column: &str) -> Option<&'static str> {
    SCHEMA_DECLS.get(&(table.to_string(), column.to_string())).map(String::as_str)
}

/// `;`-separated statements (outside quotes and BEGIN ... END trigger bodies).
pub fn split_statements(sql: &str) -> Vec<String> {
    let toks = tokenize(sql);
    let mut out = Vec::new();
    let mut cur: Vec<Tok> = Vec::new();
    let mut in_body = 0;
    for t in toks {
        if is_kw(&t, "BEGIN") && cur.iter().any(|x| is_kw(x, "TRIGGER")) {
            in_body += 1;
        }
        if is_kw(&t, "END") && in_body > 0 {
            in_body -= 1;
        }
        if is_p(&t, ";") && in_body == 0 {
            let s = detok(&cur);
            if !s.trim().is_empty() {
                out.push(s);
            }
            cur.clear();
        } else {
            cur.push(t);
        }
    }
    let s = detok(&cur);
    if !s.trim().is_empty() {
        out.push(s);
    }
    out
}

/// Tokens back to SQLite text.
fn detok(t: &[Tok]) -> String {
    t.iter()
        .map(|x| match x {
            Tok::Ws(w) | Tok::Word(w) | Tok::Num(w) | Tok::Punct(w) => w.clone(),
            Tok::Str(s) => quote_str(s),
            Tok::Ident(s) => format!("`{}`", s.replace('`', "``")),
            Tok::Param => "?".into(),
        })
        .collect()
}

#[cfg(test)]
mod t {
    use super::*;

    #[test]
    fn params_and_is() {
        let t = translate(Backend::Postgres, "SELECT id FROM t WHERE a IS ? AND b = ? AND c IS NOT ? AND d IS NULL");
        assert_eq!(t.sql, "SELECT id FROM t WHERE a IS NOT DISTINCT FROM $1 AND b = $2 AND c IS DISTINCT FROM $3 AND d IS NULL");
        let t = translate(Backend::MySql, "SELECT id FROM t WHERE a IS ? AND c IS NOT ?");
        assert_eq!(t.sql, "SELECT id FROM t WHERE a <=> ? AND c <=> ? IS FALSE");
    }

    #[test]
    fn order_nulls() {
        let t = translate(Backend::Postgres, "SELECT id FROM t WHERE x = ? ORDER BY point DESC, id LIMIT 3");
        assert_eq!(t.sql, "SELECT id FROM t WHERE x = $1 ORDER BY point DESC NULLS LAST, id LIMIT 3");
        let t = translate(Backend::Postgres, "SELECT id FROM t ORDER BY `order`");
        assert_eq!(t.sql, "SELECT id FROM t ORDER BY \"order\" NULLS FIRST");
        let t = translate(Backend::Postgres, "SELECT id FROM t WHERE a IN (SELECT b FROM u ORDER BY c) ORDER BY d");
        assert_eq!(t.sql, "SELECT id FROM t WHERE a IN (SELECT b FROM u ORDER BY c NULLS FIRST) ORDER BY d NULLS FIRST");
    }

    #[test]
    fn casts() {
        let t = translate(Backend::Postgres, "SELECT id FROM t WHERE CAST(level AS varchar(255)) <= ? AND name = CAST(? AS TEXT)");
        assert_eq!(t.sql, "SELECT id FROM t WHERE CAST(level AS TEXT) COLLATE \"C\" <= $1 AND name = CAST($2 AS TEXT) COLLATE \"C\"");
        let t = translate(Backend::MySql, "SELECT CAST(caption AS BLOB), CAST(x AS INTEGER) FROM feats");
        assert_eq!(t.sql, "SELECT CAST(caption AS BINARY), CAST(x AS SIGNED) FROM feats ORDER BY id");
        let t = translate(Backend::Postgres, "SELECT CAST(caption AS BLOB) FROM feats");
        assert_eq!(t.sql, "SELECT convert_to(CAST(caption AS TEXT), 'UTF8') FROM feats ORDER BY id");
    }

    #[test]
    fn ddl() {
        let t = translate(Backend::Postgres, "CREATE TABLE `players` (`id` integer NOT NULL PRIMARY KEY AUTOINCREMENT, `name` varchar(255) UNIQUE, `role` integer DEFAULT (0), `x` float, `at` datetime)");
        assert_eq!(
            t.sql,
            "CREATE TABLE \"players\" (\"id\" BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, \"name\" TEXT COLLATE \"C\" UNIQUE, \"role\" BIGINT DEFAULT (0), \"x\" DOUBLE PRECISION, \"at\" TEXT COLLATE \"C\")"
        );
        assert_eq!(t.after.len(), 5);
        let t = translate(Backend::MySql, "ALTER TABLE `channels` ADD COLUMN `count` integer DEFAULT (0)");
        assert_eq!(t.sql, "ALTER TABLE `channels` ADD COLUMN `count` BIGINT DEFAULT (0) COMMENT 'integer'");
    }

    #[test]
    fn spelled_out_order() {
        let t = |q: &str| translate(Backend::MySql, q).sql;
        assert_eq!(t("SELECT id FROM avatars WHERE player_id = ?"), "SELECT id FROM avatars WHERE player_id = ? ORDER BY id");
        assert_eq!(t("SELECT a FROM avatars WHERE x = ? ORDER BY point DESC LIMIT 3"), "SELECT a FROM avatars WHERE x = ? ORDER BY point DESC, id LIMIT 3");
        assert_eq!(t("SELECT ci.position FROM card_inventories ci WHERE ci.chara_card_deck_id = ?"), "SELECT ci.position FROM card_inventories ci WHERE ci.chara_card_deck_id = ? ORDER BY ci.id");
        assert_eq!(t("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1"), "SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1");
        assert_eq!(t("SELECT COUNT(*) FROM avatars WHERE name = ?"), "SELECT COUNT(*) FROM avatars WHERE name = ?");
        assert_eq!(
            t("SELECT atk_charactor, sum(damage) AS sum_damage FROM profound_logs WHERE profound_id = ? GROUP BY atk_charactor ORDER BY sum_damage DESC LIMIT ?"),
            "SELECT atk_charactor, sum(damage) AS sum_damage FROM profound_logs WHERE profound_id = ? GROUP BY atk_charactor ORDER BY sum_damage DESC, atk_charactor LIMIT ?"
        );
        assert_eq!(
            translate(Backend::Postgres, "SELECT * FROM profound_inventories WHERE profound_id IS ? ORDER BY score DESC").sql,
            "SELECT * FROM profound_inventories WHERE profound_id IS NOT DISTINCT FROM $1 ORDER BY score DESC NULLS LAST, id"
        );
    }

    #[test]
    fn mysql_index_prefix() {
        let t = translate(Backend::MySql, "CREATE INDEX `players_name_index` ON `players` (`name`)");
        assert_eq!(t.sql, "CREATE INDEX `players_name_index` ON `players` (`name`)");
        let t = translate(Backend::MySql, "CREATE INDEX `avatars_name_index` ON `avatars` (`name`)");
        assert_eq!(t.sql, "CREATE INDEX `avatars_name_index` ON `avatars` (`name`(191))");
        let t = translate(Backend::MySql, "CREATE INDEX `x` ON `avatars` (`player_id`)");
        assert_eq!(t.sql, "CREATE INDEX `x` ON `avatars` (`player_id`)");
    }

    #[test]
    fn empty_in() {
        assert_eq!(translate(Backend::Postgres, "SELECT 1 FROM t WHERE a IN () AND b NOT IN ()").sql, "SELECT 1 FROM t WHERE a = ANY ('{}') AND b <> ALL ('{}')");
        assert_eq!(translate(Backend::MySql, "SELECT 1 FROM t WHERE a IN ()").sql, "SELECT 1 FROM t WHERE a IN (SELECT NULL FROM DUAL WHERE 1 = 0)");
    }

    #[test]
    fn storage_tests() {
        let q = format!("SELECT id, {} FROM t", "(CASE WHEN found IS NULL THEN NULL WHEN typeof(found) IN ('integer', 'real') THEN (found <> 0) \
             WHEN lower(CAST(found AS TEXT)) IN ('0', 'false', 'f', 'no', 'n') THEN 0 ELSE 1 END) AS found");
        assert_eq!(translate(Backend::MySql, &q).sql, "SELECT id, (CASE WHEN found IS NULL THEN NULL WHEN found <> 0 THEN 1 ELSE 0 END) AS found FROM t");
        let q = "SELECT id, CASE WHEN typeof(feat_no) = 'integer' THEN feat_no END, NULLIF(parent_id, '') FROM feats";
        assert_eq!(translate(Backend::Postgres, q).sql, "SELECT id, feat_no, parent_id FROM feats ORDER BY id");
    }

    #[test]
    fn insert_table() {
        let t = translate(Backend::Postgres, "INSERT INTO players (name) VALUES (CAST(? AS TEXT))");
        assert_eq!(t.insert_into.as_deref(), Some("players"));
    }
}
