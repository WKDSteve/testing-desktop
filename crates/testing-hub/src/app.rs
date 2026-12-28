//! The commands of the program: `serve` and `open`, and the launcher of the browser.
//!
//! They live in the library so that their parts can be tested; `main.rs` only reads the arguments.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{Secret, SystemClock, CODE_BYTES, TOKEN_BYTES};
use appkit_core::registry::{self, HubRecord};
use appkit_hub::config::FileConfig;
use appkit_hub::discovery::{discover, AppInputs};
use appkit_hub::env::Env;
use appkit_hub::{HubStatus, Limits};
use serde_json::Value;

use crate::commits::CommitsAsk;
use crate::engine::{cli_config, probe, Ask, CliEngine, Engine, DISCOVERY};
use crate::github::CiState;
use crate::settings::TestingSettings;
use crate::sheetstep::StepProgram;
use crate::store::RefreshOptions;
use crate::ui::UiFiles;
use crate::{client, Origins, Start, Watch, IDENTITY};

/// What to do when the hub is started.
#[derive(Debug, Clone, Default)]
pub struct ServeOptions {
    /// Overrides the settings file and the environment.
    pub port: Option<u16>,
}

/// The folder for `hub.json`, `control.secret` and `config.json`.
fn app_dir(env: &Env) -> Result<PathBuf, String> {
    appkit_hub::instance::config_folder(env, &IDENTITY)
}

/// `testing-hub phone ...`: the phones of the running hub (testing mobil), with its control secret.
///
/// # Errors
///
/// A text for the person: the usage, no running hub, or the hub's refusal.
pub async fn phone(args: &[String], usage: &str) -> Result<String, String> {
    use appkit_hub::phone::{self, PhoneWay};
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    match args {
        [cmd, rest @ ..] if cmd == "pair" => {
            // `--no-window`: the code in the terminal only, not also as a picture in a window.
            let window = !rest.iter().any(|arg| arg == "--no-window");
            let rest: Vec<&str> = rest
                .iter()
                .map(String::as_str)
                .filter(|arg| *arg != "--no-window")
                .collect();
            let way = match rest.as_slice() {
                [] => {
                    // The tailnet name the hub serves (the variable, else the settings), else the tunnel.
                    let file: FileConfig<TestingSettings> =
                        appkit_hub::config::load_file(&dir).map_err(|e| e.to_string())?;
                    tailnet_name(&file.app, &env)?.map_or(PhoneWay::Tunnel, PhoneWay::Tailnet)
                }
                ["--tunnel"] => PhoneWay::Tunnel,
                ["--tailnet", name] if crate::phone::plain_tailnet_name(name) => {
                    PhoneWay::Tailnet((*name).to_owned())
                }
                _ => return Err(usage.to_owned()),
            };
            let link = phone::pairing_link(&dir, &IDENTITY, &way).await?;
            phone::present_pairing(
                &dir,
                &link,
                "Pair a phone with testing",
                "Scan the code with testing mobil (or paste the link) within 60 seconds.",
                window,
            )
            .await?;
            Ok(String::new())
        }
        [cmd] if cmd == "list" => phone::device_lines(&dir, &IDENTITY).await,
        [cmd, id, level] if cmd == "level" => phone::set_level(&dir, &IDENTITY, id, level)
            .await
            .map(|()| format!("{id}: level {level}\n")),
        [cmd, id] if cmd == "revoke" => phone::revoke(&dir, &IDENTITY, id)
            .await
            .map(|()| format!("{id}: revoked; its sessions ended\n")),
        _ => Err(usage.to_owned()),
    }
}

/// The port to try first: the option, the environment, the settings file, then the default.
fn wanted_port(
    opts: &ServeOptions,
    file: &FileConfig<TestingSettings>,
    env: &Env,
) -> Result<u16, String> {
    if let Some(p) = opts.port {
        return Ok(p);
    }
    let port_var = IDENTITY.var("PORT");
    if let Some(v) = env.get(&port_var) {
        let text = v.to_string_lossy();
        return text
            .parse::<u16>()
            .ok()
            .filter(|p| *p >= 1024)
            .ok_or_else(|| format!("{port_var} is not a port from 1024 to 65535: {text:?}"));
    }
    match file.port {
        Some(p) if p < 1024 => Err(format!(
            "port in config.json is not a port from 1024 to 65535: {p}"
        )),
        Some(p) => Ok(p),
        None => Ok(IDENTITY.default_port),
    }
}

/// Is a hub of this app running according to `hub.json`? It is only believed when the process on
/// that port says the same instance.
async fn running_hub(dir: &std::path::Path) -> Option<HubRecord> {
    appkit_hub::instance::running_hub(dir, &IDENTITY).await
}

