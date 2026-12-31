import { useCallback, useEffect, useEffectEvent, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { DEFAULT_CROP } from '@/lib/gifCrop';
import { DEFAULT_WEBM_FPS, getMediaKind, type MediaKind } from '@/lib/media';
import { call, readChosen, type ChosenFile, type RecentFile } from '@/lib/bridge';
import screenPlayer from '@/lib/screenPlayer.json';
import { HTML_LANG, MESSAGES, languageFromTag, noticeFor, type Language, type NoticeKey } from '@/i18n/messages';
import { MessagesContext } from '@/i18n/context';
import { generateOutputs, type ConversionProgress, type Outputs } from '@/utils/conversion';
import { loadVideo } from '@/utils/videoSource';
import { inspectProfileTemplate, type ProfileTemplateInfo } from '@/utils/importProfile';
import { isCurrentPlugin, shortVersion } from '@/utils/plugin';
import { isProject, readProject, writeProject } from '@/utils/project';
import { change, redo, startHistory, undo, type History } from '@/utils/history';
import CropPreview from './CropPreview';
import PropertiesPanel, { type Edits } from './PropertiesPanel';
import { AboutDialog, ExportDialog, GuideDialog, InstallDialog, SettingsDialog, type KeyboardState } from './Dialogs';
import { ContextMenu, MenuBar, type MenuCommand, type MenuEntry } from './Menu';
import { AlertIcon, CloseIcon, ExportIcon, FolderOpenIcon, GalleonMark, PauseIcon, PlayIcon, ProfileIcon, RedoIcon, SaveIcon, UndoIcon } from './Icons';

const SAMPLE = { url: '/sample/sample_720x1280.gif', name: 'sample_720x1280.gif' };

interface Source { file: File; url: string; kind: MediaKind; width: number; height: number; duration?: number }
/** The open animation with its settings. Both are in the undo history. */
interface Work extends Edits { source: Source | null }
type OpenDialog = 'export' | 'install' | 'settings' | 'guide' | 'about';
type CommandId = 'new' | 'open' | 'sample' | 'save' | 'saveAs' | 'export' | 'settings' | 'exit' | 'undo' | 'redo' | 'fill' | 'fit'
    | 'reset' | 'hardware' | 'play' | 'install' | 'useProfile' | 'newProfile' | 'guide' | 'about';

const SHORTCUTS: Record<string, CommandId> = {
    'Ctrl+N': 'new', 'Ctrl+O': 'open', 'Ctrl+S': 'save', 'Ctrl+Shift+S': 'saveAs', 'Ctrl+E': 'export', 'Ctrl+,': 'settings',
    'Ctrl+Z': 'undo', 'Ctrl+Y': 'redo', 'Ctrl+Shift+Z': 'redo', 'Ctrl+1': 'fill', 'Ctrl+2': 'fit', 'Ctrl+0': 'reset',
    'Ctrl+I': 'install', F1: 'guide',
};
// The first key of a command is the one its menu shows. Windows itself handles Alt+F4.
const SHORTCUT_OF: Partial<Record<CommandId, string>> = { exit: 'Alt+F4' };
for (const [keys, id] of Object.entries(SHORTCUTS)) SHORTCUT_OF[id] ??= keys;

const newWork = (): Work => ({ source: null, crop: { ...DEFAULT_CROP }, fps: DEFAULT_WEBM_FPS, profileName: '', playback: 'plugin', template: null, pages: [] });
/** The pages that have an animation, else a new page. Without room for one the first page takes its place. */
const firstPages = ({ animated, newPage }: ProfileTemplateInfo) => animated.length || newPage.possible ? animated : [0];
const withoutExtension = (name: string) => name.replace(/\.[^.]+$/, '');

const unsupportedFile = () => Object.assign(new Error('Unsupported file'), { code: 'unsupported-file' });

/** Decodes the first picture, so a damaged file is refused before it replaces the open one. */
async function loadSource(file: File, signal: AbortSignal): Promise<Source> {
    const kind = getMediaKind(file);
    if (!kind) throw unsupportedFile();
    const url = URL.createObjectURL(file);
    try {
        if (kind === 'webm') {
            const video = await loadVideo(url, signal);
            const { width, height, duration } = video;
            video.dispose();
            signal.throwIfAborted();
            return { file, url, kind, width, height, duration };
        }
        const image = new Image();
        const cancel = () => image.removeAttribute('src');
        signal.addEventListener('abort', cancel, { once: true });
        image.src = url;
        try { await image.decode(); }
        catch { throw Object.assign(new Error('Unreadable GIF'), { code: 'gif-unreadable' }); }
        finally { signal.removeEventListener('abort', cancel); }
        signal.throwIfAborted();
        return { file, url, kind, width: image.naturalWidth, height: image.naturalHeight };
    } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
    }
}

