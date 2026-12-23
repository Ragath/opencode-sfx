import { type SoundEvent } from "./queue.js";
export interface SharedState {
    playing: {
        ownerPid: number;
        playerPid: number | null;
        token: string;
        startedAt: number;
    } | null;
    queue: SoundEvent[];
}
export declare const STATE_PATH: string;
export declare function emptyState(): SharedState;
export declare function isProcessAlive(pid: number | null | undefined): boolean;
export declare function readState(): SharedState;
export declare function writeState(state: SharedState): void;
export declare function withState<T>(fn: (state: SharedState) => T): Promise<T | undefined>;
