-- The table of the steps of a test case in the editor: the case sign-in of beta.nvim (the example of the schema, put
-- there by tools/sheet-hub.mjs, app "hub-fixture") with its actions in dropdowns, targets of the module login, a value
-- and the further fields; a step added without a target shows the mark of the core before anything is saved. Light
-- and dark. ui/e2e/editor.spec.ts checks what the table writes; this sheet leaves the shots for the judgement.
-- The steps find what they need by its place, not its words: the page speaks the browser's language.
--   testing sheets step case-editor-steps --headed
return {
  id = "testing-desktop.case-editor-steps",
  feature = "testing-desktop.case-editor",
  title = "testing-desktop: the steps of a test case as a table with dropdowns, a problem marked before saving",
  task = "testing-desktop/editor-schritt-tabelle-mit-dropdowns",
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
    { click = "[data-key=\"file:sign-in.case.json\"]", note = "the case with its seven steps" },
    { wait = "document.querySelectorAll('table.steps tr[data-at]:not(.slot)').length === 7", timeout = 15000 },
    {
      expect = "document.querySelector('table.steps tr[data-at=\"1\"]:not(.slot) td:nth-child(3) select').value.includes('login')",
      note = "step 2 takes its target from the module login",
    },
    { click = ".add button", note = "a step of the first action, without a target" },
    { wait = "document.querySelector('table.steps tr[data-at=\"7\"]:not(.slot) [aria-invalid=\"true\"]') !== null", timeout = 15000, note = "the core marks it" },
    { shot = "steps-light" },
    { scheme = "dark" },
    { expect = "matchMedia('(prefers-color-scheme: dark)').matches" },
    { shot = "steps-dark" },
  },
  judge = {
    "The steps read as a table: number, action, target, value, further fields, note, and the buttons of the row",
    "The targets of the module login show as a choice (login › user, …), not as a selector to type",
    "The new step 8 is marked red with the words of the core, light and dark, and Save is offered",
  },
}
