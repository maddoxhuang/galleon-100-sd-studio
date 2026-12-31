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
    /** Without the plugin: the page of the template that gets the animation; null for a new page. */
    page: number | null;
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
    const { template, page } = edits;
    const native = edits.playback === 'native';
    const choosesPage = native && template?.mode === 'append';
    const pageLabel = (index: number) => `${index + 1} · ${template?.pages[index] || t.unnamedPage}`;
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
                        <button type="button" className="icon-button" onClick={() => onChange({ template: null, page: null }, 'template')} aria-label={t.clear} title={t.clear}>
                            <CloseIcon size={14} />
                        </button>
                    )}
                    <button type="button" className="button" onClick={onPickTemplate} disabled={picking}>{t.change}</button>
                </div>
                {choosesPage && (
                    <div className="field-row">
                        <label htmlFor="template-page">{t.page}</label>
                        <select id="template-page" value={page ?? ''} onChange={event => onChange({ page: event.target.value === '' ? null : Number(event.target.value) }, 'page')}>
                            {template.canAppend && <option value="">{t.newPage}</option>}
                            {template.pages.map((_, index) => <option key={index} value={index}>{pageLabel(index)}</option>)}
                        </select>
                    </div>
                )}
                {template && (
                    <div className="template-detail">
                        {choosesPage && page !== null ? <p>{t.onPage(pageLabel(page))}</p>
                            : template.mode === 'append' && !template.canAppend ? <p>{messages.notices['profile-conflict']}</p>
                            : <>
                                <p>{t[template.mode](template.pageCount)}</p>
                                {template.addsNavigation && <p>{t.navigation}</p>}
                            </>}
                        {native && (template.mode === 'replace' || page !== null) && <p>{t.ownKeys}</p>}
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
