import { type SfxConfig } from "./config.js";
export interface PlayerCommand {
    command: string;
    args: string[];
}
export interface ResolvePlayerResult {
    player: PlayerCommand | null;
    warning: string | null;
}
export declare function resolvePlayer(config: SfxConfig): ResolvePlayerResult;
