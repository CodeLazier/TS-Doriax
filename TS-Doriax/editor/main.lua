-- TS-Doriax: pure native TypeScriptToLua integration for Doriax Editor.
-- Relies on Doriax's native script types, per-plugin hidden script output (`Editor.scriptOutputPath()`),
-- built-in syntax highlighting & breakpoints, `beforePlay` async build gate, and `beforeExport` verification.

local config = require("config")
local workspace = require("workspace")
local compiler = require("compiler")
local scripts = require("scripts")
local ui = require("ui")

local cfg = config.load()

-- 1. Register TypeScript syntax highlighting & built-in Code Editor breakpoint support.
if type(Editor.addLanguage) == "function" then
    Editor.addLanguage({
        name = "TypeScript",
        extensions = { ".ts", ".tsx" },
        keywords = {
            "abstract", "as", "async", "await", "break", "case", "catch", "class",
            "const", "continue", "debugger", "declare", "default", "delete", "do",
            "else", "enum", "export", "extends", "false", "finally", "for", "from",
            "function", "get", "if", "implements", "import", "in", "infer", "instanceof",
            "interface", "is", "keyof", "let", "module", "namespace", "new", "null",
            "of", "override", "private", "protected", "public", "readonly", "return",
            "satisfies", "set", "static", "super", "switch", "this", "throw", "true",
            "try", "type", "typeof", "undefined", "var", "void", "while", "yield",
        },
        types = {
            "any", "bigint", "boolean", "never", "number", "object", "string",
            "symbol", "unknown", "void", "Array", "Map", "Set", "Record",
            "Partial", "Required", "Readonly", "Promise", "LuaScript",
            "Engine", "Scene", "Object", "Entity", "Vector2", "Vector3", "Vector4",
            "Quaternion", "Matrix4", "Color", "Log",
        },
        lineComment = "//",
        blockComment = { "/*", "*/" },
        longStrings = { "`" },
    })
end

-- 2. Register .ts as a native first-class script type (Resources -> New, Add Script, ScriptComponent).
if type(Editor.addScriptType) == "function" then
    Editor.addScriptType({
        name = "TypeScript",
        extensions = { ".ts" },
        template = scripts.generateTemplate(cfg.useScriptTemplate, cfg.useSemicolons),
    })
end

-- 3. Keep TypeScript sources & tooling files out of exported game packages.
if type(Editor.excludeFromExport) == "function" then
    Editor.excludeFromExport({
        "*.ts",
        "*.tsx",
        "*.d.ts",
        "tsconfig.json",
        "package.json",
        "package-lock.json",
        "pnpm-lock.yaml",
        "yarn.lock",
        "bun.lock",
        "bun.lockb",
        "node_modules",
    })
end

-- 4. Provide custom icon & scene drag-drop attachment for .ts files (double-click uses Doriax's default opener).
Editor.addAssetType({
    name = "TypeScript",
    extensions = { ".ts", ".tsx" },
    icon = "icons/ts.png",
    shipSource = false,
    drop = function(path, drop)
        if not workspace.isInitialized() then
            Editor.warn("TS-Doriax: initialize workspace first (Plugins -> TS-Doriax Settings).")
            return
        end
        if drop and drop.entity then
            scripts.attachTsToEntity(path, drop.sceneId, drop.entity)
        end
    end,
})

-- 5. Register Settings window (Resources -> New & ScriptComponent handle script creation & attachment natively).
ui.register(cfg)

local function triggerCompile()
    if not workspace.isInitialized() then
        Editor.warn("TS-Doriax: workspace is not initialized yet. Opening settings window.")
        Editor.openWindow(ui.MAIN_WINDOW)
        return
    end
    compiler.compileAsync(cfg)
end

-- 6. Plugins menu items (window toggle is added automatically by Doriax; compile shortcut is optional).
local function registerCompileMenuItem()
    local shortcut = ""
    if cfg.enableCompileShortcut == true then
        shortcut = tostring(cfg.compileShortcut or ""):match("^%s*(.-)%s*$")
    end
    if shortcut ~= "" then
        local ok, err = pcall(Editor.addMenuItem, "TS-Doriax/Compile Project", triggerCompile, { shortcut = shortcut })
        if ok then
            return
        end
        Editor.warn("TS-Doriax: invalid or reserved compile shortcut \"" .. shortcut .. "\" (" .. tostring(err) .. "). Registering menu item without shortcut.")
    end
    Editor.addMenuItem("TS-Doriax/Compile Project", triggerCompile)
end

registerCompileMenuItem()

Editor.addMenuSeparator("TS-Doriax/")

Editor.addMenuItem("TS-Doriax/Open Project in VS Code", function()
    scripts.openInVscode(cfg)
end)

Editor.addMenuItem("TS-Doriax/Toggle Watch Mode", function()
    if not workspace.isInitialized() then
        Editor.warn("TS-Doriax: workspace is not initialized yet. Opening settings window.")
        Editor.openWindow(ui.MAIN_WINDOW)
        return
    end
    compiler.toggleWatch(cfg, true)
end)

Editor.addMenuSeparator("TS-Doriax/")
Editor.addMenuItem("TS-Doriax/Tools/Generate TS Declarations from Lua...", function()
    ui.openLuaToDtsTool()
end)

-- 7. Native build gates & play lifecycle hooks:
--    - beforePlay: waits for Editor.run after Code Editors auto-save; stops Play/Debug on error.
--    - playStarted / playStopped: protects generated Lua while playing and auto-compiles deferred edits on stop.
--    - beforeExport: synchronous compile check before packaging.
--    - projectClosed: stops background watch daemon and clears locks cleanly.
pcall(Editor.on, "beforePlay", function(_, mode)
    return compiler.compileForPlay(cfg, mode)
end)

pcall(Editor.on, "playStarted", function()
    compiler.onPlayStarted()
end)

pcall(Editor.on, "playStopped", function()
    compiler.onPlayStopped(cfg)
end)

Editor.on("beforeExport", function()
    return compiler.compileForExportSync(cfg)
end)

Editor.on("projectClosed", function()
    compiler.stopAll()
end)

-- 8. Silent startup activation: clear any stale play lock and run background --watch for initialized TS projects.
compiler.clearPlayLock()
if not Editor.isHeadless() and workspace.isInitialized() then
    compiler.startWatch(cfg, false)
end
