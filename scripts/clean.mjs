#!/usr/bin/env node
import { existsSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const toolRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(toolRoot, "dist");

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
        console.log(`Removed ${path}`);
    }
}

removeMaps(dist);
rmSync(dist, { recursive: true, force: true });
console.log("Removed dist");
