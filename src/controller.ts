import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { appendFileSync, existsSync, statSync, truncateSync } from "node:fs"
import { basename, join } from "node:path"
import { CONFIG_DIR, type SfxConfig } from "./config.js"
import type { PlayerCommand } from "./player.js"
import { enqueue, popNext, type SoundEvent } from "./queue.js"
import { isProcessAlive, withState, type SharedState } from "./shared.js"
import type { SoundPicker } from "./sounds.js"

const POLL_MS = 200
// A clip that outlives this is assumed hung or orphaned.
const MAX_CLIP_MS = 60_000
const LOG_PATH = join(CONFIG_DIR, "opencode-sfx-plays.log")
const LOG_MAX_BYTES = 256 * 1024

export interface ControllerDeps {
  config: SfxConfig
  player: PlayerCommand | null
  picker: SoundPicker
  warn: (message: string) => void
}

// Plays at most one clip at a time across all terminals. Requests made while a
// clip plays are queued (max 3, least important dropped); when a clip ends the
// most important queued event is popped and played by whichever process
// notices first.
export class SoundController {
  private child: ChildProcess | null = null
  private myToken: string | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private ticking = false
  private disposed = false
  private readonly missingWarned = new Set<SoundEvent>()

  constructor(private readonly deps: ControllerDeps) {}

  request(event: SoundEvent): void {
    const { config, player } = this.deps
    if (this.disposed || !config.enabled || !config.events[event] || !player) {
      return
    }

    this.debug(`request ${event}`)
    void this.step(event)
    this.startPolling()
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }

    const token = this.myToken
    this.child?.kill()
    this.child = null
    this.myToken = null

    if (token) {
      await withState((state) => {
        if (state.playing?.token === token) {
          state.playing = null
        }
      }).catch(() => {})
    }
  }

  private startPolling(): void {
    if (this.timer || this.disposed) {
      return
    }
    this.timer = setInterval(() => void this.step(null), POLL_MS)
    this.timer.unref()
  }

  private stopPolling(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  // Enqueue an optional event, clear a dead lease, and start the next clip if
  // nothing is playing.
  private async step(incoming: SoundEvent | null): Promise<void> {
    if (this.ticking && incoming === null) {
      return
    }

    this.ticking = true
    try {
      const idle = await withState((state) => this.advance(state, incoming))
      if (idle === true || this.disposed) {
        this.stopPolling()
      }
    } catch (error) {
      this.deps.warn(`Playback failed: ${error instanceof Error ? error.message : "unknown error"}`)
    } finally {
      this.ticking = false
    }
  }

  // Runs under the shared lock. Returns true when nothing is playing or queued.
  private advance(state: SharedState, incoming: SoundEvent | null): boolean {
    if (incoming) {
      state.queue = enqueue(state.queue, incoming)
    }

    const lease = state.playing
    if (
      lease &&
      (!isProcessAlive(lease.ownerPid) ||
        (lease.playerPid !== null && !isProcessAlive(lease.playerPid)) ||
        Date.now() - lease.startedAt > MAX_CLIP_MS)
    ) {
      state.playing = null
    }

    while (!state.playing) {
      const { next, rest } = popNext(state.queue)
      state.queue = rest
      if (!next) {
        break
      }
      state.playing = this.spawnClip(next)
    }

    return !state.playing && state.queue.length === 0
  }

  private spawnClip(event: SoundEvent): SharedState["playing"] {
    const { player, picker } = this.deps
    if (!player) {
      return null
    }

    let soundPath = picker.pick(event)
    if (!soundPath || !existsSync(soundPath)) {
      if (!this.missingWarned.has(event)) {
        this.missingWarned.add(event)
        this.deps.warn(
          `No supported sound files found for "${event}" in ${this.deps.config.eventFolders[event]}. Add .ogg, .wav, or .mp3 files.`
        )
      }
      return null
    }

    const token = randomUUID()
    const invocation = [...player.args, soundPath]
    const child = spawn(player.command, invocation, { stdio: "ignore", windowsHide: true })
    this.child = child
    this.myToken = token
    this.debug(`play ${event} ${basename(soundPath)}`)

    child.on("error", (error) => {
      this.deps.warn(
        `Failed to play "${event}" sound with "${[player.command, ...invocation].join(" ")}": ${error.message}`
      )
      this.release(child, token)
    })
    child.on("close", () => this.release(child, token))
    child.unref()

    return { ownerPid: process.pid, playerPid: child.pid ?? null, token, startedAt: Date.now() }
  }

  // The clip ended: free the lease and immediately start the next queued clip.
  private release(child: ChildProcess, token: string): void {
    if (this.child === child) {
      this.child = null
      this.myToken = null
    }
    if (this.disposed) {
      return
    }

    void withState((state) => {
      if (state.playing?.token === token) {
        state.playing = null
      }
      this.advance(state, null)
    }).catch(() => {})
    this.startPolling()
  }

  private debug(message: string): void {
    if (!this.deps.config.debug) {
      return
    }
    try {
      if (existsSync(LOG_PATH) && statSync(LOG_PATH).size > LOG_MAX_BYTES) {
        truncateSync(LOG_PATH, 0)
      }
      appendFileSync(LOG_PATH, `${new Date().toISOString()} pid=${process.pid} ${message}\n`)
    } catch {}
  }
}
