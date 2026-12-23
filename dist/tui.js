import { Plugin } from "@opencode/plugin/tui";
import { loadConfig } from "./config.js";
import { SoundController } from "./controller.js";
import { resolvePlayer } from "./player.js";
import { bootstrapSoundFolders, SoundPicker } from "./sounds.js";
// promptSubmit is held briefly so a new session's first-prompt
// session.created can play sessionCreated in its place.
const PROMPT_SUBMIT_HOLD_MS = 200;
const ROUTE_POLL_MS = 100;
// The TUI exposes no route-change subscription, so /new (route -> home) and
// tab switches (routed session changes) are detected by watching the route.
export default Plugin.define({
    id: "opencode-sfx",
    setup(context) {
        const { config, warnings } = loadConfig(context.options);
        const log = (message) => console.warn(`[opencode-sfx] ${message}`);
        const startupWarnings = [...warnings, ...bootstrapSoundFolders(config)];
        const { player, warning } = resolvePlayer(config);
        if (warning) {
            startupWarnings.push(warning);
        }
        startupWarnings.forEach(log);
        const controller = new SoundController({
            config,
            player,
            picker: new SoundPicker(config),
            warn: log,
        });
        const play = (event) => controller.request(event);
        const activeSessions = new Set();
        let lastActiveSessionID = null;
        let suppressNextSessionCreated = false;
        let promptTimer = null;
        const handlePromptSubmit = () => {
            if (promptTimer) {
                return;
            }
            promptTimer = setTimeout(() => {
                promptTimer = null;
                play("promptSubmit");
            }, PROMPT_SUBMIT_HOLD_MS);
            promptTimer.unref();
        };
        const playOpening = () => {
            play("sessionCreated");
            suppressNextSessionCreated = true;
        };
        const switchedTo = (sessionID) => {
            if (sessionID === lastActiveSessionID) {
                return;
            }
            lastActiveSessionID = sessionID;
            play("sessionStart");
        };
        // The TUI opening is a session opening: the first session is created
        // lazily with the first prompt, whose session.created is then suppressed.
        playOpening();
        const unsubscribe = [
            context.data.on("session.created", (event) => {
                if (!event.data.parentID) {
                    lastActiveSessionID = event.data.sessionID;
                }
                if (suppressNextSessionCreated && promptTimer) {
                    suppressNextSessionCreated = false;
                    return;
                }
                suppressNextSessionCreated = false;
                play("sessionCreated");
                if (promptTimer) {
                    clearTimeout(promptTimer);
                    promptTimer = null;
                }
            }),
            context.data.on("session.inbox.enqueued", (event) => {
                if (event.data.item.type !== "user") {
                    return;
                }
                if (context.data.session.get(event.data.sessionID)?.parentID) {
                    return;
                }
                handlePromptSubmit();
            }),
            context.data.on("session.status", (event) => {
                const { sessionID, status } = event.data;
                if (status.type !== "idle") {
                    activeSessions.add(sessionID);
                    return;
                }
                if (activeSessions.delete(sessionID)) {
                    play("stop");
                }
            }),
            context.data.on("session.execution.failed", () => play("notification")),
            context.data.on("permission.asked", () => play("permission")),
            context.data.on("session.viewed", (event) => switchedTo(event.data.sessionID)),
            context.data.on("tui.session.select", (event) => switchedTo(event.data.sessionID)),
        ];
        let previous = context.ui.router.current();
        const routeTimer = setInterval(() => {
            const current = context.ui.router.current();
            const before = previous;
            previous = current;
            if (before.type === "session" && current.type === "home") {
                playOpening();
            }
            else if (current.type === "session" &&
                (before.type !== "session" || before.sessionID !== current.sessionID)) {
                switchedTo(current.sessionID);
            }
        }, ROUTE_POLL_MS);
        routeTimer.unref();
        return async () => {
            clearInterval(routeTimer);
            unsubscribe.forEach((off) => off());
            if (promptTimer) {
                clearTimeout(promptTimer);
                promptTimer = null;
            }
            await controller.dispose();
        };
    },
});
