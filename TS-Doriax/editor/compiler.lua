-- TS-Doriax: background incremental --watch daemon, beforePlay async gate & beforeExport sync gate.

local util = require("util")
local workspace = require("workspace")

local M = {}

local EVENT_PREFIX = "__TS_DORIAX_EVENT__ "

M.state = {
    compiling = false,
    pendingCompile = false,
    pendingFlags = nil,
    compileRunId = nil,
    watchRunId = nil,
    watchActive = false,
    watchPaused = false,
    isPlaying = false,
    pendingAfterPlay = false,
    pendingAfterPlayForce = false,
    playDirtyWarned = false,
    status = "Idle",
    lastOk = nil,
    lastDurationMs = 0,
    lastFileCount = 0,
    lastErrorCount = 0,
    lastErrors = {},
    lastEventTime = "",
}

local function playLockPath()
    return util.joinPath(workspace.projectPath(), ".ts-doriax/play.lock")
end

local function writePlayLock()
    local path = playLockPath()
    local f = io.open(path, "wb")
    if f then
        f:write(string.format('{"active":true,"tsMs":%d}\n', os.time() * 1000))
        f:close()
    end
end

function M.clearPlayLock()
    pcall(os.remove, playLockPath())
end

local function trimList(items, maxLen)
    local out = {}
    for i = 1, math.min(#items, maxLen) do
        out[i] = items[i]
    end
    return out
end

local function handleBuildEvent(cfg, ev)
    if not ev then
        return
    end
    if ev.type == "compiling_slow" then
        M.state.status = "Compiling..."
        Editor.log("Compiling TypeScript...")
        return
    end

    if ev.type == "watch_started" then
        M.state.watchActive = true
        M.state.status = "Watching (--watch)"
        return
    end

    if ev.type == "watch_deduped" then
        M.state.watchActive = false
        M.state.status = "Watching (external: " .. tostring(ev.source or "vscode") .. ")"
        Editor.log(tostring(ev.message or "Another watch daemon is already running; skipping duplicate --watch."))
        return
    end

    if ev.type == "luadir_changed" then
        Editor.log(
            'Project Lua directory changed to "' .. tostring(ev.luaDir or ".") ..
            '". Updated tsconfig.json; if scripts do not reflect the new folder immediately, run Compile Project.'
        )
        return
    end

    if ev.type == "deferred_during_play" then
        M.state.pendingAfterPlay = true
        M.state.status = "Playing (TS modified)"
        if not M.state.playDirtyWarned then
            M.state.playDirtyWarned = true
            Editor.warn(
                "TypeScript file(s) changed while playing. Running scripts are not up to date and will auto-compile when Play stops."
            )
        end
        return
    end

    if ev.type == "fatal" then
        M.state.lastOk = false
        M.state.lastErrorCount = 1
        M.state.lastErrors = { { text = tostring(ev.message or "Unknown TS-Doriax error") } }
        M.state.status = "Error"
        Editor.error("TS-Doriax: " .. tostring(ev.message))
        return
    end

    if ev.type ~= "build" then
        return
    end

    M.state.lastOk = ev.ok == true
    M.state.lastDurationMs = tonumber(ev.durationMs) or 0
    M.state.lastFileCount = tonumber(ev.fileCount) or 0
    M.state.lastErrorCount = tonumber(ev.errorCount) or 0
    M.state.lastErrors = type(ev.errors) == "table" and trimList(ev.errors, 30) or {}
    M.state.lastEventTime = os.date("%H:%M:%S")

    if ev.ok then
        M.state.status = M.state.watchActive and "Watching (OK)" or "Up to date"
        local writtenCount = type(ev.written) == "table" and #ev.written or 0
        local removedCount = type(ev.removed) == "table" and #ev.removed or 0

        if cfg.showCompileLogs ~= false then
            Editor.log(string.format(
                "Compiled %d TS file(s) in %dms (updated %d, removed %d).",
                M.state.lastFileCount,
                M.state.lastDurationMs,
                writtenCount,
                removedCount
            ))
        end
    else
        M.state.status = string.format("Failed (%d error%s)", M.state.lastErrorCount, M.state.lastErrorCount == 1 and "" or "s")
        Editor.error(string.format(
            "TypeScript compile failed in %dms with %d error(s):",
            M.state.lastDurationMs,
            M.state.lastErrorCount
        ))
        for i = 1, math.min(#M.state.lastErrors, 10) do
            local err = M.state.lastErrors[i]
            Editor.error("  " .. tostring(err.text or err.message or "Unknown error"))
        end
        if #M.state.lastErrors > 10 then
            Editor.error(string.format("  ... and %d more error(s). Open Plugins -> TS-Doriax Settings to inspect.", #M.state.lastErrors - 10))
        end
    end
end

local function buildCompilerArgv(cfg, extraFlags, includeProjectPath)
    local nodeBin = util.detectNodeExecutable(cfg.nodePath)
    local argv = {
        nodeBin,
        workspace.compileScriptPath(),
    }
    if includeProjectPath then
        argv[#argv + 1] = "--project"
        argv[#argv + 1] = workspace.projectPath()
    end
    local outDir = workspace.scriptOutputPath()
    if outDir and outDir ~= "" then
        argv[#argv + 1] = "--out-dir"
        argv[#argv + 1] = outDir
    end
    if extraFlags then
        for _, f in ipairs(extraFlags) do
            argv[#argv + 1] = f
        end
    end
    return argv
end

-- Explicit project compilation (manual menu, settings panel, post-play auto-update).
function M.compileAsync(cfg, extraFlags)
    if not workspace.isInitialized() then
        return false
    end

    if M.state.isPlaying then
        M.state.pendingAfterPlay = true
        if extraFlags then
            for _, f in ipairs(extraFlags) do
                if f == "--force" then
                    M.state.pendingAfterPlayForce = true
                end
            end
        end
        M.state.status = "Playing (compile queued)"
        Editor.warn(
            "Cannot overwrite generated Lua while playing. Compilation is queued and will run automatically when Play stops."
        )
        return false
    end

    if M.state.compiling then
        M.state.pendingCompile = true
        if extraFlags and #extraFlags > 0 then
            M.state.pendingFlags = extraFlags
        end
        return true
    end

    M.state.compiling = true
    M.state.pendingCompile = false
    M.state.status = "Compiling..."

    local argv = buildCompilerArgv(cfg, extraFlags, false)
    local lastEvent = nil

    M.state.compileRunId = Editor.run(argv, function(output, code)
        M.state.compiling = false
        M.state.compileRunId = nil

        if code == -1 then
            handleBuildEvent(cfg, {
                type = "fatal",
                message = "Could not execute Node.js (" .. tostring(argv[1]) .. "). Ensure Node.js >= 18 is installed.",
            })
        elseif lastEvent then
            if lastEvent.type == "fresh" then
                M.state.lastDurationMs = tonumber(lastEvent.durationMs) or 0
                M.state.lastFileCount = tonumber(lastEvent.fileCount) or M.state.lastFileCount
                M.state.lastEventTime = os.date("%H:%M:%S")
                M.state.status = M.state.watchActive and "Watching (OK)" or "Up to date"
                if cfg.showCompileLogs ~= false then
                    Editor.log(string.format(
                        "TypeScript up to date (%d file(s), checked in %dms).",
                        M.state.lastFileCount,
                        M.state.lastDurationMs
                    ))
                end
            else
                handleBuildEvent(cfg, lastEvent)
            end
        else
            local ok = (code == 0)
            handleBuildEvent(cfg, {
                type = ok and "build" or "fatal",
                ok = ok,
                errorCount = ok and 0 or 1,
                errors = ok and {} or { { text = util.trim(output) } },
                message = util.trim(output),
            })
        end

        if M.state.pendingCompile then
            local nextFlags = M.state.pendingFlags
            M.state.pendingCompile = false
            M.state.pendingFlags = nil
            M.compileAsync(cfg, nextFlags)
        end
    end, {
        onLine = function(line)
            if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
                local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
                if parsed then
                    if parsed.type == "compiling_slow" then
                        handleBuildEvent(cfg, parsed)
                    else
                        lastEvent = parsed
                    end
                end
            end
        end,
    })

    return true
end

-- Async beforePlay build gate: Doriax saves all open Code Editors first, then waits for
-- Editor.run started inside beforePlay before launching Play or Debug (and refreshing source maps).
function M.compileForPlay(cfg, mode)
    if not workspace.isInitialized() then
        return nil
    end

    -- Clear any stale play.lock left by an unexpected crash before running pre-play checks.
    M.state.isPlaying = false
    M.clearPlayLock()

    -- Respect manual Watch Mode pause: user paused watch specifically to inspect or edit generated Lua.
    if M.state.watchPaused then
        Editor.warn(
            "Watch mode is paused. Running existing generated Lua without recompiling TypeScript (may not reflect latest .ts changes)."
        )
        return nil
    end

    local argv = buildCompilerArgv(cfg, { "--compile-if-stale" }, false)
    local lastEvent = nil
    if not M.state.compiling then
        M.state.status = "Checking TS..."
    end

    Editor.run(argv, function(output, code)
        if code == -1 then
            local msg = "Could not execute Node.js (" .. tostring(argv[1]) .. "). Ensure Node.js >= 18 is installed."
            handleBuildEvent(cfg, { type = "fatal", message = msg })
            if type(Editor.stopPlay) == "function" then
                Editor.stopPlay(msg)
            end
            return
        end

        if lastEvent and lastEvent.type == "fresh" and lastEvent.ok then
            M.state.lastDurationMs = tonumber(lastEvent.durationMs) or 0
            M.state.lastFileCount = tonumber(lastEvent.fileCount) or M.state.lastFileCount
            M.state.lastEventTime = os.date("%H:%M:%S")
            if not M.state.compiling then
                M.state.status = M.state.watchActive and "Watching (OK)" or "Up to date"
            end
            if cfg.showCompileLogs ~= false then
                Editor.log(string.format(
                    "TypeScript ready for %s (%d file(s), checked in %dms).",
                    tostring(mode or "play"),
                    M.state.lastFileCount,
                    M.state.lastDurationMs
                ))
            end
            return
        end

        if lastEvent then
            handleBuildEvent(cfg, lastEvent)
            if not lastEvent.ok and type(Editor.stopPlay) == "function" then
                Editor.stopPlay(string.format(
                    "TypeScript compile failed with %d error(s).",
                    tonumber(lastEvent.errorCount) or 1
                ))
            end
            return
        end

        if code ~= 0 then
            local trimmed = util.trim(output)
            handleBuildEvent(cfg, {
                type = "fatal",
                message = trimmed ~= "" and trimmed or "TypeScript build failed before play.",
            })
            if type(Editor.stopPlay) == "function" then
                Editor.stopPlay("TypeScript build failed.")
            end
        elseif not M.state.compiling then
            M.state.status = M.state.watchActive and "Watching (OK)" or "Up to date"
        end
    end, {
        onLine = function(line)
            if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
                local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
                if parsed then
                    if parsed.type == "compiling_slow" then
                        handleBuildEvent(cfg, parsed)
                    else
                        lastEvent = parsed
                    end
                end
            end
        end,
    })

    return nil
end

function M.onPlayStarted()
    if not workspace.isInitialized() then
        return
    end
    M.state.isPlaying = true
    M.state.pendingAfterPlay = false
    M.state.pendingAfterPlayForce = false
    M.state.playDirtyWarned = false
    writePlayLock()
end

function M.onPlayStopped(cfg)
    local hadPending = M.state.pendingAfterPlay
    local needForce = M.state.pendingAfterPlayForce
    M.state.isPlaying = false
    M.state.pendingAfterPlay = false
    M.state.pendingAfterPlayForce = false
    M.state.playDirtyWarned = false
    M.clearPlayLock()

    if not workspace.isInitialized() then
        return
    end

    if M.state.watchPaused then
        M.state.status = "Watch paused"
        if hadPending then
            Editor.warn("Play stopped, but watch mode is paused. Resume watch or run Compile Project to update Lua.")
        end
        return
    end

    if hadPending then
        Editor.log("Play stopped. Auto-compiling modified TypeScript scripts...")
        M.compileAsync(cfg, needForce and { "--force" } or { "--compile-if-stale" })
    end
end

function M.isWatchRunning()
    return M.state.watchRunId ~= nil
end

function M.startWatch(cfg, announce)
    if Editor.isHeadless() then
        return false
    end
    if not workspace.isInitialized() then
        return false
    end
    if M.state.watchRunId ~= nil then
        if announce then
            Editor.log("Watch mode is already running.")
        end
        return true
    end

    local wasPaused = M.state.watchPaused
    M.state.watchPaused = false
    local argv = buildCompilerArgv(cfg, { "--watch", "--source", "editor" }, false)
    local deduped = false
    M.state.status = "Starting watch..."
    M.state.watchRunId = Editor.run(argv, function(output, code)
        M.state.watchRunId = nil
        M.state.watchActive = false
        if deduped then
            return
        end
        if code ~= 0 and code ~= -1 then
            M.state.status = "Watch stopped (code " .. tostring(code) .. ")"
            Editor.warn("TS-Doriax watch daemon exited with code " .. tostring(code) .. ".")
            if output and util.trim(output) ~= "" then
                Editor.warn(util.trim(output))
            end
        elseif not M.state.watchPaused then
            M.state.status = "Idle"
        end
    end, {
        onLine = function(line)
            if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
                local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
                if parsed then
                    if parsed.type == "watch_deduped" then
                        deduped = true
                    end
                    handleBuildEvent(cfg, parsed)
                end
            end
        end,
    })
    if announce then
        Editor.log(wasPaused and "Watch mode resumed." or "Watch mode started.")
    end
    return true
end

function M.stopWatch()
    if M.state.watchRunId ~= nil then
        Editor.cancel(M.state.watchRunId)
        M.state.watchRunId = nil
        M.state.watchActive = false
        M.state.status = "Idle"
    end
end

function M.pauseWatch(announce)
    local running = M.state.watchRunId ~= nil
    if running then
        Editor.cancel(M.state.watchRunId)
        M.state.watchRunId = nil
        M.state.watchActive = false
    end
    M.state.watchPaused = true
    M.state.status = "Watch paused"
    if announce then
        Editor.log(running and "Watch mode paused. Generated Lua files will not be overwritten until resumed." or "Watch mode is already paused.")
    end
end

function M.toggleWatch(cfg, announce)
    if M.isWatchRunning() then
        M.pauseWatch(announce ~= false)
        return false
    end
    return M.startWatch(cfg, announce ~= false)
end

function M.stopAll()
    if M.state.compileRunId ~= nil then
        Editor.cancel(M.state.compileRunId)
        M.state.compileRunId = nil
        M.state.compiling = false
    end
    M.state.pendingCompile = false
    M.state.pendingFlags = nil
    M.state.watchPaused = false
    M.state.isPlaying = false
    M.state.pendingAfterPlay = false
    M.state.pendingAfterPlayForce = false
    M.state.playDirtyWarned = false
    M.clearPlayLock()
    M.stopWatch()
end

function M.syncMode(cfg)
    if Editor.isHeadless() then
        M.stopWatch()
        return
    end
    if not workspace.isInitialized() then
        M.stopWatch()
        return
    end
    if not M.state.watchPaused then
        M.startWatch(cfg, false)
    else
        M.stopWatch()
        M.state.status = "Watch paused"
    end
end

-- Synchronous pre-export compile check (runs inside Editor.on("beforeExport")).
function M.compileForExportSync(cfg)
    if not workspace.isInitialized() then
        return nil
    end

    M.clearPlayLock()

    local argv = buildCompilerArgv(cfg, { "--compile-if-stale", "--strict-export" }, true)
    local quoted = {}
    for i, a in ipairs(argv) do
        quoted[i] = util.quoteArg(a)
    end
    local cmd = table.concat(quoted, " ")
    if util.isWindows() then
        cmd = '"' .. cmd .. '" 2>&1'
    else
        cmd = cmd .. " 2>&1"
    end

    local pipe, err = io.popen(cmd, "r")
    if not pipe then
        return "Failed to launch Node.js for TypeScript pre-export check: " .. tostring(err)
    end
    local output = pipe:read("*a") or ""
    local okClose = pipe:close()

    local lastEvent = nil
    for line in output:gmatch("[^\r\n]+") do
        if line:sub(1, #EVENT_PREFIX) == EVENT_PREFIX then
            local parsed = util.decodeJson(line:sub(#EVENT_PREFIX + 1))
            if parsed and parsed.type ~= "compiling_slow" then
                lastEvent = parsed
            end
        end
    end

    if lastEvent then
        if lastEvent.type == "fresh" and lastEvent.ok then
            if cfg.showCompileLogs ~= false then
                Editor.log(string.format(
                    "TypeScript up to date before export (%d file(s), checked in %dms).",
                    tonumber(lastEvent.fileCount) or 0,
                    tonumber(lastEvent.durationMs) or 0
                ))
            end
            return nil
        end
        if lastEvent.type == "build" then
            handleBuildEvent(cfg, lastEvent)
            if lastEvent.ok then
                return nil
            end
            local lines = {
                string.format("TypeScript compilation failed with %d error(s):", tonumber(lastEvent.errorCount) or 1),
            }
            if type(lastEvent.errors) == "table" then
                for i = 1, math.min(#lastEvent.errors, 5) do
                    lines[#lines + 1] = tostring(lastEvent.errors[i].text or lastEvent.errors[i].message)
                end
                if #lastEvent.errors > 5 then
                    lines[#lines + 1] = string.format("... and %d more error(s).", #lastEvent.errors - 5)
                end
            end
            return table.concat(lines, "\n")
        end
        if lastEvent.type == "fatal" then
            return tostring(lastEvent.message or "TS-Doriax pre-export compilation failed.")
        end
    end

    if okClose == true or okClose == 0 then
        return nil
    end
    local trimmed = util.trim(output)
    if trimmed == "" then
        return "TypeScript compilation failed before export (ensure Node.js >= 18 is installed)."
    end
    return "TypeScript pre-export compilation failed:\n" .. trimmed
end

function M.forceFullCompileAsync(cfg)
    return M.compileAsync(cfg, { "--force" })
end

return M
