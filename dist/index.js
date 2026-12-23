import { Plugin } from "@opencode/plugin";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const SERVICE_NAME = "opencode-sfx";
const CONFIG_DIR = join(homedir(), ".config", "opencode");
const CONFIG_PATH = join(CONFIG_DIR, "opencode-sfx.json");
const DEFAULT_SOUND_ROOT = join(CONFIG_DIR, "opencode-sfx", "sounds");
const SOUND_EVENTS = [
    "sessionStart",
    "sessionCreated",
    "promptSubmit",
    "notification",
    "permission",
    "stop",
];
const SUPPORTED_AUDIO_EXTENSIONS = new Set([".ogg", ".wav", ".mp3"]);
// Playback state is module-level, shared by every setup() invocation.
// OpenCode may run setup() several times (multiple instances) and again on
// /reload without cleaning up previous subscriptions, so per-setup state
// would let duplicate setups play clips simultaneously.
let sharedActivePlayer = null;
let sharedSuppressNextSessionCreated = false;
let sharedPendingPromptSubmitTimer = null;
let sharedLastHandledCreated = null;
// prompt.submit arrives just before session.created for a new session's
// first prompt; hold the prompt sound briefly so sessionCreated can win.
const PROMPT_SUBMIT_HOLD_MS = 200;
const CREATED_DEDUP_WINDOW_MS = 5000;
const BUNDLED_ASSETS_ROOT = fileURLToPath(new URL("../assets", import.meta.url));
const DEFAULT_EVENTS = {
    sessionStart: true,
    sessionCreated: true,
    promptSubmit: true,
    notification: true,
    permission: true,
    stop: true,
};
const DEFAULT_CONFIG = {
    enabled: true,
    playerCommand: null,
    playerArgs: [],
    events: { ...DEFAULT_EVENTS },
    soundRoot: DEFAULT_SOUND_ROOT,
    eventFolders: {},
};
function defaultConfig() {
    return {
        ...DEFAULT_CONFIG,
        playerArgs: [],
        events: { ...DEFAULT_EVENTS },
        eventFolders: {},
    };
}
function isObject(value) {
    return typeof value === "object" && value !== null;
}
function optionalString(value) {
    if (typeof value !== "string") {
        return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}
function normalizeConfiguredPath(pathValue) {
    if (isAbsolute(pathValue)) {
        return pathValue;
    }
    return resolve(dirname(CONFIG_PATH), pathValue);
}
function normalizeConfiguredFolder(soundRoot, folderValue) {
    if (isAbsolute(folderValue)) {
        return folderValue;
    }
    return resolve(soundRoot, folderValue);
}
function mergePluginOptions(parsed, options) {
    if (!options || !isObject(options) || Object.keys(options).length === 0) {
        return parsed;
    }
    return {
        ...parsed,
        ...options,
        events: {
            ...(isObject(parsed.events) ? parsed.events : {}),
            ...(isObject(options.events) ? options.events : {}),
        },
        eventFolders: {
            ...(isObject(parsed.eventFolders) ? parsed.eventFolders : {}),
            ...(isObject(options.eventFolders) ? options.eventFolders : {}),
        },
    };
}
function loadConfig(options) {
    const warnings = [];
    let parsed = {};
    if (existsSync(CONFIG_PATH)) {
        try {
            const fileContent = readFileSync(CONFIG_PATH, "utf-8");
            const fileParsed = JSON.parse(fileContent);
            if (!isObject(fileParsed)) {
                throw new Error("Configuration must be a JSON object");
            }
            parsed = fileParsed;
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "unknown error";
            warnings.push(`Failed to parse ${CONFIG_PATH}: ${message}`);
        }
    }
    parsed = mergePluginOptions(parsed, options);
    try {
        const rawEvents = isObject(parsed.events) ? parsed.events : {};
        const rawEventFolders = isObject(parsed.eventFolders)
            ? parsed.eventFolders
            : {};
        const configuredSoundRoot = optionalString(parsed.soundRoot);
        const config = {
            enabled: typeof parsed.enabled === "boolean"
                ? parsed.enabled
                : DEFAULT_CONFIG.enabled,
            playerCommand: optionalString(parsed.playerCommand) ?? null,
            playerArgs: Array.isArray(parsed.playerArgs)
                ? parsed.playerArgs.filter((value) => typeof value === "string")
                : [],
            events: {
                sessionStart: typeof rawEvents.sessionStart === "boolean"
                    ? rawEvents.sessionStart
                    : DEFAULT_EVENTS.sessionStart,
                sessionCreated: typeof rawEvents.sessionCreated === "boolean"
                    ? rawEvents.sessionCreated
                    : DEFAULT_EVENTS.sessionCreated,
                promptSubmit: typeof rawEvents.promptSubmit === "boolean"
                    ? rawEvents.promptSubmit
                    : DEFAULT_EVENTS.promptSubmit,
                notification: typeof rawEvents.notification === "boolean"
                    ? rawEvents.notification
                    : DEFAULT_EVENTS.notification,
                permission: typeof rawEvents.permission === "boolean"
                    ? rawEvents.permission
                    : DEFAULT_EVENTS.permission,
                stop: typeof rawEvents.stop === "boolean"
                    ? rawEvents.stop
                    : DEFAULT_EVENTS.stop,
            },
            soundRoot: configuredSoundRoot
                ? normalizeConfiguredPath(configuredSoundRoot)
                : DEFAULT_CONFIG.soundRoot,
            eventFolders: {
                sessionStart: optionalString(rawEventFolders.sessionStart),
                sessionCreated: optionalString(rawEventFolders.sessionCreated),
                promptSubmit: optionalString(rawEventFolders.promptSubmit),
                notification: optionalString(rawEventFolders.notification),
                permission: optionalString(rawEventFolders.permission),
                stop: optionalString(rawEventFolders.stop),
            },
        };
        for (const eventName of SOUND_EVENTS) {
            const configuredFolder = config.eventFolders[eventName];
            if (configuredFolder) {
                config.eventFolders[eventName] = normalizeConfiguredFolder(config.soundRoot, configuredFolder);
            }
        }
        return { config, warnings };
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        return {
            config: defaultConfig(),
            warnings: [...warnings, `Failed to load configuration: ${message}`],
        };
    }
}
function resolveEventFolders(config) {
    return {
        sessionStart: config.eventFolders.sessionStart ?? join(config.soundRoot, "sessionStart"),
        sessionCreated: config.eventFolders.sessionCreated ??
            join(config.soundRoot, "sessionCreated"),
        promptSubmit: config.eventFolders.promptSubmit ?? join(config.soundRoot, "promptSubmit"),
        notification: config.eventFolders.notification ?? join(config.soundRoot, "notification"),
        permission: config.eventFolders.permission ?? join(config.soundRoot, "permission"),
        stop: config.eventFolders.stop ?? join(config.soundRoot, "stop"),
    };
}
function ensureDirectory(pathValue, label) {
    if (existsSync(pathValue)) {
        try {
            if (statSync(pathValue).isDirectory()) {
                return null;
            }
            return `${label} exists but is not a directory: ${pathValue}`;
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "unknown error";
            return `Failed to inspect ${label.toLowerCase()} at ${pathValue}: ${message}`;
        }
    }
    try {
        mkdirSync(pathValue, { recursive: true });
        return null;
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        return `Failed to create ${label.toLowerCase()} at ${pathValue}: ${message}`;
    }
}
function bootstrapSoundFolders(soundRoot, eventFolders) {
    const warnings = [];
    const rootExistsAtStartup = existsSync(soundRoot);
    const hadAnySoundsAtStartup = hasAnySoundFiles(eventFolders);
    const rootWarning = ensureDirectory(soundRoot, "sound root");
    if (rootWarning) {
        warnings.push(rootWarning);
    }
    for (const eventName of SOUND_EVENTS) {
        const folderWarning = ensureDirectory(eventFolders[eventName], `sound folder for "${eventName}"`);
        if (folderWarning) {
            warnings.push(folderWarning);
        }
    }
    if (!rootWarning && (!rootExistsAtStartup || !hadAnySoundsAtStartup)) {
        warnings.push(...seedBundledAssetsTree(soundRoot));
    }
    return warnings;
}
function seedBundledAssetsTree(soundRoot) {
    const warnings = [];
    if (resolve(soundRoot) === resolve(BUNDLED_ASSETS_ROOT)) {
        return warnings;
    }
    if (!existsSync(BUNDLED_ASSETS_ROOT)) {
        warnings.push(`Bundled assets root not found: ${BUNDLED_ASSETS_ROOT}`);
        return warnings;
    }
    try {
        if (!statSync(BUNDLED_ASSETS_ROOT).isDirectory()) {
            warnings.push(`Bundled assets root is not a directory: ${BUNDLED_ASSETS_ROOT}`);
            return warnings;
        }
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        warnings.push(`Failed to inspect bundled assets root ${BUNDLED_ASSETS_ROOT}: ${message}`);
        return warnings;
    }
    copyDirectoryTree(BUNDLED_ASSETS_ROOT, soundRoot, warnings);
    return warnings;
}
function copyDirectoryTree(sourceDir, destinationDir, warnings) {
    let entries;
    try {
        entries = readdirSync(sourceDir, { withFileTypes: true });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        warnings.push(`Failed to read bundled assets directory ${sourceDir}: ${message}`);
        return;
    }
    for (const entry of entries) {
        const sourcePath = join(sourceDir, entry.name);
        const destinationPath = join(destinationDir, entry.name);
        if (entry.isDirectory()) {
            const directoryWarning = ensureDirectory(destinationPath, `destination directory "${destinationPath}"`);
            if (directoryWarning) {
                warnings.push(directoryWarning);
                continue;
            }
            copyDirectoryTree(sourcePath, destinationPath, warnings);
            continue;
        }
        if (!entry.isFile()) {
            continue;
        }
        if (existsSync(destinationPath)) {
            continue;
        }
        try {
            copyFileSync(sourcePath, destinationPath);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "unknown error";
            warnings.push(`Failed to copy bundled file ${sourcePath} to ${destinationPath}: ${message}`);
        }
    }
}
function readSoundFolder(folderPath) {
    let entries;
    try {
        entries = readdirSync(folderPath, { withFileTypes: true });
    }
    catch {
        return [];
    }
    const soundFiles = [];
    for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith(".")) {
            continue;
        }
        if (!SUPPORTED_AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
            continue;
        }
        soundFiles.push(join(folderPath, entry.name));
    }
    soundFiles.sort((left, right) => left.localeCompare(right));
    return soundFiles;
}
function hasAnySoundFiles(eventFolders) {
    return SOUND_EVENTS.some((eventName) => readSoundFolder(eventFolders[eventName]).length > 0);
}
function resolveEventSoundSets(eventFolders) {
    return {
        sessionStart: readSoundFolder(eventFolders.sessionStart),
        sessionCreated: readSoundFolder(eventFolders.sessionCreated),
        promptSubmit: readSoundFolder(eventFolders.promptSubmit),
        notification: readSoundFolder(eventFolders.notification),
        permission: readSoundFolder(eventFolders.permission),
        stop: readSoundFolder(eventFolders.stop),
    };
}
function pickSoundPath(eventName, soundSets, lastPlayedIndices) {
    const candidates = soundSets[eventName];
    if (candidates.length === 0) {
        return null;
    }
    if (candidates.length === 1) {
        lastPlayedIndices[eventName] = 0;
        return candidates[0];
    }
    const previousIndex = lastPlayedIndices[eventName];
    let nextIndex = Math.floor(Math.random() * candidates.length);
    if (previousIndex !== undefined && nextIndex === previousIndex) {
        nextIndex =
            (nextIndex + 1 + Math.floor(Math.random() * (candidates.length - 1))) %
                candidates.length;
    }
    lastPlayedIndices[eventName] = nextIndex;
    return candidates[nextIndex];
}
function removeMissingSoundPath(eventName, pathValue, soundSets, lastPlayedIndices) {
    soundSets[eventName] = soundSets[eventName].filter((candidate) => candidate !== pathValue);
    delete lastPlayedIndices[eventName];
}
function isBareCommand(command) {
    return !command.includes("/") && !command.includes("\\");
}
function commandExists(command) {
    const checker = process.platform === "win32" ? "where" : "which";
    const result = spawnSync(checker, [command], { stdio: "ignore" });
    return result.status === 0;
}
function ffplayPlayer() {
    return {
        command: "ffplay",
        args: ["-loglevel", "quiet", "-nodisp", "-autoexit"],
    };
}
function resolvePlayer(config) {
    if (config.playerCommand) {
        if (isBareCommand(config.playerCommand) && !commandExists(config.playerCommand)) {
            return {
                player: null,
                warning: `Configured playerCommand \"${config.playerCommand}\" was not found in PATH.`,
            };
        }
        return {
            player: {
                command: config.playerCommand,
                args: config.playerArgs,
            },
            warning: null,
        };
    }
    if (process.platform === "darwin") {
        if (commandExists("afplay")) {
            return {
                player: {
                    command: "afplay",
                    args: [],
                },
                warning: null,
            };
        }
        if (commandExists("ffplay")) {
            return {
                player: ffplayPlayer(),
                warning: null,
            };
        }
    }
    if (process.platform === "win32" && commandExists("ffplay")) {
        return {
            player: ffplayPlayer(),
            warning: null,
        };
    }
    if (process.platform === "linux") {
        if (commandExists("paplay")) {
            return {
                player: {
                    command: "paplay",
                    args: [],
                },
                warning: null,
            };
        }
        if (commandExists("aplay")) {
            return {
                player: {
                    command: "aplay",
                    args: [],
                },
                warning: null,
            };
        }
        if (commandExists("ffplay")) {
            return {
                player: ffplayPlayer(),
                warning: null,
            };
        }
    }
    return {
        player: null,
        warning: `No audio player found. Install afplay/ffplay (macOS), paplay/aplay/ffplay (Linux), or ffplay (Windows), or set playerCommand in ${CONFIG_PATH}.`,
    };
}
export const WarcraftSfxPlugin = Plugin.define({
    id: "opencode-sfx",
    async setup(ctx) {
        const { config, warnings } = loadConfig(ctx.options);
        const eventFolders = resolveEventFolders(config);
        const directoryWarnings = bootstrapSoundFolders(config.soundRoot, eventFolders);
        const soundSets = resolveEventSoundSets(eventFolders);
        const { player, warning } = resolvePlayer(config);
        const missingSoundWarnings = new Set();
        const activeSessions = new Set();
        const lastPlayedIndices = {};
        const log = (level, message) => {
            const line = `[${SERVICE_NAME}] ${message}`;
            if (level === "error") {
                console.error(line);
            }
            else {
                console.warn(line);
            }
        };
        for (const entry of [...warnings, ...directoryWarnings]) {
            log("warn", entry);
        }
        if (warning) {
            log("warn", warning);
        }
        const play = (eventName) => {
            if (!config.enabled || !config.events[eventName] || !player) {
                return false;
            }
            // Several events can fire in the same burst at session start
            // (sessionStart, session.created, the first prompt.submit).
            // Skip while a clip is playing so sounds never overlap.
            if (sharedActivePlayer) {
                return false;
            }
            let soundPath = pickSoundPath(eventName, soundSets, lastPlayedIndices);
            while (soundPath && !existsSync(soundPath)) {
                removeMissingSoundPath(eventName, soundPath, soundSets, lastPlayedIndices);
                soundPath = pickSoundPath(eventName, soundSets, lastPlayedIndices);
            }
            if (!soundPath) {
                if (missingSoundWarnings.has(eventName)) {
                    return false;
                }
                missingSoundWarnings.add(eventName);
                log("warn", `No supported sound files found for \"${eventName}\" in ${eventFolders[eventName]}. Add .ogg, .wav, or .mp3 files.`);
                return false;
            }
            const playerInvocation = [...player.args, soundPath];
            const child = spawn(player.command, playerInvocation, {
                stdio: "ignore",
            });
            sharedActivePlayer = child;
            const clearActivePlayer = () => {
                if (sharedActivePlayer === child) {
                    sharedActivePlayer = null;
                }
            };
            child.on("error", (error) => {
                clearActivePlayer();
                const message = error instanceof Error ? error.message : "unknown error";
                const commandPreview = [player.command, ...playerInvocation].join(" ");
                log("error", `Failed to play \"${eventName}\" sound with \"${commandPreview}\": ${message}`);
            });
            child.on("close", clearActivePlayer);
            child.unref();
            return true;
        };
        // OpenCode creates the initial session lazily on the first prompt, so
        // session.created arrives with promptSubmit instead of at opening.
        // Play sessionCreated at opening (setup) and suppress the first lazy
        // session.created as a duplicate. sessionStart is reserved for switching
        // to a session (see tui.session.select / session.viewed below).
        if (play("sessionCreated")) {
            sharedSuppressNextSessionCreated = true;
        }
        const controller = new AbortController();
        void (async () => {
            try {
                for await (const event of ctx.event.subscribe({
                    signal: controller.signal,
                    types: [
                        "tui.command.execute",
                        "tui.session.select",
                        "session.viewed",
                        "session.created",
                        "session.status",
                        "session.execution.failed",
                        "permission.asked",
                    ],
                })) {
                    if (event.type === "tui.command.execute" &&
                        event.data.command === "prompt.submit") {
                        // Hold briefly: if this is a new session's first prompt, its
                        // session.created follows within milliseconds and should play
                        // instead of promptSubmit (handled below). Duplicate setups
                        // receiving the same event share the single pending timer.
                        if (!sharedPendingPromptSubmitTimer) {
                            sharedPendingPromptSubmitTimer = setTimeout(() => {
                                sharedPendingPromptSubmitTimer = null;
                                play("promptSubmit");
                            }, PROMPT_SUBMIT_HOLD_MS);
                            sharedPendingPromptSubmitTimer.unref();
                        }
                        continue;
                    }
                    // Switching to a session to make it active. tui.session.select is
                    // published for external/GUI selection; TUI-internal navigation does
                    // not publish it, but focusing an unread session publishes
                    // session.viewed instead. play() skips while another clip (e.g.
                    // sessionCreated at opening) is still playing.
                    if (event.type === "tui.session.select" ||
                        event.type === "session.viewed") {
                        play("sessionStart");
                        continue;
                    }
                    if (event.type === "session.created") {
                        const { sessionID } = event.data;
                        const now = Date.now();
                        // Duplicate setups each receive the same event; handle only once.
                        if (sharedLastHandledCreated?.sessionID === sessionID &&
                            now - sharedLastHandledCreated.at < CREATED_DEDUP_WINDOW_MS) {
                            continue;
                        }
                        sharedLastHandledCreated = { sessionID, at: now };
                        if (sharedSuppressNextSessionCreated) {
                            sharedSuppressNextSessionCreated = false;
                            continue;
                        }
                        // New session's first prompt: sessionCreated replaces the held
                        // promptSubmit sound for that prompt.
                        if (sharedPendingPromptSubmitTimer) {
                            clearTimeout(sharedPendingPromptSubmitTimer);
                            sharedPendingPromptSubmitTimer = null;
                        }
                        play("sessionCreated");
                        continue;
                    }
                    if (event.type === "session.status") {
                        const { sessionID, status } = event.data;
                        if (status.type === "idle") {
                            if (activeSessions.has(sessionID)) {
                                activeSessions.delete(sessionID);
                                play("stop");
                            }
                            continue;
                        }
                        activeSessions.add(sessionID);
                        continue;
                    }
                    if (event.type === "session.execution.failed") {
                        play("notification");
                        continue;
                    }
                    if (event.type === "permission.asked") {
                        play("permission");
                    }
                }
            }
            catch (error) {
                if (controller.signal.aborted) {
                    return;
                }
                const message = error instanceof Error ? error.message : "unknown error";
                log("error", `Event subscription failed: ${message}`);
            }
        })();
        // Abort only this setup's subscription. The shared player is left alone:
        // other setups may still be live, and a playing clip finishes naturally.
        return () => {
            controller.abort();
        };
    },
});
export default WarcraftSfxPlugin;
