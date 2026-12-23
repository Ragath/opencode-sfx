import type { SfxConfig } from "./config.js";
import { type SoundEvent } from "./queue.js";
export declare function readSoundFolder(folderPath: string): string[];
export declare function bootstrapSoundFolders(config: SfxConfig): string[];
export declare class SoundPicker {
    private readonly config;
    private readonly sets;
    private readonly last;
    constructor(config: SfxConfig);
    refresh(): void;
    pick(name: SoundEvent): string | null;
}
