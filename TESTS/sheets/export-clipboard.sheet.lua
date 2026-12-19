-- The submenu Export of the tab View copies the view shown onto the real clipboard of the machine (.testing.lua, app
-- "hub-fixture": the debug binary and the real engine on two repositories, alpha.nvim red; tools/sheet-hub.mjs): the
-- overview as CSV, a repository's page as JSON, and what another program pastes is that text. ui/e2e/export.spec.ts and
-- ui/e2e-web/page.spec.ts take writeText in the page (a test may not read the clipboard); this sheet reads the
-- machine's, as testing.nvim's step clipboard does (docs/SHEETS.md there, "The real clipboard"). The engine keeps what
-- the clipboard held and puts it back; on CI the sheet is a reported skip.
-- The steps find what they need by its place and its role, not its words: the page speaks the browser's language.
-- The texts of the export come from a chunk loaded as the tab View opens: the sheet opens the tab before it copies, as
-- a person does.
--   testing sheets step testing-desktop.export-clipboard --headed

local FLEET = 'section[aria-labelledby="fleet-heading"] > .scroll tbody'
local ROWS = "document.querySelectorAll('" .. FLEET .. " tr')"
local VIEW = "[role=menubar] > :nth-child(1) > [role=menuitem]"
-- the submenu Export: the last item of View, in a section of its own or not
local EXPORT = ".mb-popup > .mb-sub:last-child > .mb-parent, "
  .. ".mb-popup > [role=group]:last-child > .mb-sub:last-child > .mb-parent"
local FLY = "document.querySelector('.mb-subpopup[role=menu]')"
-- its three sections Save, Copy, Print; in Copy first CSV, then JSON
local COPY = ".mb-subpopup[role=menu] > [role=group]:nth-of-type(2) > [role=menuitem]"
local COPY_CSV = COPY .. ":nth-of-type(1)"
local COPY_JSON = COPY .. ":nth-of-type(2)"

-- Open View, then the submenu Export: its three sections are there.
local function open_view()
  return { click = VIEW, note = "open View" }
end
local function open_export()
  return { hover = EXPORT, note = "the pointer on the submenu Export" }
end
local function export_open()
  return {
    wait = FLY .. "?.querySelectorAll('[role=group]').length === 3",
    timeout = 5000,
    note = "Export opens: Save, Copy, Print",
  }
end

return {
  id = "testing-desktop.export-clipboard",
  feature = "testing-desktop.menu-bar",
  title = "testing-desktop: Export in View copies the overview as CSV and a repository as JSON to the real clipboard",
  task = "testing-desktop/blatt-export-der-ansicht-ueber-die-echte-zwischenablage",
  engine = "browser",
  app = "hub-fixture",
  clipboard = "real",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = ROWS .. ".length === 2", timeout = 30000, note = "paired: the two repositories of the fixture" },
    { copy = "before", note = "another program copied something" },

    -- the overview as CSV: its head, then a line for each repository
    open_view(),
    open_export(),
    export_open(),
    { click = COPY_CSV, note = "Copy as CSV" },
    {
      clipboard = "text",
      match = "^repo,local,failed,ci_ubuntu,ci_windows,ci_macos,ci_run\n[^\n]+%.nvim,",
      timeout = 5000,
      note = "another program pastes the CSV of the overview (LF, as the engine reads it)",
    },

    -- a repository's page as JSON
    { click = FLEET .. " tr.red th button.link", note = "alpha.nvim" },
    {
      wait = "document.getElementById('detail-heading')?.textContent.trim() === 'alpha.nvim'",
      timeout = 10000,
    },
    { wait = "document.querySelectorAll('ol.cases > li').length === 1", timeout = 30000, note = "its red case" },
    open_view(),
    open_export(),
    export_open(),
    { click = COPY_JSON, note = "Copy as JSON" },
    {
      clipboard = "text",
      match = '^{\n  "repo": "alpha%.nvim",\n',
      timeout = 5000,
      note = "another program pastes the JSON of the page",
    },
    { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
  },
}
