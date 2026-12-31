/** Undo history. Values are never changed in place, so a state is recognized by its identity. */
export interface History<T> {
    past: T[];
    present: T;
    future: T[];
    /** The control that made the last change, and when. */
    last: { group: string; time: number } | null;
}

const MERGE_MS = 1000;
const LIMIT = 200;

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], last: null });

/** Quick changes by one control, such as dragging a slider, become a single step. */
export function change<T>(history: History<T>, present: T, group: string, time: number): History<T> {
    const { last } = history;
    const merge = history.past.length > 0 && last?.group === group && time - last.time < MERGE_MS;
    return {
        past: merge ? history.past : [...history.past, history.present].slice(-LIMIT),
        present, future: [], last: { group, time },
    };
}

export function undo<T>(history: History<T>): History<T> {
    const present = history.past.at(-1);
    if (present === undefined) return history;
    return { past: history.past.slice(0, -1), present, future: [history.present, ...history.future], last: null };
}

export function redo<T>(history: History<T>): History<T> {
    const [present, ...future] = history.future;
    if (present === undefined) return history;
    return { past: [...history.past, history.present], present, future, last: null };
}