function ToolButton({ command, children }: { command: MenuCommand; children: ReactNode }) {
    const name = command.label.replace('…', '');
    return (
        <button type="button" className="tool-button" onClick={command.run} disabled={command.disabled}
            aria-label={name} title={command.shortcut ? `${name} (${command.shortcut})` : name}>{children}</button>
    );
}

export default function Studio() {
    // main.cjs serves the page with the saved language in <html lang>.
    const [language, setLanguage] = useState<Language>(() => languageFromTag(document.documentElement.lang));
    const [version, setVersion] = useState('');
    const [exportFolder, setExportFolder] = useState('');
    const [recent, setRecent] = useState<RecentFile[]>([]);
    const [keyboard, setKeyboard] = useState<KeyboardState | null>(null);

    // The open project file and the animation saved in it.
    const [project, setProject] = useState<{ name: string; source: Source } | null>(null);
    const [history, setHistory] = useState<History<Work>>(() => startHistory(newWork()));
    // The work as it was last opened or saved.
    const [saved, setSaved] = useState<Work>(history.present);
    const [justSaved, setJustSaved] = useState(false);

    const [isLoading, setIsLoading] = useState(false);
    const [picking, setPicking] = useState(false);
    const [notice, setNotice] = useState<NoticeKey | null>(null);
    const [dialog, setDialog] = useState<OpenDialog | null>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
    const [playing, setPlaying] = useState(true);
    const [hardwarePreview, setHardwarePreview] = useState(false);
    const [isDragOver, setIsDragOver] = useState(false);

    const loading = useRef<AbortController | null>(null);
    const saving = useRef(false);
    // Saves and questions about the open document. A file that has finished loading waits for them.
    const busy = useRef<Promise<unknown>>(Promise.resolve());
    const dragDepth = useRef(0);
    // The animations in the undo history; their addresses are given back with the document.
    const urls = useRef<string[]>([]);
    // What is on screen now, for a file that took a while to open.
    const latest = useRef({ edits: history.present, dirty: false });
    const outputs = useRef<{ key: unknown[]; value: Outputs } | null>(null);

    const t = MESSAGES[language];
    const edits = history.present;
    const { source } = edits;
    const open = Boolean(source);
    // Undo and redo can bring back another animation, which must not end up in this project file.
    const inProject = project !== null && project.source === source;
    const title = inProject ? project.name : source?.file.name ?? '';
    const dirty = open && edits !== saved;
    const defaultName = edits.template ? t.profile.copyName(edits.template.name) : t.profile.name;
    const profileName = edits.profileName.trim() || defaultName;

    useEffect(() => {
        void call('state').then(state => {
            setVersion(state.version);
            setExportFolder(state.exportFolder);
            setRecent(state.recent);
        });
    }, []);
    // The plugin may be installed or removed in Stream Deck while this window is in the background.
    useEffect(() => {
        const check = () => void call('keyboard', screenPlayer.pluginUUID).then(setKeyboard, () => {});
        check();
        window.addEventListener('focus', check);
        return () => window.removeEventListener('focus', check);
    }, []);
    useEffect(() => () => loading.current?.abort(), []);
    useEffect(() => { latest.current = { edits, dirty }; }, [edits, dirty]);
    useEffect(() => { void call('document', { title, dirty }); }, [title, dirty]);

    const edit = (patch: Partial<Edits>, group: string) => {
        setHistory(current => change(current, { ...current.present, ...patch }, group, Date.now()));
        setJustSaved(false);
    };

    const hold = <T,>(task: Promise<T>) => {
        busy.current = Promise.allSettled([busy.current, task]);
        return task;
    };

    const show = (next: Work, name: string | null) => {
        latest.current = { edits: next, dirty: false };
        const old = urls.current;
        setTimeout(() => old.forEach(url => URL.revokeObjectURL(url)));
        urls.current = next.source ? [next.source.url] : [];
        outputs.current = null;
        setProject(name !== null && next.source ? { name, source: next.source } : null);
        setHistory(startHistory(next));
        setSaved(next);
        setJustSaved(false);
        setNotice(null);
        setPlaying(true);
    };

    /**
     * Another animation takes the place of the open one and keeps its settings, except for the
     * framing. Nothing is lost: undo brings the old one back, and a project file is left as it is.
     */
    const replaceSource = (next: Source) => {
        const { edits, dirty } = latest.current;
        const work = { ...edits, source: next, crop: { ...DEFAULT_CROP, fit: edits.crop.fit } };
        latest.current = { edits: work, dirty };
        urls.current.push(next.url);
        setProject(null);
        setHistory(current => change(current, work, next.url, Date.now()));
        if (!dirty) setSaved(work);
        setJustSaved(false);
        setNotice(null);
        setPlaying(true);
    };

    const writeDocument = async (saveAs: boolean): Promise<boolean> => {
        // Another document may have been opened a moment ago; its file must not get this one.
        if (!source || saving.current || latest.current.edits.source !== source) return false;
        saving.current = true;
        try {
            const bytes = await writeProject({ ...edits, source: source.file, template: edits.template?.bytes ?? null });
            const result = await call('save', { bytes, name: edits.profileName.trim() || withoutExtension(title), saveAs: saveAs || !inProject });
            if (!result) return false;
            setProject({ name: result.name, source });
            setRecent(result.recent);
            setSaved(edits);
            setJustSaved(true);
            setNotice(null);
            return true;
        } catch (error) {
            setNotice(noticeFor(error, 'save-failed'));
            return false;
        } finally {
            saving.current = false;
        }
    };

    const save = (saveAs = false) => hold(writeDocument(saveAs));

    /** Whether the open document may be closed. */
    const mayDiscard = async () => {
        if (!dirty) return true;
        const answer = await call('confirm-discard');
        return answer === 'save' ? save() : answer === 'discard';
    };

    const openFile = async (choose: () => Promise<ChosenFile | File | null>, fallback: NoticeKey = 'open-failed') => {
        if (dialog || saving.current) return;
        loading.current?.abort();
        const controller = new AbortController();
        const { signal } = controller;
        loading.current = controller;
        try {
            const chosen = await choose();
            if (!chosen || signal.aborted) return;
            // Nobody should decide about unsaved changes for a file that cannot be opened anyway.
            const opensProject = isProject(chosen.name);
            if (!opensProject && !getMediaKind({ name: chosen.name, type: chosen instanceof File ? chosen.type : '' })) throw unsupportedFile();
            if (opensProject && !await mayDiscard() || signal.aborted) return;
            setNotice(null);
            setIsLoading(true);
            const file = chosen instanceof File ? chosen : await readChosen(chosen);
            let media = file;
            const next = newWork();
            if (opensProject) {
                const { source: original, template, pages, ...settings } = await readProject(await file.arrayBuffer());
                media = original;
                Object.assign(next, settings);
                if (template) {
                    next.template = { ...await inspectProfileTemplate(template), bytes: template };
                    const { length } = next.template.pages;
                    next.pages = pages?.every(page => page < length) ? pages : firstPages(next.template);
                }
            }
            const loaded = await loadSource(media, signal);
            let waiting;
            do {
                waiting = busy.current;
                await waiting;
            } while (waiting !== busy.current);
            if (signal.aborted) {
                URL.revokeObjectURL(loaded.url);
                return;
            }
            if (!opensProject && latest.current.edits.source) replaceSource(loaded);
            else show({ ...next, source: loaded }, opensProject ? file.name : null);
            setRecent(await call('opened', chosen instanceof File ? undefined : chosen.id));
        } catch (error) {
            if (!signal.aborted) setNotice(noticeFor(error, fallback));
        } finally {
            if (loading.current === controller) {
                loading.current = null;
                setIsLoading(false);
            }
        }
    };
    const openSample = () => openFile(async () => {
        const response = await fetch(SAMPLE.url);
        if (!response.ok) throw new Error('Missing sample');
        return new File([await response.blob()], SAMPLE.name, { type: 'image/gif' });
    }, 'sample-failed');
    const openRecent = (index: number) => openFile(async () => {
        const chosen = await call('open-recent', index);
        if (!chosen) {
            setNotice('recent-missing');
            setRecent((await call('state')).recent);
        }
        return chosen;
    });
    const newDocument = async () => {
        if (!await hold(mayDiscard())) return;
        loading.current?.abort();
        await call('new');
        show(newWork(), null);
    };

    const pickTemplate = async () => {
        if (!source || picking) return;
        setPicking(true);
        try {
            const chosen = await call('pick-profile');
            if (!chosen) return;
            const bytes = await (await readChosen(chosen)).arrayBuffer();
            const info = await inspectProfileTemplate(bytes);
            // Without the plugin the user can still choose one of the pages that are there.
            if (edits.playback === 'plugin' && !info.plugin.possible) throw Object.assign(new Error('No room for the animation'), { code: 'profile-conflict' });
            edit({ template: { ...info, bytes }, pages: firstPages(info) }, 'template');
            setNotice(null);
        } catch (error) {
            setNotice(noticeFor(error, 'profile-invalid'));
        } finally {
            setPicking(false);
        }
    };

    const build = async (signal: AbortSignal, onProgress: (progress: ConversionProgress) => void, backgrounds = false) => {
        if (!source) throw new Error('No animation is open.');
        const { crop, fps, template, playback, pages } = edits;
        const key = [source, crop, source.kind === 'webm' && fps, profileName, template, playback, pages, language];
        const last = outputs.current;
        if (last?.key.every((value, index) => value === key[index]) && (!backgrounds || last.value.backgrounds.length)) return last.value;
        try {
            const value = await generateOutputs(source.file, crop, {
                fps, profileName, functionsPageName: t.profile.functionsPage, playback, backgrounds, template: template?.bytes, pages, signal,
                onProgress: progress => {
                    onProgress(progress);
                    // Converting takes most of the time; packing fills the last tenth.
                    const part = progress.completed / progress.total;
                    void call('progress', progress.stage === 'packing' ? 0.9 + part * 0.1 : part * 0.9);
                },
            });
            outputs.current = { key, value };
            return value;
        } finally {
            void call('progress', null);
        }
    };

    const changeLanguage = (next: Language) => {
        setLanguage(next);
        document.documentElement.lang = HTML_LANG[next];
        void call('language', next);
    };

    const showDialog = (id: OpenDialog) => { setNotice(null); setDialog(id); };
    const fitTo = (fit: 'cover' | 'contain') => edit({ crop: { ...DEFAULT_CROP, fit } }, fit);
    const { crop } = edits;
    const isVideo = source?.kind === 'webm';
    const text = (id: CommandId) => ({ label: t.commands[id], shortcut: SHORTCUT_OF[id] });
    const commands: Record<CommandId, MenuCommand> = {
        new: { ...text('new'), run: () => void newDocument(), disabled: !open && !isLoading },
        open: { ...text('open'), run: () => void openFile(() => call('open')) },
        sample: { ...text('sample'), run: () => void openSample() },
        save: { ...text('save'), run: () => void save(), disabled: !open },
        saveAs: { ...text('saveAs'), run: () => void save(true), disabled: !open },
        export: { ...text('export'), run: () => showDialog('export'), disabled: !open },
        settings: { ...text('settings'), run: () => showDialog('settings') },
        exit: { ...text('exit'), run: () => void call('close') },
        undo: { ...text('undo'), run: () => { setHistory(undo); setJustSaved(false); }, disabled: !history.past.length },
        redo: { ...text('redo'), run: () => { setHistory(redo); setJustSaved(false); }, disabled: !history.future.length },
        fill: { ...text('fill'), run: () => fitTo('cover'), disabled: !open, checked: open && crop.fit === 'cover' },
        fit: { ...text('fit'), run: () => fitTo('contain'), disabled: !open, checked: open && crop.fit === 'contain' },
        reset: { ...text('reset'), run: () => edit({ crop: { ...DEFAULT_CROP, fit: crop.fit } }, 'reset'), disabled: !open || (crop.zoom === 1 && crop.panX === 0 && crop.panY === 0) },
        hardware: { ...text('hardware'), run: () => setHardwarePreview(!hardwarePreview), disabled: !open, checked: hardwarePreview },
        play: { ...text('play'), run: () => setPlaying(!playing), disabled: !isVideo, checked: isVideo && playing },
        install: { ...text('install'), run: () => showDialog('install'), disabled: !open },
        useProfile: { ...text('useProfile'), run: () => void pickTemplate(), disabled: !open || picking },
        newProfile: { ...text('newProfile'), run: () => edit({ template: null, pages: [] }, 'template'), disabled: !edits.template },
        guide: { ...text('guide'), run: () => showDialog('guide') },
        about: { ...text('about'), run: () => showDialog('about') },
    };
    const recentEntries: MenuEntry[] = recent.length
        ? ['separator', ...recent.map(({ name }, index) => ({ label: `${index + 1}  ${name}`, run: () => void openRecent(index) }))]
        : [];
    const menus: { id: string; label: string; entries: MenuEntry[] }[] = [
        { id: 'file', label: t.menu.file, entries: [
            commands.new, commands.open, commands.sample, ...recentEntries, 'separator',
            commands.save, commands.saveAs, commands.export, 'separator', commands.settings, 'separator', commands.exit,
        ] },
        { id: 'edit', label: t.menu.edit, entries: [commands.undo, commands.redo, 'separator', commands.fill, commands.fit, commands.reset] },
        { id: 'view', label: t.menu.view, entries: [commands.hardware, commands.play] },
        { id: 'keyboard', label: t.menu.keyboard, entries: [commands.install, 'separator', commands.useProfile, commands.newProfile] },
        { id: 'help', label: t.menu.help, entries: [commands.guide, commands.about] },
    ];

    const onKey = useEffectEvent((event: KeyboardEvent) => {
        if (dialog || event.altKey || event.metaKey) return;
        const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
        const id = SHORTCUTS[`${event.ctrlKey ? 'Ctrl+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`];
        if (!id) return;
        event.preventDefault();
        if (!commands[id].disabled && !(event.repeat && id !== 'undo' && id !== 'redo')) commands[id].run();
    });
    // Closing the window with unsaved changes offers to save them first; see desktop/main.cjs.
    const saveAndClose = useEffectEvent(async () => {
        if (await save()) void call('close', { force: true });
    });
    useEffect(() => {
        const key = (event: KeyboardEvent) => onKey(event);
        window.addEventListener('keydown', key);
        window.studio.onSaveAndClose(() => void saveAndClose());
        return () => window.removeEventListener('keydown', key);
    }, []);

    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
    const onDragEnter = (event: DragEvent) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        if (!dialog) setIsDragOver(true);
    };
    const onDragOver = (event: DragEvent) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = dialog || !hasFiles(event) ? 'none' : 'copy';
    };
    const onDragLeave = () => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setIsDragOver(false);
    };
    const onDrop = (event: DragEvent) => {
        event.preventDefault();
        dragDepth.current = 0;
        setIsDragOver(false);
        const file = event.dataTransfer.files[0];
        if (file) void openFile(async () => await window.studio.dropped(file) ?? file);
    };

    const onPlaybackBlocked = useCallback(() => setPlaying(false), []);
    const openContextMenu = (event: MouseEvent) => {
        event.preventDefault();
        setContextMenu({ x: event.clientX, y: event.clientY });
    };

    const status = isLoading ? t.status.loading : !open ? t.status.empty : dirty ? t.status.unsaved : justSaved ? t.status.saved : t.status.ready;
    const native = open && edits.playback === 'native';
    const pluginReady = Boolean(keyboard?.streamDeck && (native || isCurrentPlugin(keyboard.plugin)));
    const pluginStatus = !keyboard ? t.status.pluginChecking
        : !keyboard.streamDeck ? t.status.noStreamDeck
        : native ? t.status.pluginUnused
        : !keyboard.plugin ? t.status.pluginMissing
        : (pluginReady ? t.status.plugin : t.status.pluginOld)(shortVersion(keyboard.plugin));
    const closeDialog = () => setDialog(null);

    return (
        <MessagesContext.Provider value={t}>
            <div className="studio" onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
                <header className="titlebar">
                    <GalleonMark size={18} className="brand-mark" />
                    <MenuBar label={t.menu.label} groups={menus} />
                    <h1 className="document-title">{open ? `${title}${dirty ? ' *' : ''}` : 'SD100 Studio'}</h1>
                </header>

                <div className="toolbar" role="toolbar" aria-label={t.toolbar.label}>
                    <ToolButton command={commands.open}><FolderOpenIcon size={18} /></ToolButton>
                    <ToolButton command={commands.save}><SaveIcon size={18} /></ToolButton>
                    <span className="toolbar-divider" />
                    <ToolButton command={commands.undo}><UndoIcon size={18} /></ToolButton>
                    <ToolButton command={commands.redo}><RedoIcon size={18} /></ToolButton>
                    {isVideo && <>
                        <span className="toolbar-divider" />
                        <ToolButton command={commands.play}>{playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}</ToolButton>
                    </>}
                    <span className="toolbar-spacer" />
                    <button type="button" className="button" onClick={commands.export.run} disabled={!open}><ExportIcon />{t.commands.export}</button>
                    <button type="button" className="button primary" onClick={commands.install.run} disabled={!open}><ProfileIcon />{t.toolbar.install}</button>
                </div>

                <div className="workspace">
                    <main className="canvas-area" aria-label={t.canvas.label}>
                        {notice && (
                            <div className="notice" role="alert">
                                <AlertIcon />
                                <span>{t.notices[notice]}</span>
                                <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label={t.canvas.dismiss}><CloseIcon size={14} /></button>
                            </div>
                        )}
                        <div className="canvas-stage">
                            {source ? (
                                <CropPreview source={source} value={crop} onChange={(next, group) => edit({ crop: next }, group)} onMenu={openContextMenu}
                                    disabled={dialog === 'export' || dialog === 'install'}
                                    playing={playing} onPlaybackBlocked={onPlaybackBlocked} hardwarePreview={hardwarePreview} />
                            ) : isLoading ? (
                                <div className="canvas-loading" role="status"><span className="spinner" aria-hidden="true" />{t.canvas.loading}</div>
                            ) : (
                                <div className="start">
                                    <GalleonMark size={84} className="start-mark" />
                                    <h2>{t.canvas.emptyTitle}</h2>
                                    <div className="start-actions">
                                        <button type="button" className="button primary" onClick={commands.open.run}><FolderOpenIcon />{t.canvas.openFile}</button>
                                        <button type="button" className="button" onClick={commands.sample.run}>{t.canvas.sample}</button>
                                    </div>
                                    {recent.length > 0 && (
                                        <section className="recent" aria-labelledby="recent-title">
                                            <h3 id="recent-title">{t.canvas.recent}</h3>
                                            {recent.slice(0, 5).map(({ name, folder }, index) => (
                                                <button key={`${folder}/${name}`} type="button" onClick={() => void openRecent(index)}>
                                                    <span>{name}</span><small>{folder}</small>
                                                </button>
                                            ))}
                                        </section>
                                    )}
                                    <p className="hint">{t.canvas.emptyHint}</p>
                                </div>
                            )}
                        </div>
                    </main>
                    {source && <PropertiesPanel source={source} edits={edits} defaultName={defaultName} onChange={edit}
                        picking={picking} onPickTemplate={() => void pickTemplate()} />}
                </div>

                <footer className="statusbar" aria-label={t.status.label}>
                    <span className="status-text" role="status">{status}</span>
                    <span className="toolbar-spacer" />
                    <span className={`plugin-status${pluginReady ? ' ok' : keyboard ? ' warn' : ''}`}>{pluginStatus}</span>
                    {source && <span className="zoom-readout">{Math.round(crop.zoom * 100)}%</span>}
                </footer>

                {isDragOver && <div className="drop-overlay" aria-hidden="true"><div>{t.canvas.drop}</div></div>}
                {contextMenu && <ContextMenu {...contextMenu} label={t.menu.canvas} onClose={() => setContextMenu(null)} entries={[
                    commands.fill, commands.fit, commands.reset, 'separator', commands.hardware,
                    ...(isVideo ? [commands.play] : []), 'separator', commands.undo, commands.redo, 'separator', commands.export, commands.install,
                ]} />}

                {dialog === 'export' && <ExportDialog build={build} playback={edits.playback} profileName={profileName} folder={exportFolder} onFolder={setExportFolder} onClose={closeDialog} />}
                {dialog === 'install' && <InstallDialog build={build} playback={edits.playback} profileName={profileName} onPlugin={setKeyboard} onExport={() => setDialog('export')} onClose={closeDialog} />}
                {dialog === 'settings' && <SettingsDialog language={language} onLanguage={changeLanguage} folder={exportFolder} onFolder={setExportFolder}
                    recent={recent} onClearRecent={() => { setRecent([]); void call('clear-recent'); }} onClose={closeDialog} />}
                {dialog === 'guide' && <GuideDialog onClose={closeDialog} />}
                {dialog === 'about' && <AboutDialog version={version} onClose={closeDialog} />}
            </div>
        </MessagesContext.Provider>
    );
}