/// Wait for Ctrl-C, or for SIGTERM where there is one.
async fn wait_for_stop() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = term.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

/// Wait until the hub is to end: Ctrl-C (or SIGTERM), `testing-hub stop`, or, for a hub in the background, being
/// left alone. Such a hub has no window to close: it ends itself once no page has been connected for a while, unless
/// the person gave it an order to stay (`keep_running`, a paired phone, the start with the login) or a run through
/// the engine is under way (the sheets of a task a phone started go on without a page). The settings are read then,
/// not at the start: the order may be new.
async fn wait_until_over(
    running: &appkit_hub::RunningServer,
    work: &crate::Work,
    dir: &std::path::Path,
    env: &Env,
) {
    let presence = running.presence();
    let stay = || {
        stays(
            work.busy(),
            || {
                appkit_hub::config::load_file::<TestingSettings>(dir)
                    .map(|file| file.keep_running.unwrap_or(false))
                    .map_err(|e| e.to_string())
            },
            |keep_running| {
                crate::background::has_order(keep_running, running.paired_devices(), env)
            },
        )
    };
    tokio::select! {
        () = wait_for_stop() => {}
        () = crate::background::left_alone(env, &presence, stay) => {
            println!("no page is connected and nothing asks the hub to stay: it ends");
        }
    }
}

/// Whether a hub that nobody has been to for the time alone stays: a run under way holds it (asked first: it costs
/// nothing), else the order of the person, with `keep_running` as the settings say it. Settings that cannot be read
/// are no reason to go: the order may stand in them (a typo while it was written, a file held for a moment). The hub
/// stays and says why.
fn stays(
    busy: bool,
    keep_running: impl FnOnce() -> Result<bool, String>,
    has_order: impl FnOnce(bool) -> bool,
) -> bool {
    if busy {
        return true;
    }
    match keep_running() {
        Ok(keep_running) => has_order(keep_running),
        Err(e) => {
            println!("the settings cannot be read, so the hub stays: {e}");
            true
        }
    }
}

/// What `hello` says when there is no engine: not ready, and why, as a short code.
#[must_use]
pub fn no_engine_status() -> HubStatus {
    HubStatus {
        engine_ready: false,
        problem: Some("no_engine"),
        capabilities: Vec::new(),
    }
}

/// What the start found out about the engine.
pub struct EngineState {
    pub status: HubStatus,
    /// Only when the engine answered `hello` as this app needs.
    pub engine: Option<Arc<dyn Engine>>,
    /// How a stepped run of a sheet is started with that engine; with `engine`.
    pub step: Option<StepProgram>,
    /// How the request about a step is sent to an AI: with `engine` and the setting `explain_send`.
    pub explain_send: Option<crate::explainsend::SendProgram>,
    /// A longer text for the terminal of whoever started the hub (it may hold paths; `hello` gets
    /// only the short code of `status`).
    pub note: Option<String>,
}

/// The settings the search for the engine reads, with the repositories root defaulted: without
/// `vault` in `config.json` and without `TESTING_REPOS_ROOT`, the root of all repositories
/// (`REPOS_DIR`), where testing.nvim is too.
#[must_use]
pub fn with_root_default(
    file: &FileConfig<TestingSettings>,
    env: &Env,
) -> FileConfig<TestingSettings> {
    let mut file = file.effective();
    if file.vault.is_none() && env.path(DISCOVERY.vault_var).is_none() {
        file.vault = env.path("REPOS_DIR");
    }
    file
}

/// Find Neovim, testing.nvim and the repositories root, start the engine and ask it `hello`.
pub async fn engine_state(file: &FileConfig<TestingSettings>, env: &Env) -> EngineState {
    let failed = |code: &'static str, note: String| EngineState {
        status: HubStatus {
            engine_ready: false,
            problem: Some(code),
            capabilities: Vec::new(),
        },
        engine: None,
        step: None,
        explain_send: None,
        note: Some(note),
    };
    let file = with_root_default(file, env);
    let setup = match discover(&DISCOVERY, &file, AppInputs::default(), env).await {
        Ok(setup) => setup,
        Err(problem) => return failed(problem.code(), problem.to_string()),
    };
    // One process per question: testing.nvim has no persistent host.
    let engine = Arc::new(CliEngine::new(cli_config(&setup, env.clone())));
    match probe(engine.as_ref()).await {
        Ok(info) => {
            EngineState {
                status: HubStatus {
                    engine_ready: true,
                    problem: None,
                    capabilities: info.capabilities,
                },
                engine: Some(engine as Arc<dyn Engine>),
                step: Some(StepProgram::from_setup(&setup, env)),
                explain_send: file.app.explain_send.as_ref().and_then(|send| {
                    crate::explainsend::SendProgram::from_setup(&setup, env, send)
                }),
                note: setup
                    .lib_problem
                    .as_ref()
                    .map(|p| format!("note: {p} (the engine may still find it)")),
            }
        }
        Err(problem) => failed(problem.code(), problem.to_string()),
    }
}

