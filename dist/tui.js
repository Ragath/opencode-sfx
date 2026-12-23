import { Plugin } from "@opencode/plugin/tui";
import { SfxRpc } from "./rpc.js";
// /new and /clear only navigate the TUI route to home, and switching tabs
// only changes the routed session; neither reliably publishes a server
// event in v2 (session.viewed fires only for unread sessions), so the TUI
// plugin watches the route and asks the server plugin (which owns
// playback) to play the corresponding sound.
export default Plugin.define({
    id: "opencode-sfx",
    setup(context) {
        let previous = context.ui.router.current();
        const timer = setInterval(() => {
            const current = context.ui.router.current();
            const becameHome = previous.type === "session" && current.type === "home";
            const switchedSession = current.type === "session" &&
                (previous.type !== "session" || previous.sessionID !== current.sessionID);
            previous = current;
            const rpc = context.client.rpc(SfxRpc);
            if (becameHome) {
                void rpc.newSession({}).catch(() => { });
            }
            else if (switchedSession && current.type === "session") {
                void rpc.sessionSwitched({ sessionID: current.sessionID }).catch(() => { });
            }
        }, 100);
        timer.unref();
        return () => clearInterval(timer);
    },
});
