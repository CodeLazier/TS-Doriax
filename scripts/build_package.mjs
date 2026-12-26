#!/usr/bin/env node
/**
 * Build distributable TS-Doriax plugin archives:
 *   1. dist/TS-Doriax-v<version>.zip / .tar.gz      (Full offline bundle with .toolchain/node_modules)
 *   2. dist/TS-Doriax-lite-v<version>.zip / .tar.gz (Lightweight bundle; auto-installs toolchain on demand)
 *
 * Usage:
 *   node scripts/build_package.mjs
 *   node scripts/build_package.mjs --engine C:\path\to\doriax
 */

import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    statSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const repoRoot = dirname(dirname(__filename));
const pluginDir = join(repoRoot, "TS-Doriax");
const distDir = join(repoRoot, "dist");

function parseArgs(argv) {
    const opts = { engine: "", skipInstall: false, forceInstall: false };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--engine" && i + 1 < argv.length) {
            opts.engine = argv[++i];
        } else if (argv[i] === "--skip-install") {
            opts.skipInstall = true;
        } else if (argv[i] === "--force-install") {
            opts.forceInstall = true;
        }
    }
    return opts;
}

function readPluginVersion() {
    const yaml = readFileSync(join(pluginDir, "doriax-plugin.yaml"), "utf8");
    const m = yaml.match(/^\s*version:\s*([0-9.]+)\s*$/m);
    return m ? m[1] : "1.0.0";
}

function runChecked(cmd, args, cwd) {
    const res = spawnSync(cmd, args, { cwd, stdio: "inherit" });
    if (res.error || res.status !== 0) {
        throw new Error(`Command failed: ${cmd} ${args.join(" ")} (code=${res.status})`);
    }
}

function syncEngineDeclarations(engineRoot) {
    const vscodeSrc = join(engineRoot, "misc", "vscode-doriax");
    const vscodeDst = join(pluginDir, "toolchain", "vscode-doriax");
    if (existsSync(join(vscodeSrc, "package.json"))) {
        rmSync(vscodeDst, { recursive: true, force: true });
        cpSync(vscodeSrc, vscodeDst, { recursive: true, force: true });
        console.log("[build] Synced bundled vscode-doriax debugger extension.");
    }

    const bindingDir = join(engineRoot, "engine", "core", "script", "binding");
    const coreDir = join(engineRoot, "engine", "core");
    const apiGenScript = join(pluginDir, "toolchain", "generate_api_suggestions.py");
    const tstlGenScript = join(pluginDir, "toolchain", "generate_tstl_declarations.py");
    const outDts = join(pluginDir, "toolchain", "types", "doriax_tstl.d.ts");
    const outLua = join(pluginDir, "toolchain", "runtime", "doriax_tstl.lua");

    if (existsSync(bindingDir) && existsSync(apiGenScript)) {
        const tmpDir = join(distDir, ".decl-tmp");
        rmSync(tmpDir, { recursive: true, force: true });
        mkdirSync(tmpDir, { recursive: true });
        const headerOut = join(tmpDir, "engine_api_suggestions.h");
        const overlayDir = join(tmpDir, "overlay");
        console.log("[build] Generating full Lua API stubs via fixed-lua-api scanner...");
        runChecked("python", [apiGenScript, bindingDir, headerOut, coreDir, overlayDir], repoRoot);
        const luaApi = join(overlayDir, "lua-api", "doriax.lua");
        console.log("[build] Generating TSTL declarations...");
        runChecked("python", [tstlGenScript, headerOut, luaApi, outDts, outLua], repoRoot);
        rmSync(tmpDir, { recursive: true, force: true });
        return;
    }

    const header = join(engineRoot, "build", "generated", "engine_api_suggestions.h");
    const luaApi = join(engineRoot, "build", "engine-overlay", "lua-api", "doriax.lua");
    if (!existsSync(header) || !existsSync(luaApi)) {
        throw new Error(`Engine source bindings or build outputs not found under ${engineRoot}`);
    }
    console.log("[build] Regenerating declarations from engine build...");
    runChecked("python", [tstlGenScript, header, luaApi, outDts, outLua], repoRoot);
}

function cleanSemver(ver) {
    return String(ver || "").trim().replace(/^[\^~=><\s]+/, "");
}

function readJsonVersion(filePath, depKey) {
    if (!existsSync(filePath)) return "";
    try {
        const doc = JSON.parse(readFileSync(filePath, "utf8"));
        if (depKey) {
            return cleanSemver((doc.dependencies && doc.dependencies[depKey]) || "");
        }
        return cleanSemver(doc.version || "");
    } catch {
        return "";
    }
}

