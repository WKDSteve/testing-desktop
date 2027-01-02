-- .testing.lua -- what the test sheets of this repository run against (testing.nvim, docs/SHEETS.md there). The sheets
-- in TESTS/sheets only name an app; how it starts is here, under testing.nvim's trust gate. testing-desktop has no Lua
-- spec.
--
-- `ci`: the pipeline of `testing ci` / `testing ci commit` (testing.nvim docs/CI.md, "Native apps") as process steps,
-- so a commit is checked in a worktree of its own and never in the checkout other sessions work in; the steps are those
-- of .github/workflows/ci.yml (and CLAUDE.md), in its order. `quick` is the cheap part that reaches every diff
-- (format of both Cargo projects, the repository's own checks, svelte-check and vitest), `full` adds the builds of the
-- page (the hub embeds ui/dist, testing mobil ui/dist-mobile) with their budgets, clippy and the Rust tests of both
-- projects against the pinned engine, as the jobs hygiene, ui, rust and mobile. `browser` is the e2e tests of the hub
-- and of the web page (Playwright, the Chrome of the machine) and the test sheets of the browser engine with --strict,
-- as the job e2e runs them: not in `full`; run it by name (`--profile=browser`) before a push that touches ui/, the hub
-- or TESTS/sheets (CLAUDE.md, "Prüftakt"). The sheets run in the process of `testing ci` (the preset `sheets`), so
-- they do not wait on the queue the run holds; the hubs of the sheets queue in a state folder of their own
-- (tools/sheet-hub.mjs). Left to the hosted CI: cargo audit / deny and the age of the locks (they ask the network),
-- shellcheck, the release build as a window program and its sheet link-start-error (a desktop sheet).
-- The engine: `engine` puts the checkouts of engine.lock under engine/ of the tree (tools/fetch-engine.py, the local
-- checkouts under $REPOS_DIR as a reference), and the steps that start it get its folders and
-- TESTING_HUB_REQUIRE_ENGINE=1: without the engine they would skip in silence. The step `sheets` too: an in-process
-- preset sets its `env` for the duration of the step (testing.nvim docs/CI.md), and the apps of the sheets inherit it
-- (tools/sheet-hub.mjs takes TESTING_ENGINE_DIR, the hub LIB_NVIM_DIR), as the job e2e sets them. A worktree has no
-- `target/` and no `node_modules`: start the run with CARGO_TARGET_DIR set to the target of the main checkout (cargo
-- locks it), pnpm links from its store; ui/e2e/exe.ts and tools/sheet-hub.mjs find the binary where cargo put it (no
-- stage step). cargo and node live on Windows, not in WSL2: start a quick run with `--no-wsl`.

-- On Windows pnpm is a shell script libuv cannot spawn, so the step starts the pnpm.cmd shim; elsewhere it is `pnpm`.
local windows = package.config:sub(1, 1) == "\\"
local pnpm = windows and "pnpm.cmd" or "pnpm"

-- the pinned engine of the tree, for the steps that start it
local engine = {
  TESTING_ENGINE_DIR = "${root}/engine/testing.nvim",
  LIB_NVIM_DIR = "${root}/engine/lib.nvim",
  TASKS_NVIM_DIR = "${root}/engine/tasks.nvim",
  TESTING_HUB_REQUIRE_ENGINE = "1",
}
local mobile = { "--manifest-path", "mobile/Cargo.toml" }

return {
  ci = {
    default = "full",
    profiles = {
      quick = {
        "fmt",
        "mobile-fmt",
        "tools-test",
        "tools-node-test",
        "control-chars",
        "rolling-workflow",
        "color-literals",
        "process-starts",
        "lint-ps1-changed",
        "appkit-pin",
        "mobile-appkit-pin",
        "ui-install",
        "ui-check",
        "lint-css",
        "lint-legacy",
        "ui-test",
      },
      full = {
        "quick",
        "lint-ps1",
        "ui-build",
        "dist-size",
        "mobile-build",
        "mobile-dist-size",
        "clippy",
        "engine",
        "rust-test",
        "mobile-clippy",
        "mobile-test",
      },
      -- web-e2e also checks the page of the phone (e2e-web/mobile.spec.ts), so it needs ui/dist-mobile
      browser = {
        "ui-install",
        "ui-build",
        "engine",
        "build",
        "e2e",
        "mobile-build",
        "web-build",
        "web-e2e",
        "sheets",
      },
    },
    steps = {
      fmt = { run = { "cargo", "fmt", "--all", "--check" } },
      ["mobile-fmt"] = { run = { "cargo", "fmt", mobile[1], mobile[2], "--check" } },
      ["tools-test"] = {
        run = { "python", "-m", "unittest", "discover", "-s", "tools", "-p", "test_*.py" },
        timeout = "5m",
      },
      ["tools-node-test"] = { run = { "node", "--test", "tools/check-installed-kit.test.mjs" }, timeout = "2m" },
      ["control-chars"] = { run = { "python", "tools/check-control-chars.py" }, timeout = "2m" },
      ["rolling-workflow"] = { run = { "python", "tools/check-rolling-workflow.py" }, timeout = "2m" },
      ["color-literals"] = {
        run = { "python", "tools/check-color-literals.py", "--tokens", "ui/src/palette.css" },
        timeout = "2m",
      },
      ["process-starts"] = { run = { "python", "tools/check-process-starts.py" }, timeout = "2m" },
      -- PSScriptAnalyzer as in the CI (one script, one version). It takes seconds, so quick runs it only when a .ps1 was
      -- changed. Without the module it skips itself; nothing is installed here.
      ["lint-ps1-changed"] = {
        run = { "scripts/lint-ps1.ps1", "-Changed" },
        when = { os = { "windows" } },
        skip_exit = 3,
        timeout = "3m",
      },
      ["lint-ps1"] = {
        run = { "scripts/lint-ps1.ps1" },
        when = { os = { "windows" } },
        skip_exit = 3,
        timeout = "3m",
      },
      ["appkit-pin"] = { run = { "python", "tools/check-appkit-pin.py" }, timeout = "2m" },
      ["mobile-appkit-pin"] = {
        run = { "python", "tools/check-appkit-pin.py", "--lock", "mobile/Cargo.lock" },
        timeout = "2m",
      },
      ["ui-install"] = {
        run = { pnpm, "--dir", "ui", "install", "--frozen-lockfile", "--prefer-offline" },
        timeout = "10m",
      },
      ["ui-check"] = { run = { pnpm, "--dir", "ui", "check" }, timeout = "10m" },
      -- no new legacy web pattern in the page (modern-web-guidance, ui/lint/legacy-scan.baseline.json)
      ["lint-legacy"] = { run = { pnpm, "--dir", "ui", "lint:legacy" }, timeout = "5m" },
      -- every CSS feature of the page against the target of .mwgrc (Biome useBaseline, ui/biome.jsonc)
      ["lint-css"] = { run = { pnpm, "--dir", "ui", "lint:css" }, timeout = "5m" },
      ["ui-test"] = { run = { pnpm, "--dir", "ui", "test" }, timeout = "15m" },
      ["ui-build"] = { run = { pnpm, "--dir", "ui", "build" }, timeout = "10m" },
      -- the budgets of .github/workflows/ci.yml (job ui), with their reasons there
      ["dist-size"] = { run = { "python", "tools/check-dist-size.py", "ui/dist", "--budget", "680" }, timeout = "2m" },
      ["mobile-build"] = { run = { pnpm, "--dir", "ui", "mobile:build" }, timeout = "10m" },
      ["mobile-dist-size"] = {
        run = { "python", "tools/check-dist-size.py", "ui/dist-mobile", "--budget", "640" },
        timeout = "2m",
      },
      clippy = {
        run = { "cargo", "clippy", "--workspace", "--all-targets", "--locked", "--", "-D", "warnings" },
        timeout = "40m",
      },
      engine = { run = { "python", "tools/fetch-engine.py" }, timeout = "10m" },
      ["rust-test"] = { run = { "cargo", "test", "--workspace", "--locked" }, env = engine, timeout = "40m" },
      ["mobile-clippy"] = {
        run = { "cargo", "clippy", mobile[1], mobile[2], "--all-targets", "--locked", "--", "-D", "warnings" },
        timeout = "40m",
      },
      ["mobile-test"] = { run = { "cargo", "test", mobile[1], mobile[2], "--locked" }, timeout = "40m" },
      build = { run = { "cargo", "build", "--locked" }, timeout = "30m" },
      e2e = { run = { pnpm, "--dir", "ui", "e2e" }, env = engine, timeout = "30m" },
      ["web-build"] = { run = { pnpm, "--dir", "ui", "web:build" }, timeout = "10m" },
      ["web-e2e"] = { run = { pnpm, "--dir", "ui", "web:e2e" }, timeout = "30m" },
      -- the test sheets of the browser engine, as the job e2e runs them (link-start-error, a desktop sheet, stays out),
      -- with the pinned engine of the tree
      sheets = { preset = "sheets", args = { "--all", "--engine", "browser", "--strict" }, env = engine },
    },
  },
  sheets = {
    -- the Chrome of the machine, as the e2e tests; playwright-core comes at the version of ui/pnpm-lock.yaml
    browser = { playwright_dir = "ui", channel = "chrome" },
    apps = {
      -- The web variant, the single file ui/dist-web/testing.html, built fresh for the run (no server, no hub). The
      -- "app" only says where the file is, as a file: link, and waits until the sheet is done.
      ["web"] = {
        build = { "pnpm", "--dir", "ui", "web:build" },
        run = {
          "node",
          "-e",
          "console.log(require('url').pathToFileURL(require('path').resolve('ui/dist-web/testing.html')).href);"
            .. "process.stdin.resume()",
        },
        ready = { stdout = "^file:", as = "link" },
      },
      -- The hub of the run on an empty machine (tools/sheet-hub.mjs): the debug binary and the real engine, as
      -- ui/e2e/hub.ts starts them, in a folder of the run. The page is built first (the binary embeds ui/dist). The
      -- starter prints the pairing link once the engine answers and ends the hub when the sheet is done.
      ["hub"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "testing-hub", "--locked" },
        },
        run = { "node", "tools/sheet-hub.mjs", "${temp}", "47399" },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=%x+$", as = "link" },
        env = { NVIM_MACHINE_ROLE = "workstation" },
      },
      -- The same hub with two repositories and a real run each (tools/sheet-hub.mjs fixture): a history, a run with
      -- its files and a sheet that asks, for what the page shows only with data.
      ["hub-fixture"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "testing-hub", "--locked" },
        },
        -- The role of the machine is left as it is (as ui/e2e/hub.ts does): the runs of the fixture and the stepped
        -- run are real runs of testing.nvim, which refuses them on the workstation.
        run = { "node", "tools/sheet-hub.mjs", "${temp}", "47394", "fixture" },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=%x+$", as = "link" },
      },
      -- The hub of the fixture, and a run from outside (tools/sheet-hub.mjs live): once the page started a run of its
      -- own, alpha.nvim is fixed and run again as a terminal runs it, so a result reaches the open page by the hub's
      -- stream alone.
      ["hub-live"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "testing-hub", "--locked" },
        },
        run = { "node", "tools/sheet-hub.mjs", "${temp}", "47395", "live" },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=%x+$", as = "link" },
      },
      -- The same hub whose engine answers the steps of the release assistant (`testing ci release`) with the
      -- stand-in of the Rust tests (tools/sheet-hub.mjs release): no GitHub, no list of reviewed commits of the person.
      ["hub-release"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "testing-hub", "--locked" },
        },
        run = { "node", "tools/sheet-hub.mjs", "${temp}", "47393", "release" },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=%x+$", as = "link" },
        env = { NVIM_MACHINE_ROLE = "workstation" },
      },
      -- The same with one repository whose functions were counted: `testing call usage` is answered by a stand-in with
      -- the golden document of the pinned engine, since the counts need plugins and records a runner does not have.
      ["hub-usage"] = {
        build = {
          { "pnpm", "--dir", "ui", "build" },
          { "cargo", "build", "-p", "testing-hub", "--locked" },
        },
        run = { "node", "tools/sheet-hub.mjs", "${temp}", "47391", "usage" },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/#pair=%x+$", as = "link" },
      },
      -- The page of testing mobil (ui/dist-mobile) in the browser, with a stand-in for its Tauri shell put in before
      -- it (tools/sheet-phone.mjs): the sheet picks the state of the stand-in (nobody paired, or paired over the
      -- tailnet with push), no hub is reached.
      ["phone-fixture"] = {
        build = { "pnpm", "--dir", "ui", "mobile:build" },
        run = { "node", "tools/sheet-phone.mjs", "47392" },
        ready = { stdout = "^http://127%.0%.0%.1:%d+/$", as = "link" },
      },
      -- The release build of testing-hub (a window program) started the way a link starts it (testing.nvim `start =
      -- "link"`: no standard handles, no console of a parent), against a config.json it cannot use in a folder of the
      -- run. The hub in the background ends at once on the config; the start sees that within about 2 s (appkit
      -- v0.62.0) and the program says so in a message box that names the cause from hub.log, its only window. Nothing
      -- outlives the sheet (the hub in the background ends at once on the config), and the person's settings and hub
      -- stay untouched (own folder, own port, no browser).
      ["link-start-error"] = {
        build = { "cargo", "build", "--release", "-p", "testing-hub", "--locked" },
        prepare = {
          "python",
          "-c",
          "import pathlib, sys; p = pathlib.Path(sys.argv[1]); p.parent.mkdir(parents=True, exist_ok=True);"
            .. " p.write_text(sys.argv[2])",
          "${temp}/cfg/config.json",
          '{ "port": ',
        },
        run = { "target/release/testing-hub.exe" },
        start = "link",
        window = "testing-hub",
        window_ms = 15000,
        env = {
          TESTING_DESKTOP_CONFIG_DIR = "${temp}/cfg",
          TESTING_DESKTOP_PORT = "47397",
          TESTING_DESKTOP_NO_LAUNCH = "1",
          NVIM_MACHINE_ROLE = "workstation",
        },
      },
    },
  },
}
