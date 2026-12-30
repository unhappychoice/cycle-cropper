import { createOrientationScanner, inlineOrientationEntry, OrientationEntry } from "./jpeg-orientation";
import { correctedJpegUrl } from "./jpeg-url";

const orientationTimeoutMs = 3000;
const orientationMaxBytes = 8 * 1024 * 1024;

type Transform = { rotate: number; scaleX: number; scaleY: number };
export type OrientationResult =
    | { kind: "unavailable" }
    | ({ kind: "unchanged" } & Transform)
    | ({ kind: "corrected"; readonly url: string } & Transform);

const unavailable = { kind: "unavailable" } as const;
const unchanged = { kind: "unchanged", rotate: 0, scaleX: 1, scaleY: 1 } as const;

// Match Cropper.js 1.7.0's rotation and reflection conventions.
const orientationTransforms: Record<number, [number, number, number]> = {
    2: [0, -1, 1],
    3: [-180, 1, 1],
    4: [0, 1, -1],
    5: [90, 1, -1],
    6: [90, 1, 1],
    7: [90, -1, 1],
    8: [-90, 1, 1]
};

export const inlineOrientation = (bytes: Uint8Array): OrientationResult => {
    const entry = inlineOrientationEntry(bytes);
    return entry ? corrected(entry, bytes) : unchanged;
};

const corrected = (entry: OrientationEntry, bytes: Uint8Array): OrientationResult => {
    const [rotate, scaleX, scaleY] = orientationTransforms[entry.orientation] ?? [0, 1, 1];
    let url: string | undefined;
    return {
        kind: "corrected",
        rotate,
        scaleX,
        scaleY,
        // Encode only after cancellation checks and within the caller's image error handler.
        get url() {
            return (url ??= correctedJpegUrl({ ...entry, bytes }));
        }
    };
};

export const requestOrientation = (
    url: string,
    options: Pick<RequestInit, "credentials" | "referrerPolicy">,
    complete: (result: OrientationResult) => void
): (() => void) => {
    const controller = new AbortController();
    const cancel = () => {
        clearTimeout(deadline);
        controller.abort();
    };
    const finish = (result: OrientationResult) => {
        if (controller.signal.aborted) return;
        cancel();
        complete(result);
    };
    const deadline = setTimeout(() => finish(unavailable), orientationTimeoutMs);
    readOrientation(url, options, controller.signal).then(finish, () => finish(unavailable));
    return cancel;
};

const readOrientation = async (
    url: string,
    options: Pick<RequestInit, "credentials" | "referrerPolicy">,
    signal: AbortSignal
): Promise<OrientationResult> => {
    const response = await fetch(url, { ...options, signal, redirect: "error" });
    if (!response.ok) return unavailable;
    const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!response.body || (!url.startsWith("blob:") && mediaType !== "image/jpeg")) return unavailable;

    const reader = response.body.getReader();
    let bytes = new Uint8Array(0);
    let size = 0;
    const scan = createOrientationScanner();
    let entry: OrientationEntry | false | undefined;
    try {
        while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (signal.aborted) return unavailable;
            if (done) return entry ? corrected(entry, bytes.subarray(0, size)) : unchanged;
            // Fetch exposes decoded bytes even when Content-Length describes the encoded body.
            size += value.byteLength;
            if (size > orientationMaxBytes) return unavailable;
            if (!value.byteLength) continue;
            const start = size - value.byteLength;
            entry ??= scan(bytes.subarray(0, start), value);
            if (entry === false) return unchanged;

            if (start === 0 && canReuseChunk(value)) {
                bytes = value;
                continue;
            }
            if (size > bytes.length) {
                const capacity = Math.min(orientationMaxBytes, Math.max(size, bytes.length * 2));
                const expanded = new Uint8Array(capacity);
                expanded.set(bytes.subarray(0, start));
                bytes = expanded;
            }
            bytes.set(value, start);
        }
    } finally {
        reader.releaseLock();
    }
    return unavailable;
};

const canReuseChunk = (chunk: Uint8Array): chunk is Uint8Array<ArrayBuffer> => {
    const { buffer, byteLength } = chunk;
    return (
        buffer instanceof ArrayBuffer &&
        byteLength === buffer.byteLength &&
        !("resizable" in buffer && buffer.resizable)
    );
};
