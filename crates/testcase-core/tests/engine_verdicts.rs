//! The head of a case is checked by `testcase_core::check` as `testing.case` and `testing.sheet` of testing.nvim
//! check it; this test holds the two to the same verdict. Every example below goes through the core and through the
//! engine of `engine.lock` (`require("testing.case").load_sheet`, one Neovim for all of them), and each must be valid
//! in both or invalid in both. The messages may differ (the core names every problem at its field, the engine only
//! the first): the verdict is compared, not the wording.
//!
//! It runs when the checkout (`TESTING_ENGINE_DIR`, else `$REPOS_DIR/testing.nvim`) has the pinned commit out, as in
//! CI; any other checkout says so and passes, unless `TESTING_HUB_REQUIRE_ENGINE=1` (CI), where it fails.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;

use testcase_core::check;
use testcase_core::Catalog;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn pinned() -> String {
    let text = std::fs::read_to_string(repo_root().join("engine.lock")).unwrap();
    text.lines()
        .filter_map(|l| l.split_once('='))
        .find(|(k, _)| k.trim() == "commit")
        .map(|(_, v)| v.trim().to_owned())
        .expect("engine.lock names a commit")
}

fn required() -> bool {
    std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_some_and(|v| v == "1")
}

/// The checkout of the engine when it has the pinned commit out, else why not.
fn pinned_checkout() -> Result<PathBuf, String> {
    let dir = std::env::var_os("TESTING_ENGINE_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("REPOS_DIR").map(|r| PathBuf::from(r).join("testing.nvim")))
        .filter(|d| d.join("lua").join("testing").join("case.lua").is_file())
        .ok_or("no testing.nvim checkout")?;
    let out = Command::new("git")
        .arg("-C")
        .arg(&dir)
        .args(["rev-parse", "HEAD"])
        .output()
        .map_err(|e| format!("git: {e}"))?;
    let head = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    let commit = pinned();
    if head == commit {
        Ok(dir)
    } else {
        Err(format!("{} has {head} out, not {commit}", dir.display()))
    }
}

/// Reads every `*.case.json` of a folder as `testing sheets run` reads a case and prints `<file>\tok` or
/// `<file>\tbad\t<message>`, one line each.
const ENGINE_SCRIPT: &str = r#"
local engine, dir = arg[1], arg[2]
vim.opt.rtp:prepend(engine)
local case = require("testing.case")
local names = vim.fn.readdir(dir)
table.sort(names)
for _, name in ipairs(names) do
  if name:match("%.case%.json$") then
    local ok, s, err = pcall(case.load_sheet, dir .. "/" .. name)
    if ok and s then
      io.stdout:write(name, "\tok\n")
    else
      local why = (tostring(ok and err or s):gsub("[\r\n]", " "))
      io.stdout:write(name, "\tbad\t", why, "\n")
    end
  end
end
"#;

/// The examples: an id, the engine and the further fields of the head (`"k":v,`); each case has the one step
/// `{ "ask": "ok?" }`, a step of every engine. Valid and invalid ones alike, at least one of each rule.
const EXAMPLES: &[(&str, &str, &str)] = &[
    // the bare case of each engine
    ("bare-rpc", "rpc", ""),
    ("bare-pty", "pty", ""),
    ("bare-browser", "browser", ""),
    ("bare-desktop", "desktop", r#""app":"demo","#),
    ("bare-webview", "webview", r#""app":"demo","#),
    ("bare-manual", "manual", ""),
    // chromium: only with an extension, a name of .testing.lua and never a path
    (
        "chromium-ok",
        "browser",
        r#""extension":"ext","chromium":"chrome-for-testing_1.2","#,
    ),
    ("chromium-alone", "browser", r#""chromium":"stable","#),
    (
        "chromium-path",
        "browser",
        r#""extension":"ext","chromium":"C:/chrome.exe","#,
    ),
    (
        "chromium-slash",
        "browser",
        r#""extension":"ext","chromium":"bin/chrome","#,
    ),
    (
        "chromium-dot",
        "browser",
        r#""extension":"ext","chromium":".hidden","#,
    ),
    (
        "chromium-empty",
        "browser",
        r#""extension":"ext","chromium":"","#,
    ),
    (
        "chromium-umlaut",
        "browser",
        r#""extension":"ext","chromium":"chröme","#,
    ),
    (
        "chromium-number",
        "browser",
        r#""extension":"ext","chromium":1,"#,
    ),
    // native_host: only with an extension, `{ name, path, env }`, the name by Chromium's rule, the path in the project
    (
        "host-ok",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example.host_1","path":"bin/host.exe"},"#,
    ),
    (
        "host-env-ok",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"bin/host","env":{"HOST_LOG":"1"}},"#,
    ),
    (
        "host-no-extension",
        "browser",
        r#""native_host":{"name":"com.example","path":"bin/host"},"#,
    ),
    (
        "host-not-object",
        "browser",
        r#""extension":"ext","native_host":"com.example","#,
    ),
    (
        "host-unknown-key",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"bin/host","args":[]},"#,
    ),
    (
        "host-name-upper",
        "browser",
        r#""extension":"ext","native_host":{"name":"Com.Example","path":"bin/host"},"#,
    ),
    (
        "host-name-dash",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.my-host","path":"bin/host"},"#,
    ),
    (
        "host-name-empty-part",
        "browser",
        r#""extension":"ext","native_host":{"name":"com..example","path":"bin/host"},"#,
    ),
    (
        "host-no-name",
        "browser",
        r#""extension":"ext","native_host":{"path":"bin/host"},"#,
    ),
    (
        "host-path-up",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"../host"},"#,
    ),
    (
        "host-path-absolute",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"/usr/bin/host"},"#,
    ),
    (
        "host-path-drive",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"C:/host.exe"},"#,
    ),
    (
        "host-no-path",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example"},"#,
    ),
    (
        "host-env-nvim",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"bin/host","env":{"NVIM_LOG":"1"}},"#,
    ),
    (
        "host-env-bad-name",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"bin/host","env":{"A-B":"1"}},"#,
    ),
    (
        "host-env-not-text",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"bin/host","env":{"A":1}},"#,
    ),
    (
        "host-env-control",
        "browser",
        r#""extension":"ext","native_host":{"name":"com.example","path":"bin/host","env":{"A":"x\ny"}},"#,
    ),
    // sizes: rows and columns up to 1000 for a terminal, pixels up to 4000 for a page or window
    ("sizes-rpc-ok", "rpc", r#""sizes":[{"rows":24,"cols":80}],"#),
    (
        "sizes-rpc-max",
        "rpc",
        r#""sizes":[{"rows":1000,"cols":1000}],"#,
    ),
    (
        "sizes-rpc-over",
        "rpc",
        r#""sizes":[{"rows":1001,"cols":80}],"#,
    ),
    (
        "sizes-pty-over",
        "pty",
        r#""sizes":[{"rows":24,"cols":1001}],"#,
    ),
    (
        "sizes-browser-big",
        "browser",
        r#""sizes":[{"rows":4000,"cols":4000}],"#,
    ),
    (
        "sizes-browser-over",
        "browser",
        r#""sizes":[{"rows":4001,"cols":800}],"#,
    ),
    (
        "sizes-desktop-big",
        "desktop",
        r#""app":"demo","sizes":[{"rows":1200,"cols":1600}],"#,
    ),
    ("sizes-zero", "rpc", r#""sizes":[{"rows":0,"cols":80}],"#),
    (
        "sizes-fraction",
        "rpc",
        r#""sizes":[{"rows":24.5,"cols":80}],"#,
    ),
    (
        "sizes-whole-fraction",
        "rpc",
        r#""sizes":[{"rows":24.0,"cols":80}],"#,
    ),
    ("sizes-empty", "rpc", r#""sizes":[],"#),
    ("sizes-not-list", "rpc", r#""sizes":{"rows":24,"cols":80},"#),
    ("sizes-no-cols", "rpc", r#""sizes":[{"rows":24}],"#),
    (
        "sizes-two",
        "rpc",
        r#""sizes":[{"rows":24,"cols":80},{"rows":40,"cols":120}],"#,
    ),
    // app: an app of .testing.lua, what it may go with, and the engines that need one
    ("app-browser", "browser", r#""app":"demo-hub","#),
    ("app-browser-bad", "browser", r#""app":"../x","#),
    ("app-desktop-dot", "desktop", r#""app":"demo.app_1","#),
    ("app-desktop-missing", "desktop", ""),
    ("app-webview-missing", "webview", ""),
    ("app-rpc", "rpc", r#""app":"demo","#),
    ("app-pty", "pty", r#""app":"demo","#),
    ("app-not-text", "browser", r#""app":3,"#),
    // the fields of a child editor (rpc), and what is wrong with them
    ("config-rpc", "rpc", r#""config":"user","#),
    ("config-rpc-bad", "rpc", r#""config":"mine","#),
    (
        "config-rpc-minit",
        "rpc",
        r#""config":"user","minit":"TESTS/minimal_init.lua","#,
    ),
    ("config-browser", "browser", r#""config":"user","#),
    ("config-pty", "pty", r#""config":"user","#),
    ("minit-rpc", "rpc", r#""minit":"TESTS/minimal_init.lua","#),
    // args: the child's command line, `+cmd`, `-c cmd`, `--cmd cmd` and file names, nothing else
    (
        "args-rpc",
        "rpc",
        r#""args":["-c","echo","+1","file.txt"],"#,
    ),
    ("args-rpc-empty", "rpc", r#""args":[],"#),
    ("args-rpc-pre", "rpc", r#""args":["--cmd","set nocp"],"#),
    ("args-rpc-option", "rpc", r#""args":["-n"],"#),
    ("args-rpc-dash-dash", "rpc", r#""args":["--clean"],"#),
    ("args-rpc-c-alone", "rpc", r#""args":["-c"],"#),
    ("args-rpc-c-empty", "rpc", r#""args":["-c",""],"#),
    ("args-rpc-empty-text", "rpc", r#""args":[""],"#),
    ("args-rpc-control", "rpc", r#""args":["a\tb"],"#),
    ("args-rpc-c-control", "rpc", r#""args":["-c","a\nb"],"#),
    ("args-rpc-not-text", "rpc", r#""args":[1],"#),
    ("args-rpc-not-list", "rpc", r#""args":"-n","#),
    ("args-rpc-long", "rpc", ARGS_LONG),
    ("args-rpc-many", "rpc", ARGS_21),
    ("args-rpc-20", "rpc", ARGS_20),
    ("args-rpc-commands", "rpc", ARGS_11_COMMANDS),
    ("args-rpc-10-commands", "rpc", ARGS_10_COMMANDS),
    ("args-rpc-pre-commands", "rpc", ARGS_10_PRE),
    ("args-rpc-9-pre", "rpc", ARGS_9_PRE),
    ("args-browser", "browser", r#""args":["+1"],"#),
    ("args-pty", "pty", r#""args":["-c","echo"],"#),
    ("prompts-rpc", "rpc", r#""prompts":"real","#),
    ("prompts-rpc-cancel", "rpc", r#""prompts":"cancel","#),
    ("prompts-rpc-bad", "rpc", r#""prompts":"yes","#),
    ("prompts-pty", "pty", r#""prompts":"real","#),
    ("prompts-browser", "browser", r#""prompts":"cancel","#),
    ("ui-rpc", "rpc", r#""ui":"before-enter","#),
    ("ui-rpc-after", "rpc", r#""ui":"after-start","#),
    ("ui-rpc-bad", "rpc", r#""ui":"late","#),
    ("ui-pty", "pty", r#""ui":"after-start","#),
    (
        "ui-desktop",
        "desktop",
        r#""app":"demo","ui":"after-start","#,
    ),
    ("fakes-rpc", "rpc", r#""fakes":["xdg-open"],"#),
    ("fakes-rpc-not-list", "rpc", r#""fakes":"git","#),
    ("fakes-browser", "browser", r#""fakes":["git"],"#),
    ("fakes-pty", "pty", r#""fakes":["git"],"#),
    (
        "fakes-rpc-exe",
        "rpc",
        r#""fakes":["powershell.exe","gh"],"#,
    ),
    ("fakes-rpc-empty", "rpc", r#""fakes":[],"#),
    ("fakes-rpc-path", "rpc", r#""fakes":["bin/git"],"#),
    ("fakes-rpc-ext", "rpc", r#""fakes":["git.cmd"],"#),
    ("fakes-rpc-digit", "rpc", r#""fakes":["7z"],"#),
    ("fakes-rpc-twice", "rpc", r#""fakes":["git","git"],"#),
    ("fakes-rpc-not-text", "rpc", r#""fakes":[1],"#),
    ("fakes-rpc-long", "rpc", FAKES_LONG),
    ("fakes-rpc-40", "rpc", FAKES_40),
    (
        "fakes-rpc-9",
        "rpc",
        r#""fakes":["a","b","c","d","e","f","g","h","i"],"#,
    ),
    (
        "fakes-rpc-8",
        "rpc",
        r#""fakes":["a","b","c","d","e","f","g","h"],"#,
    ),
    ("fakes-map-ok", "rpc", r#""fakes":{"git":{}},"#),
    ("fakes-map-pty", "pty", r#""fakes":{"git":{"stdout":"x"}},"#),
    ("fakes-map-browser", "browser", r#""fakes":{"git":{}},"#),
    (
        "fakes-map-all",
        "rpc",
        r#""fakes":{"git":{"stdout":"2.50\n","stderr":"","exit_code":255,"sleep_ms":60000},"powershell.exe":{}},"#,
    ),
    ("fakes-map-text", "rpc", r#""fakes":{"git":"2.50"},"#),
    ("fakes-map-null", "rpc", r#""fakes":{"git":null},"#),
    (
        "fakes-map-null-beside",
        "rpc",
        r#""fakes":{"git":null,"gh":{}},"#,
    ),
    ("fakes-map-list", "rpc", r#""fakes":{"git":[1]},"#),
    ("fakes-map-empty-list", "rpc", r#""fakes":{"git":[]},"#),
    ("fakes-map-key", "rpc", r#""fakes":{"git":{"stdin":true}},"#),
    ("fakes-map-path", "rpc", r#""fakes":{"bin/git":{}},"#),
    ("fakes-map-no-name", "rpc", r#""fakes":{"":{}},"#),
    ("fakes-map-digit", "rpc", r#""fakes":{"1":{}},"#),
    (
        "fakes-map-stdout",
        "rpc",
        r#""fakes":{"git":{"stdout":1}},"#,
    ),
    (
        "fakes-map-stdout-null",
        "rpc",
        r#""fakes":{"git":{"stdout":null}},"#,
    ),
    (
        "fakes-map-nul",
        "rpc",
        r#""fakes":{"git":{"stdout":"a\u0000b"}},"#,
    ),
    (
        "fakes-map-stderr",
        "rpc",
        r#""fakes":{"git":{"stderr":["x"]}},"#,
    ),
    (
        "fakes-map-code-0",
        "rpc",
        r#""fakes":{"git":{"exit_code":0}},"#,
    ),
    (
        "fakes-map-code-256",
        "rpc",
        r#""fakes":{"git":{"exit_code":256}},"#,
    ),
    (
        "fakes-map-code-minus",
        "rpc",
        r#""fakes":{"git":{"exit_code":-1}},"#,
    ),
    (
        "fakes-map-code-half",
        "rpc",
        r#""fakes":{"git":{"exit_code":1.5}},"#,
    ),
    (
        "fakes-map-code-whole",
        "rpc",
        r#""fakes":{"git":{"exit_code":3.0}},"#,
    ),
    (
        "fakes-map-code-text",
        "rpc",
        r#""fakes":{"git":{"exit_code":"1"}},"#,
    ),
    (
        "fakes-map-sleep-0",
        "rpc",
        r#""fakes":{"git":{"sleep_ms":0}},"#,
    ),
    (
        "fakes-map-sleep-1",
        "rpc",
        r#""fakes":{"git":{"sleep_ms":1}},"#,
    ),
    (
        "fakes-map-sleep-over",
        "rpc",
        r#""fakes":{"git":{"sleep_ms":60001}},"#,
    ),
    (
        "fakes-map-8",
        "rpc",
        r#""fakes":{"a":{},"b":{},"c":{},"d":{},"e":{},"f":{},"g":{},"h":{}},"#,
    ),
    (
        "fakes-map-9",
        "rpc",
        r#""fakes":{"a":{},"b":{},"c":{},"d":{},"e":{},"f":{},"g":{},"h":{},"i":{}},"#,
    ),
    // tmux: a pty case only
    ("tmux-pty", "pty", r#""tmux":{},"#),
    ("tmux-pty-list", "pty", r#""tmux":[],"#),
    (
        "tmux-pty-on",
        "pty",
        r#""tmux":{"allow_passthrough":true},"#,
    ),
    (
        "tmux-pty-off",
        "pty",
        r#""tmux":{"allow_passthrough":false},"#,
    ),
    (
        "tmux-pty-text",
        "pty",
        r#""tmux":{"allow_passthrough":"on"},"#,
    ),
    (
        "tmux-pty-null",
        "pty",
        r#""tmux":{"allow_passthrough":null},"#,
    ),
    ("tmux-pty-key", "pty", r#""tmux":{"passthrough":true},"#),
    ("tmux-pty-true", "pty", r#""tmux":true,"#),
    ("tmux-rpc", "rpc", r#""tmux":{},"#),
    ("tmux-browser", "browser", r#""tmux":{},"#),
    ("perf-rpc", "rpc", r#""perf":"cli","#),
    ("perf-rpc-bad", "rpc", r#""perf":"gui","#),
    // further fields of the head
    ("task-ok", "rpc", r#""task":"a/b","#),
    ("task-empty", "rpc", r#""task":"","#),
    ("task-not-text", "rpc", r#""task":3,"#),
    ("minit-empty", "rpc", r#""minit":"","#),
    ("minit-pty", "pty", r#""minit":"TESTS/minimal_init.lua","#),
    ("notes-empty", "rpc", r#""notes":"","#),
    (
        "config-pty-minit",
        "pty",
        r#""config":"user","minit":"x.lua","#,
    ),
    (
        "config-rpc-empty-minit",
        "rpc",
        r#""config":"user","minit":"","#,
    ),
    ("feature-ok", "rpc", r#""feature":"f.1","#),
    ("feature-bad", "rpc", r#""feature":"a b","#),
    ("judge-ok", "browser", r#""judge":["looks right"],"#),
    ("judge-not-texts", "browser", r#""judge":[1],"#),
    ("judge-empty-text", "browser", r#""judge":[""],"#),
    ("judge-not-list", "browser", r#""judge":"x","#),
    ("manual-ok", "manual", r#""manual":["look at it"],"#),
    ("manual-empty-text", "manual", r#""manual":[""],"#),
    (
        "limits-ok",
        "rpc",
        r#""limits":{"wait":1000,"lua":2000,"settle":10,"expect":600000},"#,
    ),
    ("limits-empty", "rpc", r#""limits":{},"#),
    ("limits-empty-list", "rpc", r#""limits":[],"#),
    ("limits-list", "rpc", r#""limits":[1],"#),
    ("limits-text", "rpc", r#""limits":"x","#),
    ("limits-unknown-key", "rpc", r#""limits":{"waits":1},"#),
    ("limits-zero", "rpc", r#""limits":{"wait":0},"#),
    ("limits-fraction", "rpc", r#""limits":{"wait":1.5},"#),
    ("limits-zero-fraction", "rpc", r#""limits":{"wait":10.0},"#),
    ("limits-over", "rpc", r#""limits":{"lua":600001},"#),
    ("limits-value-text", "rpc", r#""limits":{"lua":"10"},"#),
    ("limits-pty", "pty", r#""limits":{"wait":1},"#),
    ("limits-browser", "browser", r#""limits":{"wait":1},"#),
    ("touch-ok", "browser", r#""touch":true,"#),
    ("touch-false", "browser", r#""touch":false,"#),
    ("touch-rpc", "rpc", r#""touch":true,"#),
    ("touch-text", "browser", r#""touch":"yes","#),
    (
        "touch-device",
        "browser",
        r#""touch":true,"device":"android","#,
    ),
    (
        "touch-extension",
        "browser",
        r#""touch":true,"extension":"ext","#,
    ),
    // an empty JSON object is no list (`vim.json.decode` makes both an empty table; the engine tells them apart
    // since testing.nvim 7965d49), and the core refuses it
    ("args-rpc-object", "rpc", r#""args":{},"#),
    ("judge-object", "browser", r#""judge":{},"#),
    ("manual-object", "manual", r#""manual":{},"#),
    ("fakes-rpc-object", "rpc", r#""fakes":{},"#),
    ("sizes-rpc-object", "rpc", r#""sizes":{},"#),
];

/// `args` of 1001 bytes in one argument (the most is 1000).
const ARGS_LONG: &str = concat!(
    r#""args":[""#,
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "x",
    r#""],"#,
);
/// 21 file names (the most is 20) and 20.
const ARGS_21: &str = r#""args":["a","b","c","d","e","f","g","h","i","j","k","l","m","n","o","p","q","r","s","t","u"],"#;
const ARGS_20: &str =
    r#""args":["a","b","c","d","e","f","g","h","i","j","k","l","m","n","o","p","q","r","s","t"],"#;
/// 11 commands (`+cmd` and `-c cmd`; the most is 10) and 10.
const ARGS_11_COMMANDS: &str =
    r#""args":["+1","+2","+3","+4","+5","+6","-c","7","-c","8","-c","9","-c","10","-c","11"],"#;
const ARGS_10_COMMANDS: &str =
    r#""args":["+1","+2","+3","+4","+5","+6","-c","7","-c","8","-c","9","-c","10"],"#;
/// 10 `--cmd` (the most is 9: the first is the sheet's size) and 9.
const ARGS_10_PRE: &str = r#""args":["--cmd","1","--cmd","2","--cmd","3","--cmd","4","--cmd","5","--cmd","6","--cmd","7","--cmd","8","--cmd","9","--cmd","10"],"#;
const ARGS_9_PRE: &str = r#""args":["--cmd","1","--cmd","2","--cmd","3","--cmd","4","--cmd","5","--cmd","6","--cmd","7","--cmd","8","--cmd","9"],"#;
/// A program name of 41 bytes (the most is 40) and of 40.
const FAKES_LONG: &str = r#""fakes":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],"#;
const FAKES_40: &str = r#""fakes":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],"#;

/// Cases whose steps keep a value and use it: an id, the engine, further fields of the head and the steps.
const KEPT: &[(&str, &str, &str, &str)] = &[
    (
        "kept-used",
        "rpc",
        "",
        r#"{"keep":"1","as":"n"},{"lua":"x('${n}')"}"#,
    ),
    (
        "kept-unknown",
        "rpc",
        "",
        r#"{"keep":"1","as":"n"},{"lua":"x('${m}')"}"#,
    ),
    (
        "kept-later",
        "rpc",
        "",
        r#"{"lua":"x('${n}')"},{"keep":"1","as":"n"}"#,
    ),
    ("kept-own", "rpc", "", r#"{"keep":"'${n}'","as":"n"}"#),
    ("kept-never", "rpc", "", r#"{"lua":"x('${m}')"}"#),
    (
        "kept-two-dollars",
        "rpc",
        "",
        r#"{"keep":"1","as":"n"},{"lua":"x('$${m}')"}"#,
    ),
    (
        "kept-three-dollars",
        "rpc",
        "",
        r#"{"keep":"1","as":"n"},{"lua":"x('$$${m}')"}"#,
    ),
    (
        "kept-other-braces",
        "rpc",
        "",
        r#"{"keep":"1","as":"n"},{"lua":"x('${} ${1a} ${a.b} ${a-b} ${ä} ${ ${')"}"#,
    ),
    (
        "kept-braces-in-braces",
        "rpc",
        "",
        r#"{"keep":"1","as":"n"},{"lua":"x('${ ${m}')"}"#,
    ),
    (
        "kept-in-note",
        "rpc",
        "",
        r#"{"keep":"1","as":"n"},{"lua":"x()","note":"${m}"}"#,
    ),
    (
        "kept-deep",
        "browser",
        "",
        r#"{"keep":{"text":"1"},"as":"n"},{"click":{"role":"button","name":"${m}"}}"#,
    ),
    ("kept-no-name", "rpc", "", r#"{"keep":"1"}"#),
    ("kept-name-digit", "rpc", "", r#"{"keep":"1","as":"1n"}"#),
    ("kept-name-dash", "rpc", "", r#"{"keep":"1","as":"a-b"}"#),
    (
        "kept-name-30",
        "rpc",
        "",
        r#"{"keep":"1","as":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}"#,
    ),
    (
        "kept-name-31",
        "rpc",
        "",
        r#"{"keep":"1","as":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}"#,
    ),
    (
        "kept-link-no-app",
        "browser",
        "",
        r#"{"keep":"1","as":"n"},{"open":"${link}"}"#,
    ),
    (
        "kept-link-app",
        "browser",
        r#""app":"shop","#,
        r#"{"keep":"1","as":"n"},{"open":"${link}"}"#,
    ),
];

/// The verdict of the core on each example, and the problems behind an invalid one.
fn core_verdicts(dir: &Path, ids: &[&str]) -> BTreeMap<String, Result<(), String>> {
    let catalog = Catalog::pinned();
    let mut out = BTreeMap::new();
    for id in ids {
        let name = format!("{id}.case.json");
        let text = std::fs::read_to_string(dir.join(&name)).unwrap();
        let loaded = check::check_text(&text, &name, Some(dir), &catalog)
            .unwrap_or_else(|p| panic!("{name}: the core refuses the file: {p}"));
        let verdict = if loaded.problems.is_empty() {
            Ok(())
        } else {
            let words: Vec<String> = loaded.problems.iter().map(ToString::to_string).collect();
            Err(words.join("; "))
        };
        out.insert(name, verdict);
    }
    out
}

/// The verdict of the engine on each example, from one Neovim.
fn engine_verdicts(engine: &Path, dir: &Path) -> BTreeMap<String, Result<(), String>> {
    let script = dir.join("verdicts.lua");
    std::fs::write(&script, ENGINE_SCRIPT).unwrap();
    let out = Command::new("nvim")
        .args(["-n", "-i", "NONE", "--headless", "-u", "NONE", "-l"])
        .arg(&script)
        .arg(engine)
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("nvim runs");
    assert!(
        out.status.success(),
        "the engine's verdicts: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.is_empty())
        .map(|l| {
            let mut parts = l.splitn(3, '\t');
            let name = parts.next().unwrap_or_default().to_owned();
            let verdict = match parts.next() {
                Some("ok") => Ok(()),
                _ => Err(parts.next().unwrap_or_default().to_owned()),
            };
            (name, verdict)
        })
        .collect()
}

/// A folder of its own below the temp folder, removed when dropped.
struct Folder(PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn the_core_and_the_pinned_engine_give_each_head_the_same_verdict() {
    let cases: Vec<(&str, String)> = EXAMPLES
        .iter()
        .map(|(id, engine, fields)| (*id, case(id, engine, fields, r#"{"ask":"ok?"}"#)))
        .collect();
    same_verdicts("heads", &cases);
}

#[test]
fn the_core_and_the_pinned_engine_give_each_kept_value_the_same_verdict() {
    let cases: Vec<(&str, String)> = KEPT
        .iter()
        .map(|(id, engine, fields, steps)| (*id, case(id, engine, fields, steps)))
        .collect();
    same_verdicts("kept", &cases);
}

fn case(id: &str, engine: &str, fields: &str, steps: &str) -> String {
    format!(
        r#"{{"schema":"testing-case/1","kind":"case","id":"{id}","title":"T","engine":"{engine}",{fields}"steps":[{steps}]}}"#
    )
}

/// Each case (an id and its text) is valid in the core and in the engine, or invalid in both.
fn same_verdicts(what: &str, cases: &[(&str, String)]) {
    let engine = match pinned_checkout() {
        Ok(dir) => dir,
        Err(why) => {
            assert!(!required(), "TESTING_HUB_REQUIRE_ENGINE=1: {why}");
            eprintln!("skipped: {why}");
            return;
        }
    };
    let folder = Folder(std::env::temp_dir().join(format!(
        "testcase-core-verdicts-{what}-{}",
        std::process::id()
    )));
    let dir = &folder.0;
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).unwrap();
    for (id, text) in cases {
        std::fs::write(dir.join(format!("{id}.case.json")), text).unwrap();
    }
    let ids: Vec<&str> = cases.iter().map(|(id, _)| *id).collect();
    let ours = core_verdicts(dir, &ids);
    let theirs = engine_verdicts(&engine, dir);
    assert_eq!(
        ours.keys().collect::<Vec<_>>(),
        theirs.keys().collect::<Vec<_>>(),
        "the engine read other files than the examples"
    );
    let differ: Vec<String> = ours
        .iter()
        .filter(|(name, v)| v.is_ok() != theirs[*name].is_ok())
        .map(|(name, v)| {
            let say = |v: &Result<(), String>| match v {
                Ok(()) => "valid".to_owned(),
                Err(why) => format!("invalid ({why})"),
            };
            format!(
                "{name}: the core says {}, the engine {}",
                say(v),
                say(&theirs[name])
            )
        })
        .collect();
    assert!(
        differ.is_empty(),
        "the core and testing.nvim {} judge a case differently:\n{}",
        pinned(),
        differ.join("\n")
    );
    // both sides judge: the examples hold valid and invalid cases alike
    assert!(ours.values().any(Result::is_ok) && ours.values().any(Result::is_err));
}
