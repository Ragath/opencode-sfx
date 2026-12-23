import { type SoundEvent } from "./queue.js";
export interface SfxConfig {
    enabled: boolean;
    debug: boolean;
    playerCommand: string | null;
    playerArgs: string[];
    events: Record<SoundEvent, boolean>;
    soundRoot: string;
    eventFolders: Record<SoundEvent, string>;
}
export interface LoadConfigResult {
    config: SfxConfig;
    warnings: string[];
}
export declare const CONFIG_DIR: string;
export declare const CONFIG_PATH: string;
export declare function loadConfig(options?: Record<string, unknown>): LoadConfigResult;
