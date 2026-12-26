-- TS-Doriax: workspace discovery, one-click initialization, toolchain & VS Code debugger management.

local util = require("util")

local M = {}

local EVENT_PREFIX = "__TS_DORIAX_EVENT__ "

function M.pluginPath()
    return util.toPosix(Editor.pluginPath())
end

function M.projectPath()
    return util.toPosix(Editor.projectPath())
end

function M.scriptOutputPath()
    if type(Editor.scriptOutputPath) == "function" then
        local ok, p = pcall(Editor.scriptOutputPath)
        if ok and type(p) == "string" and p ~= "" then
            return util.toPosix(p)
        end
    end
    return util.joinPath(M.projectPath(), ".doriax/scripts")
end

function M.setupScriptPath()
    return util.joinPath(M.pluginPath(), "toolchain/setup_workspace.mjs")
end

function M.compileScriptPath()
    return util.joinPath(M.pluginPath(), "toolchain/compile.mjs")
end

function M.luaToDtsScriptPath()
    return util.joinPath(M.pluginPath(), "toolchain/lua_to_dts.mjs")
end

local cachedToolchainStatus = nil
local cachedToolchainTime = 0

local cachedDebuggerStatus = nil
local cachedDebuggerTime = 0

local function cleanSemver(ver)
    return util.trim(tostring(ver or "")):gsub("^[%^~=><%s]+", "")
end

local function readJsonFile(path)
    local text = util.readFile(path)
    if not text then
        return nil
    end
    return util.decodeJson(text)
end

function M.invalidateToolchainCache()
    cachedToolchainStatus = nil
    cachedToolchainTime = 0
end

function M.invalidateDebuggerCache()
    cachedDebuggerStatus = nil
    cachedDebuggerTime = 0
end

function M.getToolchainStatus(forceRefresh)
    local now = os.time()
    if not forceRefresh and cachedToolchainStatus and (now - cachedToolchainTime) < 2 then
        return cachedToolchainStatus
    end

    local root = M.pluginPath()
    local manifest = readJsonFile(util.joinPath(root, "toolchain/package.json"))
    local deps = (type(manifest) == "table" and type(manifest.dependencies) == "table") and manifest.dependencies or {}
    local expectedTs = cleanSemver(deps["typescript"])
    local expectedTstl = cleanSemver(deps["typescript-to-lua"])

    local tsPkg = readJsonFile(util.joinPath(root, ".toolchain/node_modules/typescript/package.json"))
    local tstlPkg = readJsonFile(util.joinPath(root, ".toolchain/node_modules/typescript-to-lua/package.json"))
    local installedTs = type(tsPkg) == "table" and cleanSemver(tsPkg.version) or ""
    local installedTstl = type(tstlPkg) == "table" and cleanSemver(tstlPkg.version) or ""

    local state = "ready"
    local label = ""
    if installedTs == "" or installedTstl == "" then
        state = "missing"
        label = "Not installed"
    elseif (expectedTstl ~= "" and installedTstl ~= expectedTstl) or (expectedTs ~= "" and installedTs ~= expectedTs) then
        state = "outdated"
        label = string.format(
            "Update available (tstl %s -> %s, ts %s -> %s)",
            installedTstl, expectedTstl ~= "" and expectedTstl or installedTstl,
            installedTs, expectedTs ~= "" and expectedTs or installedTs
        )
    else
        state = "ready"
        label = string.format("Bundled (tstl %s, ts %s)", installedTstl, installedTs)
    end

    cachedToolchainStatus = {
        state = state,
        label = label,
        expectedTs = expectedTs,
        expectedTstl = expectedTstl,
        installedTs = installedTs,
        installedTstl = installedTstl,
    }
    cachedToolchainTime = now
    return cachedToolchainStatus
end

