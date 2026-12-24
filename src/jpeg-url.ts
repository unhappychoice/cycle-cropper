import type { OrientationEntry } from "./jpeg-orientation";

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
