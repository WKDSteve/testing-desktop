-- The release assistant for the runner guard, the five steps on the real hub (.testing.lua, app "hub-release": the
-- debug binary and the real engine, but `testing ci release` answered by the stand-in of the Rust tests,
-- crates/testing-hub/tests/fixtures/fake-release.lua, so no GitHub and no list of reviewed commits of the person;
-- tools/sheet-hub.mjs). ui/e2e/release.spec.ts checks the page with the hub's answers stood in for, and
-- crates/testing-hub/tests/it/release.rs what the hub asks of the engine; this sheet goes the whole way through the hub
-- and leaves a shot of each step and the questions for what only a person judges.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language. The assistant is the third choice of the menu View (overview, stepped run, release) on a hub that runs
-- steps.
--   testing sheets step release-assistant --headed
local stage = function(n)
  return (
    "[...document.querySelectorAll('ol.stages li')].findIndex((li) => li.getAttribute('aria-current') === 'step')"
    .. " === %d"
  ):format(n)
end

-- the entry of the assistant in the open submenu of the runs, by its word, in English or German
local RELEASE_ITEM = "[...document.querySelectorAll('.mb-subpopup [role=menuitemradio]')]"
  .. ".find((b) => /runner/i.test(b.textContent))"

return {
  id = "testing-desktop.release-assistant",
  feature = "testing-desktop.runner-release",
  title = "testing-desktop: the release assistant goes from the repository through the review aid to the release",
  task = "testing-desktop/blatt-browser-engine-fuer-den-freigabe-assistenten-hub-als-s",
  engine = "browser",
  app = "hub-release",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    {
      wait = "document.querySelector('button.mb-trigger[data-for=\"view\"]') !== null",
      timeout = 30000,
      note = "paired, and the page is ready: the bar has its menus",
    },
    { click = 'button.mb-trigger[data-for="view"]', note = "the menu View" },
    -- the assistant sits in the submenu Runs and release of View (ui/src/lib/viewTabMenu.ts), shown only where the
    -- hub runs steps; its entry is found by the word both languages share ("… for the runner…", "… für den Runner …"),
    -- not by its place in the list
    {
      wait = "document.querySelector('.mb-popup button.mb-parent[aria-haspopup=menu]') !== null",
      timeout = 10000,
      note = "the hub runs steps: the submenu of the runs is offered",
    },
    { click = ".mb-popup button.mb-parent[aria-haspopup=menu]", note = "the submenu Runs and release" },
    {
      wait = RELEASE_ITEM .. " !== undefined",
      timeout = 10000,
      note = "the assistant is offered in it",
    },
    { expect = "(" .. RELEASE_ITEM .. ".click(), true)", note = "Release a commit for the runner…" },
    { wait = "document.getElementById('release-heading') !== null", timeout = 10000 },

    -- 1. The repository: what the engine names (the stand-in: two), each with what the list says of it
    { wait = "document.querySelectorAll('ul.choices button.choice').length === 2", timeout = 30000 },
    { expect = stage(0), note = "the first of the five stages is the current one" },
    { shot = "1-repository" },
    {
      expect = "([...document.querySelectorAll('ul.choices button.choice')]"
        .. ".find((b) => b.querySelector('.name').textContent.trim() === 'fixture-owner/alpha.nvim').click(), true)",
      note = "the repository fixture-owner/alpha.nvim",
    },

    -- 2. The commit: the newest is not released yet, the one before is; a short id is no commit to offer
    { wait = stage(1), timeout = 30000 },
    { wait = "document.querySelectorAll('ul.choices button.choice').length === 2", timeout = 30000 },
    {
      expect = "document.querySelectorAll('ul.choices button.choice .tag.ok').length === 1",
      note = "one of them is released already",
    },
    { shot = "2-commit" },
    {
      expect = "([...document.querySelectorAll('ul.choices button.choice')]"
        .. ".find((b) => b.querySelector('.mono').textContent.trim() === '222222222222').click(), true)",
      note = "the newest commit",
    },

    -- 3. The review aid: the commits and files since the last released one, the workflow marked; no way on before the
    -- person says they looked
    { wait = stage(2), timeout = 30000 },
    { wait = "document.querySelectorAll('ul.files li').length === 2", timeout = 30000 },
    { expect = "document.querySelectorAll('ul.files .tag.red').length === 1", note = "the workflow is marked" },
    { expect = "document.querySelectorAll('ul.warnings li').length >= 1", note = "what to look at first" },
    {
      expect = "document.querySelector('.controls button:last-child').disabled",
      note = "no way on before the person says they looked",
    },
    { shot = "3-review-light" },
    { scheme = "dark" },
    { shot = "3-review-dark" },
    { scheme = "light" },
    {
      ask = "Does the review aid say clearly what changed since the last released commit, and does the workflow file "
        .. "stand out as the one to look at first?",
    },
    { click = "label.looked input", note = "the person looked" },
    { wait = "!document.querySelector('.controls button:last-child').disabled", timeout = 5000 },
    { click = ".controls button:last-child", note = "on to the release" },

    -- 4. The question: the full id once more, then the release
    { wait = stage(3), timeout = 10000 },
    { expect = "document.querySelector('p.mono.sha').textContent.trim() === '2'.repeat(40)", note = "the full id" },
    { shot = "4-confirm" },
    {
      ask = "Is it plain that this releases the commit for the runner of every machine and re-runs its failed jobs?",
    },
    { click = ".controls button.primary", note = "release and re-run" },

    -- 5. The result: recorded, the re-run of the stand-in done
    { wait = stage(4), timeout = 30000 },
    { wait = "document.querySelector('section .ok') !== null", timeout = 30000, note = "recorded" },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
    { shot = "5-result-light" },
    { scheme = "dark" },
    { shot = "5-result-dark" },
  },
  judge = {
    "Each of the five steps says what it asks and where the person is (the stages at the top), light and dark",
    "The review aid puts the workflow file first and the button on to the release stays off until the box is ticked",
    "The result says the commit is on the list and names the re-run with its outcome",
  },
}
