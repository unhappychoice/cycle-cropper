const start = Buffer.from("ffd8", "hex");
const end = Buffer.from("ffd9", "hex");
const headers = {
    big: "ffe100224578696600004d4d002a0000000800010112000300000001",
    little: "ffe1002245786966000049492a000800000001001201030001000000"
};

function exifSegment(orientation, order = "big") {
    const header = Buffer.from(headers[order], "hex");
    const entry = Buffer.alloc(8);
    if (order === "little") entry.writeUInt16LE(orientation);
    else entry.writeUInt16BE(orientation);
    return Buffer.concat([header, entry]);
}

function jpegHeader(orientation, order = "big") {
    return Buffer.concat([start, exifSegment(orientation, order)]);
}

function exifJpeg(orientation, { order, prefix = start } = {}) {
    return Buffer.concat([prefix, exifSegment(orientation, order), end]);
}

const orientationOffset = start.length + headers.big.length / 2;

module.exports = { exifJpeg, exifSegment, jpegHeader, orientationOffset };
