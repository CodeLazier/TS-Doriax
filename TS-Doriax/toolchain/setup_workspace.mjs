#!/usr/bin/env node
/**
 * TS-Doriax one-click workspace setup, toolchain manager & VS Code debugger installer.
 *
 * Pure native architecture (Doriax Editor script types):
 * - TypeScript sources live directly inside the project's Lua directory (e.g. `.` or `scripts/`).
 * - Transpiled `.lua`, `.lua.map`, and `doriax_tstl.lua` are written into the hidden
 *   `.doriax/scripts/` folder (`Editor.scriptOutputPath()`), keeping the Resources panel clean.
 * - Writes root `tsconfig.json` (excluded from exports via `Editor.excludeFromExport`).
 * - Merges `.vscode/settings.json`, `.vscode/tasks.json`, and `.vscode/launch.json` without
 *   discarding Doriax Editor's existing C++ / DAP debug settings.
 * - Safely installs/updates the bundled `.toolchain/node_modules` with atomic rollback.
 * - Optionally installs the bundled MIT `doriax-debug` VS Code extension into `~/.vscode/extensions/`.
 */

import {
    copyFileSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const toolchainDir = dirname(__filename);
const pluginRoot = dirname(toolchainDir);
const EVENT_PREFIX = "__TS_DORIAX_EVENT__ ";

function toPosix(p) {
    return p.split(sep).join("/").replace(/\\/g, "/");
}

function relPosix(fromDir, targetPath) {
    return toPosix(relative(fromDir, targetPath)) || ".";
}

function emitEvent(payload) {
    process.stdout.write(EVENT_PREFIX + JSON.stringify(payload) + "\n");
}

function parseArgs(argv) {
    const opts = {
        project: "",
        luaDir: "",
        outDir: "",
        pm: "npm",
        sourceMap: true,
        updateSourceMap: false,
        semicolons: false,
        vscodeSemicolonsOnly: false,
        ensureToolchain: true,
        toolchainOnly: false,
        updateToolchain: false,
        installVscodeDebugger: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if ((arg === "--project" || arg === "-p") && i + 1 < argv.length) {
            opts.project = argv[++i];
        } else if (arg === "--lua-dir" && i + 1 < argv.length) {
            opts.luaDir = argv[++i];
        } else if (arg === "--out-dir" && i + 1 < argv.length) {
            opts.outDir = argv[++i];
        } else if (arg === "--pm" && i + 1 < argv.length) {
            opts.pm = argv[++i];
        } else if (arg === "--source-map" || arg === "--debug") {
            opts.sourceMap = true;
        } else if (arg === "--no-source-map") {
            opts.sourceMap = false;
        } else if (arg === "--update-source-map") {
            opts.updateSourceMap = true;
        } else if (arg === "--semicolons") {
            opts.semicolons = true;
        } else if (arg === "--vscode-semicolons-only") {
            opts.vscodeSemicolonsOnly = true;
        } else if (arg === "--no-ensure-toolchain") {
            opts.ensureToolchain = false;
        } else if (arg === "--toolchain-only") {
            opts.toolchainOnly = true;
        } else if (arg === "--update-toolchain") {
            opts.updateToolchain = true;
        } else if (arg === "--install-vscode-debugger") {
            opts.installVscodeDebugger = true;
        }
    }
    return opts;
}

function globalPluginLibraryDirs() {
    const dirs = [];
    if (process.platform === "win32") {
        if (process.env.APPDATA) {
            dirs.push(join(process.env.APPDATA, "Doriax", "plugins", "TS-Doriax"));
        }
    } else if (process.platform === "darwin") {
        dirs.push(join(homedir(), "Library", "Application Support", "Doriax", "plugins", "TS-Doriax"));
    } else {
        const xdg = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
        dirs.push(join(xdg, "doriax", "plugins", "TS-Doriax"));
    }
    return dirs;
}

function cleanSemver(ver) {
    return String(ver || "").trim().replace(/^[\^~=><\s]+/, "");
}

function readExpectedToolchainVersions() {
    const pkgPath = join(toolchainDir, "package.json");
    if (!existsSync(pkgPath)) return { ts: "", tstl: "" };
    try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        const deps = (pkg && pkg.dependencies) || {};
        return {
            ts: cleanSemver(deps.typescript || ""),
            tstl: cleanSemver(deps["typescript-to-lua"] || ""),
        };
    } catch {
        return { ts: "", tstl: "" };
    }
}

function readInstalledVersions(nmDir) {
    const readVer = (pkgName) => {
        const p = join(nmDir, pkgName, "package.json");
        if (!existsSync(p)) return "";
        try {
            return cleanSemver(JSON.parse(readFileSync(p, "utf8")).version || "");
        } catch {
            return "";
        }
    };
    return {
        ts: readVer("typescript"),
        tstl: readVer("typescript-to-lua"),
    };
}

function versionsMatch(expected, installed) {
    if (!installed.ts || !installed.tstl) return false;
    if (expected.ts && expected.ts !== installed.ts) return false;
    if (expected.tstl && expected.tstl !== installed.tstl) return false;
    return true;
}

function findBundledNodeModules(requireExactVersion = false) {
    const expected = readExpectedToolchainVersions();
    const candidates = [
        join(pluginRoot, ".toolchain", "node_modules"),
        ...globalPluginLibraryDirs().map((d) => join(d, ".toolchain", "node_modules")),
    ];
    for (const nm of candidates) {
        const installed = readInstalledVersions(nm);
        if (!installed.ts || !installed.tstl) continue;
        if (!requireExactVersion || versionsMatch(expected, installed)) {
            return nm;
        }
    }
    return "";
}

