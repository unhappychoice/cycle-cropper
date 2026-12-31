export interface OrientationEntry {
    offset: number;
    littleEndian: boolean;
    orientation: number;
}

const exifSignature = [0x45, 0x78, 0x69, 0x66];
const tiffOffset = 6;

// Cropper.js searches inline JPEGs byte by byte and ignores the declared APP1 length.
export const inlineOrientationEntry = (bytes: Uint8Array): OrientationEntry | undefined => {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
    let marker = bytes.indexOf(0xff, 2);
    while (marker !== -1) {
        while (bytes[marker + 1] === 0xff) marker++;
        if (bytes[marker + 1] === 0xe1) break;
        marker = bytes.indexOf(0xff, marker + 2);
    }
    if (marker === -1 || !exifSignature.every((byte, i) => bytes[marker + 4 + i] === byte)) return undefined;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const word: ReadWord = (index, littleEndian) => view.getUint16(index, littleEndian);
    return createExifScanner(0xffff)(word, marker + 4 + tiffOffset, bytes.length, bytes.length) || undefined;
};

export const createOrientationScanner = () => {
    let offset = 0;
    let pending: { entry: OrientationEntry; end: number } | undefined;
    const scanExif = createExifScanner(8);

    // Resume at the first incomplete marker before appending the incoming chunk.
    return (prefix: Uint8Array, chunk: Uint8Array): OrientationEntry | false | undefined => {
        const size = prefix.length + chunk.length;
        if (pending) return size < pending.end ? undefined : pending.entry;

        const byte = (index: number) => (index < prefix.length ? prefix[index]! : chunk[index - prefix.length]!);
        const word = (index: number, littleEndian = false) =>
            littleEndian ? byte(index) | (byte(index + 1) << 8) : (byte(index) << 8) | byte(index + 1);

        if (offset === 0) {
            if (size < 2) return undefined;
            if (word(0) !== 0xffd8) return false;
            offset = 2;
        }

        while (offset + 2 <= size) {
            if (byte(offset) !== 0xff) return false;
            const marker = byte(offset + 1);
            if (marker === 0xff) {
                offset++;
                continue;
            }
            if (marker === 0xda || marker === 0xd9) return false; // Start of scan or end of image.
            if (marker === 0x01) {
                offset += 2; // TEM has no length field.
                continue;
            }
            if (offset + 4 > size) return undefined;
            const length = word(offset + 2);
            if (length < 2) return false;

            // Cropper.js only inspects the first APP1 segment.
            if (marker === 0xe1) {
                const start = offset + 4;
                const payloadLength = length - 2;
                if (payloadLength < tiffOffset + 8) return false;
                for (let i = 0; i < exifSignature.length; i++) {
                    if (start + i >= size) return undefined;
                    if (byte(start + i) !== exifSignature[i]) return false;
                }
                const end = start + payloadLength;
                const entry = scanExif(word, start + tiffOffset, end, size);
                if (!entry || size >= end) return entry;

                // A truncated APP1 must never trigger correction.
                pending = { entry, end };
                return undefined;
            }
            offset += 2 + length;
        }
        return undefined;
    };
};

type ReadWord = (index: number, littleEndian?: boolean) => number;

const createExifScanner = (maxOrientation: number) => {
    let index = 0;

    return (word: ReadWord, tiff: number, end: number, size: number): OrientationEntry | false | undefined => {
        if (tiff + 2 > size) return undefined;
        const byteOrder = word(tiff);
        const littleEndian = byteOrder === 0x4949;
        if (!littleEndian && byteOrder !== 0x4d4d) return false;
        if (tiff + 4 > size) return undefined;
        if (word(tiff + 2, littleEndian) !== 42) return false;
        if (tiff + 8 > size) return undefined;

        const readUint32 = (start: number) => {
            const high = word(start + (littleEndian ? 2 : 0), littleEndian);
            const low = word(start + (littleEndian ? 0 : 2), littleEndian);
            return high * 0x10000 + low;
        };
        const directory = tiff + readUint32(tiff + 4);
        if (directory < tiff + 8 || directory + 2 > end) return false;
        if (directory + 2 > size) return undefined;

        const entries = word(directory, littleEndian);
        for (; index < entries; index++) {
            const entry = directory + 2 + index * 12;
            if (entry + 2 > end) return false;
            if (entry + 2 > size) return undefined;
            if (word(entry, littleEndian) !== 0x0112) continue;

            const offset = entry + 8;
            if (offset + 2 > end) return false;
            // Orientation must be a single TIFF SHORT.
            if (entry + 4 > size) return undefined;
            if (word(entry + 2, littleEndian) !== 3) return false;
            if (entry + 8 > size) return undefined;
            if (readUint32(entry + 4) !== 1) return false;
            if (offset + 2 > size) return undefined;
            const orientation = word(offset, littleEndian);
            if (orientation < 2 || orientation > maxOrientation) return false;
            return { offset, littleEndian, orientation };
        }
        return false;
    };
};
