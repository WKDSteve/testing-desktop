# Changelog

The notable changes of testing-desktop, newest first. The notes of a release are in `.github/release-notes.md`.

## Unreleased

- Targets from a scan show a fragile target, and for an element inside an iframe the `frame` steps a case needs.

## 0.2.0 - 2026-12-27

### Before you upgrade

- Install by hand as below, over what you have; your settings stay. A build from this release names no commit, so
  hub-desktop does not update it by itself until you take the rolling build again.
- A hub started in the background now ends itself when no page is open, no phone is paired, no run is under way and
  nothing asks it to stay (autostart, or `keep_running` in the settings).
- To show CI results the hub asks `gh auth token` or reads `github_token_file`; `"ask_github": false` turns it off.

### Test cases

- A test case editor: tree, steps as a table, modules, run lists, runs step by step with breakpoints; also in the
  web page.

### Runs and CI

- Start and abort runs from the page, step through test sheets, start a red CI run again.
- Release a commit the runner guard refused, after reading its review aid.
- What a repository and the fleet cost, their slowest cases, red days and functions no spec names.

### Around the hub

- Phones: pair a device and use testing mobil with notices when main turns red.
- A Machines tab for a pool of runners.
- Hand a finding to tasks-desktop, open a rule in rules-desktop.
- `completions`, commands on your `PATH` (`install --no-path` to leave it alone), a start-with-login switch.

### Fixed

- CI runs of any GitHub owner are links, not only of one.

## 0.1.0 - 2026-11-06

First tagged release.
