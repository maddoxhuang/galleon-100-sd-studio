import type { CropSettings } from '../lib/gifCrop';
import { getMediaKind, MediaError } from '../lib/media';
import type { Playback } from './exportProfile';
import type { TileData } from './gifOutputs';
import { loadVideo, seekVideo } from './videoSource';

export interface ConversionProgress {
    stage: 'encoding' | 'packing';
    completed: number;
    total: number;
}

interface ConversionOptions {
    fps: number;
    profileName: string;
    functionsPageName: string;
    playback: Playback;
    /** Whether screen.gif and keys.gif are wanted as files. */
    backgrounds: boolean;
    template?: ArrayBuffer;
    /** The pages of the template to use without the plugin; none means a new page. */
    pages?: number[];
    signal: AbortSignal;
    onProgress: (progress: ConversionProgress) => void;
}

export interface Outputs {
    /** screen.gif and keys.gif; empty when neither the profile nor the user needs them. */
    backgrounds: TileData[];
    profile: Blob;
}

export type ConversionJob = Omit<ConversionOptions, 'signal' | 'onProgress'> & {
    crop: CropSettings;
    source: File | { width: number; height: number; duration: number };
};

export type ConversionMessage =
    | { type: 'frame'; time: number }
    | { type: 'progress'; progress: ConversionProgress }
    | { type: 'done'; outputs: Outputs }
    | { type: 'error'; message: string; code?: string };

/** Each export owns one worker so cancelling also interrupts synchronous encoding and ZIP compression. */
export async function generateOutputs(file: File, crop: CropSettings, options: ConversionOptions): Promise<Outputs> {
    const { signal, onProgress, ...settings } = options;
    signal.throwIfAborted();
    const url = getMediaKind(file) === 'webm' ? URL.createObjectURL(file) : null;
    let source: Awaited<ReturnType<typeof loadVideo>> | undefined;
    let worker: Worker | undefined;
    let abort: (() => void) | undefined;
    try {
        if (url) source = await loadVideo(url, signal);
        signal.throwIfAborted();
        const job: ConversionJob = {
            ...settings, crop,
            source: source ? { width: source.width, height: source.height, duration: source.duration } : file,
        };
        const video = source?.video;
        const encoder = worker = new Worker('/worker.js');
        return await new Promise<Outputs>((resolve, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true });
            encoder.onerror = event => reject(new Error(event.message));
            encoder.onmessageerror = () => reject(new Error('Cannot read conversion output.'));
            encoder.onmessage = async ({ data }: MessageEvent<ConversionMessage>) => {
                try {
                    if (signal.aborted) return;
                    switch (data.type) {
                        case 'progress': onProgress(data.progress); break;
                        case 'done': resolve(data.outputs); break;
                        case 'error': reject(Object.assign(new Error(data.message), { code: data.code })); break;
                        case 'frame': {
                            if (!video) throw new MediaError('webm-unreadable', 'Missing WebM decoder.');
                            await seekVideo(video, data.time, signal);
                            const bitmap = await createImageBitmap(video);
                            try {
                                signal.throwIfAborted();
                                encoder.postMessage(bitmap, [bitmap]);
                            } catch (error) {
                                bitmap.close();
                                throw error;
                            }
                            break;
                        }
                    }
                } catch (error) {
                    reject(error);
                }
            };
            // Keep the original template available if the user cancels and retries.
            encoder.postMessage(job);
        });
    } finally {
        if (abort) signal.removeEventListener('abort', abort);
        worker?.terminate();
        source?.dispose();
        if (url) URL.revokeObjectURL(url);
    }
}
