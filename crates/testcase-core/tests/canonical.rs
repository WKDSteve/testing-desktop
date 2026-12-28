//! The canonical form is the one of testing.nvim: its examples (copies in `fixtures/`, from
//! `testing.nvim/schemas/testing-case/1/examples` at the commit of `engine.lock`, compared by
//! `testing-hub/tests/it/golden_copy.rs`; `testing-sheet-steps.json` of the crate is `testing call steps` there,
//! compared by `tests/catalog_source.rs`) are written back byte for byte, and a file written otherwise comes out as
//! `testing.case.encode` writes it (the same input and expectation as `TESTS/testing/case_spec.lua` there).

use testcase_core::{canonical, Catalog};

fn catalog() -> Catalog {
    Catalog::pinned()
}

#[test]
fn the_examples_of_testing_nvim_are_written_back_byte_for_byte() {
    let c = catalog();
    for (name, text) in [
        (
            "sign-in.case.json",
            include_str!("fixtures/sign-in.case.json"),
        ),
        ("float.case.json", include_str!("fixtures/float.case.json")),
        ("order.case.json", include_str!("fixtures/order.case.json")),
        (
            "in-tmux.case.json",
            include_str!("fixtures/in-tmux.case.json"),
        ),
        (
            "login.module.json",
            include_str!("fixtures/login.module.json"),
        ),
        ("smoke.list.json", include_str!("fixtures/smoke.list.json")),
    ] {
        assert_eq!(canonical::reformat(text, &c).unwrap(), text, "{name}");
    }
}

#[test]
fn a_file_written_otherwise_comes_out_as_testing_nvim_writes_it() {
    let messy = concat!(
        r#"{ "zeta": 1, "steps": [ { "note": "n", "value": "v/ä", "fill": { "role": "textbox", "name": "Name" },"#,
        r#" "extra": true } , {"wait": "x", "timeout": 2000.0} ], "engine": "browser", "alpha": {"b": [], "a": {}},"#,
        r#" "title": "T\n\t\u0001", "id": "x", "kind": "case", "schema": "testing-case/1", "judge": [],"#,
        r#" "sizes": [ {"rows": 700, "cols": 1000} ], "notes": "0.1" }"#,
    );
    let want = concat!(
        "{\n",
        "  \"schema\": \"testing-case/1\",\n",
        "  \"kind\": \"case\",\n",
        "  \"id\": \"x\",\n",
        "  \"title\": \"T\\n\\t\\u0001\",\n",
        "  \"engine\": \"browser\",\n",
        "  \"sizes\": [{\"cols\":1000,\"rows\":700}],\n",
        "  \"steps\": [\n",
        "    {\"fill\":{\"name\":\"Name\",\"role\":\"textbox\"},\"value\":\"v/ä\",\"note\":\"n\",\"extra\":true},\n",
        "    {\"wait\":\"x\",\"timeout\":2000}\n",
        "  ],\n",
        "  \"judge\": [],\n",
        "  \"notes\": \"0.1\",\n",
        "  \"alpha\": {\"a\":{},\"b\":[]},\n",
        "  \"zeta\": 1\n",
        "}\n",
    );
    assert_eq!(canonical::reformat(messy, &catalog()).unwrap(), want);
}

#[test]
fn stand_ins_with_an_answer_and_tmux_stand_where_testing_nvim_puts_them() {
    // the input and expectation of `TESTS/testing/case_spec.lua` ("the canonical form of fakes and tmux")
    let mixed = concat!(
        r#"{"schema":"testing-case/1","kind":"case","id":"w","title":"t","engine":"pty","zzz":1,"#,
        r#""tmux":{},"fakes":{"gh":{},"git":{"stdout":"x","exit_code":1}},"steps":[{"ask":"ok?"}]}"#,
    );
    let want = concat!(
        "{\n",
        "  \"schema\": \"testing-case/1\",\n",
        "  \"kind\": \"case\",\n",
        "  \"id\": \"w\",\n",
        "  \"title\": \"t\",\n",
        "  \"engine\": \"pty\",\n",
        "  \"fakes\": {\"gh\":{},\"git\":{\"exit_code\":1,\"stdout\":\"x\"}},\n",
        "  \"tmux\": {},\n",
        "  \"steps\": [\n",
        "    {\"ask\":\"ok?\"}\n",
        "  ],\n",
        "  \"zzz\": 1\n",
        "}\n",
    );
    assert_eq!(canonical::reformat(mixed, &catalog()).unwrap(), want);
}

#[test]
fn numbers_and_strings() {
    let n = |s: &str| canonical::compact(&serde_json::from_str(s).unwrap());
    assert_eq!(n("0.1"), "0.1");
    assert_eq!(n("2500.5"), "2500.5");
    assert_eq!(n("-3"), "-3");
    assert_eq!(n("-3.0"), "-3");
    assert_eq!(n(r#""a\u007fb/c""#), r#""a\u007fb/c""#);
    assert_eq!(n("{}"), "{}");
    assert_eq!(n("[]"), "[]");
}

#[test]
fn what_is_no_object_is_refused() {
    assert!(canonical::reformat("[]", &catalog()).is_err());
    assert!(canonical::reformat("{", &catalog()).is_err());
}

#[test]
fn limits_stands_where_testing_case_encode_of_the_pinned_engine_puts_it() {
    // written by `testing.case.encode` of the engine of `engine.lock` (the fields `perf` and `limits`)
    let lua = include_str!("data/limits.case.json");
    assert_eq!(canonical::reformat(lua, &catalog()).unwrap(), lua);
}
