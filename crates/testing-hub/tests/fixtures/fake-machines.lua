-- A stand-in for the engine's `testing machines --json` (tests/it/machines.rs), run as the hub runs the engine:
-- `nvim --headless -u NONE -i NONE -n -l fake-machines.lua machines --json`. It appends its arguments (one line per
-- call) to `$FAKE_MACHINES_DIR/argv.txt` and prints the document in `$FAKE_MACHINES_DIR/doc.json` on one line.
-- The first line of `$FAKE_MACHINES_DIR/mode.txt` chooses what else it does:
--
--   (none)   the document
--   old      an engine without the command: its usage on stderr, nothing on stdout, exit 2
--   broken   the command fails on its own (a Lua error): a line on stderr, nothing on stdout, exit 1
--   slow     nothing for a minute (the hub gives up and ends it)
--
-- `--history` is answered from `history.json` and `machines runs` from `runs.json`; without the file it is an engine
-- that does not know them (usage on stderr, exit 2).

-- luacheck: globals vim

local argv = _G.arg or {}
local dir = assert(os.getenv("FAKE_MACHINES_DIR"), "fake-machines: FAKE_MACHINES_DIR"):gsub("\\", "/")

local f = assert(io.open(dir .. "/argv.txt", "a"))
f:write(table.concat(argv, " "), "\n")
f:close()

local mode = ""
local m = io.open(dir .. "/mode.txt", "r")
if m then
  mode = (m:read("l") or ""):gsub("%s+$", "")
  m:close()
end

if mode == "old" then
  io.stderr:write("testing: option --json needs a value\nusage: testing [run|fast|init]\n")
  os.exit(2)
end
if mode == "broken" then
  io.stderr:write("E5113: Lua chunk: boom\n")
  os.exit(1)
end
if mode == "slow" then
  vim.uv.sleep(60000)
end

-- An engine of before the history refuses what it does not know; one with it has the document in a file of its own.
local name = "doc.json"
local line = table.concat(argv, " ")
if line:find("machines runs", 1, true) then
  name = "runs.json"
elseif line:find("--history", 1, true) then
  name = "history.json"
end
local d = io.open(dir .. "/" .. name, "r")
if not d then
  io.stderr:write("testing machines: unknown argument\nusage: testing machines [--json]\n")
  os.exit(2)
end
local text = d:read("a")
d:close()
io.stdout:write((text:gsub("%s*\n%s*", " ")), "\n")
