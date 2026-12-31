import type { MouseEvent, ReactNode } from 'react';
import type { ConversionProgress } from '@/utils/conversion';
import type { ProfileTemplateInfo } from '@/utils/importProfile';
import screenPlayer from '@/lib/screenPlayer.json';
import { useMessages } from '@/i18n/context';
import { ArchiveIcon, CheckIcon, ClockIcon, ImageIcon, PluginIcon, ProfileIcon, SaveIcon, SparkIcon } from './Icons';

export const PROFILE_FILENAME = 'GALLEON_100_SD_Background.streamDeckProfile';
export const BACKGROUNDS_ZIP_FILENAME = 'stream_deck_gifs.zip';

export interface ExportResults {
    backgrounds: { name: string; url: string; width: number; height: number }[];
    zipUrl: string;
    profileUrl: string;
    profileFilename: string;
}

interface Props {
    canGenerate: boolean;
    isProcessing: boolean;
    processingKind: 'gif' | 'webm' | null;
    progress: ConversionProgress | null;
    profileName: string;
    defaultName: string;
    onName: (name: string) => void;
    template: ProfileTemplateInfo | null;
    picking: boolean;
    onPick: () => void;
    onClear: () => void;
    onGenerate: () => void;
    onCancel: () => void;
    results: ExportResults | null;
    resultsStale: boolean;
    plugin: {
        href: string;
        busy: boolean;
        failed: boolean;
        onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
    };
}

function OutputRow({ href, download, icon, title, meta, badge }: {
    href: string; download: string; icon: ReactNode; title: string; meta: string; badge?: string;
}) {
    const t = useMessages().exportPanel;
    return (
        <a className="output-row" href={href} download={download} title={t.saveTitle(download)}>
            <span className="output-icon">{icon}</span>
            <span className="output-text">
                <span className="output-title"><span className="output-name">{title}</span>{badge && <span className="badge">{badge}</span>}</span>
                <span className="output-meta">{meta}</span>
            </span>
            <span className="output-action"><SaveIcon />{t.save}</span>
        </a>
    );
}

export default function ExportPanel({
    canGenerate, isProcessing, processingKind, progress, onGenerate, onCancel, results, resultsStale, plugin,
    profileName, defaultName, onName, template, picking, onPick, onClear,
}: Props) {
    const t = useMessages().exportPanel;
    const percent = progress?.total ? Math.round(progress.completed / progress.total * 100) : 0;
    const progressText = progress?.stage === 'packing' ? t.packing(percent)
        : processingKind === 'webm' ? progress ? t.webmProgress(progress.completed, progress.total, percent) : t.webmReading
        : progress ? t.gifFrames(progress.completed, progress.total, percent) : t.gifProgress;
    const backgroundMeta = (file: ExportResults['backgrounds'][number]) =>
        (file.name === 'screen.gif' ? t.screenMeta : t.backgroundMeta)(file.width, file.height);

    return (
        <aside className="panel panel-right export-panel" aria-label={t.label}>
            <section className="panel-section" aria-labelledby="generate-title">
                <header className="section-header"><h2 id="generate-title">{t.generate}</h2></header>
                <ul className="output-plan">
                    <li><span>{t.planScreen}</span><code>720×384</code></li>
                    <li><span>{t.planBackground}</span><code>720×1280</code></li>
                    <li><span>{t.planProfile}</span><code>{t.planProfileValue}</code></li>
                </ul>
                <fieldset className="plain-fieldset profile-options" disabled={isProcessing || picking}>
                    <label htmlFor="profile-name">{t.profileName}</label>
                    <input id="profile-name" type="text" maxLength={64} placeholder={defaultName} value={profileName}
                        onChange={event => onName(event.target.value)} />
                    <div className="template-controls">
                        <button type="button" className="secondary-button" onClick={onPick}>
                            <ProfileIcon />{picking ? t.reading : template ? t.change : t.useTemplate}
                        </button>
                        {template && <button type="button" className="tool-button" onClick={onClear}>{t.clear}</button>}
                    </div>
                    {template && <div className="template-detail">
                        <strong>{template.name}</strong>
                        <p>{t[template.mode](template.pageCount)}</p>
                        {template.addsNavigation && <p>{t.navigation}</p>}
                        <p>{t.keepPrivate}</p>
                    </div>}
                </fieldset>
                <button type="button" className="primary-button" onClick={onGenerate} disabled={!canGenerate || isProcessing}>
                    <SparkIcon />{t.generate}
                </button>
                {isProcessing && (
                    <div className="progress-block">
                        <p>{progressText}</p>
                        <progress aria-label={progressText} value={progress?.completed} max={progress?.total || 100} />
                        <button type="button" className="secondary-button" onClick={onCancel}>{t.cancel}</button>
                    </div>
                )}
            </section>

            {results && (
                <section className="panel-section" aria-labelledby="outputs-title">
                    <header className="section-header">
                        <h2 id="outputs-title">{t.outputs}</h2>
                        {resultsStale
                            ? <span className="status-chip warn"><ClockIcon size={12} />{t.stale}</span>
                            : <span className="status-chip ok"><CheckIcon size={12} />{t.current}</span>}
                    </header>
                    {resultsStale && <p className="hint warn-text">{t.staleHint}</p>}
                    <div className="output-list">
                    <OutputRow href={results.profileUrl} download={results.profileFilename} icon={<ProfileIcon />}
                            title={t.profileTitle} meta={t.profileMeta} badge={t.profileBadge} />
                        {results.backgrounds.map(file => (
                            <OutputRow key={file.name} href={file.url} download={file.name} icon={<ImageIcon />}
                                title={file.name} meta={backgroundMeta(file)} />
                        ))}
                        <OutputRow href={results.zipUrl} download={BACKGROUNDS_ZIP_FILENAME} icon={<ArchiveIcon />}
                            title={t.zipTitle} meta={BACKGROUNDS_ZIP_FILENAME} />
                    </div>
                </section>
            )}

            <section className="panel-section" aria-labelledby="install-title">
                <header className="section-header"><h2 id="install-title">{t.install}</h2></header>
                <ol className="steps">
                    {t.installSteps.map((step, index) => <li key={index}>{step}</li>)}
                </ol>
                <a className="output-row" href={plugin.href} download={screenPlayer.filename} onClick={plugin.onClick}
                    aria-disabled={plugin.busy} title={t.saveTitle(screenPlayer.filename)}>
                    <span className="output-icon"><PluginIcon /></span>
                    <span className="output-text">
                        <span className="output-title"><span className="output-name">{t.pluginTitle}</span></span>
                        <span className="output-meta">{screenPlayer.version.split('.').slice(0, 3).join('.')} · {t.pluginMeta}</span>
                    </span>
                    <span className="output-action"><SaveIcon />{plugin.busy ? t.pluginBusy : t.save}</span>
                </a>
                {plugin.failed && <p className="hint error-text" role="alert">{t.pluginError}</p>}
                <details className="tips">
                    <summary>{t.tips}</summary>
                    <ul>
                        {t.tipList.map((tip, index) => <li key={index}>{tip}</li>)}
                    </ul>
                </details>
            </section>
        </aside>
    );
}
