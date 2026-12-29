//! The routes of the test cases (`cases`, `cases/file`): the files of `TESTS/cases` of a repository, read with their
//! problems and written in the canonical form, against an engine in the process that names the root of a repository
//! for its key. No Neovim is needed.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use appkit_hub::engine::{CallFuture, Engine, EngineError, Method, Reply};
use appkit_hub::{HubStatus, Limits, RunningServer};
use appkit_scratch::Scratch;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use testing_hub::engine::Ask;
use testing_hub::Origins;

use crate::common;

use common::{get, post, session};

const HELLO: &str = include_str!("../fixtures/golden/hello.json");
const FLEET: &str = include_str!("../fixtures/golden/fleet.json");
const KEY: &str = "alpha.nvim-0123456789ab";

const SIGN_IN: &str = include_str!("../../../testcase-core/tests/fixtures/sign-in.case.json");
const LOGIN: &str = include_str!("../../../testcase-core/tests/fixtures/login.module.json");

/// A case with a problem in its second step (a field `keys` does not have), its first step not in the canonical form.
const BROKEN: &str = r#"{
  "schema": "testing-case/1",
  "kind": "case",
  "id": "broken",
  "title": "Broken",
  "engine": "rpc",
  "steps": [
    { "keys": "x" },
    {"keys":"y","speed":2}
  ]
}
"#;

struct Fixture {
    dir: Scratch,
}

impl Fixture {
    fn new() -> Self {
        let dir = Scratch::new("cases");
        let cases = dir.join("root").join("TESTS").join("cases");
        std::fs::create_dir_all(&cases).unwrap();
        std::fs::write(cases.join("sign-in.case.json"), SIGN_IN).unwrap();
        std::fs::write(cases.join("login.module.json"), LOGIN).unwrap();
        std::fs::write(cases.join("broken.case.json"), BROKEN).unwrap();
        std::fs::write(cases.join("torn.case.json"), "{").unwrap();
        std::fs::write(cases.join("README.md"), "not a case\n").unwrap();
        Self { dir }
    }

    fn root(&self) -> PathBuf {
        self.dir.join("root")
    }

    fn case(&self, name: &str) -> PathBuf {
        self.root().join("TESTS").join("cases").join(name)
    }
}

/// `hello` and `fleet` as the golden documents, `repo` in the local form with the root of the fixture for `KEY`, and
/// `cases` as given (`None`: an engine without the call, which refuses it), after five seconds when `slow` (as the
/// engine answers behind a scan of the fleet: one question at a time).
struct RootEngine {
    root: PathBuf,
    cases: Option<Value>,
    slow: bool,
}

impl Engine for RootEngine {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            let text = match method.as_str() {
                "hello" => HELLO.to_owned(),
                "fleet" => FLEET.to_owned(),
                "repo" => {
                    let params = params.cloned().unwrap_or(Value::Null);
                    if params["repo"] != KEY {
                        return Err(EngineError::Failed {
                            code: Some(2),
                            detail: "testing call: no repository".to_owned(),
                        });
                    }
                    json!({
                        "schema": "testing-export/1",
                        "kind": "repo",
                        "form": "local",
                        "repo": { "key": KEY, "name": "alpha.nvim", "root": self.root.display().to_string() },
                    })
                    .to_string()
                }
                "cases" => {
                    let params = params.cloned().unwrap_or(Value::Null);
                    assert_eq!(params, json!({ "repo": KEY }), "the request of cases");
                    if self.slow {
                        tokio::time::sleep(Duration::from_secs(5)).await;
                    }
                    match &self.cases {
                        Some(doc) => doc.to_string(),
                        None => {
                            return Err(EngineError::Failed {
                                code: Some(2),
                                detail: "testing call: unknown method cases".to_owned(),
                            })
                        }
                    }
                }
                other => panic!("the engine was asked {other}"),
            };
            Ok(Reply {
                kind: method.reply_kind().to_owned(),
                text,
            })
        })
    }
}

struct Hub {
    server: RunningServer,
    token: String,
}

async fn start_hub(fx: &Fixture) -> Hub {
    start_hub_with(fx, None, false).await
}

