-- The history of a repository's runs on the real hub (.testing.lua, app "hub-fixture": the debug binary and the real
-- engine on two repositories with a real run each, alpha.nvim red; tools/sheet-hub.mjs). The list of alpha.nvim's runs
-- is searched (by the id of its red case, case aside, and by a word no run has), cut to a period and to the red runs,
-- and saved as CSV and as JSON: the page hands the browser a file (a blob and a link with `download`), and the sheet
-- reads what the file holds and the name it is given. ui/src/lib/model.test.ts covers the filter and the formats; this
-- sheet goes through the hub the person starts and leaves shots, light and dark.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language.
--   testing sheets step testing-desktop.history --headed

local FLEET = 'section[aria-labelledby="fleet-heading"] > .scroll tbody'
local HISTORY = 'section[aria-labelledby="history-heading"]'
-- the rows of the list of runs: a run each, or the one row that says nothing matches (a cell over all columns)
local RUNS = "document.querySelectorAll('" .. HISTORY .. " .scroll tbody tr')"
local NONE = RUNS .. ".length === 1 && " .. RUNS .. "[0].querySelector('td[colspan]') !== null"
local ONE = RUNS .. ".length === 1 && " .. RUNS .. "[0].querySelector('td[colspan]') === null"

-- The search field of the history takes `text` as typing does (an input event; the page binds the field's value).
-- A step `fill` would do it, but the testing.nvim of the CI's sheets (10dcc98) has none yet.
local function search(text)
  return "(() => { const f = document.querySelector('"
    .. HISTORY
    .. " input.search'); f.value = '"
    .. text
    .. "'; f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()"
end

-- The period: the option at `index` (0 all, then 7, 30 and 90 days), chosen as a person chooses it.
local function period(index)
  return "(() => { const s = document.querySelector('"
    .. HISTORY
    .. " select'); s.selectedIndex = "
    .. index
    .. "; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()"
end

-- What the page hands the browser to save: every blob it makes a link of, and the name each link gives the file.
local CATCH = "(() => { window.__saved = []; window.__names = []; const blob = URL.createObjectURL;"
  .. " URL.createObjectURL = (b) => { window.__saved.push(b); return blob.call(URL, b); };"
  .. " const click = HTMLAnchorElement.prototype.click;"
  .. " HTMLAnchorElement.prototype.click = function () {"
  .. " window.__names.push(this.download); return click.call(this); };"
  .. " return true; })()"

return {
  id = "testing-desktop.history",
  feature = "testing-desktop.history",
  title = "testing-desktop: the history of a repository is searched, cut to a period and saved as CSV and JSON",
  task = "testing-desktop/feature-blaetter-fuer-verlauf-und-live-history-live-results",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    {
      wait = "document.querySelectorAll('" .. FLEET .. " tr').length === 2",
      timeout = 30000,
      note = "paired: the two repositories of the fixture",
    },
    { click = FLEET .. " tr.red th button.link", note = "alpha.nvim" },
    { wait = "document.getElementById('history-heading') !== null", timeout = 60000, note = "its history" },
    { wait = ONE, timeout = 10000, note = "the one run of the fixture" },
    { expect = "(document.getElementById('history-heading').scrollIntoView(), true)" },
    { shot = "history-light" },
    { scheme = "dark" },
    { shot = "history-dark" },
    { scheme = "light" },

    -- the search: by the id of the red case, in capitals; a word no run has says so
    { expect = search("ADDS"), note = "a part of the id of the red case" },
    { wait = ONE, timeout = 5000 },
    { expect = search("zzz"), note = "a word no run has" },
    { wait = NONE, timeout = 5000 },
    {
      expect = "[...document.querySelectorAll('" .. HISTORY .. " .save button')].every((b) => b.disabled)",
      note = "nothing to save",
    },
    { shot = "nothing-matches" },
    { expect = search(""), note = "the search emptied" },
    { wait = ONE, timeout = 5000 },

    -- the period ends at the newest run, so the run of today stays in the shortest one; the red ones only, too
    { expect = period(1), note = "the last 7 days" },
    { wait = ONE, timeout = 5000 },
    { click = HISTORY .. " .runs-head label:first-of-type input", note = "only red runs" },
    { wait = ONE, timeout = 5000 },
    { expect = period(0), note = "all again" },

    -- saved as CSV and as JSON: the file the browser gets, and its name
    { expect = CATCH, note = "the sheet reads what the page hands the browser" },
    { click = HISTORY .. " .save button:first-child", note = "save as CSV" },
    { wait = "window.__saved.length === 1", timeout = 5000 },
    {
      expect = "(async () => { const t = (await window.__saved[0].text()).split('\\r\\n');"
        .. " return t[0] === 'ts,kind,scope,verdict,ms,sha,dirty,profile,red,red_more' && t.length === 3"
        .. " && t[1].includes(',red,') && t[2] === ''; })()",
      note = "a head and the one red run",
    },
    { expect = "window.__names[0] === 'alpha.nvim-runs.csv'", note = "the name of the file" },
    { click = HISTORY .. " .save button:last-child", note = "save as JSON" },
    { wait = "window.__saved.length === 2", timeout = 5000 },
    {
      expect = "(async () => { const d = JSON.parse(await window.__saved[1].text());"
        .. " return d.repo === 'alpha.nvim' && d.runs.length === 1 && d.runs[0].verdict === 'red'; })()",
      note = "the repository and its one red run",
    },
    { expect = "window.__names[1] === 'alpha.nvim-runs.json'" },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
  },
  judge = {
    "The history shows the tiles, the bars per day and the list of runs, light and dark",
    "A search that matches nothing says so in the list, and the buttons to save are off then",
  },
}
