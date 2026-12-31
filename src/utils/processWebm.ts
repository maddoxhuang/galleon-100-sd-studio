import { DEFAULT_CROP, type CropSettings, type ImageSize } from '../lib/gifCrop';
import { DEFAULT_WEBM_FPS, getVideoTimeline } from '../lib/media';
import { createOutputs, type OutputFormats, type TileData } from './gifOutputs';
import { loadVideo, seekVideo } from './videoSource';

export interface VideoProgress { completed: number; total: number }

interface VideoOptions {
    fps?: number;
    signal?: AbortSignal;
    formats?: OutputFormats;
    onProgress?: (progress: VideoProgress) => void;
}

/** Request the next frame only once the current bitmap has been encoded and released. */
export async function encodeWebm(
    source: ImageSize & { duration: number }, crop: CropSettings,
    readFrame: (time: number) => Promise<ImageBitmap | HTMLVideoElement>, options: VideoOptions,
): Promise<TileData[]> {
    const timeline = getVideoTimeline(source.duration, options.fps ?? DEFAULT_WEBM_FPS);
    const outputs = createOutputs(source, crop, options.formats);
    options.onProgress?.({ completed: 0, total: timeline.frameCount });
    for (let i = 0; i < timeline.frameCount; i++) {
        options.signal?.throwIfAborted();
        const frame = timeline.frame(i);
        const image = await readFrame(frame.time);
        try {
            options.signal?.throwIfAborted();
            await outputs.addFrame(image, frame.delay);
        } finally {
            if ('close' in image) image.close();
        }
        options.onProgress?.({ completed: i + 1, total: timeline.frameCount });
    }
    options.signal?.throwIfAborted();
    return outputs.finish();
}

export async function processWebm(file: File, crop: CropSettings = DEFAULT_CROP, options: VideoOptions = {}): Promise<TileData[]> {
    const url = URL.createObjectURL(file);
    let source: Awaited<ReturnType<typeof loadVideo>> | undefined;
    try {
        source = await loadVideo(url, options.signal);
        const { video } = source;
        return await encodeWebm(source, crop, async time => {
            await seekVideo(video, time, options.signal);
            return video;
        }, options);
    } finally {
        source?.dispose();
        URL.revokeObjectURL(url);
    }
}
