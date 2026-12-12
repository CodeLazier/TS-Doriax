#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const toolRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(toolRoot, "src", "doriax_tstl.lua");
const outputDir = join(toolRoot, "dist");
const output = join(outputDir, "doriax_tstl.lua");

if (!existsSync(source)) {
    console.error(`Missing ${source}; run npm run sync-typings first.`);
    process.exit(1);
}

mkdirSync(outputDir, { recursive: true });
copyFileSync(source, output);
console.log(`Copied ${output}`);
