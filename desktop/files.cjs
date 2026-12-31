/* eslint-disable @typescript-eslint/no-require-imports */
const path = require('node:path');

// Windows briefly refuses to replace a file that another process (antivirus,
// search indexer, backup) has open. These errors clear up after a moment.
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Returns a bare file name that is valid on Windows, or null when nothing usable is left. */
function safeFilename(value) {
    if (typeof value !== 'string') return null;
    // Control characters are invalid in Windows file names, so they are replaced too.
    // eslint-disable-next-line no-control-regex
    const name = value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
    if (!name || name.length > 200) return null;
    return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name;
}

/**
 * Replaces a file through a temporary one, so a crash never leaves half of it.
 * A rename that stays blocked falls back to writing the file in place.
 */
async function replaceFile(file, contents, { fs = require('node:fs/promises'), wait = sleep, retries = 5 } = {}) {
    const temporary = `${file}.tmp`;
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
        await fs.writeFile(temporary, contents);
        for (let attempt = 0; ; attempt++) {
            try {
                await fs.rename(temporary, file);
                return;
            } catch (error) {
                if (!RETRYABLE.has(error && error.code)) throw error;
                if (attempt >= retries) break;
                await wait(50 * 2 ** attempt);
            }
        }
        await fs.writeFile(file, contents);
    } finally {
        await fs.rm(temporary, { force: true }).catch(() => {});
    }
}

/**
 * Writes bytes into directory without replacing anything: when the name is
 * taken, " (1)", " (2)"… is added before the extension. Returns the path written.
 */
async function writeNew(directory, name, bytes, { fs = require('node:fs/promises') } = {}) {
    await fs.mkdir(directory, { recursive: true });
    const { name: stem, ext } = path.parse(name);
    for (let copy = 0; copy < 10000; copy++) {
        const file = path.join(directory, copy ? `${stem} (${copy})${ext}` : name);
        let handle;
        try {
            // "wx" fails instead of overwriting, so two saves can never claim the same name.
            handle = await fs.open(file, 'wx');
        } catch (error) {
            if (error && error.code === 'EEXIST') continue;
            throw error;
        }
        try {
            await handle.writeFile(bytes);
            await handle.close();
        } catch (error) {
            await handle.close().catch(() => {});
            await fs.rm(file, { force: true }).catch(() => {});
            throw error;
        }
        return file;
    }
    throw new Error(`No free file name left for ${name}`);
}

module.exports = { safeFilename, replaceFile, writeNew };
