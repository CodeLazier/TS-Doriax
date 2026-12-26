-- TS-Doriax: utility helpers (paths, files, lightweight JSON codec, tool detection).

local M = {}

function M.isWindows()
    return package.config:sub(1, 1) == "\\"
end

function M.toPosix(path)
    return tostring(path or ""):gsub("\\", "/")
end

function M.trim(s)
    return tostring(s or ""):match("^%s*(.-)%s*$")
end

function M.homeDir()
    local home = os.getenv("USERPROFILE") or os.getenv("HOME") or ""
    if home == "" and M.isWindows() then
        local drive = os.getenv("HOMEDRIVE") or ""
        local path = os.getenv("HOMEPATH") or ""
        home = drive .. path
    end
    return M.toPosix(home)
end

function M.joinPath(a, b)
    local left = M.toPosix(a):gsub("/+$", "")
    local right = M.toPosix(b):gsub("^/+", "")
    if left == "" or left == "." then
        return right
    end
    if right == "" or right == "." then
        return left
    end
    return left .. "/" .. right
end

function M.basename(path)
    local p = M.toPosix(path):gsub("/+$", "")
    return p:match("([^/]+)$") or p
end

function M.stripExtension(path)
    local p = M.toPosix(path)
    return (p:gsub("%.[^/%.]+$", ""))
end

function M.fileExists(path)
    if not path or path == "" then
        return false
    end
    local f = io.open(path, "rb")
    if f then
        f:close()
        return true
    end
    return false
end

function M.readFile(path)
    local f = io.open(path, "rb")
    if not f then
        return nil
    end
    local data = f:read("*a")
    f:close()
    return data
end

function M.quoteArg(value)
    local s = tostring(value or "")
    if M.isWindows() then
        return '"' .. s:gsub('"', '\\"') .. '"'
    else
        return "'" .. s:gsub("'", "'\\''") .. "'"
    end
end

function M.sanitizeIdentifier(raw, fallback)
    local s = M.trim(raw):gsub("[^%w_]", "")
    if s == "" then
        return fallback or "NewScript"
    end
    if s:match("^%d") then
        s = "_" .. s
    end
    return s
end

function M.detectNodeExecutable(preferred)
    if preferred and preferred ~= "" then
        return preferred
    end
    if M.isWindows() then
        local candidates = {
            "C:/Program Files/nodejs/node.exe",
            "C:/Program Files (x86)/nodejs/node.exe",
        }
        for _, c in ipairs(candidates) do
            if M.fileExists(c) then
                return c
            end
        end
        return "node.exe"
    end
    -- macOS / Linux GUI launches often omit Homebrew or /usr/local from PATH.
    local unixCandidates = {
        "/opt/homebrew/bin/node",
        "/usr/local/bin/node",
        "/usr/bin/node",
    }
    for _, c in ipairs(unixCandidates) do
        if M.fileExists(c) then
            return c
        end
    end
    return "node"
end

function M.detectVscodeExecutable(preferred)
    if preferred and preferred ~= "" then
        return preferred
    end
    if M.isWindows() then
        local localAppData = os.getenv("LOCALAPPDATA") or ""
        local candidates = {
            M.joinPath(localAppData, "Programs/Microsoft VS Code/Code.exe"),
            "C:/Program Files/Microsoft VS Code/Code.exe",
            "C:/Program Files (x86)/Microsoft VS Code/Code.exe",
        }
        for _, c in ipairs(candidates) do
            if M.fileExists(c) then
                return c
            end
        end
        return ""
    end
    local unixCandidates = {
        "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
        "/opt/homebrew/bin/code",
        "/usr/local/bin/code",
        "/usr/bin/code",
    }
    for _, c in ipairs(unixCandidates) do
        if M.fileExists(c) then
            return c
        end
    end
    return "code"
end

function M.openUrl(url)
    local target = M.trim(url)
    if target == "" then
        return false
    end
    if M.isWindows() then
        -- Use explorer.exe so the desktop shell process opens the default browser outside
        -- Editor.run's KILL_ON_JOB_CLOSE Job Object (prevents the launched browser from being killed on exit).
        local sysRoot = M.toPosix(os.getenv("SystemRoot") or os.getenv("WINDIR") or "C:/Windows")
        local explorer = M.joinPath(sysRoot, "explorer.exe")
        if not M.fileExists(explorer) then
            explorer = "explorer.exe"
        end
        Editor.run({ explorer, target }, function(_, code)
            -- explorer.exe normally exits with 0 or 1 after handing off the URL to the desktop shell.
            if code == -1 then
                Editor.warn("TS-Doriax: could not open URL: " .. target)
            end
        end)
    else
        local q = M.quoteArg(target)
        local cmd = 'if [ "$(uname -s)" = "Darwin" ]; then open ' .. q ..
            '; else nohup xdg-open ' .. q .. ' >/dev/null 2>&1 </dev/null & fi'
        Editor.run(cmd, function(_, code)
            if code ~= 0 then
                Editor.warn("TS-Doriax: could not open URL: " .. target)
            end
        end)
    end
    return true
