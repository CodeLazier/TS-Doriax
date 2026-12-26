#!/usr/bin/env node
/**
 * TS-Doriax unified TypeScriptToLua compiler runner (v2.0 pure native architecture).
 *
 * Features:
 * - Resolves bundled TypeScript & TypeScriptToLua from <plugin>/.toolchain/node_modules
 *   (with fallbacks to global plugin library and project-local node_modules).
 * - Compiles TypeScript scripts in the project's Lua directory into the hidden
 *   `.doriax/scripts/` folder (`Editor.scriptOutputPath()`), with standard v3 `.lua.map`
 *   source maps for native Doriax Code Editor & VS Code DAP debugging.
 * - Persistent `--watch` daemon built on ts.createWatchCompilerHost + tstl.Transpiler
 *   with cross-process lock deduplication (`.ts-doriax/watch.lock`).
 * - Fast `--compile-if-stale` freshness verification for `beforePlay` and `beforeExport`.
 * - Keeps `.doriax/scripts/doriax_tstl.lua` synchronized automatically.
 * - Emits single-line JSON events prefixed with "__TS_DORIAX_EVENT__ " for Editor.run onLine parsing.
 */

import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    unlinkSync,
    watch,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

const __filename = fileURLToPath(import.meta.url);
const toolchainDir = dirname(__filename);
const pluginRoot = dirname(toolchainDir);
const EVENT_PREFIX = "__TS_DORIAX_EVENT__ ";
const SLOW_COMPILE_THRESHOLD_MS = 2000;
const IGNORED_DIRS = new Set(["node_modules", "build", "dist", "plugins"]);

function startSlowWatchdog(thresholdMs = SLOW_COMPILE_THRESHOLD_MS) {
    let worker = null;
    try {
        const ms = Math.max(50, Number(thresholdMs) || SLOW_COMPILE_THRESHOLD_MS);
        const code = `
import { writeSync } from "node:fs";
setTimeout(() => {
    try {
        writeSync(1, ${JSON.stringify(EVENT_PREFIX + JSON.stringify({ type: "compiling_slow" }) + "\n")});
    } catch {}
    process.exit(0);
}, ${ms});
`;
        worker = new Worker(code, { eval: true });
        worker.unref();
    } catch {
        worker = null;
    }
    return () => {
        if (worker) {
            const w = worker;
            worker = null;
            w.terminate().catch(() => {});
        }
    };
}

function toPosix(p) {
    return p.split(sep).join("/").replace(/\\/g, "/");
}

function relPosix(fromDir, targetPath) {
    return toPosix(relative(fromDir, targetPath));
}

function parseArgs(argv) {
    const opts = {
        project: "",
        config: "",
        luaDir: "",
        outDir: "",
        source: "cli",
        watch: false,
        strictExport: false,
        compileIfStale: false,
        checkFresh: false,
        force: false,
        tstlArgs: [],
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if ((arg === "--project" || arg === "-p") && i + 1 < argv.length) {
            opts.project = argv[++i];
        } else if ((arg === "--config" || arg === "-c") && i + 1 < argv.length) {
            opts.config = argv[++i];
        } else if (arg === "--lua-dir" && i + 1 < argv.length) {
            opts.luaDir = argv[++i];
        } else if (arg === "--out-dir" && i + 1 < argv.length) {
            opts.outDir = argv[++i];
        } else if (arg === "--source" && i + 1 < argv.length) {
            opts.source = argv[++i];
        } else if (arg === "--watch" || arg === "-w") {
            opts.watch = true;
        } else if (arg === "--strict-export") {
            opts.strictExport = true;
        } else if (arg === "--compile-if-stale") {
            opts.compileIfStale = true;
        } else if (arg === "--check-fresh") {
            opts.checkFresh = true;
        } else if (arg === "--force") {
            opts.force = true;
        } else {
            opts.tstlArgs.push(arg);
        }
    }
    return opts;
}

function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return Boolean(err && err.code === "EPERM");
    }
}