function ensureToolchainInstalled(forceInstall = false) {
    const hiddenDir = join(pluginDir, ".toolchain");
    const manifestPath = join(pluginDir, "toolchain", "package.json");
    const expectedTs = readJsonVersion(manifestPath, "typescript");
    const expectedTstl = readJsonVersion(manifestPath, "typescript-to-lua");
    const installedTs = readJsonVersion(join(hiddenDir, "node_modules", "typescript", "package.json"));
    const installedTstl = readJsonVersion(join(hiddenDir, "node_modules", "typescript-to-lua", "package.json"));

    const upToDate =
        !forceInstall &&
        installedTs &&
        installedTstl &&
        (!expectedTs || installedTs === expectedTs) &&
        (!expectedTstl || installedTstl === expectedTstl);

    if (upToDate) {
        console.log(`[build] Bundled toolchain up to date (tstl@${installedTstl}, ts@${installedTs}).`);
        return;
    }

    console.log(
        `[build] Syncing bundled dependencies into TS-Doriax/.toolchain ` +
            `(tstl: ${installedTstl || "none"} -> ${expectedTstl}, ts: ${installedTs || "none"} -> ${expectedTs})...`
    );
    const setupScript = join(pluginDir, "toolchain", "setup_workspace.mjs");
    runChecked(process.execPath, [setupScript, "--toolchain-only", "--update-toolchain"], repoRoot);
}

function createZipArchive(archivePath, excludePatterns) {
    if (existsSync(archivePath)) {
        rmSync(archivePath, { force: true });
    }
    if (process.platform === "win32") {
        // Windows 10/11 ships bsdtar which supports creating .zip via `-a -cf`.
        const args = ["-a", "-cf", archivePath];
        for (const pat of excludePatterns) {
            args.push("--exclude", pat);
        }
        args.push("TS-Doriax");
        runChecked("tar", args, repoRoot);
    } else {
        // Linux GNU tar does not create .zip archives; use standard `zip` on Unix/macOS.
        const args = ["-r", "-q", archivePath, "TS-Doriax"];
        if (excludePatterns.length > 0) {
            args.push("-x");
            for (const pat of excludePatterns) {
                if (pat.includes("/")) {
                    args.push(pat, `${pat}/*`);
                } else {
                    args.push(pat, `*/${pat}`);
                }
            }
        }
        runChecked("zip", args, repoRoot);
    }
    const sizeMb = (statSync(archivePath).size / (1024 * 1024)).toFixed(2);
    console.log(`[build] Created ${archivePath} (${sizeMb} MB)`);
}

function createTarGzArchive(archivePath, excludePatterns) {
    if (existsSync(archivePath)) {
        rmSync(archivePath, { force: true });
    }
    const args = ["-czf", archivePath];
    for (const pat of excludePatterns) {
        args.push("--exclude", pat);
    }
    args.push("TS-Doriax");
    runChecked("tar", args, repoRoot);
    const sizeMb = (statSync(archivePath).size / (1024 * 1024)).toFixed(2);
    console.log(`[build] Created ${archivePath} (${sizeMb} MB)`);
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.engine) {
        syncEngineDeclarations(resolve(opts.engine));
    }
    if (!opts.skipInstall) {
        ensureToolchainInstalled(opts.forceInstall);
    }

    mkdirSync(distDir, { recursive: true });
    const version = readPluginVersion();
    const fullZip = join(distDir, `TS-Doriax-v${version}.zip`);
    const fullTar = join(distDir, `TS-Doriax-v${version}.tar.gz`);
    const liteZip = join(distDir, `TS-Doriax-lite-v${version}.zip`);
    const liteTar = join(distDir, `TS-Doriax-lite-v${version}.tar.gz`);

    const commonExcludes = [
        "*.log",
        ".DS_Store",
        "Thumbs.db",
        "TS-Doriax/.toolchain-staging",
        "TS-Doriax/.toolchain-backup",
    ];
    const liteExcludes = [
        ...commonExcludes,
        "TS-Doriax/.toolchain",
    ];

    createZipArchive(fullZip, commonExcludes);
    createTarGzArchive(fullTar, commonExcludes);
    createZipArchive(liteZip, liteExcludes);
    createTarGzArchive(liteTar, liteExcludes);

    console.log("[build] Done.");
}

main();
