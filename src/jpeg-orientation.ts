interface HeaderReader {
    consume(length: number, output?: Uint8Array): Promise<boolean>;
    readPast(byte: number): Promise<number | undefined>;
}

export const needsOrientationCorrection = async ({ consume, readPast }: HeaderReader): Promise<boolean> => {
    const bytes = new Uint8Array(2);
    const word = new DataView(bytes.buffer);
    if (!(await consume(2, bytes)) || word.getUint16(0) !== 0xffd8) return false;

    while (await consume(2, bytes)) {
        if (bytes[0] !== 0xff) return false;
        const marker = bytes[1] === 0xff ? await readPast(0xff) : bytes[1];
        if (marker === undefined) return false;
        if (marker === 0xda || marker === 0xd9) return false; // Start of scan or end of image.
        if (marker === 0x01) continue; // TEM has no length field.
        if (!(await consume(2, bytes))) return false;
        const length = word.getUint16(0);
        if (length < 2) return false;

        // Cropper.js only inspects the first APP1 segment.
        if (marker === 0xe1) {
            const payload = new Uint8Array(length - 2);
            return (await consume(payload.length, payload)) && exifNeedsCorrection(new DataView(payload.buffer));
        }
        if (!(await consume(length - 2))) return false;
    }
    return false;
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