function acquireWatchLock(projectRoot, source, tsconfigAbs) {
    const lockPath = join(projectRoot, ".ts-doriax", "watch.lock");
    mkdirSync(dirname(lockPath), { recursive: true });

    if (existsSync(lockPath)) {
        try {
            const existing = JSON.parse(readFileSync(lockPath, "utf8"));
            if (existing && existing.pid && existing.pid !== process.pid && isPidAlive(existing.pid)) {
                return { acquired: false, existing, lockPath };
            }
        } catch {
            // Corrupted lock file; overwrite safely
        }
    }

    const record = {
        pid: process.pid,
        source: source || "cli",
        tsconfig: relPosix(projectRoot, tsconfigAbs),
        startedAt: new Date().toISOString(),
    };
    writeFileSync(lockPath, JSON.stringify(record, null, 2) + "\n", "utf8");

    const release = () => {
        try {
            if (!existsSync(lockPath)) return;
            const current = JSON.parse(readFileSync(lockPath, "utf8"));
            if (current && current.pid === process.pid) {
                unlinkSync(lockPath);
            }
        } catch {
            // Ignore cleanup race
        }
    };

    process.once("exit", release);
    process.once("SIGINT", () => {
        release();
        process.exit(0);
    });
    process.once("SIGTERM", () => {
        release();
        process.exit(0);
    });

    return { acquired: true, record, lockPath, release };
}

