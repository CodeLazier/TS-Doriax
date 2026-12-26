-- TS-Doriax: script template helper, drag-drop native attach & VS Code launcher.

local util = require("util")
local workspace = require("workspace")

local M = {}

function M.generateTemplate(useTemplate, useSemicolons)
    if useTemplate == false then
        return ""
    end
    local s = useSemicolons and ";" or ""
    return string.format([[import {
    Engine,
    Object,
    RegisterEngineEvent,
    Scene,
    type LuaScript,
} from "doriax_tstl"%s

class $NAME implements LuaScript {
    scene!: Scene%s
    entity!: number%s

    properties = [
        { name: "speed", displayName: "Rotation Speed", type: "float", default: 300.0 },
        { name: "isActive", displayName: "Is Active", type: "bool", default: true },
    ]%s

    speed = 0%s
    isActive = true%s
    private obj!: Object%s
    private angle = 0%s

    init(): void {
        this.obj = new Object(this.scene, this.entity)%s
        RegisterEngineEvent(this, "onUpdate")%s
    }

    onUpdate(): void {
        if (!this.isActive) return%s
        this.angle += this.speed * Engine.deltatime%s
        this.obj.setRotation(0, this.angle, 0)%s
    }
}

export = new $NAME()%s
]], s, s, s, s, s, s, s, s, s, s, s, s, s, s)
end

local function inferClassName(tsProjRel)
    local absPath = util.joinPath(workspace.projectPath(), tsProjRel)
    local content = util.readFile(absPath)
    if content then
        local cls = content:match("class%s+([A-Za-z_][%w_]*)%s+implements%s+LuaScript")
            or content:match("class%s+([A-Za-z_][%w_]*)")
        if cls then
            return util.sanitizeIdentifier(cls, "NewScript")
        end
    end
    return util.sanitizeIdentifier(util.stripExtension(util.basename(tsProjRel)), "NewScript")
end

-- Native drop helper: attaches .ts files directly via Doriax's PluginScripts support.
function M.attachTsToEntity(tsProjRel, sceneId, entityId)
    local lower = util.toPosix(tsProjRel):lower()
    if lower:match("%.d%.ts$") or not lower:match("%.ts$") then
        Editor.warn("TS-Doriax: only .ts scripts can be attached to entities.")
        return false
    end

    local norm = util.toPosix(tsProjRel):gsub("^%./", "")
    local luaDir = workspace.getProjectLuaDir()
    if luaDir ~= "." and luaDir ~= "" then
        local prefix = luaDir .. "/"
        if norm:sub(1, #prefix):lower() ~= prefix:lower() then
            Editor.warn("TS-Doriax: scripts must be inside the project Lua directory (" .. luaDir .. ").")
            return false
        end
    end

    local className = inferClassName(norm)
    local args = {
        type = "lua",
        path = norm,
        class_name = className,
        entity_id = entityId,
    }
    if sceneId and sceneId ~= 0 then
        args.scene_id = sceneId
    end

    local res, msg = Editor.call("attach_script", args)
    if res then
        Editor.log("Attached " .. norm .. " (" .. className .. ") to entity " .. tostring(entityId) .. ".")
        return true
    end
    Editor.error("Failed to attach script: " .. tostring(msg))
    return false
end

function M.openInVscode(cfg, targetRelPath)
    local vscode = util.detectVscodeExecutable(cfg.vscodePath)
    local projectRoot = workspace.projectPath()
    local targetAbs = targetRelPath and targetRelPath ~= "" and util.joinPath(projectRoot, targetRelPath) or nil

    if util.isWindows() then
        if vscode ~= "" then
            local argv = { vscode, projectRoot }
            if targetAbs then
                argv[#argv + 1] = targetAbs
            end
            Editor.run(argv, function(_, code)
                if code ~= 0 and code ~= -1 then
                    Editor.warn("VS Code exited with code " .. tostring(code))
                end
            end)
            return true
        else
            local cmd = "code " .. util.quoteArg(projectRoot)
            if targetAbs then
                cmd = cmd .. " " .. util.quoteArg(targetAbs)
            end
            Editor.run(cmd, function(_, code)
                if code ~= 0 then
                    Editor.warn("Could not launch VS Code. Set VS Code path in Plugins -> TS-Doriax Settings -> Advanced.")
                end
            end)
            return true
        end
    else
        local argv = { vscode ~= "" and vscode or "code", projectRoot }
        if targetAbs then
            argv[#argv + 1] = targetAbs
        end
        Editor.run(argv, function(_, code)
            if code ~= 0 then
                Editor.warn("Could not launch VS Code (" .. tostring(argv[1]) .. ").")
            end
        end)
        return true
    end
end

return M
