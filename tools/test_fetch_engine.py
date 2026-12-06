import importlib.util
import os
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("fetch_engine", os.path.join(HERE, "fetch-engine.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

A = "a" * 40
B = "b" * 40
C = "c" * 40
LOCK = f"# pinned\ncommit     = {A}\nlib_commit = {B}\n\ntasks_commit = {C}\n"


class FetchEngine(unittest.TestCase):
    def test_the_pins_are_read_from_the_lock(self):
        self.assertEqual(
            mod.pins_of(mod.read_lock(LOCK)),
            [("testing.nvim", A), ("lib.nvim", B), ("tasks.nvim", C)],
        )

    def test_a_missing_or_short_commit_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "tasks_commit"):
            mod.pins_of(mod.read_lock(f"commit = {A}\nlib_commit = {B}\n"))
        with self.assertRaisesRegex(ValueError, "lib_commit"):
            mod.pins_of(mod.read_lock(f"commit = {A}\nlib_commit = abc123\ntasks_commit = {C}\n"))

    def test_a_checkout_at_its_pin_stays_and_a_missing_one_is_cloned_with_the_local_one_as_reference(self):
        with tempfile.TemporaryDirectory(prefix="fetch-engine-") as root:
            with open(os.path.join(root, "engine.lock"), "w", encoding="utf-8") as f:
                f.write(LOCK)
            repos = os.path.join(root, "repos")
            os.makedirs(os.path.join(repos, "lib.nvim", ".git"))
            heads = {os.path.join(root, "engine", "testing.nvim"): A}
            calls = []
            with mock.patch.object(mod, "head_of", side_effect=lambda p: heads.get(p)), mock.patch.object(
                mod.subprocess, "run", side_effect=lambda argv, check: calls.append(argv)
            ):
                self.assertEqual(mod.fetch(root, {"REPOS_DIR": repos}), 0)
            lib = os.path.join(root, "engine", "lib.nvim")
            tasks = os.path.join(root, "engine", "tasks.nvim")
            self.assertEqual(
                calls,
                [
                    ["git", "clone", "--quiet", "--reference-if-able", os.path.join(repos, "lib.nvim"),
                     "https://github.com/WKDSteve/lib.nvim", lib],
                    ["git", "-C", lib, "checkout", "--quiet", B],
                    ["git", "clone", "--quiet", "https://github.com/WKDSteve/tasks.nvim", tasks],
                    ["git", "-C", tasks, "checkout", "--quiet", C],
                ],
            )

    def test_a_checkout_at_another_commit_is_replaced(self):
        with tempfile.TemporaryDirectory(prefix="fetch-engine-") as root:
            with open(os.path.join(root, "engine.lock"), "w", encoding="utf-8") as f:
                f.write(LOCK)
            old = os.path.join(root, "engine", "testing.nvim")
            os.makedirs(old)
            with open(os.path.join(old, "stale"), "w", encoding="utf-8") as f:
                f.write("x")
            heads = {old: B, os.path.join(root, "engine", "lib.nvim"): B, os.path.join(root, "engine", "tasks.nvim"): C}
            calls = []
            with mock.patch.object(mod, "head_of", side_effect=lambda p: heads.get(p)), mock.patch.object(
                mod.subprocess, "run", side_effect=lambda argv, check: calls.append(argv)
            ):
                mod.fetch(root, {})
            self.assertFalse(os.path.exists(old))
            self.assertEqual(calls[0][-2:], ["https://github.com/WKDSteve/testing.nvim", old])
            self.assertEqual(len(calls), 2)


if __name__ == "__main__":
    unittest.main()
