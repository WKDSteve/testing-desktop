The hub as a program for Windows, Linux and macOS, with the interface inside it. The program shows the test and CI results of your repositories that use testing.nvim, and can start runs through testing.nvim; it writes into a repository only the test cases of its editor.

## New in 0.2.0

**Before you upgrade**

- Install by hand as below, over what you have; your settings stay. A build from this release names no commit, so
  hub-desktop does not update it by itself until you take the rolling build again.
- A hub started in the background now ends itself when no page is open, no phone is paired, no run is under way and
  nothing asks it to stay (autostart, or `keep_running` in the settings).
- To show CI results the hub asks `gh auth token` or reads `github_token_file`; `"ask_github": false` turns it off.

**Test cases**

- A test case editor: tree, steps as a table, modules, run lists, runs step by step with breakpoints; also in the
  web page.

**Runs and CI**

- Start and abort runs from the page, step through test sheets, start a red CI run again.
- Release a commit the runner guard refused, after reading its review aid.
- What a repository and the fleet cost, their slowest cases, red days and functions no spec names.

**Around the hub**

- Phones: pair a device and use testing mobil with notices when main turns red.
- A Machines tab for a pool of runners.
- Hand a finding to tasks-desktop, open a rule in rules-desktop.
- `completions`, commands on your `PATH` (`install --no-path` to leave it alone), a start-with-login switch.

## Install (Windows)

Without administrator rights, for one user, in your own PowerShell (not elevated). Download, check, install; nothing
runs a script from the internet. No GitHub login or token is needed:

1. Download `testing-hub-<version>-x86_64-pc-windows-msvc.zip` (the version is the tag without its `v`) and
   `SHA256SUMS` from this page in the browser. The browser marks both as coming from the internet, so Windows
   checks them as any download.
2. Check the zip in a PowerShell session in the download folder (`$f` is the file you downloaded, with the version in
   place of `<version>`; a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'testing-hub-<version>-x86_64-pc-windows-msvc.zip'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Unpack the zip in the Explorer (that keeps the mark on the files), then install from the unpacked folder:
   `& .\testing-hub.exe install`.

With the GitHub CLI, check the attestation of the file too: `gh attestation verify <file> -R WKDSteve/testing-desktop`.
To update, install a newer release the same way; remove the program with `testing-desktop uninstall` or
`uninstall.ps1` (your settings stay unless you add `-PurgeSettings` to the script or `--purge-settings` to the command;
your repositories and the results of testing.nvim are never touched). The uninstall script comes from `scripts/` at
this tag and is listed in `SHA256SUMS`.

## Install on Linux and macOS

For the current user, without root; the script takes the archive of your system, checks it against
`SHA256SUMS` and hands over to `testing-hub install`:

```
curl -fsSL https://github.com/WKDSteve/testing-desktop/releases/download/{tag}/install.sh | sh
```

`uninstall.sh` of this release removes it again. The macOS build (Apple silicon) is built,
installed and uninstalled by the CI, not started on a real Mac.

## Files

| System | Archive |
| ------ | ------- |
| Windows (x86-64) | `testing-hub-<version>-x86_64-pc-windows-msvc.zip` |
| Linux (x86-64) | `testing-hub-<version>-x86_64-unknown-linux-gnu.tar.gz` |
| macOS (Apple silicon) | `testing-hub-<version>-aarch64-apple-darwin.tar.gz` |

`SHA256SUMS` lists the checksum of every file (archive and scripts):

```
sha256sum -c SHA256SUMS --ignore-missing
```

The program is not signed yet: Windows may show SmartScreen for the download ("More info", then "Run anyway").

The engine (`testing.nvim` and `lib.nvim`, Neovim 0.12 or newer) is not part of the archive.
