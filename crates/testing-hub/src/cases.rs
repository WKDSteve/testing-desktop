//! The test cases of a repository for the editor (`testing-case/1`, `TESTS/cases/` of the repository), read and
//! written through the core of `testcase-core`: every answer carries the problems of a file with their step and field,
//! as testing.nvim names them, and a file is only ever written in the canonical form.
//!
//! - `GET /api/testing/cases?key=<key>`: the files of the folder, each with its kind, id, title, engine and the
//!   number of its problems; a file that is no file of the schema says why.
//! - `GET /api/testing/cases/file?key=<key>&file=<name>`: one file: its document, its problems, whether it is in the
//!   canonical form, and its `digest`.
//! - `POST /api/testing/cases/file` `{ "key", "file", "digest", "doc" }`: write the document as that file, in the
//!   canonical form. `digest` is the one the page read (`null` for a new file): a file changed since (in the editor of
//!   the person, by another page) is `409` with the digest it has now, and nothing is written. A document whose head
//!   is wrong (schema, kind, id, a name that does not fit) is `422` and not written; one with problems in its steps
//!   is written (the editor saves a case while it is made) and the answer names them.
//! - `GET /api/testing/cases/catalog?engine=<engine>`: the actions a case of that engine takes, each with its fields
//!   as that engine takes them (`testcase_core::edit::for_engine`): what the dropdowns of the editor offer.
//! - `POST /api/testing/cases/check` `{ "key", "file", "doc" }`: the problems the document would have as that file,
//!   written nowhere: the page marks what is wrong before anything is saved.
//! - `POST /api/testing/cases/rename` `{ "key", "file", "digest", "to" }`: the file under the id `to`, and every file
//!   that names it (a list that runs the case, a case whose steps use the module) changed along (`edit::rename`).
//! - `POST /api/testing/cases/delete` `{ "key", "file", "digest" }`: take the file away. Both refuse a file that
//!   changed since it was read (`409`), as a write does.
//!
//! A file is named by its plain name (`<id>.case.json`, `.module.json`, `.list.json`): no folder, no path, nothing
//! escaped. No answer names a folder of the machine. The steps are checked against the catalog of the engine of
//! `engine.lock` (`Catalog::pinned`). PC only: no phone reaches these routes (`phone::DEVICE_ROUTES`).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use appkit_core::fs;
use appkit_hub::{error_body, json_response};
use axum::body::Bytes;
use axum::extract::{RawQuery, State};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use testcase_core::check::{self, Kind, Problem, MAX_BYTES};
use testcase_core::{canonical, edit, Catalog};

use crate::engine::{Ask, Calls};
use crate::launch::{ScanError, ScanOf, SheetError, WindowOf};
use crate::routes::Shared;
use crate::stepping::root_of;

/// Held while a file is written.
static WRITING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The largest body of a write: a file of the largest size, escaped, and the rest of the request.
const MAX_BODY: usize = 2 * MAX_BYTES + 4096;

/// The folder of the cases below the root of a repository.
fn folder(root: &Path) -> PathBuf {
    root.join("TESTS").join("cases")
}

/// `sha256:<hex>` of a file's bytes.
fn digest(bytes: &[u8]) -> String {
    let sum = Sha256::digest(bytes);
    let mut out = String::from("sha256:");
    for b in sum {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// What is at the place of a file: a plain file with its length and the digest of its bytes (read in pieces, never
/// whole), nothing, or something else (a link, a folder), which is no file of the cases: the list leaves it out, a
/// read does not follow it and a write does not replace it.
enum Place {
    File(u64, String),
    Missing,
    Other,
}

fn place(path: &Path) -> std::io::Result<Place> {
    use std::io::Read as _;
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Place::Missing),
        Err(e) => return Err(e),
    };
    if !meta.is_file() {
        return Ok(Place::Other);
    }
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let mut out = String::from("sha256:");
    for b in hasher.finalize() {
        out.push_str(&format!("{b:02x}"));
    }
    Ok(Place::File(meta.len(), out))
}

/// A problem as the page gets it: where (step from 1, field) and what; the file is the one asked for.
fn problem_json(p: &Problem) -> Value {
    p.json()
}

/// The query of these routes: `key` (a key of the fleet) and, for one file, `file` (a plain file name of the schema).
fn query_of(
    query: Option<&str>,
    with_file: bool,
) -> Result<(String, Option<String>), &'static str> {
    let query = query.filter(|q| !q.is_empty()).ok_or("key is missing")?;
    let (mut key, mut file) = (None, None);
    for pair in query.split('&') {
        let (name, value) = pair.split_once('=').ok_or("a query part has no value")?;
        let slot = match name {
            "key" => &mut key,
            "file" if with_file => &mut file,
            _ => return Err("unknown query parameter"),
        };
        if slot.replace(value).is_some() {
            return Err("a query parameter is given twice");
        }
    }
    let key = key.ok_or("key is missing")?;
    if !crate::engine::is_repo_key(key) {
        return Err("key is not a key of the fleet");
    }
    let file = match (with_file, file) {
        (false, _) => None,
        (true, None) => return Err("file is missing"),
        (true, Some(f)) if Kind::of_file(f).is_none() => {
            return Err("file is not <id>.case.json, <id>.module.json or <id>.list.json");
        }
        (true, Some(f)) => Some(f.to_owned()),
    };
    Ok((key.to_owned(), file))
}

fn bad_query(why: &str) -> Response {
    error_body(StatusCode::BAD_REQUEST, "bad_query", why)
}

fn unreadable() -> Response {
    error_body(
        StatusCode::INTERNAL_SERVER_ERROR,
        "unreadable",
        "the folder of the cases cannot be read",
    )
}

/// One row of the list: what the file is, or why it is none.
fn row(dir: &Path, name: &str, catalog: &Catalog) -> Value {
    match check::load(&dir.join(name), catalog) {
        Ok(loaded) => {
            let text = |k: &str| loaded.doc.get(k).and_then(Value::as_str).map(str::to_owned);
            json!({
                "file": name,
                "kind": loaded.kind.word(),
                "id": text("id"),
                "title": text("title"),
                "engine": text("engine"),
                "problems": loaded.problems.len(),
                "canonical": loaded.canonical,
            })
        }
        Err(p) => json!({ "file": name, "refused": p.message }),
    }
}

