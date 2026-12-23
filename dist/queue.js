export const SOUND_EVENTS = [
    "sessionStart",
    "sessionCreated",
    "promptSubmit",
    "notification",
    "permission",
    "stop",
];
export const MAX_QUEUE = 3;
// Higher number = more important. Priorities are unique, so ordering is total.
export const PRIORITY = {
    permission: 6,
    notification: 5,
    stop: 4,
    promptSubmit: 3,
    sessionCreated: 2,
    sessionStart: 1,
};
export function isSoundEvent(value) {
    return typeof value === "string" && value in PRIORITY;
}
// One entry per event type. When the queue overflows, the least important
// entry is dropped (which may be the incoming one).
export function enqueue(queue, event) {
    if (queue.includes(event)) {
        return [...queue];
    }
    const next = [...queue, event];
    while (next.length > MAX_QUEUE) {
        let lowest = 0;
        for (let index = 1; index < next.length; index++) {
            if (PRIORITY[next[index]] < PRIORITY[next[lowest]]) {
                lowest = index;
            }
        }
        next.splice(lowest, 1);
    }
    return next;
}
// Removes and returns the most important entry.
export function popNext(queue) {
    if (queue.length === 0) {
        return { next: null, rest: [] };
    }
    let best = 0;
    for (let index = 1; index < queue.length; index++) {
        if (PRIORITY[queue[index]] > PRIORITY[queue[best]]) {
            best = index;
        }
    }
    const rest = [...queue];
    const [next] = rest.splice(best, 1);
    return { next, rest };
}
