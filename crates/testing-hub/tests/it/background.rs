//! A hub in the background ends itself (appkit `background::left_alone`): the real program, `start` with a config
//! folder of its own, a short time alone (`TESTING_DESKTOP_ALONE_SECS`), no engine (a Neovim that is not there, so
//! the hub starts at once and asks nobody), and the login entries of the machine left out
//! (`TESTING_DESKTOP_NO_LOGIN_SYNC`).

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use appkit_scratch::Scratch;
use appkit_testkit::wire::{parse, request, Reply};
use serde_json::Value;

/// How long `start` (and `restart`) waits for the hub to come up in these tests (`TESTING_DESKTOP_START_SECS`, appkit
/// `background::start_limit`): its 20 s are too short on a full runner, where the test binaries run side by side. Each
/// helper that waits for a hub to start waits as long. A test of a start that must fail would set its own shorter
/// limit, with a comment; there is none.
const START_SECS: u64 = 90;

fn command(config: &Path) -> Command {
    // The hub it starts inherits the priority.
    crate::common::at_normal_priority();
    let mut c = Command::new(env!("CARGO_BIN_EXE_testing-hub"));
    c.env_clear();
    for (k, v) in std::env::vars_os() {
        let name = k.to_string_lossy().to_ascii_uppercase();
        if !["TESTING_", "RULES_", "TASKS_", "HUB_", "LIB_NVIM"]
            .iter()
            .any(|p| name.starts_with(p))
        {
            c.env(k, v);
        }
    }
    c.env("TESTING_DESKTOP_CONFIG_DIR", config)
        .env("TESTING_DESKTOP_NO_LOGIN_SYNC", "1")
        .env("TESTING_DESKTOP_START_SECS", START_SECS.to_string());
    c
}

/// The limit the tests set is the one appkit reads for this app, and every start of the program in them gets it.
#[test]
fn a_start_in_the_tests_waits_as_long_as_its_helpers() {
    let env =
        appkit_hub::env::Env::from_pairs([("TESTING_DESKTOP_START_SECS", START_SECS.to_string())]);
    assert_eq!(
        appkit_hub::background::start_limit(&testing_hub::background::APP, &env),
        Duration::from_secs(START_SECS)
    );
    let config = Scratch::new("background-start-secs");
    let set = command(&config)
        .get_envs()
        .find(|(k, _)| *k == "TESTING_DESKTOP_START_SECS")
        .and_then(|(_, v)| v.map(|v| v.to_string_lossy().into_owned()));
    assert_eq!(set, Some(START_SECS.to_string()));
}

/// A config folder whose hub has no engine and asks GitHub nothing, with `extra` keys of `config.json`.
fn config(name: &str, extra: &str) -> Scratch {
    let dir = Scratch::new(&format!("background-{name}"));
    let nvim = dir.join("no-nvim.exe");
    let file = format!(
        r#"{{"ask_github":false,"nvim":{}{extra}}}"#,
        serde_json::to_string(&nvim.display().to_string()).unwrap()
    );
    std::fs::write(dir.join("config.json"), file).unwrap();
    dir
}

/// A port nobody uses right now (best effort: it is released again).
fn free_port() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.local_addr().unwrap().port()
}

/// Stops the hub of a config folder when the test ends, however it ends.
struct Background<'a>(&'a Path);

impl Drop for Background<'_> {
    fn drop(&mut self) {
        let _ = command(self.0).arg("stop").output();
    }
}

/// `start` on a port of its own with a short time alone.
fn start_in_background(config: &Path, port: u16, alone_secs: u32) {
    let started = command(config)
        .env("TESTING_DESKTOP_PORT", port.to_string())
        .env("TESTING_DESKTOP_ALONE_SECS", alone_secs.to_string())
        .arg("start")
        .output()
        .unwrap();
    assert!(
        started.status.success(),
        "{}",
        String::from_utf8_lossy(&started.stderr)
    );
    assert!(
        String::from_utf8_lossy(&started.stdout).contains("runs in the background"),
        "{started:?}"
    );
}

