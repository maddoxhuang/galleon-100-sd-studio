import { GALLEON_VISIBLE_REGIONS } from '../lib/layouts';
import { createAnimatedWebp, type WebpFrame } from './animatedWebp';
import type { TileData } from './gifOutputs';

// Stream Deck changes pictures only on the 64 Hz Windows clock and rounds every
// delay up to it. Placing the frames on that clock keeps the speed right.
const TICK = 1000 / 64;
/** 16 pictures a second; Stream Deck cannot draw the screen and 12 keys much faster. */
const MIN_TICKS = 4;
const QUALITY = 0.85;

/** Lays source frames out on the clock and leaves out those that are too short to show. */
export function createFrameClock() {
    let sourceEnd = 0;
    let ticks = 0;
    /** The number of ticks to show the next source frame for, or 0 to leave it out. */
    return (delay: number) => {
        sourceEnd += delay;
        const length = Math.round(sourceEnd / TICK) - ticks;
        if (length < 1) return 0;
        const shown = Math.max(MIN_TICKS, length);
        ticks += shown;
        return shown;
    };
}

/** One animated WebP for the screen and for each key, for Stream Deck to play without the plugin. */
export function createPictures(master: CanvasImageSource) {
    const next = createFrameClock();
    // Kept in main memory: every picture is read back, and a busy graphics card would hold that up.
    const outputs = GALLEON_VISIBLE_REGIONS.map(region => {
        const canvas = new OffscreenCanvas(region.width, region.height);
        return { region, canvas, ctx: canvas.getContext('2d', { alpha: false, willReadFrequently: true })!, frames: [] as WebpFrame[] };
    });
    return {
        async addFrame(delay: number) {
            const ticks = next(delay);
            if (!ticks) return;
            await Promise.all(outputs.map(async ({ region, canvas, ctx, frames }) => {
                ctx.drawImage(master, -region.x, -region.y);
                const blob = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
                // Half a tick early, so the picture is never late for its own tick.
                frames.push({ image: new Uint8Array(await blob.arrayBuffer()), delay: Math.round((ticks - 0.5) * TICK) });
            }));
        },
        finish(): TileData[] {
            return outputs.map(({ region: { name, row, col, width, height }, frames }) =>
                ({ name, row, col, width, height, format: 'webp', buffer: createAnimatedWebp(width, height, frames) }));
        },
    };
}
