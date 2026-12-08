-- The hint popup of the field "I looked" of the release assistant (task testing-desktop/abnahme-hover-hinweise-an-den-
-- eingabefeldern-der-testing-app, point "Release-Feld"). The field is there only in the third stage, the review aid,
-- with real commits: the app "hub-release" (.testing.lua, tools/sheet-hub.mjs release) is the real hub whose engine
-- answers `testing ci release` with the stand-in of the Rust tests (two repositories, their commits, a review aid), as
-- the sheet release-assistant uses it. The sheet goes to the review aid and there checks, as the sheet form-hints does
-- for the other fields of the hub: hovering, reaching with Tab and tapping the field each show the popup with the
-- field's own text, inside the window and not cut off, in a region named "Explanation" (German "Erklärung"); in the
-- dark scheme the hover again, with a shot. The page speaks the browser's language.
--   testing sheets step testing-desktop.form-hints-release --headed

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
local FIELD = "label.looked input"

local function stage(n)
  return (
    "[...document.querySelectorAll('ol.stages li')].findIndex((li) => li.getAttribute('aria-current') === 'step')"
    .. " === %d"
  ):format(n)
end

-- Away from every hint: the focus off the field, the pointer on the name of the app in the bar (it has none), and a
-- tap there too: a popup a tap opened goes with a tap somewhere else, not with the mouse.
local function away(steps)
  steps[#steps + 1] = { blur = true }
  steps[#steps + 1] = { hover = "header .brand" }
  steps[#steps + 1] = { expect = "(document.querySelector('header .brand').dispatchEvent(" .. TAP .. "), true)" }
  steps[#steps + 1] = { wait = HIDDEN, note = "no popup is open" }
end

local steps = {
  { scheme = "light" },
  { open = "${link}", note = "the pairing link the hub printed" },
  {
    wait = "document.querySelector('button.mb-trigger[data-for=\"view\"]') !== null",
    timeout = 30000,
    note = "paired, and the page is ready: the bar has its menus",
  },
  { click = 'button.mb-trigger[data-for="view"]', note = "the menu View" },
  { wait = "document.querySelector('.mb-popup') !== null", timeout = 10000 },
  -- the stepped run and the release sit in the submenu Runs and release (src/lib/viewTabMenu.ts); the release is the
  -- last view of the tab
  {
    expect = "(document.querySelector('.mb-popup button.mb-parent')?.click(), true)",
    note = "the submenu Runs and release",
  },
  { wait = "document.querySelectorAll('.mb-popup [role=menuitemradio]').length >= 3", timeout = 10000 },
  {
    expect = "([...document.querySelectorAll('.mb-popup [role=menuitemradio]')].at(-1).click(), true)",
    note = "Release a commit for the runner…",
  },
  { wait = "document.getElementById('release-heading') !== null", timeout = 10000, note = "the assistant" },
  { wait = "document.querySelectorAll('ul.choices button.choice').length === 2", timeout = 30000 },
  {
    expect = "([...document.querySelectorAll('ul.choices button.choice')]"
      .. ".find((b) => b.querySelector('.name').textContent.trim() === 'fixture-owner/alpha.nvim').click(), true)",
    note = "the repository fixture-owner/alpha.nvim",
  },
  { wait = stage(1), timeout = 30000 },
  { wait = "document.querySelectorAll('ul.choices button.choice').length === 2", timeout = 30000 },
  {
    expect = "([...document.querySelectorAll('ul.choices button.choice')]"
      .. ".find((b) => b.querySelector('.mono').textContent.trim() === '222222222222').click(), true)",
    note = "the newest commit",
  },
  { wait = stage(2), timeout = 30000, note = "the review aid" },
  { wait = "document.querySelector('" .. FIELD .. "') !== null", timeout = 30000, note = "the field I looked" },
}

away(steps)
steps[#steps + 1] = { hover = FIELD }
steps[#steps + 1] = { wait = shows(FIELD), timeout = 5000, note = "I looked: hover shows its hint" }
steps[#steps + 1] = {
  expect = "['Explanation', 'Erklärung'].includes(document.querySelector('.hint-host').getAttribute('aria-label'))",
  note = "the region of the popup is named",
}
away(steps)
steps[#steps + 1] = { focus = FIELD }
steps[#steps + 1] = { press = "Shift+Tab" }
steps[#steps + 1] = { press = "Tab" }
steps[#steps + 1] = { wait = shows(FIELD), timeout = 5000, note = "I looked: Tab shows its hint" }
away(steps)
-- a tap on the box also ticks it; the popup is what counts here
steps[#steps + 1] = { expect = "(document.querySelector('" .. FIELD .. "').dispatchEvent(" .. TAP .. "), true)" }
steps[#steps + 1] = { wait = shows(FIELD), timeout = 5000, note = "I looked: a tap shows its hint" }
steps[#steps + 1] = { shot = "looked-light" }
steps[#steps + 1] = { scheme = "dark" }
away(steps)
steps[#steps + 1] = { hover = FIELD }
steps[#steps + 1] = { wait = shows(FIELD), timeout = 5000, note = "I looked (dark): hover shows its hint" }
steps[#steps + 1] = { shot = "looked-dark" }

return {
  id = "testing-desktop.form-hints-release",
  feature = "testing-desktop.form-hints",
  title = "testing-desktop: the field I looked of the release assistant shows its hint on hover, Tab and tap",
  task = "testing-desktop/form-hints-blatt-release-feld-web-seite-und-handy-seite",
  engine = "browser",
  app = "hub-release",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = steps,
  judge = {
    "The popup in the shots is readable, light and dark: enough contrast, the whole text, not cut at an edge",
    "The popup stands next to the field I looked and covers neither the list of files nor the buttons",
  },
}
