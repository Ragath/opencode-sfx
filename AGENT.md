# AGENT.md

## Project Overview

`opencode-sfx` is an OpenCode plugin that plays short audio clips for key OpenCode events.
Instead of mapping each event to one file, the plugin maps each event to a folder and picks a random clip from that folder when the event fires.

Primary implementation lives in `src/index.ts`. It is an OpenCode V2 plugin: it default-exports
`Plugin.define({ id: "opencode-sfx", setup(ctx) })` from `@opencode/plugin`, reads options from
`ctx.options` (merged over `~/.config/opencode/opencode-sfx.json`), and plays sounds from a
`ctx.event.subscribe()` loop driven by an `AbortController` returned as setup cleanup.

## Event Model

Supported events/folders:

- `sessionStart`
- `sessionCreated`
- `promptSubmit`
- `notification`
- `permission`
- `stop`

Runtime scans each event folder non-recursively and only considers `.ogg`, `.wav`, and `.mp3` files.

V2 event mapping (events carry `data`, not V1 `properties`):

- `tui.command.execute` with `data.command === "prompt.submit"` -> `promptSubmit`; TUI-internal execution does not publish it to the server event bus, so `session.inbox.enqueued` with a user item for a root session (no `parentID`, via `ctx.session.get`) is the reliable server-side trigger -> `promptSubmit` (both funnel into the same 200 ms hold; the pending-timer guard dedupes)
- `session.created` -> `sessionCreated` (except the lazy duplicate coinciding with a held first prompt: OpenCode creates the initial session lazily on the first prompt, so setup plays `sessionCreated` at opening and suppresses that first `session.created` only while a prompt hold is pending; an eager creation with no prompt pending plays normally)
- `tui.command.execute` with `data.command === "session.new"` / `"session.clear"` -> `sessionCreated` at opening (then suppresses that session's lazy `session.created`). Internal TUI `/new` publishes no server event in v2, so `src/tui.ts` (TUI entrypoint, `./tui` export) polls `ui.router.current()` for session->home transitions and calls the `SfxRpc.newSession` RPC method (`src/rpc.ts`), registered only by the active instance, which plays `sessionCreated` through the normal gated `play()`. For later new sessions, `promptSubmit` is held 200 ms so a concurrent `session.created` plays `sessionCreated` at session start instead. Playback is tracked process-wide (`globalThis`/`Symbol.for("opencode-sfx.active-player")`) because server events are broadcast to every location instance and per-instance tracking played one clip per instance for the same event (e.g. five overlapping `notification` sounds for one error); `sessionCreated`/`sessionStart` only play on the active instance for a location — first live setup for `ctx.location` directory+workspaceID, tracked process-wide via `globalThis`/`Symbol.for("opencode-sfx.active-instances")` and released on cleanup — while other sounds are unrestricted.
- `tui.session.select` / `session.viewed` -> `sessionStart` (switching to a session to make it active; TUI-internal navigation does not publish `tui.session.select`, and `session.viewed` only fires when focusing an unread session, so the TUI plugin also reports every routed-session change via `SfxRpc.sessionSwitched`). `session.viewed` also fires as an idle acknowledgement when the already-active session's turn ends — ignored unless the session changed from the last active one (seeded by root `session.created` and RPC switches). Never overlaps: skipped while another clip is playing.
- `session.status` idle after a non-idle status for that session -> `stop`
- `session.execution.failed` (V1 `session.error` has no V2 equivalent) -> `notification`
- `permission.asked` (V1 `permission.updated` + `permission.ask` hook) -> `permission`

## Bootstrap Rules (Important)

On plugin startup:

1. Ensure `soundRoot` exists.
2. Ensure each event folder exists under the resolved config.
3. If `soundRoot` did not exist before startup (first bootstrap), copy the entire bundled `assets/` tree into `soundRoot`.

Bootstrap copy behavior:

- Recursive directory copy.
- Never delete files.
- Never overwrite existing files.
- Create missing destination directories as needed.

## Assets Convention

Bundled defaults are sourced from the repo `assets/` directory.
To change default out-of-box sounds, update files under `assets/` (especially event folders).

## Config Notes

- Config file: `~/.config/opencode/opencode-sfx.json`; V2 plugin `options` (`ctx.options`) override it, with `events`/`eventFolders` merged per event
- Key fields:
  - `enabled`
  - `playerCommand`
  - `playerArgs`
  - `events`
  - `soundRoot`
  - `eventFolders`

## Development Notes

- Keep file operations safe: do not remove user files during bootstrap.
- Preserve non-recursive event folder scanning behavior.
- Validate changes with:
  - `npm run typecheck`
  - `npm run build:dist`