async fn start_hub_with(fx: &Fixture, cases: Option<Value>, slow: bool) -> Hub {
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = testing_hub::start(testing_hub::Start {
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits::default(),
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status: HubStatus {
            engine_ready: true,
            problem: None,
            capabilities: vec!["hello".into(), "fleet".into(), "repo".into()],
        },
        engine: Some(Arc::new(RootEngine {
            root: fx.root(),
            cases,
            slow,
        }) as Arc<dyn Engine>),
        ask: Ask::default(),
        origins: Origins::default(),
        watch: None,
        step: None,
        tasks_vault: None,
        ui: testing_hub::ui::UiFiles::none(),
        warm: false,
        phone: None,
        rerun: None,
        login: None,
        tasks_app: None,
        explain_send: None,
    })
    .await
    .expect("the hub starts");
    let token = session(&server, &control).await;
    Hub { server, token }
}

fn route(name: &str) -> String {
    testing_hub::IDENTITY.route(name)
}

fn digest(bytes: &[u8]) -> String {
    let sum = Sha256::digest(bytes);
    format!(
        "sha256:{}",
        sum.iter().map(|b| format!("{b:02x}")).collect::<String>()
    )
}

impl Hub {
    async fn get(&self, path: &str) -> appkit_testkit::wire::Reply {
        get(&self.server, path, Some(&self.token)).await
    }

    async fn file(&self, name: &str) -> appkit_testkit::wire::Reply {
        self.get(&format!("{}?key={KEY}&file={name}", route("cases/file")))
            .await
    }

    async fn write(&self, body: Value) -> appkit_testkit::wire::Reply {
        post(
            &self.server,
            &route("cases/file"),
            Some(&self.token),
            &body.to_string(),
        )
        .await
    }
}

/// No answer names the folder of the repository.
fn no_path(fx: &Fixture, body: &str) {
    let root = fx.root().display().to_string();
    for shown in [
        root.clone(),
        root.replace('\\', "/"),
        root.replace('\\', "\\\\"),
    ] {
        assert!(!body.contains(&shown), "a path in the answer: {body}");
    }
}

#[tokio::test]
async fn the_list_names_each_file_of_the_schema_with_its_problems_and_no_path() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let r = hub.get(&format!("{}?key={KEY}", route("cases"))).await;
    assert_eq!(r.status, 200, "{r:?}");
    no_path(&fx, &r.body);
    let files = r.json()["files"].clone();
    let names: Vec<&str> = files
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["file"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "broken.case.json",
            "login.module.json",
            "sign-in.case.json",
            "torn.case.json"
        ]
    );
    assert_eq!(files[0]["problems"], 1);
    assert_eq!(files[1]["kind"], "module");
    assert_eq!(files[2]["title"], "Sign in with a known user");
    assert_eq!(files[2]["engine"], "browser");
    assert_eq!(files[2]["problems"], 0);
    assert_eq!(files[2]["canonical"], true);
    // what differs from the last commit is not the listing's to say (cases/changed)
    assert!(
        files
            .as_array()
            .unwrap()
            .iter()
            .all(|f| f.get("changed").is_none()),
        "{files}"
    );
    assert!(
        files[3]["refused"]
            .as_str()
            .unwrap()
            .starts_with("not JSON"),
        "{files}"
    );
    // Another key: the engine knows none; a query that is no key never reaches it.
    let gone = hub
        .get(&format!("{}?key=gone.nvim-0123456789ab", route("cases")))
        .await;
    assert_eq!(gone.status, 404, "{gone:?}");
    for bad in [
        "",
        "?key=..",
        "?key=C:/td",
        "?root=x",
        "?key={KEY}&file=a.case.json",
    ] {
        let r = hub
            .get(&format!("{}{}", route("cases"), bad.replace("{KEY}", KEY)))
            .await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
}

/// The files that differ from the last commit, as the engine says, by name.
async fn changed_files(hub: &Hub) -> Value {
    let r = hub
        .get(&format!("{}?key={KEY}", route("cases/changed")))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.json()["kind"], "hub.cases-changed", "{r:?}");
    r.json()["files"].clone()
}

