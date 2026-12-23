import { Plugin } from "@opencode/plugin/tui";
import { SfxRpc } from "./rpc.js";
// /new and /clear only navigate the TUI route to home; no server event is
// published for them in v2, so the TUI plugin watches the route and asks
// the server plugin (which owns playback) to play the opening sound.
export default Plugin.define({
    id: "opencode-sfx",
    setup(context) {
        let previous = context.ui.router.current();
        const timer = setInterval(() => {
            const current = context.ui.router.current();
            const becameHome = previous.type === "session" && current.type === "home";
            previous = current;
            if (!becameHome) {
                return;
            }
            void context.client
                .rpc(SfxRpc)
                .newSession({})
                .catch(() => { });
        }, 100);
        timer.unref();
        return () => clearInterval(timer);
    },
});
