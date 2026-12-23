import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { SOUND_EVENTS, type SoundEvent } from "./queue.js"

export interface SfxConfig {
  enabled: boolean
  debug: boolean
  playerCommand: string | null
  playerArgs: string[]
  events: Record<SoundEvent, boolean>
  soundRoot: string
  eventFolders: Record<SoundEvent, string>
}

export interface LoadConfigResult {
  config: SfxConfig
  warnings: string[]
}

export const CONFIG_DIR = join(homedir(), ".config", "opencode")
export const CONFIG_PATH = join(CONFIG_DIR, "opencode-sfx.json")
const DEFAULT_SOUND_ROOT = join(CONFIG_DIR, "opencode-sfx", "sounds")

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error"
}

function readConfigFile(warnings: string[]): Record<string, unknown> {
  if (!existsSync(CONFIG_PATH)) {
    return {}
  }

  try {
    const parsed = JSON.parse(readFileSync(CONFIG_PATH, "utf-8")) as unknown
    if (!isObject(parsed)) {
      throw new Error("Configuration must be a JSON object")
    }
    return parsed
  } catch (error) {
    warnings.push(`Failed to parse ${CONFIG_PATH}: ${errorMessage(error)}`)
    return {}
  }
}

// Plugin options win over the config file; events/eventFolders merge per key.
function mergeOptions(
  parsed: Record<string, unknown>,
  options: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!options || !isObject(options) || Object.keys(options).length === 0) {
    return parsed
  }

  return {
    ...parsed,
    ...options,
    events: {
      ...(isObject(parsed.events) ? parsed.events : {}),
      ...(isObject(options.events) ? options.events : {}),
    },
    eventFolders: {
      ...(isObject(parsed.eventFolders) ? parsed.eventFolders : {}),
      ...(isObject(options.eventFolders) ? options.eventFolders : {}),
    },
  }
}

export function loadConfig(options?: Record<string, unknown>): LoadConfigResult {
  const warnings: string[] = []
  const parsed = mergeOptions(readConfigFile(warnings), options)

  const rawEvents = isObject(parsed.events) ? parsed.events : {}
  const rawFolders = isObject(parsed.eventFolders) ? parsed.eventFolders : {}

  const configuredRoot = optionalString(parsed.soundRoot)
  const soundRoot = configuredRoot
    ? isAbsolute(configuredRoot)
      ? configuredRoot
      : resolve(dirname(CONFIG_PATH), configuredRoot)
    : DEFAULT_SOUND_ROOT

  const events = {} as Record<SoundEvent, boolean>
  const eventFolders = {} as Record<SoundEvent, string>
  for (const name of SOUND_EVENTS) {
    events[name] = typeof rawEvents[name] === "boolean" ? rawEvents[name] : true

    const folder = optionalString(rawFolders[name])
    eventFolders[name] = folder
      ? isAbsolute(folder)
        ? folder
        : resolve(soundRoot, folder)
      : join(soundRoot, name)
  }

  if (parsed.playerArgs !== undefined && !Array.isArray(parsed.playerArgs)) {
    warnings.push("Ignoring playerArgs: expected an array of strings.")
  }

  return {
    config: {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
      debug: parsed.debug === true,
      playerCommand: optionalString(parsed.playerCommand) ?? null,
      playerArgs: Array.isArray(parsed.playerArgs)
        ? parsed.playerArgs.filter((value): value is string => typeof value === "string")
        : [],
      events,
      soundRoot,
      eventFolders,
    },
    warnings,
  }
}