/// The rows of the folder, by name; no folder is no file.
fn list(dir: &Path) -> std::io::Result<Vec<Value>> {
    let catalog = Catalog::pinned();
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| Kind::of_file(n).is_some())
        .collect();
    names.sort();
    Ok(names.iter().map(|n| row(dir, n, &catalog)).collect())
}

/// The engine's answer on the files of `TESTS/cases` (`testing call cases`): what differs from the last commit, and
/// the last result of each case that `testing sheets run` ran. `None` when it cannot say (an engine without the call,
/// git that ran out of time): then no row says anything, rather than every row "committed".
///
/// The results are read in the state folder of the hub's settings, where the runs the hub starts keep them
/// (`--state-dir`, [`crate::launch::What::args`]); by default it is `stdpath('state')` of the hub's environment, where
/// a run from a terminal keeps them too. Not the engine's own: the engine of the hub's questions has a smaller
/// environment.
async fn cases_of(st: &Shared, key: &str) -> Option<Value> {
    let rt = st.rt();
    let engine = rt.engine.as_ref()?;
    let reply = engine
        .call(Calls::Cases, Some(&Ask::cases(key, rt.launch.state_dir())))
        .await
        .ok()?;
    let doc: Value = serde_json::from_str(&reply.text).ok()?;
    (doc["kind"] == "cases").then_some(doc)
}

/// The names of a `cases` document of the engine that differ and are there.
fn changed_in(doc: &Value) -> Option<HashSet<String>> {
    if doc["kind"] != "cases" {
        return None;
    }
    Some(
        doc["files"]
            .as_array()?
            .iter()
            .filter(|f| matches!(f["state"].as_str(), Some("modified" | "new")))
            .filter_map(|f| f["file"].as_str().map(str::to_owned))
            .collect(),
    )
}

/// The feature catalog of a `cases` document of the engine (`TESTS/sheets/features.lua`): the id and the title of each
/// entry, in its order. `None`: the repository has none, or the engine does not say it.
fn features_in(doc: &Value) -> Option<Vec<Value>> {
    if doc["kind"] != "cases" {
        return None;
    }
    Some(
        doc["features"]
            .as_array()?
            .iter()
            .filter_map(|f| Some(json!({ "id": f["id"].as_str()?, "title": f["title"].as_str()? })))
            .collect(),
    )
}

/// The longest message of a result the hub passes on (the engine gives the first line of a failure).
const MAX_MESSAGE: usize = 500;