/// How long a snapshot is good for while the state folder is watched: a change renews it at once, so
/// this is only the net under a lost event for a page that keeps no stream open. A read of a fleet
/// starts a Neovim process and asks git about every repository. Without a watcher the default of the
/// kit holds (a page must not see old results for long).
const WATCHED_SNAPSHOT_MAX_AGE: Duration = Duration::from_secs(45);

/// What a request may take beyond the call of the engine it waits for: the hub's own work around it.
const REQUEST_MARGIN: Duration = Duration::from_secs(15);

/// The limits of the hub, with the age of the snapshot that fits how it learns of a change.
///
/// A request that finds no snapshot waits for the engine to read the fleet, which takes most of a minute with GitHub
/// (and up to `ENGINE_TIMEOUT`). The limit of the kit (30 s) is made for an engine that answers in a moment: with it
/// the first page of a fleet that asks GitHub got "the request took too long" while the engine was still reading.
fn limits_for(watching: bool) -> Limits {
    let limits = Limits {
        request_timeout: crate::engine::ENGINE_TIMEOUT + REQUEST_MARGIN,
        ..Limits::default()
    };
    if watching {
        Limits {
            snapshot_max_age: Some(WATCHED_SNAPSHOT_MAX_AGE),
            ..limits
        }
    } else {
        limits
    }
}

/// The tailnet name phones reach this hub by: `TESTING_DESKTOP_TAILNET`, else `tailnet_name` of the settings. The
/// hub and `testing-hub phone pair` both take it from here, so a pairing link names the host the hub serves.
///
/// # Errors
///
/// The variable names no plain host (with an optional port other than 443).
fn tailnet_name(settings: &TestingSettings, env: &Env) -> Result<Option<String>, String> {
    match env.get("TESTING_DESKTOP_TAILNET").and_then(|v| v.to_str()) {
        Some(name) if !name.is_empty() => {
            if !crate::phone::plain_tailnet_name(name) {
                return Err(
                    "TESTING_DESKTOP_TAILNET must be a plain host name like pc.example.ts.net"
                        .to_owned(),
                );
            }
            Ok(Some(name.to_owned()))
        }
        _ => Ok(settings.tailnet_name.clone()),
    }
}

/// Run the server until Ctrl-C.
///
/// Phones of this hub (testing mobil): the paired devices in the config folder, the tailnet name of `tailnet_name`
/// (or `TESTING_DESKTOP_TAILNET`), and Web Push with its key in the config folder.
///
/// # Errors
///
/// The variable names no plain host, or the push key there cannot be read or made.
fn phone_setup(
    dir: &std::path::Path,
    settings: &TestingSettings,
    env: &Env,
) -> Result<crate::phone::Phone, String> {
    let tailnet = tailnet_name(settings, env)?;
    let transport = appkit_hub::push_net::NetPush::new()?;
    let push = appkit_hub::push::Push::open(dir, Arc::new(transport))
        .map_err(|e| format!("the push of the hub cannot be used: {e}"))?;
    Ok(crate::phone::Phone {
        devices_file: dir.join("devices.json"),
        tailnet,
        push: Some(Arc::new(push)),
    })
}

