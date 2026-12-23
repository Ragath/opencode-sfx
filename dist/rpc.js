import { Rpc } from "@opencode/plugin/rpc";
// Shared between the server plugin (handler) and the TUI plugin (caller).
// The TUI plugin calls newSession when the route becomes home (/new or
// /clear from a session), which no server event signals in v2.
export const SfxRpc = Rpc.define({
    id: "opencode-sfx",
    methods: {
        newSession: {
            input: { type: "object", properties: {}, additionalProperties: false },
            output: { type: "object", properties: {}, additionalProperties: false },
        },
    },
    events: {},
});
