import { Rpc } from "@opencode/plugin/rpc";
// Shared between the server plugin (handler) and the TUI plugin (caller).
// The TUI plugin calls newSession when the route becomes home (/new or
// /clear from a session) and sessionSwitched when the routed session
// changes (tab click), neither of which no server event signals reliably
// in v2 (session.viewed only fires for unread sessions).
const emptyIo = {
    input: { type: "object", properties: {}, additionalProperties: false },
    output: { type: "object", properties: {}, additionalProperties: false },
};
export const SfxRpc = Rpc.define({
    id: "opencode-sfx",
    methods: {
        newSession: emptyIo,
        sessionSwitched: emptyIo,
    },
    events: {},
});