function emitEvent(payload) {
    process.stdout.write(EVENT_PREFIX + JSON.stringify(payload) + "\n");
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

function resolveToolchainPackages(projectRoot) {
    const candidates = [
        join(pluginRoot, ".toolchain", "node_modules"),
        join(pluginRoot, "toolchain", "node_modules"),
        join(pluginRoot, "node_modules"),
        ...globalPluginLibraryDirs().map((d) => join(d, ".toolchain", "node_modules")),
        join(projectRoot, ".ts-doriax", "node_modules"),
        join(projectRoot, "node_modules"),
    ].filter(Boolean);

    for (const nmDir of candidates) {
        const tsPkg = join(nmDir, "typescript", "package.json");
        const tstlPkg = join(nmDir, "typescript-to-lua", "package.json");
        if (existsSync(tsPkg) && existsSync(tstlPkg)) {
            const req = createRequire(join(nmDir, "_resolver.cjs"));
            const ts = req(join(nmDir, "typescript"));
            const tstl = req(join(nmDir, "typescript-to-lua"));
            const tstlTsconfig = req(join(nmDir, "typescript-to-lua", "dist", "cli", "tsconfig.js"));
            const tstlOptions = req(join(nmDir, "typescript-to-lua", "dist", "CompilerOptions.js"));
            return { nmDir, ts, tstl, tstlTsconfig, tstlOptions };
        }
    }
    return null;
}

function normalizeRelDir(dir) {
    const clean = toPosix(String(dir || "").trim())
        .replace(/^\.\//, "")
        .replace(/\/+$/, "");
    return clean === "" ? "." : clean;
}

function readProjectYamlLuaDir(projectRoot) {
    const yamlPath = join(projectRoot, "project.yaml");
    if (!existsSync(yamlPath)) return ".";
    try {
        const content = readFileSync(yamlPath, "utf8");
        const match = content.match(/^\s*luaDir:\s*(.*?)\s*$/m);
        if (match) {
            const val = match[1].trim().replace(/^["']|["']$/g, "");
            if (val) return normalizeRelDir(val);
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

function syncTsConfigLuaDirIfDrifted(projectRoot, tsconfigAbs, currentLuaDirRel, outDirRel) {
    if (!tsconfigAbs || !existsSync(tsconfigAbs)) return false;
    const expectedRootDir = currentLuaDirRel === "." ? "." : "./" + currentLuaDirRel;
    const expectedInclude =
        currentLuaDirRel === "."
            ? ["./**/*.ts", "./**/*.tsx", "./.ts-doriax/types/**/*.d.ts"]
            : [`${currentLuaDirRel}/**/*.ts`, `${currentLuaDirRel}/**/*.tsx`, "./.ts-doriax/types/**/*.d.ts"];
    let parsed;
    try {
        parsed = JSON.parse(stripJsonc(readFileSync(tsconfigAbs, "utf8")));
    } catch {
        return false;
    }
    if (!parsed || typeof parsed !== "object") return false;
    const metaPath = join(projectRoot, ".ts-doriax", "workspace.json");
    const meta = readWorkspaceMeta(projectRoot);
    const prevManaged = (meta && meta.managedTsConfig) || {};
    const co = (parsed.compilerOptions = parsed.compilerOptions || {});
    let changed = false;

    const currRootNorm = normalizeRelDir(co.rootDir || ".");
    const expectedRootNorm = normalizeRelDir(expectedRootDir);
    const prevRootNorm = prevManaged.rootDir !== undefined ? normalizeRelDir(prevManaged.rootDir) : null;

    // Respect user-customized rootDir if it differs from both target and last plugin-managed value.
    if (currRootNorm !== expectedRootNorm && (prevRootNorm === null || currRootNorm === prevRootNorm)) {
        co.rootDir = expectedRootDir;
        changed = true;
    }

    const prevManagedInclude = new Set(Array.isArray(prevManaged.include) ? prevManaged.include : []);
    const existingInclude = Array.isArray(parsed.include) ? parsed.include : [];
    const userInclude = existingInclude.filter((item) => !prevManagedInclude.has(item));
    const mergedInclude = [];
    for (const item of [...expectedInclude, ...userInclude]) {
        if (!mergedInclude.includes(item)) mergedInclude.push(item);
    }
    if (JSON.stringify(existingInclude) !== JSON.stringify(mergedInclude)) {
        parsed.include = mergedInclude;
        changed = true;
    }

    if (Array.isArray(parsed.exclude) && parsed.exclude.includes(".ts-doriax")) {
        parsed.exclude = parsed.exclude.map((e) => (e === ".ts-doriax" ? ".ts-doriax/node_modules" : e));
        changed = true;
    }
    if (changed) {
        writeFileAtomic(tsconfigAbs, JSON.stringify(parsed, null, 2) + "\n");
        meta.version = 2;
        meta.luaDir = currentLuaDirRel;
        meta.outDir = outDirRel;
        meta.tsconfigPath = relPosix(projectRoot, tsconfigAbs);
        meta.managedTsConfig = {
            ...prevManaged,
            rootDir: expectedRootDir,
            include: expectedInclude,
        };
        writeFileAtomic(metaPath, JSON.stringify(meta, null, 2) + "\n");
    }
    return changed;
}

function readWorkspaceMeta(projectRoot) {
    const metaPath = join(projectRoot, ".ts-doriax", "workspace.json");
    if (!existsSync(metaPath)) return {};
    try {
        return JSON.parse(readFileSync(metaPath, "utf8")) || {};
    } catch {
        return {};
    }
}

function locateTsConfig(projectRoot, opts, meta) {
    if (opts.config) {
        return isAbsolute(opts.config) ? opts.config : resolve(projectRoot, opts.config);
    }
    const candidates = [
        meta.tsconfigPath ? resolve(projectRoot, meta.tsconfigPath) : "",
        join(projectRoot, "tsconfig.json"),
    ].filter(Boolean);
    for (const c of candidates) {
        if (existsSync(c)) return c;
    }
    return "";
}

function readManifest(manifestPath) {
    if (!existsSync(manifestPath)) return null;
    try {
        return JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
        return null;
    }
}

function sleepSyncMs(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        // Brief busy wait only on rare Windows rename contention
    }
}

function writeFileAtomic(filePath, content) {
    mkdirSync(dirname(filePath), { recursive: true });
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    writeFileSync(tmpPath, buf);
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            renameSync(tmpPath, filePath);
            return;
        } catch (err) {
            lastErr = err;
            if (err && (err.code === "EPERM" || err.code === "EBUSY" || err.code === "EACCES")) {
                sleepSyncMs(15 * (attempt + 1));
                continue;
            }
            break;
        }
    }
    try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
        // Ignore cleanup failure
    }
    // Fallback direct write if atomic rename still failed under extreme lock contention
    if (lastErr) {
        writeFileSync(filePath, buf);
    }
}

function writeFileIfChanged(filePath, content, forceWrite = false) {
    mkdirSync(dirname(filePath), { recursive: true });
    const nextBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    if (!forceWrite && existsSync(filePath)) {
        try {
            const prevBuf = readFileSync(filePath);
            if (prevBuf.equals(nextBuf)) {
                return false;
            }
        } catch {
            // Fall through to overwrite
        }
    }
    writeFileAtomic(filePath, nextBuf);
    return true;
}

function syncRuntimeModule(outDirAbs, projectRoot) {
    const srcModule = join(toolchainDir, "runtime", "doriax_tstl.lua");
    if (!existsSync(srcModule)) return { path: null, changed: false };
    const destModule = join(outDirAbs, "doriax_tstl.lua");
    const content = readFileSync(srcModule);
    const changed = writeFileIfChanged(destModule, content);
    return { path: relPosix(projectRoot, destModule), changed };
}

function collectSourceSnapshot(sourceRootAbs, projectRoot, tsconfigAbs) {
    const files = {};
    const recordFile = (absPath) => {
        if (!absPath || !existsSync(absPath)) return;
        try {
            const st = statSync(absPath);
            if (st.isFile()) {
                files[relPosix(projectRoot, absPath)] = {
                    mtimeMs: Math.floor(st.mtimeMs),
                    size: st.size,
                };
            }
        } catch {
            // Ignore transient stat error
        }
    };

    recordFile(tsconfigAbs);
    recordFile(join(projectRoot, "package.json"));

    // Include synced engine & generated third-party Lua type declarations recursively
    // so adding or updating `.ts-doriax/types/lua-imports/*.d.ts` invalidates freshness cache.
    const typesDir = join(projectRoot, ".ts-doriax", "types");
    const walkTypes = (dir) => {
        if (!existsSync(dir)) return;
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                walkTypes(full);
            } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".d.ts")) {
                recordFile(full);
            }
        }
    };
    walkTypes(typesDir);

    function walk(dir) {
        if (!existsSync(dir)) return;
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) continue;
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile()) {
                const lower = entry.name.toLowerCase();
                // Include .ts, .tsx, and project-local custom .d.ts files
                if (lower.endsWith(".ts") || lower.endsWith(".tsx")) {
                    recordFile(full);
                }
            }
        }
    }
    walk(sourceRootAbs);
    return files;
}