/// # Errors
///
/// A text for the person at the terminal: what is missing or in the way.
pub async fn serve(opts: ServeOptions) -> Result<(), String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    // A file that cannot be read (or holds a state folder that cannot be used) stops the start: a
    // typo must not turn into results read from somewhere else.
    let file: FileConfig<TestingSettings> =
        appkit_hub::config::load_file(&dir).map_err(|e| e.to_string())?;
    let want = wanted_port(&opts, &file, &env)?;

    // One start at a time, from the question whether a hub runs until `hub.json` names this one: two starts at the
    // same moment would both hear "no", and when a stranger holds the wanted port each would take a free one.
    let starting = appkit_hub::instance::start_lock(&dir).await?;
    if let Some(other) = running_hub(&dir).await {
        return Err(format!(
            "a hub is already running (port {}, process {})",
            other.port, other.pid
        ));
    }

    let ui = match env.path("TESTING_HUB_UI_DIR") {
        Some(dir) => match UiFiles::load(&dir) {
            Ok(files) => files,
            Err(e) => {
                eprintln!(
                    "note: the interface in {} cannot be used: {e}",
                    dir.display()
                );
                crate::ui::embedded()
            }
        },
        None => crate::ui::embedded(),
    };

    // A variable with a path that is not whole stops the start, as config.json does.
    let places = crate::settings::places(&file, &env)?;
    if places.areas.as_ref().is_none_or(|(p, _)| !p.is_file()) {
        eprintln!(
            "note: no areas.json of the data classes was found: no repository is released, the fleet is empty"
        );
    }
    // A vault that is not a folder is not named: the run of a task's sheets then writes into no task, as without one.
    let tasks_vault = places.tasks_vault.as_ref().filter(|(p, _)| p.is_dir());
    if places.tasks_vault.is_some() && tasks_vault.is_none() {
        eprintln!(
            "note: tasks_vault is not a folder: a run of a task's sheets writes its result into no task"
        );
    }
    let ask = Ask {
        state_dir: places.state_dir.as_ref().map(|(p, _)| p.clone()),
        // A file that is not there is not named: the engine then says that it has no data classes.
        areas: places
            .areas
            .as_ref()
            .filter(|(p, _)| p.is_file())
            .map(|(p, _)| p.clone()),
        metrics: crate::settings::metrics_for_engine(&places),
        github_token: None,
    };
    let mut origins = Origins {
        state_dir: places.state_dir.as_ref().map(|(_, o)| *o),
        areas: places
            .areas
            .as_ref()
            .filter(|(p, _)| p.is_file())
            .map(|(_, o)| *o),
        tasks_vault: tasks_vault.map(|(_, o)| *o),
        ..Origins::default()
    };

    let state = engine_state(&file, &env).await;
    if let Some(note) = &state.note {
        eprintln!("{note}");
    }

    let (github_token, ci) =
        crate::github::resolve(&file.app, &state.status, crate::github::from_gh).await?;
    if ci == CiState::NoToken {
        eprintln!("note: no GitHub token (github_token_file, or `gh auth login`): the CI columns say not asked");
    }
    origins.ci = ci;
    // A red run is started again over GitHub's REST API, with the token the hub reads GitHub with: no process.
    let rerun: Option<Arc<dyn crate::rerun::Rerunner>> = match &github_token {
        Some(token) => match crate::rerun::ApiRerun::new(crate::rerun::GITHUB_API, token.clone()) {
            Ok(rerun) => Some(Arc::new(rerun)),
            Err(why) => {
                eprintln!("note: a red CI run cannot be started again from here: {why}");
                None
            }
        },
        None => None,
    };
    let ask = Ask {
        github_token,
        ..ask
    };
    let phone = Some(phone_setup(&dir, &file.app, &env)?);

    let watch = places
        .state_dir
        .as_ref()
        .filter(|_| state.engine.is_some())
        .map(|(state_dir, _)| Watch {
            state_dir: state_dir.clone(),
            refresh: RefreshOptions::default(),
        });

    let control = Secret::generate(TOKEN_BYTES).map_err(|e| e.to_string())?;
    let instance = Secret::generate(CODE_BYTES).map_err(|e| e.to_string())?;
    let make = |port: u16| Start {
        addr: std::net::SocketAddr::from(([127, 0, 0, 1], port)),
        limits: limits_for(watch.is_some()),
        clock: Arc::new(SystemClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: instance.clone(),
        status: state.status.clone(),
        engine: state.engine.clone(),
        ask: ask.clone(),
        origins,
        watch: watch.clone(),
        step: state.step.clone(),
        explain_send: state.explain_send.clone(),
        tasks_vault: tasks_vault.map(|(p, _)| p.clone()),
        ui: ui.clone(),
        warm: true,
        phone: phone.clone(),
        rerun: rerun.clone(),
        login: Some(Arc::new(crate::loginentry::SystemLoginEntry)),
        tasks_app: Some(Arc::new(crate::handover::FamilyTasks::system())),
    };
    // The port is part of the origin, so the wanted one is tried first. When it is taken the server
    // still starts, on another port, and says so.
    let (running, work) = match crate::start_with_work(make(want)).await {
        Ok(r) => r,
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => {
            if appkit_hub::instance::hello_of(want, &IDENTITY)
                .await
                .is_some()
            {
                return Err(format!("a hub is already running on port {want}"));
            }
            eprintln!("note: port {want} is in use, using a free port; the origin changes");
            crate::start_with_work(make(0))
                .await
                .map_err(|e| e.to_string())?
        }
        Err(e) => return Err(e.to_string()),
    };
    let port = running.addr().port();

    let record = HubRecord {
        app: IDENTITY.app.to_owned(),
        port,
        pid: std::process::id(),
        version: crate::version().to_owned(),
        instance: running.instance().to_owned(),
    };
    let written = registry::write_secret(&dir, &control.to_hex())
        .and_then(|()| registry::write_record(&dir, &record));
    if let Err(e) = written {
        registry::remove_secret(&dir);
        registry::remove_record(&dir);
        running.shutdown().await;
        return Err(e.to_string());
    }
    drop(starting);

    println!(
        "{} hub {} on http://127.0.0.1:{port}/",
        IDENTITY.app,
        crate::version()
    );
    println!(
        "run `{} open` for a pairing link; Ctrl-C stops the hub",
        IDENTITY.binary
    );

    // On the heap: the future of `serve` is polled on the main thread, whose stack (1 MB on Windows) a debug build
    // already fills; what waits here must not add to it.
    Box::pin(wait_until_over(&running, &work, &dir, &env)).await;
    // Only this hub's files: a next hub that a `start` brought up while this one ends has written its own. Its secret
    // can come before its record, so the secret file goes only while it still holds this hub's secret.
    registry::remove_own_with_secret(&dir, &record.instance, Some(&control.to_hex()));
    running.shutdown().await;
    Ok(())
}

