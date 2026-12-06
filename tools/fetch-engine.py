#!/usr/bin/env python3
"""Puts the checkouts of engine.lock under engine/, as the jobs rust and e2e of the CI do.

    python tools/fetch-engine.py [--root <repository>]

For each of testing.nvim (`commit`), lib.nvim (`lib_commit`) and tasks.nvim (`tasks_commit`): engine/<name> at that
commit. A checkout that is there at the right commit stays (a second run costs nothing). A missing one is cloned from
GitHub; a checkout of the same repository under $REPOS_DIR is taken as a reference (`--reference-if-able`), so on the
maintainer's machine the clone is a matter of seconds and fetches only what the local one lacks. Never a local
checkout as it is: it may trail origin or carry commits of another session (CLAUDE.md, "gepinnter Stand").

Used by the `engine` step of the `ci` section of .testing.lua: the Rust tests and the browser tests start the real
engine, and without it they skip in silence.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys

# (folder under engine/, key in engine.lock)
PINS = (("testing.nvim", "commit"), ("lib.nvim", "lib_commit"), ("tasks.nvim", "tasks_commit"))
ORIGIN = "https://github.com/WKDSteve/{}"


def read_lock(text: str) -> dict[str, str]:
    """The `key = value` lines of engine.lock (comments and blank lines left out)."""
    out: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = (part.strip() for part in line.split("=", 1))
        out[key] = value
    return out


def pins_of(lock: dict[str, str]) -> list[tuple[str, str]]:
    """(name, commit) of every pin; a missing or malformed commit is an error, not a skip."""
    out = []
    for name, key in PINS:
        commit = lock.get(key, "")
        if len(commit) != 40 or any(c not in "0123456789abcdef" for c in commit):
            raise ValueError(f"engine.lock: {key} is not a full commit: {commit!r}")
        out.append((name, commit))
    return out


def head_of(path: str) -> str | None:
    """The commit a checkout is at, or None when it is no checkout."""
    if not os.path.isdir(os.path.join(path, ".git")) and not os.path.isfile(os.path.join(path, ".git")):
        return None
    done = subprocess.run(["git", "-C", path, "rev-parse", "HEAD"], capture_output=True, text=True, check=False)
    return done.stdout.strip() if done.returncode == 0 else None


def reference_of(name: str, env: dict[str, str]) -> str | None:
    """A checkout of `name` under $REPOS_DIR to borrow objects from, or None."""
    repos = env.get("REPOS_DIR")
    if not repos:
        return None
    path = os.path.join(repos, name)
    return path if os.path.isdir(os.path.join(path, ".git")) else None


def fetch(root: str, env: dict[str, str]) -> int:
    with open(os.path.join(root, "engine.lock"), encoding="utf-8") as f:
        pins = pins_of(read_lock(f.read()))
    for name, commit in pins:
        dest = os.path.join(root, "engine", name)
        if head_of(dest) == commit:
            print(f"{name}: at {commit[:12]}")
            continue
        if os.path.exists(dest):
            shutil.rmtree(dest)
        argv = ["git", "clone", "--quiet"]
        ref = reference_of(name, env)
        if ref:
            argv += ["--reference-if-able", ref]
        subprocess.run(argv + [ORIGIN.format(name), dest], check=True)
        subprocess.run(["git", "-C", dest, "checkout", "--quiet", commit], check=True)
        print(f"{name}: cloned at {commit[:12]}" + (f" (objects from {ref})" if ref else ""))
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", default=".", help="the repository (default: the current folder)")
    args = parser.parse_args(argv)
    try:
        return fetch(os.path.abspath(args.root), dict(os.environ))
    except (ValueError, OSError, subprocess.CalledProcessError) as err:
        print(f"error: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
