-- A result shows on the open page by itself, without a reload, on the real hub (.testing.lua, app "hub-live": the
-- hub of the fixture, alpha.nvim red and beta.nvim green, and tools/sheet-hub.mjs live). The sheet runs the suite of
-- beta.nvim from the page; 5 s after the hub counts that run, sheet-hub fixes alpha.nvim and runs it again from
-- outside, as a terminal would. The page asks nothing for it: only the hub's stream can bring the green alpha.nvim and
-- the fourth run to the overview, and a mark set in the page shows it was not loaded again.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language.
--   testing sheets step testing-desktop.live-results --headed

local FLEET = 'section[aria-labelledby="fleet-heading"] > .scroll tbody'
local ROWS = "document.querySelectorAll('" .. FLEET .. " tr')"
-- the heavy runs of the cost of the fleet: the last number of the line under the minutes of the first tile ("… min in
-- 2 heavy runs", the words in the browser's language)
local RUNS = "document.querySelector('section[aria-labelledby=\"fleet-metrics-heading\"] dl.tiles > div > dd.small:not(.change)')"
  .. "?.textContent.match(/\\d+(?=\\D*$)/)?.[0]"

-- the row of a repository by its name
local function row(name)
  return "[..." .. ROWS .. "].find((r) => r.querySelector('th').textContent.trim() === '" .. name .. "')"
end

return {
  id = "testing-desktop.live-results",
  feature = "testing-desktop.live-results",
  title = "testing-desktop: a run from outside shows on the open overview by itself, without a reload",
  task = "testing-desktop/feature-blaetter-fuer-verlauf-und-live-history-live-results",
  engine = "browser",
  app = "hub-live",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },
    { wait = RUNS .. " === '2'", timeout = 30000, note = "the two runs of the fixture" },
    { expect = row("alpha.nvim") .. ".classList.contains('red')", note = "alpha.nvim is red" },
    { shot = "before" },

    -- a run of the page's own: the suite of beta.nvim (once the hub counts it, sheet-hub waits 5 s and runs alpha.nvim)
    { click = FLEET .. " tr:not(.red) th button.link", note = "beta.nvim" },
    {
      wait = "document.getElementById('detail-heading')?.textContent.trim() === 'beta.nvim'",
      timeout = 10000,
    },
    -- the page of the repository is read whole first (once, a cold engine took over 30 s here)
    { wait = "document.querySelector('div.run > button') !== null", timeout = 60000 },
    { click = "div.run > button", note = "run the suite" },
    {
      wait = "[...document.querySelectorAll('p[role=status] .tone')].some((t) => t.classList.contains('green'))",
      timeout = 60000,
      note = "the run of the page ended green",
    },
    { click = "button.back", note = "back to the overview" },
    -- the hub reads the whole fleet anew after a run: over 10 s on a full machine
    { wait = RUNS .. " === '3'", timeout = 60000, note = "the page's run is counted" },
    { expect = row("alpha.nvim") .. ".classList.contains('red')", note = "alpha.nvim is still red" },
    { expect = "(window.__liveMark = 'not loaded again', true)", note = "a mark in the page" },

    -- the run from outside: alpha.nvim turns green and the fourth run is counted, with no reload
    {
      wait = "!" .. row("alpha.nvim") .. ".classList.contains('red')",
      timeout = 60000,
      note = "alpha.nvim green, by the hub's stream",
    },
    { wait = RUNS .. " === '4'", timeout = 10000, note = "the run from outside is counted" },
    { expect = "window.__liveMark === 'not loaded again'", note = "the page was not loaded again" },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
    { shot = "after-light" },
    { scheme = "dark" },
    { shot = "after-dark" },
    { scheme = "light" },
    {
      ask = "Is it plain on the overview, without any hint, that alpha.nvim turned green and one more run was counted?",
    },
  },
  judge = {
    "Before, alpha.nvim is red and two runs are counted; after, both are green and four are counted, light and dark",
  },
}
