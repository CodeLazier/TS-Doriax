#!/usr/bin/env node
/**
 * Create a Doriax TSTL workspace with ready-to-use VS Code tasks and launch
 * configurations.
 *
 * Usage:
 *   node scripts/create_project.mjs --project C:\path\to\MyGame
 *   npm run create-project -- --project C:\path\to\MyGame
 */
import {
    copyFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const toolRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(toolRoot);
const args = process.argv.slice(2);

function valueAfter(flag) {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
}

const projectArg = valueAfter("--project") || valueAfter("-p");
const editorArg = valueAfter("--editor");
const installCommand = valueAfter("--install-command");
const buildCommand = valueAfter("--build-command");
const shouldOpen = args.includes("--open");
const debug = args.includes("--debug");
const install = !args.includes("--no-install");
const build = install && !args.includes("--no-build");
const withEditorPlugin = !args.includes("--no-editor-plugin");

if (!projectArg) {
    console.error("Usage: create-doriax-tstl --project <Doriax project> [--editor <doriax-editor.exe>] [--debug] [--open] [--no-install] [--no-build] [--no-editor-plugin] [--pm <npm|pnpm|yarn|bun>] [--install-command <command>] [--build-command <command>]");
    process.exit(2);
}

const project = resolve(projectArg);
const projectYaml = join(project, "project.yaml");
if (!existsSync(projectYaml)) {
    mkdirSync(project, { recursive: true });
    const name = basename(project).replace(/"/g, '\\"');
    writeFileSync(projectYaml, `name: "${name}"
canvasWidth: 1280
canvasHeight: 720
scalingMode: fitwidth
textureStrategy: none
maxAnisotropy: 4
vsync: true
windowMode: windowed
windowWidth: 1280
windowHeight: 720
windowResizable: true
luaDir: scripts
scenes: []
`);
    console.log(`Created Doriax project skeleton: ${project}`);
}

function luaDirFor(root) {
    const match = readFileSync(projectYaml, "utf8").match(/^\s*luaDir:\s*(.*?)\s*$/m);
    if (match) {
        const value = match[1].trim().replace(/^["']|["']$/g, "");
        if (value) return resolve(root, value);
    }
    return join(root, "lua");
}

const luaDir = luaDirFor(project);
const toolDir = join(project, "tstl");
if (existsSync(toolDir) && statSync(toolDir).isDirectory()) {
    console.error(`TSTL workspace already exists: ${toolDir}`);
    process.exit(1);
}

mkdirSync(join(toolDir, "src"), { recursive: true });
mkdirSync(join(toolDir, "scripts"), { recursive: true });
mkdirSync(join(toolDir, ".vscode"), { recursive: true });
mkdirSync(luaDir, { recursive: true });

const sourceDeclarations = join(toolRoot, "src", "doriax_tstl.d.ts");
const sourceModule = join(toolRoot, "src", "doriax_tstl.lua");
if (!existsSync(sourceDeclarations) || !existsSync(sourceModule)) {
    console.error("The TSTL declarations are missing. Run npm run sync-typings in the Doriax source checkout first.");
    process.exit(1);
}
copyFileSync(sourceDeclarations, join(toolDir, "src", "doriax_tstl.d.ts"));
copyFileSync(sourceModule, join(toolDir, "src", "doriax_tstl.lua"));

if (withEditorPlugin) {
    const pluginSource = join(toolRoot, "editor-plugin", "TS-Doriax");
    const pluginTarget = join(project, "plugins", "TS-Doriax");
    if (existsSync(pluginSource) && !existsSync(pluginTarget)) {
        mkdirSync(join(project, "plugins"), { recursive: true });
        cpSync(pluginSource, pluginTarget, { recursive: true });
        console.log(`Installed editor plugin: ${pluginTarget}`);
    }
}

function rel(from, to) {
    return relative(from, to).split(sep).join("/");
}

const outDir = rel(toolDir, luaDir) || ".";

function projectEditorPath(projectDir) {
    const launch = join(projectDir, ".vscode", "launch.json");
    if (existsSync(launch)) {
        const text = readFileSync(launch, "utf8");
        const match = text.match(/"program"\s*:\s*("(?:\\.|[^"\\])*")/);
        if (match) {
            try {
                const value = JSON.parse(match[1]);
                if (value && !value.includes("${")) {
                    const resolved = resolve(projectDir, value);
                    if (existsSync(resolved)) return resolved;
                }
            } catch {
                // JSONC file, fall through to the other detectors
            }
        }
    }

    const command = process.platform === "win32" ? "where" : "which";
    const found = spawnSync(command, ["doriax-editor"], { encoding: "utf8" });
    if (found.status === 0 && found.stdout) {
        const first = found.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
        if (first) return first;
    }

    const localBuild = join(repoRoot, "out", "build", "x64-Debug", "doriax-editor.exe");
    if (existsSync(localBuild)) return localBuild;
    return "C:/path/to/doriax-editor.exe";
}

const editor = resolve(
    editorArg ||
    process.env.DORIAX_EDITOR ||
    projectEditorPath(project)
);
if (!existsSync(editor)) {
    console.warn(`Warning: Doriax editor not found at ${editor}. Set doriax.tstl.editor in .vscode/settings.json.`);
}

writeFileSync(join(toolDir, "package.json"), JSON.stringify({
    name: "doriax-tstl-workspace",
    private: true,
    version: "0.1.0",
    description: "TypeScriptToLua workspace for a Doriax project",
    scripts: {
        build: "tstl && node scripts/copy_module.mjs",
        prewatch: "node scripts/copy_module.mjs",
        watch: "tstl --watch",
        clean: "node scripts/clean.mjs",
    },
    devDependencies: {
        typescript: "6.0.2",
        "typescript-to-lua": "1.37.5",
    },
}, null, 2) + "\n");

writeFileSync(join(toolDir, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
        target: "ES2023",
        module: "commonjs",
        moduleResolution: "node",
        ignoreDeprecations: "6.0",
        lib: ["ES2023"],
        types: [],
        strict: true,
        esModuleInterop: true,
        useDefineForClassFields: true,
        forceConsistentCasingInFileNames: true,
        noFallthroughCasesInSwitch: true,
        rootDir: "src",
        outDir,
        skipLibCheck: true,
        sourceMap: debug,
    },
    tstl: {
        luaTarget: "5.4",
        luaLibImport: "inline",
        noHeader: true,
        sourceMapTraceback: debug,
    },
    include: ["src/**/*.ts"],
    exclude: ["node_modules"],
}, null, 2) + "\n");

writeFileSync(join(toolDir, "src", "Box.ts"), `import { Object, RegisterEngineEvent, Scene, type LuaScript } from "./doriax_tstl";

class BoxScript implements LuaScript {
    scene!: Scene;
    entity!: number;

    speed = 10;
    isActive = true;

    properties = {
        speed: {
            name: "speed",
            displayName: "Speed",
            type: "Int",
            default: 10,
        },
        isActive: {
            name: "isActive",
            displayName: "Is Active",
            type: "Bool",
            default: true,
        },
    };

    obj?: Object;

    init() {
        RegisterEngineEvent(this, "onUpdate");
        this.obj = new Object(this.scene, this.entity);
    }

    onUpdate() {
        if (!this.isActive) return;
        this.obj?.setRotation(0, 1, 0);
    }
}

export = new BoxScript();
`);

writeFileSync(join(toolDir, "scripts", "copy_module.mjs"), `#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const toolRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const project = dirname(toolRoot);
const source = join(toolRoot, "src", "doriax_tstl.lua");

function luaDir(root) {
    const config = join(root, "project.yaml");
    if (existsSync(config)) {
        const match = readFileSync(config, "utf8").match(/^\\s*luaDir:\\s*(.*?)\\s*$/m);
        if (match) {
            const value = match[1].trim().replace(/^["']|["']$/g, "");
            if (value) return join(root, value);
        }
    }
    return join(root, "lua");
}

mkdirSync(luaDir(project), { recursive: true });
const output = join(luaDir(project), "doriax_tstl.lua");
copyFileSync(source, output);
console.log(\`Copied \${output}\`);

const rootCopy = join(project, "doriax_tstl.lua");
if (existsSync(rootCopy) && rootCopy !== output) {
    unlinkSync(rootCopy);
    console.log(\`Removed \${rootCopy}\`);
}
`);

writeFileSync(join(toolDir, "scripts", "clean.mjs"), `#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const toolRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const project = dirname(toolRoot);

function luaDir(root) {
    const config = join(root, "project.yaml");
    if (existsSync(config)) {
        const match = readFileSync(config, "utf8").match(/^\\s*luaDir:\\s*(.*?)\\s*$/m);
        if (match) {
            const value = match[1].trim().replace(/^["']|["']$/g, "");
            if (value) return join(root, value);
        }
    }
    return join(root, "lua");
}

function removeMaps(directory) {
    if (!existsSync(directory) || !statSync(directory).isDirectory()) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            removeMaps(path);
            continue;
        }
        if (!entry.name.endsWith(".lua.map")) continue;
        const luaFile = join(directory, entry.name.slice(0, -".map".length));
        if (!existsSync(luaFile)) continue;
        unlinkSync(path);
        console.log(\`Removed \${path}\`);
    }
}

removeMaps(luaDir(project));
rmSync(join(toolRoot, "dist"), { recursive: true, force: true });
console.log("Removed dist");
`);

if (debug) {
    writeFileSync(join(toolDir, "DEBUG.md"), `# TSTL debug preparation

This workspace was generated with \`--debug\`.

Enabled:

\`\`\`json
{
  "compilerOptions": { "sourceMap": true },
  "tstl": { "sourceMapTraceback": true }
}
\`\`\`

It produces \`.lua.map\` files next to the scripts. \`npm run clean\` removes
maps whose \`.lua\` counterpart exists.

## lldebugger

Doriax's engine-side Lua debugger integration is still pending. Keep
\`lldebugger.start()\` out of the script class constructor; the constructor runs
while the Doriax editor reads script properties, before any debugger session
exists.

When Doriax exposes the Lua debugger, this workspace is already prepared for
source maps. Add the debugger start in \`init()\` or behind an explicit host
capability check, never in the module constructor.
`);
}

writeFileSync(join(toolDir, ".vscode", "settings.json"), JSON.stringify({
    "js/ts.tsdk.path": "node_modules/typescript/lib",
    "js/ts.tsdk.promptToUseWorkspaceVersion": true,
    "files.exclude": { dist: true, ".generated": true },
    "doriax.tstl.editor": editor,
}, null, 2) + "\n");

writeFileSync(join(toolDir, ".vscode", "tasks.json"), JSON.stringify({
    version: "2.0.0",
    tasks: [
        {
            label: "TSTL: build",
            type: "shell",
            command: "npm",
            args: ["run", "build"],
            options: { cwd: "${workspaceFolder}" },
            problemMatcher: [],
            group: "build",
        },
        {
            label: "TSTL: watch",
            type: "shell",
            command: "npm",
            args: ["run", "watch"],
            options: { cwd: "${workspaceFolder}" },
            isBackground: true,
            problemMatcher: [],
            runOptions: { runOn: "folderOpen" },
            presentation: { reveal: "always", panel: "dedicated", clear: false },
        },
    ],
}, null, 2) + "\n");

writeFileSync(join(toolDir, ".vscode", "launch.json"), JSON.stringify({
    version: "0.2.0",
    configurations: [
        {
            name: "Doriax Editor (TSTL)",
            type: "cppvsdbg",
            request: "launch",
            program: editor,
            args: ["--project", "${workspaceFolder}/.."],
            cwd: "${workspaceFolder}/..",
            preLaunchTask: "TSTL: build",
        },
        {
            name: "Attach to Doriax Editor",
            type: "cppvsdbg",
            request: "attach",
            processId: "${command:pickProcess}",
        },
    ],
}, null, 2) + "\n");

writeFileSync(join(toolDir, ".vscode", "extensions.json"), JSON.stringify({
    recommendations: ["ms-vscode.cpptools"],
}, null, 2) + "\n");

const editorPluginSection = withEditorPlugin
    ? `## Editor plugin

\`TS-Doriax\` was installed in:

\`\`\`text
${join(project, "plugins", "TS-Doriax")}
\`\`\`

Trust the project when the editor asks, then use:

\`\`\`text
Plugins → TS-Doriax
\`\`\`

`
    : "";

writeFileSync(join(toolDir, "README.md"), `# Doriax TSTL workspace

Generated for:

\`\`\`text
${project}
\`\`\`

No Python is required. The checked-in declarations are ready to use.

## Setup

\`\`\`powershell
cd ${toolDir}
npm install
npm run build
\`\`\`

## VS Code

Open this \`tstl\` folder. The \`TSTL: watch\` task is configured with
\`runOn: folderOpen\`. VS Code asks once whether to allow automatic tasks;
choose Allow. \`task.allowAutomaticTasks\` is a User setting, not a workspace
setting. It writes:

\`\`\`text
${luaDir}
\`\`\`

The launch configuration runs:

\`\`\`text
${editor}
\`\`\`

with \`--project ${project}\`. If that path is wrong, edit
\`doriax.tstl.editor\` in \`.vscode/settings.json\`.

Attach the generated script in the Doriax editor:

\`\`\`text
${join(luaDir, "Box.lua")}
\`\`\`

${editorPluginSection}## Files

\`\`\`text
tstl/
  package.json
  tsconfig.json
  src/Box.ts
  src/doriax_tstl.d.ts
  src/doriax_tstl.lua
  scripts/copy_module.mjs
  scripts/clean.mjs
  .vscode/settings.json
  .vscode/tasks.json
  .vscode/launch.json
  .vscode/extensions.json
\`\`\`
`);

const userAgent = process.env.npm_config_user_agent || "";
const packageManager = valueAfter("--pm") ||
    (userAgent.startsWith("pnpm/") ? "pnpm" :
     userAgent.startsWith("yarn/") ? "yarn" :
     userAgent.startsWith("bun/") ? "bun" : "npm");

function runPackageManager(toolDirectory, ...commandArgs) {
    if (process.platform === "win32") {
        const executable = packageManager === "bun" ? "bun.exe" : `${packageManager}.cmd`;
        const command = `${executable} ${commandArgs.join(" ")}`;
        return spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command], {
            cwd: toolDirectory,
            stdio: "inherit",
        });
    }
    return spawnSync(packageManager, commandArgs, {
        cwd: toolDirectory,
        stdio: "inherit",
    });
}

