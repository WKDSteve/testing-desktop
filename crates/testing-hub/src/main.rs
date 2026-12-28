//! The commands of testing-desktop (the program `testing-hub`; `install` makes it the command `testing-desktop`):
//! those every hub app shares (`appkit_hub::cli`: `start`, `stop`/`quit`, `restart`, `status`, `open`, `link`, `logs`,
//! `paths`, `version`, `help`) and its own (`serve`, `autostart`, `install`, `uninstall`, `phone`, `open --run`,
//! `open --commits`, `open --machine`).
//! Without an argument (a double click) it starts the hub in the background and opens the browser.
//!
//! Exit codes: 0 done, 1 failed (`status`: the hub does not run), 2 wrong arguments.
//!
//! The release build is a window program (appkit `docs/PROCESSES.md`, "A hub is a window program"): Windows
//! opens no console window for the link, the login entry or a double click, and from a terminal it attaches to
//! the terminal's console. A debug build stays a console program.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use appkit_core::console::{self, Console};
use appkit_hub::cli::{self, Parsed, Verb};
use testing_hub::app::{self, MachineAsk, PageAsk, RunAsk, ServeOptions};
use testing_hub::background::{self, Autostart, InstallOptions, UninstallOptions};
use testing_hub::commits::CommitsAsk;

/// The command in the terminal (the program is `testing-hub`).
const COMMAND: &str = "testing-desktop";

/// The commands of testing-desktop that are not common to the hub apps, by the name `help <command>` takes.
const OWN_USAGE: [(&str, &str); 5] = [
    (
        "serve",
        "  testing-desktop serve [--port <1024-65535>] run the hub in this terminal until Ctrl-C
                                              (without --port: TESTING_DESKTOP_PORT, else port of
                                              config.json, else 17618)\n",
    ),
    (
        "autostart",
        "  testing-desktop autostart on|off|status     start the hub with your login (Windows: a link in the
                                              Startup folder; Linux: autostart entry; macOS: launch agent)\n",
    ),
    (
        "install",
        "  testing-desktop install [--autostart] [--shortcut] [--no-path]
                                              copy this program to a fixed place (a build then does
                                              not fight the running hub for the file) and make the
                                              command `testing-desktop` for every new terminal; the
                                              Start menu gets a link, --shortcut adds one on the
                                              desktop; --no-path leaves your PATH alone\n",
    ),
    (
        "uninstall",
        "  testing-desktop uninstall [--purge-settings]
                                              stop the hub, take away the login entry, the link and
                                              the command; --purge-settings also removes the settings
                                              (never the results of testing.nvim); the program file is
                                              left for the script\n",
    ),
    (
        "phone",
        "  testing-desktop phone pair [--tailnet <name> | --tunnel] [--no-window]
                                              a one-time pairing link for testing mobil, as a QR code
                                              (TESTING_DESKTOP_TAILNET, else the tailnet name of
                                              config.json, else the loopback port for an SSH tunnel);
                                              in a terminal the code is also opened as a picture, not
                                              with --no-window
  testing-desktop phone list                  the paired phones: id, name, level
  testing-desktop phone level <id> read|trigger
                                              let a phone start a red run again (trigger), or not
  testing-desktop phone revoke <id>           forget a phone; its sessions end at once\n",
    ),
];

/// `open` with a run another app asks for (hub-desktop): an own form of the common `open`, so not a word of its own
/// for `help <command>` or the completion.
const OPEN_RUN_USAGE: &str = "  testing-desktop open --run <key> [--file <file>]
                                              open the page as `open` does and ask there whether to
                                              run the suite of the repository <key> of the fleet (or
                                              its spec files whose name holds <file>); nothing runs
                                              until it is started on the page\n";

/// `open` with the commits another app wants to see the CI state of (tasks-desktop); in the help like `OPEN_RUN_USAGE`.
const OPEN_COMMITS_USAGE: &str = "  testing-desktop open --commits <repo>@<sha>[,<repo>@<sha>...]
                                              open the page as `open` does and show there how the CI
                                              run of each of these commits ended (the field `commits`
                                              of a task; at most 20)\n";

