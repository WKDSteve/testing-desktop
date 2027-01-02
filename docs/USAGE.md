# Using testing-desktop

`testing-hub` shows the test and CI results of the repositories that use
[testing.nvim](https://github.com/WKDSteve/testing.nvim), in your browser, from a server on your own machine. The
results are what testing.nvim has written; what the page starts (runs, stepped sheets, releases) goes through
testing.nvim too.

## Install

From a release or the rolling build, in PowerShell (not elevated, no administrator rights):

```
irm https://github.com/WKDSteve/testing-desktop/releases/download/latest/install.ps1 -OutFile install.ps1
.\install.ps1
```

The script downloads the program, checks it against `SHA256SUMS` and hands over to `testing-hub install`, which copies
it to `%LOCALAPPDATA%\testing-desktop\bin`. `-InstallArgs '--autostart','--shortcut'` also registers it with your login
and adds a link. It ends with the whole call that starts it (`start it: "...\bin\testing-hub.exe" start --open`) and says
whether that folder is on `PATH`: install does not add it there, so `testing-hub` by that name works only once you add
the folder yourself. Install does make the command `testing-desktop` for every new terminal (unless `--no-path`), and
the Start menu entry **Testing** starts the hub too. Without a download, from a checkout: `.\scripts\build-install.ps1` (Rust, Node with pnpm; `-BuildOnly`
only builds).

Remove it with `uninstall.ps1` (`scripts/uninstall.ps1`, or the file of the release). Your settings stay unless you add
`-PurgeSettings`; your repositories and the results of testing.nvim are never touched.

## Without an install: the web variant

`testing.html` is the same page as one file you open from disk (`file://`), for a machine that may not install
anything. There is no server and it makes no request. It reads a folder that `testing export --out <dir>` wrote:
it shows the fleet and the red cases of that export, and how old it is; the title of the tab names the folder
(`Testing - <folder>`). It starts no run, asks GitHub nothing and
writes nothing; the CI columns hold what the export holds. Build it from a checkout with `pnpm web:build` in `ui/`
(`ui/dist-web/testing.html` and its `SHA256SUMS`; it needs the Rust target `wasm32-unknown-unknown`: the file carries
the core of the test case editor, the check of the cases the hub runs, as WebAssembly). Chrome and Edge keep the folder and look at it again when the
window gets the focus back and every 30 seconds. Firefox and Safari have no folder picker: there the folder is read
once, through a file dialog. Those two paths (an export or a recording to look at, test cases to edit) are tested in
Playwright's Firefox and WebKit; real Safari on macOS is not.

The same file edits test cases without the hub. **Choose a folder of test cases** (Chrome and Edge) takes the folder
of a repository, or its `TESTS/cases`, and opens its cases, modules and lists in the editor of the hub: the core the
file carries checks every change as the hub's core does, and **Save** writes the file there in the same canonical
form. A file that changed on disk since it was opened is not written over; the editor offers to read it again or to
save over it. The page has no git and no engine: it shows no "not committed" and runs no case. A browser without the
folder picker (Firefox, Safari) reads the folder once through a file dialog: there **Save** downloads the file, to be
put into the folder by hand, and a rename or a delete is not possible.

### A recorded run, step by step

The same page plays back a test sheet that ran step by step (`testing sheets step`, `:Testing sheet step`, or **Step
through** on the hub's page). testing.nvim records every such run beside its pictures: the folder
`testing/sheet-evidence/<sheet id>` below the cache folder of Neovim (`%TEMP%\nvim` on Windows, `~/.cache/nvim`
elsewhere; `:echo stdpath('cache')` says where), with `events.jsonl` and the pictures of the steps. Copy that
folder to where the browser may read it (a browser may refuse a system folder such as `AppData`, where the cache
folder is on Windows) or to another machine, and
choose it with **Choose folder**: a folder with `events.jsonl` and no export in it is a recording.

It opens at the end of the run, with the view of the hub's "Step by step" page: the steps with their state, and the
tile of a step with what it did, its notes, the reason of a failure, the screen of the child editor as text or the
picture of the target. **To the start**, **Step back**, **Step forward** and **To the end** (`s`, `p`, `n`, `e`; Tab
reaches the row of buttons once, Left, Right, Home and End move in it, as in the row of the hub's stepped run) walk
through it: the page shows the run as it stood after that many steps. Nothing runs and nothing is sent: there is no
live view in the web variant, a run is followed live on the hub's page. The recording names no folder of the machine
it was made on. `notes.json` in the same folder does (the root of the repository), and the page does not read it: to
hand a run on, `events.jsonl` and the pictures are enough. The folder holds the last stepped run of a sheet; the next
one replaces it.

## What it needs

- **Neovim 0.12 or newer**: `TESTING_NVIM`, else the one on the `PATH`, or the key `nvim` of `config.json`.
- **A checkout of testing.nvim and of lib.nvim**: `TESTING_ENGINE_DIR` and `LIB_NVIM_DIR`, else below `REPOS_DIR`, or the
  key `engine_dir` of `config.json`.
- **The folder of your repositories**: `vault` of `config.json`, else `TESTING_REPOS_ROOT`, else `REPOS_DIR`.
- **The data classes of this device**: `areas` of `config.json` or `TESTING_DESKTOP_AREAS`, by default the `areas.json`
  of tasks-desktop. Only the `public` and `internal` repositories it names are shown; without the file none is.
- **A GitHub token, for the CI columns** (optional): `github_token_file` of `config.json` names a file with a read-only
  token (Actions and Metadata read; Actions write too if a phone is to start a red run again; on Linux and macOS the
  file must be for you only), else the hub takes `gh auth token` once at its start (`gh` from a folder of `PATH`). Without either the columns say "not asked", and the field **Engine** of the status bar says why. `"ask_github": false` switches it off.
  The hub asks GitHub at most once a minute per repository, however often a page reads.
- **The state of testing.nvim**: `state_dir` of `config.json` or `TESTING_DESKTOP_STATE_DIR`, by default the state folder
  of Neovim (`%XDG_STATE_HOME%\nvim-data`, without the variable `%LOCALAPPDATA%\nvim-data`).
- **The vault of the tasks** (optional): `tasks_vault` of `config.json` or `TESTING_DESKTOP_TASKS_VAULT`, a whole
  path. There is no default: only with it a run of a task's test sheets writes its result into the task
  ([below](#the-result-of-a-tasks-sheets-in-the-task)).
- **Sending the request about a step to an AI** (optional, off without it): the key `explain_send` of `config.json`.
  There is no variable for it and no default. See [Sending the request to an AI](#sending-the-request-to-an-ai).

What is missing, the page says. `about` says where each setting came from, never the path.

## The commands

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
testing-desktop version
```

`testing-desktop` is the command `install` makes for the program `testing-hub` (both names work; `testing-desktop help`
lists every command). `testing-hub` prints the same.

The phone app, its ways to the hub and what it may do: [MOBILE.md](MOBILE.md).

The config folder is `%APPDATA%\testing-desktop` (`TESTING_DESKTOP_CONFIG_DIR` moves it). The default port is 17618
(`TESTING_DESKTOP_PORT`, or `port` in `config.json`). In [hub-desktop](https://github.com/WKDSteve/hub-desktop) the app is
the tile **Testing**: one click starts it and opens it.

`testing-desktop link` without a running hub says so and names `testing-desktop open`, which starts it and opens the
page in one go.

Whether the hub starts with your login is one state, switched in three places that always show the same:
**Options › General › Start with the login** of the page (on the PC only, never on a phone), `testing-hub autostart on|off|status`
and the menu of the tile in hub-desktop. While hub-desktop starts with your login it starts the hub
(`start_with_hub` of its settings), and the hub stays without a page; otherwise the hub has its own login entry.

## The page

The hub reads the fleet as soon as it starts, before a page asks: right after a start that read also asks GitHub and
takes up to a minute, so a hub that starts with your login has it ready long before you open the page. A page that
comes earlier says that the hub is reading the results, not that it is still connecting.

The first page is the fleet: every repository with its last local run and the CI on each system, the red ones first, a
filter for the red ones and a search. A click opens one repository with its red cases and their output. Its history also
names the slowest cases of a run and why cases were skipped (**Cases of a run**: the newest whole run, or the one you
choose), once testing.nvim has written them. A run in a
terminal shows by itself a moment after it ends: the hub watches the state folder and tells the page (a change of the CI
record too; a new commit or a changed `areas.json` shows within the regular scan of 45 seconds). The page also reads
again when the window gets the focus back. The word in a cell ("green", "3 failed", "unknown", "not asked") is explained
for its repository when the pointer rests on it, for example "The last CI run of images.nvim on ubuntu failed."; a
screen reader reads the sentence after the word. A field of a form (a search, a filter, the file of a run, the period of
the history, a note) explains what it takes in a small popup when the pointer rests on it, when the keyboard moves the
focus to it and when a finger taps it.

The page stands in the same frame as the other apps of the family:

- **Tabs** over the content are the views: **All repositories**, **Machines**, **Step by step** and **Release**. The web
  variant can fill the first one only, so it has no other. The page of a repository and its test cases open in the tab
  **All repositories**. A tab is a link to the address of its view.
- **The panel on the right** of a wide window shows the chosen step of a stepped run; its edge sets its width, and it
  folds away. In a narrower window the step stands beside the steps, or under them, so that it covers none of the
  buttons of the run.
- **The status bar** says how the page stands with the hub, which engine answers (a press shows what it reads and how it
  asks GitHub), and how many repositories wait for a release (a press shows them alone). In the web variant it names the
  folder and says how old the export is.
- **Actions** has **Read again**, **Options…** and, on the overview and on a repository's page, **Export** of the view as
  it shows it (filter and search applied): **Save** as CSV or JSON (a download), **Copy** as CSV or JSON (when the browser
  refuses the clipboard, the text shows to be selected) and **Print** (the view alone, without the frame). The web variant
  has **Other folder…** there too.
- **Options** open over the page, which stays usable. **General** has **Only red** and, on the PC, **Start with the
  login**. **About** has the version, commit and release of this app, the kit and the engine it was built and tested with,
  and the engine that answers (in the web variant: the one that wrote the export), with a word when the two differ;
  **Copy as text** takes all of it for a report, without a path of the machine. **Help › Versions** opens it too. On the
  phone it is in the settings.

Ctrl+K opens the palette, F6 goes to the next part of the page and Shift+F6 to the one before. A view comes back where it
was scrolled to.

#### The address of a place

The page on the PC keeps its place in the address, so a reload opens it again and Back and Forward of the browser lead
through the places:

| Address | Place |
| --- | --- |
| `/` | All repositories |
| `/#repo=<key>` | The page of a repository (`<key>` as in the export: `<name>-<12 hex digits>`) |
| `/#view=machines` | Machines |
| `/#view=step` | Step by step |
| `/#view=release` | Release a commit for the runner (always at its first step) |

A view opened from a repository keeps it (`/#view=step&repo=<key>`): its way back leads there. A place the page does not
have (another word, a repository that is not in the fleet) opens all repositories, and the address is put right. With
changes in the editor of the test cases, Back asks first, as every other way out of it does. Not in the address: the
test cases (a reload opens their repository) and the page of one machine (a reload opens Machines). It is the fragment
of the address, so it never reaches a server; the [links of other apps](#a-run-another-app-asks-for-a-link) use the same
fragment and leave it once they are read. The phone and the web variant have no such address.

### A run through testing.nvim

The page of a repository starts a run of testing.nvim, as on the command line: **Run the suite**
(`testing run --root <repo>`) or **Run these files** with a part of a spec file name (`--file <text>`). One run at a
time per hub; the page follows it to its verdict (green, red, refused by testing.nvim, could not be made, stopped) and
shows the end of what testing.nvim wrote, with the folders of the PC taken out. A whole suite is a heavy run: it waits
for its turn in testing.nvim's queue of heavy runs of this machine, behind a run in a terminal or of another session.
Started from the page, it keeps its normal CPU priority, since somebody waits for it (`TESTING_PRIORITY=normal`; a suite
started in a terminal lowers itself).
Its result goes into the state folder the hub reads (`--state-dir`), so the repository shows it as its last local run.
What testing.nvim refuses (a root that is not trusted, the workstation) is the verdict "refused".

The test sheets bound to a task (a sheet with `task = "<area>/<slug>"`) run the same way through
`testing sheets run --task`; that is the run a paired phone may start (tasks mobil), confirmed on the phone. The hub
finds the sheets in the repository of the fleet named like the task's area, and starts nothing for a task no sheet
names. The routes, for a program that starts a run (the central hub, tasks mobil):

| Route | Body or query | Answer |
| --- | --- | --- |
| `GET /api/testing/run` | none | `{ "schema": 1, "kind": "hub.run", "available": bool, "run": null \| { "id", "key", "what": "suite" \| "file" \| "task" \| "list", "file"?, "task"?, "list"?, "running", "exit", "verdict", "started", "ended", "output", "block"?, "sheets_red"? } }` (of a task's run that ended: `block` is `null` or `{ "written": bool, "outcome": "<word of testing.nvim>" }`, `sheets_red` is `null` or whether a sheet is red; of a list's run that ended: `cases` is `[{ "id", "status": "pass" \| "fail" \| "skip" }]` in the order of the list, `null` while it runs; `verdict` is `green`, `red`, `not_written`, `refused`, `failed` or `stopped`); a phone sees a task's run without `output`, any other only as `{ "what": "other", "running" }` |
| `POST /api/testing/run/start` | `{ "key": "<key of the fleet>", "file"?: "<part of a spec file name>" }` | `202` and the state; `409 busy` while a run is under way. The PC only |
| `POST /api/testing/run/abort` | `{}` | `202` and the state (the run may still be on its way down; `run` says when it ended, with the verdict `stopped`); `409 not_running`. The PC only |
| `POST /api/testing/run/list` | `{ "key": "<key of the fleet>", "list": "<id>.list.json" }` | `202` and the state; `400 bad_key`, `400 bad_list` (no plain file name of a run list), `404 no_list`, `409 busy`. The PC only |
| `GET /api/testing/run/task-sheets` | `?task=<area>/<slug>[&key=<key of the fleet>]` | `{ "schema": 1, "kind": "hub.task-sheets", "task", "key", "sheets": [<name>...] }` |
| `POST /api/testing/run/task` | `{ "task": "<area>/<slug>", "key"?: "<key of the fleet>" }` | `202` and the state (with a [vault of the tasks](#the-result-of-a-tasks-sheets-in-the-task) the run also writes into the task); `404 no_sheet` (no sheet names the task), `404 no_repo`, `409 ambiguous` (name the repository with `key`), `409 busy`. A phone at the level `trigger`, with `x-device-confirm` |

**Abort the run** shows while a run is under way and ends it: the hub ends testing.nvim and every process the run
started (its child editors, what those started), and the run reads as "stopped". Nothing is asked first (decided
2026-11-14, as the abort of a stepped run), and there is no gentle end to wait for: `testing run` takes no command while it runs. The same happens when the hub stops and
after five hours. What a run that ended by itself left behind is left alone.

#### A run another app asks for (a link)

Another app (hub-desktop) never calls these routes: it holds no session of this hub and never reads its secret. It
asks for a run by opening the page with the run in the link, and the page asks the person; only **Start the run**
starts it, through `POST /api/testing/run/start`, the same as the button of the repository. A link alone never starts
anything.

The app runs the command, never builds the link itself (the pairing code in it is this hub's):

```
testing-desktop open --run <key> [--file <file>]
```

It starts the hub when needed, as `open` does, and opens the page with the run after the pairing code:

```
http://127.0.0.1:17618/#pair=<code>&run=alpha.nvim-356bf237c7fc&file=core
```

- `run`: the key of a repository of the fleet (`<name>-<12 hex digits>`, the `key` of `GET /api/testing/fleet` and of
  the export). The page asks only when the fleet it reads has the key.
- `file` (optional): a part of a spec file name, as `POST /api/testing/run/start` takes it (letters, digits, `_ - . /`,
  not starting with `- . /`, no `..`, at most 100 characters). Without it the question is about the whole suite.

The command refuses a key or a file part of another form (exit code 2) before it starts anything. The page drops the
whole link when `run` or `file` has another form (a `file` it cannot read is never taken as "the suite"), and ignores
any other part. The run and the pairing code leave the address at once. A link that changes only the fragment of an
open tab (pasted, or a second one) asks again; a later question replaces one that was not answered. **Do not start**
has the focus, and Esc drops the question too.

### A machine another app names (a link)

tasks-desktop shows which tasks were done on which computer; what testing.nvim ran there stands here. It opens the page of
one machine with a command:

```
testing-desktop open --machine <name>
```

`<name>` is the id or the name of the machine in `testing machines`, in any case, `this` for the computer the hub runs on
(letters, digits, `_ - .`, at most 80; any other form is refused with exit code 2). The page opens at
[Machines](#the-machines-of-the-pool) with the page of that machine (`#pair=<code>&machine=<name>`); when the list has no
such machine it says so above the overview.

### The CI state of commits another app names (a link)

tasks-desktop knows which commits a task has, not how their CI runs ended. It asks for that the same way, with a
command:

```
testing-desktop open --commits <repo>@<sha>[,<repo>@<sha>...]
```

`<repo>` is the name of a repository of the fleet, `<sha>` 7 to 40 hex digits: the form of the field `commits` of a
task. At most 20 commits; any other form is refused (exit code 2) before anything starts. The page opens with the
commits after the pairing code (`#pair=<code>&commits=lib.nvim:abc1234,...`) and shows a box over the overview: each
commit with the state of its run (green, red, running, no run, refused by the runner guard, unknown to the checkout),
the systems, and a link to the run. Closing it (**Close**, Esc) leaves the page as it was.

The page asks the hub once for each commit, two at a time, and again only with **Read again**; it never polls. The hub
asks testing.nvim, which asks GitHub, and holds an answer for a minute, until the hub itself releases a commit or starts
a run again. Without a token of GitHub, or with a
testing.nvim that cannot answer about a named commit yet, the box says so.

| Route | Query | Answer |
| --- | --- | --- |
| `GET /api/testing/ci/commit` | `?key=<key of the fleet>&sha=<7 to 40 hex digits>` | `{ "schema": 1, "kind": "hub.commit-ci", "status": "ok" \| "unknown_commit" \| "not_asked" \| "unsupported", "ci": null \| { "state", "sha", "url", "guard", "os": { "ubuntu", "windows", "macos" } } }`. The PC only |
| `GET /api/testing/usage` | `?key=<key>` | `{ "schema": 1, "kind": "hub.usage", "status", "usage": { "machines", "unread", "omitted", "functions" } \| null }`: how often the functions ran that no spec names. `status` is `ok`, `no_data`, `unsupported`, `timeout`, `unavailable` or `failed`; `usage` is there with `ok` alone |
| `GET /api/testing/targets` | `?key=<key>` | `{ "schema": 1, "kind": "hub.targets", "status", "targets": [ … ] \| null, "omitted" }`: the functions and classes of a Lua repository with the specs that name them (`testing-targets/1`, cut to what the page shows). `status` is `ok`, `reading` (the engine is not through: ask again), `no_code`, `unsupported`, `timeout`, `unavailable` or `failed`. The PC only |
| `POST /api/testing/usage/finding` | `{ "key", "id" }` (an id of `functions`) | `{ "schema": 1, "kind": "hub.usage-finding", "status", "finding": { testing-finding/1 } \| null }`: for a task; `refused` when testing.nvim hands none over. Nothing is written |

### A task from a finding

Each finding of the last run of a repository has **Make a task…**. It makes an intent (`wkd-intent/1`, action
`tasks.new`: "make a task from this finding", with the repository and its area, the commit, the place, the run, the
excerpt and the command to reproduce) and puts it on the clipboard; the line beside the button says beforehand that it
replaces what you copied last. What travels is cut and scrubbed a second time after the engine: the excerpt ends after
2000 characters, the folder of a person becomes `~`, the value of a variable whose name says key, token or
password, a token by its shape, and the name and password in an address (`https://name:word@host`) become a
placeholder.

On the hub's page of the PC the hub then opens tasks-desktop at **Paste an intent** (`tasks-desktop open --intent`):
press Ctrl+V there and choose *Check*, and the form of the new task opens filled in. tasks-desktop writes the task when
you save it there; testing-desktop sends the intent nowhere and writes into no vault. The page says what happened and
what to do next: tasks-desktop is not installed on this machine (install it, or paste the intent in the web variant of
tasks), it could not be started, or it is an older one that only opens its page (choose *Work › Paste an intent ...*
there). When the browser refuses the clipboard, the text stands on the page to be copied by hand. In the web variant
and on the phone the button only copies.

With a vault of the tasks named for this hub (`tasks_vault`), a finding that a task names already (the ref
`testing-finding:<fingerprint>`, which tasks-desktop writes when the task is saved) shows that task instead, with its
state and **Open <id>**, which opens tasks-desktop at the task (`open --task <id>`); no second task is offered. The
page asks again when you come back to it, so the task you just saved stands at its finding. Without a vault the hub
cannot ask, and tasks-desktop itself says so when the same finding is pasted a second time.

A finding of a repository that is not `public` or `internal` has no such button.

### The rule behind a finding

A finding that names a rule by its id (`LUA-01`, `NEW-48`: a family in capital letters, a number) has **Open rule
<id>** on the hub's page of the PC. The hub starts `rules-desktop open --rule <id>`, and its page opens in the browser
at that rule. The page says when rules-desktop is not installed on this machine, could not be started, or is an older
one that only opens its page. What a finding names that is no rule id (the name of a check such as `luacheck`) stays
text, as does every rule in the web variant and on the phone.

### The result of a task's sheets in the task

By default a run of a task's sheets leaves its result where every run of sheets does (`testing sheets report` reads
it), and the hub says how it ended. With a vault of the tasks named for this hub (`tasks_vault` of `config.json`, or
`TESTING_DESKTOP_TASKS_VAULT`) the hub adds `--tasks <vault>` to the command, and testing.nvim writes the state of
the sheets into the generated block of that task through tasks.nvim, exactly as `:Tasks sheet-run` does: tasks
mobil and tasks-web then show it in the task. A program that started the run reads the task again when the run has
ended.

- The field **Engine** of the status bar says whether a vault is named, and where (`setting`, `environment`), never its path.
- The vault is named by you, on this PC: no request can name one, and a suite or a file never gets it. A path that
  is not a folder is said at the start of the hub and not used.
- testing.nvim finds tasks.nvim as in a terminal: `TASKS_NVIM_DIR`, `<vault>/.deps/tasks.nvim`,
  `<vault>/../tasks.nvim`, the plugin folder of lazy; the hub passes `TASKS_NVIM_DIR` on. Without tasks.nvim the
  run is not made (the verdict "could not be made", exit 3), before a sheet runs. A sheet of the task in another
  project is found beside the vault (`<vault>/../<area>`): the hub does not pass `REPOS_DIR` on (decided
  2026-11-14: the variable changes what the engine and the child editors find in every run of the hub).
- The hub starts the sheets of a task with `--result` and reads testing.nvim's own document of the run
  (`testing-sheet-run/1`, its last line on stdout, read apart from stderr and whole, up to 1 MiB; it is not part
  of the output the page shows, and a larger or cut-off one is dropped whole and read as none). `block` of the state says
  what became of the task: `written` and testing.nvim's word (`changed`, `unchanged`; `failed` for a conflict or a
  refusal, `missing` when the task is not open, `truncated`; `unreachable` when tasks.nvim did not answer).
  `sheets_red` says whether a sheet is red. `block` is `null` when nothing was to be written (no vault) or the run
  did not get that far.
- testing.nvim ends with exit 1 for a red sheet and for a task it could not write alike. The hub tells them apart
  by the document: no red sheet and a task that was not written is the verdict `not_written` ("the sheets are green,
  but the task was not written"), a red sheet is `red` whatever became of the task. Without a document (an older
  testing.nvim) the verdict is that of the exit code.

### A test sheet step by step

A repository lists its test sheets (the files below its `TESTS/sheets`; see `docs/SHEETS.md` of testing.nvim). **Step
through** runs one the way a debugger runs a program: the hub starts testing.nvim's `testing sheets step` as a child
and the page is its client, the same as `:Testing sheet step` in the editor, with the same words. One run at a time per
hub. Until the run sends its first event (a browser sheet starts Neovim, node and Chrome first, which takes seconds),
the view says that the sheet starts; a start the hub refuses says why in the same line.

- The steps of the size that runs, each with its state (not yet, next, runs, pass, fail, skipped here: a step that could not be done on this
  machine, such as a `shot` without a browser; unknown status: a word of a newer testing.nvim the page does not know,
  never shown as one of the others; not run), its number,
  its action and its note, and a breakpoint dot in front of it. A click on a step chooses it.
- Beside them (in a wide window the panel on the right): the tile of the chosen step (else of the last one that did something or got a note): what it does, how long
  it took, its notes, the reason of a failure, for a Neovim sheet the screen of the child editor as text, for a browser or desktop sheet the
  picture of the target after the step.
- The buttons, and the same keys as in the editor: **Next** (`n`) runs this step; **Continue** (`c`) runs on to the
  next breakpoint, a failed step or the end; **Until here** (`u`) runs on to the chosen step; **Breakpoint** (`b`)
  sets or removes one on the chosen step, in every size; **Abort** (`a`) ends the run.
- **Add note** (`N` goes to the field) keeps a line on the step where the run stands (before it, after a failure the
  failed one), at any time while it runs; at most 1000 bytes. testing.nvim keeps the notes of the last run for
  `testing sheets report`.
- A question of the sheet (`ask`) stops the run and shows the question with **Yes** (`y`), **No** and a note; a no
  fails the step with the note as its reason.
- The last line says where the run stands: paused before a step, a failed step, the question, or `finished: pass`.
  A run that went through without an abort counts as a verdict, as the line under it says.
- The run may be open in two windows; both follow it and both may use the buttons. Each stop of the run (before a
  step, after a failed one, a question) takes one **Next**, **Continue**, **Until here** or answer: once one window
  gave it, the other sends none for that stop any more. A window that is behind and gives it again changes nothing: no step
  runs twice and no question is answered that nobody read. It says "Another window was faster" and shows where the
  run stands now. A breakpoint, a note and **Abort** go at any time, from either window.
- **Explain this step with AI**, under the tile of a step, is closed until you open it. It offers the three questions
  of `E` in the editor's panel: what the step does, what to watch out for, and (once the step ran) what its result
  means. A click asks the run for the request an AI would get: testing.nvim builds it from what the run reported about
  the step (the sheet, its steps, what this one did, the screen of the child editor as text, its notes; no picture),
  and the page shows all of it with where it goes. Without the setting `explain_send` it goes nowhere from this page,
  and **Copy** hands it to the AI you choose. With the setting the page names the provider, the model and the data
  class first, and **Send** sends it on that click ([below](#sending-the-request-to-an-ai)). A request is built
  while the run is paused or waits for an answer, which is where a failed step stops. After the end of a run there
  is none, and the web variant builds none from a recording and sends none.

### Sending the request to an AI

The hub can send the shown request through the headless entry of
[ai.nvim](https://github.com/WKDSteve/ai.nvim) (`scripts/headless.lua`, its `docs/headless.md`). It is off until
`config.json` of the hub says how:

```json
{
  "explain_send": {
    "ai_nvim_dir": "/home/me/repos/ai.nvim",
    "policy_file": "/home/me/.config/testing-desktop/ai-policy.json",
    "data_class": "internal",
    "provider": "ollama",
    "model": "qwen3",
    "pass_env": ["AI_OLLAMA_HOST"]
  }
}
```

- `policy_file` is the allow-list of ai.nvim (`AI_HEADLESS_POLICY`): which data class may reach which provider. You
  write it; the hub reads it for every request and hands it to the entry unchanged. A request whose class may not
  reach the provider is refused by ai.nvim, and the page says so instead of offering **Send**.
- `data_class` is what a request about a step of your sheets counts as. It holds text of the sheet and of the screen
  of the program under test, so choose the class of the most sensitive repository you step through.
- `provider` and `model` (optional) name where it goes. There is no fallback to another provider.
- `pass_env` names variables of the hub's own environment the entry gets on top of the few every child of the hub
  gets: where the key of the provider is (`ANTHROPIC_API_KEY`), or its host. The hub itself reads none of them. A
  name beginning with `AI_HEADLESS` is refused: the policy comes from the file alone.
- The hub reads the setting when it starts. A path that is not whole, or a word that is not plain, stops the start.
- On the workstation (`NVIM_MACHINE_ROLE=workstation`) the setting does nothing: the hub starts nothing of ai.nvim
  there, and the page says that it is not set up to send.

What happens on **Send**: the hub starts the entry once with `dry_run` when the request is shown (that names the
target, nothing is sent), and once for the send. It sends the request the run built last, the one on the page, and
never a text of the page. One request at a time, at most two minutes; **Cancel** ends it. The answer appears under
the request as plain text. It is the text of an AI and can be wrong. The hub keeps neither the request nor the
answer, and a phone cannot reach these routes.

A failed step pauses so you can look at it; a browser sheet opens its window beside the page. The run writes no state
and no snapshot. What testing.nvim refuses (the workstation rule, a root that is not trusted), the page shows with the
reason: trust comes from `TESTING_TRUST_ROOTS` of the hub's environment, as in a terminal. Going to another view
does not end the run; the tab **Step by step** comes back to it, and the hub's own stop ends it.

### Test cases of the editor

**Edit test cases** on the page of a repository opens the editor of its test cases. On the left a tree: the test
cases, the modules and the run lists of `TESTS/cases`, each group by name, and under a run list the cases it runs, in
its order. A file whose problems the core found shows their number; a case a list names that is not there is struck
through. A file that differs from the last commit of the repository (changed or new) is marked *not committed*: the
hub asks testing.nvim (`testing call cases`), which asks git; an engine without that call leaves the mark out. The tree
shows the files first and the marks when testing.nvim has answered: it answers one question at a time, so they may
come after a scan of the fleet.

- **New test case**, **New module**, **New run list** ask for the id (the name of the file), a title and the engine.
- In the tree: Up and Down walk, Right and Left open and close, Home and End, Enter opens the file on the right,
  F2 renames, Delete deletes (after asking), Alt+Up and Alt+Down move a case within its run list. The context menu
  (right click, the context key, Shift+F10) offers the same, and adds a case to a run list.
- Drag a case onto a run list to add it at the end, or onto a case of the list to put it before that one.
- A rename takes the files that name the file along: the run lists that run a case, the cases whose steps use a module.

A test case opens as the table of its steps: per row the **action** (a dropdown of the actions the case's engine can
run, from the catalog of testing.nvim), its **target** or expression, the **value** (`fill`, `set`), the **further
fields** of the action (`timeout`, the limits of `measure`, ...) and a **note**. Where a field takes a target, a
dropdown offers the targets of the modules of the case's engine (`login › user`); *own* lets you type a selector,
`{"role":"button","name":"OK"}` or a name. **Add step** puts a step of the chosen action at the end, the buttons of a
row move it or take it out, and the head of the case has its title and engine.

**A value for later steps.** A step with the action `keep` reads a value (an expression, or in a page the text of a
target) and keeps it under the name in its field `as`. Every step after it takes the value with `${name}` in any of
its texts. The button **${ }** beside a field lists the names the steps before keep and puts the chosen one where the
caret stands; it is there once a step before keeps a value. A name no step before keeps is marked at its field.
`$${name}` writes the text itself.

**Modules.** A module (`<id>.module.json`) names the targets of one engine: open it to give each target a name and how
the engine finds it, and save. Drag a module from the tree onto the table of an open test case (or choose *Insert into*
in the module's context menu) to use it: a **module step** starts, one step on its first target, and every other target
of the module shows below it as a row without an action. Choose an action for such a row and it becomes a step of the
module. The steps in a row that take their target from the same module stand together under the head *Module <id>*.
Change the module and every test case that uses it shows the new targets as such rows; a step whose target the module no
longer has is marked by the core. A module of another engine than the case is refused.

**Targets from a scan.** Under an open module, *Take targets from a scan* reads a scan file: the accessibility tree of
a page or a window (`testing-scan/1`, what testing.nvim's `testing sheets scan` writes), each element with its role,
name, test id and the best target a step takes for it. Filter the tree by role, name or test id (a match keeps the
elements around it), tick the elements you want, and give each a name; the editor takes the engine's suggestion, else
one from the test id, the name or the role. *Add … targets to the module* puts them into the draft next to the targets
already there, the core checks them, and Save writes the module. An element whose target finds more than it alone, or
that has no target, cannot be ticked and says why; a name the module has already, or one picked twice, is marked and
nothing is added; a scan of another engine than the module's is refused. A *fragile* target (a CSS path to the place in
the page, which a changed layout breaks) is marked. An element inside an iframe says which `{ frame = … }` steps a case
needs before and after a step on it: a module keeps only the target. What the engine could not scan is listed
above the tree.

*Scan with the engine* asks the hub for the scan instead of a file: give an address (`http(s)://…`), an app of
`sheets.apps` in the repository's `.testing.lua`, or both (with an app, the address may be a page of its link, such as
`${link}settings`). The hub runs `testing sheets scan` in the repository with the engine of the module, as a sheet
of that engine would, and shows the tree when the engine is done (one scan at a time, at most 150 seconds, at most 5000
elements). A module of the engine `browser` scans a page with the browser of `.testing.lua`; one of `desktop` or
`webview` scans the window of an app, so the form asks for the app alone: `desktop` reads the window through UI
Automation (`sheet-driver` of appkit, with the command `scan`), and its targets are the whole names of the elements, as a
desktop step takes them; `webview` reads the page in the window. When the engine cannot scan there (an older
`sheet-driver`, no such app), the hub says so with the engine's reason.

A module of the engine `desktop` can also take **a window that is open already**. *List the open windows* shows the
windows of the programs that run on this PC, the front one first, each with its program; a minimized one has to be shown
first. *Scan the window* reads the chosen one as it is: nothing is started, sized or brought to the front. *Point at an
element* gives you 15 seconds to click an element in that window: a frame shows the element under the pointer, the click
takes it (the program does not get it), a right click ends it. The element is then picked in the tree, or the page says why it
cannot be. This needs a `sheet-driver` that knows running windows, and testing.nvim refuses it on a workstation
(`NVIM_MACHINE_ROLE=workstation`). A phone cannot ask for it. A scan file has this shape:

```json
{ "schema": "testing-scan/1", "engine": "browser", "app": null, "url": "http://localhost:5173/",
  "size": { "cols": 1280, "rows": 800 }, "scanned_at": "2026-12-07T10:00:00Z",
  "elements": [
    { "id": 1, "parent": null, "depth": 0, "role": "main", "name": "", "testid": null, "target": null,
      "unique": false, "matches": 0, "suggested": null },
    { "id": 2, "parent": 1, "depth": 1, "role": "button", "name": "Save", "testid": "save",
      "target": { "role": "button", "name": "Save" }, "unique": true, "matches": 1, "suggested": "save" } ],
  "problems": [] }
```

**Running a test case.** **Run** runs the saved case through testing.nvim (`testing sheets step` with the case file) up
to the first breakpoint or the end; **Step by step** waits before every step (**Next**). The table shows where each step
stands (pass, fail, next, not run), and a red step says why under its action; a failure that belongs to no step on show
(the child editor did not start, say) stands under the buttons. The dot at the end of a row is a
breakpoint: the run stops before that step (**Continue** runs on). Breakpoints belong to the page, not to the file. A
case with unsaved changes does not run, since the run reads the file; one run at a time per hub, so the buttons wait
while another runs. A step that asks a question is answered in the panel of the run (**Answer in the run panel**).

**Running a run list.** **Run the list** on an open run list runs every case it names, one after the other in its
order, through testing.nvim (`testing sheets run --list <file> --result`), as a run of the hub like a suite (one run
at a time, **Abort the run** ends it). When it has ended, the list says how the run went and each case of it how it
ended (passed, failed, skipped, not run), as testing.nvim's document of the run says; a case opened from the tree
says how it ended in the last run of a list. A list runs the files as they are saved.

**The last result of each case.** testing.nvim keeps how each case ended the last time `testing sheets run` ran it
(from this hub or from a terminal: a list, a sheet, all of them), in the state folder of testing.nvim (above), not in
the repository: a run the hub starts is told that folder (`--state-dir`), and a run from a terminal keeps them in the
state folder of Neovim, the default of that setting (with another `state_dir`, give the run `--state-dir` too). The editor shows it after the run and after a restart of the hub: an open case says *Last run:
passed* (or failed, skipped) with when and how long, and on a failure the first line of it; a run list without a run
of its own in the hub shows the last result of each of its cases, with when. A case that never ran says nothing.

What the core finds wrong is marked at its cell while you edit, before anything is saved (a field the action needs, a
value of the wrong type, a target of a module that is not there); a word in a number field is not taken at all.
**More fields of the test case** below the title and engine sets the rest of the head: for a browser, desktop or
webview case the app (a name of `sheets.apps` in `.testing.lua`, which a desktop or webview case needs) and the sizes
(width × height in pixels, one run each); for a desktop case, in place of both, **A window that is open already**
(`attach`: a part of its title, the file name of its program, or both): the steps then act in that running program for
real, the result says that it was one, no window that fits skips the case and two that fit fail it; for an rpc or pty case the app too (optional: a local server the child
talks to, started before the child editor), the sizes (rows × columns), the minimal init,
`config`, the arguments (`+cmd`, `-c cmd`, `--cmd cmd` and file names) and the stand-in programs (up to
eight, each with what it prints, its exit code and how long it runs on, folded under **Answer** while it has none), for a pty
case a tmux around its terminal (under **Rare fields**), for an rpc case also
the prompts and when the UI is attached and the limits of the steps (`limits`: wait, lua, settle, expect in ms, one field
each, under **Rare fields**); for every case the task, the feature,
the criteria for a person and the manual steps (one per line) and the notes. An emptied field is taken out of the file;
a field of another engine shows while the file has it, so that it can be taken out. The core marks a field that does
not fit the engine, as `testing sheets run` would refuse it. A browser case also has the fields that need this
machine's Chromium: the extension, the browser it is loaded in (a name of `.testing.lua`) and its native messaging host
(a name and the program), which both go only with an extension, camera, microphone and screen, a touch screen (for the step `tap`), the picked folder and the device; a case that runs steps has the real
clipboard. These rare fields wait in **Rare fields** inside the head while they are empty and the core finds nothing
at them, so the table of steps is not pushed down; a filled or marked one always shows.
**Save** writes the case (a case with problems is saved too, and says how many it has), **Discard changes** reads it
again. Opening another file while a case has unsaved changes asks whether to save them, drop them or stay. When the
file was changed elsewhere since it was read, **Save** writes nothing and asks what to do with the draft: read the file
again (the draft is dropped), save the draft over it, compare the two (lines only in the file marked `-`, only in the
draft `+`), or keep editing. Closing or reloading the page while a case has unsaved changes asks the browser's question
first.

The field **Feature** offers the catalog of the repository (`TESTS/sheets/features.lua`) when it has one; an id the
catalog does not know stays and is marked as such. **Write as .sheet.lua** writes the saved case once as a hand-written
sheet, `TESTS/sheets/<id>.sheet.lua`, for going on in Lua. testing.nvim writes it and never over a sheet that is
there; the case stays, so delete it when the sheet takes over (both have the same id), and the editor does not read
a sheet back.

Every change is a file the hub writes through its core; committing it stays with Git, as for any other file.

The test cases of a repository (`testing-case/1` of testing.nvim, the files `TESTS/cases/<id>.case.json`, the modules
`<id>.module.json` and the lists `<id>.list.json`) are read and written by the hub through its core (`testcase-core`):
each problem of a file comes with its step (counted from 1, as testing.nvim names it) and its field, the steps are
checked against the catalog of the engine of `engine.lock` (the action fits the case's engine, its fields and their
types), a target of a module (`{ "module": <id>, "target": <name> }`) is looked up in the module next to the case, and a
file is only ever written in the canonical form, the one testing.nvim writes: a change of one step is a change of one
line. The PC only.

| Route | Body or query | Answer |
| --- | --- | --- |
| `GET /api/testing/cases` | `?key=<key of the fleet>` | `{ "schema": 1, "kind": "hub.cases", "key", "files": [{ "file", "kind", "id", "title", "engine", "problems": <count>, "canonical" } \| { "file", "refused": "<why it is no file of the schema>" }] }`; no folder `TESTS/cases` is no file |
| `GET /api/testing/cases/changed` | `?key=<key of the fleet>` | `{ "schema": 1, "kind": "hub.cases-changed", "key", "files": ["<file>"...] \| null, "results": [{ "file", "id", "status": "pass" \| "fail" \| "skip", "ts", "message"?, "duration_ms" }] \| null, "features": [{ "id", "title" }] \| null }`: the files of `TESTS/cases` that differ from the last commit (changed or new), and the last result of each case that `testing sheets run` ran (sorted by `file`; `message` on a failure or a skip, at most 500 bytes), as testing.nvim says (`testing call cases`); `null` when it could not tell, `results` also with an engine before them. `features` is the feature catalog of the repository (`TESTS/sheets/features.lua`), `null` without one |
| `GET /api/testing/cases/file` | `?key=<key of the fleet>&file=<id>.case.json` (or `.module.json`, `.list.json`) | `{ "schema": 1, "kind": "hub.case-file", "key", "file", "digest": "sha256:...", "doc", "refused", "problems": [{ "file", "step", "field", "at": "steps[2].keys", "message" }], "canonical" }`; `404` no such file |
| `POST /api/testing/cases/file` | `{ "key", "file", "digest": "<digest read>" \| null, "doc": { ... } }` | `{ "schema": 1, "kind": "hub.case-written", "key", "file", "digest", "problems": [...] }`: written in the canonical form; problems in the steps are named, not refused (a case is saved while it is made). `409 changed` with the `digest` the file has now (it changed since it was read, or a new file is there already): nothing written. `422 refused`: the head does not fit (schema, kind, id and name), nothing written |
| `GET /api/testing/cases/catalog` | `?engine=<rpc\|browser\|webview\|desktop\|manual>` | `{ "schema": 1, "kind": "hub.case-catalog", "engine", "engines", "steps": [{ "action", "fields": [{ "name", "type", "summary", "required", "min", "max", "values" }] }] }`: the actions a case of that engine takes, each field with its type in that engine; `404` an unknown engine |
| `POST /api/testing/cases/check` | `{ "key", "file", "doc": { ... } }` | `{ "schema": 1, "kind": "hub.case-check", "key", "file", "refused", "problems": [...] }`: what a write of the document would say, nothing written |
| `POST /api/testing/cases/rename` | `{ "key", "file", "digest", "to": "<new id>" }` | `{ "schema": 1, "kind": "hub.case-moved", "key", "file", "to": "<new file>", "digest", "along": ["<files changed along>"] }`: the file under the new id, the run lists that run the case and the cases that use the module changed along. `409 changed` (the file changed since it was read) or `409 taken` (a file of the new name is there), `422 bad_id`, `404` no such file: nothing written |
| `POST /api/testing/cases/scan` | `{ "key", "app"?, "open"?, "engine"? }` (one of `app` and `open` at least: `app` a name of `.testing.lua`, `open` an `http(s)://` address, or `${link}...` with an app; `engine` is `browser`, `desktop` or `webview`, and the last two take an app and no address) | `{ "schema": 1, "kind": "hub.case-scan", "key", "scan": { testing-scan/1 } }`: `testing sheets scan` run in the repository. `422 skip` (the engine cannot scan there, such as a `sheet-driver` without the command `scan`), `422 refused` (the engine refused it: an unknown app, a repository it does not trust) or `422 scan_failed`, each with the engine's reason; `409 busy` another scan is under way, `504 timed_out` after 150 seconds, `502 unreadable` no scan on its output, `503 unavailable` no engine. Or `{ "key", "window", "pick"? }`: a window of `cases/windows` as it is; with `"pick": true` the person has 15 seconds to click an element of it, which the scan names (`picked`, its `id`; `pick_end`: `taken`, `left` or `timeout`); `504` after 90 seconds |
| `GET /api/testing/cases/windows` | `?key=<key of the fleet>` | `{ "schema": 1, "kind": "hub.case-windows", "key", "windows": [{ "id", "title", "program", "minimized" }] }`: the windows of the running programs (`testing sheets scan --windows`), the front one first; the errors of `cases/scan` |
| `POST /api/testing/cases/lua` | `{ "key", "file": "<id>.case.json", "digest" }` | `{ "schema": 1, "kind": "hub.case-sheet", "key", "file", "sheet": "TESTS/sheets/<id>.sheet.lua" }`: the case as a hand-written sheet, written by testing.nvim (`testing sheets lua`), never over a file. `409 changed`, `404` no such file, `422 refused` with the reason of the engine (the sheet is there already, a line a sheet cannot say), `503 unavailable` no engine |
| `POST /api/testing/cases/delete` | `{ "key", "file", "digest" }` | `{ "schema": 1, "kind": "hub.case-moved", ..., "to": null }`: the file is gone. `409 changed`, `404` no such file |

#### The functions and classes of the repository

Below the files of the editor, **Functions and classes of the repository** shows what a test can name: a tree of the
modules, their classes and objects with their functions, and the other functions. testing.nvim reads it from the Lua
sources (`testing call targets`, which needs docmap.nvim beside it) when you open the section; nothing of the repository
runs. For a large repository that takes some seconds, on a busy machine up to a minute; **Read again** reads it anew.

- Choose a function to see its parameters, where it stands (a link to GitHub when the commit checked out is the one
  GitHub has) and the specs that name it with their last result on this machine. **no spec** and **red spec** stand in
  the tree already.
- **New test case for this function** asks for an id and makes a case with one step that calls the function in a child
  Neovim. The arguments are placeholders of the annotated types: fill them in, and set `returns` to what must come back
  (without it the step only fails when the function raises). A method or an internal function has no such button.
- A class says why it is one, which function makes it and what it extends.
- **Show classes as** tables puts their functions among those of the module. That changes the view only. To change it for
  good, write `-- docmap: class` or `-- docmap: table` above the table in the source.
- **Also internal functions** adds what no other module can call. The filter looks at modules, classes and functions.
- The web variant has no such section: a page from disk starts no testing.nvim.

### The machines of the pool

The tab **Machines** is there on the PC and, through the hub, on the phone. It lists the computers that can take
test runs of testing.nvim: for each its state (online, asleep, not reachable, written out and marked, never by colour
alone), what runs on it now, its load, its last five results and the figures of the last seven days: how many runs,
how much time it used and the share that ended green. That tells how much a machine gets done.

The list is `testing machines --json` of testing.nvim (contract `testing-machines/1`); the hub only asks, within a time
limit, and never wakes a machine for it. When the machine does not answer in time the page keeps the list it had and says
from when it is; with a testing.nvim that does not know the command yet the page says so in one sentence. The web
variant (an export folder) has no such tab: an export holds no machines.

With a testing.nvim that keeps a history (`testing machines --json --history`), the tab says what each machine did and
not only how it stands:

- **All machines**: how many are free, busy and away, the runs and the time of all of them over the period (today, 7, 30
  or 90 days), and a card for each with its runs, its time, how many ended red and its days as small bars. Machines that
  are no longer in the list and runs that name no machine stand below.
- **One machine** (click its name): the same figures, the runs or the time per day as bars and as a table, the
  repositories by the time they took, and the single runs. A click on a day narrows the runs to it, and so does the
  choice of a repository. A repository leads to its page, a commit to GitHub (when the repository is known there).
  "Started from" is shown when a run was started on another computer than the one it ran on.
- **One repository**: its page has the section **Ran on**, with the machines its runs were on and the newest of them,
  for all machines or for one.

The page shows what is known at once and says when it was read. **Read again** asks every machine that is awake, which
takes a few seconds and wakes none; until then a machine's own runs are those of the time its card names. What the
history cannot contain (runs from before it began, or of other user accounts) is said below the figures. A single run
of chosen specs is only counted ("plus partial runs").

### Functions used often that no spec names

The page of a repository has the section **Used often, named by no spec** when
[runtime-analysis.nvim](https://github.com/WKDSteve/runtime-analysis.nvim) counted something for it: which of its functions
ran, how often, on which machine, and that no spec names them. That is a list of what to test next. testing.nvim makes it
(`testing call usage`, which needs docmap.nvim); the page adds nothing up.

- Each number stands at its machine, with the time that machine counted and its sessions. **not in this time** means it
  did not run between those two days, **not watched** that the machine did not count this function.
- **Also functions whose name a spec uses** gives the strict list: a spec counts only when it loads the module too.
- File and line lead to GitHub when the commit checked out is the one GitHub has on the branch.
- **Make a task…** copies the function as an intent for tasks-desktop, as at a finding.
- Counted names no function was found for are told below the table.

Without counts, or with a testing.nvim that does not know the command, the section is not there. A phone and the web
variant never have it: the numbers are personal and stay on this machine.

### How the runner guard treats a repository

The column **Runner guard** of the fleet, and the page of a repository, say which mode the runner guard of testing.nvim
(`docs/RUNNER-GUARD.md` there) goes by for a repository on GitHub:

| Word | What it means |
| --- | --- |
| solo | You work on it alone: your pushes run on the self-hosted runner without a release. The default of a repository that is not on the guard's list. |
| guarded | A commit runs there only once it is released or signed by one of your devices. |
| guarded, solo ended | The guard found somebody else and ended solo mode by itself; the hint of the word and the page of the repository say what it found (a pull request, commits, a collaborator) and on which day; `testing ci trust --list` in a terminal names the account, the page does not. |
| off | The guard lets every job of the repository through. |
| unknown | GitHub does not know the repository or was not asked, or testing.nvim does not say. |

It is read when the page starts and when its window gets the focus. The page only shows the mode; change it in a terminal
with `testing ci trust --mode=solo|auto|always|off <owner/repo>`. With a testing.nvim that does not say the default mode
yet, a repository that is not on the list reads as unknown. A phone and the web variant do not show it.

### Releasing a commit for the runner

The runner guard of testing.nvim keeps foreign code off a self-hosted runner: a job of a public repository runs only
for a commit you released (`docs/RUNNER-GUARD.md` of testing.nvim). A job it refused shows as a red CI run. The tab
**Release** (or **Release a commit…** on the page of a repository whose CI run failed) walks
through the steps of `testing ci release`, the same as in a terminal:

1. **Repository**: the repositories of the fleet that GitHub knows and those on the guard's list, a red CI first. One in solo mode is
   named and cannot be chosen: its pushes run without a release.
2. **Commit**: the last commits of the default branch, each with whether it is released.
3. **What changed**: since the last released commit: the commits, the files, and marked those that decide what the
   runner executes (the workflow, scripts, lock files); a warning when nothing was released before, when the history
   was rewritten, or when the changes could not be read. Tick **I looked at these changes** to go on.
4. **Release**: one question, with the full commit id.
5. **Result**: the commit is on the list, and its failed and cancelled runs were started again (or what went wrong).
   **Show the CI state of this commit** reads from GitHub how they stand; a release drops the answers the hub held, so
   they are asked anew. The hub releases in the background:
   closing the page meanwhile does not stop it.

testing.nvim does every step (`testing ci release ... --json`): it asks GitHub through `gh` with your own login of
`gh`, keeps the list (`reviewed.json` below `TESTING_RUNNER_ROOT`, else `~/actions-runners`), and releases. The page
only shows what it says. A release takes the full commit id of the review aid you were shown, within fifteen minutes;
`testing ci trust --revoke <owner/repo> <sha>` in a terminal takes an entry back. It needs a testing.nvim that has the
steps as documents (`testing-ci-release/1`); an older one makes the page say so. A phone never reaches the assistant.

**Waits for release.** When testing.nvim says that the guard refused the run of a repository's newest pushed commit
(no test ran), the fleet marks the repository **waits for release**, and the status bar counts them (**Repositories
waiting for release: 2**): the count shows these repositories alone, the same button in the fleet takes the choice back.
**Release this commit…** beside the mark, and on the page of the repository, opens the assistant at step 3 with the
repository and the full commit id of the refused run filled in. Nothing else is done for you: the tick is yours, the
release asks as always, and only then are the refused runs started again. A commit that is released by now, or that
the branch has left behind, is said at step 2, and no other commit is chosen in its place. Once you released the
commit on this page and every refused run was started again, the repository reads **released, runs started again**
and is counted no more, though the CI state shown is still the refused run until GitHub reports the new one; with a run
that could not be started, or none to start, it keeps waiting. One commit per repository
is counted, the newest pushed one: that is the run testing.nvim reports. A repository in solo mode never waits. It
needs a testing.nvim whose export says `guard` for a refused run; with an older one such a run is a red CI run as
before.

**Why it was refused.** A testing.nvim that reads the reason from the log of the refused job (`guard_why`) lets the
page say it on the page of the repository. A commit that is not released waits as described above. When the reason is
not known (the log could not be read, or it names none), the commit waits all the same, and a quiet line says that
the reason is not known here. A reason no release changes is said instead of the offer: the repository reads **refused
by the runner guard**, is not counted as waiting, and its page names the reason, for example that GitHub did not
answer the guard, where starting the run again is enough. The page shows one of a fixed set of sentences, never text
of the log.

The web variant has no assistant: for a red CI run of an export it names the command, `testing ci release
<owner/repo> <sha>`, to copy into a terminal on the PC, and marks a refused run the same way.

The routes, for a program on the PC:

| Route | Query or body | Answer |
| --- | --- | --- |
| `GET /api/testing/release/repos` | none | `{ "schema": 1, "kind": "hub.release.repos", "exit", "problem", "repos": [{ "name", "listed", "mode", "guard", "flipped", "reviewed", "ci", "red" }] }`; `guard` is the mode the guard goes by, also for a repository that is not on the list (`null`: the engine does not say), `flipped` that solo mode ended by itself: `null \| { "by": ["collaborator" \| "contributor" \| "pull_request"], "day" }` |
| `GET /api/testing/guard` | none | `{ "schema": 1, "kind": "hub.guard", "exit", "problem", "list", "repos": [{ "name", "guard", "flipped" }] }`: the same modes for the fleet; `list` says whether the guard's list was `read`, only `partial` or `unread` (`null`: the engine does not say) |
| `GET /api/testing/release/commits` | `?repo=<owner/name>` | `{ ..., "kind": "hub.release.commits", "repo", "commits": [{ "sha", "title", "author", "date", "released" }] }` |
| `GET /api/testing/release/show` | `?repo=<owner/name>&sha=<40 hex>` | `{ ..., "kind": "hub.release.show", "repo", "sha", "show": null \| { "already", "prev", "compared", "problem", "status", "total_commits", "commits", "files": [{ "path", "previous", "status", "flag" }], "files_total", "truncated" } }` |
| `POST /api/testing/release` | `{ "repo": "<owner/name>", "sha": "<40 hex>" }` | `202` and `{ "schema": 1, "kind": "hub.release.started", "repo", "sha" }`: the release runs in the background, to its end whatever becomes of the page; `409 not_shown` without the review aid of that commit read just before, `404 unknown_repo` for a repository `release/repos` did not name, `409 busy` |
| `GET /api/testing/release/outcome` | none | `{ "schema": 1, "kind": "hub.release.outcome", "state": "none" \| "pending" \| "done" \| "failed", "repo", "sha", ... }`: for `done` the engine's `exit`, `problem` and `"release": null \| { "already", "recorded", "reruns": [{ "id", "name", "was", "ok", "problem" }] }`, for `failed` `"error": { "code", "message" }` (the step gave no document) |

`exit` and `problem` are the engine's: `0` done, `2` it refused the arguments, `3` GitHub or the list failed. A reading
step answers within 25 seconds or says that GitHub took too long. The release is not tied to its request (the hub
gives a request 30 seconds, a release that starts many runs again takes longer): while it runs every other step is
`409 busy`, and the page asks `release/outcome` until it is over.

More on the security of the server: [SECURITY.md](SECURITY.md). On releases: [RELEASING.md](RELEASING.md).
