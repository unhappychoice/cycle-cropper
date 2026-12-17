export const createOrientationScanner = () => {
    let offset = 0;

    // Each call receives the full response so far. Resume at the first incomplete marker.
    return (bytes: DataView): boolean | undefined => {
        if (offset === 0) {
            if (bytes.byteLength < 2) return undefined;
            if (bytes.getUint16(0) !== 0xffd8) return false;
            offset = 2;
        }

        while (offset + 2 <= bytes.byteLength) {
            if (bytes.getUint8(offset) !== 0xff) return false;
            const marker = bytes.getUint8(offset + 1);
            if (marker === 0xff) {
                offset++;
                continue;
            }
            if (marker === 0xda || marker === 0xd9) return false; // Start of scan or end of image.
            if (marker === 0x01) {
                offset += 2; // TEM has no length field.
                continue;
            }
            if (offset + 4 > bytes.byteLength) return undefined;
            const length = bytes.getUint16(offset + 2);
            if (length < 2) return false;

            // Cropper.js only inspects the first APP1 segment.
            if (marker === 0xe1) {
                if (offset + 2 + length > bytes.byteLength) return undefined;
                return exifNeedsCorrection(new DataView(bytes.buffer, bytes.byteOffset + offset + 4, length - 2));
            }
            offset += 2 + length;
        }
        return undefined;
    };
};

const exifNeedsCorrection = (payload: DataView): boolean => {
    const tiff = 6;
    if (payload.byteLength < tiff + 8 || payload.getUint32(0) !== 0x45786966) return false;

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
            return entry + 10 <= payload.byteLength && payload.getUint16(entry + 8, littleEndian) > 1;
        }
    }
    return false;
};
