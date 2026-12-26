**This is not a release.** It is the newest state of `main`, rebuilt after every green CI run and replaced each time. Nothing here is signed or tested by hand; use a release for anything that matters. The program shows the test and CI results of your repositories that use testing.nvim, and can start runs through testing.nvim; it writes into a repository only the test cases of its editor.

**Windows** (x86-64), **Linux** (x86-64) and **macOS** (Apple silicon: built and installed by the CI, never started on a real Mac). The files of this page are plain downloads: no GitHub login and no token.

**Linux and macOS:** install for the current user (no root; the script picks the archive of your system, checks it against `SHA256SUMS` and runs `testing-hub install`):

```
curl -fsSL https://github.com/WKDSteve/testing-desktop/releases/download/latest/install.sh | sh
```

Run it again to update. `uninstall.sh` removes it again. The archives are `testing-hub-x86_64-unknown-linux-gnu.tar.gz` and `testing-hub-aarch64-apple-darwin.tar.gz` (the program, its LICENSE and the third-party notices of the page); on macOS an archive downloaded by a browser is quarantined, the script's own download is not.

**Windows:** download, check, install; nothing runs a script from the internet. For the current user, no administrator rights, in your own PowerShell (not elevated):

1. Download `testing-hub-windows-x86_64.exe` and `SHA256SUMS` from this page in the browser. The browser marks both as coming from the internet, so Windows checks them as any download.
2. Check the file in a PowerShell session in the download folder (a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'testing-hub-windows-x86_64.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Install it from there: `& .\testing-hub-windows-x86_64.exe install`.

With the GitHub CLI, check the attestation too: `gh attestation verify .\testing-hub-windows-x86_64.exe -R WKDSteve/testing-desktop`. To update, install the newer build the same way.

A double click on the file starts the hub in the background and opens the browser (a second click finds the running hub). Windows SmartScreen warns about an unsigned program: "More info", then "Run anyway". `testing-desktop uninstall` or `uninstall.ps1` removes it again; `SHA256SUMS` holds the checksums of all files.

The program needs **Neovim 0.12 or newer** and checkouts of `testing.nvim` and `lib.nvim` (the engine; found through `TESTING_ENGINE_DIR` and `LIB_NVIM_DIR`, `REPOS_DIR`, or the settings file); without them the page says what is missing. It shows only the repositories that the `areas.json` of your device releases. `testing-hub --version` names the commit this file was built from; `testing-hub stop` ends the hub. See `docs/USAGE.md`.
