import { getCropTransform, type CropSettings } from '../lib/gifCrop';
import { GALLEON_CANVAS } from '../lib/layouts';
import screenPlayer from '../lib/screenPlayer.json';

export interface SourceGif {
    gif: Uint8Array;
    /** Where the whole source lies on the master canvas; the plugin crops and scales to it. */
    view: { x: number; y: number; width: number; height: number };
}

/**
 * Copy the picture data of a GIF. Comments, XMP and other metadata are left out,
 * so they never reach a profile. Returns undefined for files that need repair.
 */
export function copyGif(data: Uint8Array, maxFrames = Infinity) {
    const table = (flags: number) => flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
    const word = (at: number) => data[at] | data[at + 1] << 8;
    if (data.length < 14 || !/^GIF8[79]a$/.test(String.fromCharCode(...data.subarray(0, 6)))) return;
    const width = word(6), height = word(8);
    let offset = 13 + table(data[10]);
    const parts = [data.subarray(0, offset)];
    let frames = 0, duration = 0, delay = 0;
    while (frames < maxFrames && offset < data.length && data[offset] !== 0x3b) {
        const start = offset;
        const image = data[offset] === 0x2c;
        const control = data[offset] === 0x21 && data[offset + 1] === 0xf9;
        if (image) {
            const right = word(offset + 1) + word(offset + 5), bottom = word(offset + 3) + word(offset + 7);
            if (!word(offset + 5) || !word(offset + 7) || right > width || bottom > height) return;
            offset += 11 + table(data[offset + 9]);
        } else if (data[offset] === 0x21) {
            if (control) delay = word(offset + 4);
            offset += 2;
        } else return;
        while (data[offset]) offset += data[offset] + 1;
        if (++offset > data.length) return;
        if (image || control) parts.push(data.subarray(start, offset));
        if (image) {
            frames++;
            duration += (delay || 10) * 10;
            delay = 0;
        }
    }
    if (!frames) return;
    parts.push(Uint8Array.of(0x3b));
    const gif = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let position = 0;
    for (const part of parts) {
        gif.set(part, position);
        position += part.length;
    }
    return { gif, width, height, frames, duration };
}

/** The original GIF, unless decoding it during playback would take the plugin too long. */
export function getSourceGif(data: Uint8Array, crop: CropSettings): SourceGif | undefined {
    const copy = copyGif(data);
    if (!copy) return;
    const { gif, width, height, frames, duration } = copy;
    const pixels = width * height;
    if (pixels > screenPlayer.maxSourcePixels ||
        (frames > 1 && pixels * frames * 1000 / duration > screenPlayer.maxSourcePixelRate)) return;
    const view = getCropTransform({ width, height }, GALLEON_CANVAS, crop);
    return { gif, view: { x: view.x, y: view.y, width: view.width, height: view.height } };
}