/// A file below `TESTS/cases` as the engine names it: a relative path with `/`, no part that leaves the folder.
fn is_case_path(file: &str) -> bool {
    (1..=500).contains(&file.len())
        && !file.contains(['\\', ':'])
        && file
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

/// The last result of each case from a `cases` document of the engine (`results`): `file`, `id`, `status`, `ts`,
/// `duration_ms` and, where there is one, `message` (cut at [`MAX_MESSAGE`] bytes). An entry that is not of the
/// contract is left out. `None` for a document without `results` (an engine before them): the page then says nothing
/// of past runs, rather than "never ran".
fn results_in(doc: &Value) -> Option<Vec<Value>> {
    if doc["kind"] != "cases" {
        return None;
    }
    let plain = |id: &str| {
        (1..=200).contains(&id.len())
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    };
    Some(
        doc["results"]
            .as_array()?
            .iter()
            .filter_map(|r| {
                let file = r["file"].as_str().filter(|f| is_case_path(f))?;
                let id = r["id"].as_str().filter(|id| plain(id))?;
                let status = r["status"]
                    .as_str()
                    .filter(|w| matches!(*w, "pass" | "fail" | "skip"))?;
                let ts = r["ts"].as_str().filter(|t| (1..=40).contains(&t.len()))?;
                let duration = r["duration_ms"].as_u64()?;
                let mut out = json!({
                    "file": file, "id": id, "status": status, "ts": ts, "duration_ms": duration,
                });
                if let Some(message) = r["message"].as_str() {
                    let mut end = message.len().min(MAX_MESSAGE);
                    while !message.is_char_boundary(end) {
                        end -= 1;
                    }
                    out["message"] = json!(&message[..end]);
                }
                Some(out)
            })
            .collect(),
    )
}

/// `GET /api/testing/cases?key=<key>`: the files of the folder, read by the hub alone. What differs from the last
/// commit is the engine's to say ([`changed`]): the engine answers one question at a time, so the tree does not wait
/// behind a scan of the fleet for it.
pub(crate) async fn cases(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let (key, _) = match query_of(query.as_deref(), false) {
        Ok(q) => q,
        Err(why) => return bad_query(why),
    };
    let root = match root_of(&st, &key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    match tokio::task::spawn_blocking(move || list(&folder(&root))).await {
        Ok(Ok(files)) => json_response(
            StatusCode::OK,
            json!({ "schema": 1, "kind": "hub.cases", "key": key, "files": files }).to_string(),
            None,
        ),
        Ok(Err(e)) => {
            eprintln!("cases: the folder of the cases cannot be read: {e}");
            unreadable()
        }
        Err(_) => unreadable(),
    }
}

/// `GET /api/testing/cases/changed?key=<key>`: the files of `TESTS/cases` that differ from the last commit (changed
/// or new), as the engine says (`testing call cases`), the last result of each case that ran ([`results_in`]) and the
/// functionalities a case can name in `feature` ([`features_in`]); each is `null` when the engine did not say it.
pub(crate) async fn changed(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let (key, _) = match query_of(query.as_deref(), false) {
        Ok(q) => q,
        Err(why) => return bad_query(why),
    };
    if let Err(r) = root_of(&st, &key).await {
        return *r;
    }
    let doc = cases_of(&st, &key).await;
    let files = doc.as_ref().and_then(changed_in).map(|set| {
        let mut names: Vec<String> = set.into_iter().collect();
        names.sort();
        names
    });
    let results = doc.as_ref().and_then(results_in);
    let features = doc.as_ref().and_then(features_in);
    json_response(
        StatusCode::OK,
        json!({ "schema": 1, "kind": "hub.cases-changed", "key": key, "files": files, "results": results,
            "features": features })
        .to_string(),
        None,
    )
}

/// What a read of one file found.
enum Read {
    Missing,
    Refused(String, Problem),
    Loaded(String, check::Loaded),
}

fn read_one(dir: &Path, name: &str) -> std::io::Result<Read> {
    let path = dir.join(name);
    let refused = |sum: String, message: String| {
        Read::Refused(
            sum,
            Problem {
                file: name.to_owned(),
                step: None,
                field: None,
                message,
            },
        )
    };
    let (len, sum) = match place(&path)? {
        Place::File(len, sum) => (len, sum),
        Place::Missing | Place::Other => return Ok(Read::Missing),
    };
    if len > MAX_BYTES as u64 {
        return Ok(refused(sum, format!("larger than {MAX_BYTES} bytes")));
    }
    let Ok(text) = String::from_utf8(std::fs::read(&path)?) else {
        return Ok(refused(sum, "not UTF-8".to_owned()));
    };
    Ok(
        match check::check_text(&text, name, Some(dir), &Catalog::pinned()) {
            Ok(loaded) => Read::Loaded(sum, loaded),
            Err(p) => Read::Refused(sum, p),
        },
    )
}

/// `GET /api/testing/cases/file?key=<key>&file=<name>`.
pub(crate) async fn file(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let (key, Some(name)) = (match query_of(query.as_deref(), true) {
        Ok(q) => q,
        Err(why) => return bad_query(why),
    }) else {
        return bad_query("file is missing");
    };
    let root = match root_of(&st, &key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let asked = name.clone();
    let read = tokio::task::spawn_blocking(move || read_one(&folder(&root), &asked)).await;
    let body = match read {
        Ok(Ok(Read::Missing)) => {
            return error_body(StatusCode::NOT_FOUND, "not_found", "no such file");
        }
        Ok(Ok(Read::Refused(sum, p))) => json!({
            "schema": 1, "kind": "hub.case-file", "key": key, "file": name, "digest": sum,
            "doc": null, "refused": problem_json(&p), "problems": [], "canonical": false,
        }),
        Ok(Ok(Read::Loaded(sum, loaded))) => json!({
            "schema": 1, "kind": "hub.case-file", "key": key, "file": name, "digest": sum,
            "doc": Value::Object(loaded.doc), "refused": null,
            "problems": loaded.problems.iter().map(problem_json).collect::<Vec<_>>(),
            "canonical": loaded.canonical,
        }),
        Ok(Err(e)) => {
            eprintln!("cases: a file of the cases cannot be read: {e}");
            return unreadable();
        }
        Err(_) => return unreadable(),
    };
    json_response(StatusCode::OK, body.to_string(), None)
}

/// What a write did.
enum Wrote {
    Done(String, Vec<Problem>),
    Changed(Option<String>),
    Refused(Problem),
}

/// Write `doc` as `name` in `dir` when the file there still has the digest `was` (`None`: no file yet).
fn write_one(
    dir: &Path,
    name: &str,
    was: Option<&str>,
    doc: &Map<String, Value>,
) -> std::io::Result<Wrote> {
    // one write at a time: between the look at the digest and the rename no other write of this hub comes
    let _one = WRITING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let catalog = Catalog::pinned();
    let text = canonical::encode(doc, &catalog);
    let loaded = match check::check_text(&text, name, Some(dir), &catalog) {
        Ok(loaded) => loaded,
        Err(p) => return Ok(Wrote::Refused(p)),
    };
    let path = dir.join(name);
    let now = match place(&path)? {
        Place::File(_, sum) => Some(sum),
        Place::Missing => None,
        Place::Other => {
            return Ok(Wrote::Refused(Problem {
                file: name.to_owned(),
                step: None,
                field: None,
                message: "is a link or a folder, not a file of the cases".to_owned(),
            }));
        }
    };
    if now.as_deref() != was {
        return Ok(Wrote::Changed(now));
    }
    std::fs::create_dir_all(dir)?;
    if !put(&path, was.is_none(), text.as_bytes())? {
        let now = match place(&path)? {
            Place::File(_, sum) => Some(sum),
            Place::Missing | Place::Other => None,
        };
        return Ok(Wrote::Changed(now));
    }
    Ok(Wrote::Done(digest(text.as_bytes()), loaded.problems))
}

/// Put `bytes` at `path`. As a `new` file it is only ever made, never put over one that is there: another program may
/// have made it since the hub looked. `false` when one is there; it stays as it is.
fn put(path: &Path, new: bool, bytes: &[u8]) -> std::io::Result<bool> {
    use std::io::Write as _;
    if !new {
        fs::replace(path, bytes)?;
        return Ok(true);
    }
    match create(path, |file| file.write_all(bytes)) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e),
    }
}

/// Make the file `path`, which must not be there, and let `write` fill it. When that fails the file goes again: it is
/// the one made here.
fn create(
    path: &Path,
    write: impl FnOnce(&mut std::fs::File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let mut file = std::fs::File::create_new(path)?;
    let done = write(&mut file);
    drop(file);
    if done.is_err() {
        let _ = std::fs::remove_file(path);
    }
    done
}

/// `POST /api/testing/cases/file` `{ "key", "file", "digest", "doc" }`.
pub(crate) async fn write(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    if body.len() > MAX_BODY {
        return error_body(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            "the body is larger than this route takes",
        );
    }
    let bad = |why: &str| error_body(StatusCode::BAD_REQUEST, "bad_body", why);
    let Ok(Value::Object(map)) = serde_json::from_slice::<Value>(&body) else {
        return bad("the body must be a JSON object");
    };
    if let Some(other) = map
        .keys()
        .find(|k| !matches!(k.as_str(), "key" | "file" | "digest" | "doc"))
    {
        return bad(&format!("unknown field {other}"));
    }
    let Some(key) = map
        .get("key")
        .and_then(Value::as_str)
        .filter(|k| crate::engine::is_repo_key(k))
    else {
        return bad("key is not a key of the fleet");
    };
    let Some(name) = map
        .get("file")
        .and_then(Value::as_str)
        .filter(|f| Kind::of_file(f).is_some())
    else {
        return bad("file is not <id>.case.json, <id>.module.json or <id>.list.json");
    };
    let was = match map.get("digest") {
        Some(Value::Null) => None,
        Some(Value::String(d)) => Some(d.clone()),
        _ => return bad("digest is the digest the page read, or null for a new file"),
    };
    let Some(Value::Object(doc)) = map.get("doc") else {
        return bad("doc must be the document, an object");
    };
    let root = match root_of(&st, key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let (asked, doc) = (name.to_owned(), doc.clone());
    let wrote = tokio::task::spawn_blocking(move || {
        write_one(&folder(&root), &asked, was.as_deref(), &doc)
    })
    .await;
    match wrote {
        Ok(Ok(Wrote::Done(sum, problems))) => json_response(
            StatusCode::OK,
            json!({
                "schema": 1, "kind": "hub.case-written", "key": key, "file": name, "digest": sum,
                "problems": problems.iter().map(problem_json).collect::<Vec<_>>(),
            })
            .to_string(),
            None,
        ),
        Ok(Ok(Wrote::Changed(now))) => json_response(
            StatusCode::CONFLICT,
            json!({
                "error": { "code": "changed", "message": "the file changed since it was read" },
                "digest": now,
            })
            .to_string(),
            None,
        ),
        Ok(Ok(Wrote::Refused(p))) => json_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            json!({
                "error": { "code": "refused", "message": p.to_string() },
                "problems": [problem_json(&p)],
            })
            .to_string(),
            None,
        ),
        Ok(Err(e)) => {
            eprintln!("cases: a file of the cases cannot be written: {e}");
            error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "unwritable",
                "the file cannot be written",
            )
        }
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "unwritable",
            "the file cannot be written",
        ),
    }
}

