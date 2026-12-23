import { Plugin } from "@opencode/plugin";
import { SfxRpc } from "./rpc.js";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const SERVICE_NAME = "opencode-sfx";
const CONFIG_DIR = join(homedir(), ".config", "opencode");
const CONFIG_PATH = join(CONFIG_DIR, "opencode-sfx.json");
const PLAY_LOG_PATH = join(CONFIG_DIR, "opencode-sfx-plays.log");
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
// One active setup per location: OpenCode can run setup() several times for
// the same location (duplicate discovery, /reload), and each instance only
// tracks its own playback. sessionCreated/sessionStart play only on the
// active instance; other sounds are unrestricted. The registry is
// process-wide (globalThis + Symbol.for) because a second copy of the plugin
// can be a second module instance.
//
// Server events are broadcast to every location instance (one setup per
// workspace directory), so per-instance playback tracking lets each instance
// spawn its own clip for the same event — e.g. five overlapping notification
// sounds for one error. The currently playing clip is therefore tracked
// process-wide as well: whichever instance spawns first wins, the rest skip.
const ACTIVE_INSTANCES_KEY = Symbol.for("opencode-sfx.active-instances");
const activeInstances = globalThis[ACTIVE_INSTANCES_KEY] ??= new Set();
const ACTIVE_PLAYER_KEY = Symbol.for("opencode-sfx.active-player");
const sharedPlayerState = globalThis[ACTIVE_PLAYER_KEY] ??= { current: null, event: null };
// prompt.submit arrives just before session.created for a new session's
// first prompt; hold the prompt sound briefly so sessionCreated can win.
const PROMPT_SUBMIT_HOLD_MS = 200;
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
        // The clip this setup spawned (for cleanup); whether any clip is
        // playing is tracked process-wide in sharedPlayerState.
        let spawnedPlayer = null;
        let suppressNextSessionCreated = false;
        let pendingPromptSubmitTimer = null;
        const locationKey = `${ctx.location.directory}\0${ctx.location.workspaceID ?? ""}`;
        const isActiveInstance = !activeInstances.has(locationKey);
        if (isActiveInstance) {
            activeInstances.add(locationKey);
        }
        const activeSessions = new Set();
        let lastActiveSessionID = null;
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
        // Diagnostics: one line per setup/spawn in ~/.config/opencode/opencode-sfx-plays.log
        const debugPlay = (message) => {
            try {
                appendFileSync(PLAY_LOG_PATH, `${new Date().toISOString()} loc=${ctx.location.directory} active=${isActiveInstance} ${message}\n`);
            }
            catch { }
        };
        debugPlay("setup");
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
            // sessionCreated/sessionStart only play on the active instance for
            // this location; other sounds are unrestricted.
            if ((eventName === "sessionCreated" || eventName === "sessionStart") &&
                !isActiveInstance) {
                return false;
            }
            // Several events can fire in the same burst at session start
            // (sessionStart, session.created, the first prompt.submit), and every
            // server event is delivered to all location instances. Skip while any
            // instance is playing so sounds never overlap or duplicate — except
            // notification: a fast execution failure lands while the promptSubmit
            // clip is still playing, and dropping the error sound is worse than
            // cutting the prompt clip off. Never preempt a notification with
            // another notification: every instance receives the same failure, so
            // the first instance's clip must win and the rest skip.
            if (sharedPlayerState.current) {
                if (eventName === "notification" &&
                    sharedPlayerState.event !== "notification") {
                    debugPlay("preempt notification");
                    sharedPlayerState.current.kill();
                    sharedPlayerState.current = null;
                    sharedPlayerState.event = null;
                }
                else {
                    debugPlay(`skip ${eventName} busy`);
                    return false;
                }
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
            spawnedPlayer = child;
            sharedPlayerState.current = child;
            sharedPlayerState.event = eventName;
            debugPlay(`play ${eventName} ${basename(soundPath)}`);
            const clearActivePlayer = () => {
                if (sharedPlayerState.current === child) {
                    sharedPlayerState.current = null;
                    sharedPlayerState.event = null;
                }
                if (spawnedPlayer === child) {
                    spawnedPlayer = null;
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
        // Hold briefly: if this is a new session's first prompt, its
        // session.created follows within milliseconds and should play instead of
        // promptSubmit (handled in the event loop below). The pending-timer guard
        // also dedupes the triggers that can both fire for one prompt (the TUI
        // command event on clients that publish it, and the server-side
        // session.inbox.enqueued user item).
        const handlePromptSubmit = () => {
            if (!pendingPromptSubmitTimer) {
                pendingPromptSubmitTimer = setTimeout(() => {
                    pendingPromptSubmitTimer = null;
                    play("promptSubmit");
                }, PROMPT_SUBMIT_HOLD_MS);
                pendingPromptSubmitTimer.unref();
            }
        };
        // OpenCode creates the initial session lazily on the first prompt, so
        // session.created arrives with promptSubmit instead of at opening.
        // Play sessionCreated at opening (setup) and suppress the first lazy
        // session.created as a duplicate. sessionStart is reserved for switching
        // to a session (see tui.session.select / session.viewed below).
        if (play("sessionCreated")) {
            suppressNextSessionCreated = true;
        }
        // The TUI plugin calls these when /new navigates home or the routed
        // session changes (tab click), which publish no reliable server event
        // in v2. Only the active instance registers them.
        let rpcRegistration = null;
        if (isActiveInstance) {
            try {
                rpcRegistration = await ctx.rpc.register(SfxRpc, {
                    newSession: async () => {
                        if (play("sessionCreated")) {
                            suppressNextSessionCreated = true;
                        }
                        return {};
                    },
                    sessionSwitched: async (input) => {
                        const sessionID = input.sessionID;
                        if (typeof sessionID === "string") {
                            lastActiveSessionID = sessionID;
                        }
                        play("sessionStart");
                        return {};
                    },
                });
            }
            catch (error) {
                const message = error instanceof Error ? error.message : "unknown error";
                log("warn", `Failed to register RPC: ${message}`);
            }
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
                        "session.inbox.enqueued",
                        "session.execution.failed",
                        "permission.asked",
                    ],
                })) {
                    if (event.type === "tui.command.execute" &&
                        event.data.command === "prompt.submit") {
                        debugPlay("event tui.command.execute prompt.submit");
                        handlePromptSubmit();
                        continue;
                    }
                    // prompt.submit is a TUI-local command: TUI-internal execution does
                    // not publish it to the server event bus, so server plugins never
                    // see it. The server-side equivalent of a submitted prompt is a
                    // user item landing in the session inbox. Subagent sessions also
                    // enqueue user items; only root sessions (no parentID) count as
                    // prompts the user submitted. If the lookup fails, fall back to
                    // treating it as a prompt.
                    if (event.type === "session.inbox.enqueued" &&
                        event.data.item.type === "user") {
                        const { sessionID } = event.data;
                        void (async () => {
                            try {
                                const info = await ctx.session.get({ sessionID });
                                if (info?.parentID) {
                                    return;
                                }
                            }
                            catch { }
                            debugPlay("event session.inbox.enqueued user");
                            handlePromptSubmit();
                        })();
                        continue;
                    }
                    // /new (and /clear) opens a fresh session screen before the first
                    // message: play sessionCreated at opening, then suppress that
                    // session's lazy session.created at its first prompt.
                    if (event.type === "tui.command.execute" &&
                        (event.data.command === "session.new" ||
                            event.data.command === "session.clear")) {
                        if (play("sessionCreated")) {
                            suppressNextSessionCreated = true;
                        }
                        continue;
                    }
                    // Switching to a session to make it active. tui.session.select is
                    // published for external/GUI selection; TUI-internal navigation does
                    // not publish it, but focusing an unread session publishes
                    // session.viewed instead. That same session.viewed also fires when
                    // the active session's turn goes idle (idle acknowledgement), so
                    // only treat it as a switch when the session actually changed.
                    // play() skips while another clip (e.g. sessionCreated at opening
                    // or stop at turn end) is still playing.
                    if (event.type === "tui.session.select" ||
                        event.type === "session.viewed") {
                        const { sessionID } = event.data;
                        if (sessionID === lastActiveSessionID) {
                            continue;
                        }
                        lastActiveSessionID = sessionID;
                        play("sessionStart");
                        continue;
                    }
                    if (event.type === "session.created") {
                        if (!event.data.parentID) {
                            lastActiveSessionID = event.data.sessionID;
                        }
                        // Suppress only the lazy duplicate that coincides with the
                        // first prompt (held timer pending). An eager creation with
                        // no prompt pending (e.g. /new in clients that create the
                        // session immediately) is a genuine opening: play it.
                        if (suppressNextSessionCreated && pendingPromptSubmitTimer) {
                            suppressNextSessionCreated = false;
                            continue;
                        }
                        suppressNextSessionCreated = false;
                        // New session's first prompt: sessionCreated replaces the held
                        // promptSubmit sound for that prompt. On an inactive instance
                        // play() skips sessionCreated and the held prompt still plays.
                        if (play("sessionCreated") && pendingPromptSubmitTimer) {
                            clearTimeout(pendingPromptSubmitTimer);
                            pendingPromptSubmitTimer = null;
                        }
                        continue;
                    }
                    if (event.type === "session.status") {
                        const { sessionID, status } = event.data;
                        if (status.type === "idle") {
                            debugPlay(`event session.status idle active=${activeSessions.has(sessionID)}`);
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
                        debugPlay("event session.execution.failed");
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
        return () => {
            controller.abort();
            void rpcRegistration?.dispose();
            if (pendingPromptSubmitTimer) {
                clearTimeout(pendingPromptSubmitTimer);
                pendingPromptSubmitTimer = null;
            }
            if (spawnedPlayer) {
                if (sharedPlayerState.current === spawnedPlayer) {
                    sharedPlayerState.current = null;
                    sharedPlayerState.event = null;
                }
                spawnedPlayer.kill();
                spawnedPlayer = null;
            }
            if (isActiveInstance) {
                activeInstances.delete(locationKey);
            }
        };
    },
});
export default WarcraftSfxPlugin;
