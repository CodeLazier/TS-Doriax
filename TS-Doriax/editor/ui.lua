-- TS-Doriax: streamlined native Settings window (script creation & attachment are handled natively by Doriax).

local util = require("util")
local config = require("config")
local workspace = require("workspace")
local compiler = require("compiler")
local scripts = require("scripts")

local M = {}

M.MAIN_WINDOW = "TS-Doriax Settings"

local LINKS = {
    pluginGithub = "https://github.com/CodeLazier/TS-Doriax",
    tstlDocs = "https://typescripttolua.github.io/docs/getting-started",
    tstlConfig = "https://typescripttolua.github.io/docs/configuration",
    tstlGithub = "https://github.com/TypeScriptToLua/TypeScriptToLua",
    typescript = "https://www.typescriptlang.org/",
}

local function readPluginVersion()
    local text = util.readFile(util.joinPath(workspace.pluginPath(), "doriax-plugin.yaml"))
    if text then
        local ver = text:match("version:%s*([%d%.%-A-Za-z]+)")
        if ver and ver ~= "" then
            return ver
        end
    end
    return "2.0.0"
end

local PLUGIN_VERSION = readPluginVersion()

local uiState = {
    busySetup = false,
    busyDebugger = false,
    busyLuaToDts = false,
    message = "",
    logLines = {},
    engineLuaDir = ".",
    lastLuaDirCheck = 0,
    luaToolNonce = 0,
    luaToolDefaultOpen = false,
    luaToolInputKindIdx = 1, -- 1 = File, 2 = Folder
    luaToolInputPath = "",
    luaToolModeIdx = 1, -- 1 = auto, 2 = module, 3 = global
    luaToolModuleName = "",
    luaToolOutputName = "",
    luaToolOverwrite = true,
    luaToolResult = "",
}

local LUA_TOOL_INPUT_KINDS = { "Single File (.lua)", "Folder (batch .lua)" }
local LUA_TOOL_MODES = {
    { id = "auto", label = "Auto-detect" },
    { id = "module", label = "Lua Module (import)" },
    { id = "global", label = "Global (ambient)" },
}

