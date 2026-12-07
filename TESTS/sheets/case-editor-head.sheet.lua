-- The further fields of the head of a test case in the editor: the case sign-in of beta.nvim (the example of the
-- schema, put there by tools/sheet-hub.mjs, app "hub-fixture") has a task and a size, so the fields show open; an app
-- typed that is no name of .testing.lua is marked by the core before anything is saved. Light and dark.
-- ui/e2e/editor.spec.ts checks what the fields write and that a case made this way runs green; this sheet leaves the
-- shots for the judgement. The steps find what they need by its place, not its words: the page speaks the browser's
-- language.
--   testing sheets step case-editor-head --headed
return {
  id = "testing-desktop.case-editor-head",
  feature = "testing-desktop.case-editor",
  title = "testing-desktop: the further fields of the head of a test case, a problem marked at its field",
  task = "testing-desktop/editor-kopf-felder-eines-testfalls-bearbeiten-app-sizes",
  engine = "browser",
  app = "hub-fixture",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1300, rows = 1000 } },
  steps = {
    { scheme = "light" },
    { open = "${link}", note = "the pairing link the hub printed" },
    {
      wait = "[...document.querySelectorAll('button.link')]"
        .. ".find((b) => b.textContent.trim() === 'beta.nvim') !== undefined",
      timeout = 30000,
    },
    {
      expect = "([...document.querySelectorAll('button.link')]"
        .. ".find((b) => b.textContent.trim() === 'beta.nvim').click(), true)",
      note = "open beta.nvim",
    },
    { wait = "document.querySelector('button.edit-cases') !== null", timeout = 30000 },
    { click = "button.edit-cases" },
    { wait = "document.querySelector('[data-key=\"file:sign-in.case.json\"]') !== null", timeout = 30000 },
    { click = '[data-key="file:sign-in.case.json"]', note = "a browser case with a task and a size" },
    {
      wait = "document.querySelector('details.more-head[open]') !== null",
      timeout = 15000,
      note = "open: the file has fields of the head",
    },
    {
      expect = "document.querySelector('details.more-head fieldset input').value === '1000'",
      note = "the width of its size",
    },
    -- typed as the page reads it (an input event): the testing.nvim of the CI's sheets (ci.yml) has no `fill` yet
    {
      expect = "((i) => (i.value = 'not an app', i.dispatchEvent(new Event('input', { bubbles: true })), true))"
        .. "(document.querySelector('details.more-head .cell:first-child input'))",
      note = "type an app that is no name of .testing.lua",
    },
    {
      wait = "document.querySelector('details.more-head .cell:first-child input[aria-invalid=\"true\"]') !== null",
      timeout = 15000,
      note = "the core marks it",
    },
    { shot = "head-light" },
    { scheme = "dark" },
    { expect = "matchMedia('(prefers-color-scheme: dark)').matches" },
    { shot = "head-dark" },
  },
  judge = {
    "The further fields read as a form: app, sizes (width × height in pixels), task, feature, criteria, "
      .. "manual steps, notes",
    "The app typed is marked red at its field with the words of the core, light and dark",
    "A list such as the criteria says that it takes one entry per line",
  },
}
