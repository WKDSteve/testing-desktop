-- The hint popup of the form fields of testing mobil (task testing-desktop/abnahme-hover-hinweise-an-den-
-- eingabefeldern-der-testing-app, point "Handy-Seite"). The page runs only inside its Tauri shell
-- (ui/src/main.mobile.ts), so the app "phone-fixture" (.testing.lua, tools/sheet-phone.mjs) serves the built page with
-- a stand-in for the shell put in before it; the sheet picks the state of the stand-in through localStorage and opens
-- the page again. Nobody paired: the pairing link and the name of the phone. Paired over the tailnet with a UnifiedPush
-- distributor: the switch of the notices in the settings. A phone has no pointer to hover with, so each field is
-- tapped (a click whose pointerType is touch): the popup shows the field's own text, inside the window and not cut
-- off, in a region named "Explanation" (German "Erklärung"). The page speaks the browser's language. The real phone
-- (its WebView, the notch, the keyboard over the field) stays the hand run of the abnahme.
--   testing sheets step testing-desktop.form-hints-phone --headed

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
local KEY = "sheet-phone:state"
local REGION = "['Explanation', 'Erklärung'].includes(document.querySelector('.hint-host').getAttribute('aria-label'))"

local function tap_on(sel)
  return "(document.querySelector('" .. sel .. "').dispatchEvent(" .. TAP .. "), true)"
end

-- A tap on `quiet` (an element without a hint) closes the popup a tap opened, then the tap on the field opens its own.
local function tap(steps, name, sel, quiet)
  steps[#steps + 1] = { blur = true }
  steps[#steps + 1] = { expect = tap_on(quiet) }
  steps[#steps + 1] = { wait = HIDDEN, note = "no popup is open" }
  steps[#steps + 1] = { expect = tap_on(sel) }
  steps[#steps + 1] = { wait = shows(sel), timeout = 5000, note = name .. ": a tap shows its hint" }
end

local PAIRED = '{"state":{"paired":true,"way":"tailnet","hub":"fixture","name":"sheet phone"},'
  .. '"push":{"distributor":true,"notices":true,"subscribed":false}}'

local LINK = "section.pair label input[type=url]"
local NAME = "section.pair label input[type=text]"
local PUSH = "section.settings label.switch input"

local steps = {
  { scheme = "light" },
  { open = "${link}", note = "the page of the phone, the stand-in of the shell before it" },
  { expect = "(localStorage.removeItem('" .. KEY .. "'), true)", note = "nobody paired" },
  { open = "${link}" },
  { wait = "document.querySelector('" .. LINK .. "') !== null", timeout = 20000, note = "the pairing page" },
  { click = "details:has(form) > summary", note = "the row that opens the form" },
  { wait = "document.querySelector('" .. LINK .. "').checkVisibility()", timeout = 5000, note = "the pairing form" },
}
tap(steps, "Pairing: the link", LINK, "#pair-h")
steps[#steps + 1] = { expect = REGION, note = "the region of the popup is named" }
steps[#steps + 1] = { shot = "pair-link-light" }
tap(steps, "Pairing: the name of the phone", NAME, "#pair-h")
steps[#steps + 1] = { shot = "pair-name-light" }

steps[#steps + 1] = {
  expect = "(localStorage.setItem('" .. KEY .. "', '" .. PAIRED .. "'), true)",
  note = "paired over the tailnet, a UnifiedPush distributor on the phone",
}
steps[#steps + 1] = { open = "${link}" }
steps[#steps + 1] = {
  wait = "document.querySelector('header.bar button.icon:last-child') !== null",
  timeout = 20000,
  note = "the paired page: its bar",
}
steps[#steps + 1] = { click = "header.bar button.icon:last-child", note = "the settings" }
steps[#steps + 1] = { click = "[data-page=notices]", note = "their page of the notices" }
steps[#steps + 1] = { wait = "document.querySelector('" .. PUSH .. "') !== null", timeout = 10000 }
tap(steps, "Settings: notices", PUSH, "header.bar h1")
steps[#steps + 1] = { expect = REGION, note = "the region of the popup is named" }
steps[#steps + 1] = { shot = "push-light" }
steps[#steps + 1] = { scheme = "dark" }
tap(steps, "Settings: notices (dark)", PUSH, "header.bar h1")
steps[#steps + 1] = { shot = "push-dark" }
steps[#steps + 1] = { expect = "(localStorage.removeItem('" .. KEY .. "'), true)", note = "the stand-in as it was" }

return {
  id = "testing-desktop.form-hints-phone",
  feature = "testing-desktop.form-hints",
  title = "testing mobil: the pairing link, the name of the phone and the switch of notices show their hints on a tap",
  task = "testing-desktop/form-hints-blatt-release-feld-web-seite-und-handy-seite",
  engine = "browser",
  app = "phone-fixture",
  sizes = { { cols = 390, rows = 844 } },
  steps = steps,
  judge = {
    "Each popup in the shots is readable on the narrow window: enough contrast, the whole text, not cut at an edge",
    "Each popup stands next to its field and covers no other field",
  },
}
