import { Plugin } from "@opencode/plugin";
// Playback lives in the TUI plugin (./tui). This server entry exists so the
// package still loads as a v2 plugin; it intentionally does nothing.
export default Plugin.define({
    id: "opencode-sfx",
    setup() { },
});
