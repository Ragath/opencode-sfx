import { mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "./config.js";
import { isSoundEvent } from "./queue.js";
export const STATE_PATH = join(CONFIG_DIR, "opencode-sfx-state.json");
const LOCK_PATH = join(CONFIG_DIR, "opencode-sfx-state.lock");
const LOCK_STALE_MS = 5_000;
const LOCK_TIMEOUT_MS = 2_000;
const LOCK_RETRY_MS = 15;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export function emptyState() {
    return { playing: null, queue: [] };
}
export function isProcessAlive(pid) {
    if (!pid || pid <= 0) {
        return false;
    }
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}
export function readState() {
    try {
        const parsed = JSON.parse(readFileSync(STATE_PATH, "utf-8"));
        const playing = parsed.playing;
        return {
            playing: playing &&
                typeof playing.ownerPid === "number" &&
                typeof playing.token === "string" &&
                typeof playing.startedAt === "number"
                ? {
                    ownerPid: playing.ownerPid,
                    playerPid: typeof playing.playerPid === "number" ? playing.playerPid : null,
                    token: playing.token,
                    startedAt: playing.startedAt,
                }
                : null,
            queue: Array.isArray(parsed.queue) ? parsed.queue.filter(isSoundEvent) : [],
        };
    }
    catch {
        return emptyState();
    }
}
export function writeState(state) {
    const temp = `${STATE_PATH}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(state));
    renameSync(temp, STATE_PATH);
}
async function acquireLock() {
    mkdirSync(CONFIG_DIR, { recursive: true });
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    while (Date.now() < deadline) {
        try {
            mkdirSync(LOCK_PATH);
            return true;
        }
        catch (error) {
            if (error.code !== "EEXIST") {
                return false;
            }
            try {
                if (Date.now() - statSync(LOCK_PATH).mtimeMs > LOCK_STALE_MS) {
                    rmdirSync(LOCK_PATH);
                    continue;
                }
            }
            catch { }
            await sleep(LOCK_RETRY_MS);
        }
    }
    return false;
}
// Runs fn with exclusive access to the shared state. Returns undefined if the
// lock could not be taken, so callers must treat the result as best-effort.
export async function withState(fn) {
    if (!(await acquireLock())) {
        return undefined;
    }
    try {
        const state = readState();
        const result = fn(state);
        writeState(state);
        return result;
    }
    finally {
        try {
            rmdirSync(LOCK_PATH);
        }
        catch { }
    }
}