function hasSymlinkedCorePackages(nmDir) {
    for (const pkg of ["typescript", "typescript-to-lua"]) {
        try {
            const st = lstatSync(join(nmDir, pkg));
            if (st.isSymbolicLink()) return true;
        } catch {
            // Missing or unreadable — let downstream version check handle it
        }
    }
    return false;
}

function ensureBundledToolchain(pm, forceUpdate = false, localOnly = false) {
    const expected = readExpectedToolchainVersions();
    const localHiddenDir = join(pluginRoot, ".toolchain");
    const localNm = join(localHiddenDir, "node_modules");

    if (!forceUpdate) {
        if (localOnly) {
            const localInstalled = readInstalledVersions(localNm);
            if (versionsMatch(expected, localInstalled)) {
                return {
                    ok: true,
                    nodeModules: localNm,
                    installed: false,
                    versions: localInstalled,
                };
            }
        } else {
            const existing = findBundledNodeModules(true);
            if (existing) {
                return {
                    ok: true,
                    nodeModules: existing,
                    installed: false,
                    versions: readInstalledVersions(existing),
                };
            }
            const fallback = findBundledNodeModules(false);
            if (fallback) {
                return {
                    ok: true,
                    nodeModules: fallback,
                    installed: false,
                    outdated: true,
                    versions: readInstalledVersions(fallback),
                    expected,
                };
            }
        }
    }

    const srcPkg = join(toolchainDir, "package.json");
    if (!existsSync(srcPkg)) {
        return {
            ok: false,
            nodeModules: "",
            installed: false,
            error: `Missing toolchain manifest: ${srcPkg}`,
        };
    }

    const stagingDir = join(pluginRoot, ".toolchain-staging");
    const backupDir = join(pluginRoot, ".toolchain-backup");
    rmSync(stagingDir, { recursive: true, force: true });
    mkdirSync(stagingDir, { recursive: true });
    copyFileSync(srcPkg, join(stagingDir, "package.json"));

    const allowedPm = ["npm", "pnpm", "yarn", "bun"].includes(pm) ? pm : "npm";

    // Force a flat, non-symlinked node_modules layout so moving staging -> .toolchain
    // never leaves dangling Windows NTFS junctions or Yarn PnP virtual modules.
    if (allowedPm === "pnpm") {
        // .npmrc covers pnpm v7-v9; pnpm-workspace.yaml covers pnpm v10-v12+ and isolates from parent workspaces.
        writeFileSync(
            join(stagingDir, ".npmrc"),
            "node-linker=hoisted\nshamefully-hoist=true\nignore-workspace-root-check=true\n",
            "utf8"
        );
        writeFileSync(join(stagingDir, "pnpm-workspace.yaml"), "nodeLinker: hoisted\n", "utf8");
    } else if (allowedPm === "yarn") {
        // .yarnrc.yml forces standard node_modules on Yarn Berry (v2-v4); empty yarn.lock isolates from parent workspaces.
        writeFileSync(join(stagingDir, ".yarnrc.yml"), "nodeLinker: node-modules\n", "utf8");
        writeFileSync(join(stagingDir, "yarn.lock"), "", "utf8");
    } else if (allowedPm === "bun") {
        // bunfig.toml forces hoisted layout on Bun 1.2+ (older Bun versions safely ignore unknown keys).
        writeFileSync(join(stagingDir, "bunfig.toml"), "[install]\nlinker = \"hoisted\"\n", "utf8");
    }

    const installArgs =
        allowedPm === "npm"
            ? ["install", "--omit=dev", "--no-audit", "--no-fund"]
            : allowedPm === "pnpm"
              ? ["install", "--prod"]
              : allowedPm === "bun"
                ? ["install", "--production"]
                : ["install"];

    console.log(
        `[TS-Doriax] ${forceUpdate ? "Updating" : "Installing"} bundled TSTL toolchain ` +
            `(ts@${expected.ts || "latest"}, tstl@${expected.tstl || "latest"}) via ${allowedPm}...`
    );
    let res;
    if (process.platform === "win32") {
        const exe = allowedPm === "bun" ? "bun.exe" : `${allowedPm}.cmd`;
        res = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `${exe} ${installArgs.join(" ")}`], {
            cwd: stagingDir,
            encoding: "utf8",
        });
    } else {
        res = spawnSync(allowedPm, installArgs, {
            cwd: stagingDir,
            encoding: "utf8",
        });
    }

    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);

    const stagedNm = join(stagingDir, "node_modules");
    const stagedVers = readInstalledVersions(stagedNm);
    if (res.error || res.status !== 0 || !stagedVers.ts || !stagedVers.tstl) {
        rmSync(stagingDir, { recursive: true, force: true });
        return {
            ok: false,
            nodeModules: existsSync(localNm) ? localNm : "",
            installed: false,
            error: res.error
                ? res.error.message
                : `Package manager (${allowedPm}) exited with code ${res.status} or did not produce node_modules. Existing toolchain (if any) was preserved.`,
        };
    }

    mkdirSync(localHiddenDir, { recursive: true });
    rmSync(backupDir, { recursive: true, force: true });
    let backedUp = false;
    try {
        if (existsSync(localNm)) {
            renameSync(localNm, backupDir);
            backedUp = true;
        }
        // If a package manager still produced symlinks/junctions pointing inside stagingDir,
        // dereference into real directories so deleting stagingDir never breaks node_modules.
        if (hasSymlinkedCorePackages(stagedNm)) {
            cpSync(stagedNm, localNm, { recursive: true, dereference: true });
        } else {
            renameSync(stagedNm, localNm);
        }
        copyFileSync(srcPkg, join(localHiddenDir, "package.json"));
        const stagedLock = join(stagingDir, "package-lock.json");
        if (existsSync(stagedLock)) {
            copyFileSync(stagedLock, join(localHiddenDir, "package-lock.json"));
        }
        rmSync(stagingDir, { recursive: true, force: true });

        // Post-swap verification: confirm final .toolchain/node_modules is readable after stagingDir is gone.
        const finalVers = readInstalledVersions(localNm);
        if (!finalVers.ts || !finalVers.tstl) {
            throw new Error(
                `Installed packages became unreadable after moving to ${toPosix(localNm)} (broken symlinks or incomplete install).`
            );
        }
        if (backedUp) {
            rmSync(backupDir, { recursive: true, force: true });
        }
        return {
            ok: true,
            nodeModules: localNm,
            installed: true,
            versions: finalVers,
        };
    } catch (swapErr) {
        try {
            rmSync(localNm, { recursive: true, force: true });
            if (backedUp && existsSync(backupDir)) {
                renameSync(backupDir, localNm);
            }
        } catch {
            // Best-effort rollback
        }
        rmSync(stagingDir, { recursive: true, force: true });
        return {
            ok: false,
            nodeModules: existsSync(localNm) ? localNm : "",
            installed: false,
            error: `Failed to finalize toolchain directory: ${swapErr.message}. Previous toolchain preserved.`,
        };
    }
}

