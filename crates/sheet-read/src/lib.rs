//! A test sheet (`*.sheet.lua` of testing.nvim) read as data, for the test case editor: what it returns, and each of
//! its steps with the place in the file, whether it is written as a literal and, if so, its values. Nothing is run.
//!
//! A sheet is data: `return { id = ..., steps = { { keys = "x" }, ... } }`. Most are literals throughout; some compute
//! a step or the whole list (a local helper, a loop, a call). Such a part is read as its text, marked not literal: the
//! editor shows it and opens the file at it, but cannot offer it as fields. The editor never writes a `.sheet.lua`
//! (its own format is `*.case.json`, `testing-case/1`); this is the reading side only.
//!
//! The reader knows the part of Lua a table literal is made of: strings (quoted with escapes, long brackets), numbers,
//! `true`/`false`/`nil`, tables with `name =`, `[key] =` and positional fields, and comments. String literals joined
//! with `..` (a long title over two lines) are one string. Anything else in a value (a name, a call, another operator)
//! makes that value an expression: its text up to the next separator of the table.

use std::ops::Range;

/// A value of a field.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Str(String),
    Num(f64),
    Bool(bool),
    Nil,
    Table(Table),
    /// Not a literal: the text as written.
    Expr(String),
}

impl Value {
    /// Whether the value and everything in it is a literal.
    pub fn is_literal(&self) -> bool {
        match self {
            Value::Expr(_) => false,
            Value::Table(t) => t.fields.iter().all(|f| f.value.is_literal()),
            _ => true,
        }
    }

    /// The string of a `Str`.
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s),
            _ => None,
        }
    }
}

/// The key of a field.
#[derive(Debug, Clone, PartialEq)]
pub enum Key {
    /// `name = value`
    Name(String),
    /// `["text"] = value`
    Str(String),
    /// `[expr] = value` that is no string
    Expr(String),
    /// A positional value: its index, from 1.
    Index(usize),
}

/// One field of a table, with the bytes of the whole field (key and value) in the file.
#[derive(Debug, Clone, PartialEq)]
pub struct Field {
    pub key: Key,
    pub value: Value,
    pub span: Range<usize>,
}

/// A table constructor.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Table {
    pub fields: Vec<Field>,
}

impl Table {
    /// The value of `name = ...` or `["name"] = ...`.
    pub fn get(&self, name: &str) -> Option<&Value> {
        self.fields.iter().find_map(|f| match &f.key {
            Key::Name(n) | Key::Str(n) if n == name => Some(&f.value),
            _ => None,
        })
    }
}

/// A step of the sheet.
#[derive(Debug, Clone, PartialEq)]
pub struct Step {
    /// Its bytes in the file (the table, or the expression that gives it).
    pub span: Range<usize>,
    /// Written as a literal table: its fields are data.
    pub literal: bool,
    /// The step as a table, also when a value in it is an expression (`literal` is false then).
    pub table: Option<Table>,
    /// The text of the step as written.
    pub text: String,
    /// The comment lines right above it (no blank line between), as written.
    pub comments: Vec<String>,
}

impl Step {
    /// The action of a literal step: its field that is one of `actions`.
    pub fn action<'a>(&self, actions: &[&'a str]) -> Option<&'a str> {
        let table = self.table.as_ref()?;
        actions.iter().copied().find(|a| table.get(a).is_some())
    }
}

/// The steps of a sheet.
#[derive(Debug, Clone, PartialEq)]
pub enum Steps {
    /// A table of steps: each one read.
    Listed(Vec<Step>),
    /// The list is computed (a call, a name): its text.
    Computed(String),
    /// The sheet has no `steps` (a manual sheet).
    None,
}

/// A sheet read from its file.
#[derive(Debug, Clone, PartialEq)]
pub struct Sheet {
    /// The table the file returns.
    pub table: Table,
    /// Its bytes in the file.
    pub span: Range<usize>,
    pub steps: Steps,
    /// Code before the `return` (local helpers): the steps that use it are not literals.
    pub has_code_before: bool,
    /// The whole table is computed (`return wrap({ ... })`, `return sheet`): `table` is empty, `steps` is the
    /// expression the file returns, shown as its text.
    pub computed: bool,
}