#[tokio::test]
async fn the_engine_says_which_files_differ_from_the_last_commit() {
    let fx = Fixture::new();
    let doc = json!({
        "schema": "testing-export/1", "kind": "cases", "form": "export", "repo": KEY,
        "files": [
            { "file": "broken.case.json", "state": "modified" },
            { "file": "gone.case.json", "state": "deleted" },
            { "file": "sign-in.case.json", "state": "new" },
        ],
    });
    let hub = start_hub_with(&fx, Some(doc), false).await;
    assert_eq!(
        changed_files(&hub).await,
        json!(["broken.case.json", "sign-in.case.json"])
    );
    // Another key: the engine knows none; a query that is no key never reaches it.
    let gone = hub
        .get(&format!(
            "{}?key=gone.nvim-0123456789ab",
            route("cases/changed")
        ))
        .await;
    assert_eq!(gone.status, 404, "{gone:?}");
    for bad in ["", "?key=..", "?root=x"] {
        let r = hub.get(&format!("{}{}", route("cases/changed"), bad)).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
    // a document of another kind is no word on the files, nor is an engine without the call
    let fx = Fixture::new();
    let hub = start_hub_with(&fx, Some(json!({ "kind": "repo", "files": [] })), false).await;
    assert_eq!(changed_files(&hub).await, Value::Null);
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    assert_eq!(changed_files(&hub).await, Value::Null);
}

/// The engine answers one question at a time: the files of the tree do not wait for its word on git.
#[tokio::test]
async fn the_files_of_the_tree_do_not_wait_for_the_engine() {
    let fx = Fixture::new();
    let doc = json!({ "kind": "cases", "files": [{ "file": "broken.case.json", "state": "new" }] });
    let hub = start_hub_with(&fx, Some(doc), true).await;
    let started = std::time::Instant::now();
    let r = hub.get(&format!("{}?key={KEY}", route("cases"))).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "the listing waited {:?} for the engine",
        started.elapsed()
    );
    assert_eq!(changed_files(&hub).await, json!(["broken.case.json"]));
}

#[tokio::test]
async fn a_file_comes_with_its_problems_by_step_and_field_and_its_digest() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let r = hub.file("broken.case.json").await;
    assert_eq!(r.status, 200, "{r:?}");
    no_path(&fx, &r.body);
    let doc = r.json();
    assert_eq!(doc["digest"], digest(BROKEN.as_bytes()));
    assert_eq!(doc["doc"]["id"], "broken");
    assert_eq!(
        doc["problems"],
        json!([{
            "file": "broken.case.json", "step": 2, "field": "speed", "at": "steps[2].speed",
            "message": "unknown field of a keys step",
        }])
    );
    // the canonical form writes a step as compact JSON: `{ "keys": "x" }` is not
    assert_eq!(doc["canonical"], false);
    let clean = hub.file("sign-in.case.json").await.json();
    assert_eq!(clean["problems"], json!([]));
    assert_eq!(clean["canonical"], true);
    let torn = hub.file("torn.case.json").await.json();
    assert!(torn["doc"].is_null());
    assert!(torn["refused"]["message"]
        .as_str()
        .unwrap()
        .starts_with("not JSON"));
    assert_eq!(hub.file("nope.case.json").await.status, 404);
    for bad in [
        "../secret.case.json",
        "..%2Fsecret.case.json",
        "a.sheet.lua",
        "README.md",
    ] {
        assert_eq!(hub.file(bad).await.status, 400, "{bad}");
    }
}

