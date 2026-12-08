-- The hint popup of the form fields of the web variant (task testing-desktop/abnahme-hover-hinweise-an-den-
-- eingabefeldern-der-testing-app, point "Web-Seite"): testing.html opened from disk (.testing.lua, app "web"), with the
-- golden export of the Rust tests as the folder (crates/testing-hub/tests/fixtures/golden-export). The fields show only
-- after the folder is chosen, and a real folder picker cannot be driven, so the sheet stands in for it as the sheet
-- web-variant does: each file of the export opened as a page of its own (file:, whose storage all file: pages share),
-- its text kept, and on testing.html a folder of those texts. Then the search and the filter of the overview, hovered,
-- reached with Tab and tapped, each show the popup with the field's own text, inside the window and not cut off, in a
-- region named "Explanation" (German "Erklärung"); in the dark scheme the hover again, with a shot. The page speaks the
-- browser's language.
--   testing sheets step testing-desktop.form-hints-web --headed

local DIR = "crates/testing-hub/tests/fixtures/golden-export/"
local FILES = {
  "testing-export.json",
  "fleet.json",
  "repos/alpha.nvim-356bf237c7fc.json",
  "repos/beta.nvim-ac6d3a4ece7f.json",
  "repos/gamma.nvim-bed2b5150df9.json",
}
local KEY = "testing-desktop.form-hints-web.sheet:"

-- `showDirectoryPicker` answers a read-only folder of the texts kept under KEY (path -> text).
local PICKER = "(() => { const enc = new TextEncoder(); const files = new Map();"
  .. " for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i);"
  .. " if (k.startsWith('"
  .. KEY
  .. "')) files.set(k.slice("
  .. #KEY
  .. "), enc.encode(localStorage.getItem(k))); }"
  .. " const dir = (prefix, name) => ({ kind: 'directory', name,"
  .. " queryPermission: () => Promise.resolve('granted'), requestPermission: () => Promise.resolve('granted'),"
  .. " async *values() { const seen = new Set(); for (const [path, bytes] of files) {"
  .. " if (!path.startsWith(prefix)) continue; const rest = path.slice(prefix.length); const head = rest.split('/')[0];"
  .. " if (seen.has(head)) continue; seen.add(head);"
  .. " if (rest.includes('/')) { yield dir(prefix + head + '/', head); } else { yield { kind: 'file', name: head,"
  .. " getFile: () => Promise.resolve({ size: bytes.length, lastModified: 1700000000000,"
  .. " arrayBuffer: () => Promise.resolve(bytes.slice().buffer) }) }; } } } });"
  .. " window.showDirectoryPicker = () => Promise.resolve(dir('', 'testing-results'));"
  .. " return files.size === "
  .. #FILES
  .. "; })()"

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

local HIDDEN = "(document.getElementById('hint-tip') ?? { hidden: true }).hidden"
local TAP = "new PointerEvent('click', { pointerType: 'touch', bubbles: true })"
-- no hint there: the heading of the fleet
local QUIET = "#fleet-heading"

-- Away from every hint: the focus off the field, the pointer and a tap on the heading of the fleet.
local function away(steps)
  steps[#steps + 1] = { blur = true }
  steps[#steps + 1] = { hover = QUIET }
  steps[#steps + 1] = { expect = "(document.querySelector('" .. QUIET .. "').dispatchEvent(" .. TAP .. "), true)" }
  steps[#steps + 1] = { wait = HIDDEN, note = "no popup is open" }
end

-- Hover, Tab and tap on one field; `name` names it in the notes.
local function all_three(steps, name, sel)
  away(steps)
  steps[#steps + 1] = { hover = sel }
  steps[#steps + 1] = { wait = shows(sel), timeout = 5000, note = name .. ": hover shows its hint" }
  away(steps)
  steps[#steps + 1] = { focus = sel }
  steps[#steps + 1] = { press = "Shift+Tab" }
  steps[#steps + 1] = { press = "Tab" }
  steps[#steps + 1] = { wait = shows(sel), timeout = 5000, note = name .. ": Tab shows its hint" }
  away(steps)
  steps[#steps + 1] = { expect = "(document.querySelector('" .. sel .. "').dispatchEvent(" .. TAP .. "), true)" }
  steps[#steps + 1] = { wait = shows(sel), timeout = 5000, note = name .. ": a tap shows its hint" }
end

local steps = { { scheme = "light" } }
-- each file of the export as a page of its own: its text kept (Chromium shows a JSON file as text in a pre)
for i = 1, #FILES do
  local path = FILES[i]
  steps[#steps + 1] = { open = DIR .. path, note = path }
  steps[#steps + 1] = {
    expect = "(localStorage.setItem('"
      .. KEY
      .. path
      .. "', (document.querySelector('pre') ?? document.body).textContent), true)",
  }
end
steps[#steps + 1] = { open = "${link}", note = "the single file, built for this run" }
steps[#steps + 1] = { wait = "document.querySelector('.entry button.primary') !== null", timeout = 10000 }
steps[#steps + 1] = { expect = PICKER, note = "the folder of the export stands in for the picker" }
steps[#steps + 1] = { click = ".entry button.primary", note = "choose the folder" }
steps[#steps + 1] = {
  wait = "document.querySelector('main input.search') !== null",
  timeout = 10000,
  note = "the fleet of the export, with its search",
}
all_three(steps, "Overview: search", "main input.search")
steps[#steps + 1] = {
  expect = "['Explanation', 'Erklärung'].includes(document.querySelector('.hint-host').getAttribute('aria-label'))",
  note = "the region of the popup is named",
}
steps[#steps + 1] = { shot = "search-light" }
all_three(steps, "Overview: only red", "label.filter input")
steps[#steps + 1] = { scheme = "dark" }
away(steps)
steps[#steps + 1] = { hover = "main input.search" }
steps[#steps + 1] = { wait = shows("main input.search"), timeout = 5000, note = "Overview: search (dark), hover" }
steps[#steps + 1] = { shot = "search-dark" }

return {
  id = "testing-desktop.form-hints-web",
  feature = "testing-desktop.form-hints",
  title = "testing.html from disk: the search and the filter of the fleet show their hints on hover, Tab and tap",
  task = "testing-desktop/form-hints-blatt-release-feld-web-seite-und-handy-seite",
  engine = "browser",
  app = "web",
  sizes = { { cols = 1100, rows = 800 } },
  steps = steps,
  judge = {
    "The popup in the shots is readable, light and dark: enough contrast, the whole text, not cut at an edge",
    "The popup stands next to the search field and covers no other field",
  },
}
