# opencode-sfx

OpenCode plugin that plays your own sound effects for key agent moments.

## Installation

Requires OpenCode V2. Add it to your OpenCode config, OpenCode will download/manage it for you:

```json
{
  "plugins": ["opencode-sfx"]
}
```

## Event Folders

Default sound root:

`~/.config/opencode/opencode-sfx/sounds`

On startup, the plugin checks whether this root and each event folder already exists before creating anything new. It never deletes existing files.

If `soundRoot` is missing on first bootstrap, the plugin copies the entire bundled `assets/` tree into `soundRoot` so event folders are prefilled out of the box. It also seeds bundled assets when all configured event folders are empty.

Put one or more clips directly in each event folder (non-recursive):

| OpenCode event | Folder name |
|---|---|
| `tui.session.select`; `session.viewed`; TUI route session change (tab click, via TUI plugin RPC) | `sessionStart/` |
| session opening (plugin setup); TUI route to home (`/new`, via TUI plugin RPC); `session.created` | `sessionCreated/` |
| `tui.command.execute` (`prompt.submit`); `session.inbox.enqueued` (user item, root session) | `promptSubmit/` |
| `permission.asked` | `permission/` |
| `session.execution.failed` | `notification/` |
| `session.status` (`status.type === "idle"`) | `stop/` |

Supported file types:

- `.ogg`
- `.wav`
- `.mp3`

When an event fires, one clip is chosen at random from that folder. Sounds never overlap: events that fire while a clip is already playing are skipped and the playing clip finishes. Playback is tracked process-wide across all plugin instances (server events are delivered to every location instance, so per-instance tracking would play one clip per instance for the same event), but `sessionCreated` and `sessionStart` only play on the active instance for their location (the first live setup for that location; duplicate setups from repeated discovery or `/reload` are inactive for those sounds), while other sounds are unrestricted. `promptSubmit` also fires on `session.inbox.enqueued` user items for root sessions, because the TUI-local `prompt.submit` command is not published to the server event bus. At startup, `sessionCreated` plays when the session opens (before the first message); the first `session.created` event coinciding with that first prompt is then suppressed because OpenCode creates the initial session lazily on the first prompt; likewise `/new` plays `sessionCreated` at opening: the bundled TUI plugin watches for the route becoming home and calls the server plugin over RPC (no server event fires for `/new` in v2). For a new session started later, `promptSubmit` is held for 200 ms so its `session.created` can play `sessionCreated` at session start instead. `sessionStart` plays when switching to a session to make it active — on tab click the TUI plugin reports the session change over RPC (`session.viewed` only fires for unread sessions and also as an idle acknowledgement at turn end for the already-active session, which is ignored; `tui.session.select` only for external selection) — unless another clip such as `sessionCreated` is still playing.

## Configuration

Optional config file:

`~/.config/opencode/opencode-sfx.json`

Minimal example:

```json
{
  "enabled": true
}
```

The same fields can also be passed as V2 plugin options in `opencode.json(c)`, which take precedence over the config file (`events` and `eventFolders` are merged per event):

```jsonc
{
  "plugins": [
    {
      "package": "opencode-sfx",
      "options": { "enabled": true }
    }
  ]
}
```

Full example:

```json
{
  "enabled": true,
  "soundRoot": "opencode-sfx/sounds",
  "playerCommand": "ffplay",
  "playerArgs": ["-loglevel", "quiet", "-nodisp", "-autoexit"],
  "events": {
    "sessionStart": true,
    "sessionCreated": true,
    "promptSubmit": true,
    "notification": true,
    "permission": true,
    "stop": true
  },
  "eventFolders": {
    "sessionStart": "sessionStart",
    "sessionCreated": "sessionCreated",
    "promptSubmit": "promptSubmit",
    "notification": "notification",
    "permission": "permission",
    "stop": "stop"
  }
}
```

Config notes:

- If `playerCommand` is omitted, the plugin auto-detects a player:
  - macOS: `afplay`, then `ffplay`
  - Linux: `paplay`, then `aplay`, then `ffplay`
  - Windows: `ffplay`
- `playerCommand` should be an executable name/path, and `playerArgs` should list each argument separately.
- Relative `soundRoot` paths are resolved from `~/.config/opencode/`.
- Relative `eventFolders` paths are resolved from `soundRoot`.
- Event folder scanning is non-recursive.

## Asset Source

Sample Warcraft clips in `assets/` come from:

- https://www.wowhead.com/sounds/name:peon
- https://www.wowhead.com/sounds/name:peasant

See `assets/README.md` for exact file list.

## License

Plugin code is MIT (`LICENSE`).

Game audio remains property of its original rights holders.