local function appendLog(line)
    uiState.logLines[#uiState.logLines + 1] = tostring(line)
    if #uiState.logLines > 60 then
        table.remove(uiState.logLines, 1)
    end
end

function M.refreshSummary(force)
    local now = os.time()
    if force or (now - uiState.lastLuaDirCheck) >= 2 then
        uiState.engineLuaDir = workspace.getProjectLuaDir()
        uiState.lastLuaDirCheck = now
    end
end

function M.runSetup(cfg, opts)
    if uiState.busySetup then
        return
    end
    local wasInitialized = workspace.isInitialized()
    config.save(cfg)
    uiState.busySetup = true
    uiState.logLines = {}
    uiState.message = "Setting up TS-Doriax workspace..."

    workspace.setupWorkspaceAsync(cfg, opts, function(ok, info)
        uiState.busySetup = false
        M.refreshSummary(true)
        if ok then
            uiState.message = "TS-Doriax workspace is ready. Create .ts scripts from Resources -> New -> TypeScript or Add Script."
            Editor.log("TS-Doriax workspace initialized (luaDir=" .. tostring(uiState.engineLuaDir) .. ", out=" .. workspace.scriptOutputRelPath() .. ").")
            if not wasInitialized then
                compiler.startWatch(cfg, false)
            else
                compiler.syncMode(cfg)
            end
        else
            uiState.message = "Setup/Sync cancelled: " .. tostring(info)
            Editor.warn("TS-Doriax: " .. tostring(info))
        end
    end, appendLog)
end

function M.runVscodeSemicolonsUpdate(cfg)
    if uiState.busySetup then
        return
    end
    uiState.busySetup = true
    workspace.setupWorkspaceAsync(cfg, { vscodeSemicolonsOnly = true }, function(ok, info)
        uiState.busySetup = false
        if not ok then
            uiState.message = "Failed to update VS Code semicolon setting: " .. tostring(info)
            Editor.warn("TS-Doriax: " .. tostring(info))
        end
    end)
end

function M.runToolchainUpdate(cfg, forceUpdate)
    if uiState.busySetup then
        return
    end
    config.save(cfg)
    uiState.busySetup = true
    uiState.logLines = {}
    uiState.message = forceUpdate and "Updating bundled TSTL toolchain..." or "Installing bundled TSTL toolchain..."

    compiler.stopAll()

    workspace.installToolchainAsync(cfg, forceUpdate, function(ok, info)
        uiState.busySetup = false
        local tcStatus = workspace.getToolchainStatus(true)
        if ok then
            uiState.message = "Toolchain ready: " .. tcStatus.label
            Editor.log("TS-Doriax toolchain ready: " .. tcStatus.label)
        else
            uiState.message = "Toolchain update failed: " .. tostring(info)
            Editor.error("TS-Doriax toolchain update failed: " .. tostring(info))
        end
        if workspace.isInitialized() then
            compiler.syncMode(cfg)
        end
    end, appendLog)
end

function M.runVscodeDebuggerInstall(cfg)
    if uiState.busyDebugger then
        return
    end
    uiState.busyDebugger = true
    uiState.message = "Installing bundled Doriax Debugger extension for VS Code..."
    workspace.installVscodeDebuggerAsync(cfg, function(ok, info)
        uiState.busyDebugger = false
        if ok then
            local target = type(info) == "table" and info.targetDir or "~/.vscode/extensions"
            uiState.message = "Installed Doriax Debugger to " .. tostring(target) .. ". Restart VS Code to activate."
            Editor.log("TS-Doriax: installed Doriax Debugger VS Code extension (" .. tostring(target) .. ").")
        else
            uiState.message = "Failed to install VS Code debugger: " .. tostring(info)
            Editor.error("TS-Doriax: " .. tostring(info))
        end
    end)
end

function M.openLuaToDtsTool()
    uiState.luaToolNonce = uiState.luaToolNonce + 1
    uiState.luaToolDefaultOpen = true
    Editor.openWindow(M.MAIN_WINDOW)
end

local function formatSuggestedImport(item, luaDir)
    local src = util.toPosix(tostring(item.source or "")):gsub("^%./", "")
    local isProjRel = src ~= "" and not src:match("^/") and not src:match("^%a:/") and not src:match("^%.%./")
    if isProjRel then
        local noExt = src:gsub("%.d%.lua$", ""):gsub("%.lua$", "")
        local normLua = util.toPosix(tostring(luaDir or ".")):gsub("^%./", ""):gsub("/+$", "")
        if normLua ~= "" and normLua ~= "." then
            local prefix = normLua .. "/"
            if noExt:sub(1, #prefix):lower() == prefix:lower() then
                noExt = noExt:sub(#prefix + 1)
            end
        end
        if noExt ~= "" then
            return noExt
        end
    end
    return tostring(item.moduleName or "")
end

function M.runLuaToDts(cfg)
    if uiState.busyLuaToDts then
        return
    end
    local inputPath = util.trim(uiState.luaToolInputPath)
    if inputPath == "" then
        uiState.luaToolResult = "Select a Lua / LuaLS file or folder first."
        return
    end
    local modeSpec = LUA_TOOL_MODES[uiState.luaToolModeIdx] or LUA_TOOL_MODES[1]
    local isFolder = uiState.luaToolInputKindIdx == 2
    uiState.busyLuaToDts = true
    uiState.luaToolResult = "Analyzing Lua declarations..."

    workspace.generateDtsFromLuaAsync(cfg, {
        input = inputPath,
        mode = modeSpec.id,
        moduleName = uiState.luaToolModuleName,
        outputName = isFolder and "" or uiState.luaToolOutputName,
        overwrite = uiState.luaToolOverwrite,
    }, function(ok, info)
        uiState.busyLuaToDts = false
        if ok and type(info) == "table" then
            local count = tonumber(info.generatedCount) or 0
            local skipped = tonumber(info.skippedCount) or 0
            local totals = type(info.totals) == "table" and info.totals or {}
            local lines = {
                string.format(
                    "Generated %d TS declaration file(s) in %s (%d class, %d enum, %d alias, %d fn, %d const).",
                    count,
                    tostring(info.outputDir or ".ts-doriax/types/lua-imports"),
                    tonumber(totals.classes) or 0,
                    tonumber(totals.enums) or 0,
                    tonumber(totals.aliases) or 0,
                    tonumber(totals.functions) or 0,
                    tonumber(totals.constants) or 0
                ),
            }
            if type(info.results) == "table" then
                for i = 1, math.min(#info.results, 6) do
                    local item = info.results[i]
                    local suffix
                    if item.mode == "module" then
                        suffix = " -> import from \"" .. formatSuggestedImport(item, uiState.engineLuaDir) .. "\""
                    else
                        suffix = " (global)"
                    end
                    if item.empty then
                        suffix = suffix .. " [no exported symbols found]"
                    end
                    lines[#lines + 1] = "  + " .. tostring(item.output) .. suffix
                end
                if #info.results > 6 then
                    lines[#lines + 1] = string.format("  ... and %d more file(s)", #info.results - 6)
                end
            end
            if skipped > 0 then
                lines[#lines + 1] = string.format("Skipped %d existing file(s) (non-generated or overwrite disabled).", skipped)
            end
            uiState.luaToolResult = table.concat(lines, "\n")
            Editor.log("TS-Doriax: " .. lines[1])
        else
            uiState.luaToolResult = "Generation failed: " .. tostring(info)
            Editor.warn("TS-Doriax Lua to TS Declarations: " .. tostring(info))
        end
    end)
end

local function inputPathField(label, value, isFolder)
    if type(UI.inputPath) == "function" then
        return UI.inputPath(label, value, isFolder == true)
    end
    return UI.inputText(label, value)
end

local function drawMainWindow(cfg)
    M.refreshSummary(false)
    local initialized = workspace.isInitialized()
    local tcStatus = workspace.getToolchainStatus(false)
    local dbgStatus = workspace.getVscodeDebuggerStatus(false)
    local cstate = compiler.state

    UI.text("Workspace: " .. (initialized and "Initialized" or "Not initialized"))
    UI.text("Toolchain: " .. tostring(tcStatus.label))
    UI.text("Compiler:  " .. tostring(cstate.status))
    UI.textDisabled("Src map: " .. tostring(uiState.engineLuaDir) .. "  ->  " .. workspace.scriptOutputRelPath())
    if cstate.lastEventTime ~= "" then
        UI.textDisabled(string.format(
            "Last build %s: %d file(s), %dms, %d error(s)",
            cstate.lastEventTime,
            cstate.lastFileCount,
            cstate.lastDurationMs,
            cstate.lastErrorCount
        ))
    end

    UI.separator()

    if not initialized then
        if UI.button(uiState.busySetup and "Initializing..." or "Setup TypeScript Environment") and not uiState.busySetup then
            M.runSetup(cfg, {})
        end
    else
        if UI.button(cstate.compiling and "Compiling..." or "Compile Project") and not cstate.compiling then
            compiler.compileAsync(cfg)
        end
        UI.sameLine()
        local watching = compiler.isWatchRunning()
        local watchBtnLabel = watching and "Pause Watch" or "Resume Watch"
        if UI.button(watchBtnLabel) then
            compiler.toggleWatch(cfg, true)
        end
        UI.sameLine()
        if UI.button("Open VS Code") then
            scripts.openInVscode(cfg)
        end
    end

    if tcStatus.state == "missing" then
        UI.spacing()
        UI.textWrapped("Bundled TSTL toolchain is missing (for example after git clone or Copy to Project).")
        if UI.button(uiState.busySetup and "Installing..." or "Install Bundled Toolchain") and not uiState.busySetup then
            M.runToolchainUpdate(cfg, false)
        end
    elseif tcStatus.state == "outdated" then
        UI.spacing()
        UI.textWrapped("Installed toolchain version differs from toolchain/package.json. Existing files are kept safe if update fails.")
        if UI.button(uiState.busySetup and "Updating..." or "Update Toolchain") and not uiState.busySetup then
            M.runToolchainUpdate(cfg, true)
        end
    end

    UI.separator()

    local changed
    cfg.debugSourceMap, changed = UI.checkbox("Generate source maps (TS debugging)", cfg.debugSourceMap)
    if changed then
        config.save(cfg)
        if initialized and not uiState.busySetup then
            M.runSetup(cfg, { updateSourceMap = true })
        end
    end

    cfg.showCompileLogs, changed = UI.checkbox("Show compile success & timing logs", cfg.showCompileLogs)
    if changed then
        config.save(cfg)
    end

    if UI.collapsingHeader("Debugging (Built-in & VS Code)", false) then
        UI.text("VS Code Extension: " .. tostring(dbgStatus.label))
        if not dbgStatus.isNewer then
            if UI.button(uiState.busyDebugger and "Installing..." or (dbgStatus.state == "installed" and "Reinstall Bundled VS Code Debugger" or "Install Bundled VS Code Debugger")) and not uiState.busyDebugger then
                M.runVscodeDebuggerInstall(cfg)
            end
        end
        UI.textWrapped("Tip: Bundles the official MIT doriax-debug extension for convenience. Once published on the VS Code Marketplace, installing the official Marketplace version is recommended for automatic updates.")
        UI.spacing()
        UI.textDisabled("Built-in Code Editor: set breakpoints directly in .ts files (F9 / gutter) and click Debug.")
        UI.textDisabled("VS Code: enable Editor Settings -> Desktop -> External Debugger, then press F5 in VS Code.")
    end

    local luaToolHeader = "Tools: Lua / LuaLS to TS Declarations##" .. tostring(uiState.luaToolNonce)
    if UI.collapsingHeader(luaToolHeader, uiState.luaToolDefaultOpen) then
        UI.textDisabled("Outputs TS declaration files to .ts-doriax/types/lua-imports/ without touching existing files.")

        local kindChanged
        uiState.luaToolInputKindIdx, kindChanged = UI.combo("Input type", uiState.luaToolInputKindIdx, LUA_TOOL_INPUT_KINDS)
        if kindChanged then
            uiState.luaToolResult = ""
        end

        local isFolder = uiState.luaToolInputKindIdx == 2
        local pathLabel = isFolder and "Source folder" or "Source Lua file"
        uiState.luaToolInputPath, changed = inputPathField(pathLabel, uiState.luaToolInputPath, isFolder)

        local modeLabels = {}
        for i, item in ipairs(LUA_TOOL_MODES) do
            modeLabels[i] = item.label
        end
        uiState.luaToolModeIdx, changed = UI.combo("Declaration mode", uiState.luaToolModeIdx, modeLabels)

        local modLabel = isFolder and "Module prefix (optional)" or "Module name (optional)"
        uiState.luaToolModuleName, changed = UI.inputText(modLabel, uiState.luaToolModuleName)
        if not isFolder then
            uiState.luaToolOutputName, changed = UI.inputText("Output name (optional)", uiState.luaToolOutputName)
        end

        uiState.luaToolOverwrite, changed = UI.checkbox("Overwrite previously generated TS declarations", uiState.luaToolOverwrite)

        if UI.button(uiState.busyLuaToDts and "Generating..." or "Generate TS Declarations") and not uiState.busyLuaToDts then
            M.runLuaToDts(cfg)
        end
        UI.sameLine()
        if UI.button("Clear") then
            uiState.luaToolInputPath = ""
            uiState.luaToolModuleName = ""
            uiState.luaToolOutputName = ""
            uiState.luaToolResult = ""
        end

        if uiState.luaToolResult ~= "" then
            UI.spacing()
            UI.textWrapped(uiState.luaToolResult)
        end
    end

    if UI.collapsingHeader("Workspace Maintenance", false) then
        UI.textWrapped("Create and attach .ts scripts directly via Resources -> New -> TypeScript or Entity -> Add Script.")
        UI.textDisabled("Tip: After changing Project Settings -> Directories (Lua directory), click Compile Project or Force Full Recompile if needed.")
        if UI.button(uiState.busySetup and "Working..." or (initialized and "Sync / Update Workspace" or "Initialize Workspace")) and not uiState.busySetup then
            M.runSetup(cfg, {})
        end
        UI.sameLine()
        if UI.button(cstate.compiling and "Compiling..." or "Force Full Recompile") and not cstate.compiling then
            if not initialized then
                uiState.message = "Initialize workspace first before compiling."
            else
                compiler.forceFullCompileAsync(cfg)
            end
        end
    end

    if UI.collapsingHeader("Advanced (User Settings)", false) then
        cfg.useScriptTemplate, changed = UI.checkbox("Use ts script template", cfg.useScriptTemplate)
        if changed then
            config.save(cfg)
            uiState.message = "Template preference saved. Click Project -> Reload Plugins to update the New Script template."
        end

        cfg.useSemicolons, changed = UI.checkbox("Use semicolons (template & VS Code)", cfg.useSemicolons)
        if changed then
            config.save(cfg)
            if initialized then
                M.runVscodeSemicolonsUpdate(cfg)
            end
            uiState.message = "Semicolon preference saved. Click Project -> Reload Plugins to update the New Script template."
        end

        cfg.enableCompileShortcut, changed = UI.checkbox("Enable Compile Project shortcut", cfg.enableCompileShortcut)
        if changed then
            config.save(cfg)
            uiState.message = "Shortcut setting saved. Click Project -> Reload Plugins to apply."
        end
        if cfg.enableCompileShortcut then
            cfg.compileShortcut, changed = UI.inputText("Compile shortcut", cfg.compileShortcut)
            if changed then
                config.save(cfg)
                uiState.message = "Compile shortcut updated. Click Project -> Reload Plugins to apply."
            end
            UI.textDisabled("Format: Ctrl/Alt/Shift + key (e.g. Ctrl+Shift+B). Reload Plugins after editing.")
        end

        cfg.nodePath, changed = inputPathField("Node executable", cfg.nodePath, false)
        if changed then
            config.save(cfg)
            if initialized and not compiler.state.watchPaused and not compiler.isWatchRunning() then
                compiler.startWatch(cfg, false)
            end
        end

        cfg.vscodePath, changed = inputPathField("VS Code executable", cfg.vscodePath, false)
        if changed then config.save(cfg) end

        local pmLabels = {}
        local pmIdx = 1
        for i, item in ipairs(config.PACKAGE_MANAGERS) do
            pmLabels[i] = item.label
            if item.id == cfg.pm then pmIdx = i end
        end
        local pmChanged
        pmIdx, pmChanged = UI.combo("Fallback package manager", pmIdx, pmLabels)
        if pmChanged then
            cfg.pm = config.PACKAGE_MANAGERS[pmIdx].id
            config.save(cfg)
        end
        UI.textDisabled("Used only when installing or updating the bundled TSTL toolchain.")

        if UI.button(uiState.busySetup and "Updating..." or "Reinstall / Update Toolchain") and not uiState.busySetup then
            M.runToolchainUpdate(cfg, true)
        end
        UI.sameLine()
        if UI.button("Reset Settings") then
            local reset = config.reset()
            for k, v in pairs(reset) do cfg[k] = v end
            compiler.syncMode(cfg)
            if initialized and not uiState.busySetup then
                M.runSetup(cfg, { updateSourceMap = true })
            end
            uiState.message = "Settings reset to defaults."
        end
    end

    if UI.collapsingHeader("About & Credits", false) then
        UI.text("TS-Doriax v" .. tostring(PLUGIN_VERSION))
        UI.textDisabled("Seamless TypeScriptToLua integration for Doriax Editor.")
        UI.spacing()

        if UI.button("Github") then
            util.openUrl(LINKS.pluginGithub)
        end
        UI.sameLine()
        if UI.button("TSTL Docs") then
            util.openUrl(LINKS.tstlDocs)
        end
        UI.sameLine()
        if UI.button("TSTL Config") then
            util.openUrl(LINKS.tstlConfig)
        end

        if UI.button("TSTL GitHub") then
            util.openUrl(LINKS.tstlGithub)
        end
        UI.sameLine()
        if UI.button("TypeScript") then
            util.openUrl(LINKS.typescript)
        end

        UI.spacing()
        UI.textDisabled("Open-Source Credits & Licenses:")
        UI.textDisabled("- TypeScript (Apache-2.0) — Microsoft")
        UI.textDisabled("- TypeScriptToLua / TSTL (MIT) — TypeScriptToLua Contributors")
        UI.textDisabled("- Doriax Debugger for VS Code (MIT) — Eduardo Doria & Contributors")
    end

    if #cstate.lastErrors > 0 then
        UI.separator()
        UI.text("TypeScript Errors (" .. tostring(cstate.lastErrorCount) .. "):")
        for i = 1, math.min(#cstate.lastErrors, 12) do
            local err = cstate.lastErrors[i]
            UI.textWrapped(tostring(err.text or err.message))
        end
    end

    if uiState.message ~= "" then
        UI.separator()
        UI.textWrapped(uiState.message)
    end

    if #uiState.logLines > 0 then
        UI.separator()
        UI.textDisabled("Setup Log")
        UI.textWrapped(table.concat(uiState.logLines, "\n"))
    end
end

function M.register(cfg)
    M.refreshSummary()
    Editor.addWindow(M.MAIN_WINDOW, function()
        drawMainWindow(cfg)
    end, false)
end

return M
