import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync, } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SOUND_EVENTS } from "./queue.js";
const SUPPORTED_AUDIO_EXTENSIONS = new Set([".ogg", ".wav", ".mp3"]);
const BUNDLED_ASSETS_ROOT = fileURLToPath(new URL("../assets", import.meta.url));
const SEEDED_MARKER = ".opencode-sfx-seeded";
function errorMessage(error) {
    return error instanceof Error ? error.message : "unknown error";
}
function ensureDirectory(pathValue, label) {
    try {
        if (existsSync(pathValue)) {
            return statSync(pathValue).isDirectory()
                ? null
                : `${label} exists but is not a directory: ${pathValue}`;
        }
        mkdirSync(pathValue, { recursive: true });
        return null;
    }
    catch (error) {
        return `Failed to prepare ${label} at ${pathValue}: ${errorMessage(error)}`;
    }
}
export function readSoundFolder(folderPath) {
    let entries;
    try {
        entries = readdirSync(folderPath, { withFileTypes: true });
    }
    catch {
        return [];
    }
    return entries
        .filter((entry) => entry.isFile() &&
        !entry.name.startsWith(".") &&
        SUPPORTED_AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase()))
        .map((entry) => join(folderPath, entry.name))
        .sort((left, right) => left.localeCompare(right));
}
function copyBundledFolder(source, destination, warnings) {
    if (!existsSync(source)) {
        return;
    }
    for (const file of readSoundFolder(source)) {
        const target = join(destination, file.slice(source.length + 1));
        if (existsSync(target)) {
            continue;
        }
        try {
            copyFileSync(file, target);
        }
        catch (error) {
            warnings.push(`Failed to copy bundled file ${file} to ${target}: ${errorMessage(error)}`);
        }
    }
}
// Creates the folders and, once, seeds each event folder with the bundled
// clips for that event. A marker file stops later startups from restoring
// clips the user deleted. Never deletes or overwrites anything.
export function bootstrapSoundFolders(config) {
    const warnings = [];
    const marker = join(config.soundRoot, SEEDED_MARKER);
    const alreadySeeded = existsSync(marker);
    const hadSounds = SOUND_EVENTS.some((name) => readSoundFolder(config.eventFolders[name]).length > 0);
    const rootWarning = ensureDirectory(config.soundRoot, "sound root");
    if (rootWarning) {
        return [rootWarning];
    }
    for (const name of SOUND_EVENTS) {
        const warning = ensureDirectory(config.eventFolders[name], `sound folder for "${name}"`);
        if (warning) {
            warnings.push(warning);
        }
    }
    if (alreadySeeded || hadSounds) {
        return warnings;
    }
    if (resolve(config.soundRoot) === resolve(BUNDLED_ASSETS_ROOT)) {
        return warnings;
    }
    if (!existsSync(BUNDLED_ASSETS_ROOT)) {
        warnings.push(`Bundled assets root not found: ${BUNDLED_ASSETS_ROOT}`);
        return warnings;
    }
    for (const name of SOUND_EVENTS) {
        copyBundledFolder(join(BUNDLED_ASSETS_ROOT, name), config.eventFolders[name], warnings);
    }
    try {
        writeFileSync(marker, "");
    }
    catch (error) {
        warnings.push(`Failed to write ${marker}: ${errorMessage(error)}`);
    }
    return warnings;
}
export class SoundPicker {
    config;
    sets = {};
    last = {};
    constructor(config) {
        this.config = config;
        this.refresh();
    }
    refresh() {
        for (const name of SOUND_EVENTS) {
            this.sets[name] = readSoundFolder(this.config.eventFolders[name]);
        }
    }
    // Random clip that still exists, avoiding an immediate repeat when possible.
    pick(name) {
        this.sets[name] = this.sets[name].filter((candidate) => existsSync(candidate));
        const candidates = this.sets[name];
        if (candidates.length === 0) {
            return null;
        }
        const pool = candidates.length > 1 ? candidates.filter((c) => c !== this.last[name]) : candidates;
        const choice = pool[Math.floor(Math.random() * pool.length)];
        this.last[name] = choice;
        return choice;
    }
}
