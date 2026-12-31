import { useCallback, useEffect, useEffectEvent, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent } from 'react';
import { generateOutputs, type ConversionProgress } from '@/utils/conversion';
import { loadVideo } from '@/utils/videoSource';
import { inspectProfileTemplate } from '@/utils/exportProfile';
import { DEFAULT_WEBM_FPS, WEBM_FRAME_RATES, getMediaKind, type MediaKind } from '@/lib/media';
import { DEFAULT_CROP, type CropSettings } from '@/lib/gifCrop';
import { GALLEON_CANVAS } from '@/lib/layouts';
import screenPlayer from '@/lib/screenPlayer.json';
import { HTML_LANG, LANGUAGES, LANGUAGE_ENDPOINT, MESSAGES, languageFromTag, type Language, type NoticeKey } from '@/i18n/messages';
import { MessagesContext } from '@/i18n/context';
import CropPreview from './CropPreview';
import CropControls from './CropControls';
import ExportPanel, { PROFILE_FILENAME, type ExportResults } from './ExportPanel';
import {
    AlertIcon, CloseIcon, FilmIcon, FolderOpenIcon, GalleonMark, GlobeIcon, ImageIcon, NewIcon, PauseIcon, PlayIcon, SampleIcon,
} from './Icons';

const SAMPLE = { url: '/sample/sample_720x1280.gif', name: 'sample_720x1280.gif' };
const ACCEPT = '.gif,.webm,image/gif,video/webm';

type SourceImage = { file: File; url: string; kind: MediaKind; width: number; height: number; duration?: number };
// Notices keep a message key, so switching the language also translates an open notice.
type Notice = { tone: 'error' | 'info'; key: NoticeKey };

const formatSize = (bytes: number) => bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const settingsKey = (source: SourceImage | null, crop: CropSettings, fps: number) =>
    source ? [source.url, crop.fit, crop.zoom, crop.panX, crop.panY, source.kind === 'webm' ? fps : ''].join('|') : '';

const revokeResults = (results: ExportResults) => {
    for (const url of [results.zipUrl, results.profileUrl, ...results.backgrounds.map(file => file.url)]) {
        URL.revokeObjectURL(url);
    }
};

