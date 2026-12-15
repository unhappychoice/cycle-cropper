import { needsOrientationCorrection } from "./jpeg-orientation";

const orientationTimeoutMs = 3000;
const orientationMaxBytes = 8 * 1024 * 1024;
const inlineJpegPrefix = "data:image/jpeg;base64,";
const inlineJpegPayloadLimit = 4 * 1024 * 1024;

export const exceedsInlineJpegLimit = (url: string): boolean =>
    url.length > inlineJpegPrefix.length + inlineJpegPayloadLimit && url.startsWith(inlineJpegPrefix);

export const requestOrientation = (
    url: string,
    options: Pick<RequestInit, "credentials" | "referrerPolicy">,
    complete: (buffer?: ArrayBuffer | null) => void
): (() => void) => {
    const controller = new AbortController();
    const cancel = () => {
        clearTimeout(deadline);
        controller.abort();
    };
    const finish = (buffer?: ArrayBuffer | null) => {
        if (controller.signal.aborted) return;
        cancel();
        complete(buffer);
    };
    const deadline = setTimeout(() => finish(), orientationTimeoutMs);
    readOrientation(url, options, controller.signal).then(finish, () => finish());
    return cancel;
};

const readOrientation = async (
    url: string,
    options: Pick<RequestInit, "credentials" | "referrerPolicy">,
    signal: AbortSignal
): Promise<ArrayBuffer | null | undefined> => {
    const response = await fetch(url, { ...options, signal });
    if (!response.ok) return;
    const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!response.body || (!url.startsWith("blob:") && mediaType !== "image/jpeg")) return;

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    const readChunk = async () => {
        const { done, value } = await reader.read();
        if (done || signal.aborted) return undefined;
        // Fetch exposes decoded bytes even when Content-Length describes the encoded body.
        size += value.byteLength;
        if (size > orientationMaxBytes) return undefined;
        chunks.push(value);
        return value;
    };

    try {
        if (!(await needsOrientationCorrection(consumeHeader(readChunk)))) {
            return size <= orientationMaxBytes && !signal.aborted ? null : undefined;
        }
        while (!signal.aborted) {
            if (!(await readChunk())) {
                return size <= orientationMaxBytes && !signal.aborted ? joinChunks(chunks, size) : undefined;
            }
        }
    } finally {
        reader.releaseLock();
    }
    return undefined;
};

const consumeHeader = (readChunk: () => Promise<Uint8Array | undefined>) => {
    let chunk: Uint8Array | undefined;
    let offset = 0;
    return async (length: number, output?: Uint8Array): Promise<boolean> => {
        let consumed = 0;
        while (consumed < length) {
            if (!chunk || offset === chunk.length) {
                chunk = await readChunk();
                if (!chunk) return false;
                offset = 0;
            }
            const count = Math.min(length - consumed, chunk.length - offset);
            output?.set(chunk.subarray(offset, offset + count), consumed);
            consumed += count;
            offset += count;
        }
        return true;
    };
};

const joinChunks = (chunks: Uint8Array[], size: number): ArrayBuffer => {
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result.buffer;
};
