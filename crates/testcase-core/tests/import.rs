//! A sheet whose steps are literals becomes a case; what a sheet computes is named, never guessed.

use testcase_core::{import, Catalog};

fn catalog() -> Catalog {
    Catalog::from_json(include_str!("fixtures/testing-sheet-steps.json")).unwrap()
}

fn messages(text: &str) -> Vec<String> {
    import::from_sheet(text, &catalog())
        .unwrap_err()
        .iter()
        .map(ToString::to_string)
        .collect()
}

#[test]
fn the_sheet_of_the_docs_is_the_example_case_byte_for_byte() {
    // the sheet docs/SHEETS.md of testing.nvim shows, without the fields the example case leaves out
    let sheet = r#"return {
  id = "float",
  title = ":UI option float",
  sizes = { { rows = 24, cols = 80 } },
  steps = {
    { lua = 'require("ui").setup({ usrcmds = true })' },
    -- open the float
    { keys = ":UI<CR>" },
    { wait = "vim.api.nvim_win_get_config(0).relative ~= ''" },
    { screen = "float", masks = { { row = 24 } } },
    { keys = "q" },
    { expect = "vim.api.nvim_win_get_config(0).relative == ''", note = "the float is gone" },
  },
  judge = { "the rows and texts read well" },
  manual = { "the cheatsheet key <M-h> of the real config opens it" },
}
"#;
    let got = import::from_sheet(sheet, &catalog()).unwrap();
    assert_eq!(got.id, "float");
    assert_eq!(got.text, include_str!("fixtures/float.case.json"));
    assert!(got.hints.is_empty());
}

#[test]
fn a_title_and_a_step_from_string_literals_joined_with_dots_are_imported() {
    // a long title split over lines (docmap-desktop's rules-run-decide.sheet.lua) is data, not code
    let sheet = r#"return {
  id = "long",
  title = "a title that is too long "
    .. "for one line",
  steps = { { keys = "a" .. 'b' } },
}"#;
    let got = import::from_sheet(sheet, &catalog()).unwrap();
    assert!(
        got.text
            .contains(r#""title": "a title that is too long for one line","#),
        "{}",
        got.text
    );
    assert!(got.text.contains(r#"{"keys":"ab"}"#), "{}", got.text);
    // a name in the chain keeps it code: named, nothing written
    let computed = sheet.replace(r#"'b'"#, "B");
    assert!(import::from_sheet(&computed, &catalog()).is_err());
}

#[test]
fn a_comment_over_a_step_with_a_note_is_named_as_left_out() {
    let sheet = r#"return { id = "a", title = "A", steps = {
  -- the comment
  { keys = "x", note = "the note" },
} }"#;
    let got = import::from_sheet(sheet, &catalog()).unwrap();
    assert!(
        got.text.contains(r#"{"keys":"x","note":"the note"}"#),
        "{}",
        got.text
    );
    assert_eq!(got.hints.len(), 1);
    assert_eq!(got.hints[0].line, 3);
    assert!(got.hints[0].message.contains("the comment"));
}

#[test]
fn empty_tables_are_lists_except_where_a_sheet_takes_an_object() {
    let sheet = r#"return { id = "a", title = "A", files = {}, setup = { module = "m", opts = {} },
  judge = {}, steps = { { lua = "x" } } }"#;
    let text = import::from_sheet(sheet, &catalog()).unwrap().text;
    assert!(text.contains(r#""files": {}"#), "{text}");
    assert!(
        text.contains(r#""setup": {"module":"m","opts":{}}"#),
        "{text}"
    );
    assert!(text.contains(r#""judge": []"#), "{text}");
    assert!(
        text.contains(r#""engine": "rpc""#),
        "a case names its engine: {text}"
    );
}

#[test]
fn a_computed_step_is_named_with_its_line_and_nothing_is_written() {
    let sheet = r#"local function open(x) return { keys = x } end
return { id = "a", title = "A", steps = {
  { keys = "a" },
  open("b"),
  { expect = "x", note = string.rep("y", 2) },
} }"#;
    assert_eq!(
        messages(sheet),
        [
            r#"line 4: step 2 is computed: open("b")"#,
            r#"line 5: step 3 is computed: { expect = "x", note = string.rep("y", 2) },"#
                .trim_end_matches(','),
        ]
    );
}

#[test]
fn a_computed_list_of_steps_a_computed_field_and_a_computed_sheet_are_named() {
    let m = messages("return { id = \"a\", title = \"A\", steps = make_steps() }");
    assert_eq!(m, ["line 1: the steps are computed: make_steps()"]);
    let m = messages("return { id = \"a\", title = T, steps = { { keys = \"x\" } } }");
    assert_eq!(m, ["line 1: title is computed: T"]);
    let m = messages("local s = {}\nreturn s");
    assert_eq!(m.len(), 1);
    assert!(m[0].contains("the whole sheet is computed"), "{m:?}");
}

#[test]
fn a_sheet_without_id_is_refused() {
    let m = messages("return { title = \"A\", steps = { { keys = \"x\" } } }");
    assert!(m.iter().any(|x| x.contains("no id")), "{m:?}");
}
