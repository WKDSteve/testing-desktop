-- The fleet on the overview of the real hub (.testing.lua, app "hub-fixture": the debug binary and the real engine on
-- two repositories with a real run each, alpha.nvim red and beta.nvim green; tools/sheet-hub.mjs). ui/e2e covers the
-- page with the hub of the tests; this sheet goes through the hub the person starts and leaves shots of the overview,
-- light and dark, and a question for what only a person judges: red first, the filter "only red", the search.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language.
--   testing sheets step testing-desktop.fleet --headed

-- the rows of the fleet's table (the table of the cost below it is in a section of its own)
local ROWS = "document.querySelectorAll('section[aria-labelledby=\"fleet-heading\"] > .scroll tbody tr')"

-- the names of the rows, in their order, joined by a space
local function names_are(list)
  return "[..." .. ROWS .. "].map((r) => r.querySelector('th').textContent.trim()).join(' ') === '" .. list .. "'"
end

-- The search field takes `text` as typing does (an input event; the page binds the field's value). A step `fill`
-- would do it, but the testing.nvim of the CI's sheets (10dcc98) has none yet.
local function search(text)
  return "(() => { const f = document.querySelector('input.search'); f.value = '"
    .. text
    .. "'; f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()"
end

return {
  id = "testing-desktop.fleet",
  feature = "testing-desktop.fleet",
  title = "testing-desktop: the fleet puts the red repository first, filters to the red ones and searches by name",
  task = "testing-desktop/feature-blaetter-der-uebersicht-fleet-repository-cost",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },

    -- red first, then by name; the red row is marked as such
    { expect = names_are("alpha.nvim beta.nvim"), note = "the red alpha.nvim before the green beta.nvim" },
    { expect = ROWS .. "[0].classList.contains('red') && !" .. ROWS .. "[1].classList.contains('red')" },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
    { shot = "fleet-light" },
    { scheme = "dark" },
    { shot = "fleet-dark" },
    { scheme = "light" },
    {
      ask = "Does the overview make plain at a glance which repository is red, and that the CI was not asked here?",
    },

    -- the filter: only the red ones, and back
    { click = "label.filter input", note = "only red" },
    { wait = ROWS .. ".length === 1", timeout = 5000 },
    { expect = names_are("alpha.nvim"), note = "the green one is gone" },
    { shot = "only-red" },
    { click = "label.filter input", note = "all again" },
    { wait = ROWS .. ".length === 2", timeout = 5000 },

    -- the search: by a part of the name, case aside; nothing found says so
    { expect = search("BETA"), note = "a part of a name, in capitals" },
    { wait = ROWS .. ".length === 1", timeout = 5000 },
    { expect = names_are("beta.nvim") },
    { expect = search("zzz"), note = "a name no repository has" },
    { wait = "document.querySelector('section[aria-labelledby=\"fleet-heading\"] p.empty') !== null", timeout = 5000 },
    { shot = "nothing-found" },
    { expect = search(""), note = "the search emptied" },
    { wait = ROWS .. ".length === 2", timeout = 5000 },
  },
  judge = {
    "The red repository stands first and is marked red in its row, light and dark",
    "With the filter on only the red repository is listed; a search that finds nothing says so, no empty table",
  },
}
