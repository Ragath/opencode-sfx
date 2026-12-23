import { type SfxConfig } from "./config.js";
import type { PlayerCommand } from "./player.js";
import { type SoundEvent } from "./queue.js";
import type { SoundPicker } from "./sounds.js";
export interface ControllerDeps {
    config: SfxConfig;
    player: PlayerCommand | null;
    picker: SoundPicker;
    warn: (message: string) => void;
}
export declare class SoundController {
    private readonly deps;
    private child;
    private myToken;
    private timer;
    private ticking;
    private disposed;
    private readonly missingWarned;
    constructor(deps: ControllerDeps);
    request(event: SoundEvent): void;
    dispose(): Promise<void>;
    private startPolling;
    private stopPolling;
    private step;
    private advance;
    private spawnClip;
    private release;
    private debug;
}
