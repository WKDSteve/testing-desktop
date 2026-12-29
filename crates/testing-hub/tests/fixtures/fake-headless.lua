-- A stand-in for the headless entry of ai.nvim (`scripts/headless.lua`, `docs/headless.md` there), for the tests of
-- the hub: one JSON line on stdin, JSON lines on stdout. It sends nothing anywhere. What it was given (the request
-- and the policy of its environment) is appended to the file `FAKE_HEADLESS_LOG` names, one JSON line per call, so
-- that a test asserts what the child saw.
--
-- The provider of the request picks the behaviour: `refuse` answers with an error of the kind `policy` (exit 2),
-- `hang` never answers (and appends a byte to the file `FAKE_HEADLESS_BEAT` names for as long as it lives), `silent`
-- ends without a line, `fail` is a provider that failed after the request went out (an error that names the folder
-- of the log, exit 1); anything else answers in pieces and then whole.

local function out(event)
  event.v = 1
  io.stdout:write(vim.json.encode(event) .. "\n")
  io.stdout:flush()
end

local line = io.read("*l") or ""
local ok, request = pcall(vim.json.decode, line)
if not ok or type(request) ~= "table" then
  out({ type = "error", kind = "invalid_request", message = "no JSON object on stdin" })
  os.exit(2)
end

local log = os.getenv("FAKE_HEADLESS_LOG")
if log then
  local names = {}
  for name in pairs(vim.fn.environ()) do
    names[#names + 1] = name
  end
  table.sort(names)
  local f = assert(io.open(log, "a"))
  f:write(vim.json.encode({
    request = request,
    policy = os.getenv("AI_HEADLESS_POLICY") or vim.NIL,
    passed = os.getenv("FAKE_PROVIDER_KEY") or vim.NIL,
    env = names,
  }) .. "\n")
  f:close()
end

if request.provider == "refuse" then
  local why = "class " .. tostring(request.data_class) .. " may not reach refuse"
  out({ type = "error", kind = "policy", message = why })
  os.exit(2)
end
if request.provider == "silent" then
  os.exit(1)
end

out({ type = "target", provider = request.provider, model = request.model })
if request.dry_run then
  out({ type = "done" })
  os.exit(0)
end
if request.provider == "fail" then
  out({ type = "error", kind = "http", message = "the provider answered 500, see " .. tostring(log) })
  os.exit(1)
end
if request.provider == "hang" then
  local beat = os.getenv("FAKE_HEADLESS_BEAT")
  while true do
    if beat then
      local f = io.open(beat, "a")
      if f then
        f:write(".")
        f:close()
      end
    end
    vim.uv.sleep(100)
  end
end
out({ type = "delta", text = "It opens " })
out({ type = "delta", text = "the file." })
out({ type = "done", text = "It opens the file.", usage = { input_tokens = 12, output_tokens = 4 } })
os.exit(0)
