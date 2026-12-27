/**
 * TS-Doriax shared toolchain utilities (paths, JSONC, atomic file writes, project config).
 */

import {
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

export const EVENT_PREFIX = "__TS_DORIAX_EVENT__ ";

const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

export function sleepSyncMs(ms) {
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

export function toPosix(p) {
    return String(p || "").split(sep).join("/").replace(/\\/g, "/");
}

export function relPosix(fromDir, targetPath) {
    return toPosix(relative(fromDir, targetPath));
}

export function normalizeRelDir(dir) {
    const clean = toPosix(String(dir || "").trim())
        .replace(/^\.\//, "")
        .replace(/\/+$/, "");
    return clean === "" ? "." : clean;
}

export function emitEvent(payload) {
    process.stdout.write(EVENT_PREFIX + JSON.stringify(payload) + "\n");
}

export function globalPluginLibraryDirs() {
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

export function readProjectYamlLuaDir(projectRoot) {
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

/**
 * Strip UTF-8 BOM, line/block comments outside strings, and trailing commas so
 * JSONC files (tsconfig.json, .vscode/*.json) parse reliably with JSON.parse.
 */
export function stripJsonc(text) {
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

export function writeFileAtomic(filePath, content) {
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
    // Never fall back to truncating writeFileSync, which could expose a half-written file to readers.
    throw new Error(
        `Failed to atomically write "${toPosix(filePath)}": ${(lastErr && lastErr.message) || "file is locked"}`
    );
}

export function writeFileIfChanged(filePath, content, forceWrite = false) {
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

export function copyFileIfChanged(src, dst) {
    if (!existsSync(src)) return false;
    return writeFileIfChanged(dst, readFileSync(src));
}