/// The fields of a body of these routes, checked: a JSON object with only the fields `allowed`, a key of the fleet and
/// a plain file name of the schema.
struct Body {
    map: Map<String, Value>,
    key: String,
    file: String,
}

fn body_of(body: &[u8], allowed: &[&str]) -> Result<Body, Box<Response>> {
    let bad = |why: &str| Box::new(error_body(StatusCode::BAD_REQUEST, "bad_body", why));
    if body.len() > MAX_BODY {
        return Err(Box::new(error_body(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            "the body is larger than this route takes",
        )));
    }
    let Ok(Value::Object(map)) = serde_json::from_slice::<Value>(body) else {
        return Err(bad("the body must be a JSON object"));
    };
    if let Some(other) = map.keys().find(|k| !allowed.contains(&k.as_str())) {
        return Err(bad(&format!("unknown field {other}")));
    }
    let Some(key) = map
        .get("key")
        .and_then(Value::as_str)
        .filter(|k| crate::engine::is_repo_key(k))
        .map(str::to_owned)
    else {
        return Err(bad("key is not a key of the fleet"));
    };
    let Some(file) = map
        .get("file")
        .and_then(Value::as_str)
        .filter(|f| Kind::of_file(f).is_some())
        .map(str::to_owned)
    else {
        return Err(bad(
            "file is not <id>.case.json, <id>.module.json or <id>.list.json",
        ));
    };
    Ok(Body { map, key, file })
}

/// The digest a body of a rename or a delete names: the one the page read.
fn read_digest(map: &Map<String, Value>) -> Result<String, Box<Response>> {
    match map.get("digest") {
        Some(Value::String(d)) => Ok(d.clone()),
        _ => Err(Box::new(error_body(
            StatusCode::BAD_REQUEST,
            "bad_body",
            "digest is the digest the page read",
        ))),
    }
}

fn unwritable(e: &std::io::Error) -> Response {
    eprintln!("cases: a file of the cases cannot be written: {e}");
    error_body(
        StatusCode::INTERNAL_SERVER_ERROR,
        "unwritable",
        "the file cannot be written",
    )
}

/// `GET /api/testing/cases/catalog?engine=<engine>`.
pub(crate) async fn catalog(RawQuery(query): RawQuery) -> Response {
    let engine = match query.as_deref().and_then(|q| q.strip_prefix("engine=")) {
        Some(e) if !e.is_empty() && !e.contains(['&', '=']) => e.to_owned(),
        _ => return bad_query("the query is engine=<engine>"),
    };
    match edit::for_engine(&Catalog::pinned(), &engine) {
        Some(Value::Object(mut doc)) => {
            doc.insert("schema".into(), json!(1));
            doc.insert("kind".into(), json!("hub.case-catalog"));
            json_response(StatusCode::OK, Value::Object(doc).to_string(), None)
        }
        _ => error_body(StatusCode::NOT_FOUND, "not_found", "no such engine"),
    }
}

