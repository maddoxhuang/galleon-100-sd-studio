import JSZip from 'jszip';
import type { TileData } from './gifOutputs';
import { copyGif, type SourceGif } from './sourceGif';
import { GALLEON_CANVAS, GALLEON_KEY_REGIONS, GALLEON_SCREEN_REGION } from '../lib/layouts';
import screenPlayer from '../lib/screenPlayer.json';
import { DEVICE_MODEL, ProfileError, isPictureKey, readProfileTemplate, type Page } from './importProfile';
export { inspectProfileTemplate, ProfileError, type ProfileTemplateInfo, type ProfileErrorCode } from './importProfile';

/** Who plays the animation: the plugin, in sync, or Stream Deck itself, with an animated WebP for the screen and each key. */
export type Playback = 'plugin' | 'native';

export interface ProfileOptions {
    playback?: Playback;
    source?: SourceGif;
    template?: ArrayBuffer;
    /** Without the plugin: the pages of the template to put the animation on, counted from 0. None means a new page. */
    pages?: number[];
    onProgress?: (percent: number) => void;
}

// Keep animation data portable without depending on paths on the export machine.
const toBase64 = (bytes: Uint8Array): string => {
    const chunks: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
    }
    return btoa(chunks.join(''));
};

/** Generate a UUID v4 */
const uuidv4 = (): string =>
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });

// Native GALLEON default profile: Action Trigger entries are ordered
// counter-clockwise / press / clockwise. PageIndex is zero-based.
const createPageDial = (pageIndex = 0) => ({
    ActionID: uuidv4(), LinkedTitle: true, Name: 'Action Trigger',
    Plugin: { Name: 'Keys', UUID: 'com.elgato.streamdeck.keys', Version: '1.0' },
    Resources: null, Settings: {}, State: 0, States: [{}],
    UUID: 'com.elgato.streamdeck.keys.adaptor',
    Actions: [
        ['previous', 'Previous Page'], ['goto', 'Go to Page'], ['next', 'Next Page'],
    ].map(([command, name]) => ({
        ActionID: uuidv4(), LinkedTitle: true, Name: name,
        Plugin: { Name: 'Pages', UUID: 'com.elgato.streamdeck.page', Version: '1.0' },
        Resources: null, Settings: command === 'goto' ? { PageIndex: pageIndex } : {},
        State: 0, States: [{}], UUID: `com.elgato.streamdeck.page.${command}`,
    })),
});

// Stream Deck only shows an icon on a key that has an action. Going to the page
// that is already open does nothing, so pressing the key has no effect.
const createPictureKey = (pageIndex: number, image: string) => ({
    LinkedTitle: false, Name: 'Go to Page',
    Plugin: { Name: 'Pages', UUID: 'com.elgato.streamdeck.page', Version: '1.0' },
    Resources: null, Settings: { PageIndex: pageIndex }, State: 0,
    States: [{ Image: image, ShowTitle: false, Title: '' }], UUID: 'com.elgato.streamdeck.page.goto',
});

/** A key that belongs to the animation, unlike one the user has set up. */
const isAppKey = (action: Record<string, unknown>, index: number) => action.UUID === screenPlayer.keyActionUUID || isPictureKey(action, index);

function ensureController(page: Page, type: 'Keypad' | 'Encoder') {
    let controller = page.Controllers.find(c => c.Type === type);
    if (!controller) {
        controller = { Type: type, Actions: null };
        page.Controllers.push(controller);
    }
    controller.Actions ??= {};
    return controller;
}

function addPageDial(page: Page, index: number) {
    const controller = ensureController(page, 'Encoder');
    controller.Actions!['0,0'] ??= createPageDial(index);
}

/**
 * Takes the icons off the keys the user has set up and returns their files. Without
 * the plugin every key shows its part of the animation. With the plugin only such parts
 * have to go: Stream Deck would keep drawing them while the plugin writes to the display.
 */
function removeIcons(page: Page, index: number, native: boolean) {
    const files: string[] = [];
    for (const action of Object.values(ensureController(page, 'Keypad').Actions!)) {
        if (isAppKey(action, index) || !Array.isArray(action.States)) continue;
        for (const state of action.States) {
            if (typeof state?.Image !== 'string' || !(native || /^Images[/\\](?:sd100-)*key_\d\d\.webp$/i.test(state.Image))) continue;
            files.push(state.Image.replace(/\\/g, '/'));
            delete state.Image;
        }
    }
    return files;
}

// A user action may have reused a generated GIF as its icon. Keep those
// references unchanged, including references in nested multi-actions.
function referencedImages(page: Page, index: number) {
    const images = new Set<string>();
    const pending: unknown[] = [page.Icon];
    for (const controller of page.Controllers) {
        for (const action of Object.values(controller.Actions ?? {})) {
            if (!isAppKey(action, index)) pending.push(action);
        }
    }
    while (pending.length) {
        const value = pending.pop();
        if (typeof value === 'string' && /^Images[/\\]/i.test(value)) {
            images.add(value.replace(/\\/g, '/').toLowerCase());
        } else if (value && typeof value === 'object') {
            for (const child of Object.values(value)) pending.push(child);
        }
    }
    return images;
}