end

-- Lightweight RFC 8259 JSON decoder (safe for manifest.json & __TS_DORIAX_EVENT__ lines).
local function skipWs(str, pos)
    return str:match("^%s*()", pos)
end

local parseValue

local function parseString(str, pos)
    pos = pos + 1
    local out = {}
    local len = #str
    while pos <= len do
        local c = str:sub(pos, pos)
        if c == '"' then
            return table.concat(out), pos + 1
        elseif c == "\\" then
            local esc = str:sub(pos + 1, pos + 1)
            if esc == '"' or esc == "\\" or esc == "/" then
                out[#out + 1] = esc
                pos = pos + 2
            elseif esc == "b" then
                out[#out + 1] = "\b"
                pos = pos + 2
            elseif esc == "f" then
                out[#out + 1] = "\f"
                pos = pos + 2
            elseif esc == "n" then
                out[#out + 1] = "\n"
                pos = pos + 2
            elseif esc == "r" then
                out[#out + 1] = "\r"
                pos = pos + 2
            elseif esc == "t" then
                out[#out + 1] = "\t"
                pos = pos + 2
            elseif esc == "u" then
                -- Decodes BMP \uXXXX escapes (sufficient for compiler/setup JSON event payloads).
                local hex = str:sub(pos + 2, pos + 5)
                local cp = tonumber(hex, 16)
                if cp then
                    if utf8 and utf8.char then
                        local ok, ch = pcall(utf8.char, cp)
                        out[#out + 1] = ok and ch or "?"
                    else
                        out[#out + 1] = cp < 128 and string.char(cp) or "?"
                    end
                end
                pos = pos + 6
            else
                out[#out + 1] = esc
                pos = pos + 2
            end
        else
            local nextSpecial = str:find('["\\]', pos)
            if not nextSpecial then
                return nil, pos
            end
            out[#out + 1] = str:sub(pos, nextSpecial - 1)
            pos = nextSpecial
        end
    end
    return nil, pos
end

local function parseNumber(str, pos)
    local numStr, nextPos = str:match("^(%-?%d+%.?%d*[eE]?[%+%-]?%d*)()", pos)
    local n = tonumber(numStr)
    if not n then
        return nil, pos
    end
    return n, nextPos
end

local function parseArray(str, pos)
    local arr = {}
    pos = skipWs(str, pos + 1)
    if str:sub(pos, pos) == "]" then
        return arr, pos + 1
    end
    local idx = 1
    while pos <= #str do
        local val
        val, pos = parseValue(str, pos)
        if pos == nil then
            return nil, nil
        end
        arr[idx] = val
        idx = idx + 1
        pos = skipWs(str, pos)
        local ch = str:sub(pos, pos)
        if ch == "]" then
            return arr, pos + 1
        elseif ch == "," then
            pos = skipWs(str, pos + 1)
        else
            return nil, nil
        end
    end
    return nil, nil
end

local function parseObject(str, pos)
    local obj = {}
    pos = skipWs(str, pos + 1)
    if str:sub(pos, pos) == "}" then
        return obj, pos + 1
    end
    while pos <= #str do
        if str:sub(pos, pos) ~= '"' then
            return nil, nil
        end
        local key
        key, pos = parseString(str, pos)
        if key == nil then
            return nil, nil
        end
        pos = skipWs(str, pos)
        if str:sub(pos, pos) ~= ":" then
            return nil, nil
        end
        pos = skipWs(str, pos + 1)
        local val
        val, pos = parseValue(str, pos)
        if pos == nil then
            return nil, nil
        end
        obj[key] = val
        pos = skipWs(str, pos)
        local ch = str:sub(pos, pos)
        if ch == "}" then
            return obj, pos + 1
        elseif ch == "," then
            pos = skipWs(str, pos + 1)
        else
            return nil, nil
        end
    end
    return nil, nil
end

parseValue = function(str, pos)
    pos = skipWs(str, pos)
    local c = str:sub(pos, pos)
    if c == '"' then
        return parseString(str, pos)
    elseif c == "{" then
        return parseObject(str, pos)
    elseif c == "[" then
        return parseArray(str, pos)
    elseif c == "t" and str:sub(pos, pos + 3) == "true" then
        return true, pos + 4
    elseif c == "f" and str:sub(pos, pos + 4) == "false" then
        return false, pos + 5
    elseif c == "n" and str:sub(pos, pos + 3) == "null" then
        return nil, pos + 4
    elseif c == "-" or c:match("%d") then
        return parseNumber(str, pos)
    end
    return nil, nil
end

function M.decodeJson(text)
    if type(text) ~= "string" or text == "" then
        return nil
    end
    local ok, val = pcall(function()
        local v, nextPos = parseValue(text, 1)
        if nextPos == nil then
            return nil
        end
        return v
    end)
    if not ok then
        return nil
    end
    return val
end

return M
