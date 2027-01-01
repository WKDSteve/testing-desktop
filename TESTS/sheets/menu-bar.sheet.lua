-- The frame of the page on the real hub (.testing.lua, app "hub-fixture": the debug binary and the real engine on two
-- repositories; tools/sheet-hub.mjs): the views are tabs, the menus hold actions only, the options are a float over the
-- page, and what lasts is in the status bar. ui/e2e/menu.spec.ts covers the keys, the three forms of the frame and axe on
-- the hub of the tests; this sheet goes through the hub the person starts and leaves shots, light and dark, for the
-- judgement of their looks.
-- The steps find what they need by its place and its role, not its words: the page speaks the browser's language.
--   testing sheets step testing-desktop.menu-bar --headed

local ROWS = "document.querySelectorAll('section[aria-labelledby=\"fleet-heading\"] > .scroll tbody tr')"
local MENUS = "[role=menubar] > * > [role=menuitem]"
local ACTIONS = "[role=menubar] > :nth-child(1) > [role=menuitem]"
local OPEN = "document.querySelector('.mb-popup[role=menu]')"
local TABS = "[data-surface=tabs] [role=tab]"
local FLOAT = "document.querySelector('dialog[open]:has([role=tablist])')"

-- The element lies whole in the window.
local function whole(js)
  return "(() => { const m = "
    .. js
    .. "; if (!m) return false; const r = m.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0"
    .. " && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; })()"
end

-- The tab of this place is the open one.
local function tab_open(n)
  return "[...document.querySelectorAll('" .. TABS .. "')].findIndex((t) => t.ariaSelected === 'true') === " .. (n - 1)
end

return {
  id = "testing-desktop.menu-bar",
  feature = "testing-desktop.menu-bar",
  title = "testing-desktop: the views are tabs, the menus hold actions, the options are a float, the status bar what lasts",
  task = "testing-desktop/testing-desktop-im-geruest-shell-reiter-und-optionsfloat",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1280, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },
    { expect = "document.querySelectorAll('" .. MENUS .. "').length === 2", note = "two menus: Actions, Help" },
    { expect = "document.querySelectorAll('" .. TABS .. "').length === 4", note = "four views as tabs" },
    { expect = tab_open(1), note = "the overview is shown" },
    {
      wait = "document.querySelector('[data-status=hub] .ok') !== null"
        .. " && document.querySelector('[data-status=engine] button') !== null",
      timeout = 30000,
      note = "the status bar: connected, and the engine that answers",
    },
    { shot = "frame-light" },
    { scheme = "dark" },
    { shot = "frame-dark" },
    { scheme = "light" },

    -- the views
    { click = TABS .. '[href="#view=machines"]', note = "the tab Machines" },
    { wait = tab_open(2), timeout = 5000 },
    { shot = "machines" },
    { click = TABS .. '[href="#"]', note = "back to the overview" },
    { wait = ROWS .. ".length === 2", timeout = 5000 },

    -- the menu holds no view and no switch
    { click = ACTIONS, note = "open Actions" },
    { wait = whole(OPEN), note = "the list of Actions, whole in the window" },
    {
      expect = OPEN .. ".querySelectorAll('[role=menuitemradio], [role=menuitemcheckbox]').length === 0",
      note = "actions only",
    },
    { shot = "actions-light" },
    { press = "Escape" },
    { expect = OPEN .. " === null", note = "the menu is closed" },

    -- the options, from the menu: one area has no rail
    { expect = "document.querySelector('[data-rail]') === null", note = "no rail" },
    { click = ACTIONS, note = "open Actions" },
    { click = { role = "menuitem", name = "Options…" }, note = "the options" },
    { wait = whole(FLOAT), timeout = 10000, note = "the float, whole in the window" },
    { expect = FLOAT .. ".querySelectorAll('input[type=checkbox]').length >= 1", note = "the switch Only red" },
    { shot = "options-light" },
    { scheme = "dark" },
    { shot = "options-dark" },
    { scheme = "light" },
    { press = "Escape" },
    { wait = FLOAT .. " === null", timeout = 5000, note = "the options are closed" },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
  },
  judge = {
    "The open tab stands out from the others, and the status bar is readable, light and dark",
    "The options read well beside the page and leave it in sight, light and dark",
  },
}
