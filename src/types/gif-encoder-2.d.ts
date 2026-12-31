declare module 'gif-encoder-2' {
    export default class GIFEncoder {
        constructor(width: number, height: number);
        createReadStream(sink: { push(chunk: Uint8Array | null): void }): void;
        start(): void;
        setRepeat(repeat: number): void;
        setQuality(quality: number): void;
        setDelay(milliseconds: number): void;
        addFrame(pixels: Uint8ClampedArray | Uint8Array): void;
        finish(): void;
        out: { getData(): Uint8Array };
    }
}
