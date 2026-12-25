-- The hint popup of the form fields in the real page (task testing-desktop/abnahme-hover-hinweise-an-den-
-- eingabefeldern-der-testing-app). ui/src/formHints.test.ts checks that every field carries `data-hint`; this sheet
-- checks that the popup of appkit-ui/tooltip really shows it, on the hub of the run with two repositories and a real
-- run each (.testing.lua, app "hub-fixture"). The fields: the search and the filter of the overview, the file field
-- of a run, the search and the period of the history, the note of a stepped run and the answer to the question of a
-- sheet. In the light scheme hovering each, reaching it with Tab (Shift+Tab, Tab: the popup shows for a field only
-- when the keyboard moved the focus there) and tapping it (a click whose pointerType is touch) shows the popup with
-- the field's own text, inside the window and not cut off, in a region named "Explanation" (German "Erklärung"); in the
-- dark scheme the hover again, with a shot of each popup for the judgement of its looks. The page speaks the browser's
-- language, and so does the sheet: the language of the machine's Chrome is the one checked.
--   testing sheets step testing-desktop.form-hints --headed

-- The popup shows the hint of the element around `sel` that carries it, whole and inside the window.
local function shows(sel)
  return "(() => { const f = document.querySelector('"
    .. sel
    .. "'); const h = f && f.closest('[data-hint]');"
    .. " const t = document.getElementById('hint-tip'); if (!h || !t || t.hidden) return false;"
    .. " const r = t.getBoundingClientRect();"
    .. " return t.textContent.includes(h.dataset.hint) && r.width > 0 && r.left >= 0 && r.top >= 0"
    .. " && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1"
    .. " && t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1; })()"
end

local HIDDEN = "document.getElementById('hint-tip').hidden"
local TAP = "new PointerEvent('click', { pointerType: 'touch', bubbles: true })"

-- Away from every hint: the focus off the field, the pointer on the name of the app in the bar (it has none), and a
-- tap there too: a popup a tap opened goes with a tap somewhere else, not with the mouse.
local function away(steps)
  steps[#steps + 1] = { blur = true }
  steps[#steps + 1] = { hover = "header .brand" }
  steps[#steps + 1] = { expect = "(document.querySelector('header .brand').dispatchEvent(" .. TAP .. "), true)" }
  steps[#steps + 1] = { wait = HIDDEN, note = "no popup is open" }
end

-- Hover, Tab and tap on one field; `name` names it in the notes.
local function all_three(steps, name, sel)
  away(steps)
  steps[#steps + 1] = { hover = sel }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": hover shows its hint" }
  away(steps)
  steps[#steps + 1] = { focus = sel }
  steps[#steps + 1] = { press = "Shift+Tab" }
  steps[#steps + 1] = { press = "Tab" }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": Tab shows its hint" }
  away(steps)
  steps[#steps + 1] = { expect = "(document.querySelector('" .. sel .. "').dispatchEvent(" .. TAP .. "), true)" }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": a tap shows its hint" }
end

-- Hover only, and a picture of the popup.
local function looks(steps, name, sel, shot)
  away(steps)
  steps[#steps + 1] = { hover = sel }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": hover shows its hint" }
  steps[#steps + 1] = { shot = shot }
end

-- Click the button whose text is one of `texts` (a JavaScript array, one text per language; in `scope`): the page has
-- no other handle for it.
local function press_named(steps, scope, texts, note)
  local find = "[...document.querySelectorAll('"
    .. scope
    .. " button')].find((b) => "
    .. texts
    .. ".includes(b.textContent.trim()))"
  steps[#steps + 1] = { wait = find .. " !== undefined", timeout = 30000, note = note }
  steps[#steps + 1] = { expect = "(" .. find .. ".click(), true)" }
end

-- One pass over the forms: `check` is all_three or looks.
local function pass(steps, check, tag)
  steps[#steps + 1] = { wait = "document.querySelector('main input.search') !== null", timeout = 20000 }
  check(steps, "Overview: search", "main input.search", tag .. "-overview-search")
  check(steps, "Overview: only red", "label.filter input", tag .. "-overview-filter")

  press_named(steps, "main", "['alpha.nvim']", "the overview lists alpha.nvim")
  steps[#steps + 1] = { wait = "document.querySelector('form.run-file label input') !== null", timeout = 20000 }
  -- "Ran on" comes in later and stands above the form: the field would move away from under the pointer
  steps[#steps + 1] =
    { wait = "document.querySelector('main .box tbody tr') !== null", timeout = 30000, note = "the machines are read" }
  check(steps, "Run: one file", "form.run-file label input", tag .. "-run-file")
  steps[#steps + 1] = { wait = "document.querySelector('.runs-head input.search') !== null", timeout = 20000 }
  check(steps, "History: search", ".runs-head input.search", tag .. "-history-search")
  check(steps, "History: period", ".runs-head label select", tag .. "-history-period")

  press_named(steps, "main", "['Step through ask', 'ask durchsteppen']", "the sheets of alpha.nvim are read")
  steps[#steps + 1] = {
    wait = "document.querySelector('form.note input') !== null && !document.querySelector('form.note input').disabled",
    timeout = 60000,
    note = "the stepped run is there",
  }
  check(steps, "Step: note", "form.note label input", tag .. "-step-note")
  -- the only step of the sheet is its question: the run stops at it as soon as it opens
  steps[#steps + 1] = { wait = "document.querySelector('.question label input') !== null", timeout = 30000 }
  check(steps, "Step: answer", ".question label input", tag .. "-step-answer")
  steps[#steps + 1] = { click = ".question .controls button:first-child", note = "answer yes" }
  steps[#steps + 1] = { wait = "document.querySelector('.question') === null", timeout = 30000 }
  steps[#steps + 1] = { click = "button.back", note = "back to alpha.nvim" }
  steps[#steps + 1] = { wait = "document.querySelector('form.run-file') !== null", timeout = 10000 }
  steps[#steps + 1] = { click = "button.back", note = "back to the overview" }
end

local steps = {
  { scheme = "light" },
  { open = "${link}", note = "the pairing link the hub printed" },
  { wait = "document.querySelector('main') !== null", timeout = 20000, note = "paired" },
}
pass(steps, all_three, "light")
steps[#steps + 1] = {
  expect = "['Explanation', 'Erklärung'].includes(document.querySelector('.hint-host').getAttribute('aria-label'))",
  note = "the region of the popup is named",
}
steps[#steps + 1] = { scheme = "dark" }
pass(steps, looks, "dark")

return {
  id = "testing-desktop.form-hints",
  feature = "testing-desktop.form-hints",
  title = "testing-desktop: the fields show their hints on hover, Tab and tap",
  task = "testing-desktop/abnahme-hover-hinweise-an-den-eingabefeldern-der-testing-app",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1280, rows = 800 } },
  steps = steps,
  judge = {
    "Each popup in the shots (dark) is readable: enough contrast, the whole text, not cut at an edge",
    "Each popup stands next to its field and covers no other field",
  },
}
