import JSZip from 'jszip';
import screenPlayer from '../lib/screenPlayer.json';

export const DEVICE_MODEL = 'GRETSCH';
export type ProfileErrorCode = 'profile-invalid' | 'profile-model' | 'profile-conflict' | 'profile-name';

export class ProfileError extends Error {
    constructor(readonly code: ProfileErrorCode) {
        super(code);
        Object.setPrototypeOf(this, new.target.prototype);
        this.name = 'ProfileError';
    }
}

type RecordData = Record<string, unknown>;
type Controller = RecordData & { Type: string; Actions: Record<string, RecordData> | null };
export type Page = RecordData & { Controllers: Controller[] };
type ProfilePage = { id: string; data: Page };
export interface ProfileTemplateInfo {
    name: string;
    /** The names of the pages, in order; a page without one has an empty name. */
    pages: string[];
    /** The pages that already have an animation, counted from 0. */
    animated: number[];
    /** The one of them that the plugin plays. */
    synced: number | null;
    /** A page of its own for the animation. */
    newPage: Placement;
    /** Playback with the plugin, on the animation page or a new one. */
    plugin: Placement;
}
export interface Placement {
    /** Whether the user can get to the page and back. */
    possible: boolean;
    /** Whether a page next to it gets page navigation for that. */
    addsNavigation: boolean;
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
function check(value: unknown, code: ProfileErrorCode = 'profile-invalid'): asserts value {
    if (!value) throw new ProfileError(code);
}
function record(value: unknown): value is RecordData {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Check the original ZIP directory before JSZip normalizes traversal or silently
// replaces a duplicate. Bound the amount of work before checking entry CRCs.
function checkDirectory(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    check(view.byteLength <= 512 * 1024 * 1024);
    const u16 = (i: number) => view.getUint16(i, true);
    const u32 = (i: number) => view.getUint32(i, true);
    let end = view.byteLength - 22;
    while (end >= 0 && end >= view.byteLength - 65557 && u32(end) !== 0x06054b50) end--;
    check(end >= 0 && u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === view.byteLength);
    const count = u16(end + 10);
    let offset = u32(end + 16);
    check(count > 0 && count <= 8192 && !u32(end + 4) && u16(end + 8) === count && offset + u32(end + 12) === end);
    let expanded = 0;
    const names = new Set<string>();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (let i = 0; i < count; i++) {
        check(u32(offset) === 0x02014b50);
        expanded += u32(offset + 24);
        check(expanded <= 1024 * 1024 * 1024);
        const length = u16(offset + 28);
        const name = decoder.decode(new Uint8Array(buffer, offset + 46, length));
        const local = u32(offset + 42);
        check(u32(local) === 0x04034b50 && u16(local + 26) === length &&
            decoder.decode(new Uint8Array(buffer, local + 30, length)) === name);
        const path = name.replace(/\/$/, '');
        check(!/[\\:*?"<>|]/.test(path) && !Array.from(path).some(c => c.charCodeAt(0) < 32));
        check(!/\.(?:exe|dll|cmd|bat|scr|msi|ps1|vbs|hta|lnk|url|com)$/i.test(path));
        check(path.split('/').every(part => part && !/[. ]$/.test(part) &&
            !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)));
        const key = path.normalize('NFC').toUpperCase();
        check(!names.has(key));
        names.add(key);
        offset += 46 + length + u16(offset + 30) + u16(offset + 32);
    }
    check(offset === end);
    return names;
}

async function manifest(zip: JSZip, path: string) {
    const entry = zip.file(path);
    check(entry);
    const data: unknown = JSON.parse((await entry.async('string')).replace(/^\uFEFF/, ''));
    check(record(data));
    return data;
}

function parsePage(data: RecordData): Page {
    check(Array.isArray(data.Controllers));
    const seen = new Set<string>();
    for (const controller of data.Controllers) {
        check(record(controller) && typeof controller.Type === 'string' && !seen.has(controller.Type));
        seen.add(controller.Type);
        if (controller.Actions == null) continue;
        check(record(controller.Actions));
        for (const action of Object.values(controller.Actions)) check(record(action));
    }
    check(seen.has('Encoder') || seen.has('Keypad'));
    return data as Page;
}

function animationPage(page: Page) {
    const groups = new Set<string>();
    for (const controller of page.Controllers) {
        for (const [position, action] of Object.entries(controller.Actions ?? {})) {
            check(action.UUID !== screenPlayer.actionUUID, 'profile-conflict');
            if (action.UUID !== screenPlayer.keyActionUUID) continue;
            check(controller.Type === 'Keypad' && /^[0-2],[0-3]$/.test(position) &&
                record(action.Settings) && typeof action.Settings.animationId === 'string' &&
                action.Settings.animationId && (position === '0,0' || !(action.Settings.masterGif || action.Settings.sourceGif)), 'profile-conflict');
            groups.add(action.Settings.animationId);
        }
    }
    if (!groups.size) return false;
    const owner = page.Controllers.find(c => c.Type === 'Keypad')?.Actions?.['0,0'];
    check(groups.size === 1 && owner?.UUID === screenPlayer.keyActionUUID, 'profile-conflict');
    return true;
}

/**
 * A key that shows its part of the picture without the plugin: it goes to the page
 * it is on, which does nothing, and has a WebP icon. Stream Deck counts pages from 1.
 */
export function isPictureKey(action: RecordData | undefined, index: number) {
    if (action?.UUID !== 'com.elgato.streamdeck.page.goto' || !record(action.Settings) || action.Settings.PageIndex !== index + 1) return false;
    const state: unknown = Array.isArray(action.States) ? action.States[0] : undefined;
    return record(state) && state.ShowTitle === false && !state.Title && typeof state.Image === 'string' && /^Images[/\\][^/\\]+\.webp$/i.test(state.Image);
}

const keysOf = ({ data }: ProfilePage) => Object.values(data.Controllers.find(c => c.Type === 'Keypad')?.Actions ?? {});

/** Every key of such a page may be one the user has set up, so the picture on the screen counts as well. */
const isPicturePage = (page: ProfilePage, index: number) => {
    const screen = page.data.Controllers.find(c => c.Type === 'Encoder')?.Background;
    return (typeof screen === 'string' && /^Images[/\\](?:sd100-)*screen\.webp$/i.test(screen)) || keysOf(page).some(action => isPictureKey(action, index));
};

// Recognize direct page actions and the controls inside a native dial trigger. The indices count
// from 0, Stream Deck's page numbers from 1. Earlier versions of this app wrote 0 for the first page.
function linksTo(page: Page, index: number, target: number | undefined) {
    const links = (action: RecordData) => {
        if (isPictureKey(action, index)) return false;
        if (action.UUID === 'com.elgato.streamdeck.page.next') return target === undefined || index + 1 === target;
        if (action.UUID === 'com.elgato.streamdeck.page.previous') return target === undefined || index - 1 === target;
        if (action.UUID !== 'com.elgato.streamdeck.page.goto' || !record(action.Settings) ||
            !Number.isInteger(action.Settings.PageIndex)) return false;
        const page = Math.max(Number(action.Settings.PageIndex), 1) - 1;
        return target === undefined ? page !== index : page === target;
    };
    return page.Controllers.some(c => Object.values(c.Actions ?? {}).some(action =>
        links(action) || (action.UUID === 'com.elgato.streamdeck.keys.adaptor' && Array.isArray(action.Actions) &&
            action.Actions.some(child => record(child) && links(child)))));
}

const leftFree = (page: ProfilePage) => !page.data.Controllers.find(c => c.Type === 'Encoder')?.Actions?.['0,0'];

/** How to get to a page and back; one that does not exist yet follows the last one. */
function findNavigation(pages: ProfilePage[], index: number) {
    const page: ProfilePage | undefined = pages[index];
    const incoming = pages.some((other, i) => i !== index && linksTo(other.data, i, index));
    const missing = !incoming && (!page || pages.length > 1);
    // Page navigation goes on the left dial of a page next to it, if that is free.
    const neighbour = missing ? [pages[index - 1], pages[index + 1]].find(other => other && leftFree(other)) : undefined;
    const outgoing = !page || pages.length < 2 || leftFree(page) || linksTo(page.data, index, undefined);
    return { index, possible: outgoing && (!missing || !!neighbour), neighbour };
}

async function parseProfile(buffer: ArrayBuffer) {
    const names = checkDirectory(buffer);
    const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    const paths = Object.keys(zip.files);
    check(paths.length === names.size);
    const roots = paths.filter(path => /^Profiles\/[^/]+\.sdProfile\/manifest\.json$/.test(path));
    check(roots.length === 1);
    const directory = roots[0].slice(0, -'manifest.json'.length);
    check(uuid.test(directory.slice('Profiles/'.length, -'.sdProfile/'.length)));
    for (const path of paths) {
        const entry = zip.files[path];
        check(names.delete(path.replace(/\/$/, '').normalize('NFC').toUpperCase()));
        check(path === 'package.json' || path === 'Profiles/' || path.startsWith(directory) || path.startsWith('Resources/'));
        check(!entry.unsafeOriginalName || entry.unsafeOriginalName === path);
        check((Number(entry.unixPermissions) & 0xf000) !== 0xa000);
    }
    const pack = await manifest(zip, 'package.json');
    const root = await manifest(zip, roots[0]);
    check(pack.FormatVersion === 1 && root.Version === '3.0' && record(root.Device) && typeof root.Name === 'string');
    check(pack.DeviceModel === DEVICE_MODEL && root.Device.Model === DEVICE_MODEL, 'profile-model');
    const plugins = pack.RequiredPlugins ?? [];
    check(Array.isArray(plugins) && plugins.every(id => typeof id === 'string'));
    check(record(root.Pages) && Array.isArray(root.Pages.Pages) && root.Pages.Pages.length);
    const ids: string[] = root.Pages.Pages;
    check(ids.every(id => typeof id === 'string' && uuid.test(id)));
    const indices = ids.map(id => id.toUpperCase());
    check(new Set(indices).size === ids.length);
    const pages = new Map<string, ProfilePage>();
    let player: ProfilePage | undefined;
    for (const path of paths) {
        if (!path.startsWith(directory + 'Profiles/') || !path.endsWith('/manifest.json')) continue;
        const id = path.slice(directory.length + 'Profiles/'.length, -'/manifest.json'.length);
        check(uuid.test(id));
        const data = parsePage(await manifest(zip, path));
        const key = id.toUpperCase();
        const page = { id, data };
        pages.set(key, page);
        if (animationPage(data)) {
            check(!player && indices.includes(key), 'profile-conflict');
            player = page;
        }
    }
    check(typeof root.Pages.Default === 'string' && pages.has(root.Pages.Default.toUpperCase()));
    const ordered = indices.map(id => {
        const page = pages.get(id);
        check(page);
        return page;
    });
    const synced = player ? ordered.indexOf(player) : null;
    const pictures = ordered.flatMap((page, index) => index !== synced && isPicturePage(page, index) ? [index] : []);
    const newPage = { ...findNavigation(ordered, ordered.length), settled: false };
    // The plugin plays on one page: its own, else the one with pictures, else a new one.
    // A page with pictures that the user has set up keeps its name, its dials and the way
    // to it. The pages this app makes only have picture keys and always lead to the others.
    const index = synced ?? pictures[0] ?? ordered.length;
    const settled = index !== synced && index < ordered.length &&
        (keysOf(ordered[index]).some(action => !isPictureKey(action, index)) || !linksTo(ordered[index].data, index, undefined));
    const plugin = { ...settled ? { index, possible: true, neighbour: undefined } : findNavigation(ordered, index), settled };
    if (synced === null && pictures.length > 1) plugin.possible = false;
    const info: ProfileTemplateInfo = {
        name: root.Name, pages: ordered.map(({ data }) => typeof data.Name === 'string' ? data.Name.trim() : ''),
        animated: [...pictures, ...synced === null ? [] : [synced]].sort((a, b) => a - b), synced,
        newPage: { possible: newPage.possible, addsNavigation: !!newPage.neighbour },
        plugin: { possible: plugin.possible, addsNavigation: !!plugin.neighbour },
    };
    return { zip, directory, pack, plugins, root, pages: root.Pages, ids, ordered, newPage, plugin, info };
}

async function parse(buffer: ArrayBuffer) {
    try {
        return await parseProfile(buffer);
    } catch (error) {
        if (error instanceof ProfileError) throw error;
        throw new ProfileError('profile-invalid');
    }
}

/**
 * The pages for the animation. Without the plugin these are the given ones, or those that
 * have an animation already; none of them means a new page. A page of the plugin is always
 * one of them, because the result must not need the plugin any more.
 */
export async function readProfileTemplate(buffer: ArrayBuffer, native: boolean, pages?: number[]) {
    const template = await parse(buffer);
    const { ordered, info: { animated, synced } } = template;
    const chosen = native ? [...new Set([...pages ?? animated, ...synced === null ? [] : [synced]])].sort((a, b) => a - b) : [];
    check(chosen.every(index => ordered[index]));
    const { index, possible, neighbour, settled } = native ? template.newPage : template.plugin;
    check(chosen.length || possible, 'profile-conflict');
    return {
        ...template,
        targets: chosen.length ? chosen.map(index => ({ index, page: ordered[index], settled: true }))
            : [{ index, page: ordered[index] as ProfilePage | undefined, settled }],
        neighbour: chosen.length ? undefined : neighbour,
    };
}

export async function inspectProfileTemplate(template: ArrayBuffer): Promise<ProfileTemplateInfo> {
    return (await parse(template)).info;
}
