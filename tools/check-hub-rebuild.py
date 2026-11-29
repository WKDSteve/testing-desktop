#!/usr/bin/env python3
"""Checks that cargo builds testing-hub again exactly when the embedded interface (`ui/dist`) changed.

    python tools/check-hub-rebuild.py [--root <repository>] [--release]

`crates/testing-hub/build.rs` embeds `ui/dist` into the binary and tells cargo which path to watch. A build script
that runs on every build makes cargo compile the crate on every build as well (27 s without load, minutes under load),
and one that watches too little ships an old interface. This runs `cargo build -p testing-hub` through the cases and
reads from cargo's JSON messages whether the crate was compiled or fresh:

1. a second build without a change is fresh;
2. a changed file of `ui/dist` is compiled, and so is putting it back;
3. without `ui/dist` the crate is compiled (placeholder page), and a second build is fresh;
4. a `ui/dist` moved back into place, with the old times of its files, is compiled.

It changes `ui/dist` of the repository while it runs and puts it back as it was (also on an error). Cases 2 and 4
need a built interface (`pnpm --dir ui build`); without one they are left out and said so. The exit code is 1 when a
case went the wrong way, 2 when cargo failed.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys

CRATE = "testing-hub"


def hub_fresh(messages: str) -> bool | None:
    """Whether cargo's JSON messages say the library of testing-hub was fresh; None when it is not in them."""
    fresh = None
    for line in messages.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if msg.get("reason") != "compiler-artifact":
            continue
        target = msg.get("target") or {}
        if target.get("name") != CRATE.replace("-", "_") or "lib" not in (target.get("kind") or []):
            continue
        fresh = bool(msg.get("fresh"))
    return fresh


class CargoFailed(Exception):
    """cargo failed or did not say what it did with testing-hub (exit 2)."""


def build(root: str, release: bool) -> bool:
    """One cargo build; True when testing-hub was fresh."""
    cmd = ["cargo", "build", "--locked", "-p", CRATE, "--message-format=json"]
    if release:
        cmd.append("--release")
    run = subprocess.run(cmd, cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if run.returncode != 0:
        sys.stderr.write(run.stderr[-4000:])
        raise CargoFailed(f"error: {' '.join(cmd)} failed with exit {run.returncode}")
    fresh = hub_fresh(run.stdout)
    if fresh is None:
        raise CargoFailed(f"error: cargo did not report the library of {CRATE}")
    return fresh


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    parser.add_argument("--release", action="store_true")
    args = parser.parse_args()
    root = os.path.abspath(args.root)
    dist = os.path.join(root, "ui", "dist")
    index = os.path.join(dist, "index.html")
    aside = os.path.join(root, "target", "check-hub-rebuild-dist")
    have_dist = os.path.isfile(index)
    if os.path.exists(aside):
        print(f"error: {aside} is left from an earlier run; put it back to ui/dist or remove it", file=sys.stderr)
        return 2

    results: list[tuple[str, bool]] = []

    def expect(name: str, want_fresh: bool) -> None:
        fresh = build(root, args.release)
        ok = fresh == want_fresh
        got = "fresh" if fresh else "compiled"
        want = "fresh" if want_fresh else "compiled"
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {got} (expected {want})", flush=True)
        results.append((name, ok))

    build(root, args.release)  # bring the crate up to date first
    expect("second build without a change", True)

    original = None
    moved = False
    try:
        if have_dist:
            with open(index, "rb") as f:
                original = f.read()
            with open(index, "wb") as f:
                f.write(original + b"\n<!-- check-hub-rebuild -->\n")
            expect("a changed file of ui/dist", False)
            with open(index, "wb") as f:
                f.write(original)
            original = None
            expect("the file put back", False)

            os.replace(dist, aside)
            moved = True
        else:
            print("note: no ui/dist (pnpm --dir ui build makes one): the cases with an interface are left out")
        expect("build without ui/dist", not have_dist)
        expect("second build without ui/dist", True)

        if have_dist:
            os.replace(aside, dist)
            moved = False
            expect("ui/dist moved back with its old times", False)
            expect("second build after moving it back", True)
    finally:
        if original is not None:
            with open(index, "wb") as f:
                f.write(original)
        if moved:
            if os.path.exists(dist):
                print(f"error: a new ui/dist appeared meanwhile; the one of before is at {aside}", file=sys.stderr)
            else:
                os.replace(aside, dist)

    failed = [name for name, ok in results if not ok]
    if failed:
        print(f"{len(failed)} of {len(results)} cases went the wrong way: {', '.join(failed)}")
        return 1
    print(f"all {len(results)} cases as expected")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except CargoFailed as failed:
        print(failed, file=sys.stderr)
        sys.exit(2)