#[tokio::test]
async fn a_write_is_canonical_checked_and_refused_when_the_file_changed_since() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let doc = json!({
        "schema": "testing-case/1", "kind": "case", "id": "new", "title": "New", "engine": "browser",
        "steps": [{"fill": {"module": "login", "target": "user"}, "value": "me"}, {"click": "#go", "speed": 1}],
    });
    // a new file: digest null
    let r = hub
        .write(json!({ "key": KEY, "file": "new.case.json", "digest": null, "doc": doc }))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    no_path(&fx, &r.body);
    let written = std::fs::read(fx.case("new.case.json")).unwrap();
    assert_eq!(r.json()["digest"], digest(&written));
    let text = String::from_utf8(written).unwrap();
    assert!(
        text.contains(
            "    {\"fill\":{\"module\":\"login\",\"target\":\"user\"},\"value\":\"me\"},\n"
        ),
        "{text}"
    );
    // the step with a field `click` does not have is written, and named
    assert_eq!(r.json()["problems"][0]["at"], "steps[2].speed");
    let first = r.json()["digest"].clone();

    // written again on what the page read: fine
    let again = hub
        .write(json!({ "key": KEY, "file": "new.case.json", "digest": first, "doc": doc }))
        .await;
    assert_eq!(again.status, 200, "{again:?}");

    // the file changed meanwhile (the editor of the person): 409, nothing written
    std::fs::write(fx.case("new.case.json"), "{}\n").unwrap();
    let stale = hub
        .write(json!({ "key": KEY, "file": "new.case.json", "digest": first, "doc": doc }))
        .await;
    assert_eq!(stale.status, 409, "{stale:?}");
    assert_eq!(stale.json()["digest"], digest(b"{}\n"));
    assert_eq!(
        std::fs::read_to_string(fx.case("new.case.json")).unwrap(),
        "{}\n"
    );
    // a new file that is there already: 409 too
    let there = hub
        .write(
            json!({ "key": KEY, "file": "sign-in.case.json", "digest": null,
            "doc": serde_json::from_str::<Value>(SIGN_IN).unwrap() }),
        )
        .await;
    assert_eq!(there.status, 409, "{there:?}");
    assert_eq!(
        std::fs::read_to_string(fx.case("sign-in.case.json")).unwrap(),
        SIGN_IN
    );

    // the id does not fit the name: 422, nothing written
    let r = hub
        .write(json!({ "key": KEY, "file": "other.case.json", "digest": null, "doc": doc }))
        .await;
    assert_eq!(r.status, 422, "{r:?}");
    assert_eq!(r.json()["problems"][0]["field"], "id");
    assert!(!fx.case("other.case.json").exists());

    // what the route does not take
    for body in [
        json!({ "key": KEY, "file": "../x.case.json", "digest": null, "doc": doc }),
        json!({ "key": KEY, "file": "new.case.json", "doc": doc }),
        json!({ "key": KEY, "file": "new.case.json", "digest": null, "doc": "text" }),
        json!({ "key": KEY, "file": "new.case.json", "digest": null, "doc": doc, "path": "C:/" }),
        json!({ "key": "C:/td", "file": "new.case.json", "digest": null, "doc": doc }),
    ] {
        let r = hub.write(body.clone()).await;
        assert_eq!(r.status, 400, "{body}: {r:?}");
    }
    // no file of its own is left beside them
    let left: Vec<String> = std::fs::read_dir(fx.root().join("TESTS").join("cases"))
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.ends_with(".tmp"))
        .collect();
    assert!(left.is_empty(), "{left:?}");
}

#[tokio::test]
async fn a_write_makes_the_folder_of_the_cases_when_there_is_none() {
    let fx = Fixture::new();
    std::fs::remove_dir_all(fx.root().join("TESTS")).unwrap();
    let hub = start_hub(&fx).await;
    let listed = hub.get(&format!("{}?key={KEY}", route("cases"))).await;
    assert_eq!(listed.json()["files"], json!([]));
    let r = hub
        .write(
            json!({ "key": KEY, "file": "sign-in.case.json", "digest": null,
            "doc": serde_json::from_str::<Value>(SIGN_IN).unwrap() }),
        )
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    // the example is canonical: written back byte for byte
    assert_eq!(
        std::fs::read_to_string(fx.case("sign-in.case.json")).unwrap(),
        SIGN_IN
    );
}

