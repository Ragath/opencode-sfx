import { spawnSync } from "node:child_process"
import { CONFIG_PATH, type SfxConfig } from "./config.js"

export interface PlayerCommand {
  command: string
  args: string[]
}

export interface ResolvePlayerResult {
  player: PlayerCommand | null
  warning: string | null
}

function isBareCommand(command: string): boolean {
  return !command.includes("/") && !command.includes("\\")
}

function commandExists(command: string): boolean {
  const checker = process.platform === "win32" ? "where" : "which"
  return spawnSync(checker, [command], { stdio: "ignore" }).status === 0
}

const FFPLAY: PlayerCommand = {
  command: "ffplay",
  args: ["-loglevel", "quiet", "-nodisp", "-autoexit"],
}

const AUTO_DETECT: Partial<Record<NodeJS.Platform, PlayerCommand[]>> = {
  darwin: [{ command: "afplay", args: [] }, FFPLAY],
  linux: [
    { command: "paplay", args: [] },
    { command: "aplay", args: [] },
    FFPLAY,
  ],
  win32: [FFPLAY],
}

export function resolvePlayer(config: SfxConfig): ResolvePlayerResult {
  if (config.playerCommand) {
    if (isBareCommand(config.playerCommand) && !commandExists(config.playerCommand)) {
      return {
        player: null,
        warning: `Configured playerCommand "${config.playerCommand}" was not found in PATH.`,
      }
    }

    return {
      player: { command: config.playerCommand, args: config.playerArgs },
      warning: null,
    }
  }

  for (const candidate of AUTO_DETECT[process.platform] ?? []) {
    if (commandExists(candidate.command)) {
      return { player: { ...candidate, args: [...candidate.args] }, warning: null }
    }
  }

  return {
    player: null,
    warning: `No audio player found. Install afplay/ffplay (macOS), paplay/aplay/ffplay (Linux), or ffplay (Windows), or set playerCommand in ${CONFIG_PATH}.`,
  }
}
