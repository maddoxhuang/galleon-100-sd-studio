import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from 'react';
import { call, type RecentFile } from '@/lib/bridge';
import screenPlayer from '@/lib/screenPlayer.json';
import { LANGUAGES, noticeFor, type Language, type NoticeKey } from '@/i18n/messages';
import { useMessages } from '@/i18n/context';
import type { ConversionProgress, Outputs } from '@/utils/conversion';
import type { Playback } from '@/utils/exportProfile';
import { isCurrentPlugin, readPluginInstaller, shortVersion } from '@/utils/plugin';
import { AlertIcon, CheckIcon, CloseIcon, GalleonMark } from './Icons';

/** Converts the open animation, or returns the files of the last run when nothing changed. */
export type Build = (signal: AbortSignal, onProgress: (progress: ConversionProgress) => void, backgrounds?: boolean) => Promise<Outputs>;

const PLUGIN_VERSION = shortVersion(screenPlayer.version);

function Dialog({ title, onClose, footer, children, className = '' }: {
    title: string; onClose: () => void; footer?: ReactNode; children: ReactNode; className?: string;
}) {
    const t = useMessages().dialog;
    const ref = useRef<HTMLDialogElement>(null);
    const titleId = useId();
    useEffect(() => {
        const dialog = ref.current;
        dialog?.showModal();
        // Enter confirms, as in any Windows dialog.
        dialog?.querySelector<HTMLElement>('.button.primary:enabled')?.focus();
        return () => dialog?.close();
    }, []);
    return (
        <dialog ref={ref} className={`dialog ${className}`} aria-labelledby={titleId}
            onCancel={event => { event.preventDefault(); onClose(); }}
            onClose={() => { if (!ref.current?.open) onClose(); }}>
            <header className="dialog-header">
                <h2 id={titleId}>{title}</h2>
                <button type="button" className="icon-button" tabIndex={-1} onClick={onClose} aria-label={t.close}><CloseIcon /></button>
            </header>
            <div className="dialog-body">{children}</div>
            {footer && <footer className="dialog-footer">{footer}</footer>}
        </dialog>
    );
}

function Failure({ notice }: { notice: NoticeKey }) {
    const t = useMessages().notices;
    return <p className="dialog-error" role="alert"><AlertIcon /><span>{t[notice]}</span></p>;
}

function Progress({ progress }: { progress: ConversionProgress | null }) {
    const t = useMessages().progress;
    const text = !progress ? t.reading : progress.stage === 'packing' ? t.packing : t.encoding(progress.completed, progress.total);
    return (
        <div className="progress-block">
            <p aria-live="off">{text}</p>
            <progress aria-label={text} value={progress?.completed} max={progress?.total || 100} />
        </div>
    );
}

/** One conversion or transfer at a time, stopped when its window closes. */
function useTask() {
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    return {
        start: useCallback(() => {
            controller.current?.abort();
            controller.current = new AbortController();
            return controller.current.signal;
        }, []),
        stop: useCallback(() => controller.current?.abort(), []),
    };
}

const CONTENTS = ['profile', 'screen', 'keys', 'plugin'] as const;