#[tokio::test]
async fn a_folder_with_the_name_of_a_case_is_no_case_and_a_large_file_is_refused_unread() {
    let fx = Fixture::new();
    std::fs::create_dir(fx.case("folder.case.json")).unwrap();
    let big = format!("{{\"pad\":\"{}\"}}", "x".repeat(1024 * 1024));
    std::fs::write(fx.case("big.case.json"), &big).unwrap();
    let hub = start_hub(&fx).await;
    // the list leaves the folder out
    let listed = hub.get(&format!("{}?key={KEY}", route("cases"))).await;
    assert!(!listed.body.contains("folder.case.json"), "{}", listed.body);
    // a read does not follow it, a write does not replace it
    assert_eq!(hub.file("folder.case.json").await.status, 404);
    let r = hub
        .write(
            json!({ "key": KEY, "file": "folder.case.json", "digest": null,
            "doc": { "schema": "testing-case/1", "kind": "case", "id": "folder", "title": "F",
                     "engine": "rpc", "steps": [{"keys": "x"}] } }),
        )
        .await;
    assert_eq!(r.status, 422, "{r:?}");
    assert!(fx.case("folder.case.json").is_dir());
    // a file over the limit is named with its digest, not read as a document
    let r = hub.file("big.case.json").await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.json()["digest"], digest(big.as_bytes()));
    assert_eq!(r.json()["refused"]["message"], "larger than 1048576 bytes");
}

impl Hub {
    async fn send(&self, name: &str, body: Value) -> appkit_testkit::wire::Reply {
        post(
            &self.server,
            &route(name),
            Some(&self.token),
            &body.to_string(),
        )
        .await
    }
}

#[tokio::test]
async fn the_catalog_of_an_engine_offers_its_actions_and_no_other() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let r = hub
        .get(&format!("{}?engine=browser", route("cases/catalog")))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc = r.json();
    assert_eq!(doc["kind"], "hub.case-catalog");
    let actions: Vec<&str> = doc["steps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["action"].as_str().unwrap())
        .collect();
    assert!(actions.contains(&"fill"), "{actions:?}");
    assert!(!actions.contains(&"keys"), "{actions:?}");
    assert_eq!(
        hub.get(&format!("{}?engine=nope", route("cases/catalog")))
            .await
            .status,
        404
    );
    for bad in ["", "?engine=", "?engine=browser&x=1", "?x=browser"] {
        let r = hub.get(&format!("{}{bad}", route("cases/catalog"))).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
}

#[tokio::test]
async fn a_check_names_the_problems_and_writes_nothing() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let doc = json!({
        "schema": "testing-case/1", "kind": "case", "id": "draft", "title": "Draft", "engine": "browser",
        "steps": [{"fill": {"module": "login", "target": "nope"}, "value": "me"}, {"click": ""}],
    });
    let r = hub
        .send(
            "cases/check",
            json!({ "key": KEY, "file": "draft.case.json", "doc": doc }),
        )
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    no_path(&fx, &r.body);
    let checked = r.json();
    let at: Vec<&str> = checked["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["at"].as_str().unwrap())
        .collect();
    assert!(at.contains(&"steps[1].fill"), "{at:?}");
    assert!(r.json()["refused"].is_null());
    assert!(!fx.case("draft.case.json").exists());
    // a head that does not fit the name is refused, as a write would refuse it
    let r = hub
        .send(
            "cases/check",
            json!({ "key": KEY, "file": "other.case.json", "doc": doc }),
        )
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.json()["refused"]["field"], "id");
    let r = hub
        .send(
            "cases/check",
            json!({ "key": KEY, "file": "../x.case.json", "doc": doc }),
        )
        .await;
    assert_eq!(r.status, 400, "{r:?}");
}

#[tokio::test]
async fn a_module_renamed_takes_the_cases_that_use_it_along() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let was = digest(LOGIN.as_bytes());
    let r = hub
        .send(
            "cases/rename",
            json!({ "key": KEY, "file": "login.module.json", "digest": was, "to": "sign-in-form" }),
        )
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    no_path(&fx, &r.body);
    assert_eq!(r.json()["to"], "sign-in-form.module.json");
    assert_eq!(r.json()["along"], json!(["sign-in.case.json"]));
    assert!(!fx.case("login.module.json").exists());
    let module = std::fs::read(fx.case("sign-in-form.module.json")).unwrap();
    assert_eq!(r.json()["digest"], digest(&module));
    let case = std::fs::read_to_string(fx.case("sign-in.case.json")).unwrap();
    assert!(case.contains("\"module\":\"sign-in-form\""), "{case}");
    assert!(!case.contains("\"module\":\"login\""), "{case}");
    // the case checks clean against the renamed module
    let read = hub.file("sign-in.case.json").await;
    assert_eq!(read.json()["problems"], json!([]), "{read:?}");
}

