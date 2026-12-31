import { parseGIF, decompressFrame, type ParsedFrame } from 'gifuct-js';
import { DEFAULT_CROP, type CropSettings } from '../lib/gifCrop';
import { MediaError } from '../lib/media';
import { createFrameCanvas, createOutputs, type OutputFormats, type TileData } from './gifOutputs';

export type { TileData } from './gifOutputs';

/**
 * Decode and composite each animation frame before cropping the output regions.
 * Only the previous disposal metadata and (when needed) one restore image
 * survive between frames. Compressed data stays in the parsed GIF.
 */
export const processGif = async (file: File, crop: CropSettings = DEFAULT_CROP, options: {
    onProgress?: (progress: { completed: number; total: number }) => void;
    signal?: AbortSignal;
    formats?: OutputFormats;
} = {}): Promise<TileData[]> => {
    options.signal?.throwIfAborted();
    const gif = parseGIF(await file.arrayBuffer());
    const frames = gif.frames.filter(frame => 'image' in frame);
    if (frames.length === 0) throw new MediaError('gif-no-frames', 'The GIF has no usable frames.');

    const outputs = createOutputs({ width: gif.lsd.width, height: gif.lsd.height }, crop, options.formats);

    const canvas = createFrameCanvas(gif.lsd.width, gif.lsd.height);
    const ctx = canvas.getContext('2d')!;
    const tempCanvas = createFrameCanvas(1, 1);
    const tempCtx = tempCanvas.getContext('2d')!;
    let restoreFrame: ImageData | null = null;
    let previous: Pick<ParsedFrame, 'dims' | 'disposalType'> | undefined;

    options.onProgress?.({ completed: 0, total: frames.length });
    for (let i = 0; i < frames.length; i++) {
        options.signal?.throwIfAborted();
        const frame = decompressFrame(frames[i], gif.gct, true);
        const dims = frame.dims;
        if (dims.width !== tempCanvas.width || dims.height !== tempCanvas.height) {
            tempCanvas.width = dims.width;
            tempCanvas.height = dims.height;
        }
        tempCtx.putImageData(new ImageData(new Uint8ClampedArray(frame.patch), dims.width, dims.height), 0, 0);

        if (previous?.disposalType === 2) {
            ctx.clearRect(previous.dims.left, previous.dims.top, previous.dims.width, previous.dims.height);
        } else if (previous?.disposalType === 3 && restoreFrame) {
            ctx.putImageData(restoreFrame, 0, 0);
        }
        restoreFrame = frame.disposalType === 3 ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null;
        ctx.drawImage(tempCanvas, dims.left, dims.top);

        // Composite in source coordinates first; then apply exactly the preview transform.
        await outputs.addFrame(canvas, frame.delay);
        previous = { dims, disposalType: frame.disposalType };
        options.onProgress?.({ completed: i + 1, total: frames.length });
    }

    options.signal?.throwIfAborted();
    return outputs.finish();
};
