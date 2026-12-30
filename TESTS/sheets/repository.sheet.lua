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
-- the word of the local cell of the red row (Tip.svelte); its sentence shows in the hint popup of the page
local LOCAL_TIP = FLEET .. " tr.red td .tip"
-- the word of the last cell of the last row: the table scrolls sideways, which clips downwards too
local LAST_TIP = FLEET .. " tr:last-child td:last-child .tip"
local POPUP = "document.getElementById('hint-tip')"

-- The popup shows the sentence of the word `sel`, whole: inside the window and inside every element around it that
-- clips what overflows it.
local function sentence_whole(sel)
  return "(() => { const w = document.querySelector('"
    .. sel
    .. "'); const t = "
    .. POPUP
    .. "; if (!w || !t || t.hidden || !t.textContent.includes(w.dataset.hint)) return false;"
    .. " const r = t.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return false;"
    .. " const inside = (b) => r.left >= b.left - 1 && r.top >= b.top - 1 && r.right <= b.right + 1"
    .. " && r.bottom <= b.bottom + 1;"
    .. " if (!inside({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })) return false;"
    .. " for (let up = t.parentElement; up && up !== document.documentElement; up = up.parentElement) {"
    .. " const s = getComputedStyle(up); if ((s.overflowX !== 'visible' || s.overflowY !== 'visible')"
    .. " && !inside(up.getBoundingClientRect())) return false; }"
    .. " return t.scrollHeight <= t.clientHeight + 1; })()"
end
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

    -- the word of a cell, explained on hover: the sentence shows whole in the popup and is read out after it
    { expect = POPUP .. ".hidden", note = "no sentence before the pointer is there" },
    { hover = LOCAL_TIP, note = "the pointer on the local result of alpha.nvim" },
    { wait = sentence_whole(LOCAL_TIP), timeout = 5000, note = "the sentence that explains the word, whole" },
    {
      expect = "document.querySelector('" .. LOCAL_TIP .. " .sr').textContent.trim().length > 2",
      note = "and the same sentence for a screen reader",
    },
    { shot = "word-on-hover" },
    -- the word of the last cell is the answer of the runner guard, and the hub asks the engine for it
    {
      wait = "document.querySelector('" .. LAST_TIP .. "') !== null",
      timeout = 30000,
      note = "the answer of the runner guard is there",
    },
    { hover = LAST_TIP, note = "the pointer on the last cell of the last row (a table of two rows)" },
    { wait = sentence_whole(LAST_TIP), timeout = 5000, note = "its sentence is not cut off by the edge of the table" },
    { shot = "word-on-hover-last-row" },
    { hover = "header .brand", note = "the pointer away" },
    { wait = POPUP .. ".hidden", timeout = 5000, note = "the sentence goes with the pointer" },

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
