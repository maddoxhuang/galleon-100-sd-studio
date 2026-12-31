/* eslint-disable @typescript-eslint/no-require-imports */
const { replaceFile } = require('./files.cjs');

/** Returns the saved settings object, or {} when the file is missing or damaged. */
async function readSettings(file, { fs = require('node:fs/promises') } = {}) {
    try {
        const settings = JSON.parse(await fs.readFile(file, 'utf8'));
        return settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
    } catch { return {}; }
}

const writeSettings = (file, settings, options) => replaceFile(file, `${JSON.stringify(settings, null, 2)}\n`, options);

module.exports = { readSettings, writeSettings };
