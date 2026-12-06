-- The tree of the editor of the test cases: the files of TESTS/cases of beta.nvim (the examples of the schema, put
-- there by tools/sheet-hub.mjs, app "hub-fixture") as groups of test cases, modules and run lists, a list opened with
-- the keys to show the cases it runs, one case open on the right; light and dark. ui/e2e/editor.spec.ts checks what
-- the keys and the context menu write; this sheet leaves the shots for the judgement of the tree.
-- The steps find what they need by its place and its role, not its words: the page speaks the browser's language.
--   testing sheets step case-editor-tree --headed
return {
  id = "testing-desktop.case-editor-tree",
  feature = "testing-desktop.case-editor",
  title = "testing-desktop: the tree of the editor shows test cases, modules and run lists, light and dark",
  task = "testing-desktop/editor-baum-testfaelle-und-module",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1100, rows = 750 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    {
      wait = "[...document.querySelectorAll('button.link')]"
        .. ".find((b) => b.textContent.trim() === 'beta.nvim') !== undefined",
      timeout = 30000,
      note = "the fleet with its two repositories",
    },
    {
      expect = "([...document.querySelectorAll('button.link')]"
        .. ".find((b) => b.textContent.trim() === 'beta.nvim').click(), true)",
      note = "open beta.nvim",
    },
    { wait = "document.querySelector('button.edit-cases') !== null", timeout = 30000 },
    { click = "button.edit-cases", note = "the editor of the test cases" },
    { wait = "document.querySelectorAll('[role=tree] [role=treeitem]').length >= 7", timeout = 30000 },
    {
      expect = "[...document.querySelectorAll('[role=treeitem][aria-level=\"1\"]')].length === 3",
      note = "three groups: test cases, modules, run lists",
    },
    {
      wait = "document.querySelector('[data-key=\"file:float.case.json\"] .mark.changed') !== null",
      timeout = 15000,
      note = "float is not committed (the only file git sees in beta.nvim, tools/sheet-hub.mjs), as the engine says",
    },
    { expect = "document.querySelector('[data-key=\"file:sign-in.case.json\"] .mark.changed') === null" },
    { click = '[data-key="file:sign-in.case.json"]', note = "the case opens on the right" },
    {
      wait = "document.querySelector('#case-file-heading')?.textContent.includes('sign-in.case.json') === true",
      timeout = 15000,
    },
    { focus = '[data-key="file:smoke.list.json"]' },
    { press = "ArrowRight", note = "the run list opens with the key" },
    { wait = "document.querySelectorAll('[role=treeitem].member').length === 2", timeout = 15000 },
    { shot = "tree-light" },
    { scheme = "dark" },
    { expect = "matchMedia('(prefers-color-scheme: dark)').matches" },
    { shot = "tree-dark" },
  },
  judge = {
    "The tree reads as three groups (test cases, modules, run lists) with the files below them, light and dark",
    "The open case (sign-in) is marked in the tree and the focused list has a visible focus ring",
    "The cases of the run list smoke stand indented below it, in their order",
    'float carries the mark "not committed", readable and distinct from the open case, light and dark',
  },
}
