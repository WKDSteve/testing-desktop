-- The hand round of testing-desktop in the browser asked: a link that asks for a run (`testing-desktop open --run`,
-- from hub-desktop) pairs the tab, the page asks, and without the click nothing runs; "Do not start" and Esc drop it.
-- On the real hub (.testing.lua, app "hub-fixture": the debug binary and the real engine). The page records every
-- request it makes (Resource Timing, whatever holds `fetch`), so the sheet sees that no start went to the hub until the
-- person clicks; the last click shows that the record sees a start. ui/e2e/runlink.spec.ts covers the same with the
-- requests of Playwright; testing.run-link has the shots of the question. What stays with a person: that the command
-- opens the default browser, and a second tab with its own question (manual).
--   testing sheets step testing-desktop.run-link-refuse --headed

local FLEET = 'section[aria-labelledby="fleet-heading"] > .scroll tbody'
local ROWS = "document.querySelectorAll('" .. FLEET .. " tr')"
local DIALOG = "dialog.confirm"
local OPEN = "document.querySelector('" .. DIALOG .. "')?.open === true"
local GONE = "document.querySelector('" .. DIALOG .. "') === null"
-- the run of the spec files of alpha.nvim whose name holds "alpha", put into the address as a link does
local ASK = "fetch('/api/testing/fleet', { headers: { Authorization: 'Bearer ' + "
  .. "sessionStorage.getItem('testing-desktop.session') } }).then((r) => r.json()).then((doc) => { "
  .. "const row = doc.repos.find((r) => r.name === 'alpha.nvim'); "
  .. "if (!row) return false; location.hash = 'run=' + row.key + '&file=alpha'; return true; })"
-- the starts of a run the page asked the hub for, so far
local STARTS = "performance.getEntriesByType('resource')"
  .. ".filter((e) => new URL(e.name).pathname === '/api/testing/run/start').length"

return {
  id = "testing-desktop.run-link-refuse",
  feature = "testing-desktop.run-link",
  title = "testing-desktop: a link that asks for a run starts nothing without the click; Do not start and Esc drop it",
  task = "testing-desktop/abnahme-runde-testing-desktop-in-der-echten-app-im-browser",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },
    { expect = "(performance.setResourceTimingBufferSize(100000), true)", note = "keep the record of every request" },

    { expect = ASK, note = "a link asks for a run of the spec files of alpha.nvim with 'alpha'" },
    { wait = OPEN, timeout = 10000, note = "the question" },
    { expect = "location.hash === ''", note = "the run left the address" },
    { expect = "document.activeElement === document.querySelector('" .. DIALOG .. " button:not([value=yes])')" },
    { click = DIALOG .. " button:not([value=yes])", note = "Do not start" },
    { wait = GONE, timeout = 5000 },

    { expect = ASK, note = "the link again" },
    { wait = OPEN, timeout = 10000 },
    { press = "Escape", note = "Esc" },
    { wait = GONE, timeout = 5000 },
    { expect = "location.hash === ''" },
    {
      wait = "new Promise((ok) => setTimeout(() => ok(true), 3000))",
      timeout = 10000,
      note = "a moment for a start that should not come",
    },
    { expect = STARTS .. " === 0", note = "nothing asked the hub to start a run" },

    { expect = ASK, note = "and once more, now answered with the click" },
    { wait = OPEN, timeout = 10000 },
    { click = DIALOG .. " button[value=yes]" },
    { wait = STARTS .. " === 1", timeout = 15000, note = "the click starts the run: the record sees it" },
  },
  manual = {
    "testing-desktop open --run <key> --file <part> opens the default browser, paired, with the question; the address"
      .. " shows no fragment",
    "With a tab of the page already open, a second call opens a new tab with a question of its own",
  },
}
