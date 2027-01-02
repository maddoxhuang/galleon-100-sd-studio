/* eslint-disable @typescript-eslint/no-require-imports */
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, net, protocol, screen, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const {
    APP_ORIGIN, CONTENT_SECURITY_POLICY, FILE_PATH, DEFAULT_LANGUAGE,
    resolveAppFile, isAppUrl, parseLanguage, localizeIndex,
} = require('./protocol.cjs');
const { readSettings, writeSettings } = require('./settings.cjs');
const { safeFilename, replaceFile, writeNew } = require('./files.cjs');
const { hasStreamDeck, installedPlugin } = require('./streamdeck.cjs');

app.setName('SD100 Studio');
app.setAppUserModelId('dev.sd100.studio');
// Dark window buttons and native dialogs to match the dark editor UI.
nativeTheme.themeSource = 'dark';
// Chromium's standard switch also makes automated checks use an isolated profile.
const userData = app.commandLine.getSwitchValue('user-data-dir');
if (userData) app.setPath('userData', path.resolve(userData));

protocol.registerSchemesAsPrivileged([{
    scheme: 'sd100',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

// Native dialog text. The renderer's own text lives in src/i18n/messages.tsx.
const STRINGS = {
    en: {
        open: 'Open',
        openTypes: 'Animations and projects',
        project: 'SD100 Studio project',
        saveTitle: 'Save project',
        template: 'Choose a GALLEON profile to copy',
        exportFolder: 'Choose the export folder',
        unsaved: name => `Save the changes to "${name}"?`,
        unsavedDetail: 'Your changes will be lost if you do not save them.',
        save: 'Save',
        discard: "Don't save",
        cancel: 'Cancel',
        startupTitle: 'SD100 Studio could not start',
        startupMessage: 'The built-in interface could not be loaded. Close SD100 Studio and start it again.',
    },
    zh: {
        open: '打开',
        openTypes: '动画和项目',
        project: 'SD100 Studio 项目',
        saveTitle: '保存项目',
        template: '选择要复制的 GALLEON 配置文件',
        exportFolder: '选择导出文件夹',
        unsaved: name => `要保存对“${name}”的修改吗？`,
        unsavedDetail: '如果不保存，修改将会丢失。',
        save: '保存',
        discard: '不保存',
        cancel: '取消',
        startupTitle: 'SD100 Studio 启动失败',
        startupMessage: '无法加载程序内置界面，请关闭后重新启动。',
    },
};

const PROJECT_EXTENSION = '.sd100';
const MAX_RECENT = 8;
const MAX_PROFILE_BYTES = 512 * 1024 * 1024;
const TITLE_BAR = { color: '#232323', symbolColor: '#d8d8d8', height: 36 };

let mainWindow;
let settings = { language: DEFAULT_LANGUAGE, exportFolder: null, recent: [], window: null };
let settingsWrite = Promise.resolve();
// What the window shows now: its title, and whether closing it would lose work.
let shown = { title: '', dirty: false };
let projectFile = null;
let lastExported = null;
let askingToClose = false;
let closing = false;
/** Files the user chose, by the random id the interface knows them by. */
const chosen = new Map();

const strings = () => STRINGS[settings.language];
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const handOffFolder = () => path.join(app.getPath('userData'), 'stream-deck');
const exportFolder = () => settings.exportFolder || app.getPath('downloads');

async function loadSettings() {
    const saved = await readSettings(settingsFile());
    const isPath = value => typeof value === 'string' && path.isAbsolute(value);
    settings = {
        language: parseLanguage(saved.language) || DEFAULT_LANGUAGE,
        exportFolder: isPath(saved.exportFolder) ? path.normalize(saved.exportFolder) : null,
        recent: Array.isArray(saved.recent) ? saved.recent.filter(isPath).slice(0, MAX_RECENT) : [],
        window: saved.window && typeof saved.window === 'object' ? saved.window : null,
    };
}

// Writes are queued so quick changes land in order.
function saveSettings() {
    const snapshot = { ...settings };
    settingsWrite = settingsWrite.then(() => writeSettings(settingsFile(), snapshot)).catch(error => {
        console.error('Could not save settings:', error);
    });
    return settingsWrite;
}

const recentFiles = () => settings.recent.map(file => ({ name: path.basename(file), folder: path.dirname(file) }));

function remember(file) {
    settings.recent = [file, ...settings.recent.filter(other => other.toLowerCase() !== file.toLowerCase())].slice(0, MAX_RECENT);
    void saveSettings();
}

/** Lets the interface read one file through FILE_PATH, without telling it the path. */
async function grant(file) {
    if (!(await fs.stat(file)).isFile()) throw new Error('Not a file');
    const id = randomUUID();
    chosen.set(id, file);
    return { id, name: path.basename(file) };
}

// Every command the interface may send; desktop/preload.cjs lists the names.
const commands = {
    state: () => ({ version: app.getVersion(), exportFolder: exportFolder(), recent: recentFiles() }),

    async open() {
        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
            title: strings().open, properties: ['openFile'],
            filters: [
                { name: strings().openTypes, extensions: ['gif', 'webm', 'sd100'] },
                { name: strings().project, extensions: ['sd100'] },
            ],
        });
        return canceled || !filePaths[0] ? null : grant(filePaths[0]);
    },

    async 'open-recent'(index) {
        const file = settings.recent[index];
        if (!file) return null;
        try { return await grant(file); }
        catch {
            settings.recent = settings.recent.filter(other => other !== file);
            void saveSettings();
            return null;
        }
    },

    // The preload script sends the path of a file that was dropped on the window.
    dropped: file => typeof file === 'string' && path.isAbsolute(file) ? grant(file) : null,

    async 'pick-profile'() {
        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
            title: strings().template, properties: ['openFile'],
            filters: [{ name: 'Stream Deck Profile', extensions: ['streamDeckProfile'] }],
        });
        if (canceled || !filePaths[0]) return null;
        if ((await fs.stat(filePaths[0])).size > MAX_PROFILE_BYTES) throw new Error('Profile too large');
        return grant(filePaths[0]);
    },

    /** The interface has loaded a chosen file: it is now the open document. */
    opened(id) {
        const file = chosen.get(id);
        chosen.clear();
        projectFile = file && path.extname(file).toLowerCase() === PROJECT_EXTENSION ? file : null;
        if (file) remember(file);
        return recentFiles();
    },

    new() { projectFile = null; },

    async save({ bytes, name, saveAs }) {
        let file = saveAs ? null : projectFile;
        if (!file) {
            const suggested = safeFilename(`${name}${PROJECT_EXTENSION}`) || `SD100${PROJECT_EXTENSION}`;
            const folder = projectFile ? path.dirname(projectFile) : app.getPath('documents');
            const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
                title: strings().saveTitle, defaultPath: path.join(folder, suggested),
                filters: [{ name: strings().project, extensions: ['sd100'] }],
            });
            if (canceled || !filePath) return null;
            file = path.extname(filePath).toLowerCase() === PROJECT_EXTENSION ? filePath : filePath + PROJECT_EXTENSION;
        }
        await replaceFile(file, Buffer.from(bytes));
        projectFile = file;
        remember(file);
        return { name: path.basename(file), recent: recentFiles() };
    },

    'confirm-discard': () => askToSave(),

    document({ title, dirty }) {
        shown = { title: String(title), dirty: dirty === true };
        mainWindow.setTitle(shown.title ? `${shown.title}${shown.dirty ? ' *' : ''} - SD100 Studio` : 'SD100 Studio');
    },

    close({ force } = {}) {
        closing = force === true;
        // The answer to this command must reach the interface before its window goes away.
        setImmediate(() => mainWindow?.close());
    },

    async 'choose-export-folder'() {
        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
            title: strings().exportFolder, defaultPath: exportFolder(), properties: ['openDirectory', 'createDirectory'],
        });
        if (!canceled && filePaths[0]) {
            settings.exportFolder = path.normalize(filePaths[0]);
            await saveSettings();
        }
        return exportFolder();
    },

    async export(files) {
        const names = [];
        for (const { name, bytes } of files) {
            const safe = safeFilename(name);
            if (!safe || !/\.(gif|streamDeckPlugin|streamDeckProfile)$/i.test(safe)) throw new Error('Unexpected export');
            lastExported = await writeNew(exportFolder(), safe, Buffer.from(bytes));
            names.push(path.basename(lastExported));
        }
        return names;
    },

    'show-exported'() { if (lastExported) shell.showItemInFolder(lastExported); },

    async keyboard(plugin) {
        const [streamDeck, version] = await Promise.all([hasStreamDeck(), installedPlugin(app.getPath('appData'), safeFilename(plugin) || '')]);
        return { streamDeck, plugin: version };
    },

    /** Opens a plugin or profile with Stream Deck, which asks the user before it takes it. */
    async 'hand-off'({ kind, name, bytes }) {
        const extension = { plugin: '.streamDeckPlugin', profile: '.streamDeckProfile' }[kind];
        const safe = safeFilename(`${name}${extension}`);
        if (!extension || !safe) throw new Error('Unexpected file for Stream Deck');
        const file = path.join(handOffFolder(), safe);
        if (bytes) await replaceFile(file, Buffer.from(bytes));
        const problem = await shell.openPath(file);
        if (problem) throw new Error(problem);
    },

    async language(value) {
        settings.language = parseLanguage(value) || settings.language;
        await saveSettings();
    },

    'clear-recent'() {
        settings.recent = [];
        void saveSettings();
    },

    progress(value) { mainWindow.setProgressBar(typeof value === 'number' ? value : -1); },
};