#[tokio::test]
async fn a_rename_refuses_a_stale_digest_a_taken_name_and_a_bad_id() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let was = digest(SIGN_IN.as_bytes());
    let send = |file: &'static str, digest: String, to: &'static str| json!({ "key": KEY, "file": file, "digest": digest, "to": to });
    let stale = hub
        .send(
            "cases/rename",
            send("sign-in.case.json", digest(b"x"), "other"),
        )
        .await;
    assert_eq!(stale.status, 409, "{stale:?}");
    assert_eq!(stale.json()["digest"], was);
    let taken = hub
        .send(
            "cases/rename",
            send("sign-in.case.json", was.clone(), "broken"),
        )
        .await;
    assert_eq!(taken.status, 409, "{taken:?}");
    assert_eq!(taken.json()["error"]["code"], "taken");
    let bad = hub
        .send(
            "cases/rename",
            send("sign-in.case.json", was.clone(), "../x"),
        )
        .await;
    assert_eq!(bad.status, 422, "{bad:?}");
    let gone = hub
        .send("cases/rename", send("gone.case.json", was.clone(), "x"))
        .await;
    assert_eq!(gone.status, 404, "{gone:?}");
    // a file that does not decode cannot be renamed
    let torn = hub
        .send(
            "cases/rename",
            send("torn.case.json", digest(b"{"), "mended"),
        )
        .await;
    assert_eq!(torn.status, 422, "{torn:?}");
    assert_eq!(
        std::fs::read_to_string(fx.case("sign-in.case.json")).unwrap(),
        SIGN_IN
    );
    // a rename in case only leaves one file of the new name
    let r = hub
        .send("cases/rename", send("sign-in.case.json", was, "Sign-in"))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    let names: Vec<String> = std::fs::read_dir(fx.root().join("TESTS").join("cases"))
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.eq_ignore_ascii_case("sign-in.case.json"))
        .collect();
    assert_eq!(names, ["Sign-in.case.json"]);
}

#[tokio::test]
async fn a_delete_takes_the_file_away_only_when_it_is_the_one_read() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let body = |digest: String| json!({ "key": KEY, "file": "broken.case.json", "digest": digest });
    let stale = hub.send("cases/delete", body(digest(b"other"))).await;
    assert_eq!(stale.status, 409, "{stale:?}");
    assert!(fx.case("broken.case.json").exists());
    let missing_digest = hub
        .send(
            "cases/delete",
            json!({ "key": KEY, "file": "broken.case.json" }),
        )
        .await;
    assert_eq!(missing_digest.status, 400, "{missing_digest:?}");
    let r = hub
        .send("cases/delete", body(digest(BROKEN.as_bytes())))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    assert!(!fx.case("broken.case.json").exists());
    let again = hub
        .send("cases/delete", body(digest(BROKEN.as_bytes())))
        .await;
    assert_eq!(again.status, 404, "{again:?}");
}

#[tokio::test]
async fn a_rename_does_not_write_over_a_file_of_the_new_name_that_does_not_decode() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let r = hub
        .send(
            "cases/rename",
            json!({ "key": KEY, "file": "sign-in.case.json", "digest": digest(SIGN_IN.as_bytes()), "to": "torn" }),
        )
        .await;
    assert_eq!(r.status, 409, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "taken");
    assert_eq!(
        std::fs::read_to_string(fx.case("torn.case.json")).unwrap(),
        "{"
    );
    assert_eq!(
        std::fs::read_to_string(fx.case("sign-in.case.json")).unwrap(),
        SIGN_IN
    );
}

