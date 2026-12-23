import { createOrientationScanner, OrientationEntry } from "./jpeg-orientation";

const orientationTimeoutMs = 3000;
const orientationMaxBytes = 8 * 1024 * 1024;
const inlineJpegPrefix = "data:image/jpeg;base64,";
const inlineJpegPayloadLimit = 4 * 1024 * 1024;

export const exceedsInlineJpegLimit = (url: string): boolean =>
    url.length > inlineJpegPrefix.length + inlineJpegPayloadLimit && url.startsWith(inlineJpegPrefix);

type OrientedJpeg = OrientationEntry & { buffer: ArrayBuffer };

// Cropper.js scans for APP1 bytes even inside other segments. Reset only the validated entry.
export const correctedJpegUrl = ({ buffer, offset, littleEndian }: OrientedJpeg): string => {
    new DataView(buffer).setUint16(offset, 1, littleEndian);
    const bytes = new Uint8Array(buffer);
    if ("toBase64" in bytes && typeof bytes.toBase64 === "function") return inlineJpegPrefix + bytes.toBase64();

    const chunks: string[] = [];
    for (let start = 0; start < bytes.length; start += 8192) {
        chunks.push(String.fromCharCode(...bytes.subarray(start, start + 8192)));
    }
    return inlineJpegPrefix + btoa(chunks.join(""));
};

export const requestOrientation = (
    url: string,
    options: Pick<RequestInit, "credentials" | "referrerPolicy">,
    complete: (jpeg?: OrientedJpeg | null) => void
): (() => void) => {
    const controller = new AbortController();
    const cancel = () => {
        clearTimeout(deadline);
        controller.abort();
    };
    const finish = (jpeg?: OrientedJpeg | null) => {
        if (controller.signal.aborted) return;
        cancel();
        complete(jpeg);
    };
    const deadline = setTimeout(() => finish(), orientationTimeoutMs);
    readOrientation(url, options, controller.signal).then(finish, () => finish());
    return cancel;
};

const readOrientation = async (
    url: string,
    options: Pick<RequestInit, "credentials" | "referrerPolicy">,
    signal: AbortSignal
): Promise<OrientedJpeg | null | undefined> => {
    const response = await fetch(url, { ...options, signal });
    if (!response.ok) return;
    const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!response.body || (!url.startsWith("blob:") && mediaType !== "image/jpeg")) return;

    const reader = response.body.getReader();
    let bytes = new Uint8Array(0);
    let size = 0;
    const scan = createOrientationScanner();
    let entry: OrientationEntry | false | undefined;
    try {
        while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (signal.aborted) return undefined;
            if (done) {
                if (!entry) return null;
                const buffer = size === bytes.length ? bytes.buffer : bytes.buffer.slice(0, size);
                return { ...entry, buffer };
            }
            // Fetch exposes decoded bytes even when Content-Length describes the encoded body.
            size += value.byteLength;
            if (size > orientationMaxBytes) return undefined;
            if (!value.byteLength) continue;
            const start = size - value.byteLength;
            entry ??= scan(bytes.subarray(0, start), value);
            if (entry === false) return null;

            if (start === 0 && canReuseChunk(value)) {
                bytes = value;
                continue;
            }
            if (size > bytes.length) {
                const capacity = Math.min(orientationMaxBytes, Math.max(size, bytes.length * 2));
                const expanded = new Uint8Array(capacity);
                expanded.set(bytes);
                bytes = expanded;
            }
            bytes.set(value, start);
        }
    } finally {
        reader.releaseLock();
    }
    return undefined;
};

const canReuseChunk = (chunk: Uint8Array): chunk is Uint8Array<ArrayBuffer> => {
    const { buffer, byteLength } = chunk;
    return (
        buffer instanceof ArrayBuffer &&
        byteLength === buffer.byteLength &&
        !("resizable" in buffer && buffer.resizable)
    );
};
