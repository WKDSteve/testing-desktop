-- The web variant: testing.html opened from disk (.testing.lua, app "web": the single file of `pnpm --dir ui
-- web:build` as a file: link) shows a folder of `testing export`, with no server and no request. The folder is the
-- golden export of the Rust tests (crates/testing-hub/tests/fixtures/golden-export). A sheet is data and reads no
-- file, and a real folder picker cannot be driven, so the sheet opens each file of the export as a page of its own
-- (file:, which Chromium shows as text and whose storage all file: pages share), keeps its text, and on testing.html
-- stands in for the picker with a folder of those texts, as ui/e2e-web/page.ts does. ui/e2e-web/page.spec.ts covers
-- the page; this sheet leaves the shots, light and dark, and checks that nothing but file: was loaded.
-- The steps find what they need by its place, its class and its role, not its words: the page speaks the browser's
-- language.
--   testing sheets step testing-desktop.web-variant --headed

local DIR = "crates/testing-hub/tests/fixtures/golden-export/"
local FILES = {
  "testing-export.json",
  "fleet.json",
  "repos/alpha.nvim-356bf237c7fc.json",
  "repos/beta.nvim-ac6d3a4ece7f.json",
  "repos/gamma.nvim-bed2b5150df9.json",
}
local KEY = "testing-desktop.web-variant.sheet:"

-- `showDirectoryPicker` answers a read-only folder of the texts kept under KEY (path -> text).
local PICKER = "(() => { const enc = new TextEncoder(); const files = new Map();"
  .. " for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i);"
  .. " if (k.startsWith('"
  .. KEY
  .. "')) files.set(k.slice("
  .. #KEY
  .. "), enc.encode(localStorage.getItem(k))); }"
  .. " const dir = (prefix, name) => ({ kind: 'directory', name,"
  .. " queryPermission: () => Promise.resolve('granted'), requestPermission: () => Promise.resolve('granted'),"
  .. " async *values() { const seen = new Set(); for (const [path, bytes] of files) {"
  .. " if (!path.startsWith(prefix)) continue; const rest = path.slice(prefix.length); const head = rest.split('/')[0];"
  .. " if (seen.has(head)) continue; seen.add(head);"
  .. " if (rest.includes('/')) { yield dir(prefix + head + '/', head); } else { yield { kind: 'file', name: head,"
  .. " getFile: () => Promise.resolve({ size: bytes.length, lastModified: 1700000000000,"
  .. " arrayBuffer: () => Promise.resolve(bytes.slice().buffer) }) }; } } } });"
  .. " window.showDirectoryPicker = () => Promise.resolve(dir('', 'testing-results'));"
  .. " return files.size === "
  .. #FILES
  .. "; })()"

local ROWS = "document.querySelectorAll('section[aria-labelledby=\"fleet-heading\"] > .scroll tbody tr')"

local steps = { { scheme = "light" } }
-- each file of the export as a page of its own: its text kept (Chromium shows a JSON file as text in a pre)
for i = 1, #FILES do
  local path = FILES[i]
  steps[#steps + 1] = { open = DIR .. path, note = path }
  steps[#steps + 1] = {
    expect = "(localStorage.setItem('"
      .. KEY
      .. path
      .. "', (document.querySelector('pre') ?? document.body).textContent), true)",
  }
end
local rest = {
  { open = "${link}", note = "the single file, built for this run" },
  { wait = "document.querySelector('.entry button.primary') !== null", timeout = 10000, note = "the way in" },
  { expect = "location.protocol === 'file:'", note = "opened from disk" },
  {
    expect = "(window.__refused = [], document.addEventListener('securitypolicyviolation',"
      .. " (e) => window.__refused.push(e.blockedURI)), true)",
    note = "every request the page's policy refuses is counted from here on",
  },
  { expect = PICKER, note = "the folder of the export stands in for the picker" },
  { shot = "way-in" },
  { click = ".entry button.primary", note = "choose the folder" },
  { wait = ROWS .. ".length === 3", timeout = 10000, note = "the three repositories of the export" },
  {
    expect = "[..."
      .. ROWS
      .. "].map((r) => r.querySelector('th').textContent.trim()).join(' ')"
      .. " === 'beta.nvim alpha.nvim gamma.nvim'",
    note = "red first, then by name",
  },
  {
    -- the single file holds everything: no resource but data: and blob:, and no request tried that the policy refused
    expect = "performance.getEntriesByType('resource').every((e) => /^(data|blob):/.test(e.name))"
      .. " && window.__refused.length === 0",
    note = "no server, no request",
  },
  { expect = "document.querySelector('header button.sign-out') === null", note = "no hub: nothing to sign out of" },
  { expect = "document.querySelectorAll('[role=alert]').length === 0", note = "nothing went wrong" },
  { shot = "fleet-light" },
  { scheme = "dark" },
  { shot = "fleet-dark" },
  { scheme = "light" },
  {
    expect = "([..." .. ROWS .. "].find((r) => r.classList.contains('red')).querySelector('th button').click(), true)",
    note = "the red repository",
  },
  { wait = "document.getElementById('detail-heading')?.textContent.trim() === 'beta.nvim'", timeout = 10000 },
  { wait = "document.getElementById('history-heading') !== null", timeout = 10000, note = "its history, from disk" },
  { shot = "repository" },
  {
    ask = "Does the page say plainly that it shows an export from disk, and how old it is?",
  },
}
for i = 1, #rest do
  steps[#steps + 1] = rest[i]
end

return {
  id = "testing-desktop.web-variant",
  feature = "testing-desktop.web-variant",
  title = "testing-desktop: testing.html from disk shows a folder of testing export, with no server and no request",
  task = "testing-desktop/feature-blatt-web-variant-und-feature-zuordnung-von",
  engine = "browser",
  app = "web",
  sizes = { { cols = 1100, rows = 800 } },
  steps = steps,
  judge = {
    "The way in asks for a folder; with the export the fleet shows red first, light and dark",
    "The page of a repository shows its red cases and its history, read from the folder",
  },
}