/// `POST /api/testing/cases/scan` `{ "key", "app"?, "open"?, "engine"? }`: the accessibility tree of a page or a
/// window as the engine reads it (`testing sheets scan`, `testing-scan/1`), for the targets of a module. `app` is an
/// app of the repository's `.testing.lua` (started as a sheet starts it), `open` an `http(s)://` address or, with an
/// app, a page of its link (`${link}settings`); `engine` is `browser`, `desktop` or `webview` (the last two read the
/// window of an app: an app and no address). Or `{ "key", "window", "pick"? }`: a window of a running program
/// (`cases/windows` lists them), as it is; `pick`: the person points at an element of it, which is `picked` in the scan.
/// Nothing is written.
pub(crate) async fn scan(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let bad = |why: &str| error_body(StatusCode::BAD_REQUEST, "bad_body", why);
    if body.len() > MAX_BODY {
        return error_body(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            "the body is larger than this route takes",
        );
    }
    let Ok(Value::Object(map)) = serde_json::from_slice::<Value>(&body) else {
        return bad("the body must be a JSON object");
    };
    if let Some(other) = map
        .keys()
        .find(|k| !["key", "app", "open", "engine", "window", "pick"].contains(&k.as_str()))
    {
        return bad(&format!("unknown field {other}"));
    }
    let Some(key) = map
        .get("key")
        .and_then(Value::as_str)
        .filter(|k| crate::engine::is_repo_key(k))
        .map(str::to_owned)
    else {
        return bad("key is not a key of the fleet");
    };
    let text = |k: &str| map.get(k).and_then(Value::as_str);
    let plain = |k: &str| map.get(k).is_none_or(|v| v.is_string());
    if map.contains_key("window") || map.contains_key("pick") {
        let alone = !["app", "open", "engine"]
            .iter()
            .any(|k| map.contains_key(*k));
        let pick = match map.get("pick") {
            None => Some(false),
            Some(v) => v.as_bool(),
        };
        let Some(of) = text("window")
            .zip(pick)
            .filter(|_| alone)
            .and_then(|(id, pick)| WindowOf::checked(id, pick))
        else {
            return bad(
                "window is an id of cases/windows, pick true or false; they stand alone, without app, open and engine",
            );
        };
        let root = match root_of(&st, &key).await {
            Ok(root) => root,
            Err(r) => return *r,
        };
        let launch = Arc::clone(&st.rt().launch);
        return match launch.scan_window(&root, &of).await {
            Ok(doc) => scanned(&key, &doc),
            Err(why) => not_scanned(why),
        };
    }
    let Some(of) = (plain("app") && plain("open") && plain("engine"))
        .then(|| ScanOf::checked(text("app"), text("open"), text("engine")))
        .flatten()
    else {
        return bad(
            "app is a name of .testing.lua, open an http(s) address (or ${link}... with an app); one of them; \
             engine is browser, desktop or webview, and desktop and webview take an app and no address",
        );
    };
    let root = match root_of(&st, &key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let launch = Arc::clone(&st.rt().launch);
    match launch.scan(&root, &of).await {
        Ok(doc) => scanned(&key, &doc),
        Err(why) => not_scanned(why),
    }
}

/// `GET /api/testing/cases/windows?key=<key>`: the windows of the running programs that `cases/scan` can read
/// (`testing sheets scan --windows`, `testing-windows/1`), the front one first. For the PC only: their titles say what
/// the person works on.
pub(crate) async fn windows(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let (key, _) = match query_of(query.as_deref(), false) {
        Ok(q) => q,
        Err(why) => return bad_query(why),
    };
    let root = match root_of(&st, &key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let launch = Arc::clone(&st.rt().launch);
    match launch.windows(&root).await {
        Ok(doc) => json_response(
            StatusCode::OK,
            json!({ "schema": 1, "kind": "hub.case-windows", "key": key, "windows": doc["windows"] })
                .to_string(),
            None,
        ),
        Err(why) => not_scanned(why),
    }
}

fn scanned(key: &str, doc: &Value) -> Response {
    json_response(
        StatusCode::OK,
        json!({ "schema": 1, "kind": "hub.case-scan", "key": key, "scan": doc }).to_string(),
        None,
    )
}

/// Why there is no scan, as the page shows it.
fn not_scanned(why: ScanError) -> Response {
    match why {
        ScanError::Unavailable => error_body(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "this hub has no engine to scan with",
        ),
        ScanError::Busy => error_body(StatusCode::CONFLICT, "busy", "another scan is under way"),
        ScanError::Spawn(why) => error_body(StatusCode::INTERNAL_SERVER_ERROR, "spawn", &why),
        ScanError::TimedOut => error_body(
            StatusCode::GATEWAY_TIMEOUT,
            "timed_out",
            "the scan took longer than the hub waits",
        ),
        ScanError::Unreadable => error_body(
            StatusCode::BAD_GATEWAY,
            "unreadable",
            "the engine wrote no scan the hub reads",
        ),
        ScanError::Ended { exit, why } => {
            let (code, what) = match exit {
                Some(3) => ("skip", "the engine cannot scan here"),
                Some(2) => ("refused", "the engine refused the scan"),
                _ => ("scan_failed", "the scan failed"),
            };
            let why = shortened(why);
            let message = if why.is_empty() {
                what.to_owned()
            } else {
                format!("{what}: {why}")
            };
            error_body(StatusCode::UNPROCESSABLE_ENTITY, code, &message)
        }
    }
}

/// The folder of the hand-written sheets, below the root.
const SHEETS: &str = "TESTS/sheets";

/// Whether the engine can be asked to write a sheet; `made`: the folder of the sheets was made here.
enum Ready {
    Yes { made: bool },
    Missing,
    Changed(String),
    Elsewhere,
}

/// The case `name` is there as the page read it, and the folder of the sheets is a folder of the repository (a link
/// would lead the file elsewhere); it is made when it is missing.
fn ready_for_sheet(root: &Path, name: &str, was: &str) -> std::io::Result<Ready> {
    match place(&folder(root).join(name))? {
        Place::File(_, sum) if sum == was => {}
        Place::File(_, sum) => return Ok(Ready::Changed(sum)),
        Place::Missing | Place::Other => return Ok(Ready::Missing),
    }
    let sheets = root.join(SHEETS);
    match std::fs::symlink_metadata(&sheets) {
        Ok(meta) if meta.is_dir() => Ok(Ready::Yes { made: false }),
        Ok(_) => Ok(Ready::Elsewhere),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir(&sheets)?;
            Ok(Ready::Yes { made: true })
        }
        Err(e) => Err(e),
    }
}

/// `POST /api/testing/cases/lua` `{ "key", "file", "digest" }`: the test case, as the page read it, as the
/// hand-written sheet `TESTS/sheets/<id>.sheet.lua`. The engine writes it (`testing sheets lua`), never over a file;
/// the target is no choice of the request. The case stays.
pub(crate) async fn as_sheet(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let b = match body_of(&body, &["key", "file", "digest"]) {
        Ok(b) => b,
        Err(r) => return *r,
    };
    let was = match read_digest(&b.map) {
        Ok(d) => d,
        Err(r) => return *r,
    };
    let Some(id) = b.file.strip_suffix(".case.json").map(str::to_owned) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_body",
            "file is not <id>.case.json: only a test case has a sheet",
        );
    };
    let root = match root_of(&st, &b.key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let (at, name) = (root.clone(), b.file.clone());
    let made = match tokio::task::spawn_blocking(move || ready_for_sheet(&at, &name, &was)).await {
        Ok(Ok(Ready::Yes { made })) => made,
        Ok(Ok(Ready::Missing)) => {
            return error_body(StatusCode::NOT_FOUND, "not_found", "no such file");
        }
        Ok(Ok(Ready::Changed(now))) => {
            return json_response(
                StatusCode::CONFLICT,
                json!({
                    "error": { "code": "changed", "message": "the file changed since it was read" },
                    "digest": now,
                })
                .to_string(),
                None,
            );
        }
        Ok(Ok(Ready::Elsewhere)) => {
            return error_body(
                StatusCode::UNPROCESSABLE_ENTITY,
                "refused",
                "TESTS/sheets is no folder of the repository",
            );
        }
        Ok(Err(e)) => return unwritable(&e),
        Err(_) => return unreadable(),
    };
    let sheet = format!("{SHEETS}/{id}.sheet.lua");
    let launch = Arc::clone(&st.rt().launch);
    let wrote = launch
        .write_sheet(&root, &format!("TESTS/cases/{}", b.file), &sheet)
        .await;
    if wrote.is_err() && made {
        // the folder made here goes again; only while it is empty
        let _ = std::fs::remove_dir(root.join(SHEETS));
    }
    match wrote {
        Ok(()) => json_response(
            StatusCode::OK,
            json!({ "schema": 1, "kind": "hub.case-sheet", "key": b.key, "file": b.file, "sheet": sheet })
                .to_string(),
            None,
        ),
        Err(SheetError::Unavailable) => error_body(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "this hub has no engine to write the sheet with",
        ),
        Err(SheetError::Ended { exit: Some(2), why }) => error_body(
            StatusCode::UNPROCESSABLE_ENTITY,
            "refused",
            &shortened(if why.is_empty() {
                "the engine refused the case".to_owned()
            } else {
                why
            }),
        ),
        Err(SheetError::Ended { exit, why }) => {
            eprintln!("cases: the engine wrote no sheet (exit {exit:?}): {why}");
            error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "unwritable",
                "the sheet cannot be written",
            )
        }
        Err(SheetError::Failed(why)) => {
            eprintln!("cases: the engine wrote no sheet: {why}");
            error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "unwritable",
                "the sheet cannot be written",
            )
        }
    }
}

