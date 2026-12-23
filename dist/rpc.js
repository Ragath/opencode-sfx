import { Rpc } from "@opencode/plugin/rpc";
// Shared between the server plugin (handler) and the TUI plugin (caller).
// The TUI plugin calls newSession when the route becomes home (/new or
// /clear from a session) and sessionSwitched when the routed session
// changes (tab click), neither of which no server event signals reliably
// in v2 (session.viewed only fires for unread sessions).
export const SfxRpc = Rpc.define({
    id: "opencode-sfx",
    methods: {
        newSession: {
            input: { type: "object", properties: {}, additionalProperties: false },
            output: { type: "object", properties: {}, additionalProperties: false },
        },
        sessionSwitched: {
            input: {
                type: "object",
                properties: { sessionID: { type: "string" } },
                required: ["sessionID"],
                additionalProperties: false,
            },
            output: { type: "object", properties: {}, additionalProperties: false },
        },
    },
    events: {},
});
