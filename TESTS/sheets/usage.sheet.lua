-- The functions that ran and that no spec names, on the page of a repository of the real hub (.testing.lua, app
-- "hub-usage": the golden document of the pinned engine in place of its `call usage`, tools/sheet-hub.mjs). Every
-- number stands at its machine and its time, the wider list is a tick away, and a row becomes a task.
-- Without counts and with an older engine there is no such section: ui/e2e/usage.spec.ts. The sheet leaves shots, light
-- and dark, and a question for what only a person judges. The steps find what they need by its place and its role, not
-- its words: the page speaks the browser's language.
--   testing sheets step testing-desktop.usage --headed

local BOX = 'div.box[role="region"]:has(button.task)'
local ROWS = "document.querySelectorAll('" .. BOX .. " tbody tr')"
local NAMES = "[..." .. ROWS .. "].map((r) => r.querySelector('th .mono').textContent.trim()).join(' ')"

return {
  id = "testing-desktop.usage",
  feature = "testing-desktop.repository",
  title = "testing-desktop: a repository shows what ran and no spec names, each number at its machine",
  task = "testing-desktop/abschnitt-oft-benutzt-kein-spec-nennt-sie-auf-der-seite",
  engine = "browser",
  app = "hub-usage",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 900 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    {
      wait = "document.querySelector('section[aria-labelledby=\"fleet-heading\"] tbody th button.link') !== null",
      timeout = 30000,
      note = "paired: the one repository",
    },
    { click = 'section[aria-labelledby="fleet-heading"] tbody th button.link', note = "alpha.nvim" },
    { wait = ROWS .. ".length === 2", timeout = 60000, note = "the two functions no spec names" },
    { expect = NAMES .. " === 'M.mul M.idle'", note = "in the order of the engine" },
    {
      expect = "document.querySelectorAll('" .. BOX .. " thead th').length === 4",
      note = "two machines, each with its time",
    },
    { shot = "usage-light" },
    { click = "label:has(+ " .. BOX .. ") input", note = "also those a spec names without loading their module" },
    {
      wait = NAMES .. " === 'M.sub M.mul M.helped M.idle'",
      timeout = 5000,
      note = "two more, the order is the engine's",
    },
    { shot = "usage-strict" },
    -- the page writes the intent to the clipboard: taken in the page here, never the clipboard of the machine
    {
      expect = "(window.__copied = [], Object.defineProperty(navigator.clipboard, 'writeText',"
        .. " { value: (text) => { window.__copied.push(text); return Promise.resolve(); } }), true)",
      note = "what is copied stays in the page",
    },
    { click = BOX .. " tbody tr:nth-child(2) button.task", note = "a task from M.mul" },
    { wait = "window.__copied.length === 1", timeout = 30000, note = "one intent" },
    { expect = "window.__copied[0].includes('M.mul')", note = "made of the finding of that function" },
    {
      wait = ROWS .. "[1].querySelector('.said').textContent.trim() !== ''",
      timeout = 30000,
      note = "the row says what came of it (no tasks-desktop is installed here)",
    },
    {
      expect = ROWS .. "[0].querySelector('.where.mono').getBoundingClientRect().height < 24",
      note = "the sentence leaves the functions their width: the path stays on one line",
    },
    { scheme = "dark" },
    { shot = "usage-dark" },
    { scheme = "light" },
    { ask = "Is it clear for each number on which machine and in which time it was counted?" },
  },
  judge = {
    "A function that did not run in the time reads apart from one its machine did not watch",
    "The names without a function and the files that could not be read are said below the table",
  },
}
