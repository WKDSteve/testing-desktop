# testing mobil

The phone app of testing-desktop: the fleet green or red, the running jobs, the last red run with its cases, a notice
when a main turns red, and starting the failed jobs of a red run again. Android first (a Tauri 2 app), iOS later with
a Mac. It is a client of the hub on your PC, or a reader of an export: the hub stays on loopback, the phone reaches it through a
tunnel, and the hub decides what the phone sees and may do. The parts every phone app of the family shares are
appkit's mobile basis ([appkit `docs/MOBILE.md`](https://github.com/WKDSteve/appkit/blob/main/docs/MOBILE.md)).

## What it does, and what it never does

| On the phone | |
|---|---|
| The fleet, a repository, its red cases and findings | read |
| Start the failed jobs of a red CI run of the default branch again | with the level `trigger` of this phone and a confirmation by its fingerprint or screen lock, each time |
| A notice when a main turns red | through Tailscale, with a UnifiedPush app on the phone |
| Run the test sheets of a task on the PC (from tasks mobil) | with the level `trigger` and a confirmation, each time; only a task a sheet of its repository names |
| Where a run stands | read; of a run that is not a task's sheets only that one is under way |
| A test sheet step by step, a run of a whole suite or of a file, the abort of a run, the event stream | never (they stay on the PC) |
| Releasing a commit for the self-hosted runner (`testing ci release`), trusting a root, any command | never: the release assistant is for a session of the PC and no route of it is released to a phone; no route of the hub trusts a root or runs a command (tests `phone.rs`, `crates/testing-hub/src/phone.rs`) |