export function ExportDialog({ build, playback, profileName, folder, onFolder, onClose }: {
    build: Build; playback: Playback; profileName: string; folder: string; onFolder: (folder: string) => void; onClose: () => void;
}) {
    const messages = useMessages();
    const t = messages.exportDialog;
    const task = useTask();
    const [chosen, setChosen] = useState({ profile: true, screen: false, keys: false, plugin: false });
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState<ConversionProgress | null>(null);
    const [exported, setExported] = useState<string[] | null>(null);
    const [error, setError] = useState<NoticeKey | null>(null);
    const native = playback === 'native';
    const meta = {
        profile: native ? t.nativeMeta : t.profileMeta, screen: t.screenMeta, keys: t.keysMeta,
        plugin: (native ? t.pluginUnused : t.pluginMeta)(PLUGIN_VERSION),
    };

    const run = async () => {
        const signal = task.start();
        setRunning(true);
        setProgress(null);
        setExported(null);
        setError(null);
        let fallback: NoticeKey = 'generate-failed';
        try {
            const files: { name: string; bytes: Uint8Array }[] = [];
            if (chosen.profile || chosen.screen || chosen.keys) {
                const outputs = await build(signal, setProgress, chosen.screen || chosen.keys);
                if (chosen.profile) files.push({ name: `${profileName}.streamDeckProfile`, bytes: new Uint8Array(await outputs.profile.arrayBuffer()) });
                for (const { name, buffer } of outputs.backgrounds) {
                    if (chosen[name as 'screen' | 'keys']) files.push({ name: `${name}.gif`, bytes: buffer });
                }
            }
            fallback = 'export-failed';
            if (chosen.plugin) files.push({ name: `GALLEON_Screen_Player_${PLUGIN_VERSION}.streamDeckPlugin`, bytes: await readPluginInstaller() });
            signal.throwIfAborted();
            const names = await call('export', files);
            if (!signal.aborted) setExported(names);
        } catch (reason) {
            if (!signal.aborted) setError(noticeFor(reason, fallback));
        } finally {
            setRunning(false);
        }
    };

    return (
        <Dialog title={t.title} onClose={onClose} className="export-dialog" footer={running
            ? <button type="button" className="button" onClick={task.stop}>{messages.dialog.cancel}</button>
            : exported ? <>
                <button type="button" className="button push-left" onClick={() => void call('show-exported')}>{t.show}</button>
                <button type="button" className="button primary" autoFocus onClick={onClose}>{messages.dialog.done}</button>
            </>
            : <>
                <button type="button" className="button" onClick={onClose}>{messages.dialog.cancel}</button>
                <button type="button" className="button primary" onClick={() => void run()} disabled={!Object.values(chosen).some(Boolean)}>{t.run}</button>
            </>}>
            <fieldset className="plain-fieldset" disabled={running}>
                <legend className="field-label">{t.contents}</legend>
                <div className="check-list">
                    {CONTENTS.map(id => (
                        <label key={id}>
                            <input type="checkbox" name={id} checked={chosen[id]}
                                onChange={event => { setChosen({ ...chosen, [id]: event.target.checked }); setExported(null); }} />
                            <span><strong>{t[id]}</strong><small>{meta[id]}</small></span>
                        </label>
                    ))}
                </div>
                <div className="path-row">
                    <span className="field-label">{t.folder}</span>
                    <output className="path" title={folder}>{folder}</output>
                    <button type="button" className="button" onClick={() => void call('choose-export-folder').then(onFolder)}>{t.change}</button>
                </div>
            </fieldset>
            {running ? <Progress progress={progress} />
                : error ? <Failure notice={error} />
                : exported ? <p className="dialog-success" role="status"><CheckIcon /><span>{t.done(exported.length)}<small>{exported.join(', ')}</small></span></p>
                : <p className="hint">{t.hint}</p>}
        </Dialog>
    );
}

type InstallStep = 'plugin' | 'profile' | 'hand-off' | 'finished';
const STEPS: Record<Playback, InstallStep[]> = { plugin: ['plugin', 'profile', 'hand-off'], native: ['profile', 'hand-off'] };

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    signal.addEventListener('abort', stop, { once: true });
});