function installCommands() {
    for (const [name, run] of Object.entries(commands)) {
        ipcMain.handle(`studio:${name}`, (event, payload) => {
            if (!mainWindow || event.sender !== mainWindow.webContents || !isAppUrl(event.senderFrame?.url)) throw new Error('Unexpected sender');
            return run(payload);
        });
    }
}

async function askToSave() {
    const text = strings();
    const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'warning', title: 'SD100 Studio', noLink: true,
        message: text.unsaved(shown.title), detail: text.unsavedDetail,
        buttons: [text.save, text.discard, text.cancel], defaultId: 0, cancelId: 2,
    });
    return ['save', 'discard', 'cancel'][response];
}

async function handleAppRequest(webRoot, request) {
    if (!isAppUrl(request.url)) return new Response(null, { status: 404 });
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    try {
        const { pathname } = new URL(request.url);
        if (pathname.startsWith(FILE_PATH)) {
            const file = chosen.get(pathname.slice(FILE_PATH.length));
            if (!file) return new Response(null, { status: 404 });
            const response = await net.fetch(pathToFileURL(file).toString());
            return new Response(response.body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
        }
        const file = resolveAppFile(webRoot, request.url);
        if (!(await fs.stat(file)).isFile()) return new Response(null, { status: 404 });
        const headers = new Headers({
            'Content-Security-Policy': CONTENT_SECURITY_POLICY,
            'X-Content-Type-Options': 'nosniff',
        });
        // index.html starts the renderer in the saved language, so it is never cached.
        if (file === path.join(webRoot, 'index.html')) {
            const html = localizeIndex(await fs.readFile(file, 'utf8'), settings.language);
            headers.set('Content-Type', 'text/html; charset=utf-8');
            headers.set('Cache-Control', 'no-cache');
            return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
        }
        const response = await net.fetch(pathToFileURL(file).toString(), { method: request.method });
        response.headers.forEach((value, key) => { if (!headers.has(key)) headers.set(key, value); });
        return new Response(response.body, { status: response.status, headers });
    } catch { return new Response(null, { status: 404 }); }
}

/** The saved size and position, unless that part of the desktop is gone. */
function windowPlacement() {
    const { x, y, width, height } = settings.window || {};
    if (![x, y, width, height].every(Number.isInteger)) return { width: 1200, height: 820 };
    const { workArea } = screen.getDisplayMatching({ x, y, width, height });
    const visibleX = Math.min(x + width, workArea.x + workArea.width) - Math.max(x, workArea.x);
    const visibleY = Math.min(y + height, workArea.y + workArea.height) - Math.max(y, workArea.y);
    return visibleX >= 200 && visibleY >= 200 ? { x, y, width, height } : { width, height };
}

async function createWindow() {
    const window = new BrowserWindow({
        title: 'SD100 Studio',
        ...windowPlacement(), minWidth: 900, minHeight: 600,
        backgroundColor: '#1b1b1b', show: false,
        titleBarStyle: 'hidden', titleBarOverlay: TITLE_BAR,
        icon: path.join(__dirname, 'icon.ico'),
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            nodeIntegration: false, contextIsolation: true, sandbox: true,
            webSecurity: true, webviewTag: false,
        },
    });
    mainWindow = window;
    // The interface has no external links; nothing may open or replace the window.
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (!isAppUrl(url)) event.preventDefault(); });
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    // The page's own <title> must not replace the name of the open document.
    window.on('page-title-updated', event => event.preventDefault());
    window.once('ready-to-show', () => {
        if (settings.window?.maximized === true) window.maximize();
        window.show();
    });
    window.on('close', event => {
        if (shown.dirty && !closing) {
            event.preventDefault();
            if (askingToClose) return;
            askingToClose = true;
            askToSave().then(answer => {
                if (answer === 'save') window.webContents.send('studio:save-and-close');
                else if (answer === 'discard') { closing = true; window.close(); }
            }).finally(() => { askingToClose = false; });
            return;
        }
        settings.window = { ...window.getNormalBounds(), maximized: window.isMaximized() };
        void saveSettings();
    });
    window.on('closed', () => { if (mainWindow === window) mainWindow = null; });
    await window.loadURL(`${APP_ORIGIN}/`);
}