function isManifestFresh(manifest, currentSnapshot, projectRoot, outDirAbs) {
    if (!manifest || manifest.ok !== true || !manifest.sources || !Array.isArray(manifest.generatedFiles)) {
        return false;
    }
    const prevKeys = Object.keys(manifest.sources).sort();
    const currKeys = Object.keys(currentSnapshot).sort();
    if (prevKeys.length !== currKeys.length) return false;
    for (let i = 0; i < prevKeys.length; i++) {
        const k = prevKeys[i];
        if (k !== currKeys[i]) return false;
        const a = manifest.sources[k];
        const b = currentSnapshot[k];
        if (!a || !b || a.mtimeMs !== b.mtimeMs || a.size !== b.size) return false;
    }
    for (const relOut of manifest.generatedFiles) {
        if (!existsSync(resolve(projectRoot, relOut))) return false;
    }
    if (!existsSync(join(outDirAbs, "doriax_tstl.lua"))) return false;
    return true;
}

function formatDiagnostic(ts, diagnostic, projectRoot) {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    const code = diagnostic.code;
    const category =
        diagnostic.category === ts.DiagnosticCategory.Error
            ? "error"
            : diagnostic.category === ts.DiagnosticCategory.Warning
              ? "warning"
              : "info";
    if (diagnostic.file && diagnostic.start !== undefined) {
        const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
        const relFile = relPosix(projectRoot, diagnostic.file.fileName);
        return {
            category,
            code,
            file: relFile,
            line: line + 1,
            col: character + 1,
            message,
            text: `${relFile}(${line + 1},${character + 1}): ${category} TS${code}: ${message}`,
        };
    }
    return {
        category,
        code,
        file: "",
        line: 0,
        col: 0,
        message,
        text: `${category} TS${code}: ${message}`,
    };
}

function computeExpectedOutputs(program, options, projectRoot, sourceRootAbs, outDirAbs) {
    const fileMap = {};
    const expectedFiles = new Set();
    const rootDir = options.rootDir ? resolve(options.rootDir) : sourceRootAbs;
    const outDir = options.outDir ? resolve(options.outDir) : outDirAbs;
    const outExt = options.extension
        ? options.extension.startsWith(".")
            ? options.extension
            : "." + options.extension
        : ".lua";

    if (options.luaBundle) {
        const absBundle = isAbsolute(options.luaBundle)
            ? options.luaBundle
            : resolve(outDir, options.luaBundle);
        expectedFiles.add(relPosix(projectRoot, absBundle));
        return { fileMap, expectedFiles };
    }

    for (const sf of program.getSourceFiles()) {
        if (sf.isDeclarationFile) continue;
        const absSrc = resolve(sf.fileName);
        const lower = absSrc.toLowerCase();
        if (!lower.endsWith(".ts") && !lower.endsWith(".tsx")) continue;
        const relFromRoot = relative(rootDir, absSrc);
        if (!relFromRoot || relFromRoot.startsWith("..")) continue;
        const ext = extname(relFromRoot);
        const luaRelFromOut = relFromRoot.slice(0, -ext.length) + outExt;
        const absLua = resolve(outDir, luaRelFromOut);
        const relSrcProj = relPosix(projectRoot, absSrc);
        const relLuaProj = relPosix(projectRoot, absLua);
        fileMap[relSrcProj] = relLuaProj;
        expectedFiles.add(relLuaProj);
        if (options.sourceMap) {
            expectedFiles.add(relLuaProj + ".map");
        }
    }
    return { fileMap, expectedFiles };
}

