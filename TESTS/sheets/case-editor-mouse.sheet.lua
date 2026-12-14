-- The editor of the test cases with the pointer and for a screen reader, on the real hub (tools/sheet-hub.mjs, app
-- "hub-fixture": the cases of beta.nvim are the examples of the schema). What the hand walk of the editor asked of a
-- person and a sheet can do: a case dragged onto a run list joins it, the module login dragged onto the table of a case
-- is a module step, the frame that marks where a drag lands (shown here by the events a drag sends, so that a shot
-- holds it), and what a screen reader reads of the tree and the context menu (levels, places, open or closed, roles).
-- What stays with a person: the frame under a real mouse, and how NVDA speaks it (manual). ui/e2e/editor.spec.ts checks
-- what a drag writes; this sheet leaves the shots for the judgement.
-- The steps find what they need by its place and its role, not its words: the page speaks the browser's language.
--   testing sheets step testing-desktop.case-editor-mouse --headed

local TREE = "[role=tree]"
local ITEMS = "document.querySelectorAll('" .. TREE .. " [role=treeitem]')"
local MEMBERS = "document.querySelectorAll('[role=treeitem].member').length"
local TABLE = "div.scroll[role=group]"
local BETA = "[...document.querySelectorAll('button.link')].find((b) => b.textContent.trim() === 'beta.nvim')"
-- the number of steps the caption of the table names ("Steps (5)"; the words are the browser's language)
local STEPS = "+document.querySelector('div.scroll[role=group]').getAttribute('aria-label').match(/\\d+/)[0]"
-- a drag over an element as the browser sends it, with the kind of thing dragged (the frame shows while it is over it)
local function over(selector, kind, what)
  return "(() => { const d = new DataTransfer(); d.setData('"
    .. kind
    .. "', '"
    .. what
    .. "'); "
    .. "document.querySelector('"
    .. selector
    .. "').dispatchEvent(new DragEvent('dragover', "
    .. "{ dataTransfer: d, bubbles: true, cancelable: true })); return true; })()"
end
local function leave(selector)
  return "(document.querySelector('"
    .. selector
    .. "').dispatchEvent(new DragEvent('dragleave', { bubbles: true })), true)"
end

return {
  id = "testing-desktop.case-editor-mouse",
  feature = "testing-desktop.case-editor",
  title = "testing-desktop: the editor with the pointer and for a screen reader: drag onto a list and a case",
  task = "testing-desktop/abnahme-testfall-editor-im-echten-hub-mit-maus-tastatur-und",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes. Low enough
  -- that the first row of the table of sign-in is below the window: the drag onto it has to scroll it into view while
  -- the pointer is down, which never started in Chrome before testing.nvim@d21d77f (no dragstart at all)
  sizes = { { cols = 1300, rows = 1000 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    {
      wait = BETA .. " !== undefined",
      timeout = 30000,
    },
    {
      expect = "(" .. BETA .. ".click(), true)",
      note = "open beta.nvim",
    },
    { wait = "document.querySelector('button.edit-cases') !== null", timeout = 30000 },
    { click = "button.edit-cases", note = "the editor of the test cases" },
    { wait = ITEMS .. ".length >= 7", timeout = 30000 },

    -- what a screen reader reads of the tree
    {
      expect = "document.querySelector('" .. TREE .. "').getAttribute('aria-label')?.trim() !== ''",
      note = "the tree has a name",
    },
    {
      expect = "[..."
        .. ITEMS
        .. "].every((n) => { const l = +n.getAttribute('aria-level'), p = +n.getAttribute('aria-posinset'), "
        .. "s = +n.getAttribute('aria-setsize'); return l >= 1 && p >= 1 && p <= s; })",
      note = "every item says its level and its place among its siblings",
    },
    {
      expect = "[...document.querySelectorAll('[role=treeitem][aria-level=\"1\"]')]"
        .. ".every((n) => n.hasAttribute('aria-expanded'))",
      note = "every group says whether it is open",
    },
    {
      expect = "[..." .. ITEMS .. "].filter((n) => n.tabIndex === 0).length === 1",
      note = "one item of the tree is in the tab order, the keys move in it",
    },

    -- the module login dragged onto the table of the case sign-in
    { click = '[data-key="file:sign-in.case.json"]', note = "the case opens on the right" },
    { wait = "document.querySelector('" .. TABLE .. "') !== null", timeout = 15000 },
    { expect = STEPS .. " > 0" },
    {
      wait = "document.querySelectorAll('table.steps .bad').length === 0",
      timeout = 15000,
      note = "the editor has read the module login: until then it refuses a drop of it (it has no target yet)",
    },
    { expect = "(window.__stepsBefore = " .. STEPS .. ", true)" },
    { expect = over(TABLE, "application/x-testing-module", "login") },
    { wait = "document.querySelector('" .. TABLE .. "').classList.contains('dropping')", timeout = 5000 },
    { shot = "drop-table-light", note = "the frame where the module would land" },
    { expect = leave(TABLE) },
    {
      expect = "document.querySelector('table.steps tr[data-at=\"0\"]').getBoundingClientRect().top >= innerHeight",
      note = "the row the module lands on is below the window: the drag scrolls it into view while the pointer is down",
    },
    {
      drag = { from = '[data-key="file:login.module.json"]', to = 'table.steps tr[data-at="0"]' },
      note = "login onto the first row of the table: a module step before it",
    },
    { wait = STEPS .. " === window.__stepsBefore + 1", timeout = 15000, note = "a module step more" },
    { shot = "after-drop-light" },

    -- a case dragged onto a run list
    { focus = '[data-key="file:smoke.list.json"]' },
    { press = "ArrowRight", note = "the run list opens with the key" },
    { wait = MEMBERS .. " === 2", timeout = 15000 },
    {
      expect = "document.querySelector('[data-key=\"file:smoke.list.json\"]').getAttribute('aria-expanded') === 'true'",
    },
    { expect = over('[data-key="file:smoke.list.json"]', "application/x-testing-case", '{"file":"float.case.json"}') },
    {
      wait = "document.querySelector('[data-key=\"file:smoke.list.json\"]').classList.contains('drop')",
      timeout = 5000,
    },
    { shot = "drop-list-light", note = "the frame where the case would land" },
    { expect = leave('[data-key="file:smoke.list.json"]') },
    {
      drag = { from = '[data-key="file:float.case.json"]', to = '[data-key="file:smoke.list.json"]' },
      note = "float onto smoke",
    },
    { wait = MEMBERS .. " === 3", timeout = 30000, note = "float joined the list (the hub wrote it)" },

    -- the context menu of a case in the list, for the keys and a screen reader
    { focus = "[role=treeitem].member:last-of-type" },
    { press = "Shift+F10" },
    { wait = "document.querySelector('[role=menu]') !== null", timeout = 5000 },
    {
      expect = "document.querySelectorAll('[role=menu] [role=menuitem]').length >= 1 "
        .. "&& document.querySelector('[role=menu]').contains(document.activeElement)",
      note = "a menu of items, the focus in it",
    },
    { shot = "menu-light" },
    { press = "Escape" },
    { wait = "document.querySelector('[role=menu]') === null", timeout = 5000 },

    { scheme = "dark" },
    { expect = "matchMedia('(prefers-color-scheme: dark)').matches" },
    { expect = over(TABLE, "application/x-testing-module", "login") },
    { wait = "document.querySelector('" .. TABLE .. "').classList.contains('dropping')", timeout = 5000 },
    { shot = "drop-table-dark" },
    { expect = leave(TABLE) },
  },
  judge = {
    "The frame where a case lands on the run list smoke is plainly visible, light",
    "The frame around the table where the module lands is plainly visible, light and dark",
    "After the drops: float stands last in smoke, and the table of sign-in has one module step of login more",
    "The context menu of a case in the list stands at it, its first item focused",
  },
  manual = {
    "With the real mouse in Chrome: dragging a case over a run list and a module over the table shows the same frames",
    "With NVDA: the tree reads its level, place and open or closed, the context menu its items, the rows of the table"
      .. " and the marks of the core are read understandably",
  },
}
