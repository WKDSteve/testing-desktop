-- A stand-in for the engine's `testing call usage` and `testing call targets` (tests/it/usage.rs), run as the hub runs the engine:
-- `nvim --headless -u NONE -i NONE -n -l fake-usage.lua call usage --root=<root> ...`. It appends its arguments (one line
-- per call) to `$FAKE_USAGE_DIR/argv.txt` and prints `$FAKE_USAGE_DIR/doc.json` on one line, with `--finding=`
-- `$FAKE_USAGE_DIR/finding.json`; without the file it refuses (a line on stderr, exit 2).

-- luacheck: globals vim

local argv = _G.arg or {}
local dir = assert(os.getenv("FAKE_USAGE_DIR"), "fake-usage: FAKE_USAGE_DIR"):gsub("\\", "/")

local line = table.concat(argv, " ")
local f = assert(io.open(dir .. "/argv.txt", "a"))
f:write(line, "\n")
f:close()

local d = io.open(dir .. (line:find("--finding=", 1, true) and "/finding.json" or "/doc.json"), "r")
if not d then
  io.stderr:write("testing call: refused\n")
  os.exit(2)
end
local text = d:read("a")
d:close()
io.stdout:write((text:gsub("%s*\n%s*", " ")), "\n")