function cleanupStaleOutputs(prevManifest, expectedSet, projectRoot, outDirAbs) {
    const removed = [];
    if (!prevManifest || !Array.isArray(prevManifest.generatedFiles)) {
        return removed;
    }
    const outDirNorm = resolve(outDirAbs);
    const outDirPrefix = outDirNorm.endsWith(sep) ? outDirNorm : outDirNorm + sep;
    for (const oldRel of prevManifest.generatedFiles) {
        if (expectedSet.has(oldRel)) continue;
        const absOld = resolve(projectRoot, oldRel);
        if (!absOld.startsWith(outDirPrefix)) continue;
        if (absOld === join(outDirNorm, "doriax_tstl.lua")) continue;
        if (existsSync(absOld)) {
            try {
                unlinkSync(absOld);
                removed.push(oldRel);
                let parent = dirname(absOld);
                while (parent !== outDirNorm && parent.startsWith(outDirPrefix)) {
                    const remaining = readdirSync(parent);
                    if (remaining.length === 0) {
                        rmSync(parent, { recursive: true, force: true });
                        parent = dirname(parent);
                    } else {
                        break;
                    }
                }
            } catch {
                // Ignore unlink race
            }
        }
    }
    return removed;
}

function saveManifest(manifestPath, data) {
    writeFileAtomic(manifestPath, JSON.stringify(data, null, 2) + "\n");
}

function runPostEmitBookkeeping({
    ts,
    program,
    options,
    diagnostics,
    writtenRelFiles,
    runtimeSync: preSyncedRuntime,
    projectRoot,
    sourceRootAbs,
    outDirAbs,
    tsconfigAbs,
    manifestPath,
    mode,
    durationMs,
}) {
    const runtimeSync = preSyncedRuntime || syncRuntimeModule(outDirAbs, projectRoot);
    const prevManifest = readManifest(manifestPath);
    const { fileMap, expectedFiles } = computeExpectedOutputs(
        program,
        options,
        projectRoot,
        sourceRootAbs,
        outDirAbs
    );
    const removed = cleanupStaleOutputs(prevManifest, expectedFiles, projectRoot, outDirAbs);
    const formatted = diagnostics.map((d) => formatDiagnostic(ts, d, projectRoot));
    const errors = formatted.filter((d) => d.category === "error");
    const warnings = formatted.filter((d) => d.category === "warning");
    const ok = errors.length === 0;
    const sources = collectSourceSnapshot(sourceRootAbs, projectRoot, tsconfigAbs);

    const manifest = {
        version: 2,
        ok,
        mode,
        timestamp: new Date().toISOString(),
        durationMs,
        luaDir: relPosix(projectRoot, sourceRootAbs) || ".",
        outDir: relPosix(projectRoot, outDirAbs),
        tsconfig: relPosix(projectRoot, tsconfigAbs),
        runtimeModule: runtimeSync.path,
        generatedFiles: Array.from(expectedFiles).sort(),
        fileMap,
        sources,
        errorCount: errors.length,
        errors: errors.slice(0, 50),
    };
    saveManifest(manifestPath, manifest);

    const payload = {
        type: "build",
        mode,
        ok,
        errorCount: errors.length,
        warningCount: warnings.length,
        errors: errors.slice(0, 30),
        warnings: warnings.slice(0, 20),
        written: writtenRelFiles,
        removed,
        runtimeUpdated: runtimeSync.changed,
        fileCount: Object.keys(fileMap).length,
        durationMs,
    };
    emitEvent(payload);
    return { ok, errors, warnings, payload };
}

