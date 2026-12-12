#!/usr/bin/env node
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const toolRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(toolRoot, "dist");
const args = process.argv.slice(2);
const projectIndex = args.findIndex((arg) => arg === "--project" || arg === "-p");
const projectArg = projectIndex >= 0 ? args[projectIndex + 1] : undefined;

if (!projectArg) {
    console.error("Usage: node scripts/sync_project.mjs --project <dir>");
    process.exit(2);
}
if (!existsSync(dist)) {
    console.error(`Missing ${dist}; run npm run build first.`);
    process.exit(1);
}
if (!existsSync(projectArg)) {
    console.error(`Missing project directory: ${projectArg}`);
    process.exit(1);
}

function projectLuaDir(root) {
    const config = join(root, "project.yaml");
    if (existsSync(config)) {
        const match = readFileSync(config, "utf8").match(/^\s*luaDir:\s*(.*?)\s*$/m);
        if (match) {
            const value = match[1].trim().replace(/^["']|["']$/g, "");
            if (value) return join(root, value);
        }
    }
    return join(root, "lua");
}

const luaDir = projectLuaDir(projectArg);
mkdirSync(luaDir, { recursive: true });
let copied = 0;
for (const name of readdirSync(dist)) {
    if (!name.endsWith(".lua")) continue;
    copyFileSync(join(dist, name), join(luaDir, name));
    console.log(`Copied ${name}`);
    copied += 1;
}
console.log(`Copied ${copied} Lua files to ${luaDir}`);