const findOne = (tiles: TileData[], match: (tile: TileData) => boolean, width: number, height: number, label: string) => {
    const matches = tiles.filter(match);
    const tile = matches[0];
    if (matches.length !== 1 || tile.width !== width || tile.height !== height || !tile.buffer.length) {
        throw new Error(`GALLEON profile requires one ${width}×${height} ${label}.`);
    }
    return tile;
};

/**
 * Generates a GALLEON 100 SD `.streamDeckProfile` (Stream Deck v7 format).
 * Structure:
 *   package.json
 *   Profiles/{PROFILE_UUID}.sdProfile/
 *     manifest.json           (profile metadata: device, name, pages list)
 *     Profiles/
 *       {PAGE_UUID}/
 *         manifest.json       (Controllers: Keypad + Encoder)
 *         Images/             (keys.gif and screen.gif, first frame only)
 *
 * Without the plugin, Images/ holds screen.webp and key_01.webp to key_12.webp instead.
 */
export const exportStreamDeckProfile = async (
    tiles: TileData[],
    profileName: string = 'GALLEON 100 SD Background',
    functionsPageName: string = 'Functions',
    options: ProfileOptions = {},
): Promise<Blob> => {
    profileName = profileName.trim();
    if (!profileName || profileName.length > 64 || Array.from(profileName).some(c => c.charCodeAt(0) < 32)) {
        throw new ProfileError('profile-name');
    }
    const native = options.playback === 'native';
    const zip = new JSZip();
    const template = options.template ? await readProfileTemplate(options.template, native, options.pages) : undefined;
    const profileUUID = uuidv4().toUpperCase();
    const profileDir = `Profiles/${profileUUID}.sdProfile`;
    const targets = (template?.targets ?? [{ index: 0, page: undefined, settled: false }]).map(({ index, page, settled }) => {
        const id = page ? template!.ids[index] : uuidv4();
        const data: Page = page?.data ?? { Controllers: [], Icon: '' };
        return { index, settled, isNew: !page, id, data, directory: `${profileDir}/Profiles/${page?.id ?? id.toUpperCase()}` };
    });
    // The dial returns to this page. Stream Deck counts pages from 1.
    const dialTarget = native ? targets[0].index + 1 : targets[0].index;

    if (template) {
        // The new archive owns the new root. Keep page IDs, folder references,
        // resource paths and compressed assets intact, without unpacking to disk.
        for (const [path, file] of Object.entries(template.zip.files)) {
            const destination = path.startsWith(template.directory)
                ? `${profileDir}/${path.slice(template.directory.length)}` : path;
            file.name = destination;
            zip.files[destination] = file;
        }
        const { neighbour } = template;
        if (neighbour) {
            addPageDial(neighbour.data, dialTarget);
            zip.file(`${profileDir}/Profiles/${neighbour.id}/manifest.json`, JSON.stringify(neighbour.data));
        }
    }

    for (const { index, settled, data: page, directory } of targets) {
        const actions = ensureController(page, 'Keypad').Actions!;
        if (!settled) {
            page.Name = profileName;
            addPageDial(page, dialTarget);
        }
        const icons = removeIcons(page, index, native);
        const retained = referencedImages(page, index);
        const imagePath = (name: string, extension = 'gif') => {
            let path = `Images/${name}.${extension}`;
            while (retained.has(path.toLowerCase())) path = path.replace('Images/', 'Images/sd100-');
            return path;
        };
        // Remove the pictures that are replaced, unless another action uses them.
        for (const image of [...page.Controllers.map(({ Background }) => Background), ...icons]) {
            if (typeof image === 'string' && /^Images\/[^/\\]+$/i.test(image) && !retained.has(image.toLowerCase())) zip.remove(`${directory}/${image}`);
        }
        for (const { name } of GALLEON_KEY_REGIONS) {
            for (const extension of ['gif', 'webp']) zip.remove(`${directory}/${imagePath(name, extension)}`);
        }
        const addPicture = (name: string, image: Uint8Array, extension?: string) => {
            const path = imagePath(name, extension);
            zip.file(`${directory}/${path}`, image, { binary: true });
            return path;
        };
        /** Whether a key of the page may be replaced, or is one the user has set up. */
        const isFree = (action: Record<string, unknown> | undefined) => !action || isAppKey(action, index);
        if (native) {
            // Stream Deck plays every picture by itself.
            for (const region of GALLEON_KEY_REGIONS) {
                const position = `${region.col},${region.row}`;
                const tile = findOne(tiles, tile => tile.name === region.name, region.width, region.height, `${region.name}.webp`);
                const existing = actions[position], picture = addPicture(region.name, tile.buffer, 'webp');
                if (isFree(existing)) {
                    actions[position] = { ActionID: existing?.ActionID ?? uuidv4(), ...createPictureKey(index + 1, picture) };
                } else {
                    // The key keeps what it does and its title; each of its states shows the animation.
                    const states: unknown[] = Array.isArray(existing.States) && existing.States.length ? existing.States : [{}];
                    existing.States = states.map(state => ({ ...state as object, Image: picture }));
                }
            }
            const { name, width, height } = GALLEON_SCREEN_REGION;
            const screen = ensureController(page, 'Encoder');
            screen.Background = addPicture(name, findOne(tiles, tile => tile.name === name, width, height, 'screen.webp').buffer, 'webp');
            delete ensureController(page, 'Keypad').Background;
            // The plugin draws over the icon of the page dial. Without it the icon has to be hidden,
            // unless it is one the user has chosen.
            const dial = screen.Actions!['0,0'];
            const custom = Array.isArray(dial?.States) && dial.States.some(state => state?.Image || state?.Title);
            if (!custom && dial?.UUID === 'com.elgato.streamdeck.keys.adaptor' && Array.isArray(dial.Actions) &&
                dial.Actions.every(action => String(action?.UUID).startsWith('com.elgato.streamdeck.page.'))) {
                Object.assign(dial, { LinkedTitle: false, States: [{ ShowTitle: false, Title: '' }], Encoder: { ...dial.Encoder as object, IconVisible: false } });
            }
        } else {
            const masterTile = findOne(tiles, tile => tile.name === 'keys', GALLEON_CANVAS.width, GALLEON_CANVAS.height, 'keys.gif');
            // Key 1 carries the animation; without it nothing would play.
            if (!isFree(actions['0,0'])) throw new ProfileError('profile-conflict');
            // One synchronized player action per key; key 1 carries the animation. The
            // original GIF is usually far smaller than the master scaled up from it.
            const animation = options.source && options.source.gif.length < masterTile.buffer.length
                ? { sourceGif: toBase64(options.source.gif), view: options.source.view }
                : { masterGif: toBase64(masterTile.buffer) };
            for (const region of GALLEON_KEY_REGIONS) {
                const key = region.row * 3 + region.col;
                const position = `${region.col},${region.row}`;
                const existing = actions[position];
                if (!isFree(existing)) continue;
                actions[position] = {
                    ActionID: existing?.ActionID ?? uuidv4(),
                    LinkedTitle: false,
                    Name: '',
                    Plugin: { Name: 'GALLEON Screen Player', UUID: screenPlayer.pluginUUID, Version: screenPlayer.version },
                    Resources: null,
                    Settings: { animationId: profileUUID, key, ...(key === 0 ? animation : {}) },
                    State: 0,
                    States: [{ ShowTitle: false }],
                    UUID: screenPlayer.keyActionUUID,
                };
            }

            // The synchronized plugin owns all moving pixels. Native custom GIF icons
            // would start independent clocks and overwrite the hardware frames.
            // Keep the first master/screen frame as a static fallback only.
            for (const [name, type, width, height] of [
                ['keys', 'Keypad', GALLEON_CANVAS.width, GALLEON_CANVAS.height],
                ['screen', 'Encoder', GALLEON_SCREEN_REGION.width, GALLEON_SCREEN_REGION.height],
            ] as const) {
                const tile = findOne(tiles, tile => tile.name === name, width, height, `${name}.gif`);
                ensureController(page, type).Background = addPicture(name, copyGif(tile.buffer, 1)?.gif ?? tile.buffer);
            }
        }
        zip.file(`${directory}/manifest.json`, JSON.stringify(page));
    }

    // A separate functional page keeps all twelve animation keys intact.
    // Its matching native dial lets the user get back without reserving a key.
    const [{ id: pageUUID, isNew }] = targets;
    const pages = { Default: uuidv4(), Pages: [pageUUID, uuidv4()] };
    if (!template) {
        for (const [id, name] of [[pages.Pages[1], functionsPageName], [pages.Default, '']]) {
            zip.file(`${profileDir}/Profiles/${id.toUpperCase()}/manifest.json`, JSON.stringify({
                Controllers: [{ Actions: null, Type: 'Keypad' }, { Actions: { '0,0': createPageDial(dialTarget) }, Type: 'Encoder' }],
                Icon: '', Name: name,
            }));
        }
    } else if (isNew) template.ids.push(pageUUID);

    // --- Profile-level manifest ---
    zip.file(`${profileDir}/manifest.json`, JSON.stringify({
        Device: { Model: DEVICE_MODEL, UUID: uuidv4() },
        Version: '3.0',
        ...template?.root,
        Name: profileName,
        Pages: { ...(template?.pages ?? pages), Current: pageUUID },
    }));

    // --- Root package.json (format metadata) ---
    zip.file('package.json', JSON.stringify({
        AppVersion: '7.4.0.22604',
        DeviceModel: DEVICE_MODEL,
        DeviceSettings: null,
        FormatVersion: 1,
        OSType: 'Windows',
        OSVersion: '10.0.26200',
        ...template?.pack,
        RequiredPlugins: Array.from(new Set([
            ...(template?.plugins ?? []).filter(id => id !== screenPlayer.pluginUUID), ...(native ? [] : [screenPlayer.pluginUUID]),
            'com.elgato.streamdeck.keys', 'com.elgato.streamdeck.page'])),
    }));

    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }, meta => options.onProgress?.(meta.percent));
};