export function InstallDialog({ build, playback, profileName, onPlugin, onExport, onClose }: {
    build: Build; playback: Playback; profileName: string; onPlugin: (state: KeyboardState) => void; onExport: () => void; onClose: () => void;
}) {
    const messages = useMessages();
    const t = messages.installDialog;
    const task = useTask();
    const steps = STEPS[playback];
    const [step, setStep] = useState<InstallStep>(steps[0]);
    const [plugin, setPlugin] = useState<string | null>(null);
    const [waiting, setWaiting] = useState(false);
    const [progress, setProgress] = useState<ConversionProgress | null>(null);
    const [error, setError] = useState<NoticeKey | null>(null);

    const run = async () => {
        const signal = task.start();
        let fallback: NoticeKey = 'plugin-failed';
        try {
            let keyboard = await call('keyboard', screenPlayer.pluginUUID);
            signal.throwIfAborted();
            onPlugin(keyboard);
            if (!keyboard.streamDeck) { setError('no-stream-deck'); return; }
            if (playback === 'plugin' && !isCurrentPlugin(keyboard.plugin)) {
                await call('hand-off', { kind: 'plugin', name: screenPlayer.pluginUUID, bytes: await readPluginInstaller() });
                signal.throwIfAborted();
                setWaiting(true);
                while (!isCurrentPlugin(keyboard.plugin)) {
                    await pause(1000, signal);
                    keyboard = await call('keyboard', screenPlayer.pluginUUID);
                    signal.throwIfAborted();
                }
                onPlugin(keyboard);
                setWaiting(false);
            }
            setPlugin(keyboard.plugin);
            fallback = 'generate-failed';
            setStep('profile');
            const outputs = await build(signal, setProgress);
            fallback = 'hand-off-failed';
            setStep('hand-off');
            await call('hand-off', { kind: 'profile', name: profileName, bytes: new Uint8Array(await outputs.profile.arrayBuffer()) });
            signal.throwIfAborted();
            setStep('finished');
        } catch (reason) {
            if (!signal.aborted) setError(noticeFor(reason, fallback));
        }
    };
    const begin = useEffectEvent(run);
    // Starts once the window is on the screen; opening it is the request to install.
    useEffect(() => {
        const timer = setTimeout(() => void begin());
        return () => clearTimeout(timer);
    }, []);

    const retry = () => {
        setError(null);
        setWaiting(false);
        setProgress(null);
        setStep(steps[0]);
        void run();
    };
    const openAgain = () => {
        call('hand-off', { kind: 'profile', name: profileName }).catch(() => setError('hand-off-failed'));
    };

    const current = step === 'finished' ? steps.length : steps.indexOf(step);
    const labels: Record<string, string> = { plugin: t.plugin, profile: t.profile, 'hand-off': t.handOff };
    return (
        <Dialog title={t.title} onClose={onClose} className="install-dialog" footer={error
            ? <>
                {error === 'no-stream-deck' && <button type="button" className="button push-left" onClick={onExport}>{t.exportInstead}</button>}
                <button type="button" className="button" onClick={onClose}>{messages.dialog.close}</button>
                <button type="button" className="button primary" onClick={retry}>{messages.dialog.retry}</button>
            </>
            : step === 'finished' ? <>
                <button type="button" className="button push-left" onClick={openAgain}>{t.again}</button>
                <button type="button" className="button primary" autoFocus onClick={onClose}>{messages.dialog.done}</button>
            </>
            : <button type="button" className="button" onClick={onClose}>{messages.dialog.cancel}</button>}>
            <ol className="install-steps">
                {steps.map((id, index) => {
                    const state = index < current ? 'done' : index > current ? 'pending' : error ? 'failed' : 'active';
                    return (
                        <li key={id} className={state} aria-current={state === 'active' ? 'step' : undefined}>
                            <span className="step-mark" aria-hidden="true">
                                {state === 'done' ? <CheckIcon size={13} /> : state === 'failed' ? <CloseIcon size={13} />
                                    : state === 'active' ? <span className="spinner" /> : index + 1}
                            </span>
                            <span className="step-text">
                                <strong>{labels[id]}</strong>
                                {id === 'plugin' && plugin && <small>{t.pluginReady(shortVersion(plugin))}</small>}
                                {id === 'plugin' && waiting && !error && <small role="status">{t.pluginWaiting}</small>}
                                {id === 'profile' && state === 'done' && <small>{profileName}</small>}
                                {id === 'profile' && state === 'active' && <Progress progress={progress} />}
                            </span>
                        </li>
                    );
                })}
            </ol>
            {error && <Failure notice={error} />}
            {step === 'finished' && !error && <p className="dialog-next" role="status">{t.finished}</p>}
        </Dialog>
    );
}

export interface KeyboardState { streamDeck: boolean; plugin: string | null }

export function SettingsDialog({ language, onLanguage, folder, onFolder, recent, onClearRecent, onClose }: {
    language: Language; onLanguage: (language: Language) => void;
    folder: string; onFolder: (folder: string) => void;
    recent: RecentFile[]; onClearRecent: () => void; onClose: () => void;
}) {
    const messages = useMessages();
    const t = messages.settingsDialog;
    return (
        <Dialog title={t.title} onClose={onClose} footer={<button type="button" className="button primary" onClick={onClose}>{messages.dialog.done}</button>}>
            <div className="settings-grid">
                <label htmlFor="language">{t.language}</label>
                <select id="language" value={language} onChange={event => onLanguage(event.target.value as Language)}>
                    {LANGUAGES.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
                <span />
                <span>{t.exportFolder}</span>
                <output className="path" title={folder}>{folder}</output>
                <button type="button" className="button" onClick={() => void call('choose-export-folder').then(onFolder)}>{t.change}</button>
                <span>{t.recent}</span>
                <span className="muted">{t.recentCount(recent.length)}</span>
                <button type="button" className="button" disabled={!recent.length} onClick={onClearRecent}>{t.clear}</button>
            </div>
        </Dialog>
    );
}

export function GuideDialog({ onClose }: { onClose: () => void }) {
    const messages = useMessages();
    const t = messages.guide;
    return (
        <Dialog title={t.title} onClose={onClose} className="guide-dialog" footer={<button type="button" className="button primary" onClick={onClose}>{messages.dialog.close}</button>}>
            {t.sections.map(section => (
                <section key={section.title}>
                    <h3>{section.title}</h3>
                    <ul>{section.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
                </section>
            ))}
        </Dialog>
    );
}

export function AboutDialog({ version, onClose }: { version: string; onClose: () => void }) {
    const messages = useMessages();
    const t = messages.about;
    return (
        <Dialog title={t.title} onClose={onClose} className="about-dialog" footer={<button type="button" className="button primary" onClick={onClose}>{messages.dialog.close}</button>}>
            <GalleonMark size={56} className="about-mark" />
            <div>
                <p><strong>SD100 Studio</strong></p>
                <p className="muted">{t.version(version, PLUGIN_VERSION)}</p>
                <p>{t.text}</p>
                <p className="hint">{t.credits}</p>
            </div>
        </Dialog>
    );
}
