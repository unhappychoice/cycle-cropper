export interface OrientationEntry {
    offset: number;
    littleEndian: boolean;
    orientation: number;
}

const exifSignature = [0x45, 0x78, 0x69, 0x66];
const tiff = 6;

export const createOrientationScanner = () => {
    let offset = 0;

    // Resume at the first incomplete marker before appending the incoming chunk.
    return (prefix: Uint8Array, chunk: Uint8Array): OrientationEntry | false | undefined => {
        const size = prefix.length + chunk.length;
        const byte = (index: number) => (index < prefix.length ? prefix[index]! : chunk[index - prefix.length]!);
        const word = (index: number) => (byte(index) << 8) | byte(index + 1);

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
                if (payloadLength < tiff + 8) return false;
                for (let i = 0; i < exifSignature.length; i++) {
                    if (start + i >= size) return undefined;
                    if (byte(start + i) !== exifSignature[i]) return false;
                }
                if (start + payloadLength > size) return undefined;
                return findOrientation(exifPayload(prefix, chunk, start, payloadLength), start);
            }
            offset += 2 + length;
        }
        return undefined;
    };
};

const exifPayload = (prefix: Uint8Array, chunk: Uint8Array, start: number, length: number): DataView => {
    const offset = start - prefix.length;
    if (offset >= 0) return new DataView(chunk.buffer, chunk.byteOffset + offset, length);

    // Only join the split APP1 payload, whose length is bounded by its 16-bit length field.
    const payload = new Uint8Array(length);
    const first = prefix.subarray(start);
    payload.set(first);
    payload.set(chunk.subarray(0, length - first.length), first.length);
    return new DataView(payload.buffer);
};

const findOrientation = (payload: DataView, start: number): OrientationEntry | false => {
    const byteOrder = payload.getUint16(tiff);
    const littleEndian = byteOrder === 0x4949;
    if (!littleEndian && byteOrder !== 0x4d4d) return false;
    if (payload.getUint16(tiff + 2, littleEndian) !== 42) return false;

    const directoryOffset = payload.getUint32(tiff + 4, littleEndian);
    const directory = tiff + directoryOffset;
    if (directoryOffset < 8 || directory + 2 > payload.byteLength) return false;

    const entries = payload.getUint16(directory, littleEndian);
    for (let index = 0; index < entries; index++) {
        const entry = directory + 2 + index * 12;
        if (entry + 2 > payload.byteLength) return false;
        if (payload.getUint16(entry, littleEndian) === 0x0112) {
            const value = entry + 8;
            if (value + 2 > payload.byteLength) return false;
            const orientation = payload.getUint16(value, littleEndian);
            return orientation >= 2 && orientation <= 8 && { offset: start + value, littleEndian, orientation };
        }
    }
    return false;
};
