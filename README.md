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

On first bootstrap (no `.opencode-sfx-seeded` marker in `soundRoot` and all event folders empty), the plugin copies the bundled clip for each event into that event's folder (including custom `eventFolders`) so everything works out of the box, then writes the marker. Clips you delete later are never restored and existing files are never overwritten.

Put one or more clips directly in each event folder (non-recursive):

| OpenCode event | Folder name |
|---|---|
| `tui.session.select`; `session.viewed`; TUI route session change (tab click) | `sessionStart/` |
| TUI start; TUI route to home (`/new`); `session.created` | `sessionCreated/` |
| `session.inbox.enqueued` (user item, root session) | `promptSubmit/` |
| `permission.asked` | `permission/` |
| `session.execution.failed` | `notification/` |
| `session.status` (`status.type === "idle"`) | `stop/` |

Supported file types:

- `.ogg`
- `.wav`
- `.mp3`

When an event fires, one clip is chosen at random from that folder at the moment it plays.

## Playback Queue

Playback happens in the TUI plugin, and the queue is shared by every OpenCode terminal on the machine (state in `~/.config/opencode/opencode-sfx-state.json`, guarded by a lock), so sounds never overlap across terminals either.

- A sound requested while another clip plays is queued; the playing clip is never interrupted.
- The queue holds at most 3 entries, one per event type (a repeated queued event collapses).
- When it overflows, the least important entry is dropped. Importance, highest first: `permission` > `notification` > `stop` > `promptSubmit` > `sessionCreated` > `sessionStart`.
- When a clip ends, the most important queued event is popped and played.

Timing notes: at startup and on `/new`, `sessionCreated` plays at opening and the lazily created first `session.created` is then suppressed; otherwise `promptSubmit` is held 200 ms so a new session's `session.created` can play `sessionCreated` instead. `sessionStart` plays when the routed session changes (the TUI exposes no route event, so the route is checked every 100 ms) or on `session.viewed` / `tui.session.select` for a session other than the last active one.

Playback only happens while a TUI is running; headless use (`opencode run`, server only) is silent. Set `"debug": true` to log plays to `~/.config/opencode/opencode-sfx-plays.log` (capped at 256 KB).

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
  "debug": false,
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
