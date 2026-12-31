/* eslint-disable @typescript-eslint/no-require-imports */
// The only bridge between the sandboxed interface and Windows. The interface
// can ask for the commands listed here; it never sees Node.js or a file path
// it could open by itself.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const COMMANDS = new Set([
    'state', 'open', 'open-recent', 'pick-profile', 'opened', 'new', 'save', 'confirm-discard', 'document', 'close',
    'choose-export-folder', 'export', 'show-exported', 'keyboard', 'hand-off', 'language', 'clear-recent', 'progress',
]);

contextBridge.exposeInMainWorld('studio', {
    call: (command, payload) => COMMANDS.has(command)
        ? ipcRenderer.invoke(`studio:${command}`, payload)
        : Promise.reject(new Error(`Unknown command: ${command}`)),
    // Only a file the user really dropped has a path.
    dropped: file => {
        const path = webUtils.getPathForFile(file);
        return path ? ipcRenderer.invoke('studio:dropped', path) : Promise.resolve(null);
    },
    onSaveAndClose: listener => { ipcRenderer.on('studio:save-and-close', () => listener()); },
});