function runOnce(env, ctx) {
    const { ts, tstl, tstlTsconfig } = env;
    const { projectRoot, sourceRootAbs, outDirAbs, tsconfigAbs, manifestPath, strictExport, force, commandLineOptions } = ctx;
    const startMs = Date.now();
    const stopWatchdog = startSlowWatchdog(SLOW_COMPILE_THRESHOLD_MS);

    try {
        const configParseResult = tstlTsconfig.parseConfigFileWithSystem(tsconfigAbs, commandLineOptions);
        const configDiagnostics = ts.getConfigFileParsingDiagnostics(configParseResult);
        const options = configParseResult.options;
        const rootNames = configParseResult.fileNames;

        const realTsFiles = rootNames.filter((f) => {
            const lower = f.toLowerCase();
            return (lower.endsWith(".ts") || lower.endsWith(".tsx")) && !lower.endsWith(".d.ts");
        });
        const fatalConfigErrors = configDiagnostics.filter(
            (d) => d.category === ts.DiagnosticCategory.Error && d.code !== 18003
        );

        if (realTsFiles.length === 0 && fatalConfigErrors.length === 0) {
            const runtimeSync = syncRuntimeModule(outDirAbs, projectRoot);
            const prevManifest = readManifest(manifestPath);
            const removed = cleanupStaleOutputs(prevManifest, new Set(), projectRoot, outDirAbs);
            const sources = collectSourceSnapshot(sourceRootAbs, projectRoot, tsconfigAbs);
            const durationMs = Date.now() - startMs;
            stopWatchdog();
            saveManifest(manifestPath, {
                version: 2,
                ok: true,
                mode: strictExport ? "export" : "once",
                timestamp: new Date().toISOString(),
                durationMs,
                luaDir: relPosix(projectRoot, sourceRootAbs) || ".",
                outDir: relPosix(projectRoot, outDirAbs),
                tsconfig: relPosix(projectRoot, tsconfigAbs),
                runtimeModule: runtimeSync.path,
                generatedFiles: [],
                fileMap: {},
                sources,
                errorCount: 0,
                errors: [],
            });
            emitEvent({
                type: "build",
                mode: strictExport ? "export" : "once",
                ok: true,
                errorCount: 0,
                warningCount: 0,
                errors: [],
                warnings: [],
                written: [],
                removed,
                runtimeUpdated: runtimeSync.changed,
                fileCount: 0,
                durationMs,
            });
            return 0;
        }

        const program = ts.createProgram({
            rootNames,
            options,
            projectReferences: configParseResult.projectReferences,
            configFileParsingDiagnostics: configDiagnostics,
        });

        const preEmitDiagnostics = ts.getPreEmitDiagnostics(program);
        const written = [];
        const customWriteFile = (fileName, data) => {
            if (writeFileIfChanged(fileName, data, Boolean(force))) {
                written.push(relPosix(projectRoot, fileName));
            }
        };

        // Ensure doriax_tstl.lua exists on disk before emitting user scripts so editors
        // watching newly written .lua files never race on require("doriax_tstl").
        const runtimeSync = syncRuntimeModule(outDirAbs, projectRoot);
        const { diagnostics: transpileDiagnostics } = new tstl.Transpiler().emit({
            program,
            writeFile: customWriteFile,
        });

        const allDiagnostics = ts
            .sortAndDeduplicateDiagnostics([...preEmitDiagnostics, ...transpileDiagnostics])
            .filter((d) => d.code !== 18003);

        stopWatchdog();
        const result = runPostEmitBookkeeping({
            ts,
            program,
            options,
            diagnostics: allDiagnostics,
            writtenRelFiles: written,
            runtimeSync,
            projectRoot,
            sourceRootAbs,
            outDirAbs,
            tsconfigAbs,
            manifestPath,
            mode: strictExport ? "export" : "once",
            durationMs: Date.now() - startMs,
        });

        return result.ok ? 0 : 1;
    } finally {
        stopWatchdog();
    }
}

