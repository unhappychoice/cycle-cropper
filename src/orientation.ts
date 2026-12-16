import { needsOrientationCorrection } from "./jpeg-orientation";

const orientationTimeoutMs = 3000;
const orientationMaxBytes = 8 * 1024 * 1024;
const inlineJpegPrefix = "data:image/jpeg;base64,";
const inlineJpegPayloadLimit = 4 * 1024 * 1024;

export const exceedsInlineJpegLimit = (url: string): boolean =>
    url.length > inlineJpegPrefix.length + inlineJpegPayloadLimit && url.startsWith(inlineJpegPrefix);

export const requestOrientation = (
    url: string,
    credentials: RequestCredentials,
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
    readOrientation(url, credentials, controller.signal).then(finish, () => finish());
    return cancel;
};

const readOrientation = async (
    url: string,
    credentials: RequestCredentials,
    signal: AbortSignal
): Promise<ArrayBuffer | null | undefined> => {
    const response = await fetch(url, { credentials, signal });
    if (!response.ok) return;
    const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!response.body || (!url.startsWith("blob:") && mediaType !== "image/jpeg")) return;

    const reader = response.body.getReader();
    let bytes = new Uint8Array(0);
    let size = 0;
    const readChunk = async () => {
        const { done, value } = await reader.read();
        if (done || signal.aborted) return undefined;
        // Fetch exposes decoded bytes even when Content-Length describes the encoded body.
        size += value.byteLength;
        if (size > orientationMaxBytes) return undefined;
        if (size > bytes.length) {
            const capacity = Math.min(orientationMaxBytes, Math.max(size, bytes.length * 2));
            const expanded = new Uint8Array(capacity);
            expanded.set(bytes);
            bytes = expanded;
        }
        bytes.set(value, size - value.byteLength);
        return value;
    };

    try {
        if (!(await needsOrientationCorrection(createHeaderReader(readChunk)))) {
            return size <= orientationMaxBytes && !signal.aborted ? null : undefined;
        }
        while (!signal.aborted) {
            if (!(await readChunk())) {
                if (size > orientationMaxBytes || signal.aborted) return undefined;
                return size === bytes.length ? bytes.buffer : bytes.buffer.slice(0, size);
            }
        }
    } finally {
        reader.releaseLock();
    }
    return undefined;
};

const createHeaderReader = (readChunk: () => Promise<Uint8Array | undefined>) => {
    let chunk: Uint8Array | undefined;
    let offset = 0;
    const consume = async (length: number, output?: Uint8Array): Promise<boolean> => {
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
    const readPast = async (byte: number): Promise<number | undefined> => {
        while (chunk) {
            while (offset < chunk.length && chunk[offset] === byte) offset++;
            if (offset < chunk.length) return chunk[offset++];
            chunk = await readChunk();
            offset = 0;
        }
        return undefined;
    };
    return { consume, readPast };
};
