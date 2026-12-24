-- A run another app asks for with a link (`testing-desktop open --run <key> [--file <file>]`, from hub-desktop), on
-- the real hub (.testing.lua, app "hub-fixture": the debug binary and the real engine, alpha.nvim red). The page asks
-- before anything runs: the question names the repository and the file, "Do not start" has the focus, and only "Start
-- the run" starts it. The key of a repository is made from its folder, so the sheet asks the hub for the key of
-- alpha.nvim and puts the run into the address of the open tab, as a second link does (ui/e2e/runlink.spec.ts covers
-- the link with the pairing code, a key the fleet does not know and Esc).
--   testing sheets step testing-desktop.run-link --headed

local FLEET = 'section[aria-labelledby="fleet-heading"] > .scroll tbody'
local ROWS = "document.querySelectorAll('" .. FLEET .. " tr')"
local DIALOG = "dialog.confirm"
-- the run of the spec files of alpha.nvim whose name holds "alpha", put into the address as a link does
local ASK = "fetch('/api/testing/fleet', { headers: { Authorization: 'Bearer ' + "
  .. "sessionStorage.getItem('testing-desktop.session') } }).then((r) => r.json()).then((doc) => { "
  .. "const row = doc.repos.find((r) => r.name === 'alpha.nvim'); "
  .. "if (!row) return false; location.hash = 'run=' + row.key + '&file=alpha'; return true; })"

return {
  id = "testing-desktop.run-link",
  feature = "testing-desktop.run-link",
  title = "testing-desktop: a link asks for a run, the page names it, and only the click starts it",
  task = "testing-desktop/deep-link-lauf-eines-repos-aus-dem-hub-oeffnen-und-nach",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },

    { expect = ASK, note = "a link asks for a run of the spec files of alpha.nvim with 'alpha'" },
    { wait = "document.querySelector('" .. DIALOG .. "')?.open === true", timeout = 10000, note = "the question" },
    {
      expect = "document.querySelector('" .. DIALOG .. "').textContent.includes('alpha.nvim')",
      note = "it names the repository",
    },
    {
      expect = "document.querySelector('" .. DIALOG .. "').textContent.includes('alpha')",
      note = "and the file",
    },
    { expect = "location.hash === ''", note = "the run left the address" },
    {
      expect = "document.activeElement === document.querySelector('" .. DIALOG .. " button:not([value=yes])')",
      note = "the safe answer has the focus",
    },
    {
      expect = "!document.querySelector('[role=status]')?.textContent.includes('alpha')",
      note = "nothing ran yet",
    },
    { shot = "question-light" },
    { scheme = "dark" },
    { shot = "question-dark" },
    { scheme = "light" },
    {
      ask = "Does the question say plainly which repository and which files would run, and that nothing runs before "
        .. "the click?",
    },

    { click = DIALOG .. " button[value=yes]", note = "the person starts the run" },
    { wait = "document.querySelector('" .. DIALOG .. "') === null", timeout = 5000, note = "the question is gone" },
    {
      wait = "document.getElementById('detail-heading')?.textContent.trim() === 'alpha.nvim'",
      timeout = 10000,
      note = "the repository is open",
    },
    {
      -- what testing.nvim wrote shows under the run once it ended (a label, then the text)
      wait = "[...document.querySelectorAll('p.label + pre')].some((p) => p.textContent.includes('alpha_spec'))",
      timeout = 60000,
      note = "the run of the spec files ended with its verdict",
    },
    { shot = "after-the-run" },
  },
  judge = {
    "The question names alpha.nvim and the spec files with 'alpha', has two buttons, and the safe one is focused",
    "After the click the page of alpha.nvim shows the run of those spec files with its verdict",
  },
}
