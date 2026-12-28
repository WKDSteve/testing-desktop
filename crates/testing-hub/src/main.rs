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

use appkit_hub::background::Background;
use appkit_hub::program::{self, Failed, Program, Step, Words};
use testing_hub::app::{self, MachineAsk, PageAsk, RunAsk, ServeOptions};
use testing_hub::commits::CommitsAsk;
use testing_hub::{background, IDENTITY};

/// The commands of testing-desktop that are not common to the hub apps, by the name `help <command>` takes.
const OWN: [(&str, &str); 8] = [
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
    ("open", OPEN_RUN_USAGE),
    ("open", OPEN_COMMITS_USAGE),
    ("open", OPEN_MACHINE_USAGE),
];

/// `open` with a run another app asks for (hub-desktop): an own form of the common `open`.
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

/// What the program says about itself.
const WORDS: Words = Words {
    identity: &IDENTITY,
    own: &OWN,
    also: &[],
    after: "\nThe hub in the background has no window (its log: testing-desktop logs). It ends itself when no page has
been open for ten minutes (TESTING_DESKTOP_ALONE_SECS, 1 to 86400 seconds, sets another time), unless keep_running
is set in config.json, a phone is paired, it starts with the login, what started it asks for it (TESTING_DESKTOP_STAY,
as hub-desktop sets it), or a run is under way. A hub that `start --open` or `open` started is stopped again when the
page cannot be opened.
Exit codes: 0 done, 1 failed (status: the hub does not run), 2 wrong arguments.",
};

/// testing-hub as a program; the common commands are the kit's (`appkit_hub::program`).
struct Testing;

impl Program for Testing {
    fn app(&self) -> &Background<'static> {
        &background::APP
    }

    fn words(&self) -> Words {
        WORDS
    }

    fn version_line(&self) -> String {
        testing_hub::version_line()
    }

    fn link(&self) -> Step<'_, Result<String, String>> {
        Box::pin(app::open())
    }

    fn is_place(&self, text: &str) -> bool {
        app::is_ask(text)
    }

    fn own<'a>(&'a self, args: &'a [String]) -> Step<'a, Result<i32, Failed>> {
        Box::pin(async move { run_own(args).await.map(|()| 0) })
    }
}

/// The hub in the background, then its page in the browser, which offers that run (`open --run`), shows those commits
/// (`open --commits`) or that machine (`open --machine`).
async fn open_ask(ask: PageAsk) -> Result<(), String> {
    let started = background::start().await?;
    let page = async { Testing.show(&app::ask_link(&app::open().await?, &ask)?) };
    Testing.open_after(started, Box::pin(page)).await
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

/// The commands of testing-desktop itself.
async fn run_own(args: &[String]) -> Result<(), Failed> {
    let Some((command, rest)) = args.split_first() else {
        return Err(WORDS.wrong());
    };
    match command.as_str() {
        "open" => {
            let ask = match rest.split_first() {
                Some((form, words)) if form == "--run" => PageAsk::Run(parse_open_run(words)?),
                Some((form, words)) if form == "--commits" => {
                    let [list] = words else {
                        return Err(Failed::usage(format!("usage:{}{OPEN_COMMITS_USAGE}", '\n')));
                    };
                    PageAsk::Commits(CommitsAsk::new(list).map_err(Failed::usage)?)
                }
                Some((form, words)) if form == "--machine" => {
                    let [name] = words else {
                        return Err(Failed::usage(format!("usage:{}{OPEN_MACHINE_USAGE}", '\n')));
                    };
                    PageAsk::Machine(MachineAsk::new(name).map_err(Failed::usage)?)
                }
                _ => return Err(WORDS.wrong()),
            };
            Box::pin(open_ask(ask)).await?;
        }
        "serve" => {
            let port = program::port_words(&WORDS, rest)?;
            Box::pin(app::serve(ServeOptions { port })).await?;
        }
        "install" => {
            let opts = program::install_words(&WORDS, rest, |_| false)?;
            print!("{}", Box::pin(background::install(opts)).await?);
        }
        "uninstall" => {
            let opts = program::uninstall_words(&WORDS, rest)?;
            print!("{}", Box::pin(background::uninstall(opts)).await?);
        }
        "autostart" => {
            let what = program::autostart_word(&WORDS, rest)?;
            print!("{}", background::autostart(what)?);
        }
        "phone" => {
            // `phone` answers a call it does not understand with the usage it was given: that is wrong arguments.
            let text = WORDS.usage();
            match Box::pin(app::phone(rest, &text)).await {
                Ok(done) => print!("{done}"),
                Err(e) if e == text => return Err(Failed::usage(e)),
                Err(e) => return Err(Failed::from(e)),
            }
        }
        _ => return Err(WORDS.wrong()),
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
    program::run_main(&Testing).await;
}

#[cfg(test)]
mod tests {
    use super::WORDS;
    use appkit_hub::background::{alone_grace, has_order, stay_var};
    use appkit_hub::env::Env;
    use std::time::Duration;
    use testing_hub::background::APP;
    use testing_hub::IDENTITY;

    #[test]
    fn the_help_of_serve_says_where_the_port_comes_from() {
        let serve = WORDS.help_of("serve").unwrap();
        for word in [IDENTITY.var("PORT"), IDENTITY.default_port.to_string()] {
            assert!(serve.contains(&word), "{word}: {serve}");
        }
    }

    #[test]
    fn the_usage_names_what_keeps_a_hub_in_the_background() {
        let text = WORDS.usage();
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

    /// The kit starts a hub with the login through a link in the Startup folder (appkit-hub `background`).
    #[test]
    fn the_help_of_autostart_names_the_link_in_the_startup_folder() {
        let text = WORDS.help_of("autostart").unwrap();
        let words = text.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(words.contains("a link in the Startup folder"), "{text}");
        assert!(!words.contains("Run key"), "{text}");
    }
}
