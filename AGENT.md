# AGENT.md

## Project Overview

`opencode-sfx` is an OpenCode v2 **TUI plugin** that plays short audio clips for key OpenCode events.
Each event maps to a folder; a random clip from it is picked when the clip actually plays.
OpenCode v2 compatibility is critical: use `@opencode/plugin/tui` (`Plugin.define`, `context.data.on`, `context.ui.router`).

## Layout

- `src/tui.ts` – plugin entry (`./tui` export): maps v2 events to `SoundEvent`s and calls the controller
- `src/index.ts` – no-op server entry so the package still loads as a v2 plugin (playback is TUI-only; headless is silent)
- `src/queue.ts` – pure priority queue logic (max 3, one per event, drop least important, pop most important); unit tested in `src/queue.test.ts`
- `src/shared.ts` – cross-terminal state file (`~/.config/opencode/opencode-sfx-state.json`) + `mkdir` lock with stale-lock recovery
- `src/controller.ts` – one clip at a time across all terminals; spawns the player, releases the lease on clip end and pops the next queued event; takes over if the owner process died
- `src/config.ts`, `src/player.ts`, `src/sounds.ts` – config loading, player detection, folder scan/seeding/random pick

## Event Model

Events/folders: `sessionStart`, `sessionCreated`, `promptSubmit`, `notification`, `permission`, `stop`.
Importance (highest first): permission > notification > stop > promptSubmit > sessionCreated > sessionStart.
Folder scanning is non-recursive and only considers `.ogg`, `.wav`, `.mp3`.

v2 mapping (events carry `data`, not V1 `properties`):

- `session.inbox.enqueued` with a user item for a root session (checked via `context.data.session.get`, no `parentID`) -> `promptSubmit`, held 200 ms so a new session's `session.created` can play `sessionCreated` instead
- `session.created` -> `sessionCreated`, except the lazy duplicate right after an opening sound while a prompt hold is pending
- TUI start and route session -> home (`/new`) -> `sessionCreated` at opening (then suppress that session's lazy `session.created`)
- `tui.session.select` / `session.viewed` / routed session change -> `sessionStart`, only when the session differs from the last active one. The TUI has no route-change event, so `ui.router.current()` is checked every 100 ms
- `session.status` idle after a non-idle status -> `stop`
- `session.execution.failed` -> `notification`
- `permission.asked` -> `permission`

## Queue Rules

- Never interrupt the playing clip
- Max 3 queued entries, one per event type; overflow drops the least important (possibly the incoming one)
- On clip end, pop the most important entry and play it
- The queue is shared across terminals via the state file; whichever process notices a free slot plays the next clip using its own config

## Bootstrap Rules (Important)

1. Ensure `soundRoot` and each event folder exist.
2. If there is no `.opencode-sfx-seeded` marker and all event folders are empty, copy `assets/<event>/*` into each event folder (custom `eventFolders` included), then write the marker.
3. Never delete files, never overwrite existing files, never re-seed after the marker exists.

## Config Notes

- Config file: `~/.config/opencode/opencode-sfx.json`; plugin `options` override it, with `events`/`eventFolders` merged per key
- Fields: `enabled`, `debug` (opt-in play log), `playerCommand`, `playerArgs`, `events`, `soundRoot`, `eventFolders`

## Development Notes

- `dist/` is build output but MUST be committed: the plugin is installed from GitHub (`"plugins": ["github:Ragath/opencode-sfx"]`), which does not run a build. Use `commit-push.bat "message"` (typecheck, build, commit everything, push) so `dist/` always matches the sources.
- Validate changes with:
  - `npm run typecheck`
  - `npm run build:dist`
  - `npm test` (queue unit tests)
