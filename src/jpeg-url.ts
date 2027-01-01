import type { OrientationEntry } from "./jpeg-orientation";

const inlineJpegPrefix = "data:image/jpeg;base64,";
const inlineJpegPayloadLimit = 4 * 1024 * 1024;

export const exceedsInlineJpegLimit = (url: string): boolean =>
    url.length > inlineJpegPrefix.length + inlineJpegPayloadLimit && url.startsWith(inlineJpegPrefix);

export const decodeInlineJpeg = (url: string): ArrayBuffer | undefined => {
    if (
        !url.startsWith(inlineJpegPrefix) ||
        !("fromBase64" in Uint8Array) ||
        typeof Uint8Array.fromBase64 !== "function"
    )
        return undefined;

    try {
        return Uint8Array.fromBase64(url.slice(inlineJpegPrefix.length)).buffer;
    } catch (error) {
        // Let Cropper.js use atob so malformed payloads still raise InvalidCharacterError.
        if (error instanceof SyntaxError) return undefined;
        throw error;
    }
};

type OrientedJpeg = OrientationEntry & { bytes: Uint8Array };

// Cropper.js scans for APP1 bytes even inside other segments. Reset only the validated entry.
export const correctedJpegUrl = ({ bytes, offset, littleEndian }: OrientedJpeg): string => {
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint16(offset, 1, littleEndian);
    if ("toBase64" in bytes && typeof bytes.toBase64 === "function") return inlineJpegPrefix + bytes.toBase64();

    const chunks: string[] = [];
    for (let start = 0; start < bytes.length; start += 8192) {
        chunks.push(Reflect.apply(String.fromCharCode, null, bytes.subarray(start, start + 8192)));
    }
    return inlineJpegPrefix + btoa(chunks.join(""));
};