/// Why a file is not read as a sheet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub at: usize,
    pub message: String,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "byte {}: {}", self.at, self.message)
    }
}

impl std::error::Error for Error {}

/// Read a sheet: the table its last `return` gives, the steps in it.
pub fn read(text: &str) -> Result<Sheet, Error> {
    let tokens = lex(text)?;
    // the `return { ... }` that ends the file: the last `return` followed by a table that closes at the end
    let mut found = None;
    for (i, t) in tokens.iter().enumerate() {
        if t.kind == Tok::Name
            && &text[t.span.clone()] == "return"
            && tokens
                .get(i + 1)
                .is_some_and(|n| n.kind == Tok::Punct && &text[n.span.clone()] == "{")
        {
            let mut p = Parser {
                text,
                tokens: &tokens,
                pos: i + 1,
            };
            if let Ok(table) = p.table()
                && p.pos == tokens.len()
            {
                found = Some((
                    i,
                    table,
                    tokens[i + 1].span.start..tokens[p.pos - 1].span.end,
                ));
            }
        }
    }
    let Some((ret, table, span)) = found else {
        // no table literal ends the file: the last `return` gives the sheet by code (`return wrap({ ... })`,
        // `return sheet`); it is read as that expression, up to the end of the file
        let last = tokens
            .iter()
            .rposition(|t| t.kind == Tok::Name && &text[t.span.clone()] == "return");
        // (a `return {` that did not parse is a broken table, not code)
        if let Some(r) = last.filter(|r| {
            tokens
                .get(r + 1)
                .is_some_and(|n| !(n.kind == Tok::Punct && &text[n.span.clone()] == "{"))
        }) {
            let span = tokens[r + 1].span.start..tokens[tokens.len() - 1].span.end;
            return Ok(Sheet {
                table: Table::default(),
                steps: Steps::Computed(text[span.clone()].to_owned()),
                span,
                has_code_before: r > 0,
                computed: true,
            });
        }
        return Err(Error {
            at: 0,
            message: "no `return` that gives the sheet".to_owned(),
        });
    };
    let steps = match table
        .fields
        .iter()
        .find(|f| matches!(&f.key, Key::Name(n) | Key::Str(n) if n == "steps"))
    {
        None => Steps::None,
        Some(field) => match &field.value {
            Value::Table(list) => Steps::Listed(
                list.fields
                    .iter()
                    .filter(|f| matches!(f.key, Key::Index(_)))
                    .map(|f| step_of(text, f))
                    .collect(),
            ),
            other => Steps::Computed(match other {
                Value::Expr(s) => s.clone(),
                _ => text[field.span.clone()].to_owned(),
            }),
        },
    };
    Ok(Sheet {
        table,
        span,
        steps,
        has_code_before: ret > 0,
        computed: false,
    })
}

fn step_of(text: &str, field: &Field) -> Step {
    let span = value_span(text, field);
    let (literal, table) = match &field.value {
        Value::Table(t) => (field.value.is_literal(), Some(t.clone())),
        _ => (false, None),
    };
    Step {
        text: text[span.clone()].to_owned(),
        comments: comments_above(text, span.start),
        span,
        literal,
        table,
    }
}

/// The bytes of a positional field's value (its span is the value itself).
fn value_span(_text: &str, field: &Field) -> Range<usize> {
    field.span.clone()
}

