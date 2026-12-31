/** A file the user chose. Its content is served by desktop/main.cjs under the id; the path stays there. */
export interface ChosenFile { id: string; name: string }
export interface RecentFile { name: string; folder: string }

interface Commands {
    state: [undefined, { version: string; exportFolder: string; recent: RecentFile[] }];
    open: [undefined, ChosenFile | null];
    'open-recent': [number, ChosenFile | null];
    'pick-profile': [undefined, ChosenFile | null];
    opened: [string | undefined, RecentFile[]];
    new: [undefined, void];
    save: [{ bytes: Uint8Array; name: string; saveAs: boolean }, { name: string; recent: RecentFile[] } | null];
    'confirm-discard': [undefined, 'save' | 'discard' | 'cancel'];
    document: [{ title: string; dirty: boolean }, void];
    close: [{ force: boolean } | undefined, void];
    'choose-export-folder': [undefined, string];
    export: [{ name: string; bytes: Uint8Array }[], string[]];
    'show-exported': [undefined, void];
    keyboard: [string, { streamDeck: boolean; plugin: string | null }];
    'hand-off': [{ kind: 'plugin' | 'profile'; name: string; bytes?: Uint8Array }, void];
    language: [string, void];
    'clear-recent': [undefined, void];
    progress: [number | null, void];
}

/** What desktop/preload.cjs offers to the interface. */
interface Bridge {
    call: (command: string, payload?: unknown) => Promise<unknown>;
    dropped: (file: File) => Promise<ChosenFile | null>;
    onSaveAndClose: (listener: () => void) => void;
}

declare global {
    interface Window { studio: Bridge }
}

type Payload<K extends keyof Commands> = undefined extends Commands[K][0] ? [payload?: Commands[K][0]] : [payload: Commands[K][0]];

/** Asks the main process for one of the commands in desktop/main.cjs. */
export const call = <K extends keyof Commands>(command: K, ...[payload]: Payload<K>) =>
    window.studio.call(command, payload) as Promise<Commands[K][1]>;

export async function readChosen(chosen: ChosenFile): Promise<File> {
    const response = await fetch(`/__app/file/${chosen.id}`);
    if (!response.ok) throw new Error('The chosen file could not be read.');
    return new File([await response.blob()], chosen.name);
}