/// What the engine said, at most 2000 bytes of it.
fn shortened(mut why: String) -> String {
    if why.len() > 2000 {
        let mut end = 2000;
        while !why.is_char_boundary(end) {
            end -= 1;
        }
        why.truncate(end);
    }
    why
}

/// `POST /api/testing/cases/check` `{ "key", "file", "doc" }`: nothing is written.
pub(crate) async fn check_route(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let b = match body_of(&body, &["key", "file", "doc"]) {
        Ok(b) => b,
        Err(r) => return *r,
    };
    let Some(Value::Object(doc)) = b.map.get("doc").cloned() else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_body",
            "doc must be the document, an object",
        );
    };
    let root = match root_of(&st, &b.key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let name = b.file.clone();
    let checked = tokio::task::spawn_blocking(move || {
        let catalog = Catalog::pinned();
        let text = canonical::encode(&doc, &catalog);
        check::check_text(&text, &name, Some(&folder(&root)), &catalog)
    })
    .await;
    let (refused, problems) = match checked {
        Ok(Ok(loaded)) => (Value::Null, loaded.problems),
        Ok(Err(p)) => (problem_json(&p), Vec::new()),
        Err(_) => return unreadable(),
    };
    json_response(
        StatusCode::OK,
        json!({
            "schema": 1, "kind": "hub.case-check", "key": b.key, "file": b.file, "refused": refused,
            "problems": problems.iter().map(problem_json).collect::<Vec<_>>(),
        })
        .to_string(),
        None,
    )
}

/// What a delete or a rename did.
enum Moved {
    /// The new name and its digest (a delete: none), and the other files that were changed along.
    Done(Option<(String, String)>, Vec<String>),
    Missing,
    Changed(Option<String>),
    Refused(StatusCode, &'static str, &'static str),
}

/// Take `name` away from `dir` when it still has the digest `was`.
fn delete_one(dir: &Path, name: &str, was: &str) -> std::io::Result<Moved> {
    let _one = WRITING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let path = dir.join(name);
    match place(&path)? {
        Place::Missing | Place::Other => Ok(Moved::Missing),
        Place::File(_, sum) if sum != was => Ok(Moved::Changed(Some(sum))),
        Place::File(..) => {
            std::fs::remove_file(&path)?;
            Ok(Moved::Done(None, Vec::new()))
        }
    }
}