/// The comment lines right above `at` (only whitespace before them on their line, no blank line in between).
fn comments_above(text: &str, at: usize) -> Vec<String> {
    let line_start = text[..at].rfind('\n').map_or(0, |i| i + 1);
    if !text[line_start..at].trim().is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut end = line_start;
    while end > 0 {
        let prev_start = text[..end - 1].rfind('\n').map_or(0, |i| i + 1);
        let line = text[prev_start..end - 1].trim();
        if !line.starts_with("--") || line.starts_with("--[[") {
            break;
        }
        out.push(line.to_owned());
        end = prev_start;
    }
    out.reverse();
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tok {
    Name,
    Str,
    Num,
    Punct,
}

#[derive(Debug, Clone)]
struct Token {
    kind: Tok,
    span: Range<usize>,
    /// A string's value.
    value: Option<String>,
}

fn err<T>(at: usize, message: &str) -> Result<T, Error> {
    Err(Error {
        at,
        message: message.to_owned(),
    })
}

/// The level of a long bracket at `at` (`[[` 0, `[==[` 2), if one opens there.
fn long_open(b: &[u8], at: usize) -> Option<usize> {
    if b.get(at) != Some(&b'[') {
        return None;
    }
    let mut i = at + 1;
    while b.get(i) == Some(&b'=') {
        i += 1;
    }
    (b.get(i) == Some(&b'[')).then_some(i - at - 1)
}

/// The end (after the closing bracket) of a long bracket of `level` whose body starts at `from`.
fn long_close(text: &str, from: usize, level: usize) -> Option<(usize, usize)> {
    let close = format!("]{}]", "=".repeat(level));
    text[from..]
        .find(&close)
        .map(|i| (from + i, from + i + close.len()))
}

fn lex(text: &str) -> Result<Vec<Token>, Error> {
    let b = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c.is_ascii_whitespace() {
            i += 1;
        } else if c == b'-' && b.get(i + 1) == Some(&b'-') {
            // a comment: long (`--[[ ]]`) or to the end of the line
            if let Some(level) = long_open(b, i + 2) {
                let body = i + 2 + level + 2;
                let Some((_, end)) = long_close(text, body, level) else {
                    return err(i, "a long comment is not closed");
                };
                i = end;
            } else {
                i = text[i..].find('\n').map_or(b.len(), |n| i + n);
            }
        } else if c == b'"' || c == b'\'' {
            let (value, end) = quoted(text, i)?;
            out.push(Token {
                kind: Tok::Str,
                span: i..end,
                value: Some(value),
            });
            i = end;
        } else if let Some(level) = long_open(b, i) {
            let mut body = i + level + 2;
            let Some((close, end)) = long_close(text, body, level) else {
                return err(i, "a long string is not closed");
            };
            // a line break right after the opening bracket is not part of the string
            if text[body..close].starts_with("\r\n") {
                body += 2;
            } else if text[body..close].starts_with('\n') {
                body += 1;
            }
            out.push(Token {
                kind: Tok::Str,
                span: i..end,
                value: Some(text[body..close].to_owned()),
            });
            i = end;
        } else if c.is_ascii_digit() || (c == b'.' && b.get(i + 1).is_some_and(u8::is_ascii_digit))
        {
            let start = i;
            let hex = c == b'0' && matches!(b.get(i + 1), Some(b'x' | b'X'));
            i += if hex { 2 } else { 1 };
            while i < b.len() {
                let d = b[i];
                let exp = if hex {
                    matches!(d, b'p' | b'P')
                } else {
                    matches!(d, b'e' | b'E')
                };
                if exp && matches!(b.get(i + 1), Some(b'+' | b'-')) {
                    i += 2;
                } else if d.is_ascii_alphanumeric() || d == b'.' {
                    i += 1;
                } else {
                    break;
                }
            }
            out.push(Token {
                kind: Tok::Num,
                span: start..i,
                value: None,
            });
        } else if c.is_ascii_alphabetic() || c == b'_' || c >= 0x80 {
            let start = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_' || b[i] >= 0x80) {
                i += 1;
            }
            out.push(Token {
                kind: Tok::Name,
                span: start..i,
                value: None,
            });
        } else {
            // the punctuation of Lua, longest first
            let three = ["...", "..", "==", "~=", "<=", ">=", "//", "::", "<<", ">>"];
            let len = if text[i..].starts_with("...") {
                3
            } else if three.iter().any(|p| text[i..].starts_with(p)) {
                2
            } else {
                1
            };
            out.push(Token {
                kind: Tok::Punct,
                span: i..i + len,
                value: None,
            });
            i += len;
        }
    }
    Ok(out)
}

