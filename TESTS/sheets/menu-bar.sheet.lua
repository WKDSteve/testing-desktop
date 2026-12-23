-- The menu bar on the real hub (.testing.lua, app "hub-fixture": the debug binary and the real engine on two
-- repositories; tools/sheet-hub.mjs), after the pattern of tasks-desktop: the tab View holds the views only (the
-- overview, and the stepped run and the release in a submenu) and carries the dot of the view shown; the tab Options
-- holds the switch of the display, the start with the login and reading again. ui/e2e/menu.spec.ts covers the keys,
-- the pointer and a narrow window on the hub of the tests; this sheet goes through the hub the person starts and leaves
-- shots of the open menus, light and dark, for the judgement of their looks.
-- The steps find what they need by its place and its role, not its words: the page speaks the browser's language.
--   testing sheets step testing-desktop.menu-bar --headed

local ROWS = "document.querySelectorAll('section[aria-labelledby=\"fleet-heading\"] > .scroll tbody tr')"
local TABS = "[role=menubar] > * > [role=menuitem]"
local VIEW = "[role=menubar] > :nth-child(1) > [role=menuitem]"
local OPTIONS = "[role=menubar] > :nth-child(2) > [role=menuitem]"
local OPEN = "document.querySelector('.mb-popup[role=menu]')"
local SUB = ".mb-popup [role=menuitem][aria-haspopup=menu]"
local FLY = "document.querySelector('.mb-subpopup[role=menu]')"

-- The open list lies whole in the window.
local function whole(js)
  return "(() => { const m = "
    .. js
    .. "; if (!m) return false; const r = m.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0"
    .. " && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; })()"
end

return {
  id = "testing-desktop.menu-bar",
  feature = "testing-desktop.menu-bar",
  title = "testing-desktop: the menu bar holds the views in View (a submenu for the runs) and the rest in Options",
  task = "testing-desktop/menueleiste-umbauen-nach-dem-muster-von-tasks-desktop",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },
    { expect = "document.querySelectorAll('" .. TABS .. "').length === 3", note = "three tabs: View, Options, Help" },
    {
      expect = "document.querySelector('" .. VIEW .. " .mb-current') !== null",
      note = "View carries the dot: the overview is shown",
    },

    -- View: the overview in a section, the runs in a submenu, nothing but views
    { click = VIEW, note = "open View" },
    { wait = whole(OPEN), note = "the list of View, whole in the window" },
    {
      expect = OPEN .. ".querySelectorAll('[role=menuitemcheckbox]').length === 0",
      note = "no switch beside the views",
    },
    {
      expect = OPEN .. ".querySelectorAll('[role=menuitemradio]').length === 2",
      note = "two views in the list itself: the overview and the machines",
    },
    { hover = SUB, note = "the pointer on the submenu of the runs" },
    { wait = whole(FLY), timeout = 5000, note = "the submenu opens beside, whole in the window" },
    {
      expect = FLY .. ".querySelectorAll('[role=menuitemradio]').length === 2",
      note = "the stepped run and the release",
    },
    { shot = "view-light" },
    { scheme = "dark" },
    { shot = "view-dark" },
    { scheme = "light" },
    { press = "Escape" },
    { press = "Escape" },

    -- Options: the display, the behavior and the page, each in its section
    { click = OPTIONS, note = "open Options" },
    { wait = whole(OPEN), note = "the list of Options, whole in the window" },
    {
      expect = OPEN .. ".querySelectorAll('[role=menuitemcheckbox]').length >= 1",
      note = "the switch Only red (and the start with the login where the hub has one)",
    },
    { shot = "options-light" },
    { scheme = "dark" },
    { shot = "options-dark" },
    { scheme = "light" },
    { press = "Escape" },
    { expect = OPEN .. " === null", note = "the menu is closed" },
  },
  judge = {
    "The tab View shows its dot and holds the overview and a submenu with the stepped run and the release, light "
      .. "and dark",
    "The tab Options groups its entries under headings (Appearance, Behavior, Page) and reads well, light and dark",
  },
}
