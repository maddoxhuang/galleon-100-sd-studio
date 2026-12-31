/* eslint-disable @typescript-eslint/no-require-imports */
const path = require('node:path');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');

/** Whether Windows knows a program that imports Stream Deck profiles. */
function hasStreamDeck(run = execFile) {
    // Windows always sets SystemRoot; the full path keeps another reg.exe from being used.
    const reg = path.join(process.env.SystemRoot, 'System32', 'reg.exe');
    return new Promise(resolve => run(reg, ['query', 'HKCR\\.streamDeckProfile', '/ve'], { windowsHide: true, timeout: 5000 }, error => resolve(!error)));
}

/** The version of an installed Stream Deck plugin, or null. */
async function installedPlugin(appData, uuid) {
    try {
        const manifest = await fs.readFile(path.join(appData, 'Elgato', 'StreamDeck', 'Plugins', `${uuid}.sdPlugin`, 'manifest.json'), 'utf8');
        const { Version } = JSON.parse(manifest.replace(/^\uFEFF/, ''));
        return typeof Version === 'string' && /^\d+(\.\d+)*$/.test(Version) ? Version : null;
    } catch { return null; }
}

module.exports = { hasStreamDeck, installedPlugin };