/// A quoted string at `at`: its value and the end after the closing quote.
fn quoted(text: &str, at: usize) -> Result<(String, usize), Error> {
    let b = text.as_bytes();
    let q = b[at];
    let mut out: Vec<u8> = Vec::new();
    let mut i = at + 1;
    while i < b.len() {
        let c = b[i];
        if c == q {
            return Ok((String::from_utf8_lossy(&out).into_owned(), i + 1));
        }
        if c == b'\n' {
            return err(at, "a string runs into a line break");
        }
        if c != b'\\' {
            out.push(c);
            i += 1;
            continue;
        }
        let Some(&e) = b.get(i + 1) else {
            return err(i, "a string ends in an escape");
        };
        i += 2;
        match e {
            b'n' => out.push(b'\n'),
            b't' => out.push(b'\t'),
            b'r' => out.push(b'\r'),
            b'a' => out.push(7),
            b'b' => out.push(8),
            b'f' => out.push(12),
            b'v' => out.push(11),
            b'\\' | b'"' | b'\'' => out.push(e),
            b'\n' => out.push(b'\n'),
            b'z' => {
                while i < b.len() && b[i].is_ascii_whitespace() {
                    i += 1;
                }
            }
            b'x' => {
                let v = text
                    .get(i..i + 2)
                    .and_then(|h| u8::from_str_radix(h, 16).ok());
                let Some(v) = v else {
                    return err(i, "\\x takes two hex digits");
                };
                out.push(v);
                i += 2;
            }
            b'u' => {
                let close = text[i..].find('}').map(|n| i + n);
                let code = close
                    .and_then(|c| text.get(i + 1..c))
                    .and_then(|h| u32::from_str_radix(h, 16).ok())
                    .and_then(char::from_u32);
                let (Some(close), Some(ch)) = (close, code) else {
                    return err(i, "\\u{...} is no character");
                };
                let mut buf = [0u8; 4];
                out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
                i = close + 1;
            }
            d if d.is_ascii_digit() => {
                let mut n = u32::from(d - b'0');
                let mut k = 0;
                while k < 2 && b.get(i).is_some_and(u8::is_ascii_digit) {
                    n = n * 10 + u32::from(b[i] - b'0');
                    i += 1;
                    k += 1;
                }
                let Ok(v) = u8::try_from(n) else {
                    return err(i, "a decimal escape above 255");
                };
                out.push(v);
            }
            _ => return err(i - 1, "an unknown escape"),
        }
    }
    err(at, "a string is not closed")
}

fn number(raw: &str) -> Option<f64> {
    let lower = raw.to_ascii_lowercase();
    if let Some(hex) = lower.strip_prefix("0x") {
        if hex.contains(['.', 'p']) {
            return None;
        }
        return i64::from_str_radix(hex, 16).ok().map(|v| v as f64);
    }
    raw.parse::<f64>().ok()
}