function runWatch(env, ctx) {
    const { ts, tstl, tstlTsconfig, tstlOptions } = env;
    const { projectRoot, outDirAbs, tsconfigAbs, manifestPath, source, commandLineOptions } = ctx;
    const outDirRel = relPosix(projectRoot, outDirAbs);

    const lock = acquireWatchLock(projectRoot, source, tsconfigAbs);
    if (!lock.acquired) {
        const existingSource = (lock.existing && lock.existing.source) || "unknown";
        const existingPid = (lock.existing && lock.existing.pid) || 0;
        const msg = `Watch daemon already running (PID ${existingPid}, source=${existingSource}). Skipping duplicate --watch.`;
        if (source !== "editor") {
            console.log(`[TS-Doriax] ${msg}`);
        }
        emitEvent({
            type: "watch_deduped",
            ok: true,
            pid: existingPid,
            source: existingSource,
            message: msg,
        });
        process.exit(0);
    }

    emitEvent({
        type: "watch_started",
        pid: process.pid,
        source: source || "cli",
        tsconfig: relPosix(projectRoot, tsconfigAbs),
        luaDir: relPosix(projectRoot, ctx.sourceRootAbs) || ".",
        outDir: outDirRel,
    });

    // Follow live luaDir changes in project.yaml via non-recursive parent-directory watch
    // + debounce so atomic replace saves (temp file + rename) never break watching on
    // Windows, macOS, or Linux, with zero polling and zero subdirectory overhead.
    let yamlWatcher = null;
    let yamlDebounceTimer = null;
    const yamlPath = join(projectRoot, "project.yaml");
    if (existsSync(yamlPath)) {
        try {
            const syncFromProjectYaml = () => {
                if (!existsSync(yamlPath)) return;
                const liveLuaDir = readProjectYamlLuaDir(projectRoot);
                const nextRoot = resolve(projectRoot, liveLuaDir);
                if (syncTsConfigLuaDirIfDrifted(projectRoot, tsconfigAbs, liveLuaDir, outDirRel)) {
                    ctx.sourceRootAbs = nextRoot;
                    emitEvent({ type: "luadir_changed", luaDir: liveLuaDir });
                }
            };
            yamlWatcher = watch(projectRoot, { recursive: false }, (_eventType, filename) => {
                if (filename && String(filename).toLowerCase() !== "project.yaml") {
                    return;
                }
                if (yamlDebounceTimer) {
                    clearTimeout(yamlDebounceTimer);
                }
                yamlDebounceTimer = setTimeout(() => {
                    yamlDebounceTimer = null;
                    try {
                        syncFromProjectYaml();
                    } catch {
                        // Ignore transient read race during atomic rename
                    }
                }, 150);
                if (yamlDebounceTimer.unref) {
                    yamlDebounceTimer.unref();
                }
            });
            yamlWatcher.on("error", () => {});
            yamlWatcher.unref();
            process.once("exit", () => {
                if (yamlDebounceTimer) clearTimeout(yamlDebounceTimer);
                try {
                    yamlWatcher.close();
                } catch {
                    // Ignore close errors on exit
                }
            });
        } catch {
            yamlWatcher = null;
        }
    }

    let activeStopWatchdog = null;
    let watchCompileStartMs = 0;

    const beginWatchCompile = () => {
        if (!watchCompileStartMs) {
            watchCompileStartMs = Date.now();
        }
        if (!activeStopWatchdog) {
            activeStopWatchdog = startSlowWatchdog(SLOW_COMPILE_THRESHOLD_MS);
        }
    };
    const endWatchCompile = () => {
        if (activeStopWatchdog) {
            activeStopWatchdog();
            activeStopWatchdog = null;
        }
        watchCompileStartMs = 0;
    };

    const reportDiagnosticSilent = () => {};
    const reportWatchStatus = (diagnostic) => {
        if (!diagnostic) return;
        // TS6031: Starting compilation in watch mode...
        // TS6032: File change detected. Starting incremental compilation...
        if (diagnostic.code === 6031 || diagnostic.code === 6032) {
            beginWatchCompile();
        } else if (diagnostic.code === 6193 || diagnostic.code === 6194) {
            // Compilation finished and waiting for file changes; always clear watchdog.
            endWatchCompile();
        }
    };
    const host = ts.createWatchCompilerHost(
        tsconfigAbs,
        commandLineOptions || {},
        ts.sys,
        ts.createSemanticDiagnosticsBuilderProgram,
        reportDiagnosticSilent,
        reportWatchStatus
    );

    let hadErrorLastTime = true;
    let lastOptionsSignature = "";
    const updateConfigFile = tstlTsconfig.createConfigFileUpdater(commandLineOptions || {});
    const transpiler = new tstl.Transpiler();

    host.afterProgramCreate = (builderProgram) => {
        beginWatchCompile();
        const startMs = watchCompileStartMs || Date.now();
        try {
            const program = builderProgram.getProgram();
            const options = builderProgram.getCompilerOptions();
            const configFileParsingDiagnostics = updateConfigFile(options);

            const optionsSignature = JSON.stringify({
                rootDir: options.rootDir || "",
                outDir: options.outDir || "",
                sourceMap: Boolean(options.sourceMap),
                luaBundle: options.luaBundle || "",
                extension: options.extension || "",
            });
            const configChanged = optionsSignature !== lastOptionsSignature;
            lastOptionsSignature = optionsSignature;

            let sourceFiles;
            if (!tstlOptions.isBundleEnabled(options) && !hadErrorLastTime && !configChanged) {
                sourceFiles = [];
                while (true) {
                    const currentFile = builderProgram.getSemanticDiagnosticsOfNextAffectedFile();
                    if (!currentFile) break;
                    if ("fileName" in currentFile.affected) {
                        sourceFiles.push(currentFile.affected);
                    } else {
                        sourceFiles.push(...currentFile.affected.getSourceFiles());
                    }
                }
            }

            const written = [];
            const customWriteFile = (fileName, data) => {
                if (writeFileIfChanged(fileName, data)) {
                    written.push(relPosix(projectRoot, fileName));
                }
            };

            // Ensure doriax_tstl.lua exists on disk before emitting user scripts so editors
            // watching newly written .lua files never race on require("doriax_tstl").
            const runtimeSync = syncRuntimeModule(outDirAbs, projectRoot);
            const { diagnostics: emitDiagnostics } = transpiler.emit({
                program,
                sourceFiles,
                writeFile: customWriteFile,
            });

            const diagnostics = ts
                .sortAndDeduplicateDiagnostics([
                    ...configFileParsingDiagnostics,
                    ...program.getOptionsDiagnostics(),
                    ...program.getSyntacticDiagnostics(),
                    ...program.getGlobalDiagnostics(),
                    ...program.getSemanticDiagnostics(),
                    ...emitDiagnostics,
                ])
                .filter((d) => d.code !== 18003);

            endWatchCompile();
            const result = runPostEmitBookkeeping({
                ts,
                program,
                options,
                diagnostics,
                writtenRelFiles: written,
                runtimeSync,
                projectRoot,
                sourceRootAbs: options.rootDir ? resolve(options.rootDir) : ctx.sourceRootAbs,
                outDirAbs,
                tsconfigAbs,
                manifestPath,
                mode: "watch",
                durationMs: Date.now() - startMs,
            });

            hadErrorLastTime = !result.ok;
        } finally {
            endWatchCompile();
        }
    };

    ts.createWatchProgram(host);
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    const projectRoot = resolve(opts.project || process.cwd());
    const meta = readWorkspaceMeta(projectRoot);
    // Always follow project.yaml's live luaDir so changing Project Settings -> Directories works seamlessly.
    const liveLuaDir = readProjectYamlLuaDir(projectRoot);
    const luaDirRel = normalizeRelDir(opts.luaDir || liveLuaDir || meta.luaDir || ".");
    const sourceRootAbs = resolve(projectRoot, luaDirRel);
    const outDirAbs = opts.outDir
        ? isAbsolute(opts.outDir)
            ? resolve(opts.outDir)
            : resolve(projectRoot, opts.outDir)
        : meta.outDir
          ? resolve(projectRoot, meta.outDir)
          : join(projectRoot, ".doriax", "scripts");
    const outDirRel = relPosix(projectRoot, outDirAbs);
    const manifestPath = join(projectRoot, ".ts-doriax", "manifest.json");
    const tsconfigAbs = locateTsConfig(projectRoot, opts, meta);

    if (!tsconfigAbs) {
        emitEvent({
            type: "fatal",
            message: "tsconfig.json not found. Initialize the TS-Doriax workspace first.",
        });
        process.exit(2);
    }

    const configDrifted = syncTsConfigLuaDirIfDrifted(projectRoot, tsconfigAbs, luaDirRel, outDirRel);

    if ((opts.checkFresh || opts.compileIfStale) && !configDrifted && !opts.force) {
        const freshStartMs = Date.now();
        const prevManifest = readManifest(manifestPath);
        const snapshot = collectSourceSnapshot(sourceRootAbs, projectRoot, tsconfigAbs);
        const fresh = isManifestFresh(prevManifest, snapshot, projectRoot, outDirAbs);
        if (fresh) {
            emitEvent({
                type: "fresh",
                ok: true,
                fileCount: Object.keys(prevManifest.fileMap || {}).length,
                durationMs: Date.now() - freshStartMs,
            });
            process.exit(0);
        }
        if (opts.checkFresh && !opts.compileIfStale) {
            emitEvent({ type: "stale", ok: false, durationMs: Date.now() - freshStartMs });
            process.exit(3);
        }
    }

    const env = resolveToolchainPackages(projectRoot);
    if (!env) {
        emitEvent({
            type: "fatal",
            code: "TOOLCHAIN_MISSING",
            message:
                "Bundled TypeScript / TypeScriptToLua toolchain was not found. " +
                "Open Plugins -> TS-Doriax Settings and click 'Install Bundled Toolchain'.",
        });
        process.exit(4);
    }

    if (env.ts.sys && env.ts.sys.setBlocking) {
        env.ts.sys.setBlocking();
    }

    let commandLineOptions = opts.outDir ? { outDir: outDirAbs } : {};
    if (opts.tstlArgs.length > 0) {
        const parsedCli = env.tstl.parseCommandLine(opts.tstlArgs);
        const cliErrors = (parsedCli.errors || []).filter(
            (d) => d.category === env.ts.DiagnosticCategory.Error
        );
        if (cliErrors.length > 0) {
            emitEvent({
                type: "fatal",
                message: cliErrors
                    .map((d) => env.ts.flattenDiagnosticMessageText(d.messageText, "\n"))
                    .join("\n"),
            });
            process.exit(2);
        }
        commandLineOptions = { ...commandLineOptions, ...(parsedCli.options || {}) };
    }

    const ctx = {
        projectRoot,
        sourceRootAbs,
        outDirAbs,
        tsconfigAbs,
        manifestPath,
        strictExport: opts.strictExport,
        force: opts.force,
        source: opts.source,
        commandLineOptions,
    };

    if (opts.watch) {
        runWatch(env, ctx);
    } else {
        const code = runOnce(env, ctx);
        process.exit(code);
    }
}

main();