local function compareSemver(a, b)
    local function parts(v)
        local p = {}
        for num in cleanSemver(v):gmatch("%d+") do
            p[#p + 1] = tonumber(num) or 0
        end
        return p[1] or 0, p[2] or 0, p[3] or 0
    end
    local a1, a2, a3 = parts(a)
    local b1, b2, b3 = parts(b)
    if a1 ~= b1 then return a1 > b1 and 1 or -1 end
    if a2 ~= b2 then return a2 > b2 and 1 or -1 end
    if a3 ~= b3 then return a3 > b3 and 1 or -1 end
    return 0
end

function M.getVscodeDebuggerStatus(forceRefresh)
    local now = os.time()
    if not forceRefresh and cachedDebuggerStatus and (now - cachedDebuggerTime) < 3 then
        return cachedDebuggerStatus
    end

    local bundledPkg = readJsonFile(util.joinPath(M.pluginPath(), "toolchain/vscode-doriax/package.json"))
    local bundledVer = type(bundledPkg) == "table" and cleanSemver(bundledPkg.version) or "0.1.0"

    local home = util.homeDir()
    local extRoot = home ~= "" and util.joinPath(home, ".vscode/extensions") or ""
    local installedVer = ""

    -- 1. Check VS Code's standard extensions.json index first (detects any Marketplace or newer version).
    if extRoot ~= "" then
        local index = readJsonFile(util.joinPath(extRoot, "extensions.json"))
        if type(index) == "table" then
            for _, item in ipairs(index) do
                if type(item) == "table" and type(item.identifier) == "table"
                    and tostring(item.identifier.id or ""):lower() == "doriax.doriax-debug"
                then
                    local ver = cleanSemver(item.version)
                    if ver ~= "" and (installedVer == "" or compareSemver(ver, installedVer) > 0) then
                        installedVer = ver
                    end
                end
            end
        end
        -- 2. Fallback: check direct bundled version folder (for freshly copied extension before VS Code restarts).
        if installedVer == "" then
            local installedPath = util.joinPath(extRoot, "doriax.doriax-debug-" .. bundledVer .. "/package.json")
            local installedPkg = readJsonFile(installedPath)
            if type(installedPkg) == "table" then
                installedVer = cleanSemver(installedPkg.version)
            end
        end
    end

    local isNewer = installedVer ~= "" and compareSemver(installedVer, bundledVer) > 0
    local state = installedVer ~= "" and "installed" or "missing"
    local label
    if isNewer then
        label = string.format("Installed (v%s, newer than bundled v%s)", installedVer, bundledVer)
    elseif installedVer ~= "" then
        label = string.format("Installed (v%s)", installedVer)
    else
        label = string.format("Not installed (bundled v%s)", bundledVer)
    end

    cachedDebuggerStatus = {
        state = state,
        bundledVersion = bundledVer,
        installedVersion = installedVer,
        isNewer = isNewer,
        label = label,
    }
    cachedDebuggerTime = now
    return cachedDebuggerStatus
end

function M.readWorkspaceMeta()
    local text = util.readFile(util.joinPath(M.projectPath(), ".ts-doriax/workspace.json"))
    if not text then
        return nil
    end
    return util.decodeJson(text)
end

function M.isInitialized()
    if M.readWorkspaceMeta() ~= nil then
        return true
    end
    local tsConfigText = util.readFile(util.joinPath(M.projectPath(), "tsconfig.json"))
    if tsConfigText then
        -- Only treat a root tsconfig.json as TS-Doriax if it actually configures TSTL / doriax_tstl.
        if tsConfigText:find('"tstl"', 1, true) or tsConfigText:find("doriax_tstl", 1, true) then
            return true
        end
    end
    return false
end

function M.getProjectLuaDir()
    local ok, summary = pcall(Editor.call, "get_project_summary")
    if ok and type(summary) == "table" and type(summary.lua_dir) == "string" and summary.lua_dir ~= "" then
        return util.toPosix(summary.lua_dir)
    end
    local meta = M.readWorkspaceMeta()
    if meta and type(meta.luaDir) == "string" and meta.luaDir ~= "" then
        return util.toPosix(meta.luaDir)
    end
    return "."
end

function M.setupWorkspaceAsync(cfg, extraOpts, onDone, onLog)
    extraOpts = extraOpts or {}
    local luaDir = M.getProjectLuaDir()
    local outDir = M.scriptOutputPath()
    local nodeBin = util.detectNodeExecutable(cfg.nodePath)

    local argv = {
        nodeBin,
        M.setupScriptPath(),
        "--project", M.projectPath(),
        "--lua-dir", luaDir,
        "--out-dir", outDir,
        "--pm", cfg.pm or "npm",
    }
    if cfg.debugSourceMap ~= false then
        argv[#argv + 1] = "--source-map"
    else
        argv[#argv + 1] = "--no-source-map"
    end
    if extraOpts.updateSourceMap then
        argv[#argv + 1] = "--update-source-map"
    end
    if cfg.useSemicolons then
        argv[#argv + 1] = "--semicolons"
    end
    if extraOpts.vscodeSemicolonsOnly then
        argv[#argv + 1] = "--vscode-semicolons-only"
    end

    local lastEvent = nil
    local runId = Editor.run(argv, function(output, code)
        M.invalidateToolchainCache()
        if code == -1 then
            if onDone then
                onDone(false, "Could not start Node.js (" .. tostring(nodeBin) .. "). Install Node.js >= 18 or set Node path in Advanced settings.")
            end
            return
        end
        if lastEvent and lastEvent.type == "setup" then
            if lastEvent.ok then
                if onDone then onDone(true, lastEvent) end
            else
                if onDone then onDone(false, lastEvent.error or output) end
            end
            return
        end
        if lastEvent and lastEvent.type == "vscode_settings" and lastEvent.ok then
            if onDone then onDone(true, lastEvent) end
            return
        end
        if code == 0 then
            if onDone then onDone(true, { ok = true, output = output }) end
        else
            if onDone then onDone(false, "Setup exited with code " .. tostring(code) .. ":\n" .. tostring(output)) end
        end
    end, {
        onLine = function(line)
            if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
                local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
                if parsed then
                    lastEvent = parsed
                end
            elseif onLog and line ~= "" then
                onLog(line)
            end
        end,
    })

    return runId
end

function M.installToolchainAsync(cfg, forceUpdate, onDone, onLog)
    local nodeBin = util.detectNodeExecutable(cfg.nodePath)
    local argv = {
        nodeBin,
        M.setupScriptPath(),
        "--toolchain-only",
        "--pm", cfg.pm or "npm",
    }
    if forceUpdate then
        argv[#argv + 1] = "--update-toolchain"
    end
    local lastEvent = nil
    return Editor.run(argv, function(output, code)
        M.invalidateToolchainCache()
        if code == -1 then
            if onDone then
                onDone(false, "Could not start Node.js (" .. tostring(nodeBin) .. "). Install Node.js >= 18 first.")
            end
            return
        end
        if lastEvent and lastEvent.type == "toolchain" then
            if lastEvent.ok then
                if onDone then onDone(true, lastEvent) end
            else
                if onDone then onDone(false, lastEvent.error or output) end
            end
            return
        end
        if onDone then
            onDone(code == 0, code == 0 and { ok = true } or output)
        end
    end, {
        onLine = function(line)
            if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
                local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
                if parsed then lastEvent = parsed end
            elseif onLog and line ~= "" then
                onLog(line)
            end
        end,
    })
end

function M.installVscodeDebuggerAsync(cfg, onDone)
    local nodeBin = util.detectNodeExecutable(cfg.nodePath)
    local argv = {
        nodeBin,
        M.setupScriptPath(),
        "--install-vscode-debugger",
    }
    local lastEvent = nil
    return Editor.run(argv, function(output, code)
        M.invalidateDebuggerCache()
        if code == -1 then
            if onDone then
                onDone(false, "Could not start Node.js (" .. tostring(nodeBin) .. ").")
            end
            return
        end
        if lastEvent and lastEvent.type == "vscode_debugger" then
            if lastEvent.ok then
                if onDone then onDone(true, lastEvent) end
            else
                if onDone then onDone(false, lastEvent.error or output) end
            end
            return
        end
        if onDone then
            onDone(code == 0, code == 0 and { ok = true } or output)
        end
    end, {
        onLine = function(line)
            if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
                local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
                if parsed then lastEvent = parsed end
            end
        end,
    })
end

function M.generateDtsFromLuaAsync(cfg, opts, onDone)
    opts = opts or {}
    local nodeBin = util.detectNodeExecutable(cfg.nodePath)
    local argv = {
        nodeBin,
        M.luaToDtsScriptPath(),
        "--project", M.projectPath(),
        "--input", tostring(opts.input or ""),
        "--mode", tostring(opts.mode or "auto"),
    }
    if opts.moduleName and util.trim(opts.moduleName) ~= "" then
        argv[#argv + 1] = "--module-name"
        argv[#argv + 1] = util.trim(opts.moduleName)
    end
    if opts.outputName and util.trim(opts.outputName) ~= "" then
        argv[#argv + 1] = "--output-name"
        argv[#argv + 1] = util.trim(opts.outputName)
    end
    if opts.overwrite == false then
        argv[#argv + 1] = "--no-overwrite"
    else
        argv[#argv + 1] = "--overwrite"
    end

    local lastEvent = nil
    return Editor.run(argv, function(output, code)
        if code == -1 then
            if onDone then
                onDone(false, "Could not start Node.js (" .. tostring(nodeBin) .. "). Install Node.js >= 18 or configure Node path in Advanced settings.")
            end
            return
        end
        if lastEvent and lastEvent.type == "lua_to_dts" then
            if lastEvent.ok then
                if onDone then onDone(true, lastEvent) end
            else
                if onDone then onDone(false, lastEvent.error or output) end
            end
            return
        end
        if onDone then
            onDone(code == 0, code == 0 and { ok = true, output = output } or output)
        end
    end, {
        onLine = function(line)
            if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
                local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
                if parsed then lastEvent = parsed end
            end
        end,
    })
end

return M