/// The files of the schema in `dir` that decode, by name. One that does not decode names nothing.
fn decoded(dir: &Path) -> std::io::Result<Vec<(String, Map<String, Value>)>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let Ok(entry) = entry else { continue };
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if Kind::of_file(&name).is_none() {
            continue;
        }
        let path = dir.join(&name);
        let Place::File(len, _) = place(&path)? else {
            continue;
        };
        if len > MAX_BYTES as u64 {
            continue;
        }
        let Ok(text) = String::from_utf8(std::fs::read(&path)?) else {
            continue;
        };
        if let Ok((_, doc)) = check::decode(&text, &name) {
            out.push((name, doc));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

/// Rename `name` in `dir` to the id `to` when it still has the digest `was`, with the files that name it.
/// Whether `dir` lists a file of exactly `name` (not one that differs only in case, as a path on Windows finds).
fn listed(dir: &Path, name: &str) -> std::io::Result<bool> {
    for entry in std::fs::read_dir(dir)? {
        if entry?.file_name() == name {
            return Ok(true);
        }
    }
    Ok(false)
}

fn rename_one(dir: &Path, name: &str, was: &str, to: &str) -> std::io::Result<Moved> {
    let _one = WRITING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let path = dir.join(name);
    match place(&path)? {
        Place::Missing | Place::Other => return Ok(Moved::Missing),
        Place::File(_, sum) if sum != was => return Ok(Moved::Changed(Some(sum))),
        Place::File(..) => {}
    }
    let changes = match edit::rename(&decoded(dir)?, name, to) {
        Ok(changes) => changes,
        Err(edit::RenameError::BadId) => {
            return Ok(Moved::Refused(
                StatusCode::UNPROCESSABLE_ENTITY,
                "bad_id",
                "the new id takes letters, digits, '_', '-', '.'",
            ));
        }
        Err(edit::RenameError::Taken) => {
            return Ok(Moved::Refused(
                StatusCode::CONFLICT,
                "taken",
                "a file of that name is there already",
            ));
        }
        // the file is there but does not decode: the editor cannot rename what it cannot read
        Err(edit::RenameError::NoSuchFile) => {
            return Ok(Moved::Refused(
                StatusCode::UNPROCESSABLE_ENTITY,
                "refused",
                "the file is no file of the schema",
            ));
        }
    };
    let Some((first, rest)) = changes.split_first() else {
        return Ok(Moved::Done(
            Some((name.to_owned(), was.to_owned())),
            Vec::new(),
        ));
    };
    let catalog = Catalog::pinned();
    let new_path = dir.join(&first.name);
    // A name that differs only in case: the old file is renamed first, so that no system ends with both.
    let case_only = first.name.eq_ignore_ascii_case(name);
    // A file of the new name that the core could not read (it decodes no document, so `edit::rename` does not know it)
    // is a file all the same: it is not written over. In case only the path of the new name is the file itself where
    // names ignore case; where they do not (Linux), a file of exactly the new name is another one.
    let taken = if case_only {
        listed(dir, &first.name)?
    } else {
        !matches!(place(&new_path)?, Place::Missing)
    };
    let is_taken = || {
        Moved::Refused(
            StatusCode::CONFLICT,
            "taken",
            "a file of that name is there already",
        )
    };
    if taken {
        return Ok(is_taken());
    }
    if case_only {
        std::fs::rename(&path, &new_path)?;
    }
    let text = canonical::encode(first.doc.as_ref().unwrap_or(&Map::new()), &catalog);
    if !put(&new_path, !case_only, text.as_bytes())? {
        return Ok(is_taken());
    }
    let mut along = Vec::new();
    for change in rest {
        match &change.doc {
            Some(doc) => {
                let bytes = canonical::encode(doc, &catalog);
                fs::replace(&dir.join(&change.name), bytes)?;
                along.push(change.name.clone());
            }
            None if case_only => {}
            None => std::fs::remove_file(dir.join(&change.name))?,
        }
    }
    Ok(Moved::Done(
        Some((first.name.clone(), digest(text.as_bytes()))),
        along,
    ))
}

fn moved(
    key: &str,
    file: &str,
    done: Result<std::io::Result<Moved>, tokio::task::JoinError>,
) -> Response {
    match done {
        Ok(Ok(Moved::Done(renamed, along))) => {
            let (to, sum) =
                renamed.map_or((Value::Null, Value::Null), |(n, d)| (json!(n), json!(d)));
            json_response(
                StatusCode::OK,
                json!({
                    "schema": 1, "kind": "hub.case-moved", "key": key, "file": file, "to": to, "digest": sum,
                    "along": along,
                })
                .to_string(),
                None,
            )
        }
        Ok(Ok(Moved::Missing)) => error_body(StatusCode::NOT_FOUND, "not_found", "no such file"),
        Ok(Ok(Moved::Changed(now))) => json_response(
            StatusCode::CONFLICT,
            json!({
                "error": { "code": "changed", "message": "the file changed since it was read" },
                "digest": now,
            })
            .to_string(),
            None,
        ),
        Ok(Ok(Moved::Refused(status, code, why))) => error_body(status, code, why),
        Ok(Err(e)) => unwritable(&e),
        Err(_) => unwritable(&std::io::Error::other("the task ended")),
    }
}

/// `POST /api/testing/cases/delete` `{ "key", "file", "digest" }`.
pub(crate) async fn delete(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let (b, was) = match body_of(&body, &["key", "file", "digest"])
        .and_then(|b| read_digest(&b.map).map(|d| (b, d)))
    {
        Ok(got) => got,
        Err(r) => return *r,
    };
    let root = match root_of(&st, &b.key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let name = b.file.clone();
    let done = tokio::task::spawn_blocking(move || delete_one(&folder(&root), &name, &was)).await;
    moved(&b.key, &b.file, done)
}

/// `POST /api/testing/cases/rename` `{ "key", "file", "digest", "to" }`.
pub(crate) async fn rename(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let (b, was) = match body_of(&body, &["key", "file", "digest", "to"])
        .and_then(|b| read_digest(&b.map).map(|d| (b, d)))
    {
        Ok(got) => got,
        Err(r) => return *r,
    };
    let Some(to) = b.map.get("to").and_then(Value::as_str).map(str::to_owned) else {
        return error_body(StatusCode::BAD_REQUEST, "bad_body", "to is the new id");
    };
    let root = match root_of(&st, &b.key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let name = b.file.clone();
    let done =
        tokio::task::spawn_blocking(move || rename_one(&folder(&root), &name, &was, &to)).await;
    moved(&b.key, &b.file, done)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The golden answer of `testing call cases` (a copy of testing.nvim's, `tests/it/golden_copy.rs`).
    fn golden_cases() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/golden/cases.json")).unwrap()
    }

    #[test]
    fn the_results_of_the_golden_answer_are_passed_on_as_the_engine_gave_them() {
        let doc = golden_cases();
        assert_eq!(results_in(&doc).as_ref(), doc["results"].as_array());
        let changed = changed_in(&doc).unwrap();
        let mut changed: Vec<&str> = changed.iter().map(String::as_str).collect();
        changed.sort_unstable();
        assert_eq!(changed, ["flows/checkout.case.json", "sign-in.case.json"]);
    }

    #[test]
    fn a_result_that_is_not_of_the_contract_is_left_out_and_a_long_message_is_cut() {
        let good = json!({ "file": "a.case.json", "id": "a", "status": "pass", "ts": "2026-12-07T10:00:00Z", "duration_ms": 5 });
        let with = |k: &str, v: Value| {
            let mut r = good.clone();
            r[k] = v;
            r
        };
        let mut no_duration = good.clone();
        no_duration.as_object_mut().unwrap().remove("duration_ms");
        let bad = [
            with("file", json!("../a.case.json")),
            with("file", json!("/a.case.json")),
            with("file", json!("a\\b.case.json")),
            with("file", json!("C:a.case.json")),
            with("file", json!("flows//a.case.json")),
            with("id", json!("a b")),
            with("status", json!("green")),
            with("ts", json!(7)),
            with("duration_ms", json!(-1)),
            no_duration,
        ];
        let long = format!("{}ä", "x".repeat(MAX_MESSAGE - 1));
        let mut all: Vec<Value> = bad.to_vec();
        all.push(good.clone());
        all.push(with("message", json!(long)));
        let doc = json!({ "kind": "cases", "files": [], "results": all });
        let got = results_in(&doc).unwrap();
        assert_eq!(got.len(), 2, "{got:?}");
        assert_eq!(got[0], good);
        // cut on a character, never inside one
        assert_eq!(got[1]["message"], json!("x".repeat(MAX_MESSAGE - 1)));
    }

    #[test]
    fn the_feature_catalog_is_passed_on_in_its_order_and_none_is_no_empty_one() {
        let doc = json!({ "kind": "cases", "files": [], "features": [
            { "id": "b", "title": "B", "surface": ["command:X"] }, { "id": 7, "title": "x" }, { "id": "a", "title": "A" },
        ] });
        assert_eq!(
            features_in(&doc),
            Some(vec![
                json!({ "id": "b", "title": "B" }),
                json!({ "id": "a", "title": "A" })
            ])
        );
        assert_eq!(features_in(&json!({ "kind": "cases", "files": [] })), None);
        assert_eq!(
            features_in(&json!({ "kind": "repo", "features": [] })),
            None
        );
    }

    #[test]
    fn an_answer_without_results_says_nothing_of_past_runs() {
        assert_eq!(results_in(&json!({ "kind": "cases", "files": [] })), None);
        assert_eq!(results_in(&json!({ "kind": "repo", "results": [] })), None);
        assert_eq!(
            results_in(&json!({ "kind": "cases", "files": [], "results": [] })),
            Some(vec![])
        );
    }

    #[test]
    fn the_query_is_one_key_and_one_plain_file_name() {
        assert_eq!(
            query_of(Some("key=alpha.nvim-0123456789ab&file=a.case.json"), true),
            Ok((
                "alpha.nvim-0123456789ab".to_owned(),
                Some("a.case.json".to_owned())
            ))
        );
        for bad in [
            "key=alpha.nvim-0123456789ab",
            "key=alpha.nvim-0123456789ab&file=..%2Fa.case.json",
            "key=alpha.nvim-0123456789ab&file=../a.case.json",
            "key=alpha.nvim-0123456789ab&file=a.sheet.lua",
            "key=alpha.nvim-0123456789ab&file=a.case.json&file=b.case.json",
            "key=alpha.nvim-0123456789ab&file=a.case.json&x=1",
            "file=a.case.json",
        ] {
            assert!(query_of(Some(bad), true).is_err(), "{bad}");
        }
        assert!(query_of(Some("key=alpha.nvim-0123456789ab&file=a.case.json"), false).is_err());
    }

    #[test]
    fn listed_is_the_exact_name_not_one_in_another_case() {
        let scratch = appkit_scratch::Scratch::new("cases-listed");
        let dir = scratch.join("cases");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("plain.case.json"), b"{}").unwrap();
        assert!(listed(&dir, "plain.case.json").unwrap());
        // the path finds the file on a system whose names ignore case; the listing does not
        assert!(!listed(&dir, "Plain.case.json").unwrap());
        assert!(!listed(&dir, "other.case.json").unwrap());
    }

    /// A rename in case only does not write over a file of exactly the new name that the core cannot read. Two such
    /// files can only be where names keep their case (Linux, WSL).
    #[test]
    fn a_rename_in_case_only_leaves_a_torn_file_of_the_new_name() {
        let scratch = appkit_scratch::Scratch::new("cases-case-only");
        let dir = scratch.join("cases");
        std::fs::create_dir_all(&dir).unwrap();
        let doc = r#"{ "schema": "testing-case/1", "kind": "case", "id": "plain", "title": "P", "engine": "browser", "steps": [] }"#;
        std::fs::write(dir.join("plain.case.json"), doc).unwrap();
        std::fs::write(dir.join("Plain.case.json"), b"{").unwrap();
        if names_in(&dir).len() != 2 {
            println!("n/a  names ignore case on this file system: two such files cannot be");
            return;
        }
        let moved = rename_one(&dir, "plain.case.json", &digest(doc.as_bytes()), "Plain").unwrap();
        assert!(matches!(
            moved,
            Moved::Refused(StatusCode::CONFLICT, "taken", _)
        ));
        assert_eq!(std::fs::read(dir.join("Plain.case.json")).unwrap(), b"{");
        assert_eq!(
            std::fs::read_to_string(dir.join("plain.case.json")).unwrap(),
            doc
        );
    }

    /// The names in `dir`, sorted.
    fn names_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn two_writes_of_one_case_at_a_time_both_go_through() {
        let scratch = appkit_scratch::Scratch::new("cases-replace");
        let dir = scratch.join("cases");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.case.json");
        std::fs::write(&path, b"before").unwrap();
        let (one, two) = (vec![b'1'; 200_000], vec![b'2'; 200_000]);
        // both start each round together
        let round = std::sync::Barrier::new(2);
        std::thread::scope(|s| {
            for bytes in [&one, &two] {
                let (path, round) = (&path, &round);
                s.spawn(move || {
                    let mut done = Vec::new();
                    for _ in 0..20 {
                        round.wait();
                        done.push(put(path, false, bytes));
                    }
                    // looked at after the rounds: a panic in one would leave the other waiting
                    assert!(done.iter().all(|d| matches!(d, Ok(true))), "{done:?}");
                });
            }
        });
        // one of the two whole, and nothing left next to it
        let now = std::fs::read(&path).unwrap();
        assert!(now == one || now == two);
        assert_eq!(names_in(&dir), ["a.case.json"]);
    }

    #[test]
    fn a_write_that_cannot_take_the_place_leaves_what_is_there() {
        let scratch = appkit_scratch::Scratch::new("cases-in-the-way");
        let dir = scratch.join("cases");
        // a folder of that name: no file can be renamed over it
        std::fs::create_dir_all(dir.join("a.case.json")).unwrap();
        assert!(put(&dir.join("a.case.json"), false, b"mine").is_err());
        assert_eq!(names_in(&dir), ["a.case.json"]);
        assert!(dir.join("a.case.json").is_dir());
    }

    #[test]
    fn a_new_file_is_never_put_over_one_that_came_since_the_hub_looked() {
        let scratch = appkit_scratch::Scratch::new("cases-put");
        let dir = scratch.join("cases");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.case.json");
        assert!(put(&path, true, b"mine").unwrap());
        assert_eq!(std::fs::read(&path).unwrap(), b"mine");
        // another program's file, made after the hub found none
        std::fs::write(&path, b"theirs").unwrap();
        assert!(!put(&path, true, b"mine").unwrap());
        assert_eq!(std::fs::read(&path).unwrap(), b"theirs");
        // a file the page read is replaced, as before
        assert!(put(&path, false, b"mine").unwrap());
        assert_eq!(std::fs::read(&path).unwrap(), b"mine");
        assert_eq!(names_in(&dir), ["a.case.json"]);
    }

    #[test]
    fn a_new_file_that_cannot_be_filled_does_not_stay() {
        let scratch = appkit_scratch::Scratch::new("cases-create");
        let dir = scratch.join("cases");
        std::fs::create_dir_all(&dir).unwrap();
        let failed = create(&dir.join("a.case.json"), |_| {
            Err(std::io::Error::other("disk full"))
        });
        assert_eq!(failed.unwrap_err().to_string(), "disk full");
        assert!(names_in(&dir).is_empty());
    }

    #[test]
    fn a_file_left_next_to_a_case_is_not_a_file_of_the_cases() {
        // the name of appkit_core::fs::replace, as a hub that was killed leaves it
        let left = format!("a.case.json.{}.7.tmp", std::process::id());
        assert!(fs::is_temp(left.as_ref()), "{left}");
        assert!(Kind::of_file(&left).is_none(), "{left}");
        assert!(Kind::of_file("a.case.json").is_some());
    }

    #[test]
    fn the_digest_is_sha256_of_the_bytes() {
        assert_eq!(
            digest(b""),
            "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }
}
