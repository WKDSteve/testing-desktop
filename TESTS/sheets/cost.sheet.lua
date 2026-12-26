-- What the heavy runs cost, on the real hub (.testing.lua, app "hub-fixture": the debug binary and the real engine on
-- two repositories with a real run each; tools/sheet-hub.mjs). The runs of the fixture count in the metrics file of
-- the run (`TESTING_METRICS_FILE`, never the person's), so the tiles of the fleet show exactly its two runs and the
-- tiles of alpha.nvim its one. ui/e2e covers the page with the hub of the tests; this sheet goes through the hub the
-- person starts and leaves shots, light and dark, and a question for what only a person judges.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language.
--   testing sheets step testing-desktop.cost --headed

-- the line under the first tile (the minutes) of the cost section `id`, which counts the runs
local function total_of(id)
  return "document.querySelector('section[aria-labelledby=\"" .. id .. "\"] dl.tiles > div:first-child')"
end

-- the runs of the list per kind of the cost section `id`, added up
local function kinds_of(id)
  return "[...document.querySelectorAll('section[aria-labelledby=\""
    .. id
    .. "\"] ul.kinds > li')]"
    .. ".reduce((n, li) => n + Number(li.dataset.runs), 0)"
end

local FLEET_ROWS = "document.querySelectorAll('section[aria-labelledby=\"fleet-heading\"] > .scroll tbody tr')"

return {
  id = "testing-desktop.cost",
  feature = "testing-desktop.cost",
  title = "testing-desktop: the cost of the heavy runs counts the runs of this machine, fleet and per repository",
  task = "testing-desktop/feature-blaetter-der-uebersicht-fleet-repository-cost",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = FLEET_ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },

    -- the fleet: the two runs of the fixture, and nothing of the person's
    {
      wait = "document.getElementById('fleet-metrics-heading') !== null",
      timeout = 30000,
      note = "the cost of the whole fleet",
    },
    {
      expect = total_of("fleet-metrics-heading") .. ".textContent.includes('in 2 heavy runs')",
      note = "the two runs of the fixture",
    },
    { expect = kinds_of("fleet-metrics-heading") .. " === 2", note = "the list per kind adds up to the same" },
    {
      expect = "document.querySelectorAll('section[aria-labelledby=\"fleet-metrics-heading\"] ol.bars li').length >= 1",
      note = "a bar per day",
    },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
    { expect = "(document.getElementById('fleet-metrics-heading').scrollIntoView(), true)" },
    { shot = "fleet-cost-light" },
    { scheme = "dark" },
    { shot = "fleet-cost-dark" },
    { scheme = "light" },
    {
      ask = "Do the tiles say plainly what the runs of this machine cost (machine minutes, runs, queue, how they ended)?",
    },

    -- one repository: its own run
    {
      click = 'section[aria-labelledby="fleet-heading"] > .scroll tbody tr.red th button.link',
      note = "alpha.nvim",
    },
    { wait = "document.getElementById('metrics-heading') !== null", timeout = 30000, note = "the cost of alpha.nvim" },
    { expect = total_of("metrics-heading") .. ".textContent.includes('in 1 heavy runs')", note = "its one run" },
    { expect = kinds_of("metrics-heading") .. " === 1" },
    { expect = "(document.getElementById('metrics-heading').scrollIntoView(), true)" },
    { shot = "repository-cost" },
  },
  judge = {
    "The tiles of the fleet count the two runs of the fixture and nothing else, light and dark",
    "The cost of one repository counts its own run only",
  },
}