/// Whether a hub answers on the port.
fn answers(port: u16) -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(2)).is_ok()
}

/// Wait until the hub of this config folder is gone: no record, nothing on the port.
fn gone_within(config: &Path, port: u16, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    while Instant::now() < deadline {
        if !config.join("hub.json").exists() && !answers(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

fn host(port: u16) -> String {
    format!("127.0.0.1:{port}")
}

/// One request, answered whole.
fn send(port: u16, bytes: &[u8]) -> Reply {
    let mut stream = std::net::TcpStream::connect(host(port)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .unwrap();
    stream.write_all(bytes).unwrap();
    let mut buf = Vec::new();
    let _ = stream.read_to_end(&mut buf);
    parse(&buf)
}

/// One answer on a connection that stays open: the head, then as many bytes as `Content-Length` says.
fn read_one(stream: &mut std::net::TcpStream) -> Reply {
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    while !buf.ends_with(b"\r\n\r\n") {
        stream.read_exact(&mut byte).unwrap();
        buf.push(byte[0]);
    }
    let head = String::from_utf8_lossy(&buf).to_ascii_lowercase();
    let len = head
        .lines()
        .find_map(|l| l.strip_prefix("content-length:"))
        .and_then(|v| v.trim().parse::<usize>().ok())
        .expect("a length");
    let mut body = vec![0u8; len];
    stream.read_exact(&mut body).unwrap();
    buf.extend_from_slice(&body);
    parse(&buf)
}

fn hello(port: u16) -> Value {
    let host = host(port);
    let r = send(
        port,
        &request(
            "GET",
            &testing_hub::IDENTITY.route("hello"),
            &[("Host", &host)],
            b"",
        ),
    );
    assert_eq!(r.status, 200, "{r:?}");
    r.json()
}

/// A hub that was started for a page nobody opened (a browser that never came) does not stay behind: it has no
/// window, so nobody would ever see or stop it.
#[test]
fn a_hub_in_the_background_that_nobody_opens_ends_itself() {
    let config = config("alone", "");
    let port = free_port();
    let _guard = Background(&config);
    // Ten seconds, not two: `start` has to see the hub answer while it lives, also on a machine under load.
    start_in_background(&config, port, 10);

    assert!(
        gone_within(&config, port, Duration::from_secs(40)),
        "the hub still runs: {}",
        std::fs::read_to_string(config.join("hub.log")).unwrap_or_default()
    );
    // It left on its own terms: its record and its secret are gone, and it said why in its log.
    assert!(!config.join("control.secret").exists());
    let log = std::fs::read_to_string(config.join("hub.log")).unwrap();
    assert!(log.contains("no page is connected"), "{log}");
    let none = command(&config).arg("stop").output().unwrap();
    assert!(String::from_utf8_lossy(&none.stdout).contains("no hub is running"));
}

/// The hub stays as long as a page holds a connection with its session, and goes once that page is closed.
#[test]
fn a_hub_in_the_background_stays_while_a_page_is_connected_and_ends_after_it_closed() {
    let config = config("page", "");
    let port = free_port();
    let _guard = Background(&config);
    let alone: u32 = 8;
    start_in_background(&config, port, alone);

    // The page: a pairing link, its session, and a connection that stays open (the event stream).
    let out = command(&config).arg("link").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let url = String::from_utf8(out.stdout).unwrap();
    let code = url
        .lines()
        .next()
        .unwrap()
        .trim()
        .strip_prefix(&format!("http://127.0.0.1:{port}/#pair="))
        .expect("a pairing link")
        .to_owned();
    let host = host(port);
    let origin = format!("http://{host}");
    let body = format!(r#"{{"code":"{code}"}}"#);
    let len = body.len().to_string();
    let paired = send(
        port,
        &request(
            "POST",
            "/auth/exchange",
            &[
                ("Host", &host),
                ("Origin", &origin),
                ("Content-Type", "application/json"),
                ("Content-Length", &len),
            ],
            body.as_bytes(),
        ),
    );
    assert_eq!(paired.status, 200, "{paired:?}");
    let token = paired.json()["token"].as_str().unwrap().to_owned();
    // A page that asks the hub every few seconds on one connection that stays open, as a page does (without an
    // engine the event stream is refused, so the page asks the state of the run).
    let mut page = std::net::TcpStream::connect(&host).unwrap();
    page.set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let ask = |page: &mut std::net::TcpStream| {
        write!(
            page,
            "GET {} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}\r\n\r\n",
            testing_hub::IDENTITY.route("run")
        )
        .unwrap();
        let reply = read_one(page);
        assert_eq!(reply.status, 200, "{reply:?}");
    };
    // More than twice the time alone: the page is still connected, so the hub is still there.
    let until = Instant::now() + Duration::from_secs(u64::from(alone) * 2 + 4);
    while Instant::now() < until {
        ask(&mut page);
        std::thread::sleep(Duration::from_secs(2));
    }
    assert_eq!(hello(port)["app"], "testing-desktop");
    assert!(config.join("hub.json").exists());

    drop(page);
    assert!(
        gone_within(&config, port, Duration::from_secs(u64::from(alone) + 40)),
        "the page is closed and the hub still runs"
    );
}

/// An order to stay is the person's: `keep_running` in the settings keeps a hub in the background without a page.
/// A hub in a terminal is never left alone either: the person there ends it.
#[test]
fn a_hub_with_an_order_to_stay_and_a_hub_in_a_terminal_do_not_end_themselves() {
    let config = config("keep", r#","keep_running":true"#);
    let port = free_port();
    let _guard = Background(&config);
    start_in_background(&config, port, 1);

    let terminal = self::config("terminal", "");
    let terminal_port = free_port();
    let child = command(&terminal)
        .env("TESTING_DESKTOP_ALONE_SECS", "1")
        .args(["serve", "--port", &terminal_port.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("testing-hub starts");
    let _hub = Terminal(child);
    let deadline = Instant::now() + Duration::from_secs(START_SECS);
    while !terminal.join("hub.json").exists() {
        assert!(Instant::now() < deadline, "the hub never wrote hub.json");
        std::thread::sleep(Duration::from_millis(50));
    }

    std::thread::sleep(Duration::from_secs(6));
    assert_eq!(hello(port)["app"], "testing-desktop");
    assert_eq!(hello(terminal_port)["app"], "testing-desktop");
    // `stop` ends the hub of the terminal too, in an orderly way: it takes its record with it.
    let stopped = command(&terminal).arg("stop").output().unwrap();
    assert!(stopped.status.success(), "{stopped:?}");
    assert!(
        gone_within(&terminal, terminal_port, Duration::from_secs(20)),
        "the hub of the terminal still runs"
    );
}

/// The hub of a terminal, ended when the test ends.
struct Terminal(Child);

impl Drop for Terminal {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Two starts at the same moment while a stranger holds the wanted port: one hub comes up (on a free port) and the
/// other start finds it. The stranger never answers, so each start asks it for seconds whether it is a hub: without
/// the lock of the start (`appkit_hub::instance::start_lock`) both are past "does a hub run?" long before either
/// writes `hub.json`: both come up, or one trips over the files of the other and takes them away.
#[test]
fn two_starts_at_once_with_a_taken_port_bring_one_hub() {
    let config = config("two-starts", "");
    let stranger = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = stranger.local_addr().unwrap().port();
    let said = |name: &str| std::fs::read_to_string(config.join(name)).unwrap();
    let start = |name: &str| {
        Terminal(
            command(&config)
                .args(["serve", "--port", &port.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::from(
                    std::fs::File::create(config.join(name)).unwrap(),
                ))
                .spawn()
                .expect("testing-hub starts"),
        )
    };
    let mut hubs = [start("one.txt"), start("two.txt")];

    // The start that is refused ends once the other one is up.
    let deadline = Instant::now() + Duration::from_secs(START_SECS);
    let ended = loop {
        let ended = hubs.each_mut().map(|h| h.0.try_wait().unwrap());
        if ended.iter().any(Option::is_some) {
            break ended;
        }
        assert!(
            Instant::now() < deadline,
            "both starts run\n{}\n{}",
            said("one.txt"),
            said("two.txt")
        );
        std::thread::sleep(Duration::from_millis(50));
    };
    let (up, refused, why) = match ended {
        [None, Some(status)] => (&hubs[0], status, said("two.txt")),
        [Some(status), None] => (&hubs[1], status, said("one.txt")),
        both => panic!(
            "not exactly one hub: {both:?}\n{}\n{}",
            said("one.txt"),
            said("two.txt")
        ),
    };
    assert_eq!(refused.code(), Some(1), "{why}");
    assert!(why.contains("a hub is already running"), "{why}");
    let record: Value =
        serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap()).unwrap();
    assert_eq!(record["pid"], up.0.id());
    assert_ne!(record["port"], port, "the stranger still holds the port");
}

/// The commands every hub app shares, on a hub that runs in the background: `status` names it (text and JSON, exit
/// code 0), `restart` leaves another process in its place, `quit` ends it and `status` then says it is gone (exit 1).
#[test]
fn status_restart_and_quit_work_on_a_hub_in_the_background() {
    let config = config("common", "");
    let port = free_port();
    let _guard = Background(&config);
    start_in_background(&config, port, 120);

    let on = command(&config).arg("status").output().unwrap();
    assert_eq!(on.status.code(), Some(0), "{on:?}");
    let said = String::from_utf8_lossy(&on.stdout).into_owned();
    assert!(
        said.starts_with("testing-desktop: running (process ")
            && said.contains(&format!("port {port},")),
        "{said}"
    );
    let json = command(&config)
        .args(["status", "--json"])
        .output()
        .unwrap();
    let doc: Value = serde_json::from_slice(&json.stdout).unwrap();
    assert_eq!(doc["running"], true);
    assert_eq!(doc["port"], port);

    let before = doc["pid"].clone();
    let restarted = command(&config)
        .env("TESTING_DESKTOP_PORT", port.to_string())
        .env("TESTING_DESKTOP_ALONE_SECS", "120")
        .arg("restart")
        .output()
        .unwrap();
    assert!(restarted.status.success(), "{restarted:?}");
    let after: Value = serde_json::from_slice(
        &command(&config)
            .args(["status", "--json"])
            .output()
            .unwrap()
            .stdout,
    )
    .unwrap();
    assert_eq!(after["running"], true, "{restarted:?}");
    assert_ne!(
        after["pid"], before,
        "the hub after restart is a new process"
    );

    let quit = command(&config).arg("quit").output().unwrap();
    assert!(quit.status.success(), "{quit:?}");
    let end = Instant::now() + Duration::from_secs(20);
    while command(&config)
        .arg("status")
        .output()
        .unwrap()
        .status
        .code()
        != Some(1)
    {
        assert!(Instant::now() < end, "the hub did not end on quit");
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// A hub that ends takes away only its own `hub.json` and `control.secret`. A next hub that came up while it ended (a
/// `start` right after a `stop`) has written its own by then; before, the ending hub removed them and the next one ran
/// on without them (`status`: not running).
#[test]
fn a_hub_that_ends_leaves_the_files_of_a_next_hub() {
    let config = config("handover", "");
    let port = free_port();
    let _guard = Background(&config);
    start_in_background(&config, port, 600);
    let secret = std::fs::read_to_string(config.join("control.secret"))
        .unwrap()
        .trim()
        .to_owned();
    // The next hub's files, written over those of the running one.
    let mut record: Value =
        serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap()).unwrap();
    let next_instance = "5ucce55or0".repeat(3);
    assert_ne!(record["instance"], next_instance.as_str());
    record["instance"] = next_instance.clone().into();
    std::fs::write(config.join("hub.json"), record.to_string()).unwrap();
    std::fs::write(config.join("control.secret"), "5ecre7").unwrap();

    // The running hub is asked to end through its control route, with the secret it knows.
    let host = host(port);
    let auth = format!("Bearer {secret}");
    let reply = send(
        port,
        &request(
            "POST",
            appkit_hub::guard::CONTROL_STOP_PATH,
            &[
                ("Host", &host),
                ("Authorization", &auth),
                ("Content-Type", "application/json"),
                ("Content-Length", "2"),
            ],
            b"{}",
        ),
    );
    assert_eq!(reply.status, 200, "{reply:?}");
    let deadline = Instant::now() + Duration::from_secs(30);
    while answers(port) {
        assert!(Instant::now() < deadline, "the hub did not end");
        std::thread::sleep(Duration::from_millis(100));
    }
    // The files go before the port closes (`remove_own_with_secret`, then `shutdown`).

    let left: Value =
        serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap()).unwrap();
    assert_eq!(left["instance"], next_instance.as_str());
    assert_eq!(
        std::fs::read_to_string(config.join("control.secret")).unwrap(),
        "5ecre7"
    );
}

/// A next hub writes its `control.secret` before its `hub.json`. When the ending hub cleans up in between, `hub.json`
/// still names the ending hub: its record goes, but the next hub's secret stays (appkit `remove_own_with_secret`).
/// Before, the ending hub removed whatever secret was there, and the next hub could not be stopped or paired.
#[test]
fn a_hub_that_ends_leaves_a_secret_that_a_next_hub_wrote_before_its_record() {
    let config = config("secret-first", "");
    let port = free_port();
    let _guard = Background(&config);
    start_in_background(&config, port, 600);
    let secret = std::fs::read_to_string(config.join("control.secret"))
        .unwrap()
        .trim()
        .to_owned();
    // Only the next hub's secret; its record is not written yet.
    std::fs::write(config.join("control.secret"), "5ecre7").unwrap();

    let host = host(port);
    let auth = format!("Bearer {secret}");
    let reply = send(
        port,
        &request(
            "POST",
            appkit_hub::guard::CONTROL_STOP_PATH,
            &[
                ("Host", &host),
                ("Authorization", &auth),
                ("Content-Type", "application/json"),
                ("Content-Length", "2"),
            ],
            b"{}",
        ),
    );
    assert_eq!(reply.status, 200, "{reply:?}");
    let deadline = Instant::now() + Duration::from_secs(30);
    while answers(port) {
        assert!(Instant::now() < deadline, "the hub did not end");
        std::thread::sleep(Duration::from_millis(100));
    }

    assert!(
        !config.join("hub.json").exists(),
        "the ending hub's record stays"
    );
    assert_eq!(
        std::fs::read_to_string(config.join("control.secret")).unwrap(),
        "5ecre7"
    );
}

/// `open --run` (hub-desktop asks for a run): the hub starts as with `open`, and the link of the page names the run
/// after the pairing code, in the form the page reads (`ui/src/lib/runlink.ts`). The link only asks: the page starts
/// nothing until the person confirms. `TESTING_DESKTOP_NO_LAUNCH` prints the link instead of opening a browser.
#[test]
fn open_with_a_run_opens_the_page_with_the_run_in_its_link() {
    let config = config("open-run", "");
    let port = free_port();
    let _guard = Background(&config);
    let out = command(&config)
        .env("TESTING_DESKTOP_PORT", port.to_string())
        .env("TESTING_DESKTOP_ALONE_SECS", "10")
        .env("TESTING_DESKTOP_NO_LAUNCH", "1")
        .args([
            "open",
            "--run",
            "alpha.nvim-356bf237c7fc",
            "--file",
            "sub/core",
        ])
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    let text = String::from_utf8(out.stdout).unwrap();
    let link = text.lines().last().unwrap().trim();
    let code = link
        .strip_prefix(&format!("http://127.0.0.1:{port}/#pair="))
        .and_then(|rest| rest.strip_suffix("&run=alpha.nvim-356bf237c7fc&file=sub/core"))
        .unwrap_or_else(|| panic!("a pairing link with the run: {text}"));
    assert!(
        !code.is_empty() && code.bytes().all(|b| b.is_ascii_hexdigit()),
        "{link}"
    );
}
