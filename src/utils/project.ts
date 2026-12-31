import JSZip from 'jszip';
import type { CropSettings } from '../lib/gifCrop';
import { DEFAULT_WEBM_FPS, WEBM_FRAME_RATES, getMediaKind } from '../lib/media';
import type { Playback } from './exportProfile';

/**
 * A project (.sd100) is a ZIP that holds a copy of the source file, the profile
 * it builds on, and project.json with the settings.
 */
export const PROJECT_EXTENSION = '.sd100';
const FORMAT = 'sd100-project';
const VERSION = 1;
const MANIFEST = 'project.json';
const TEMPLATE = 'template.streamDeckProfile';

export interface ProjectSettings {
    crop: CropSettings;
    fps: number;
    profileName: string;
    playback: Playback;
    /** The pages of the template to use without the plugin, counted from 0; none means a new page. */
    pages: number[];
}

export interface Project extends Omit<ProjectSettings, 'pages'> {
    /** null when the project was saved without a choice. */
    pages: number[] | null;
    source: File;
    template: ArrayBuffer | null;
}

export class ProjectError extends Error {
    constructor(readonly code: 'project-invalid' | 'project-newer') {
        super(code);
        Object.setPrototypeOf(this, new.target.prototype);
        this.name = 'ProjectError';
    }
}

export const isProject = (name: string) => name.toLowerCase().endsWith(PROJECT_EXTENSION);

export async function writeProject({ source, template, crop, fps, profileName, playback, pages }: Project): Promise<Uint8Array> {
    const kind = getMediaKind(source);
    if (!kind) throw new ProjectError('project-invalid');
    const zip = new JSZip();
    zip.file(MANIFEST, JSON.stringify({
        format: FORMAT, version: VERSION, source: { name: source.name, kind }, crop, fps, profileName, playback, pages, template: template !== null,
    }, null, 2));
    // Both are compressed formats already.
    zip.file(`source.${kind}`, await source.arrayBuffer());
    if (template) zip.file(TEMPLATE, template);
    return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

const between = (value: unknown, min: number, max: number): value is number =>
    typeof value === 'number' && value >= min && value <= max;

export async function readProject(bytes: ArrayBuffer): Promise<Project> {
    try {
        const zip = await JSZip.loadAsync(bytes);
        const data = JSON.parse(await zip.file(MANIFEST)!.async('string'));
        if (data.format !== FORMAT || !Number.isInteger(data.version)) throw new ProjectError('project-invalid');
        if (data.version > VERSION) throw new ProjectError('project-newer');
        const { crop, source, fps, profileName } = data;
        if (!['cover', 'contain'].includes(crop.fit) || !between(crop.zoom, 1, 4) || !between(crop.panX, -1, 1) || !between(crop.panY, -1, 1)
            || !['gif', 'webm'].includes(source.kind) || typeof source.name !== 'string'
            || typeof profileName !== 'string' || profileName.length > 64) throw new ProjectError('project-invalid');
        const media = await zip.file(`source.${source.kind}`)!.async('arraybuffer');
        return {
            source: new File([media], source.name, { type: source.kind === 'gif' ? 'image/gif' : 'video/webm' }),
            template: data.template ? await zip.file(TEMPLATE)!.async('arraybuffer') : null,
            crop: { fit: crop.fit, zoom: crop.zoom, panX: crop.panX, panY: crop.panY },
            fps: WEBM_FRAME_RATES.some(rate => rate === fps) ? fps : DEFAULT_WEBM_FPS,
            profileName,
            playback: data.playback === 'native' ? 'native' : 'plugin',
            pages: Array.isArray(data.pages) && data.pages.every((page: unknown) => Number.isInteger(page) && Number(page) >= 0) ? data.pages : null,
        };
    } catch (error) {
        if (error instanceof ProjectError) throw error;
        throw new ProjectError('project-invalid');
    }
}