struct Parser<'a> {
    text: &'a str,
    tokens: &'a [Token],
    pos: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn is(&self, s: &str) -> bool {
        self.peek()
            .is_some_and(|t| t.kind != Tok::Str && &self.text[t.span.clone()] == s)
    }

    fn at(&self) -> usize {
        self.peek().map_or(self.text.len(), |t| t.span.start)
    }

    fn expect(&mut self, s: &str) -> Result<usize, Error> {
        if self.is(s) {
            let end = self.tokens[self.pos].span.end;
            self.pos += 1;
            Ok(end)
        } else {
            err(self.at(), &format!("`{s}` expected"))
        }
    }

    /// `{ field, field; ... }`
    fn table(&mut self) -> Result<Table, Error> {
        self.expect("{")?;
        let mut fields = Vec::new();
        let mut index = 0;
        loop {
            if self.is("}") {
                self.pos += 1;
                return Ok(Table { fields });
            }
            let start = self.at();
            let key = if self.is("[") && !self.peek().is_some_and(|t| t.kind == Tok::Str) {
                self.pos += 1;
                let k = match self.value()? {
                    Value::Str(s) => Key::Str(s),
                    _ => Key::Expr(self.text[start + 1..self.at()].trim().to_owned()),
                };
                self.expect("]")?;
                self.expect("=")?;
                Some(k)
            } else if self.peek().is_some_and(|t| t.kind == Tok::Name)
                && self
                    .tokens
                    .get(self.pos + 1)
                    .is_some_and(|n| n.kind == Tok::Punct && &self.text[n.span.clone()] == "=")
            {
                let name = self.text[self.tokens[self.pos].span.clone()].to_owned();
                self.pos += 2;
                Some(Key::Name(name))
            } else {
                None
            };
            let value_start = self.at();
            let value = self.value()?;
            let end = self
                .tokens
                .get(self.pos.saturating_sub(1))
                .map_or(self.text.len(), |t| t.span.end);
            let key = key.unwrap_or_else(|| {
                index += 1;
                Key::Index(index)
            });
            // a positional field's span is its value; a named one's starts at its key
            let span = if matches!(key, Key::Index(_)) {
                value_start..end
            } else {
                start..end
            };
            fields.push(Field { key, value, span });
            if self.is(",") || self.is(";") {
                self.pos += 1;
            } else if !self.is("}") {
                return err(self.at(), "`,` or `}` expected");
            }
        }
    }

    /// A value: a literal, or an expression up to the next `,` `;` `}` (or `]` of a key) of this table.
    fn value(&mut self) -> Result<Value, Error> {
        let Some(t) = self.peek().cloned() else {
            return err(self.text.len(), "a value expected");
        };
        let start = t.span.start;
        let simple = match t.kind {
            Tok::Str => Some(Value::Str(t.value.clone().unwrap_or_default())),
            Tok::Num => number(&self.text[t.span.clone()]).map(Value::Num),
            Tok::Name => match &self.text[t.span.clone()] {
                "true" => Some(Value::Bool(true)),
                "false" => Some(Value::Bool(false)),
                "nil" => Some(Value::Nil),
                _ => None,
            },
            Tok::Punct => None,
        };
        if t.kind == Tok::Punct && &self.text[t.span.clone()] == "{" {
            let table = self.table()?;
            if self.ends_value() {
                return Ok(Value::Table(table));
            }
            return self.expression(start);
        }
        if let Some(v) = simple {
            let first = self.pos;
            self.pos += 1;
            let v = match v {
                Value::Str(s) => Value::Str(self.concatenated(s)),
                v => v,
            };
            if self.ends_value() {
                return Ok(v);
            }
            self.pos = first;
        }
        self.expression(start)
    }

    /// A string literal followed by `.. "literal"` (any form, any number of them) is one string: a long title split
    /// over lines is data. Stops before a `..` whose right side is no string literal; the caller then sees no end of
    /// the value and reads the whole as an expression (`"x" .. LIB`, `"a" .. 1`).
    fn concatenated(&mut self, mut s: String) -> String {
        while self.is("..")
            && self
                .tokens
                .get(self.pos + 1)
                .is_some_and(|t| t.kind == Tok::Str)
        {
            s.push_str(
                self.tokens[self.pos + 1]
                    .value
                    .as_deref()
                    .unwrap_or_default(),
            );
            self.pos += 2;
        }
        s
    }

    fn ends_value(&self) -> bool {
        self.peek().is_none() || self.is(",") || self.is(";") || self.is("}") || self.is("]")
    }

    /// Skip to the end of an expression that started at `start`: balanced brackets, up to `,` `;` `}` `]` at this level.
    fn expression(&mut self, start: usize) -> Result<Value, Error> {
        let mut depth = 0i32;
        let mut words = 0i32;
        while let Some(t) = self.peek() {
            let s = &self.text[t.span.clone()];
            if t.kind == Tok::Name && matches!(s, "function" | "if" | "do" | "while" | "for") {
                // a block until its `end` (`for ... do` and `while ... do` open one block, not two)
                if !(s == "do" && words > 0) {
                    words += 1;
                }
            } else if t.kind == Tok::Name && s == "end" {
                words -= 1;
            } else if t.kind == Tok::Punct {
                match s {
                    "(" | "{" | "[" => depth += 1,
                    ")" | "}" | "]" if depth > 0 => depth -= 1,
                    "," | ";" | "}" | "]" if depth == 0 && words <= 0 => break,
                    _ => {}
                }
            }
            self.pos += 1;
        }
        let end = self
            .tokens
            .get(self.pos.saturating_sub(1))
            .map_or(start, |t| t.span.end);
        if end <= start {
            return err(start, "a value expected");
        }
        Ok(Value::Expr(self.text[start..end].to_owned()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACTIONS: [&str; 5] = ["keys", "lua", "wait", "expect", "click"];

    fn listed(sheet: &Sheet) -> &[Step] {
        match &sheet.steps {
            Steps::Listed(s) => s,
            other => panic!("not listed: {other:?}"),
        }
    }

    #[test]
    fn a_literal_sheet_is_data_with_its_places() {
        let text = "-- a sheet\nreturn {\n  id = \"a.b\",\n  title = 'T',\n  sizes = { { rows = 24, cols = 80 } },\n  steps = {\n    -- type it\n    { keys = \"ihello<Esc>\", note = \"typing\" },\n    { expect = \"vim.fn.line('.') == 1\" },\n  },\n}\n";
        let sheet = read(text).unwrap();
        assert_eq!(sheet.table.get("id"), Some(&Value::Str("a.b".to_owned())));
        assert!(!sheet.has_code_before);
        let steps = listed(&sheet);
        assert_eq!(steps.len(), 2);
        assert!(steps[0].literal);
        assert_eq!(steps[0].action(&ACTIONS), Some("keys"));
        assert_eq!(
            steps[0]
                .table
                .as_ref()
                .unwrap()
                .get("keys")
                .and_then(Value::as_str),
            Some("ihello<Esc>")
        );
        assert_eq!(
            &text[steps[0].span.clone()],
            "{ keys = \"ihello<Esc>\", note = \"typing\" }"
        );
        assert_eq!(steps[0].comments, ["-- type it"]);
        assert!(steps[1].comments.is_empty());
        assert_eq!(steps[1].action(&ACTIONS), Some("expect"));
    }

    #[test]
    fn strings_of_every_form_read_to_their_value() {
        let text = "return { steps = { { lua = [[\nlocal x = 1\n]] }, { keys = [==[a]]b]==] }, { keys = \"a\\tb\\\\c\\65\\x42\\u{263A}\\z\n   d\" }, { keys = 'it''s' } } }";
        // the last step is no literal: two strings in a row are a call in Lua
        let sheet = read(text).unwrap();
        let steps = listed(&sheet);
        let v = |i: usize, k: &str| steps[i].table.as_ref().unwrap().get(k).cloned();
        assert_eq!(v(0, "lua"), Some(Value::Str("local x = 1\n".to_owned())));
        assert_eq!(v(1, "keys"), Some(Value::Str("a]]b".to_owned())));
        assert_eq!(
            v(2, "keys"),
            Some(Value::Str("a\tb\\cAB\u{263A}d".to_owned()))
        );
        assert!(!steps[3].literal);
    }

    #[test]
    fn a_concatenation_of_string_literals_is_one_string() {
        let text = "return {\n  title = \"a long \" ..\n    'title' .. [[ in parts]],\n  steps = { { keys = \"x\" .. \"y\", note = \"n\" } },\n}";
        let sheet = read(text).unwrap();
        assert_eq!(
            sheet.table.get("title"),
            Some(&Value::Str("a long title in parts".to_owned()))
        );
        let steps = listed(&sheet);
        assert!(steps[0].literal);
        assert_eq!(
            steps[0].table.as_ref().unwrap().get("keys"),
            Some(&Value::Str("xy".to_owned()))
        );
    }

    #[test]
    fn a_concatenation_with_a_name_a_call_or_a_number_stays_an_expression() {
        for (value, expr) in [
            ("LIB .. \" ~= nil\"", "LIB .. \" ~= nil\""),
            ("\"a\" .. LIB", "\"a\" .. LIB"),
            ("\"a\" .. \"b\" .. f(1)", "\"a\" .. \"b\" .. f(1)"),
            ("\"a\" .. 1", "\"a\" .. 1"),
            ("\"a\" .. \"b\" == \"ab\"", "\"a\" .. \"b\" == \"ab\""),
        ] {
            let text = format!("return {{ steps = {{ {{ expect = {value} }} }} }}");
            let sheet = read(&text).unwrap();
            let steps = listed(&sheet);
            assert!(!steps[0].literal, "{value}");
            assert_eq!(
                steps[0].table.as_ref().unwrap().get("expect"),
                Some(&Value::Expr(expr.to_owned())),
                "{value}"
            );
        }
    }

    #[test]
    fn a_computed_step_and_a_computed_list_are_text() {
        let text = "local function open(f) return { lua = 'vim.cmd.edit(' .. f .. ')' } end\nreturn {\n  steps = {\n    open('a.txt'),\n    { wait = check, timeout = 2 * 1000 },\n    { keys = \"x\" },\n  },\n}";
        let sheet = read(text).unwrap();
        assert!(sheet.has_code_before);
        let steps = listed(&sheet);
        assert_eq!(steps.len(), 3);
        assert!(!steps[0].literal && steps[0].table.is_none());
        assert_eq!(steps[0].text, "open('a.txt')");
        assert!(!steps[1].literal, "a name and an operator are no literal");
        assert_eq!(
            steps[1].table.as_ref().unwrap().get("timeout"),
            Some(&Value::Expr("2 * 1000".to_owned()))
        );
        assert!(steps[2].literal);

        let computed = read("return { id = 'x', steps = build_steps() }").unwrap();
        assert_eq!(computed.steps, Steps::Computed("build_steps()".to_owned()));
        assert_eq!(
            read("return { id = 'm', manual = { 'look' } }")
                .unwrap()
                .steps,
            Steps::None
        );
    }

    #[test]
    fn functions_in_a_value_are_one_expression() {
        let text = "return { steps = { { lua = function() if a then b() end return { 1, 2 } end }, { keys = 'y' } } }";
        let sheet = read(text).unwrap();
        let steps = listed(&sheet);
        assert_eq!(steps.len(), 2);
        assert!(!steps[0].literal);
        assert!(steps[1].literal);
    }

    #[test]
    fn keys_numbers_and_separators() {
        let text = "return { [\"a-b\"] = 1; [2] = 0x10, n = -1.5e2, t = true, f = false, z = nil, steps = { } }";
        let t = read(text).unwrap().table;
        assert_eq!(t.get("a-b"), Some(&Value::Num(1.0)));
        assert!(matches!(&t.fields[1].key, Key::Expr(k) if k == "2"));
        assert_eq!(t.fields[1].value, Value::Num(16.0));
        // a minus is an operator in Lua: -1.5e2 is an expression
        assert_eq!(t.get("n"), Some(&Value::Expr("-1.5e2".to_owned())));
        assert_eq!(t.get("t"), Some(&Value::Bool(true)));
        assert_eq!(t.get("z"), Some(&Value::Nil));
    }

    #[test]
    fn a_sheet_built_by_code_is_its_expression() {
        let text = "local function patient(s) s.sizes = { { rows = 30, cols = 100 } } return s end\nreturn patient({\n  id = 'p',\n  steps = { { keys = 'x' } },\n})\n";
        let sheet = read(text).unwrap();
        assert!(sheet.computed && sheet.has_code_before);
        assert!(sheet.table.fields.is_empty());
        assert!(
            matches!(&sheet.steps, Steps::Computed(s) if s.starts_with("patient({") && s.ends_with("})")),
            "{:?}",
            sheet.steps
        );
        let var = read("local sheet = { id = 's' }\nsheet.steps = {}\nreturn sheet\n").unwrap();
        assert!(var.computed);
        assert_eq!(var.steps, Steps::Computed("sheet".to_owned()));
        assert!(!read("return { id = 'x' }").unwrap().computed);
    }

    #[test]
    fn what_is_no_sheet_says_why() {
        assert!(read("print('no')").is_err());
        assert!(read("return { 'open'").is_err());
        assert!(read("return { a = 'never closed }").is_err());
        let e = read("--[[ open").unwrap_err();
        assert!(e.message.contains("long comment"), "{e}");
    }

    #[test]
    fn only_the_return_that_ends_the_file_counts() {
        let text = "local M = { steps = { { keys = 'no' } } }\nif x then return { steps = {} } end\nreturn { id = 'yes', steps = { { keys = 'y' } } }\n-- the end\n";
        let sheet = read(text).unwrap();
        assert_eq!(sheet.table.get("id"), Some(&Value::Str("yes".to_owned())));
        assert_eq!(listed(&sheet).len(), 1);
    }
}