/// What `open` says when there is no hub to ask: how to start one and open the page in one go.
pub const START_HINT: &str = "start it and open the page with `testing-desktop open`";

/// Ask the running hub for a pairing code and return the link for it.
///
/// # Errors
///
/// A text for the person at the terminal.
pub async fn open() -> Result<String, String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    let record = registry::read_record(&dir)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("no hub is running (no hub.json); {START_HINT}"))?;
    if record.app != IDENTITY.app {
        return Err("hub.json is not from this app".to_owned());
    }
    let secret = registry::read_secret(&dir)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("no control secret: the hub is not running; {START_HINT}"))?;

    // The secret goes only to the process that says it is this hub.
    let hello = client::request(record.port, "GET", &IDENTITY.route("hello"), &[], "")
        .await
        .map_err(|e| format!("the hub does not answer on port {}: {e}", record.port))?;
    let doc: Value = serde_json::from_str(&hello.body).map_err(|_| "not a hub on that port")?;
    if doc["app"] != IDENTITY.app || doc["instance"].as_str() != Some(record.instance.as_str()) {
        return Err(format!(
            "port {} is not the hub of hub.json (a stale file, or another program)",
            record.port
        ));
    }

    let auth = format!("Bearer {secret}");
    let reply = client::request(
        record.port,
        "POST",
        "/api/control/pair",
        &[
            ("Content-Type", "application/json"),
            ("Authorization", &auth),
        ],
        "{}",
    )
    .await
    .map_err(|e| e.to_string())?;
    if reply.status != 200 {
        return Err(format!(
            "the hub refused the request (HTTP {})",
            reply.status
        ));
    }
    let doc: Value = serde_json::from_str(&reply.body).map_err(|e| e.to_string())?;
    let code = doc["code"].as_str().ok_or("the hub sent no code")?;
    Ok(format!("http://127.0.0.1:{}/#pair={code}", record.port))
}

/// A run another app asks for (`open --run <key> [--file <file>]`, from hub-desktop): the key of a repository of the
/// fleet and, if given, a part of a spec file name, each in the form `POST /api/testing/run/start` takes. The link
/// only names it: the page asks the person, and only their click starts the run through that route.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunAsk {
    key: String,
    file: Option<String>,
}

impl RunAsk {
    /// A run of the repository `key`, of its spec files whose name holds `file` when there is one.
    ///
    /// # Errors
    ///
    /// The key or the file part is not one the route takes: a text for the person at the terminal.
    pub fn new(key: &str, file: Option<&str>) -> Result<Self, String> {
        if !crate::engine::is_repo_key(key) {
            return Err(format!(
                "--run must be a key of the fleet (name-<12 hex digits>), not {key:?}"
            ));
        }
        if let Some(file) = file.filter(|f| !crate::launch::is_file_text(f)) {
            return Err(format!(
                "--file must be part of a spec file name (letters, digits, _ - . /), not {file:?}"
            ));
        }
        Ok(Self {
            key: key.to_owned(),
            file: file.map(str::to_owned),
        })
    }

    /// The part of the fragment that names the run, `&run=<key>[&file=<file>]`. A key and a file part hold only
    /// bytes a fragment carries as they are: nothing is escaped.
    #[must_use]
    pub fn fragment(&self) -> String {
        match &self.file {
            Some(file) => format!("&run={}&file={file}", self.key),
            None => format!("&run={}", self.key),
        }
    }

    /// The run a fragment part names, read back the way [`RunAsk::fragment`] writes it; `None` for anything else.
    fn read(tail: &str) -> Option<Self> {
        let rest = tail.strip_prefix("run=")?;
        let ask = match rest.split_once("&file=") {
            Some((key, file)) => Self::new(key, Some(file)).ok()?,
            None => Self::new(rest, None).ok()?,
        };
        (ask.fragment() == format!("&{tail}")).then_some(ask)
    }
}

