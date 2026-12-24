-- The editor of the test cases in the web variant, on a folder: testing.html opened from disk (.testing.lua, app
-- "web"), `pick_dir` answers its folder picker with a throwaway copy of the example cases of the core
-- (crates/testcase-core/tests/fixtures). A case is changed and saved, and the copy carries the change; the file is
-- changed from outside, and the next save asks instead of writing over it; at the end the fixture is as it was.
-- "From outside" is a handle of the sheet's own on the same copy: the page only sees another time and size of the file,
-- as with another editor. The handle is the stand-in of testing.nvim, not Chromium's: the real dialog and a real folder
-- stay by hand (task testing-desktop/abnahme-editor-in-testing-web-auf-einem-echten-ordner-von).
-- The steps find what they need by its place, not its words: the page speaks the browser's language.
--   testing sheets step testing-desktop.case-editor-folder --headed

local DIR = "crates/testcase-core/tests/fixtures"
local FILE = "sign-in.case.json"
local TITLE = "Sign in with a known user"
local KEY = "testing-desktop.case-editor-folder.sheet"
local ITEM = '[data-key="file:' .. FILE .. '"]'
-- the note of the first step, the last field of its row
local NOTE = 'table.steps tr[data-at="0"]:not(.slot) td:nth-child(6) input'
local SAVE = "article.file .bar button.primary"
local CLEAN = "document.querySelector('" .. SAVE .. "')?.disabled === true"
local ASKS = "document.querySelector('.ask.conflict') !== null"
-- Chromium shows a JSON file as text in a pre
local PAGE = "(document.querySelector('pre') ?? document.body).textContent"

-- An expression over `text`, the case as it lies in the copy, and `file`, its handle: read apart from the page's own.
local function on_disk(expr)
  return "(async () => { const dir = await window.showDirectoryPicker(); const file = await dir.getFileHandle('"
    .. FILE
    .. "'); const text = await (await file.getFile()).text(); return "
    .. expr
    .. "; })()"
end

return {
  id = "testing-desktop.case-editor-folder",
  feature = "testing-desktop.case-editor",
  title = "testing.html from disk: a case of a chosen folder is changed and saved, a change from outside is not lost",
  task = "testing-desktop/abnahme-editor-in-testing-web-auf-einem-echten-ordner-von",
  engine = "browser",
  app = "web",
  pick_dir = DIR,
  sizes = { { cols = 1300, rows = 850 } },
  steps = {
    { scheme = "light" },
    { open = DIR .. "/" .. FILE, note = "the fixture itself, before anything is written" },
    { expect = "(localStorage.setItem('" .. KEY .. "', " .. PAGE .. "), " .. PAGE .. ".includes('" .. TITLE .. "'))" },

    { open = "${link}", note = "the single file, built for this run" },
    { wait = "document.querySelector('.entry button.cases') !== null", timeout = 10000 },
    { click = ".entry button.cases", note = "choose the folder of test cases" },
    { wait = "document.querySelector('" .. ITEM .. "') !== null", timeout = 15000, note = "its cases in the tree" },
    { click = ITEM },
    { wait = "document.querySelectorAll('table.steps tr[data-at]:not(.slot)').length === 7", timeout = 15000 },
    { expect = CLEAN, note = "nothing to save yet" },

    { fill = NOTE, value = "written by the sheet" },
    { press = "Tab" },
    { wait = "!(" .. CLEAN .. ")", timeout = 5000 },
    { click = SAVE },
    { wait = CLEAN .. " && !" .. ASKS, timeout = 10000, note = "saved, with no question" },
    {
      expect = on_disk("JSON.parse(text).steps[0].note === 'written by the sheet'"),
      note = "the file in the folder carries the change",
    },
    { shot = "saved" },

    {
      expect = on_disk(
        "text.includes('"
          .. TITLE
          .. "') && (async () => { const w = await file.createWritable(); await w.write(text.replace('"
          .. TITLE
          .. "', 'Changed elsewhere')); await w.close(); return true; })()"
      ),
      note = "another program changes the title of the case",
    },
    { fill = NOTE, value = "the draft of the page" },
    { press = "Tab" },
    { click = SAVE },
    { wait = ASKS, timeout = 10000, note = "the save is refused and asks" },
    {
      expect = on_disk("JSON.parse(text).title === 'Changed elsewhere' && !text.includes('the draft of the page')"),
      note = "nothing was written over",
    },
    {
      expect = "document.querySelector('" .. NOTE .. "').value === 'the draft of the page'",
      note = "the draft is still there",
    },
    { shot = "conflict-light" },
    { scheme = "dark" },
    { shot = "conflict-dark" },
    { click = ".ask.conflict .row button:first-child", note = "read the file again" },
    {
      wait = "!"
        .. ASKS
        .. " && document.querySelector('"
        .. NOTE
        .. "')?.value === 'written by the sheet' && "
        .. CLEAN,
      timeout = 10000,
      note = "the draft is dropped, the file as it is now is open",
    },
    { fill = NOTE, value = "after reading again" },
    { press = "Tab" },
    { click = SAVE },
    { wait = CLEAN .. " && !" .. ASKS, timeout = 10000 },
    {
      expect = on_disk(
        "JSON.parse(text).title === 'Changed elsewhere' && JSON.parse(text).steps[0].note === 'after reading again'"
      ),
      note = "now both changes are in the file",
    },

    { open = DIR .. "/" .. FILE, note = "the fixture itself again" },
    { expect = PAGE .. " === localStorage.getItem('" .. KEY .. "')", note = "it is unchanged" },
  },
  judge = {
    "The question names the file that was changed elsewhere, and its four answers can be told apart, light and dark",
  },
}
