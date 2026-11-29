import importlib.util
import json
import os
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("check_hub_rebuild", os.path.join(HERE, "check-hub-rebuild.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def artifact(name, kind, fresh):
    return json.dumps({"reason": "compiler-artifact", "target": {"name": name, "kind": kind}, "fresh": fresh})


class HubFresh(unittest.TestCase):
    def test_the_library_of_testing_hub_decides(self):
        lines = [
            artifact("serde", ["lib"], True),
            artifact("build_script_build", ["custom-build"], True),
            artifact("testing_hub", ["lib"], False),
            artifact("testing-hub", ["bin"], False),
        ]
        self.assertIs(mod.hub_fresh("\n".join(lines)), False)
        lines[2] = artifact("testing_hub", ["lib"], True)
        self.assertIs(mod.hub_fresh("\n".join(lines)), True)

    def test_other_messages_and_noise_are_left_out(self):
        text = "\n".join(
            [
                "   Compiling testing-hub v0.1.0",
                json.dumps({"reason": "build-script-executed", "package_id": "testing-hub"}),
                "{not json",
                artifact("testing_hub", ["lib"], True),
                json.dumps({"reason": "build-finished", "success": True}),
            ]
        )
        self.assertIs(mod.hub_fresh(text), True)

    def test_none_when_the_crate_is_not_named(self):
        self.assertIsNone(mod.hub_fresh(artifact("serde", ["lib"], True)))
        self.assertIsNone(mod.hub_fresh(""))


if __name__ == "__main__":
    unittest.main()
