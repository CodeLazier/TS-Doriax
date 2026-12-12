#!/usr/bin/env node
// Developer-only: regenerate declarations from the Doriax binding sources.
// Customers do not need this script; the generated files are committed.
import { rmSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const toolRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(toolRoot);
const generated = join(toolRoot, ".generated");
const header = join(generated, "header", "engine_api_suggestions.h");
const overlay = join(generated, "overlay");
const luaApi = join(overlay, "lua-api", "doriax.lua");
const declarations = join(toolRoot, "src", "doriax_tstl.d.ts");
const moduleFile = join(toolRoot, "src", "doriax_tstl.lua");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

rmSync(generated, { recursive: true, force: true });
mkdirSync(join(generated, "header"), { recursive: true });
mkdirSync(overlay, { recursive: true });

function run(args) {
    const result = spawnSync(python, args, { cwd: repoRoot, stdio: "inherit" });
    if (result.error) {
        console.error(
            "Python was not found. It is only required to regenerate declarations from the engine sources; " +
            "the checked-in doriax_tstl.d.ts and doriax_tstl.lua are enough to build and run scripts."
        );
        process.exit(1);
    }
    if (result.status !== 0) process.exit(result.status ?? 1);
}

run([
    join(repoRoot, "generate_api_suggestions.py"),
    join(repoRoot, "engine", "core", "script", "binding"),
    header,
    join(repoRoot, "engine", "core"),
    overlay,
    "",
]);
run([
    join(repoRoot, "generate_tstl_declarations.py"),
    header,
    luaApi,
    declarations,
    moduleFile,
]);

console.log(`Updated ${declarations}`);
console.log(`Updated ${moduleFile}`);
