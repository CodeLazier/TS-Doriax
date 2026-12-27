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

import { createHash } from "node:crypto";
import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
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
const COMPILE_LOCK_TIMEOUT_MS = 30000;
const COMPILE_LOCK_STALE_MS = 120000;
const PLAY_LOCK_STALE_MS = 12 * 60 * 60 * 1000;
const MAX_HASH_FILE_BYTES = 512 * 1024;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms) {
    if (ms <= 0) return;
    try {
        Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
    } catch {
        const end = Date.now() + ms;
        while (Date.now() < end) {
            // Fallback busy wait if SharedArrayBuffer wait is unavailable
        }
    }
}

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

function readLockRecord(lockPath) {
    try {
        const text = readFileSync(lockPath, "utf8");
        if (!text.trim()) return null;
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function tryCreateExclusiveLock(lockPath, record) {
    mkdirSync(dirname(lockPath), { recursive: true });
    let fd = null;
    try {
        fd = openSync(lockPath, "wx");
        writeFileSync(fd, JSON.stringify(record, null, 2) + "\n", "utf8");
        closeSync(fd);
        fd = null;
        return true;
    } catch (err) {
        if (fd !== null) {
            try {
                closeSync(fd);
            } catch {
                // Ignore close error
            }
        }
        if (err && err.code === "EEXIST") {
            return false;
        }
        throw err;
    }
}

function makeLockReleaser(lockPath, token) {
    let released = false;
    const release = () => {
        if (released) return;
        released = true;
        try {
            if (!existsSync(lockPath)) return;
            const current = readLockRecord(lockPath);
            if (!current || current.token === token || current.pid === process.pid) {
                unlinkSync(lockPath);
            }
        } catch {
            // Ignore cleanup race
        }
    };
    return release;
}

function acquireWatchLock(projectRoot, source, tsconfigAbs) {
    const lockPath = join(projectRoot, ".ts-doriax", "watch.lock");
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const record = {
        pid: process.pid,
        token,
        source: source || "cli",
        tsconfig: relPosix(projectRoot, tsconfigAbs),
        startedAt: new Date().toISOString(),
        tsMs: Date.now(),
    };

    for (let attempt = 0; attempt < 6; attempt++) {
        if (tryCreateExclusiveLock(lockPath, record)) {
            const release = makeLockReleaser(lockPath, token);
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

        let existing = readLockRecord(lockPath);
        if (!existing) {
            // Another process may be mid-write right after openSync("wx"); wait briefly and re-read.
            sleepSyncMs(30);
            existing = readLockRecord(lockPath);
        }
        if (existing && existing.pid && existing.pid !== process.pid && isPidAlive(existing.pid)) {
            return { acquired: false, existing, lockPath };
        }
        // Stale or corrupt lock from a dead process; unlink safely and retry atomically.
        try {
            unlinkSync(lockPath);
        } catch {
            // Another contender may have already unlinked it
        }
        sleepSyncMs(15);
    }

    const existing = readLockRecord(lockPath);
    return { acquired: false, existing, lockPath };
}

function acquireCompileLock(projectRoot, owner, timeoutMs = COMPILE_LOCK_TIMEOUT_MS) {
    const lockPath = join(projectRoot, ".ts-doriax", "compile.lock");
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const deadline = Date.now() + Math.max(500, timeoutMs);

    while (true) {
        const record = {
            pid: process.pid,
            token,
            owner: owner || "compile",
            startedAt: new Date().toISOString(),
            tsMs: Date.now(),
        };
        if (tryCreateExclusiveLock(lockPath, record)) {
            const release = makeLockReleaser(lockPath, token);
            const onExit = () => release();
            process.once("exit", onExit);
            return {
                acquired: true,
                lockPath,
                release: () => {
                    process.removeListener("exit", onExit);
                    release();
                },
            };
        }

        let existing = readLockRecord(lockPath);
        if (!existing) {
            sleepSyncMs(25);
            existing = readLockRecord(lockPath);
        }

        const lockAgeMs = existing && typeof existing.tsMs === "number" ? Date.now() - existing.tsMs : 0;
        let fileAgeMs = 0;
        try {
            fileAgeMs = Date.now() - statSync(lockPath).mtimeMs;
        } catch {
            fileAgeMs = 0;
        }

        const ownerDead = existing && existing.pid && existing.pid !== process.pid && !isPidAlive(existing.pid);
        const lockStale =
            (existing && lockAgeMs > COMPILE_LOCK_STALE_MS) ||
            (!existing && fileAgeMs > 2000);

        if (ownerDead || lockStale) {
            try {
                unlinkSync(lockPath);
            } catch {
                // Another waiter cleaned it up first
            }
            continue;
        }

        if (Date.now() >= deadline) {
            return {
                acquired: false,
                existing,
                lockPath,
                error:
                    `Timed out waiting for another TypeScript compile to finish` +
                    (existing && existing.pid ? ` (PID ${existing.pid}, owner=${existing.owner || "unknown"})` : "") +
                    `.`,
            };
        }

        sleepSyncMs(25);
    }
}

function isPlaySessionActive(projectRoot) {
    const playLockPath = join(projectRoot, ".ts-doriax", "play.lock");
    if (!existsSync(playLockPath)) return false;
    try {
        const st = statSync(playLockPath);
        if (Date.now() - st.mtimeMs > PLAY_LOCK_STALE_MS) {
            return false;
        }
        const rec = readLockRecord(playLockPath);
        if (rec && rec.active === false) return false;
        if (rec && typeof rec.tsMs === "number" && Date.now() - rec.tsMs > PLAY_LOCK_STALE_MS) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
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

function writeFileAtomic(filePath, content) {
    mkdirSync(dirname(filePath), { recursive: true });
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    writeFileSync(tmpPath, buf);
    let lastErr = null;
    for (let attempt = 0; attempt < 8; attempt++) {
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
    // Never fall back to truncating writeFileSync, which could expose a half-written Lua file to readers.
    throw new Error(
        `Failed to atomically write "${toPosix(filePath)}": ${(lastErr && lastErr.message) || "file is locked"}`
    );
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
    const recordFile = (absPath, includeHash = false) => {
        if (!absPath || !existsSync(absPath)) return;
        try {
            const st = statSync(absPath);
            if (st.isFile()) {
                const entry = {
                    mtimeMs: st.mtimeMs,
                    size: st.size,
                };
                // Hash user .ts/.tsx sources and tsconfig.json so same-ms / coarse-mtime equal-length edits never slip through.
                if (includeHash && st.size <= MAX_HASH_FILE_BYTES) {
                    try {
                        entry.hash = createHash("sha1").update(readFileSync(absPath)).digest("hex");
                    } catch {
                        // Ignore transient read error
                    }
                }
                files[relPosix(projectRoot, absPath)] = entry;
            }
        } catch {
            // Ignore transient stat error
        }
    };

    recordFile(tsconfigAbs, true);
    recordFile(join(projectRoot, "package.json"), false);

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
                // Include .ts, .tsx, and project-local custom .d.ts files (hash non-.d.ts user scripts).
                if (lower.endsWith(".ts") || lower.endsWith(".tsx")) {
                    recordFile(full, !lower.endsWith(".d.ts"));
                }
            }
        }
    }
    walk(sourceRootAbs);
    return files;
}

function snapshotsEqual(prevSources, currentSnapshot, projectRoot) {
    if (!prevSources || !currentSnapshot) return false;
    const prevKeys = Object.keys(prevSources).sort();
    const currKeys = Object.keys(currentSnapshot).sort();
    if (prevKeys.length !== currKeys.length) return false;
    for (let i = 0; i < prevKeys.length; i++) {
        const k = prevKeys[i];
        if (k !== currKeys[i]) return false;
        const a = prevSources[k];
        const b = currentSnapshot[k];
        if (!a || !b || a.mtimeMs !== b.mtimeMs || a.size !== b.size) return false;
        if (a.hash !== b.hash) return false;
    }
    return true;
}

function isManifestFresh(manifest, currentSnapshot, projectRoot, outDirAbs) {
    if (!manifest || manifest.ok !== true || !manifest.sources || !Array.isArray(manifest.generatedFiles)) {
        return false;
    }
    if (!snapshotsEqual(manifest.sources, currentSnapshot, projectRoot)) {
        return false;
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
    writeErrors = [],
    preSnapshot,
    runtimeSync: preSyncedRuntime,
    projectRoot,
    sourceRootAbs,
    outDirAbs,
    tsconfigAbs,
    manifestPath,
    mode,
    durationMs,
    emitNow = true,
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
    const errors = [
        ...formatted.filter((d) => d.category === "error"),
        ...writeErrors.map((msg) => ({
            category: "error",
            code: 0,
            file: "",
            line: 0,
            col: 0,
            message: msg,
            text: msg,
        })),
    ];
    const warnings = formatted.filter((d) => d.category === "warning");
    const ok = errors.length === 0;
    const postSnapshot = collectSourceSnapshot(sourceRootAbs, projectRoot, tsconfigAbs);
    const baseSnapshot = preSnapshot || postSnapshot;
    // Detect mid-compile edits (TOCTOU): never stamp newer uncompiled files as fresh in manifest.json.
    const staleAfterEmit = Boolean(preSnapshot && !snapshotsEqual(preSnapshot, postSnapshot, projectRoot));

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
        sources: baseSnapshot,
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
        staleAfterEmit,
    };
    if (emitNow) {
        emitEvent(payload);
    }
    return { ok, errors, warnings, payload, staleAfterEmit };
}

function runOnce(env, ctx) {
    const { ts, tstl, tstlTsconfig } = env;
    const { projectRoot, sourceRootAbs, outDirAbs, tsconfigAbs, manifestPath, strictExport, force, commandLineOptions } = ctx;
    const startMs = Date.now();
    const stopWatchdog = startSlowWatchdog(SLOW_COMPILE_THRESHOLD_MS);

    try {
        // Retry once if source files changed mid-compile so Play/Export always gets the latest snapshot.
        for (let pass = 0; pass < 2; pass++) {
            const preSnapshot = collectSourceSnapshot(sourceRootAbs, projectRoot, tsconfigAbs);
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
                const postSnapshot = collectSourceSnapshot(sourceRootAbs, projectRoot, tsconfigAbs);
                if (pass === 0 && !snapshotsEqual(preSnapshot, postSnapshot, projectRoot)) {
                    continue;
                }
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
                    sources: preSnapshot,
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
            const writeErrors = [];
            const customWriteFile = (fileName, data) => {
                try {
                    if (writeFileIfChanged(fileName, data, Boolean(force))) {
                        written.push(relPosix(projectRoot, fileName));
                    }
                } catch (err) {
                    writeErrors.push(err && err.message ? err.message : String(err));
                }
            };

            // Ensure doriax_tstl.lua exists on disk before emitting user scripts so editors
            // watching newly written .lua files never race on require("doriax_tstl").
            let runtimeSync = { path: null, changed: false };
            try {
                runtimeSync = syncRuntimeModule(outDirAbs, projectRoot);
            } catch (err) {
                writeErrors.push(err && err.message ? err.message : String(err));
            }
            const { diagnostics: transpileDiagnostics } = new tstl.Transpiler().emit({
                program,
                writeFile: customWriteFile,
            });

            const allDiagnostics = ts
                .sortAndDeduplicateDiagnostics([...preEmitDiagnostics, ...transpileDiagnostics])
                .filter((d) => d.code !== 18003);

            const effectiveRootAbs = options.rootDir ? resolve(options.rootDir) : sourceRootAbs;
            const result = runPostEmitBookkeeping({
                ts,
                program,
                options,
                diagnostics: allDiagnostics,
                writtenRelFiles: written,
                writeErrors,
                preSnapshot,
                runtimeSync,
                projectRoot,
                sourceRootAbs: effectiveRootAbs,
                outDirAbs,
                tsconfigAbs,
                manifestPath,
                mode: strictExport ? "export" : "once",
                durationMs: Date.now() - startMs,
                emitNow: false,
            });

            if (pass === 0 && result.staleAfterEmit) {
                continue;
            }

            stopWatchdog();
            emitEvent(result.payload);
            return result.ok ? 0 : 1;
        }
        return 1;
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
    let deferredDuringPlay = false;
    let lastOptionsSignature = "";
    const updateConfigFile = tstlTsconfig.createConfigFileUpdater(commandLineOptions || {});
    const transpiler = new tstl.Transpiler();

    host.afterProgramCreate = (builderProgram) => {
        // Protect running Play sessions from partial/mixed Lua overwrites; the editor
        // warns the user and automatically triggers a fresh compile once Play stops.
        if (isPlaySessionActive(projectRoot)) {
            endWatchCompile();
            deferredDuringPlay = true;
            hadErrorLastTime = true;
            emitEvent({
                type: "deferred_during_play",
                ok: true,
                message:
                    "TypeScript source changed while playing. Running scripts are not up to date and will auto-compile when Play stops.",
            });
            return;
        }

        beginWatchCompile();
        const startMs = watchCompileStartMs || Date.now();
        const compileLock = acquireCompileLock(projectRoot, `watch:${source || "cli"}`);
        if (!compileLock.acquired) {
            endWatchCompile();
            emitEvent({
                type: "fatal",
                message: compileLock.error || "Could not acquire compile lock in watch mode.",
            });
            return;
        }
        try {
            // Re-check play lock inside compile lock to close the playStarted race window.
            if (isPlaySessionActive(projectRoot)) {
                endWatchCompile();
                deferredDuringPlay = true;
                hadErrorLastTime = true;
                emitEvent({
                    type: "deferred_during_play",
                    ok: true,
                    message:
                        "TypeScript source changed while playing. Running scripts are not up to date and will auto-compile when Play stops.",
                });
                return;
            }

            const program = builderProgram.getProgram();
            const options = builderProgram.getCompilerOptions();
            const effectiveRootAbs = options.rootDir ? resolve(options.rootDir) : ctx.sourceRootAbs;
            const preSnapshot = collectSourceSnapshot(effectiveRootAbs, projectRoot, tsconfigAbs);

            // Guard 1: If another process (e.g. beforePlay / afterPlay / manual compile) already
            // compiled the exact current disk snapshot while watch was waiting on compile.lock,
            // skip redundant emit so we never overwrite newer outputs with a stale builderProgram.
            const existingManifest = readManifest(manifestPath);
            if (isManifestFresh(existingManifest, preSnapshot, projectRoot, outDirAbs)) {
                endWatchCompile();
                hadErrorLastTime = false;
                deferredDuringPlay = false;
                return;
            }

            // Guard 2: Verify the in-memory builderProgram still matches on-disk .ts files.
            // If a file changed on disk after TS created builderProgram, skip writing stale Lua
            // and let the watch host's next cycle compile the newer disk contents.
            let staleProgram = false;
            for (const sf of program.getSourceFiles()) {
                if (sf.isDeclarationFile) continue;
                const absSrc = resolve(sf.fileName);
                const lower = absSrc.toLowerCase();
                if (!lower.endsWith(".ts") && !lower.endsWith(".tsx")) continue;
                try {
                    if (existsSync(absSrc) && readFileSync(absSrc, "utf8") !== sf.getFullText()) {
                        staleProgram = true;
                        break;
                    }
                } catch {
                    staleProgram = true;
                    break;
                }
            }
            if (staleProgram) {
                endWatchCompile();
                hadErrorLastTime = true;
                return;
            }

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
            if (!tstlOptions.isBundleEnabled(options) && !hadErrorLastTime && !deferredDuringPlay && !configChanged) {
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
            const writeErrors = [];
            const customWriteFile = (fileName, data) => {
                try {
                    if (writeFileIfChanged(fileName, data)) {
                        written.push(relPosix(projectRoot, fileName));
                    }
                } catch (err) {
                    writeErrors.push(err && err.message ? err.message : String(err));
                }
            };

            // Ensure doriax_tstl.lua exists on disk before emitting user scripts so editors
            // watching newly written .lua files never race on require("doriax_tstl").
            let runtimeSync = { path: null, changed: false };
            try {
                runtimeSync = syncRuntimeModule(outDirAbs, projectRoot);
            } catch (err) {
                writeErrors.push(err && err.message ? err.message : String(err));
            }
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
                writeErrors,
                preSnapshot,
                runtimeSync,
                projectRoot,
                sourceRootAbs: effectiveRootAbs,
                outDirAbs,
                tsconfigAbs,
                manifestPath,
                mode: "watch",
                durationMs: Date.now() - startMs,
            });

            hadErrorLastTime = !result.ok;
            if (result.ok) {
                deferredDuringPlay = false;
            }
        } finally {
            compileLock.release();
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

    if (opts.watch) {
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
        syncTsConfigLuaDirIfDrifted(projectRoot, tsconfigAbs, luaDirRel, outDirRel);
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
        runWatch(env, ctx);
        return;
    }

    // Serialize all non-watch checks/compiles (beforePlay, beforeExport, manual, VS Code F5/Build)
    // against any active watch or concurrent compile process via cross-process atomic compile.lock.
    const lockOwner = opts.strictExport
        ? "export"
        : opts.compileIfStale
          ? "play-check"
          : opts.checkFresh
            ? "check-fresh"
            : opts.source || "once";
    const compileLock = acquireCompileLock(projectRoot, lockOwner);
    if (!compileLock.acquired) {
        emitEvent({
            type: "fatal",
            message: compileLock.error || "Could not acquire TypeScript compile lock.",
        });
        process.exit(5);
    }

    try {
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
                compileLock.release();
                process.exit(0);
            }
            if (opts.checkFresh && !opts.compileIfStale) {
                emitEvent({ type: "stale", ok: false, durationMs: Date.now() - freshStartMs });
                compileLock.release();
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
            compileLock.release();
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
                compileLock.release();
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

        const code = runOnce(env, ctx);
        compileLock.release();
        process.exit(code);
    } finally {
        compileLock.release();
    }
}

main();