function runShellCommand(toolDirectory, command) {
    if (process.platform === "win32") {
        return spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command], {
            cwd: toolDirectory,
            stdio: "inherit",
        });
    }
    return spawnSync("/bin/sh", ["-c", command], {
        cwd: toolDirectory,
        stdio: "inherit",
    });
}

if (install) {
    console.log(`Installing dependencies with ${packageManager}...`);
    const installResult = installCommand
        ? runShellCommand(toolDir, installCommand)
        : runPackageManager(toolDir, "install");
    if (installResult.error || installResult.status !== 0) {
        console.error(`Dependency install failed. Run "${installCommand || `${packageManager} install`}" in ${toolDir}.`);
        process.exitCode = 1;
    } else if (build) {
        console.log("Building starter script...");
        const buildResult = buildCommand
            ? runShellCommand(toolDir, buildCommand)
            : runPackageManager(toolDir, "run", "build");
        if (buildResult.error || buildResult.status !== 0) {
            console.error(`Initial build failed. Run "${buildCommand || `${packageManager} run build`}" in ${toolDir}.`);
            process.exitCode = 1;
        }
    }
}

console.log(`Created ${toolDir}`);
console.log(`Output directory: ${luaDir}`);
console.log(`Editor: ${editor}`);
console.log("");
console.log("Next:");
console.log(`  cd "${toolDir}"`);
if (!install) {
    console.log(`  ${packageManager} install`);
}
if (!install || !build) {
    console.log(`  ${packageManager} run build`);
}
console.log("");
console.log("Then open the tstl folder in VS Code.");

if (shouldOpen) {
    const child = spawn(process.env.VSCODE_BIN || "code", [toolDir], {
        detached: true,
        stdio: "ignore",
    });
    child.unref();
}
