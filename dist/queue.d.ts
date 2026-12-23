export type SoundEvent = "sessionStart" | "sessionCreated" | "promptSubmit" | "notification" | "permission" | "stop";
export declare const SOUND_EVENTS: SoundEvent[];
export declare const MAX_QUEUE = 3;
export declare const PRIORITY: Record<SoundEvent, number>;
export declare function isSoundEvent(value: unknown): value is SoundEvent;
export declare function enqueue(queue: readonly SoundEvent[], event: SoundEvent): SoundEvent[];
export declare function popNext(queue: readonly SoundEvent[]): {
    next: SoundEvent | null;
    rest: SoundEvent[];
};
