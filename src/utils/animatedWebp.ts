/** One frame of an animated WebP: a complete still WebP file of the whole picture. */
export interface WebpFrame {
    image: Uint8Array;
    /** Milliseconds. */
    delay: number;
}

const HEADER = 12;
const tag = (name: string) => Uint8Array.from(name, c => c.charCodeAt(0));

function chunk(name: string, ...parts: Uint8Array[]) {
    const size = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(8 + size + (size & 1));
    out.set(tag(name));
    new DataView(out.buffer).setUint32(4, size, true);
    let offset = 8;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

const uint24 = (...values: number[]) => Uint8Array.from(values.flatMap(v => [v & 255, v >> 8 & 255, v >> 16 & 255]));

/** The picture data of a still WebP, without its header and metadata. */
function pictureChunks(image: Uint8Array) {
    const parts: Uint8Array[] = [];
    const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
    for (let offset = HEADER; offset + 8 <= image.length;) {
        const name = String.fromCharCode(...image.subarray(offset, offset + 4));
        const size = view.getUint32(offset + 4, true);
        const end = offset + 8 + size + (size & 1);
        if (name === 'VP8 ' || name === 'VP8L' || name === 'ALPH') parts.push(image.subarray(offset, end));
        offset = end;
    }
    if (!parts.length) throw new Error('The browser did not return a WebP picture.');
    return parts;
}

/** Join still pictures into one endlessly looping animation. Browsers can only encode the stills. */
export function createAnimatedWebp(width: number, height: number, frames: readonly WebpFrame[]) {
    const body = [
        chunk('VP8X', Uint8Array.of(0x02, 0, 0, 0), uint24(width - 1, height - 1)),
        // Black background, repeat forever.
        chunk('ANIM', Uint8Array.of(0, 0, 0, 255, 0, 0)),
        ...frames.map(({ image, delay }) => chunk('ANMF',
            uint24(0, 0, width - 1, height - 1, Math.round(delay)), Uint8Array.of(0x02), ...pictureChunks(image))),
    ];
    return chunk('RIFF', tag('WEBP'), ...body);
}
