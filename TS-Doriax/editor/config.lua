-- TS-Doriax: settings persistence using Doriax's built-in Editor.getSetting / Editor.setSetting.

local M = {}

M.PACKAGE_MANAGERS = {
    { id = "npm",  label = "npm" },
    { id = "pnpm", label = "pnpm" },
    { id = "yarn", label = "yarn" },
    { id = "bun",  label = "bun" },
}

function M.defaults()
    return {
        -- Project-scoped settings (stored in plugin-settings.json)
        debugSourceMap = true,

        -- User-scoped settings (stored in .doriax/user/plugin-settings.json)
        useScriptTemplate = true,
        useSemicolons = false,
        showCompileLogs = true,
        enableCompileShortcut = false,
        compileShortcut = "Ctrl+Shift+B",
        nodePath = "",
        vscodePath = "",
        pm = "npm",
    }
end

local projectKeys = {
    "debugSourceMap",
}

local userKeys = {
    "useScriptTemplate",
    "useSemicolons",
    "showCompileLogs",
    "enableCompileShortcut",
    "compileShortcut",
    "nodePath",
    "vscodePath",
    "pm",
}

function M.load()
    local cfg = M.defaults()
    for _, key in ipairs(projectKeys) do
        local ok, val = pcall(Editor.getSetting, key, cfg[key], "project")
        if ok and val ~= nil then
            cfg[key] = val
        end
    end
    for _, key in ipairs(userKeys) do
        local ok, val = pcall(Editor.getSetting, key, cfg[key], "user")
        if ok and val ~= nil then
            cfg[key] = val
        end
    end
    return cfg
end

function M.save(cfg)
    for _, key in ipairs(projectKeys) do
        pcall(Editor.setSetting, key, cfg[key], "project")
    end
    for _, key in ipairs(userKeys) do
        pcall(Editor.setSetting, key, cfg[key], "user")
    end
end

function M.reset()
    local cfg = M.defaults()
    M.save(cfg)
    return cfg
end

return M
