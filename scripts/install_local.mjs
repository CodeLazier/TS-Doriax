#!/usr/bin/env node
/**
 * Install TS-Doriax into the Doriax global plugin library (default) or a specific project.
 *
 * Usage:
 *   node scripts/install_local.mjs
 *   node scripts/install_local.mjs --project C:\path\to\MyGame
 */

import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const repoRoot = dirname(dirname(__filename));
const srcPlugin = join(repoRoot, "TS-Doriax");

function defaultLibraryRoot() {
    if (process.platform === "win32") {
        const appdata = process.env.APPDATA;
        if (!appdata) throw new Error("APPDATA environment variable is not set.");
        return join(appdata, "Doriax", "plugins");
    }
    if (process.platform === "darwin") {
        return join(homedir(), "Library", "Application Support", "Doriax", "plugins");
    }
    const xdg = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
    return join(xdg, "doriax", "plugins");
}

function parseArgs(argv) {
    const opts = { project: "" };
    for (let i = 0; i < argv.length; i++) {
        if ((argv[i] === "--project" || argv[i] === "-p") && i + 1 < argv.length) {
            opts.project = argv[++i];
        }
    }
    return opts;
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    const targetParent = opts.project
        ? join(resolve(opts.project), "plugins")
        : defaultLibraryRoot();
    const targetDir = join(targetParent, "TS-Doriax");

    if (!existsSync(join(srcPlugin, "doriax-plugin.yaml"))) {
        throw new Error(`Plugin source not found at ${srcPlugin}`);
    }

    mkdirSync(targetParent, { recursive: true });
    if (existsSync(targetDir)) {
        rmSync(targetDir, { recursive: true, force: true });
    }

    cpSync(srcPlugin, targetDir, { recursive: true, force: true });
    console.log(`[install] Installed TS-Doriax to: ${targetDir}`);
    if (!opts.project) {
        console.log("[install] Installed as a global Doriax library editor tool (runs automatically in every project without trust prompts).");
    } else {
        console.log("[install] Installed as a project plugin (trust the project when prompted by Doriax).");
    }
    console.log("[install] In an already open Doriax editor, click Project -> Reload Plugins to activate immediately.");
}

main();
