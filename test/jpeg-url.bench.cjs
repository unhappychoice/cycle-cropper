// Run with yarn build && node test/jpeg-url.bench.cjs
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { correctedJpegUrl } = require("../dist/jpeg-url");
const { jpegHeader, orientationOffset } = require("./fixtures/exif-jpeg.cjs");

const bytes = new Uint8Array(8 * 1024 * 1024).fill(0xab);
bytes.toBase64 = undefined;
bytes.set([0xff, 0xd9], bytes.length - 2);
const header = jpegHeader(6);
const entry = { bytes, offset: orientationOffset, littleEndian: false };

function spreadBaseline({ bytes, offset, littleEndian }) {
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint16(offset, 1, littleEndian);
    const chunks = [];
    for (let start = 0; start < bytes.length; start += 8192) {
        chunks.push(String.fromCharCode(...bytes.subarray(start, start + 8192)));
    }
    return "data:image/jpeg;base64," + btoa(chunks.join(""));
}

function measure(encode) {
    bytes.set(header);
    const start = performance.now();
    const url = encode(entry);
    return { url, elapsed: performance.now() - start };
}

function compare() {
    const before = measure(spreadBaseline);
    const after = measure(correctedJpegUrl);
    assert.ok(before.url === after.url);
    return [before.elapsed, after.elapsed];
}

compare();
console.log(`Node ${process.version}, 8 MiB JPEG fallback`);
for (let run = 0; run < 3; run++) {
    const [before, after] = compare();
    console.log(`Spread ${before.toFixed(1)} ms, current ${after.toFixed(1)} ms (${(before / after).toFixed(1)}x)`);
}