A job the runner guard refused is not released from the phone: release its commit on the PC, where you look at what
it changes (`USAGE.md`, *Releasing a commit for the runner*). A run GitHub refused (`rejected`: it did not take the
workflow file, the run failed without a job) is not started again either: the phone says so, the workflow file is
fixed on the PC. The run of a task's test sheets (`POST /api/testing/run/task`, `{ "task": "<area>/<slug>" }`) is
testing.nvim's `testing sheets run --task` on the PC, in the repository of the fleet named like the task's area; the
hub starts it only when a sheet there names the task. tasks mobil calls it; the routes are in
[USAGE.md](USAGE.md#a-run-through-testingnvim).

## What it looks like

One thing at a time. The start page has the repositories, the machines and the cost of all runs behind tabs; a repository
has its red cases, the findings, the history, the single runs, its cost and the release of a refused commit; a machine
its days, repositories and runs. A tab with a number has that much waiting in it, and a part with nothing in it has no
tab. The name, the last local run, the CI and the button that starts it again stay above the tabs, and the line under the
name says how old the data is and which way it came. The settings are a list: each row says how it stands and opens its
own page.

## The ways to the data

- **Tailscale Serve** (recommended): on the PC, `tailscale serve --bg --https=443 http://127.0.0.1:17618`, and the
  name of the PC in the tailnet in `config.json` (`"tailnet_name": "pc.example.ts.net"`, or `TESTING_DESKTOP_TAILNET`).
  Through it only a paired phone gets a session. Never `tailscale funnel`. When another hub of the PC (tasks-desktop)
  already has 443: `tailscale serve --bg --https=8443 http://127.0.0.1:17618` and the name with that port,
  `pc.example.ts.net:8443` (never `:443`); the pairing link and the app carry the port.
- **SSH tunnel**: an SSH client on the phone (Termux, ConnectBot) forwards `127.0.0.1:17618` on the phone to the same
  port on the PC. `adb reverse tcp:17618 tcp:17618` does the same over USB (or adb over Tailscale) for a test.
- **An export on the phone**: clone a repository that holds an export of `testing export` with Git (MGit, Termux), then
  choose its folder in the app. Read only; it shows the state of the export.
- **An export from GitHub**: the app loads it from a repository itself, without a PC and without Git on the phone. Read
  only. See below.

### Load an export from GitHub

1. Push an export (`testing export --out <folder>`) to a repository, at its top or in its folder `export`.
2. On the page of a phone that is not paired: *Load from GitHub*. *Sign in to GitHub* opens GitHub's page for a new
   token with the name and the access filled in (contents: read); choose the repository there, create the token and
   paste it.
3. The window lists the repositories of the token, the one changed last first. Typing narrows them down by name and
   description; `account/repository` or an `https://github.com/...` address opens one that is not in the list.
4. Choose the branch, then *Load*.

The app keeps the copy and shows it also without a network, with the time it was loaded. *Read again* fetches what is
new; nothing is fetched by itself. Only the files of the export come onto the phone, whatever else the repository holds.
What an export contains is decided on the PC when it is written: the data classes of a hub do not stand between GitHub
and the phone.

The token rests sealed by a key of the Android Keystore and goes only to `api.github.com`. *Settings, Connection* has a
new token (when the old one runs out) and *Disconnect and delete*, which removes the copy and the token. Revoke the token
on GitHub when the phone is lost.

## Pairing, levels, losing the phone

```
testing-hub phone pair                 a QR code to scan with the app (TESTING_DESKTOP_TAILNET, else config.json)
testing-hub phone pair --tunnel        the same for a phone behind an SSH tunnel
testing-hub phone list                 the paired phones: id, name, level
testing-hub phone level <id> trigger   let this phone start a rerun of a red run, and a task's test sheets
testing-hub phone level <id> read      no more
testing-hub phone revoke <id>          forget the phone; its sessions end at once
```

`phone pair` shows the code in the terminal, black on white whatever the theme, and in a terminal also as a picture in
a window (the one to scan when the terminal's font leaves gaps); the command ends when the code is over, after 60 s,
and removes that page. `--no-window` leaves the window out.

A code scanned with the camera of testing mobil pairs at once. A link that was pasted waits for *Pair*.

A new phone reads (`create`, the kit's default; this app has nothing to create). The app keeps two keys in the Android
Keystore: one to log in, and one that signs a rerun only after your fingerprint or screen lock. A phone without a screen
lock pairs and reads, and cannot start anything.

Lost the phone: `testing-desktop phone revoke <id>` on the PC, and remove the phone from the tailnet in the Tailscale admin
console. The phone held the fleet of the repositories released for it, no key that opens anything without its lock.

## Notices

In the app: settings, Notices, "Tell me when a main turns red". It needs a UnifiedPush distributor app on the phone (Sunup, which
uses Mozilla's push service, or ntfy): the hub sends Web Push to it, encrypted for the app, with no account at any push
provider. A notice says that a main turned red and nothing more; the app shows which when you open it. While a phone
waits for notices, the hub reads the fleet every five minutes (the engine asks GitHub at most once a minute per
repository).

## A new version

The app is in no store, so it updates itself from the development build on GitHub (the pre-release `android-dev`, see
below). "Update the app", in the settings and on the page of a phone that is not paired, shows the installed version:

1. "Look for a new version" reads the record of the published build. Newer is a higher version code, nothing else.
2. "Load it" fetches the package, with its progress and a way to stop. The first time Android has to allow testing to
   install apps: the app opens that setting, before it loads anything.
3. The app checks that the file is this app, signed with the same key, and the version the record named. Anything else
   is removed and said.
4. "Install it" hands it to Android, which asks once more. The pairing stays.

Nothing is loaded or installed without a tap. **Look for a new version by itself** is off at first; the app says once
that it exists. Switched on, it looks when you open the app, at most once a day, and only says that there is a new
version. A look is a plain download from github.com without any id; GitHub sees the address of the phone, as with every
download.

An app from before this function has no such button: install the first build that has it with `adb install -r`.

## Build (private machine only)

The shell is `mobile/` (a Cargo project of its own, Tauri 2), the page the third entry of `ui/` (`main.mobile.ts`,
`pnpm mobile:build` makes `ui/dist-mobile/`). It needs the Android SDK and NDK, Java 17 or newer, and the Android
targets of Rust (`rustup target add aarch64-linux-android x86_64-linux-android`).

```
cd ui && pnpm install --frozen-lockfile && pnpm mobile:build && cd ..
cd mobile
ANDROID_HOME=<sdk> NDK_HOME=<sdk>/ndk/<version> cargo tauri android build --debug --target aarch64 --apk
adb install -r gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

Never on the workstation (`MREL-06`). Not published anywhere yet: no store, no signed release (`MREL-01`, `MREL-02` come
before the first one).

## Signing and the development build

The development APK is built and signed by `scripts/android-sign-and-upload.ps1`, on the private machine only, with a
development key that is not the key of a later release. No key and no secret exists in GitHub.

- **The key** is a keystore file outside every repository (for example `%USERPROFILE%\.android-keys\testing-dev\`), made
  once with `keytool -genkeypair -keystore ... -alias testing-dev -keyalg RSA -keysize 4096 -validity 10950`; its password
  sits in the password manager and the file has a second copy offline. A lost key means: uninstall the app and install
  it again (a development build keeps nothing the hub cannot send again). The path is in
  `TESTING_ANDROID_DEV_KEYSTORE`; the script asks for the password when it signs and never writes it anywhere.
- **The run**: `pwsh scripts/android-sign-and-upload.ps1` builds the tip of `origin/main` in a temporary worktree,
  aligns and signs the APK, checks the signature (and the certificate, when `TESTING_ANDROID_DEV_CERT_SHA256` names it)
  and writes `android.json` and `SHA256SUMS-android` beside it. Nothing leaves the machine. With `-Upload` the files go
  to the pre-release `android-dev` of the repository, only for a commit whose CI is green, and the older APKs there
  are removed. It refuses on a workstation and without a key.
- **The version code** is 100000 + the number of commits up to the newest one the build shares with `origin/main`.
  Android refuses an update with a lower one. The script sets it, reads it back from the signed APK and writes it to
  `android.json` as `version_code` (with `version_name`); an APK with another number is not kept. `-Upload` takes only
  a commit of `origin/main` and never replaces a published build by an older one, nor when it cannot read what is
  published. It needs a clone with the whole history. A reader of an `android.json` without the field says that there is
  no version number; it does not take it for 0.
- **Why not `latest`**: the publish step of the rolling build removes every file that is not part of the build it
  publishes, so an APK on `latest` would be gone with the next green commit. The release `android-dev` is the one place
  for the development APK; install it with `adb install -r testing-mobile-dev-<sha>.apk`.
- **Test**: `pwsh scripts/test-android-sign.ps1` makes a throwaway key and a stand-in APK and checks the refusals, the
  signing, the certificate check, the version code and, against a stand-in for `gh`, what `-Upload` refuses. It never touches the real key and prints `n/a` where the Android tools are missing.