#[tokio::test]
async fn a_sheet_is_written_only_of_a_case_as_it_was_read_and_needs_an_engine() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    let sum = digest(SIGN_IN.as_bytes());
    for (body, status) in [
        // the target is no choice of the request, and only a case has a sheet
        (
            json!({ "key": KEY, "file": "sign-in.case.json", "digest": sum, "out": "x.sheet.lua" }),
            400,
        ),
        (
            json!({ "key": KEY, "file": "login.module.json", "digest": digest(LOGIN.as_bytes()) }),
            400,
        ),
        (
            json!({ "key": KEY, "file": "../sign-in.case.json", "digest": sum }),
            400,
        ),
        (json!({ "key": KEY, "file": "sign-in.case.json" }), 400),
        (
            json!({ "key": KEY, "file": "nobody.case.json", "digest": sum }),
            404,
        ),
        (
            json!({ "key": KEY, "file": "sign-in.case.json", "digest": digest(b"other") }),
            409,
        ),
        (
            json!({ "key": KEY, "file": "sign-in.case.json", "digest": sum }),
            503,
        ),
    ] {
        let r = hub.send("cases/lua", body.clone()).await;
        assert_eq!(r.status, status, "{body}: {r:?}");
        no_path(&fx, &r.body);
    }
    // a folder made for the sheet is taken away again when none was written
    let sheets = fx.root().join("TESTS").join("sheets");
    assert!(!sheets.exists());
    // something else in the place of the folder is not written into
    std::fs::write(&sheets, "a file").unwrap();
    let r = hub
        .send(
            "cases/lua",
            json!({ "key": KEY, "file": "sign-in.case.json", "digest": sum }),
        )
        .await;
    assert_eq!(r.status, 422, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "refused");
}

#[tokio::test]
async fn a_scan_takes_an_app_or_an_address_and_nothing_else_and_needs_an_engine() {
    let fx = Fixture::new();
    let hub = start_hub(&fx).await;
    for body in [
        json!({ "key": KEY }),
        json!({ "key": KEY, "open": "file:///etc/passwd" }),
        json!({ "key": KEY, "open": "--root=/" }),
        json!({ "key": KEY, "open": "${link}settings" }),
        json!({ "key": KEY, "app": "-x" }),
        json!({ "key": KEY, "app": "demo", "root": "/elsewhere" }),
        json!({ "key": KEY, "open": 7 }),
        json!({ "key": "../alpha", "open": "http://localhost/" }),
        // an engine the engine has not, and a window that is not the window of an app
        json!({ "key": KEY, "app": "demo", "engine": "rpc" }),
        json!({ "key": KEY, "app": "demo", "engine": 7 }),
        json!({ "key": KEY, "engine": "desktop" }),
        json!({ "key": KEY, "open": "http://localhost/", "engine": "desktop" }),
        json!({ "key": KEY, "app": "demo", "open": "${link}settings", "engine": "webview" }),
        // a running window stands alone, and its id is one
        json!({ "key": KEY, "window": "7:42", "app": "demo" }),
        json!({ "key": KEY, "window": "7:42", "engine": "desktop" }),
        json!({ "key": KEY, "window": "--trust" }),
        json!({ "key": KEY, "window": 7 }),
        json!({ "key": KEY, "window": "7:42", "pick": "yes" }),
        json!({ "key": KEY, "pick": true }),
        json!({ "key": KEY, "app": "demo", "pick": true }),
    ] {
        let r = hub.send("cases/scan", body.clone()).await;
        assert_eq!(r.status, 400, "{body}: {r:?}");
        no_path(&fx, &r.body);
    }
    // a request of the right shape, and a hub without the program of the engine: nothing to scan with
    for body in [
        json!({ "key": KEY, "open": "http://localhost:5173/" }),
        json!({ "key": KEY, "app": "demo", "open": "${link}settings" }),
        json!({ "key": KEY, "open": "http://localhost:5173/", "engine": "browser" }),
        json!({ "key": KEY, "app": "demo", "engine": "desktop" }),
        json!({ "key": KEY, "app": "demo", "engine": "webview" }),
        json!({ "key": KEY, "window": "7:42" }),
        json!({ "key": KEY, "window": "7:42", "pick": true }),
    ] {
        let r = hub.send("cases/scan", body.clone()).await;
        assert_eq!(r.status, 503, "{body}: {r:?}");
        assert_eq!(r.json()["error"]["code"], "unavailable", "{r:?}");
    }
    let list = route("cases/windows");
    for (query, status) in [
        ("", 400),
        ("?key=../alpha", 400),
        ("?key=beta.nvim&all=1", 400),
    ] {
        let r = hub.get(&format!("{list}{query}")).await;
        assert_eq!(r.status, status, "{query}: {r:?}");
    }
    let r = hub.get(&format!("{list}?key={KEY}")).await;
    assert_eq!(r.status, 503, "{r:?}");
}
