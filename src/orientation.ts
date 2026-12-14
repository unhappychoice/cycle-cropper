const orientationTimeoutMs = 3000;
const orientationMaxBytes = 8 * 1024 * 1024;
const inlineJpegPrefix = "data:image/jpeg;base64,";
const inlineJpegPayloadLimit = 4 * 1024 * 1024;

export const exceedsInlineJpegLimit = (url: string): boolean =>
    url.length > inlineJpegPrefix.length + inlineJpegPayloadLimit && url.startsWith(inlineJpegPrefix);

export const requestOrientation = (
    url: string,
    options: Pick<RequestInit, "credentials" | "referrerPolicy">,
    complete: (buffer?: ArrayBuffer) => void
): (() => void) => {
    const controller = new AbortController();
    const cancel = () => {
        clearTimeout(deadline);
        controller.abort();
    };
    const finish = (buffer?: ArrayBuffer) => {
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
): Promise<ArrayBuffer | undefined> => {
    const response = await fetch(url, { ...options, signal });
    const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!response.body || (!url.startsWith("blob:") && mediaType !== "image/jpeg")) return;

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        // Fetch exposes decoded bytes even when Content-Length describes the encoded body.
        while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (done) return joinChunks(chunks, size);
            size += value.byteLength;
            if (size > orientationMaxBytes) return;
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    return undefined;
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
