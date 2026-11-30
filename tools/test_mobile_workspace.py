"""mobile/ is a Cargo workspace root of its own, also from a git worktree nested below the main checkout.

The Claude app puts worktrees at `<checkout>/.claude/worktrees/<name>`. From `mobile/` of such a worktree cargo walks up
past the worktree, finds the main checkout's `Cargo.toml` (whose `exclude = ["mobile"]` only covers the checkout's own
`mobile/`) and refuses unless `mobile/Cargo.toml` has a `[workspace]` of its own. The layout is rebuilt in a temporary
folder from the files of this checkout; `cargo locate-project` reads only the manifests (no network, no build).
"""

import os
import shutil
import subprocess
import tempfile
import tomllib
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


class MobileWorkspace(unittest.TestCase):
    def setUp(self):
        self.cargo = shutil.which("cargo")
        if not self.cargo:
            self.skipTest("n/a  cargo is not on PATH")
        self.dir = tempfile.mkdtemp(prefix="mobile-ws-")
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        # The main checkout: the hub's workspace with its members, as its Cargo.toml names them.
        root = read("Cargo.toml")
        write(os.path.join(self.dir, "Cargo.toml"), root)
        members = tomllib.loads(root)["workspace"]["members"]
        self.assertTrue(members, "the hub's workspace names no members")
        for member in members:
            write(os.path.join(self.dir, member, "Cargo.toml"), read(member + "/Cargo.toml"))
            write(os.path.join(self.dir, member, "src", "lib.rs"), "")

    def locate(self, mobile):
        write(os.path.join(mobile, "Cargo.toml"), read("mobile/Cargo.toml"))
        write(os.path.join(mobile, "src", "lib.rs"), "")
        return subprocess.run(
            [self.cargo, "locate-project", "--workspace", "--message-format", "plain"],
            cwd=mobile,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

    def test_mobile_of_a_nested_worktree_is_its_own_root(self):
        mobile = os.path.join(self.dir, ".claude", "worktrees", "probe", "mobile")
        res = self.locate(mobile)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(
            os.path.normcase(os.path.realpath(res.stdout.strip())),
            os.path.normcase(os.path.realpath(os.path.join(mobile, "Cargo.toml"))),
        )

    def test_mobile_of_the_checkout_is_its_own_root(self):
        mobile = os.path.join(self.dir, "mobile")
        res = self.locate(mobile)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(
            os.path.normcase(os.path.realpath(res.stdout.strip())),
            os.path.normcase(os.path.realpath(os.path.join(mobile, "Cargo.toml"))),
        )


if __name__ == "__main__":
    unittest.main()
