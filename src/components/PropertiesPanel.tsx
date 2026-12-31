import { WEBM_FRAME_RATES } from '@/lib/media';
import type { CropSettings } from '@/lib/gifCrop';
import { useMessages } from '@/i18n/context';
import type { Playback } from '@/utils/exportProfile';
import type { ProfileTemplateInfo } from '@/utils/importProfile';
import CropControls from './CropControls';
import type { PreviewSource } from './CropPreview';
import { CloseIcon } from './Icons';

export interface Template extends ProfileTemplateInfo { bytes: ArrayBuffer }

/** Everything about an open animation that can be changed, undone and saved. */
export interface Edits {
    crop: CropSettings;
    fps: number;
    profileName: string;
    playback: Playback;
    template: Template | null;
    /** Without the plugin: the pages of the template that get the animation; none means a new page. */
    pages: number[];
}

interface Props {
    source: PreviewSource & { file: File; duration?: number };
    edits: Edits;
    defaultName: string;
    onChange: (patch: Partial<Edits>, group: string) => void;
    picking: boolean;
    onPickTemplate: () => void;
}

const formatSize = (bytes: number) => bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export default function PropertiesPanel({ source, edits, defaultName, onChange, picking, onPickTemplate }: Props) {
    const messages = useMessages();
    const t = messages.profilePanel;
    const { template, pages } = edits;
    const native = edits.playback === 'native';
    const placement = template && (native ? template.newPage : template.plugin);
    const togglePage = (index: number) => onChange({
        pages: pages.includes(index) ? pages.filter(page => page !== index) : [...pages, index].sort((a, b) => a - b),
    }, `page-${index}`);
    return (
        <aside className="properties">
            <CropControls source={source} value={edits.crop} onChange={(crop, group) => onChange({ crop }, group)} />

            <section className="panel-section" aria-labelledby="profile-title">
                <header className="section-header"><h2 id="profile-title">{t.title}</h2></header>
                <label className="field-label" htmlFor="profile-name">{t.name}</label>
                <input id="profile-name" type="text" maxLength={64} placeholder={defaultName} value={edits.profileName} spellCheck={false}
                    onChange={event => onChange({ profileName: event.target.value }, 'name')} />
                <span className="field-label" id="playback-label">{t.playback}</span>
                <div className="segmented" role="group" aria-labelledby="playback-label">
                    {(['plugin', 'native'] as const).map(playback => (
                        <button key={playback} type="button" aria-pressed={edits.playback === playback}
                            onClick={() => onChange({ playback }, `playback-${playback}`)}>{t[playback]}</button>
                    ))}
                </div>
                <p className="hint">{native ? t.nativeHint : t.pluginHint}</p>
                <span className="field-label" id="template-label">{t.base}</span>
                <div className="base-row" role="group" aria-labelledby="template-label">
                    <span className="base-name" title={template?.name}>{picking ? t.reading : template ? template.name : t.baseNew}</span>
                    {template && (
                        <button type="button" className="icon-button" onClick={() => onChange({ template: null, pages: [] }, 'template')} aria-label={t.clear} title={t.clear}>
                            <CloseIcon size={14} />
                        </button>
                    )}
                    <button type="button" className="button" onClick={onPickTemplate} disabled={picking}>{t.change}</button>
                </div>
                {template && native && (
                    <fieldset className="page-list">
                        <legend className="field-label">{t.pages}</legend>
                        <div>
                            {template.pages.map((name, index) => (
                                <label key={index}>
                                    {/* A page of the plugin has to change, and without room for a new page one has to stay chosen. */}
                                    <input type="checkbox" checked={pages.includes(index)} onChange={() => togglePage(index)}
                                        disabled={index === template.synced || (!template.newPage.possible && pages.length === 1 && pages[0] === index)} />
                                    <span>{index + 1} · {name || t.unnamedPage}</span>
                                </label>
                            ))}
                        </div>
                    </fieldset>
                )}
                {template && placement && (
                    <div className="template-detail">
                        {native && pages.length ? <><p>{t.onPages(pages.length)}</p><p>{t.ownKeys}</p></>
                            : !placement.possible ? <p>{messages.notices['profile-conflict']}</p>
                            : <>
                                <p>{t[!native && template.animated.length ? 'replace' : 'append'](template.pages.length)}</p>
                                {placement.addsNavigation && <p>{t.navigation}</p>}
                            </>}
                        <p>{t.keepPrivate}</p>
                    </div>
                )}
            </section>

            <section className="panel-section" aria-labelledby="source-title">
                <header className="section-header"><h2 id="source-title">{messages.source.title}</h2></header>
                <dl className="props">
                    <dt>{messages.source.file}</dt><dd className="source-name" title={source.file.name}>{source.file.name}</dd>
                    <dt>{messages.source.type}</dt><dd>{messages.source[source.kind]} · {formatSize(source.file.size)}</dd>
                    <dt>{messages.source.originalSize}</dt><dd>{source.width}×{source.height}</dd>
                    {source.duration !== undefined && <><dt>{messages.source.duration}</dt><dd id="source-duration">{messages.source.seconds(source.duration.toFixed(2))}</dd></>}
                </dl>
                {source.kind === 'webm' && (
                    <>
                        <div className="field-row">
                            <label htmlFor="webm-fps">{messages.source.frameRate}</label>
                            <select id="webm-fps" value={edits.fps} onChange={event => onChange({ fps: Number(event.target.value) }, 'fps')}>
                                {WEBM_FRAME_RATES.map(fps => <option key={fps} value={fps}>{fps} fps</option>)}
                            </select>
                        </div>
                        <p className="hint">{messages.source.frameRateHint}</p>
                    </>
                )}
            </section>
        </aside>
    );
}