function compareSemver(a, b) {
    const pa = cleanSemver(a).split(".").map((n) => parseInt(n, 10) || 0);
    const pb = cleanSemver(b).split(".").map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length, 3);
    for (let i = 0; i < len; i++) {
        const va = pa[i] || 0;
        const vb = pb[i] || 0;
        if (va !== vb) return va > vb ? 1 : -1;
    }
    return 0;
}

function installBundledVscodeDebugger() {
    const srcDir = join(toolchainDir, "vscode-doriax");
    const srcPkgPath = join(srcDir, "package.json");
    if (!existsSync(srcPkgPath)) {
        return { ok: false, error: `Bundled VS Code debugger extension not found at ${srcDir}` };
    }
    let version = "0.1.0";
    try {
        const pkg = JSON.parse(readFileSync(srcPkgPath, "utf8"));
        if (pkg && pkg.version) version = String(pkg.version);
    } catch {
        // Keep default version
    }

    const extRoot = join(homedir(), ".vscode", "extensions");
    const targetName = `doriax.doriax-debug-${version}`;
    const targetDir = join(extRoot, targetName);

    try {
        mkdirSync(extRoot, { recursive: true });
        for (const entry of readdirSync(extRoot, { withFileTypes: true })) {
            if (entry.isDirectory() && entry.name.startsWith("doriax.doriax-debug-")) {
                const existingVer = entry.name.slice("doriax.doriax-debug-".length);
                if (compareSemver(existingVer, version) > 0) {
                    return {
                        ok: false,
                        error: `A newer version (v${existingVer}) of Doriax Debugger is already installed in VS Code. Keeping the newer version instead of downgrading to bundled v${version}.`,
                    };
                }
            }
        }
        for (const entry of readdirSync(extRoot, { withFileTypes: true })) {
            if (entry.isDirectory() && entry.name.startsWith("doriax.doriax-debug-") && entry.name !== targetName) {
                rmSync(join(extRoot, entry.name), { recursive: true, force: true });
            }
        }
        rmSync(targetDir, { recursive: true, force: true });
        cpSync(srcDir, targetDir, { recursive: true, force: true });
        return {
            ok: true,
            version,
            targetDir: toPosix(targetDir),
        };
    } catch (err) {
        return {
            ok: false,
            error: `Failed to install VS Code debugger extension: ${err.message}`,
        };
    }
}