export default function Studio() {
    // main.cjs serves the page with the saved language in <html lang>.
    const [language, setLanguage] = useState<Language>(() => languageFromTag(document.documentElement.lang));
    const [sourceImage, setSourceImage] = useState<SourceImage | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const loading = useRef<AbortController | null>(null);
    const [profileName, setProfileName] = useState('');
    const [template, setTemplate] = useState<(Awaited<ReturnType<typeof inspectProfileTemplate>> & { bytes: ArrayBuffer; id: number }) | null>(null);
    const [picking, setPicking] = useState(false);
    const selection = useRef(0);
    const [videoFps, setVideoFps] = useState<number>(DEFAULT_WEBM_FPS);
    const [progress, setProgress] = useState<ConversionProgress | null>(null);
    const [crop, setCrop] = useState<CropSettings>({ ...DEFAULT_CROP });
    const [notice, setNotice] = useState<Notice | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isDragOver, setIsDragOver] = useState(false);
    const [playing, setPlaying] = useState(true);
    const [hardwarePreview, setHardwarePreview] = useState(false);
    const [results, setResults] = useState<(ExportResults & { key: string }) | null>(null);
    const [pluginUrl, setPluginUrl] = useState('');
    const [pluginDownloadFailed, setPluginDownloadFailed] = useState(false);
    const [isDownloadingPlugin, setIsDownloadingPlugin] = useState(false);
    const processingAbort = useRef<AbortController | null>(null);
    const pluginDownloadAbort = useRef<AbortController | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dragDepth = useRef(0);

    const t = MESSAGES[language];
    const file = sourceImage?.file;
    const currentKey = JSON.stringify([settingsKey(sourceImage, crop, videoFps), profileName.trim(), template?.id]);
    const canGenerate = Boolean(file && !isLoading && !picking);
    const reportError = (error: unknown, fallback: NoticeKey) => {
        const code = (error as { code?: unknown })?.code;
        const key = typeof code === 'string' && Object.hasOwn(t.notices, code) ? code as NoticeKey : fallback;
        setNotice({ tone: 'error', key });
    };

    useEffect(() => () => {
        loading.current?.abort();
        processingAbort.current?.abort();
        pluginDownloadAbort.current?.abort();
    }, []);
    useEffect(() => () => { if (sourceImage) URL.revokeObjectURL(sourceImage.url); }, [sourceImage]);
    useEffect(() => () => { if (results) revokeResults(results); }, [results]);
    useEffect(() => () => { if (pluginUrl) URL.revokeObjectURL(pluginUrl); }, [pluginUrl]);

    const changeLanguage = (next: Language) => {
        setLanguage(next);
        document.documentElement.lang = HTML_LANG[next];
        void fetch(LANGUAGE_ENDPOINT, { method: 'PUT', body: next }).catch(() => {});
    };

    const pickTemplate = async () => {
        if (isProcessing || picking) return;
        const id = ++selection.current;
        setPicking(true);
        try {
            const response = await fetch('/__app/profile', { method: 'POST' });
            if (response.status === 204) return;
            if (!response.ok) throw new Error('Profile unavailable');
            const bytes = await response.arrayBuffer();
            const info = await inspectProfileTemplate(bytes);
            if (selection.current !== id) return;
            setTemplate({ ...info, bytes, id });
            setNotice(null);
        } catch (error) {
            if (selection.current === id) reportError(error, 'profile-invalid');
        } finally {
            if (selection.current === id) setPicking(false);
        }
    };

    const selectFile = async (input?: File) => {
        if (processingAbort.current) return;
        loading.current?.abort();
        const controller = new AbortController();
        const { signal } = controller;
        loading.current = controller;
        setIsLoading(true);
        setNotice(null);
        let url: string | undefined;
        let fallback: NoticeKey = 'sample-failed';
        try {
            let selected = input;
            if (!selected) {
                const response = await fetch(SAMPLE.url, { signal });
                if (!response.ok) throw new Error('Missing sample');
                selected = new File([await response.blob()], SAMPLE.name, { type: 'image/gif' });
            }
            signal.throwIfAborted();
            const kind = getMediaKind(selected);
            if (!kind) { setNotice({ tone: 'error', key: 'unsupported-file' }); return; }
            url = URL.createObjectURL(selected);
            let next: SourceImage;
            if (kind === 'gif') {
                fallback = 'gif-unreadable';
                const img = new Image();
                const cancel = () => img.removeAttribute('src');
                signal.addEventListener('abort', cancel, { once: true });
                img.src = url;
                try { await img.decode(); }
                finally { signal.removeEventListener('abort', cancel); }
                if (!img.naturalWidth || !img.naturalHeight) throw new Error('Empty image');
                next = { file: selected, url, kind, width: img.naturalWidth, height: img.naturalHeight };
            } else {
                fallback = 'webm-unreadable';
                const video = await loadVideo(url, signal);
                next = { file: selected, url, kind, width: video.width, height: video.height, duration: video.duration };
                video.dispose();
            }
            signal.throwIfAborted();
            setSourceImage(next);
            url = undefined;
            setResults(null);
            setCrop({ ...DEFAULT_CROP });
            setProgress(null);
            setPlaying(true);
        } catch (error) {
            if (!signal.aborted) reportError(error, fallback);
        } finally {
            if (url) URL.revokeObjectURL(url);
            if (loading.current === controller) {
                loading.current = null;
                setIsLoading(false);
            }
        }
    };

    const openFilePicker = () => {
        if (!isProcessing) fileInputRef.current?.click();
    };

    const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
        const selected = event.target.files?.[0];
        // Clear the value so choosing the same file again still reloads it.
        event.target.value = '';
        if (selected) selectFile(selected);
    };

    const reset = () => {
        if (isProcessing) return;
        loading.current?.abort();
        loading.current = null;
        setIsLoading(false);
        selection.current++;
        setPicking(false);
        setProfileName('');
        setTemplate(null);
        setSourceImage(null);
        setResults(null);
        setCrop({ ...DEFAULT_CROP });
        setProgress(null);
        setNotice(null);
        setPlaying(true);
    };

    const cancelProcessing = () => processingAbort.current?.abort();

    const generate = async () => {
        if (isProcessing || isLoading || picking) return;
        if (!file || sourceImage?.file !== file) {
            setNotice({ tone: 'error', key: 'open-first' });
            return;
        }
        setIsProcessing(true);
        setProgress(null);
        setNotice(null);
        const controller = new AbortController();
        processingAbort.current = controller;
        const key = currentKey;
        try {
            const customName = profileName.trim();
            const name = customName || (template ? t.profile.copyName(template.name) : t.profile.name);
            const { backgrounds, zip, profile } = await generateOutputs(file, crop, {
                fps: videoFps, signal: controller.signal, onProgress: setProgress,
                profileName: name, functionsPageName: t.profile.functionsPage, template: template?.bytes,
            });
            controller.signal.throwIfAborted();
            const base = name.replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '') || 'GALLEON';
            const safe = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base) ? '_' + base : base;
            setResults({
                key,
                profileFilename: customName || template ? safe + '.streamDeckProfile' : PROFILE_FILENAME,
                backgrounds: backgrounds.map(tile => ({
                    name: `${tile.name}.gif`,
                    url: URL.createObjectURL(new Blob([new Uint8Array(tile.buffer)], { type: 'image/gif' })),
                    width: tile.width,
                    height: tile.height,
                })),
                zipUrl: URL.createObjectURL(zip),
                profileUrl: URL.createObjectURL(profile),
            });
        } catch (err: unknown) {
            if (controller.signal.aborted) {
                setNotice({ tone: 'info', key: 'cancelled' });
                return;
            }
            reportError(err, 'generate-failed');
        } finally {
            processingAbort.current = null;
            setIsProcessing(false);
        }
    };

    const downloadScreenPlugin = async (event: MouseEvent<HTMLAnchorElement>) => {
        if (pluginUrl) return;
        event.preventDefault();
        if (pluginDownloadAbort.current) return;
        const controller = new AbortController();
        pluginDownloadAbort.current = controller;
        setIsDownloadingPlugin(true);
        setPluginDownloadFailed(false);
        try {
            const response = await fetch(screenPlayer.download, { signal: controller.signal });
            if (!response.ok) throw new Error('Plugin data could not be read.');
            const archive = await response.blob();
            const header = new Uint8Array(await archive.slice(0, 2).arrayBuffer());
            if (header[0] !== 0x50 || header[1] !== 0x4b) throw new Error('Invalid installer');
            controller.signal.throwIfAborted();
            const url = URL.createObjectURL(archive);
            setPluginUrl(url);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = screenPlayer.filename;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
        } catch {
            if (!controller.signal.aborted) setPluginDownloadFailed(true);
        } finally {
            if (pluginDownloadAbort.current === controller) {
                pluginDownloadAbort.current = null;
                setIsDownloadingPlugin(false);
            }
        }
    };

    // The window has no menu bar, so the shortcuts shown in the toolbar tooltips live here.
    const handleKey = useEffectEvent((event: KeyboardEvent) => {
        if (event.key === 'Escape' && isProcessing) {
            cancelProcessing();
            return;
        }
        if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
        const key = event.key.toLowerCase();
        if (key === 'o') {
            event.preventDefault();
            openFilePicker();
        } else if (key === 'n') {
            event.preventDefault();
            reset();
        }
    });
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => handleKey(event);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
    const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        if (!isProcessing) setIsDragOver(true);
    };
    const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = isProcessing ? 'none' : 'copy';
    };
    const handleDragLeave = () => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setIsDragOver(false);
    };
    const handleDrop = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        dragDepth.current = 0;
        setIsDragOver(false);
        const dropped = event.dataTransfer.files?.[0];
        if (dropped) selectFile(dropped);
    };

    const onPlaybackBlocked = useCallback(() => setPlaying(false), []);

    const resultsStale = Boolean(results && results.key !== currentKey);
    const status = isProcessing
        ? (progress?.stage === 'packing' ? t.exportPanel.packing(Math.round(progress.completed / progress.total * 100))
                : progress ? t.status.converting(progress.completed, progress.total) : t.status.processing)
        : isLoading ? t.status.loading
        : notice?.tone === 'error' ? t.status.error
        : results && !resultsStale ? t.status.done
        : sourceImage ? t.status.ready
        : t.status.empty;

    return (
        <MessagesContext.Provider value={t}>
            <div className="studio" onDragEnter={handleDragEnter} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
                <header className="toolbar">
                    <div className="brand">
                        <GalleonMark size={22} className="brand-mark" />
                        <h1 className="brand-name">SD100 Studio</h1>
                    </div>
                    <div className="toolbar-group" role="toolbar" aria-label={t.toolbar.label}>
                        <button type="button" className="tool-button" onClick={openFilePicker} disabled={isProcessing} title={t.toolbar.openTitle}>
                            <FolderOpenIcon />{t.toolbar.open}
                        </button>
                        <button type="button" className="tool-button" onClick={() => void selectFile()} disabled={isProcessing} title={t.toolbar.sampleTitle}>
                            <SampleIcon />{t.toolbar.sample}
                        </button>
                        <button type="button" className="tool-button" onClick={reset} disabled={isProcessing || (!file && !notice && !isLoading && !template && !profileName)} title={t.toolbar.newTitle}>
                            <NewIcon />{t.toolbar.new}
                        </button>
                    </div>
                    <div className="toolbar-spacer" />
                    <label className="language-picker" title={t.toolbar.language}>
                        <GlobeIcon />
                        <select id="language" aria-label={t.toolbar.language} value={language}
                            onChange={event => changeLanguage(event.target.value as Language)}>
                            {LANGUAGES.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                        </select>
                    </label>
                    <input type="file" id="gif_file" className="visually-hidden-input" accept={ACCEPT} tabIndex={-1} aria-hidden="true"
                        ref={fileInputRef} onChange={handleFileChange} disabled={isProcessing} />
                </header>

                <div className="workspace">
                    <aside className="panel panel-left" aria-label={t.source.panel}>
                        <section className="panel-section" aria-labelledby="source-title">
                            <header className="section-header"><h2 id="source-title">{t.source.title}</h2></header>
                            {sourceImage ? (
                                <>
                                    <div className="source-card">
                                        <span className="source-icon">{sourceImage.kind === 'webm' ? <FilmIcon /> : <ImageIcon />}</span>
                                        <span className="source-text">
                                            <span className="source-name" title={sourceImage.file.name}>{sourceImage.file.name}</span>
                                            <span className="source-kind">{sourceImage.kind === 'webm' ? t.source.webm : t.source.gif} · {formatSize(sourceImage.file.size)}</span>
                                        </span>
                                    </div>
                                    <dl className="props">
                                        <dt>{t.source.originalSize}</dt><dd>{sourceImage.width}×{sourceImage.height}</dd>
                                        <dt>{t.source.outputCanvas}</dt><dd>{GALLEON_CANVAS.width}×{GALLEON_CANVAS.height}</dd>
                                        {sourceImage.duration !== undefined && <><dt>{t.source.duration}</dt><dd id="source-duration">{t.source.seconds(sourceImage.duration.toFixed(2))}</dd></>}
                                    </dl>
                                    {sourceImage.kind === 'webm' && (
                                        <fieldset className="plain-fieldset webm-options" disabled={isProcessing}>
                                            <legend className="sr-only">{t.source.webmLegend}</legend>
                                            <div className="field-row">
                                                <label htmlFor="webm-fps">{t.source.frameRate}</label>
                                                <select id="webm-fps" value={videoFps} onChange={event => setVideoFps(Number(event.target.value))}>
                                                    {WEBM_FRAME_RATES.map(fps => <option key={fps} value={fps}>{fps} fps</option>)}
                                                </select>
                                            </div>
                                            <p className="hint">{t.source.frameRateHint}</p>
                                        </fieldset>
                                    )}
                                </>
                            ) : (
                                <p className="hint">{isLoading ? t.source.loading : t.source.empty}</p>
                            )}
                        </section>
                        {sourceImage && <CropControls source={sourceImage} value={crop} onChange={setCrop} disabled={isProcessing} />}
                    </aside>

                    <main className="canvas-area" aria-label={t.canvas.label}>
                        {notice && (
                            <div id={notice.tone === 'error' ? 'error_message' : 'info_message'} className={`notice ${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
                                {notice.tone === 'error' && <AlertIcon />}
                                <span>{t.notices[notice.key]}</span>
                                <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label={t.canvas.dismiss}><CloseIcon size={14} /></button>
                            </div>
                        )}
                        <div className="canvas-stage">
                            {sourceImage ? (
                                <CropPreview source={sourceImage} value={crop} onChange={setCrop} disabled={isProcessing}
                                    playing={playing} onPlaybackBlocked={onPlaybackBlocked} hardwarePreview={hardwarePreview} />
                            ) : isLoading ? (
                                <div className="canvas-loading" role="status"><span className="spinner" aria-hidden="true" />{t.canvas.loading}</div>
                            ) : (
                                <div id="drop_zone" className="empty-state">
                                    <GalleonMark size={72} className="empty-mark" />
                                    <h2>{t.canvas.emptyTitle}</h2>
                                    <p>{t.canvas.emptyText}</p>
                                    <div className="empty-actions">
                                        <button type="button" className="primary-button" onClick={openFilePicker}><FolderOpenIcon />{t.canvas.openFile}</button>
                                        <button type="button" className="secondary-button" onClick={() => void selectFile()}><SampleIcon />{t.toolbar.sample}</button>
                                    </div>
                                    <p className="hint">{t.canvas.emptyHint}</p>
                                </div>
                            )}
                        </div>
                        {sourceImage && (
                            <div className="canvas-toolbar" role="toolbar" aria-label={t.canvas.toolbar}>
                                {sourceImage.kind === 'webm' && (
                                    <button type="button" className="tool-button" onClick={() => setPlaying(!playing)} disabled={isProcessing}>
                                        {playing ? <PauseIcon /> : <PlayIcon />}{playing ? t.canvas.pause : t.canvas.play}
                                    </button>
                                )}
                                <label className="toggle" htmlFor="crop-hardware-preview" title={t.canvas.hardwareOnlyTitle}>
                                    <input id="crop-hardware-preview" type="checkbox" checked={hardwarePreview} onChange={event => setHardwarePreview(event.target.checked)} />
                                    {t.canvas.hardwareOnly}
                                </label>
                                <span className="toolbar-spacer" />
                                <span className="canvas-readout">{crop.fit === 'cover' ? t.canvas.fill : t.canvas.fit} · {Math.round(crop.zoom * 100)}%</span>
                            </div>
                        )}
                    </main>

                    <ExportPanel
                        canGenerate={canGenerate}
                        isProcessing={isProcessing}
                        processingKind={isProcessing ? sourceImage?.kind ?? null : null}
                        progress={progress}
                        profileName={profileName}
                        defaultName={template ? t.profile.copyName(template.name) : t.profile.name}
                        onName={setProfileName}
                        template={template}
                        picking={picking}
                        onPick={() => void pickTemplate()}
                        onClear={() => setTemplate(null)}
                        onGenerate={() => void generate()}
                        onCancel={cancelProcessing}
                        results={results}
                        resultsStale={resultsStale}
                        plugin={{
                            href: pluginUrl || screenPlayer.download,
                            busy: isDownloadingPlugin,
                            failed: pluginDownloadFailed,
                            onClick: event => void downloadScreenPlugin(event),
                        }}
                    />
                </div>

                <footer className="statusbar">
                    <span className="status-text" role="status" aria-live="polite">{status}</span>
                </footer>

                {isDragOver && <div className="drop-overlay" aria-hidden="true"><div>{t.canvas.drop}</div></div>}
            </div>
        </MessagesContext.Provider>
    );
}
