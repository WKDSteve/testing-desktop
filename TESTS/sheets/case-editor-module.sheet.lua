-- A module in a test case of the editor: the case sign-in of beta.nvim (tools/sheet-hub.mjs, app "hub-fixture") uses
-- the module login for four steps; with its click taken out, the target submit shows as a row of the module step
-- without an action, under the head of the module. Light and dark. ui/e2e/editor.spec.ts drags a module from the tree
-- and checks what is written; this sheet leaves the shots for the judgement of the module step.
-- The steps find what they need by its place, not its words: the page speaks the browser's language.
--   testing sheets step case-editor-module --headed
return {
  id = "testing-desktop.case-editor-module",
  feature = "testing-desktop.case-editor",
  title = "testing-desktop: a module step in the table of a test case, with a target that has no step yet",
  task = "testing-desktop/editor-modul-per-ziehen-in-testfall",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1300, rows = 850 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    { wait = "[...document.querySelectorAll('button.link')].find((b) => b.textContent.trim() === 'beta.nvim') !== undefined", timeout = 30000 },
    { expect = "([...document.querySelectorAll('button.link')].find((b) => b.textContent.trim() === 'beta.nvim').click(), true)", note = "open beta.nvim" },
    { wait = "document.querySelector('button.edit-cases') !== null", timeout = 30000 },
    { click = "button.edit-cases" },
    { wait = "document.querySelector('[data-key=\"file:sign-in.case.json\"]') !== null", timeout = 30000 },
    { click = "[data-key=\"file:sign-in.case.json\"]" },
    { wait = "document.querySelectorAll('table.steps tr.group').length === 1", timeout = 15000, note = "one module step: login" },
    { expect = "document.querySelectorAll('table.steps tr.slot').length === 0", note = "every target of login has a step" },
    {
      click = "table.steps tr[data-at=\"3\"]:not(.slot) .row-tools button:nth-child(3)",
      note = "the click on submit taken out (step 4)",
    },
    { wait = "document.querySelectorAll('table.steps tr.slot').length === 1", timeout = 10000, note = "submit is a row without a step now" },
    { expect = "document.querySelector('table.steps tr.slot .use').textContent.includes('submit')" },
    { shot = "module-light" },
    { scheme = "dark" },
    { expect = "matchMedia('(prefers-color-scheme: dark)').matches" },
    { shot = "module-dark" },
  },
  judge = {
    "The steps of the module login stand together under a head that names the module, set apart from the other steps",
    "The target submit without a step reads as a quieter row with an empty choice of action, light and dark",
  },
}