/// A machine another app asks to show (`open --machine <name>`, from tasks-desktop): the id or the name it has in the
/// list of testing.nvim, `this` for the one the hub runs on. The page finds it there, or says that it does not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MachineAsk(String);

impl MachineAsk {
    /// The longest name.
    const MAX: usize = 80;

    /// From a plain name, as computers have it: letters, digits, `_ - .`.
    ///
    /// # Errors
    ///
    /// It is no plain name: a text for the person at the terminal.
    pub fn new(name: &str) -> Result<Self, String> {
        let plain = (1..=Self::MAX).contains(&name.len())
            && name.starts_with(|c: char| c.is_ascii_alphanumeric())
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'));
        if plain {
            Ok(Self(name.to_owned()))
        } else {
            Err(format!(
                "--machine must be the name of a machine (letters, digits, _ - ., at most {}), not {name:?}",
                Self::MAX
            ))
        }
    }

    /// The part of the fragment that names it, `&machine=<name>`: nothing in it needs an escape.
    #[must_use]
    pub fn fragment(&self) -> String {
        format!("&machine={}", self.0)
    }

    fn read(tail: &str) -> Option<Self> {
        Self::new(tail.strip_prefix("machine=")?).ok()
    }
}

/// What another app asks the page for with a link: a run to be offered, the CI state of commits or a machine to be shown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PageAsk {
    Run(RunAsk),
    Commits(CommitsAsk),
    Machine(MachineAsk),
}

impl PageAsk {
    /// The part of the fragment that names it, with the `&` before it.
    #[must_use]
    pub fn fragment(&self) -> String {
        match self {
            Self::Run(run) => run.fragment(),
            Self::Commits(commits) => commits.fragment(),
            Self::Machine(machine) => machine.fragment(),
        }
    }

    fn read(tail: &str) -> Option<Self> {
        RunAsk::read(tail)
            .map(Self::Run)
            .or_else(|| CommitsAsk::read(tail).map(Self::Commits))
            .or_else(|| MachineAsk::read(tail).map(Self::Machine))
    }
}

/// The link of `open` with what another app asks for: a run is offered and starts only on a click, commits and a
/// machine are shown.
///
/// # Errors
///
/// `url` is not the hub's own pairing link.
pub fn ask_link(url: &str, ask: &PageAsk) -> Result<String, String> {
    if !is_own_link(url) || url.contains('&') {
        return Err("the link is not the hub's own: nothing added".to_owned());
    }
    Ok(format!("{url}{}", ask.fragment()))
}

/// Is this the link `open` prints: the loopback address, a port, `/#pair=` and hex, and nothing
/// else a program could take as an option or a path? After the code it may name what another app
/// asks for, in exactly the form [`ask_link`] writes ([`PageAsk::fragment`]).
#[must_use]
pub fn is_own_link(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://127.0.0.1:") else {
        return false;
    };
    let Some((port, fragment)) = rest.split_once("/#pair=") else {
        return false;
    };
    let (code, ask_ok) = match fragment.split_once('&') {
        Some((code, tail)) => (code, PageAsk::read(tail).is_some()),
        None => (fragment, true),
    };
    !port.is_empty()
        && port.len() <= 5
        && port.bytes().all(|b| b.is_ascii_digit())
        && !code.is_empty()
        && code.len() <= 128
        && code.bytes().all(|b| b.is_ascii_hexdigit())
        && ask_ok
}