async function start() {
    await app.whenReady();
    // Without a Windows dictionary for the display language, Chromium downloads one
    // from Google. The request filter below never sees that request.
    session.defaultSession.setSpellCheckerLanguages([]);
    const webRoot = path.join(__dirname, 'web');
    await fs.access(path.join(webRoot, 'index.html'));
    await loadSettings();
    // Files handed to Stream Deck in an earlier session are no longer needed.
    await fs.rm(handOffFolder(), { recursive: true, force: true }).catch(() => {});
    protocol.handle('sd100', request => handleAppRequest(webRoot, request));
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    // All application resources are bundled; the application never fetches remote content.
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, callback) => callback({ cancel: true }));
    // Files are written by the commands above, so nothing may start a browser download.
    session.defaultSession.on('will-download', event => event.preventDefault());
    // The menus are part of the window's own title bar.
    Menu.setApplicationMenu(null);
    installCommands();
    await createWindow();
}

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
    });
    // The window's size is saved as it closes; let that reach the disk.
    app.on('window-all-closed', () => { void settingsWrite.then(() => app.quit()); });
    start().catch(error => {
        console.error(error);
        const text = strings();
        dialog.showErrorBox(text.startupTitle, `${text.startupMessage}\n${error.message}`);
        app.exit(1);
    });
}
