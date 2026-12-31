import type { ConversionJob, ConversionMessage } from './conversion';
import { exportStreamDeckProfile } from './exportProfile';
import { processGif } from './processGif';
import { encodeWebm, type VideoProgress } from './processWebm';
import { getSourceGif } from './sourceGif';

function send(message: ConversionMessage, transfer: Transferable[] = []) {
    self.postMessage(message, { transfer });
}

// The renderer owns the HTML video decoder. Exactly one bitmap can be in flight.
function readVideoFrame(time: number): Promise<ImageBitmap> {
    return new Promise((resolve, reject) => {
        self.onmessage = ({ data }: MessageEvent<ImageBitmap>) => resolve(data);
        self.onmessageerror = () => reject(new Error('Cannot read WebM frame.'));
        send({ type: 'frame', time });
    });
}

async function run(job: ConversionJob) {
    const { crop, source, fps, profileName, functionsPageName, template, pages, playback } = job;
    const native = playback === 'native';
    const formats = { gifs: !native || job.backgrounds, pictures: native };
    const onProgress = (progress: VideoProgress) => send({ type: 'progress', progress: { stage: 'encoding', ...progress } });
    const tiles = source instanceof File
        ? await processGif(source, crop, { formats, onProgress })
        : await encodeWebm(source, crop, readVideoFrame, { fps, formats, onProgress });
    const backgrounds = tiles.filter(tile => tile.format === 'gif');
    const original = source instanceof File && !native ? getSourceGif(new Uint8Array(await source.arrayBuffer()), crop) : undefined;

    // JSZip calls back per chunk. Publish at most one message per percentage point.
    let previous = -1;
    const packing = (percent: number) => {
        const completed = Math.floor(percent);
        if (completed <= previous) return;
        previous = completed;
        send({ type: 'progress', progress: { stage: 'packing', completed, total: 100 } });
    };
    packing(0);
    const profile = await exportStreamDeckProfile(native ? tiles.filter(tile => tile.format === 'webp') : backgrounds, profileName, functionsPageName, {
        playback, source: original, template, pages, onProgress: percent => packing(Math.min(99, percent)),
    });
    packing(100);
    send({ type: 'done', outputs: { backgrounds, profile } }, backgrounds.map(tile => tile.buffer.buffer));
}

self.onmessage = ({ data }: MessageEvent<ConversionJob>) => {
    run(data).catch(error => send({ type: 'error', message: error.message, code: error.code }));
};
