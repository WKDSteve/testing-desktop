-- A sheet stepped through like a debugger on the real hub (.testing.lua, app "hub-fixture": the debug binary and the
-- real engine; alpha.nvim has the rpc sheet walk, tools/sheet-hub.mjs: set a value, look at it, set it again, a
-- question, look again). From the page of alpha.nvim: next, a breakpoint on the last step, until here on the third,
-- continue into the question, the answer, on to the breakpoint, continue to the end. ui/e2e/step.spec.ts covers the
-- page with the hub of the tests; this sheet goes through the hub the person starts, with a real stepped run of
-- testing.nvim, and leaves shots, light and dark.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language.
--   testing sheets step testing-desktop.sheet-step --headed

local FLEET = 'section[aria-labelledby="fleet-heading"] > .scroll tbody'
local STEPS = "[...document.querySelectorAll('ol.steps > li')]"
-- the buttons of the run, by their place: next, continue, until here, breakpoint, abort
local BAR = "div.controls[role=toolbar] button"
local NEXT, CONTINUE, UNTIL = BAR .. ":nth-child(1)", BAR .. ":nth-child(2)", BAR .. ":nth-child(3)"

-- The run is paused before step `n`: it is the current one and the way on is open.
local function paused_before(n)
  return STEPS
    .. ".findIndex((li) => li.getAttribute('aria-current') === 'step') === "
    .. (n - 1)
    .. " && document.querySelector('"
    .. NEXT
    .. "').getAttribute('aria-disabled') === 'false'"
end

-- Step `n` passed (its row has the class of its state).
local function passed(n)
  return STEPS .. "[" .. (n - 1) .. "].classList.contains('pass')"
end

local QUESTION = "document.querySelector('.question')?.matches(':popover-open')"
-- the sheet walk in the list of alpha.nvim's sheets
local WALK = "[...document.querySelectorAll('ul.sheets li')]"
  .. ".find((li) => li.querySelector('.mono').textContent.trim() === 'walk')"

return {
  id = "testing-desktop.sheet-step",
  feature = "testing-desktop.sheet-step",
  title = "testing-desktop: a sheet is stepped through: next, a breakpoint, until here, the question, continue",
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
    { wait = WALK .. " !== undefined", timeout = 60000, note = "its sheets are read" },
    { expect = "(" .. WALK .. ".querySelector('button').click(), true)", note = "step through walk" },
    { wait = paused_before(1), timeout = 60000, note = "the run starts paused before the first step" },
    { expect = STEPS .. ".length === 5", note = "the five steps of the sheet" },
    { shot = "paused-light" },
    { scheme = "dark" },
    { shot = "paused-dark" },
    { scheme = "light" },

    -- next: one step
    { click = NEXT, note = "next" },
    { wait = paused_before(2), timeout = 30000 },
    { expect = passed(1), note = "the first step passed" },

    -- a breakpoint on the last step, from its dot
    { click = "ol.steps > li:nth-child(5) button.dot", note = "a breakpoint on step 5" },
    {
      wait = "document.querySelector('ol.steps > li:nth-child(5) button.dot').getAttribute('aria-pressed') === 'true'",
      timeout = 10000,
    },

    -- until here: step 3 chosen, the run goes on to just before it
    { click = "ol.steps > li:nth-child(3) button.row", note = "step 3 chosen" },
    { wait = "document.querySelector('" .. UNTIL .. "').getAttribute('aria-disabled') === 'false'", timeout = 5000 },
    { click = UNTIL, note = "until here" },
    { wait = paused_before(3), timeout = 30000 },
    { expect = passed(2), note = "step 2 passed on the way" },

    -- continue: step 3, then the question of step 4 stops the run until it is answered
    { click = CONTINUE, note = "continue" },
    { wait = QUESTION, timeout = 30000, note = "the question of the sheet" },
    { expect = passed(3) },
    { shot = "question-light" },
    { scheme = "dark" },
    { shot = "question-dark" },
    { scheme = "light" },
    {
      ask = "Is it plain that the run waits for an answer, and what the question is?",
    },
    { click = ".question .controls button:first-child", note = "yes" },

    -- on to the breakpoint: paused before step 5
    { wait = paused_before(5), timeout = 30000, note = "the breakpoint holds the run" },
    { expect = "!(" .. QUESTION .. ")", note = "the question is gone" },
    { expect = passed(4), note = "the answered question passed" },
    { shot = "breakpoint" },

    -- continue to the end: every step passed, nothing more to step
    { click = CONTINUE, note = "continue" },
    {
      wait = "document.querySelector('"
        .. NEXT
        .. "').getAttribute('aria-disabled') === 'true' && "
        .. STEPS
        .. ".every((li) => li.classList.contains('pass'))",
      timeout = 30000,
      note = "the run ended, all five passed",
    },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
    { shot = "finished-light" },
    { scheme = "dark" },
    { shot = "finished-dark" },
  },
  judge = {
    "Paused, the current step and the way on are plain; the breakpoint shows on its step, light and dark",
    "The question stands over the run until it is answered; at the end every step shows that it passed",
  },
}
