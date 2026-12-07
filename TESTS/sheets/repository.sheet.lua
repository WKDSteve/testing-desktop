-- One repository on the real hub (.testing.lua, app "hub-fixture": the debug binary and the real engine on two
-- repositories with a real run each, alpha.nvim red; tools/sheet-hub.mjs). The word of a cell of the overview is
-- explained on hover; the page of alpha.nvim shows its red case with the file, the line and what was expected and
-- what came, and the way back. ui/e2e covers the page with the hub of the tests; this sheet goes through the hub the
-- person starts and leaves shots, light and dark, and a question for what only a person judges.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language.
--   testing sheets step testing-desktop.repository --headed

local FLEET = 'section[aria-labelledby="fleet-heading"] > .scroll tbody'
local ROWS = "document.querySelectorAll('" .. FLEET .. " tr')"
-- the sentence of the local cell of the red row, shown beside the word (`::after` of `.tip`, Tip.svelte)
local LOCAL_TIP = FLEET .. " tr.red td .tip"
local CASES = "document.querySelectorAll('ol.cases > li')"

return {
  id = "testing-desktop.repository",
  feature = "testing-desktop.repository",
  title = "testing-desktop: a repository shows its red case with file, line and what was expected, a word on hover",
  task = "testing-desktop/feature-blaetter-der-uebersicht-fleet-repository-cost",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },

    -- the word of a cell, explained on hover: the sentence shows beside it and is read out after it
    {
      expect = "getComputedStyle(document.querySelector('" .. LOCAL_TIP .. "'), '::after').display === 'none'",
      note = "no sentence before the pointer is there",
    },
    { hover = LOCAL_TIP, note = "the pointer on the local result of alpha.nvim" },
    {
      wait = "(() => { const s = getComputedStyle(document.querySelector('"
        .. LOCAL_TIP
        .. "'), '::after'); return s.display !== 'none' && s.content.length > 2; })()",
      timeout = 5000,
      note = "the sentence that explains the word",
    },
    {
      expect = "document.querySelector('" .. LOCAL_TIP .. " .sr').textContent.trim().length > 2",
      note = "and the same sentence for a screen reader",
    },
    { shot = "word-on-hover" },
    {
      ask = "Can the sentence on hover be read whole, or does the edge of the table cut it off (a table of two rows)?",
    },
    { hover = "header .brand", note = "the pointer away" },

    -- the repository: its name, its red case with file, line and what failed
    { click = FLEET .. " tr.red th button.link", note = "alpha.nvim" },
    {
      wait = "document.getElementById('detail-heading')?.textContent.trim() === 'alpha.nvim'",
      timeout = 10000,
    },
    { wait = CASES .. ".length === 1", timeout = 30000, note = "the one red case of the fixture" },
    {
      expect = CASES .. "[0].querySelector('.case-head .mono').textContent.includes('alpha_spec.lua')",
      note = "the file of the case",
    },
    {
      expect = CASES .. "[0].querySelectorAll('pre').length >= 1",
      note = "what failed: the message, or what was expected and what came",
    },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
    { shot = "repository-light" },
    { scheme = "dark" },
    { shot = "repository-dark" },
    { scheme = "light" },
    {
      ask = "Can a person tell from the red case alone which test failed, where, and what was expected against what "
        .. "came?",
    },

    -- back to the fleet
    { click = "button.back", note = "back" },
    { wait = ROWS .. ".length === 2", timeout = 10000, note = "the overview again" },
  },
  judge = {
    "The sentence on hover explains the word of the cell and stays inside the window",
    "The red case names its test, its file and line, and sets what was expected beside what came, light and dark",
  },
}
