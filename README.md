![testing-desktop](assets/icons/testing-desktop/png/testing-desktop-128.png)

# testing-desktop

[![wkd](https://img.shields.io/badge/wkd-family-c6ff3d)](https://wkdsteve.github.io/wkd/apps/testing-desktop/)

A local web UI for the test and CI results of the repositories that use
[testing.nvim](https://github.com/WKDSteve/testing.nvim): every repository at a glance (the last local run, the last CI
run on each operating system, the red cases with their output), in the browser first and as a small native app
after that. The sibling of [tasks-desktop](https://github.com/WKDSteve/tasks-desktop) and
[rules-desktop](https://github.com/WKDSteve/rules-desktop), built on the same parts and meant to look and behave like
them. Its web variant, one HTML file opened from disk, is published to
[testing-web](https://github.com/WKDSteve/testing-web).

**Status: alpha, early development.** One release, `v0.1.0` (Windows only); the rolling build `latest` is newer. The hub starts, pairs a browser, passes the security matrix of
[appkit](https://github.com/WKDSteve/appkit) and reads the fleet, one repository and its findings from testing.nvim
(`/api/testing/fleet`, `/api/testing/repo?key=...`, `/api/testing/finding?key=...`, with the digest of the document as
the ETag). The fleet is a snapshot: a watcher of the state folder renews it, one question to the engine per change, and
`/api/testing/events` tells the page. The page shows the fleet (the last local run and the CI on each system, red first,
a filter for the red ones and a search) and one repository with its red cases, their output, its findings, the history of its runs (searchable, cut to a period, saved as CSV or JSON), the cases that are red most often and messages that several cases share, both to copy, what its heavy runs cost on this machine (machine minutes of the last week against the one before, the queue, how the runs ended, time per kind of run; runs per push and cache under "More numbers"; every number explains itself on a tap; the `metrics` of `testing stats`, the file handed to the engine as `params.metrics` (`TESTING_METRICS_FILE`, else the data folder; the runs the hub starts count in the same file); for the whole fleet the same under the table) and its test sheets, and follows new results
by itself. The page starts a run of the suite or of spec files of a repository through testing.nvim's command line, and a paired phone the test sheets of a task (`/api/testing/run`, [docs/USAGE.md](docs/USAGE.md#a-run-through-testingnvim)). A test sheet runs step by step from the page (`/api/testing/sheet-step`, the first routes that start something: testing.nvim's `testing sheets step` as a child of the hub, one run at a time, its events on the stream), with the steps, their state, breakpoints, the screen or the picture of each step and the questions of the sheet, as `:Testing sheet step` shows them in the editor; under a step the page shows, on request, the request an AI would get to explain it (built by testing.nvim, to copy: the page sends nothing). The web variant plays such a run back from its recording, without a hub ([docs/USAGE.md](docs/USAGE.md#a-recorded-run-step-by-step)). A commit is released for the self-hosted runner from the page too (`/api/testing/release`, the steps of testing.nvim's `testing ci release`: repository, commit, what changed, one question; [docs/USAGE.md](docs/USAGE.md#releasing-a-commit-for-the-runner)). With a GitHub token (a file, or the login of `gh`) the CI columns show the state of GitHub, asked at most once a minute per repository; without one they say "not asked". The phases below fill it. CI, the rolling build `latest`, the release workflow and the install scripts are
there ([docs/USAGE.md](docs/USAGE.md), [docs/SECURITY.md](docs/SECURITY.md), [docs/RELEASING.md](docs/RELEASING.md)).

A phone app, **testing mobil** (Android, Tauri 2), shows the fleet, the red runs and their cases on the way, tells you
when a main turns red, and starts the failed jobs of a red run again, confirmed by the phone's lock. It never trusts or
releases a commit. See [docs/MOBILE.md](docs/MOBILE.md).

## Principles

- **The engine is the only source.** testing.nvim writes every result. The app reads its versioned documents
  (`testing-export/1`) and never parses a state file of its own.
- **Read only, except what testing.nvim runs.** The hub starts no test run of its own and writes into no repository but the test cases of its editor.
  What a session may start is testing.nvim's own command line, in a repository of the fleet, under testing.nvim's own
  gates (trust, the workstation, its queue of heavy runs): a stepped run of a test sheet (`testing sheets step`), and a
  run of the suite, of its spec files of one name or of the test sheets bound to a task (`/api/testing/run`), whose
  result testing.nvim records where every run of it does. And the failed jobs of a red CI run started again on GitHub
  (`ci-rerun`). A phone may start that rerun and the run of a task's test sheets, each confirmed on the phone.
  A commit is released for the self-hosted runner only by testing.nvim (`testing ci release`), which the page walks
  through on the PC: the commit a person chose and was shown the changes of, by its full id. Never from a phone.
- **Loopback only, token always.** Host and Origin are checked, there is no data endpoint without a session.
- **No console window, nothing left behind.** Every program the hub starts is a child bound to it, a program of
  somebody else started visibly, or a link the system opens; the list is in [docs/PROCESSES.md](docs/PROCESSES.md).
- **Data classes fail closed.** The hub reads the export form of the engine: no absolute path, and only the
  repositories the data classes of the device release.
- testing.nvim stays a pure Lua plugin. This repository holds the hub, the UI and later the native shell.

## Plan

| Phase | What |
| --- | --- |
| scaffold | the hub on appkit: names, settings, guard and security tests, no data route |
| engine | the engine seam to testing.nvim and the routes of the fleet, a repository and its findings |
| ui-read | the read-only interface: overview, filter "red", detail with the red cases, link to the CI run |
| release | CI, the rolling build, releases and the install scripts |
| web | the same interface as `testing.html` for `file://`, reading an export folder: built (`pnpm web:build`) and published to [testing-web](https://github.com/WKDSteve/testing-web). It edits the test cases of a folder too (Chrome, Edge), checked by the core as WebAssembly. It also plays back the recording of a stepped run (`events.jsonl` of `testing sheets step`), step by step, from a folder: no live stream, by decision |
| sheets | a test sheet step by step from the page (`/api/testing/sheet-step`): the engine's `testing sheets step` as a child of the hub, its events on the stream, the page as its client (the same as the panel in the editor) |
| run | a run through the engine from the page and the hub (`/api/testing/run`): the suite of a repository, its spec files of one name, or the test sheets bound to a task (the one a phone may start) |
| guard-mode | how the runner guard treats each repository (solo, guarded, off, and why solo mode ended), on the fleet and the page of a repository (`/api/testing/guard`); shown only |
| release-assistant | the steps of `testing ci release` on the page (`/api/testing/release/*`): repository, commit, what changed, the release and the runs started again; the web variant names the command |
| ai | under a step of a stepped run, the request an AI would get to explain it (what it does, what to watch out for, what its result means), built by testing.nvim, shown and copied. A request is built only while the run is paused or waits for an answer, not after its end and not from a recording (decided 2026-11-14). With the setting `explain_send` the hub sends it on a click through the headless entry of ai.nvim and shows the answer; without the setting nothing is sent ([docs/USAGE.md](docs/USAGE.md#sending-the-request-to-an-ai)) |
| later | a panel in the central hub |

The planning notes live outside this repository, in the maintainer's task vault.

## Layout

```
crates/testing-hub/   the hub: names, settings, the engine seam to testing.nvim, routes, on appkit
crates/sheet-read/    a test sheet (`*.sheet.lua`) read as data for the test case editor: its steps with their places, literal or built by code; nothing run, no dependency
crates/testcase-wasm/ the same core as WebAssembly, for the web variant
crates/test-priority/ a dev dependency of the hub's tests: it raises their process priority
crates/testcase-core/ the editor's test cases (`testing-case/1` of testing.nvim): the canonical form, byte for byte the one of testing.nvim; a file read and checked against the catalog of the pinned engine, each problem with its file, step and field (`--example check`); the import of a sheet whose steps are literals (`--example import` over many folders)
engine.lock           the testing.nvim, lib.nvim and tasks.nvim commits this is built and tested against
ui/                   the page (Svelte 5, Vite, TypeScript, appkit-ui), read through a source of its own (`TestingSource`)
ui/src/web/           the web variant: the export folder as a source, its check against the contract, the way in, a recorded run played back
ui/web/               the packing into one file and the tests of the web variant
ui/e2e/               browser tests (Playwright, axe) against the real binary, the real engine and repositories made for them
ui/e2e-web/           browser tests of the single file, opened from disk
ui/src/mobile/        the page of testing mobil (the third entry, `main.mobile.ts`): pairing, an export from GitHub, the way, reruns, notices
mobile/               testing mobil, the Tauri 2 shell for Android (its own Cargo project): the way to the hub, the keys
tools/                checks of the repository (appkit pin, lock age, control characters, colours, temp leftovers)
scripts/              build and install from a checkout, uninstall, the tests of both
docs/                 usage, security of the server, releasing, the phone app, the processes the hub starts
.github/workflows/    ci, rolling (`latest` after a green CI), release (a tag makes a draft); Windows on a self-hosted runner, Linux and macOS on hosted ones
```

## Install

There are two channels, and both carry an install script that installs exactly their build:

- **A release** (a tag `vX.Y.Z`, published by hand after a draft was tried).
- **The rolling build** (the pre-release `latest`): the newest green commit of `main`, rebuilt after every green CI
  run, for trying what is new and not for anything that matters.

Both carry Windows (x86-64), Linux (x86-64) and macOS (Apple silicon): Windows builds on the
maintainer's self-hosted Windows runner, Linux and macOS on GitHub-hosted runners (see
[docs/RELEASING.md](docs/RELEASING.md)). The repository is public: the scripts are plain downloads, with no GitHub
login and no token, and they install for the current user without administrator or root rights.

**Linux and macOS:** the script picks the archive of your system, checks it against `SHA256SUMS` and runs
`testing-hub install`:

```
curl -fsSL https://github.com/WKDSteve/testing-desktop/releases/download/latest/install.sh | sh
# a release: the same with the tag in place of latest, .../releases/download/vX.Y.Z/install.sh
# (releases up to v0.1.0 are Windows only)
```

The archive is `testing-hub-x86_64-unknown-linux-gnu.tar.gz` or `testing-hub-aarch64-apple-darwin.tar.gz` on
`latest`, `testing-hub-<version>-<triple>.tar.gz` in a release. Run the script again to update; `uninstall.sh` of the
same page removes the program (`sh uninstall.sh [--purge-settings]`). Linux is built on x86-64 (Ubuntu 22.04); the
CI builds, installs and uninstalls the macOS build, but it has not been started on a real Mac. When GitHub had no Mac
for a rolling build, `latest` has no macOS file until a later one, and its page says so; a release always has all three.

**Windows:** for one user, without administrator rights, in PowerShell (not elevated, not from inside a program that
sandboxes AppData). Download, check, install; nothing runs a script from the internet:

1. Download the program and `SHA256SUMS` in the browser: on the
   [rolling build](https://github.com/WKDSteve/testing-desktop/releases/tag/latest) `testing-hub-windows-x86_64.exe`,
   in a [release](https://github.com/WKDSteve/testing-desktop/releases)
   `testing-hub-<version>-x86_64-pc-windows-msvc.zip` (the browser marks both as coming from the internet, so Windows
   checks them as any download).
2. Check it in the download folder (`$f` is the file you downloaded; a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'testing-hub-windows-x86_64.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Install it from there: `& .\testing-hub-windows-x86_64.exe install` (a release: unpack the zip in the Explorer,
   then `& .\testing-hub.exe install`).

With the GitHub CLI, check the attestation of the file too: `gh attestation verify <file> -R WKDSteve/testing-desktop`.
`testing-desktop uninstall` removes the program (`--purge-settings` also the settings). From a checkout:
`scripts\build-install.ps1`.

On every system the hub needs Neovim 0.12 or newer and checkouts of `testing.nvim` and `lib.nvim` (the engine is not
part of the archive); see below.

## Running the hub

`install` (every way: the downloaded program, `scripts\build-install.ps1`) makes the program a command named after the
app, `testing-desktop`, in every new terminal (PowerShell, cmd, Git Bash): a starter in
`%LOCALAPPDATA%\appkit-family\bin`, which goes on the PATH of your user once; `uninstall` takes it away. It is the
same program as `testing-hub` below, so every command works under both names, and the verbs are those of the other
hub apps:

```
testing-desktop                 start the hub when it does not run, and open the page
testing-desktop open            the same: open the page, starting the hub first when needed
testing-desktop open --run <key> [--file <file>]  the same, and the page asks whether to start that run
testing-desktop open --commits <repo>@<sha>[,...]  the same, and the page shows the CI state of these commits
testing-desktop start [--open]  run the hub in the background (log in the config folder)
testing-desktop stop | quit     end it
testing-desktop restart [--open] stop, then start
testing-desktop status [--json] does it run (process, port, version)? exit code 0 yes, 1 no
testing-desktop link            print a one-time pairing link (for a script or a tunnel)
testing-desktop logs [-f] [-n N] the end of the log of the hub in the background
testing-desktop paths           where the program, the settings and the log are
testing-desktop help [<cmd>]    all commands, or one
testing-desktop completions <shell>  tab completion script for powershell or bash
testing-desktop serve [--port N]               run the hub until Ctrl-C
testing-desktop autostart on|off|status
testing-desktop install [--autostart] [--shortcut] [--no-path]
testing-desktop uninstall [--purge-settings]
testing-desktop phone pair [--tailnet <name> | --tunnel] [--no-window]   pair testing mobil (a QR code)
testing-desktop phone list | level <id> <level> | revoke <id>
```

Tab completion: put `testing-desktop completions powershell | Out-String | Invoke-Expression` in your PowerShell profile (`$PROFILE`),
or `source <(testing-desktop completions bash)` in `~/.bashrc`.

Exit codes: 0 done, 1 failed, 2 wrong arguments. A hub in the background ends itself, see "A hub in the background
ends itself". `open` printed the pairing link in earlier versions; that is `link` now, and `open --launch` still
works and does what `open` does.

Without an argument (a double click, the link in the Start menu) it starts the hub in the background and opens
the browser. The program of a rolling build or a release is a window program: a double click, the link and the
login entry open no console window, and an error shows in a message box (a debug build is a console program).
Called as `testing-hub.exe` from a terminal it writes its output there, but the prompt comes back at once (the shell
does not wait for a window program), so a script needs `(& testing-hub --version | Out-String).Trim()`. The command
`testing-desktop` has no such trap: its starter waits for the program and hands its output and exit code back.

The config folder is `%APPDATA%\testing-desktop` (`~/.config/testing-desktop`; `TESTING_DESKTOP_CONFIG_DIR` moves it).
The default port is 17618 (`TESTING_DESKTOP_PORT`, or `port` in `config.json`).

It needs a Neovim (0.12 or newer) and a testing.nvim checkout: `TESTING_NVIM` (else the one on the `PATH`) and
`TESTING_ENGINE_DIR` (else `$REPOS_DIR/testing.nvim`), or the keys `nvim` and `engine_dir` of `config.json`. The
repositories it shows are those below `vault` of `config.json`, else `TESTING_REPOS_ROOT`, else `REPOS_DIR`.

The engine runs as a child with only a few variables of the environment, so the hub tells it where to read:

- `state_dir` (or `TESTING_DESKTOP_STATE_DIR`): the state folder of testing.nvim, `stdpath('state')` of the Neovim
  that runs the tests; by default `%XDG_STATE_HOME%\nvim-data`, without the variable `%LOCALAPPDATA%\nvim-data`, as
  Neovim reads it on Windows (`$XDG_STATE_HOME/nvim` or `~/.local/state/nvim` elsewhere; `NVIM_APPNAME` is followed).
  Tests run from the Claude desktop app write new files below `AppData\Local` only into the app's own redirected
  folder, which a hub started from outside never sees: `XDG_STATE_HOME` outside `AppData` keeps both on one folder.
- `areas` (or `TESTING_DESKTOP_AREAS`): the `areas.json` of the data classes of this device; by default the one of
  tasks-desktop (`%APPDATA%\tasks-desktop\areas.json`). Only the `public` and `internal` repositories it names are
  shown; without the file none is.
- `tasks_vault` (or `TESTING_DESKTOP_TASKS_VAULT`, optional, no default): the vault of the tasks. With it a run of
  the test sheets of a task writes its result into that task (`testing sheets run --tasks`, see
  [docs/USAGE.md](docs/USAGE.md#the-result-of-a-tasks-sheets-in-the-task)).
- `explain_send` (a key of `config.json` only, optional, no default): how the request about a step of a sheet is
  sent to an AI through ai.nvim: its checkout, your policy file, the data class, the provider. Without it nothing
  is sent ([docs/USAGE.md](docs/USAGE.md#sending-the-request-to-an-ai)).

A `config.json` that cannot be read, or a path in it or in one of these variables that is not whole, stops the start.
`about` says where each came from (`environment`, `setting`, `default`), never the path.

### A hub in the background ends itself

A hub that `start` or a double click put in the background has no window, so nobody would notice one that is left
over (a browser that never opened, a tab closed days ago). It therefore ends by itself **ten minutes after the last
page was closed** and says so in `hub.log`; the next double click or `start --open` starts it again. "A page" is a
connection on which the hub accepted a session (the open tab on the PC, testing mobil on a paired phone); a program
that only asks who runs on the port does not keep the hub alive.

It stays when you gave it an order to, or while it has work:

- it starts with your login (`testing-hub autostart on`, the switch in the options of the page or the one of its tile in
  hub-desktop), or hub-desktop started it with itself at the login,
- a phone is paired (`testing-desktop phone list`): the phone reaches the hub when no page is open on the PC,
- `config.json` says `"keep_running": true` (read when the ten minutes are over, so it acts without a restart),
- a run through the engine is under way (a suite, a file, the sheets of a task a phone started); once the hub stayed
  for it, it asks again an hour later.

A hub in a terminal (`testing-hub serve`) is not affected: it runs until Ctrl-C or `testing-hub stop`. When a double
click or `start --open` started the hub and the page then cannot be opened, the hub is stopped again at once and the
message says so. `TESTING_DESKTOP_ALONE_SECS` (1 to 86400) sets another time than the ten minutes.

## Building and checking

Rust (the version in `Cargo.toml`) with the target `wasm32-unknown-unknown`, Node with pnpm, and Python 3. The page
is built first: the hub embeds `ui/dist` when it is built (without it, the placeholder page of the kit). The web
variant carries the core of the test case editor as WebAssembly (`crates/testcase-wasm`); `node web/core-wasm.mjs`
builds it, `pnpm web:build` does too, and the tests of the page start it (without it they say n/a, in CI they fail).

```
rustup target add wasm32-unknown-unknown
cd ui && pnpm install --frozen-lockfile && node web/core-wasm.mjs && pnpm check && pnpm test && pnpm build && cd ..
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
python -m unittest discover -s tools -p "test_*.py"
python tools/check-control-chars.py
python tools/check-lock-age.py --min-days 7
cd ui && pnpm e2e        # after `cargo build`: the binary must hold the page that was built
```

The tests that use the real engine find testing.nvim in `TESTING_ENGINE_DIR`, else `$REPOS_DIR/testing.nvim`; with
`TESTING_HUB_REQUIRE_ENGINE=1` a missing engine is a failure, not a skip. The browser tests take a free port for each
run (`TESTING_E2E_PORT` names one).

Debug and test builds carry line tables only (`[profile.dev] debug = "line-tables-only"`): backtraces keep file and line, but a debugger shows no local variables. For that, build once with `CARGO_PROFILE_DEV_DEBUG=full`.

## The shared kit

The server guard, sessions, pairing, limits and the login entry come from [appkit](https://github.com/WKDSteve/appkit),
pinned by its tag in `Cargo.toml`; `Cargo.lock` pins the commit.

## License

MIT, see [LICENSE](LICENSE).

<!-- connections:begin (written by the app-icons tool of the workshop; change integrations.json there, not this block) -->
## Connections

![testing-desktop: what it uses and what uses it](assets/graphs/testing-desktop.png)

**Uses**

- [appkit](https://github.com/WKDSteve/appkit): testing-desktop is built on appkit: guard, pairing and install (`appkit-core`, `appkit-hub`) and the page kit (`appkit-ui`, `appkit-web`). ([picture](assets/graphs/pair/testing-desktop--appkit.png))
- [testing-web](https://github.com/WKDSteve/testing-web): The web workflow of testing-desktop builds the page as one HTML file, tests it and publishes it to the repository testing-web. ([picture](assets/graphs/pair/testing-desktop--testing-web.png))
- [testing.nvim](https://github.com/WKDSteve/testing.nvim): testing-desktop reads the versioned documents of testing.nvim (`testing-export/1`); the engine, pinned in `engine.lock`, writes every result. ([picture](assets/graphs/pair/testing-desktop--testing.nvim.png))

**Used by**

- [hub-desktop](https://github.com/WKDSteve/hub-desktop): hub-desktop shows testing-desktop as a tile and starts it, native or as a web app. ([picture](assets/graphs/pair/hub-desktop--testing-desktop.png))
- [tasks-desktop](https://github.com/WKDSteve/tasks-desktop): `tasks-hub testing link` pairs the tasks hub with the testing hub as a device, so a phone of tasks can start a test run. ([picture](assets/graphs/pair/tasks-desktop--testing-desktop.png))
<!-- connections:end -->

## Release channels

The rolling build has one channel, `latest`: the newest commit of `main` whose CI is green, rebuilt after every
green CI run and only ever moving forward. Releases are separate (`vX.Y.Z`). The channels an app has switched on
are the `channels:` line of the prepare step in `.github/workflows/rolling.yml`; `nightly` (the tip of `main`) and
`stable` (a `latest` that has stayed up for 14 days) are not switched on.
