import { createOrientationScanner } from "./jpeg-orientation";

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
    const scan = createOrientationScanner();
    let needsCorrection: boolean | undefined;
    try {
        while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (signal.aborted) return undefined;
            if (done) {
                if (!needsCorrection) return null;
                return size === bytes.length ? bytes.buffer : bytes.buffer.slice(0, size);
            }
            // Fetch exposes decoded bytes even when Content-Length describes the encoded body.
            size += value.byteLength;
            if (size > orientationMaxBytes) return undefined;
            if (!value.byteLength) continue;
            if (!bytes.length) {
                needsCorrection = scan(new DataView(value.buffer, value.byteOffset, value.byteLength));
                if (needsCorrection === false) return null;
                bytes = new Uint8Array(value);
                continue;
            }
            if (size > bytes.length) {
                const capacity = Math.min(orientationMaxBytes, Math.max(size, bytes.length * 2));
                const expanded = new Uint8Array(capacity);
                expanded.set(bytes);
                bytes = expanded;
            }
            bytes.set(value, size - value.byteLength);

            needsCorrection ??= scan(new DataView(bytes.buffer, 0, size));
            if (needsCorrection === false) return null;
        }
    } finally {
        reader.releaseLock();
    }
    return undefined;
};