function readProjectYamlLuaDir(projectRoot) {
    const yamlPath = join(projectRoot, "project.yaml");
    if (!existsSync(yamlPath)) return ".";
    try {
        const content = readFileSync(yamlPath, "utf8");
        const match = content.match(/^\s*luaDir:\s*(.*?)\s*$/m);
        if (match) {
            const val = match[1].trim().replace(/^["']|["']$/g, "");
            if (val) return val;
        }
    } catch {
        // Ignore parse failure
    }
    return ".";
}

function stripJsonc(text) {
    const src = String(text || "").replace(/^\uFEFF/, "");
    let noComments = "";
    let inString = false;
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        const next = src[i + 1];
        if (inString) {
            noComments += ch;
            if (ch === "\\" && i + 1 < src.length) {
                noComments += src[++i];
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
            noComments += ch;
        } else if (ch === "/" && next === "/") {
            i += 2;
            while (i < src.length && src[i] !== "\n" && src[i] !== "\r") i++;
            if (i < src.length) noComments += src[i];
        } else if (ch === "/" && next === "*") {
            i += 2;
            while (i + 1 < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++;
            i++;
        } else {
            noComments += ch;
        }
    }
    let out = "";
    inString = false;
    for (let i = 0; i < noComments.length; i++) {
        const ch = noComments[i];
        if (inString) {
            out += ch;
            if (ch === "\\" && i + 1 < noComments.length) {
                out += noComments[++i];
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
        } else if (ch === ",") {
            let j = i + 1;
            while (j < noComments.length && /\s/.test(noComments[j])) j++;
            if (noComments[j] === "}" || noComments[j] === "]") {
                continue;
            }
            out += ch;
        } else {
            out += ch;
        }
    }
    return out;
}

function readJsoncFile(filePath) {
    if (!existsSync(filePath)) {
        return { exists: false, ok: true, data: null, error: "" };
    }
    try {
        const data = JSON.parse(stripJsonc(readFileSync(filePath, "utf8")));
        if (!data || typeof data !== "object" || Array.isArray(data)) {
            return { exists: true, ok: false, data: null, error: "root value must be a JSON object" };
        }
        return { exists: true, ok: true, data, error: "" };
    } catch (err) {
        return { exists: true, ok: false, data: null, error: err.message };
    }
}

function readJsonSafe(filePath, fallback) {
    const res = readJsoncFile(filePath);
    return res.exists && res.ok ? res.data : fallback;
}

function writeFileIfChanged(filePath, text) {
    mkdirSync(dirname(filePath), { recursive: true });
    if (existsSync(filePath)) {
        try {
            if (readFileSync(filePath, "utf8") === text) return false;
        } catch {
            // Fall through
        }
    }
    writeFileSync(filePath, text, "utf8");
    return true;
}

function copyFileIfChanged(src, dst) {
    if (!existsSync(src)) return false;
    const buf = readFileSync(src);
    mkdirSync(dirname(dst), { recursive: true });
    if (existsSync(dst)) {
        try {
            if (readFileSync(dst).equals(buf)) return false;
        } catch {
            // Fall through
        }
    }
    writeFileSync(dst, buf);
    return true;
}

function readPluginVersion() {
    const yamlPath = join(pluginRoot, "doriax-plugin.yaml");
    if (!existsSync(yamlPath)) return "unknown";
    try {
        const content = readFileSync(yamlPath, "utf8");
        const match = content.match(/^\s*version:\s*(.*?)\s*$/m);
        if (match) {
            const val = match[1].trim().replace(/^["']|["']$/g, "");
            if (val) return val;
        }
    } catch {
        // Ignore parse failure
    }
    return "unknown";
}

function buildAgentsTsSection(pluginVersion) {
    const versionTag = pluginVersion && pluginVersion !== "unknown" ? `v${pluginVersion}` : "unknown";
    return [
        "<!-- BEGIN TS-DORIAX GENERATED CONTEXT -->",
        "<!-- This section is managed by the TS-Doriax plugin. Keep project-specific instructions outside these markers. -->",
        "",
        "## TS-Doriax/TS script support",
        "",
        `This project uses the **TS-Doriax** editor plugin (\`${versionTag}\`) powered by **TypeScriptToLua (TSTL)** to author Doriax Lua scripts in TypeScript.`,
        "",
        "### Workflow & generated Lua",
        "- **Write TypeScript only**: Create and edit `.ts` files inside the project's Lua script directory (`luaDir` in `project.yaml`, e.g. `.` or `scripts/`).",
        "- **Automatic transpilation**: While Doriax Editor is open, TS-Doriax runs a background incremental `--watch` daemon that automatically transpiles `.ts` sources into `.lua` (and `.lua.map` source maps when enabled) under `.doriax/scripts/`. Play (`beforePlay`) and Export (`beforeExport`) also enforce compilation before running or packaging.",
        "- **Do not edit generated Lua**: Never manually edit `.lua`, `.lua.map`, or `doriax_tstl.lua` inside `.doriax/scripts/` — they are generated artifacts and will be overwritten on the next compile. If Watch Mode is temporarily paused by the user, remind them to resume Watch Mode or run **Compile Project** after editing `.ts` files.",
        "",
        "### Engine API declarations & references",
        "- **Doriax TypeScript API declarations** (consult these first for exact class names, methods, properties, and enums):",
        "  - `.ts-doriax/types/doriax_tstl.d.ts` — full Doriax runtime API, `LuaScript`, `RegisterEngineEvent`, and operator-mapped value types.",
        "  - `.ts-doriax/types/lua_utils.d.ts` — global Lua helpers (`print`, `assert`).",
        "  - `.ts-doriax/types/lua-imports/` — optional TS declarations generated via **Plugins → TS-Doriax → Tools → Generate TS Declarations from Lua...** for third-party Lua modules or plugins.",
        "- **TypeScriptToLua (TSTL) documentation**:",
        "  - Getting Started & Language Guide: https://typescripttolua.github.io/docs/getting-started",
        "  - Configuration Options (`tstl` in `tsconfig.json`): https://typescripttolua.github.io/docs/configuration",
        "  - The `self` Parameter (`this: void` for Lua interop): https://typescripttolua.github.io/docs/the-self-parameter",
        "  - Compiler Annotations (`@customConstructor`, `@noSelf`, `LuaMultiReturn`, etc.): https://typescripttolua.github.io/docs/advanced/compiler-annotations",
        "",
        "### TypeScript script conventions",
        "- Entity scripts must live under `luaDir` (outside `.doriax/` and `.ts-doriax/`), implement `LuaScript` from `\"doriax_tstl\"`, declare `scene!: Scene` and `entity!: number`, register engine callbacks inside `init()` via `RegisterEngineEvent(this, \"onUpdate\")` (etc.), and export a single script instance with `export = new ClassName()`.",
        "- Expose inspector-editable fields via a `properties` array on the script class (e.g. `{ name: \"speed\", displayName: \"Rotation Speed\", type: \"float\", default: 300.0 }`).",
        "- Value types (`Vector2`, `Vector3`, `Vector4`, `Matrix4`, `Quaternion`, etc.) use TSTL operator-map methods such as `v.add(other)`, `v.sub(other)`, and `v.mul(scalar)`, which compile directly to native Lua arithmetic operators (`+`, `-`, `*`).",
        "- Access another Lua/TS script on an entity with `this.scene.findScript(entity, \"Name\")`, or wrap entities with engine classes like `new Object(this.scene, this.entity)`.",
        "- For third-party `.lua` libraries under `luaDir`, import using standard TypeScript `/` paths relative to `luaDir` (e.g. `import * as foo from \"scripts/foo\"` when `luaDir` is `.`); remember unannotated native Lua tables are 1-based.",
        "- Follow the project's semicolon setting in `.vscode/settings.json` (`typescript.format.semicolons`, default `remove` / no semicolons unless enabled).",
        "- **Runtime limitation**: Scripts execute inside Doriax's Lua 5.5 VM, not Node.js. Do not import Node.js built-in modules (`fs`, `path`, `http`, etc.) or browser DOM APIs; use Doriax APIs and pure TypeScript/TSTL-compatible modules.",
        "",
        "### Configuration & version control",
        "- `tsconfig.json` at the project root configures TypeScript and TSTL (`rootDir` tracks `luaDir`, `outDir` targets `.doriax/scripts`, `tstl.luaTarget` is `\"5.5\"`, and `tstl.noResolvePaths` includes `\"doriax_tstl\"`). Do not break these managed paths; if `luaDir` in `project.yaml` changes, run **Sync / Update Workspace** or **Compile Project** in **TS-Doriax Settings**.",
        "- Commit `tsconfig.json`, `.ts-doriax/types/`, `.ts` sources, and `AGENTS.md`. Do not commit `.doriax/` or `.ts-doriax/` runtime caches (`manifest.json`, `watch.lock`, `compile.lock`, `play.lock`, `node_modules/`).",
        "",
        "<!-- END TS-DORIAX GENERATED CONTEXT -->",
    ].join("\n");
}

function upsertAgentsMd(projectRoot) {
    const agentsPath = join(projectRoot, "AGENTS.md");
    const beginMarker = "<!-- BEGIN TS-DORIAX GENERATED CONTEXT -->";
    const endMarker = "<!-- END TS-DORIAX GENERATED CONTEXT -->";
    const section = buildAgentsTsSection(readPluginVersion());

    if (!existsSync(agentsPath)) {
        writeFileIfChanged(agentsPath, section + "\n");
        return;
    }

    const raw = readFileSync(agentsPath, "utf8");
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    const normalized = raw.replace(/\r\n/g, "\n");
    const beginIdx = normalized.indexOf(beginMarker);
    const endIdx = normalized.indexOf(endMarker);

    let next;
    if (beginIdx >= 0 && endIdx > beginIdx) {
        const before = normalized.slice(0, beginIdx);
        const after = normalized.slice(endIdx + endMarker.length);
        next = before + section + after;
    } else {
        const trimmed = normalized.replace(/\s+$/, "");
        next = trimmed.length > 0 ? trimmed + "\n\n" + section + "\n" : section + "\n";
    }

    if (!next.endsWith("\n")) {
        next += "\n";
    }
    const finalText = eol === "\r\n" ? next.replace(/\n/g, "\r\n") : next;
    writeFileIfChanged(agentsPath, finalText);
}

function appendGitignoreEntries(projectRoot) {
    const gitignorePath = join(projectRoot, ".gitignore");
    const entries = [
        ".ts-doriax/manifest.json",
        ".ts-doriax/watch.lock",
        ".ts-doriax/compile.lock",
        ".ts-doriax/play.lock",
        ".ts-doriax/node_modules/",
    ];
    let text = existsSync(gitignorePath) ? readFileSync(gitignorePath, "utf8") : "";
    let changed = false;
    for (const line of entries) {
        if (!text.includes(line)) {
            if (!changed) {
                if (text.length > 0 && !text.endsWith("\n")) text += "\n";
                text += "\n# TS-Doriax generated cache\n";
            }
            text += line + "\n";
            changed = true;
        }
    }
    if (changed) {
        writeFileSync(gitignorePath, text, "utf8");
    }
}

function normalizeRelDir(dir) {
    const clean = toPosix(String(dir || "").trim())
        .replace(/^\.\//, "")
        .replace(/\/+$/, "");
    return clean === "" ? "." : clean;
}

function parseJsonStrictSafe(filePath) {
    const text = readFileSync(filePath, "utf8");
    return JSON.parse(stripJsonc(text));
}

function mergeTsConfigSafely(tsconfigAbs, defaultDoc, managedTarget, prevManaged, opts) {
    if (!existsSync(tsconfigAbs)) {
        writeFileIfChanged(tsconfigAbs, JSON.stringify(defaultDoc, null, 2) + "\n");
        return { ok: true, created: true };
    }

    let current;
    try {
        current = parseJsonStrictSafe(tsconfigAbs);
        if (!current || typeof current !== "object" || Array.isArray(current)) {
            throw new Error("root value must be a JSON object");
        }
    } catch (err) {
        return {
            ok: false,
            conflicts: ["tsconfig.json (invalid JSON syntax)"],
            error: `Sync cancelled: existing tsconfig.json could not be parsed (${err.message}). Fix syntax manually so your settings are not overwritten.`,
        };
    }

    const co = current.compilerOptions && typeof current.compilerOptions === "object" ? { ...current.compilerOptions } : {};
    const tstl = current.tstl && typeof current.tstl === "object" ? { ...current.tstl } : {};
    const prev = prevManaged && typeof prevManaged === "object" ? prevManaged : {};
    const conflicts = [];

    const checkPathField = (label, currVal, prevVal, targetVal) => {
        if (currVal === undefined) return;
        const currNorm = normalizeRelDir(currVal);
        const targetNorm = normalizeRelDir(targetVal);
        if (currNorm === targetNorm) return;
        if (prevVal !== undefined && currNorm === normalizeRelDir(prevVal)) return;
        conflicts.push(`${label} (current: "${currVal}", expected: "${targetVal}")`);
    };

    checkPathField("compilerOptions.rootDir", co.rootDir, prev.rootDir, managedTarget.rootDir);
    checkPathField("compilerOptions.outDir", co.outDir, prev.outDir, managedTarget.outDir);

    const currPaths = co.paths && typeof co.paths === "object" ? { ...co.paths } : {};
    if (currPaths.doriax_tstl !== undefined) {
        const currStr = JSON.stringify(currPaths.doriax_tstl);
        const targetStr = JSON.stringify(managedTarget.doriaxTstlPaths);
        const prevStr = prev.doriaxTstlPaths !== undefined ? JSON.stringify(prev.doriaxTstlPaths) : null;
        if (currStr !== targetStr && currStr !== prevStr) {
            conflicts.push(`compilerOptions.paths.doriax_tstl (current: ${currStr}, expected: ${targetStr})`);
        }
    }

    if (!opts.updateSourceMap && co.sourceMap !== undefined) {
        if (Boolean(co.sourceMap) !== Boolean(managedTarget.sourceMap)) {
            if (prev.sourceMap === undefined || Boolean(co.sourceMap) !== Boolean(prev.sourceMap)) {
                conflicts.push(
                    `compilerOptions.sourceMap (current: ${co.sourceMap}, expected: ${managedTarget.sourceMap})`
                );
            }
        }
    }

    if (tstl.luaTarget !== undefined && String(tstl.luaTarget) !== String(managedTarget.luaTarget)) {
        if (prev.luaTarget === undefined || String(tstl.luaTarget) !== String(prev.luaTarget)) {
            conflicts.push(`tstl.luaTarget (current: "${tstl.luaTarget}", expected: "${managedTarget.luaTarget}")`);
        }
    }

    if (conflicts.length > 0) {
        return {
            ok: false,
            conflicts,
            error:
                "Sync cancelled: tsconfig.json contains manual overrides that conflict with TS-Doriax managed fields:\n  - " +
                conflicts.join("\n  - ") +
                "\nPlease reconcile these fields in tsconfig.json (or use an `extends` base config) and retry Sync / Update Workspace.",
        };
    }

    // Apply only TS-Doriax managed defaults & updates; preserve every user custom option.
    for (const [k, v] of Object.entries(defaultDoc.compilerOptions)) {
        if (co[k] === undefined) {
            co[k] = v;
        }
    }
    co.rootDir = managedTarget.rootDir;
    co.outDir = managedTarget.outDir;
    co.sourceMap = Boolean(managedTarget.sourceMap);
    currPaths.doriax_tstl = managedTarget.doriaxTstlPaths;
    co.paths = currPaths;

    for (const [k, v] of Object.entries(defaultDoc.tstl)) {
        if (tstl[k] === undefined) {
            tstl[k] = v;
        }
    }
    tstl.luaTarget = managedTarget.luaTarget;
    const noResolve = Array.isArray(tstl.noResolvePaths) ? [...tstl.noResolvePaths] : [];
    if (!noResolve.includes("doriax_tstl")) {
        noResolve.push("doriax_tstl");
    }
    tstl.noResolvePaths = noResolve;

    // Merge include: replace previously managed globs while keeping any user-added globs.
    const prevManagedInclude = new Set(Array.isArray(prev.include) ? prev.include : []);
    const existingInclude = Array.isArray(current.include) ? current.include : [];
    const userInclude = existingInclude.filter((item) => !prevManagedInclude.has(item));
    const mergedInclude = [];
    for (const item of [...managedTarget.include, ...userInclude]) {
        if (!mergedInclude.includes(item)) mergedInclude.push(item);
    }

    // Merge exclude: keep user exclusions and ensure required defaults without excluding .ts-doriax/types.
    const existingExclude = Array.isArray(current.exclude)
        ? current.exclude.map((e) => (e === ".ts-doriax" ? ".ts-doriax/node_modules" : e))
        : [];
    const mergedExclude = [...existingExclude];
    for (const item of defaultDoc.exclude) {
        if (!mergedExclude.includes(item)) mergedExclude.push(item);
    }

    const merged = {
        ...current,
        compilerOptions: co,
        tstl,
        include: mergedInclude,
        exclude: mergedExclude,
    };
    writeFileIfChanged(tsconfigAbs, JSON.stringify(merged, null, 2) + "\n");
    return { ok: true, created: false };
}

function main() {
    const opts = parseArgs(process.argv.slice(2));

    if (opts.installVscodeDebugger) {
        const res = installBundledVscodeDebugger();
        emitEvent({
            type: "vscode_debugger",
            ok: res.ok,
            version: res.version || "",
            targetDir: res.targetDir || "",
            error: res.error || "",
        });
        process.exit(res.ok ? 0 : 1);
    }

    if (opts.toolchainOnly) {
        const tc = ensureBundledToolchain(opts.pm, opts.updateToolchain, true);
        emitEvent({
            type: "toolchain",
            ok: tc.ok,
            installed: tc.installed,
            nodeModules: tc.nodeModules ? toPosix(tc.nodeModules) : "",
            versions: tc.versions || null,
            error: tc.error || "",
        });
        process.exit(tc.ok ? 0 : 1);
    }

    if (!opts.project) {
        emitEvent({ type: "fatal", message: "Missing required --project <dir> argument." });
        process.exit(2);
    }

    const projectRoot = resolve(opts.project);

    // Lightweight mode: only update VS Code semicolon formatting without touching tsconfig.json.
    if (opts.vscodeSemicolonsOnly) {
        const vscodeDir = join(projectRoot, ".vscode");
        mkdirSync(vscodeDir, { recursive: true });
        const settingsPath = join(vscodeDir, "settings.json");
        const parsed = readJsoncFile(settingsPath);
        if (parsed.exists && !parsed.ok) {
            emitEvent({
                type: "vscode_settings",
                ok: false,
                error: `Skipped .vscode/settings.json because it contains invalid JSON (${parsed.error}).`,
            });
            process.exit(1);
        }
        const vsSettings = parsed.exists ? parsed.data : {};
        const semiMode = opts.semicolons ? "insert" : "remove";
        vsSettings["typescript.format.semicolons"] = semiMode;
        vsSettings["javascript.format.semicolons"] = semiMode;
        writeFileIfChanged(settingsPath, JSON.stringify(vsSettings, null, 2) + "\n");
        emitEvent({ type: "vscode_settings", ok: true, semicolons: Boolean(opts.semicolons) });
        process.exit(0);
    }

    const luaDirRel = normalizeRelDir(opts.luaDir || readProjectYamlLuaDir(projectRoot) || ".");
    const outDirAbs = opts.outDir
        ? isAbsolute(opts.outDir)
            ? resolve(opts.outDir)
            : resolve(projectRoot, opts.outDir)
        : join(projectRoot, ".doriax", "scripts");
    const outDirRel = relPosix(projectRoot, outDirAbs);

    const luaDirAbs = resolve(projectRoot, luaDirRel);
    const hiddenDir = join(projectRoot, ".ts-doriax");
    const typesDir = join(hiddenDir, "types");

    mkdirSync(luaDirAbs, { recursive: true });
    mkdirSync(outDirAbs, { recursive: true });
    mkdirSync(typesDir, { recursive: true });

    // 1. Copy latest TypeScript declarations & Lua runtime helper into hidden directories
    copyFileIfChanged(
        join(toolchainDir, "types", "doriax_tstl.d.ts"),
        join(typesDir, "doriax_tstl.d.ts")
    );
    copyFileIfChanged(
        join(toolchainDir, "types", "doriax_script_extra.d.ts"),
        join(typesDir, "doriax_script_extra.d.ts")
    );
    copyFileIfChanged(
        join(toolchainDir, "types", "lua_utils.d.ts"),
        join(typesDir, "lua_utils.d.ts")
    );
    copyFileIfChanged(
        join(toolchainDir, "runtime", "doriax_tstl.lua"),
        join(outDirAbs, "doriax_tstl.lua")
    );

    // 2. Ensure bundled toolchain is ready
    let toolchainNodeModules = findBundledNodeModules();
    if (!toolchainNodeModules && opts.ensureToolchain) {
        const tc = ensureBundledToolchain(opts.pm);
        if (!tc.ok) {
            emitEvent({
                type: "setup",
                ok: false,
                error: tc.error || "Failed to install bundled TSTL toolchain.",
            });
            process.exit(1);
        }
        toolchainNodeModules = tc.nodeModules;
    }

    // 3. Merge or create project-root tsconfig.json without overwriting user customizations
    const tsconfigAbs = join(projectRoot, "tsconfig.json");
    const relRootDir = luaDirRel === "." ? "." : "./" + luaDirRel;
    const relOutDir = outDirRel.startsWith(".") ? outDirRel : "./" + outDirRel;
    const includeGlobs =
        luaDirRel === "."
            ? ["./**/*.ts", "./**/*.tsx", "./.ts-doriax/types/**/*.d.ts"]
            : [`${luaDirRel}/**/*.ts`, `${luaDirRel}/**/*.tsx`, "./.ts-doriax/types/**/*.d.ts"];

    const managedTarget = {
        rootDir: relRootDir,
        outDir: relOutDir,
        sourceMap: Boolean(opts.sourceMap),
        luaTarget: "5.5",
        doriaxTstlPaths: ["./.ts-doriax/types/doriax_tstl"],
        include: includeGlobs,
    };

    const defaultTsConfig = {
        compilerOptions: {
            target: "ES2023",
            module: "commonjs",
            moduleResolution: "node",
            ignoreDeprecations: "6.0",
            lib: ["ES2023"],
            types: [],
            paths: {
                doriax_tstl: managedTarget.doriaxTstlPaths,
            },
            strict: true,
            esModuleInterop: true,
            useDefineForClassFields: true,
            forceConsistentCasingInFileNames: true,
            noFallthroughCasesInSwitch: true,
            rootDir: managedTarget.rootDir,
            outDir: managedTarget.outDir,
            skipLibCheck: true,
            sourceMap: managedTarget.sourceMap,
        },
        tstl: {
            luaTarget: managedTarget.luaTarget,
            luaLibImport: "inline",
            noHeader: true,
            sourceMapTraceback: false,
            noResolvePaths: ["doriax_tstl"],
        },
        include: managedTarget.include,
        exclude: ["node_modules", ".doriax", ".ts-doriax/node_modules", "build", "dist", "plugins"],
    };

    const metaPath = join(hiddenDir, "workspace.json");
    const prevMeta = readJsonSafe(metaPath, {});
    const mergeResult = mergeTsConfigSafely(
        tsconfigAbs,
        defaultTsConfig,
        managedTarget,
        prevMeta.managedTsConfig,
        opts
    );
    if (!mergeResult.ok) {
        emitEvent({
            type: "setup",
            ok: false,
            conflict: true,
            conflicts: mergeResult.conflicts || [],
            error: mergeResult.error,
        });
        process.exit(1);
    }

    // 4. Write hidden workspace metadata for compile.mjs & future 3-way merges
    const workspaceMeta = {
        version: 2,
        luaDir: luaDirRel,
        outDir: outDirRel,
        tsconfigPath: "tsconfig.json",
        sourceMap: Boolean(opts.sourceMap),
        pluginRoot: toPosix(pluginRoot),
        managedTsConfig: managedTarget,
    };
    writeFileIfChanged(metaPath, JSON.stringify(workspaceMeta, null, 2) + "\n");

    // 5. Merge .vscode/settings.json, tasks.json & launch.json (non-destructive; never overwrite invalid JSON)
    const vscodeDir = join(projectRoot, ".vscode");
    mkdirSync(vscodeDir, { recursive: true });

    const settingsPath = join(vscodeDir, "settings.json");
    const parsedSettings = readJsoncFile(settingsPath);
    if (parsedSettings.exists && !parsedSettings.ok) {
        console.log(`[TS-Doriax] Warning: skipped .vscode/settings.json (invalid JSON: ${parsedSettings.error}).`);
    } else {
        const vsSettings = parsedSettings.exists ? parsedSettings.data : {};
        if (toolchainNodeModules) {
            vsSettings["typescript.tsdk"] = toPosix(join(toolchainNodeModules, "typescript", "lib"));
            vsSettings["typescript.enablePromptUseWorkspaceTsdk"] = true;
        }
        const semiMode = opts.semicolons ? "insert" : "remove";
        vsSettings["typescript.format.semicolons"] = semiMode;
        vsSettings["javascript.format.semicolons"] = semiMode;
        writeFileIfChanged(settingsPath, JSON.stringify(vsSettings, null, 2) + "\n");
    }

    const tasksPath = join(vscodeDir, "tasks.json");
    const parsedTasks = readJsoncFile(tasksPath);
    if (parsedTasks.exists && !parsedTasks.ok) {
        console.log(`[TS-Doriax] Warning: skipped .vscode/tasks.json (invalid JSON: ${parsedTasks.error}).`);
    } else {
        const tasksDoc = parsedTasks.exists ? parsedTasks.data : { version: "2.0.0", tasks: [] };
        if (!Array.isArray(tasksDoc.tasks)) tasksDoc.tasks = [];
        const compileScriptPosix = toPosix(join(toolchainDir, "compile.mjs"));
        const managedTasks = [
            {
                label: "TS-Doriax: Build",
                type: "shell",
                command: "node",
                args: [compileScriptPosix],
                options: { cwd: "${workspaceFolder}" },
                problemMatcher: ["$tsc"],
                group: { kind: "build", isDefault: true },
            },
            {
                label: "TS-Doriax: Watch",
                type: "shell",
                command: "node",
                args: [compileScriptPosix, "--watch", "--source", "vscode"],
                options: { cwd: "${workspaceFolder}" },
                isBackground: true,
                problemMatcher: ["$tsc-watch"],
                presentation: { reveal: "silent", panel: "dedicated", clear: false },
            },
        ];
        for (const mt of managedTasks) {
            const idx = tasksDoc.tasks.findIndex((t) => t && t.label === mt.label);
            if (idx >= 0) {
                tasksDoc.tasks[idx] = mt;
            } else {
                tasksDoc.tasks.push(mt);
            }
        }
        writeFileIfChanged(tasksPath, JSON.stringify(tasksDoc, null, 2) + "\n");
    }

    const launchPath = join(vscodeDir, "launch.json");
    const parsedLaunch = readJsoncFile(launchPath);
    if (parsedLaunch.exists && !parsedLaunch.ok) {
        console.log(`[TS-Doriax] Warning: skipped .vscode/launch.json (invalid JSON: ${parsedLaunch.error}).`);
    } else {
        const launchDoc = parsedLaunch.exists ? parsedLaunch.data : { version: "0.2.0", configurations: [] };
        if (!Array.isArray(launchDoc.configurations)) launchDoc.configurations = [];
        const existingLaunch = launchDoc.configurations.find(
            (c) => c && c.type === "doriax" && c.request === "launch"
        );
        if (existingLaunch) {
            if (existingLaunch.trust === undefined) {
                existingLaunch.trust = true;
            }
        } else {
            launchDoc.configurations.push({
                name: "Debug Scene (Doriax)",
                type: "doriax",
                request: "launch",
                trust: true,
            });
        }
        const existingAttach = launchDoc.configurations.find(
            (c) => c && c.type === "doriax" && c.request === "attach"
        );
        if (!existingAttach) {
            launchDoc.configurations.push({
                name: "Attach to Doriax",
                type: "doriax",
                request: "attach",
                port: 3675,
            });
        }
        writeFileIfChanged(launchPath, JSON.stringify(launchDoc, null, 2) + "\n");
    }

    // 6. Update .gitignore gently
    appendGitignoreEntries(projectRoot);

    // 7. Create or update the TS-Doriax section in project root AGENTS.md (outside Doriax's markers)
    upsertAgentsMd(projectRoot);

    emitEvent({
        type: "setup",
        ok: true,
        luaDir: luaDirRel,
        outDir: outDirRel,
        tsconfig: "tsconfig.json",
        toolchainReady: Boolean(toolchainNodeModules),
    });
}

main();