/// Open a link of `open` in the default browser. The link is the hub's own, and nothing else is
/// passed.
///
/// # Errors
///
/// The link is not the hub's own, or the program that opens links could not be started.
pub fn launch(url: &str) -> Result<(), String> {
    if !is_own_link(url) {
        return Err("the link is not the hub's own: not opened".to_owned());
    }
    // The port of the link is the only one the browser helper is allowed to open.
    let port = url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|rest| rest.split_once('/'))
        .and_then(|(port, _)| port.parse::<u16>().ok())
        .ok_or("the link has no port: not opened")?;
    appkit_hub::browser::open(url, &[port])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_hubs_own_link_is_opened() {
        assert!(is_own_link(
            "http://127.0.0.1:17618/#pair=00ff00ff00ff00ff00ff00ff00ff00ff"
        ));
        for bad in [
            "",
            "https://127.0.0.1:17618/#pair=ab",
            "http://localhost:17618/#pair=ab",
            "http://127.0.0.1:17618/#pair=",
            "http://127.0.0.1:17618/#pair=ab cd",
            "http://127.0.0.1:17618/#pair=ab&x=1",
            "http://127.0.0.1:17618/path#pair=ab",
            "http://127.0.0.1:1/../#pair=ab",
            "http://127.0.0.1:17618@evil.example/#pair=ab",
            "--help",
            "file:///C:/Windows/System32/calc.exe",
            "http://127.0.0.1:17618/#pair=zz",
        ] {
            assert!(!is_own_link(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_run_another_app_asks_for_is_added_to_the_link_in_one_form() {
        const LINK: &str = "http://127.0.0.1:17618/#pair=00ff00ff00ff00ff00ff00ff00ff00ff";
        let run = |file| PageAsk::Run(RunAsk::new("alpha.nvim-356bf237c7fc", file).unwrap());
        let (suite, file) = (run(None), run(Some("sub/core_spec")));
        let with_suite = ask_link(LINK, &suite).unwrap();
        let with_file = ask_link(LINK, &file).unwrap();
        assert_eq!(with_suite, format!("{LINK}&run=alpha.nvim-356bf237c7fc"));
        assert_eq!(
            with_file,
            format!("{LINK}&run=alpha.nvim-356bf237c7fc&file=sub/core_spec")
        );
        // the link with the run is still the hub's own: it is opened
        assert!(is_own_link(&with_suite) && is_own_link(&with_file));
        // a run is added once, to the hub's own link only
        assert!(ask_link(&with_suite, &suite).is_err());
        assert!(ask_link("http://evil.example/#pair=ab", &suite).is_err());
    }

    #[test]
    fn commits_another_app_asks_for_are_a_link_the_browser_is_handed() {
        const LINK: &str = "http://127.0.0.1:17618/#pair=00ff00ff00ff00ff00ff00ff00ff00ff";
        let list = vec![format!("tasks-desktop@{}", "a".repeat(40)); 20].join(",");
        for list in ["lib.nvim@abc1234,my_repo@0123456789ab", &list] {
            let ask = PageAsk::Commits(CommitsAsk::new(list).unwrap());
            let link = ask_link(LINK, &ask).unwrap();
            assert!(is_own_link(&link), "{link}");
            assert!(appkit_hub::browser::is_allowed(&link, &[17618]), "{link}");
        }
        for bad in [
            "http://127.0.0.1:17618/#pair=ab&commits=",
            "http://127.0.0.1:17618/#pair=ab&commits=lib.nvim:xyz",
            "http://127.0.0.1:17618/#pair=ab&commits=lib.nvim:abc1234&run=alpha-356bf237c7fc",
        ] {
            assert!(!is_own_link(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_machine_another_app_asks_for_is_a_plain_name_in_a_link_the_browser_is_handed() {
        const LINK: &str = "http://127.0.0.1:17618/#pair=00ff00ff00ff00ff00ff00ff00ff00ff";
        for name in ["this", "BOX-1.local", &"a".repeat(80)] {
            let link = ask_link(LINK, &PageAsk::Machine(MachineAsk::new(name).unwrap())).unwrap();
            assert_eq!(link, format!("{LINK}&machine={name}"));
            assert!(is_own_link(&link), "{link}");
            assert!(appkit_hub::browser::is_allowed(&link, &[17618]), "{link}");
        }
        for bad in [
            "",
            "--json",
            "..",
            "a b",
            "a&run=x",
            "a%20b",
            "b\u{f6}x",
            &"a".repeat(81),
        ] {
            assert!(MachineAsk::new(bad).is_err(), "{bad:?}");
            assert!(!is_own_link(&format!("{LINK}&machine={bad}")), "{bad:?}");
        }
    }

    #[test]
    fn a_run_the_route_would_refuse_is_not_asked_for_and_not_opened() {
        for (key, file) in [
            ("alpha.nvim", None),
            ("alpha-356bf237c7f", None),
            ("a b-356bf237c7fc", None),
            ("--trust", Some("x")),
            ("alpha-356bf237c7fc", Some("../etc")),
            ("alpha-356bf237c7fc", Some("--all")),
            ("alpha-356bf237c7fc", Some("a&b")),
            ("alpha-356bf237c7fc", Some("")),
        ] {
            assert!(RunAsk::new(key, file).is_err(), "{key:?} {file:?}");
        }
        for bad in [
            "http://127.0.0.1:17618/#pair=ab&run=alpha.nvim",
            "http://127.0.0.1:17618/#pair=ab&run=alpha-356bf237c7fc&file=..",
            "http://127.0.0.1:17618/#pair=ab&run=alpha-356bf237c7fc&cmd=x",
            "http://127.0.0.1:17618/#pair=ab&file=x&run=alpha-356bf237c7fc",
            "http://127.0.0.1:17618/#pair=ab&run=alpha-356bf237c7fc&file=a&file=b",
            "http://127.0.0.1:17618/#pair=ab&run=alpha-356bf237c7fc&",
            "http://127.0.0.1:17618/#pair=&run=alpha-356bf237c7fc",
        ] {
            assert!(!is_own_link(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_link_that_is_not_the_hubs_own_is_not_launched() {
        for bad in [
            "file:///C:/Windows/System32/calc.exe",
            "http://127.0.0.1:17618/other",
            "http://evil.example/#pair=ab",
        ] {
            let err = launch(bad).unwrap_err();
            assert!(err.contains("not opened"), "{bad}: {err}");
        }
    }

    #[test]
    fn a_run_under_way_or_an_order_keeps_a_hub_that_was_left_alone() {
        let never = || -> Result<bool, String> { panic!("the settings are not read during a run") };
        assert!(stays(true, never, |_| panic!(
            "no order is asked during a run"
        )));
        // No run: the order decides, with `keep_running` as the settings say it.
        assert!(stays(false, || Ok(true), |keep| keep));
        assert!(!stays(false, || Ok(false), |keep| keep));
        assert!(stays(false, || Ok(false), |_| true));
        // Settings that cannot be read keep it too.
        assert!(stays(false, || Err("bad".to_owned()), |_| false));
    }

    #[test]
    fn the_tailnet_name_comes_from_the_environment_then_the_settings() {
        let settings = TestingSettings {
            tailnet_name: Some("pc.example.ts.net".to_owned()),
            ..TestingSettings::default()
        };
        let env = Env::from_pairs([("TESTING_DESKTOP_TAILNET", "pc.example.ts.net:8443")]);
        assert_eq!(
            tailnet_name(&settings, &env).unwrap().as_deref(),
            Some("pc.example.ts.net:8443")
        );
        let empty = Env::from_pairs([("TESTING_DESKTOP_TAILNET", "")]);
        assert_eq!(
            tailnet_name(&settings, &empty).unwrap().as_deref(),
            Some("pc.example.ts.net")
        );
        assert_eq!(
            tailnet_name(&TestingSettings::default(), &Env::default()).unwrap(),
            None
        );
        for bad in ["pc.example.ts.net:443", "https://pc.example.ts.net", "pc/x"] {
            let env = Env::from_pairs([("TESTING_DESKTOP_TAILNET", bad)]);
            assert!(tailnet_name(&settings, &env).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_port_comes_from_the_option_then_the_environment_then_the_file() {
        let file = FileConfig::<TestingSettings> {
            port: Some(20000),
            ..FileConfig::default()
        };
        let env = Env::from_pairs([("TESTING_DESKTOP_PORT", "30000")]);
        let opts = ServeOptions { port: Some(40000) };
        assert_eq!(wanted_port(&opts, &file, &env).unwrap(), 40000);
        let none = ServeOptions::default();
        assert_eq!(wanted_port(&none, &file, &env).unwrap(), 30000);
        assert_eq!(wanted_port(&none, &file, &Env::default()).unwrap(), 20000);
        assert_eq!(
            wanted_port(&none, &FileConfig::default(), &Env::default()).unwrap(),
            IDENTITY.default_port
        );
        // The variables of the other hubs are not read.
        for other in ["TASKS_DESKTOP_PORT", "RULES_DESKTOP_PORT"] {
            let env = Env::from_pairs([(other, "30000")]);
            assert_eq!(
                wanted_port(&none, &FileConfig::default(), &env).unwrap(),
                IDENTITY.default_port,
                "{other}"
            );
        }
    }

    #[test]
    fn a_bad_port_in_the_environment_is_an_error() {
        let none = ServeOptions::default();
        for bad in ["abc", "80", "70000", "-1"] {
            let env = Env::from_pairs([("TESTING_DESKTOP_PORT", bad)]);
            assert!(
                wanted_port(&none, &FileConfig::default(), &env).is_err(),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn only_a_hub_that_watches_holds_a_snapshot_for_long() {
        assert_eq!(
            limits_for(true).snapshot_max_age,
            Some(WATCHED_SNAPSHOT_MAX_AGE)
        );
        assert_eq!(
            limits_for(false).snapshot_max_age,
            Limits::default().snapshot_max_age
        );
    }

    /// A request waits for the engine: a limit below the engine's own cuts off the first read of a fleet.
    #[test]
    fn a_request_may_take_longer_than_the_call_of_the_engine_it_waits_for() {
        for watching in [true, false] {
            assert!(
                limits_for(watching).request_timeout > crate::engine::ENGINE_TIMEOUT,
                "watching: {watching}"
            );
            // a scan that ran on would have nobody left to answer
            assert!(
                limits_for(watching).request_timeout > crate::launch::SCAN_LIMIT,
                "watching: {watching}"
            );
        }
    }

    #[test]
    fn without_an_engine_hello_says_not_ready_and_why() {
        let status = no_engine_status();
        assert!(!status.engine_ready);
        assert_eq!(status.problem, Some("no_engine"));
        assert!(status.capabilities.is_empty());
    }
}