/// `open` at one machine of the pool (tasks-desktop); in the help like `OPEN_RUN_USAGE`.
const OPEN_MACHINE_USAGE: &str = "  testing-desktop open --machine <name>
                                              open the page as `open` does at this machine: what runs
                                              and ran on it (its id or name in `testing machines`;
                                              `this` for this computer)\n";

/// The own commands of the app, for the tab completion (`usage` explains `areas`).
fn own_words() -> Vec<&'static str> {
    OWN_USAGE
        .iter()
        .map(|(name, _)| if *name == "usage" { "areas" } else { *name })
        .collect()
}

/// The text of `help`: the common commands, then the own ones, then what the background hub does.
fn usage() -> String {
    let mut out = String::from("usage:\n");
    out.push_str(&cli::usage_lines(COMMAND));
    for (_, lines) in OWN_USAGE {
        out.push_str(lines);
    }
    out.push_str(OPEN_RUN_USAGE);
    out.push_str(OPEN_COMMITS_USAGE);
    out.push_str(OPEN_MACHINE_USAGE);
    out.push_str(
        "\nThe hub in the background has no window (its log: testing-desktop logs). It ends itself when no page has
been open for ten minutes (TESTING_DESKTOP_ALONE_SECS, 1 to 86400 seconds, sets another time), unless keep_running
is set in config.json, a phone is paired, it starts with the login, what started it asks for it (TESTING_DESKTOP_STAY,
as hub-desktop sets it), or a run is under way. A hub that `start --open` or `open` started is stopped again when the
page cannot be opened.
Exit codes: 0 done, 1 failed (status: the hub does not run), 2 wrong arguments.",
    );
    out
}

/// What one command does, for `help <command>`: the common text or the own one; `open` with its own forms.
fn help_of(command: &str) -> Option<String> {
    cli::help(command, COMMAND)
        .map(|text| {
            if command == "open" {
                let own = format!("{OPEN_RUN_USAGE}{OPEN_COMMITS_USAGE}{OPEN_MACHINE_USAGE}");
                format!("{}\n{}", text.trim_end(), own.trim_end())
            } else {
                text
            }
        })
        .or_else(|| {
            OWN_USAGE
                .iter()
                .find(|(name, _)| *name == command)
                .map(|(_, lines)| lines.trim_end().to_owned())
        })
}

/// Why the program ends without having done its work, and with which exit code.
struct Failed {
    message: String,
    code: i32,
}

impl Failed {
    /// Wrong arguments: exit code 2.
    fn usage(message: String) -> Self {
        Self {
            message,
            code: cli::USAGE_EXIT,
        }
    }
}

impl From<String> for Failed {
    /// A command that failed: exit code 1.
    fn from(message: String) -> Self {
        Self { message, code: 1 }
    }
}

fn parse_port(args: &[String]) -> Result<Option<u16>, Failed> {
    match args {
        [] => Ok(None),
        [flag, value] if flag == "--port" => value
            .parse::<u16>()
            .ok()
            .filter(|p| *p >= 1024)
            .map(Some)
            .ok_or_else(|| {
                Failed::usage(format!(
                    "--port must be a number from 1024 to 65535, not {value:?}"
                ))
            }),
        _ => Err(Failed::usage(usage())),
    }
}

