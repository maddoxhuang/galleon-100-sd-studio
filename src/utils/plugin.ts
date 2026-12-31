import JSZip from 'jszip';
import screenPlayer from '../lib/screenPlayer.json';

/** The installer that Stream Deck opens, taken from the bundled ZIP. */
export async function readPluginInstaller(): Promise<Uint8Array> {
    const response = await fetch(screenPlayer.download);
    if (!response.ok) throw new Error('Missing plugin');
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    const installer = zip.file(`${screenPlayer.pluginUUID}.streamDeckPlugin`);
    if (!installer) throw new Error('Missing plugin installer');
    return installer.async('uint8array');
}

/** Whether an installed version is at least the bundled one. */
export function isCurrentPlugin(installed: string | null): boolean {
    if (!installed) return false;
    const numbers = (version: string) => version.split('.').map(Number);
    const have = numbers(installed), need = numbers(screenPlayer.version);
    for (let i = 0; i < need.length; i++) {
        if ((have[i] ?? 0) !== need[i]) return (have[i] ?? 0) > need[i];
    }
    return true;
}

export const shortVersion = (version: string) => version.split('.').slice(0, 3).join('.');
