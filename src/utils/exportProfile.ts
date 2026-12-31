import JSZip from 'jszip';
import type { TileData } from './gifOutputs';
import { copyGif, type SourceGif } from './sourceGif';
import { GALLEON_CANVAS, GALLEON_KEY_REGIONS, GALLEON_SCREEN_REGION } from '../lib/layouts';
import screenPlayer from '../lib/screenPlayer.json';
import { DEVICE_MODEL, ProfileError, readProfileTemplate, type Page } from './importProfile';
export { inspectProfileTemplate, ProfileError, type ProfileTemplateInfo, type ProfileErrorCode } from './importProfile';

export interface ProfileOptions {
    source?: SourceGif;
    template?: ArrayBuffer;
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
const createPageDial = (animationIndex = 0) => ({
    ActionID: uuidv4(), LinkedTitle: true, Name: 'Action Trigger',
    Plugin: { Name: 'Keys', UUID: 'com.elgato.streamdeck.keys', Version: '1.0' },
    Resources: null, Settings: {}, State: 0, States: [{}],
    UUID: 'com.elgato.streamdeck.keys.adaptor',
    Actions: [
        ['previous', 'Previous Page'], ['goto', 'Go to Page'], ['next', 'Next Page'],
    ].map(([command, name]) => ({
        ActionID: uuidv4(), LinkedTitle: true, Name: name,
        Plugin: { Name: 'Pages', UUID: 'com.elgato.streamdeck.page', Version: '1.0' },
        Resources: null, Settings: command === 'goto' ? { PageIndex: animationIndex } : {},
        State: 0, States: [{}], UUID: `com.elgato.streamdeck.page.${command}`,
    })),
});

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

// A user action may have reused a generated GIF as its icon. Keep those
// references unchanged, including references in nested multi-actions.
function referencedImages(page: Page) {
    const images = new Set<string>();
    const pending: unknown[] = [page.Icon];
    for (const controller of page.Controllers) {
        for (const action of Object.values(controller.Actions ?? {})) {
            if (action.UUID !== screenPlayer.keyActionUUID) pending.push(action);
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
    const zip = new JSZip();
    const template = options.template ? await readProfileTemplate(options.template) : undefined;
    const profileUUID = uuidv4().toUpperCase();
    const pageUUID = template?.animation ? template.ids[template.index] : uuidv4();
    const animationIndex = template?.index ?? 0;
    const profileDir = `Profiles/${profileUUID}.sdProfile`;
    const pageDir = `${profileDir}/Profiles/${template?.animation?.id ?? pageUUID.toUpperCase()}`;
    const masterTile = findOne(tiles, tile => tile.name === 'keys', GALLEON_CANVAS.width, GALLEON_CANVAS.height, 'keys.gif');
    const page: Page = template?.animation?.data ?? { Controllers: [], Icon: '' };
    page.Name = profileName;
    const actions = ensureController(page, 'Keypad').Actions!;
    addPageDial(page, animationIndex);
    const retained = referencedImages(page);
    const imagePath = (name: string) => {
        let path = `Images/${name}.gif`;
        while (retained.has(path.toLowerCase())) path = path.replace('Images/', 'Images/sd100-');
        return path;
    };

    if (template) {
        // The new archive owns the new root. Keep page IDs, folder references,
        // resource paths and compressed assets intact, without unpacking to disk.
        for (const [path, file] of Object.entries(template.zip.files)) {
            const destination = path.startsWith(template.directory)
                ? `${profileDir}/${path.slice(template.directory.length)}` : path;
            file.name = destination;
            zip.files[destination] = file;
        }
        const navigation = template.addNavigation;
        if (navigation) {
            addPageDial(navigation.data, animationIndex);
            zip.file(`${profileDir}/Profiles/${navigation.id}/manifest.json`, JSON.stringify(navigation.data));
        }
    }

    // One synchronized player action per key; key 1 carries the animation. The
    // original GIF is usually far smaller than the master scaled up from it.
    const animation = options.source && options.source.gif.length < masterTile.buffer.length
        ? { sourceGif: toBase64(options.source.gif), view: options.source.view }
        : { masterGif: toBase64(masterTile.buffer) };
    for (const region of GALLEON_KEY_REGIONS) {
        const key = region.row * 3 + region.col;
        const position = `${region.col},${region.row}`;
        // Earlier versions stored an unused GIF per key.
        zip.remove(`${pageDir}/${imagePath(region.name)}`);
        const existing = actions[position];
        if (existing && existing.UUID !== screenPlayer.keyActionUUID) continue;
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
        const controller = ensureController(page, type);
        const previous = controller.Background;
        if (typeof previous === 'string' && /^Images\/[^/\\]+\.gif$/i.test(previous) &&
            previous !== imagePath('keys') && previous !== imagePath('screen') &&
            !retained.has(previous.toLowerCase()) && zip.file(`${pageDir}/${previous}`)) {
            zip.remove(`${pageDir}/${previous}`);
        }
        const background = imagePath(name);
        zip.file(`${pageDir}/${background}`, copyGif(tile.buffer, 1)?.gif ?? tile.buffer, { binary: true });
        controller.Background = background;
    }

    zip.file(`${pageDir}/manifest.json`, JSON.stringify(page));

    // A separate functional page keeps all twelve animation keys intact.
    // Its matching native dial lets the user get back without reserving a key.
    const pages = { Default: uuidv4(), Pages: [pageUUID, uuidv4()] };
    if (!template) {
        for (const [id, name] of [[pages.Pages[1], functionsPageName], [pages.Default, '']]) {
            zip.file(`${profileDir}/Profiles/${id.toUpperCase()}/manifest.json`, JSON.stringify({
                Controllers: [{ Actions: null, Type: 'Keypad' }, { Actions: { '0,0': createPageDial() }, Type: 'Encoder' }],
                Icon: '', Name: name,
            }));
        }
    } else if (!template.animation) template.ids.push(pageUUID);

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
        RequiredPlugins: Array.from(new Set([...(template?.plugins ?? []), screenPlayer.pluginUUID,
            'com.elgato.streamdeck.keys', 'com.elgato.streamdeck.page'])),
    }));

    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }, meta => options.onProgress?.(meta.percent));
};