/// Open the page of the hub that was just started or found, in the browser (`print_only`: print the link instead).
/// Its future is on the heap and made here, not in the `match` of `run`: a large future made there takes room in the
/// stack of the main thread for every command, which overflows it in a debug build.
fn open_page(
    started: String,
    print_only: bool,
    ask: Option<PageAsk>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>>>> {
    Box::pin(async move {
        let page = async {
            let mut url = app::open().await?;
            if let Some(ask) = &ask {
                url = app::ask_link(&url, ask)?;
            }
            if print_only {
                println!("{url}");
                Ok(())
            } else {
                app::launch(&url)
            }
        };
        open_or_stop(&started, page, background::stop).await
    })
}

/// Open the page of the hub that was just started or found (`started` is what the start printed). A hub this call
/// started for the page does not stay behind when the page cannot be opened: it has no window, nobody would see it.
/// One that ran already is not this call's to stop.
async fn open_or_stop<P, S, F>(started: &str, page: P, stop: S) -> Result<(), String>
where
    P: std::future::Future<Output = Result<(), String>>,
    S: FnOnce() -> F,
    F: std::future::Future<Output = Result<String, String>>,
{
    let Err(why) = page.await else {
        return Ok(());
    };
    if !background::started_now(started) {
        return Err(why);
    }
    Err(match stop().await {
        Ok(_) => format!("{why}; the hub that was started for the page is stopped again"),
        Err(left) => format!("{why}; the hub that was started for the page still runs: {left}"),
    })
}

/// A console that was opened by a double click closes with the program: an error is read before that.
fn wait_for_enter() {
    use std::io::{BufRead, IsTerminal, Write};
    if std::io::stdin().is_terminal() {
        eprint!("Press Enter to close this window.");
        let _ = std::io::stderr().flush();
        let _ = std::io::stdin().lock().lines().next();
    }
}

/// Whether the link of a page is printed instead of opened (`TESTING_DESKTOP_NO_LAUNCH`: the tests).
fn print_only() -> bool {
    std::env::var_os(testing_hub::IDENTITY.var("NO_LAUNCH")).is_some()
}

/// The hub in the background, then its page in the browser (`start --open`, `open`, `restart --open`); with `ask`,
/// the page offers that run (`open --run`), shows those commits (`open --commits`) or that machine
/// (`open --machine`).
async fn start_and_open(ask: Option<PageAsk>) -> Result<(), String> {
    let started = background::start().await?;
    print!("{started}");
    open_page(started, print_only(), ask).await
}

/// The words after `open --run`: `<key>`, then `--file <file>` or nothing. Checked before a hub is started.
fn parse_open_run(args: &[String]) -> Result<RunAsk, Failed> {
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    let (key, file) = match words.as_slice() {
        [key] => (*key, None),
        [key, "--file", file] => (*key, Some(*file)),
        _ => return Err(Failed::usage(format!("usage:{}{OPEN_RUN_USAGE}", '\n'))),
    };
    RunAsk::new(key, file).map_err(Failed::usage)
}

/// The command the arguments name; the exit code when it ran. Apart from `main` so that its future lives on the heap:
/// the main thread of Windows has 1 MB of stack, and the future of all the commands together is too big for it in a
/// debug build; each command is boxed on its own.
async fn run(args: Vec<String>) -> Result<i32, Failed> {
    let verb = match cli::parse(&args) {
        Parsed::Common(verb) => verb,
        Parsed::Usage(text) => return Err(Failed::usage(text)),
        Parsed::Own => return Box::pin(run_own(&args)).await.map(|()| 0),
    };
    match verb {
        Verb::Click | Verb::Start { open: true } | Verb::Open => {
            Box::pin(start_and_open(None)).await?;
        }
        Verb::Start { open: false } => print!("{}", Box::pin(background::start()).await?),
        Verb::Stop => print!("{}", Box::pin(background::stop()).await?),
        Verb::Restart { open } => {
            print!("{}", Box::pin(background::stop()).await?);
            if open {
                Box::pin(start_and_open(None)).await?;
            } else {
                print!("{}", Box::pin(background::start()).await?);
            }
        }
        Verb::Status { json } => {
            let status = Box::pin(cli::status(&background::APP, testing_hub::version())).await;
            if json {
                println!("{}", status.json());
            } else {
                print!("{}", status.text());
            }
            return Ok(status.exit_code());
        }
        Verb::Link => println!("{}", Box::pin(app::open()).await?),
        Verb::Logs { lines, follow } => {
            Box::pin(cli::logs(&background::APP, lines, follow)).await?;
        }
        Verb::Paths => print!("{}", cli::paths(&background::APP)),
        Verb::Completions(shell) => print!(
            "{}",
            cli::completions_script(shell, &[COMMAND, "testing-hub"], &own_words())
        ),
        Verb::Version => println!("{}", testing_hub::version_line()),
        Verb::Help(None) => println!("{}", usage()),
        Verb::Help(Some(command)) => match help_of(&command) {
            Some(text) => println!("{text}"),
            None => {
                return Err(Failed::usage(format!(
                    "no command {command:?}\n\n{}",
                    usage()
                )));
            }
        },
    }
    Ok(0)
}

/// The commands of testing-desktop itself.
async fn run_own(args: &[String]) -> Result<(), Failed> {
    match args.first().map(String::as_str) {
        Some("open") if args.get(1).map(String::as_str) == Some("--run") => {
            let run = parse_open_run(&args[2..])?;
            Box::pin(start_and_open(Some(PageAsk::Run(run)))).await?;
        }
        Some("open") if args.get(1).map(String::as_str) == Some("--commits") => {
            let [_, _, list] = args else {
                return Err(Failed::usage(format!("usage:{}{OPEN_COMMITS_USAGE}", '\n')));
            };
            let commits = CommitsAsk::new(list).map_err(Failed::usage)?;
            Box::pin(start_and_open(Some(PageAsk::Commits(commits)))).await?;
        }
        Some("open") if args.get(1).map(String::as_str) == Some("--machine") => {
            let [_, _, name] = args else {
                return Err(Failed::usage(format!("usage:{}{OPEN_MACHINE_USAGE}", '\n')));
            };
            let machine = MachineAsk::new(name).map_err(Failed::usage)?;
            Box::pin(start_and_open(Some(PageAsk::Machine(machine)))).await?;
        }
        Some("serve") => {
            let port = parse_port(&args[1..])?;
            Box::pin(app::serve(ServeOptions { port })).await?;
        }
        Some("install") => {
            let mut opts = InstallOptions::default();
            for arg in &args[1..] {
                match arg.as_str() {
                    "--autostart" => opts.autostart = true,
                    "--shortcut" => opts.shortcut = true,
                    word if opts.take_word(word) => {}
                    _ => return Err(Failed::usage(usage())),
                }
            }
            print!("{}", Box::pin(background::install(opts)).await?);
        }
        Some("uninstall")
            if args.len() == 1 || (args.len() == 2 && args[1] == "--purge-settings") =>
        {
            let opts = UninstallOptions {
                purge_settings: args.len() == 2,
            };
            print!("{}", Box::pin(background::uninstall(opts)).await?);
        }
        Some("autostart") if args.len() == 2 => {
            let what = match args[1].as_str() {
                "on" => Autostart::On,
                "off" => Autostart::Off,
                "status" => Autostart::Status,
                _ => return Err(Failed::usage(usage())),
            };
            print!("{}", background::autostart(what)?);
        }
        Some("phone") => {
            // `phone` answers a call it does not understand with the usage it was given: that is wrong arguments.
            let text = usage();
            match Box::pin(app::phone(&args[1..], &text)).await {
                Ok(done) => print!("{done}"),
                Err(e) if e == text => return Err(Failed::usage(e)),
                Err(e) => return Err(Failed::from(e)),
            }
        }
        _ => return Err(Failed::usage(usage())),
    }
    Ok(())
}

fn main() {
    // First, before the runtime: on Linux and macOS this program is also the watcher of the process group of each
    // child it starts (started with `--appkit-child-watcher`, it only waits and never returns here); docs/PROCESSES.md.
    appkit_core::child::watcher_main();
    hub_main();
}

#[tokio::main]
async fn hub_main() {
    // Before the first line is written.
    let console = console::attach_parent();
    console::report_panics("testing-hub");
    let args: Vec<String> = std::env::args().skip(1).collect();
    let by_click = args.is_empty();
    match Box::pin(run(args)).await {
        Ok(0) => {}
        // `status` of a hub that does not run: said on stdout already, only the exit code is left.
        Ok(code) => std::process::exit(code),
        Err(failed) => {
            // stderr, or a message box when nobody reads it (the link of a window program).
            console::report("testing-hub", &failed.message);
            // In the console of a terminal the shell reads the same keys: only a console of its own waits.
            if by_click && console == Console::Own {
                wait_for_enter();
            }
            std::process::exit(failed.code);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{help_of, open_or_stop, usage};
    use appkit_hub::background::{alone_grace, has_order, stay_var};
    use appkit_hub::env::Env;
    use std::cell::Cell;
    use std::time::Duration;
    use testing_hub::background::APP;
    use testing_hub::IDENTITY;

    #[test]
    fn the_help_of_serve_says_where_the_port_comes_from() {
        let serve = help_of("serve").unwrap();
        for word in [IDENTITY.var("PORT"), IDENTITY.default_port.to_string()] {
            assert!(serve.contains(&word), "{word}: {serve}");
        }
    }

    #[test]
    fn the_usage_names_what_keeps_a_hub_in_the_background() {
        let text = usage();
        // The starter's word is an order to stay, so the help lists it.
        let stay = stay_var(&IDENTITY);
        let tests = IDENTITY.var("NO_LOGIN_SYNC");
        let env = Env::from_pairs([(stay.as_str(), "1"), (tests.as_str(), "1")]);
        assert!(has_order(&APP, &env, false, 0));
        assert!(text.contains(&stay), "{stay}: {text}");

        // The time alone: its variable and the range it takes.
        let alone = IDENTITY.var("ALONE_SECS");
        let grace = |value: &str| alone_grace(&APP, &Env::from_pairs([(alone.as_str(), value)]));
        let unset = grace("0");
        assert_eq!(unset, Duration::from_secs(10 * 60));
        assert_eq!(grace("86401"), unset);
        assert_eq!(grace("1"), Duration::from_secs(1));
        assert_eq!(grace("86400"), Duration::from_secs(86_400));
        assert!(text.contains("ten minutes"), "{text}");
        let range = format!("{alone}, 1 to 86400 seconds");
        assert!(text.contains(&range), "{range}: {text}");
    }

    const STARTED: &str = "the hub runs in the background (port 1, process 2)
";
    const FOUND: &str = "a hub is already running (port 1, process 2)
";

    async fn run(
        started: &str,
        page: Result<(), String>,
        stop: Result<String, String>,
    ) -> (Result<(), String>, bool) {
        let stopped = Cell::new(false);
        let said = open_or_stop(started, async { page }, || {
            stopped.set(true);
            async { stop }
        })
        .await;
        (said, stopped.get())
    }

    #[tokio::test]
    async fn a_hub_started_for_a_page_that_does_not_open_is_stopped_again() {
        let (said, stopped) = run(STARTED, Err("no browser".to_owned()), Ok(String::new())).await;
        assert!(stopped);
        let why = said.unwrap_err();
        assert!(
            why.starts_with("no browser; ") && why.ends_with("is stopped again"),
            "{why}"
        );
        let (said, stopped) = run(
            STARTED,
            Err("no browser".to_owned()),
            Err("denied".to_owned()),
        )
        .await;
        assert!(stopped);
        assert!(said.unwrap_err().ends_with("still runs: denied"));
    }

    #[tokio::test]
    async fn a_hub_that_ran_already_or_a_page_that_opened_is_left_alone() {
        let (said, stopped) = run(FOUND, Err("no browser".to_owned()), Ok(String::new())).await;
        assert!(!stopped);
        assert_eq!(said, Err("no browser".to_owned()));
        let (said, stopped) = run(STARTED, Ok(()), Ok(String::new())).await;
        assert!(!stopped);
        assert_eq!(said, Ok(()));
    }

    /// The kit starts a hub with the login through a link in the Startup folder (appkit-hub `background`).
    #[test]
    fn the_help_of_autostart_names_the_link_in_the_startup_folder() {
        let text = super::help_of("autostart").unwrap();
        let words = text.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(words.contains("a link in the Startup folder"), "{text}");
        assert!(!words.contains("Run key"), "{text}");
    }
}
