const assert = require("node:assert/strict");
const { test } = require("node:test");
const { queryObjects } = require("node:v8");
const { inlineOrientationEntry } = require("../dist/jpeg-orientation");
const jpegUrl = require("../dist/jpeg-url");
const { requestOrientation } = require("../dist/orientation");
const requestOptions = { credentials: "omit", referrerPolicy: "no-referrer" };

const bigEndianHeader = Buffer.from(
    "ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000",
    "hex"
);
const littleEndianHeader = Buffer.from(
    "ffd8ffe1002245786966000049492a0008000000010012010300010000000600000000000000",
    "hex"
);

const unchanged = { kind: "unchanged", rotate: 0, scaleX: 1, scaleY: 1 };
const request = () => new Promise(resolve => requestOrientation("photo.jpg", requestOptions, resolve));

function correctedUrl(jpeg, offset = 30) {
    const expected = Buffer.from(jpeg);
    expected.writeUInt16BE(1, offset);
    return "data:image/jpeg;base64," + expected.toString("base64");
}

test("reports unavailable metadata for a failed request", async t => {
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
    assert.deepEqual(await request(), { kind: "unavailable" });
});

test("returns identity transforms when the scan reaches EOF without an orientation", async t => {
    mockJpegResponse(t, [Uint8Array.of(0xff, 0xd8)]);
    assert.deepEqual(await request(), unchanged);
});

for (const [orientation, rotate, scaleX, scaleY] of [
    [2, 0, -1, 1],
    [3, -180, 1, 1],
    [4, 0, 1, -1],
    [5, 90, 1, -1],
    [6, 90, 1, 1],
    [7, 90, -1, 1],
    [8, -90, 1, 1]
]) {
    test(`returns the corrected URL and transforms for orientation ${orientation}`, async t => {
        const jpeg = Buffer.from(bigEndianHeader);
        jpeg.writeUInt16BE(orientation, 30);
        mockJpegResponse(t, [Uint8Array.from(jpeg)]);
        assert.deepEqual(await request(), { kind: "corrected", url: correctedUrl(jpeg), rotate, scaleX, scaleY });
    });
}

for (const [order, header] of [
    ["big", bigEndianHeader],
    ["little", littleEndianHeader]
]) {
    test(`stops at a split ${order}-endian orientation of 1 without reading the APP1 remainder`, async t => {
        const jpeg = Buffer.from(header);
        jpeg.writeUInt16BE(0xffff, 4);
        jpeg.set(order === "little" ? [1, 0] : [0, 1], 30);
        const { reader } = mockJpegResponse(t, [jpeg.subarray(0, 31), jpeg.subarray(31, 32), Buffer.alloc(65507)]);

        assert.deepEqual(await request(), unchanged);
        assert.equal(reader.read.mock.callCount(), 2);
    });

    for (const size of [40, 41]) {
        test(`matches native and fallback Base64 for a ${size}-byte ${order}-endian JPEG`, t => {
            const littleEndian = order === "little";
            const jpeg = Buffer.alloc(size, 0xab);
            jpeg.set(header);
            jpeg.set([0xff, 0xd9], size - 2);

            class Bytes extends Uint8Array {}
            Bytes.prototype.toBase64 =
                Uint8Array.prototype.toBase64 ??
                function () {
                    return Buffer.from(this).toString("base64");
                };
            const correct = () => {
                const bytes = new Bytes(size + 2).subarray(1, -1);
                bytes.set(jpeg);
                return jpegUrl.correctedJpegUrl({ bytes, offset: 30, littleEndian });
            };
            const encode = t.mock.method(Bytes.prototype, "toBase64");
            const fromCharCode = t.mock.method(String, "fromCharCode");
            const url = correct();
            assert.equal(encode.mock.callCount(), 1);
            assert.equal(fromCharCode.mock.callCount(), 0);

            Bytes.prototype.toBase64 = undefined;
            assert.equal(correct(), url);
            jpeg.set(littleEndian ? [1, 0] : [0, 1], 30);
            assert.equal(url, "data:image/jpeg;base64," + jpeg.toString("base64"));
        });
    }
}

test("keeps bounded live chunks while reading a fragmented JPEG for correction", async t => {
    class Chunk extends Uint8Array {}
    const jpeg = Buffer.concat([bigEndianHeader, Buffer.alloc(16384, 0xab), Buffer.from("ffd9", "hex")]);
    const headers = { "content-type": "image/jpeg" };
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(jpeg, { headers }));
    const read = () =>
        new Promise(resolve => requestOrientation("https://images.test/photo.jpg", requestOptions, resolve));
    const contiguous = await read();
    const { credentials, referrerPolicy } = fetch.mock.calls[0].arguments[1];
    assert.deepEqual({ credentials, referrerPolicy }, requestOptions);
    assert.equal(contiguous.url, correctedUrl(jpeg));

    let offset = 0;
    let retained;
    const body = new ReadableStream(
        {
            pull(controller) {
                if (offset < jpeg.length) return controller.enqueue(Chunk.of(jpeg[offset++]));
                retained = queryObjects(Chunk);
                controller.close();
            }
        },
        { highWaterMark: 0 }
    );
    fetch.mock.mockImplementationOnce(async () => new Response(body, { headers }));
    assert.deepEqual(await read(), contiguous);
    assert.ok(retained <= 2, `Retained ${retained} chunks before EOF`);
});

const fillBytes = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(65536, 0xff)]);
const comments = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.alloc(65536, Buffer.from([0xff, 0xfe, 0x00, 0x02])),
    Buffer.from([0xff])
]);
const app1 = Buffer.from("e100224578696600004d4d002a00000008000101120003000000010006000000000000ffd9", "hex");
const startOfScan = Buffer.from([0xda]);

for (const [name, suffix, expected] of [
    ["APP1", app1, { offset: fillBytes.length + 27, littleEndian: false, orientation: 6 }],
    ["end of image", Buffer.from([0xd9]), undefined],
    ["truncated input", Buffer.alloc(0), undefined]
]) {
    test(`scans inline JPEG fill bytes with bounded indexOf calls for ${name}`, t => {
        const jpeg = Uint8Array.from(Buffer.concat([fillBytes, suffix]));
        const search = t.mock.method(jpeg, "indexOf");

        assert.deepEqual(inlineOrientationEntry(jpeg), expected);
        assert.ok(search.mock.callCount() <= 2);
    });
}

test("copies only populated JPEG bytes when uneven chunks grow a partially filled buffer", async t => {
    const middle = Uint8Array.of(0xcd);
    const tail = Buffer.alloc(bigEndianHeader.length, 0xab);
    tail.set([0xff, 0xd9], tail.length - 2);
    const jpeg = Buffer.concat([bigEndianHeader, middle, tail]);
    mockJpegResponse(t, [bigEndianHeader, middle, tail]);
    const set = t.mock.method(Uint8Array.prototype, "set");

    const result = await request();
    const accumulator = set.mock.calls.at(-1).this;
    const writes = set.mock.calls.filter(call => call.this === accumulator);
    assert.deepEqual(
        writes.map(call => call.arguments[0].length),
        [bigEndianHeader.length + middle.length, tail.length]
    );
    assert.equal(result.url, correctedUrl(jpeg));
});

test("encodes a fragmented 7 MiB JPEG directly from the accumulation buffer at EOF", async t => {
    const jpeg = Buffer.alloc(7 * 1024 * 1024, 0xab);
    jpeg.set(bigEndianHeader);
    jpeg.set([0xff, 0xd9], jpeg.length - 2);
    const chunkSize = 64 * 1024;
    const chunks = Array.from({ length: jpeg.length / chunkSize }, (_, i) =>
        jpeg.subarray(i * chunkSize, (i + 1) * chunkSize)
    );
    mockJpegResponse(t, chunks);
    const slice = t.mock.method(ArrayBuffer.prototype, "slice");
    const set = t.mock.method(Uint8Array.prototype, "set");
    const encode = t.mock.method(jpegUrl, "correctedJpegUrl");

    const result = await request();
    const accumulator = set.mock.calls.at(-1).this;
    assert.equal(slice.mock.callCount(), 0);
    assert.ok(accumulator.length > jpeg.length);
    assert.equal(result.rotate, 90);
    const expected = correctedUrl(jpeg);
    assert.ok(result.url === expected);
    const [entry] = encode.mock.calls[0].arguments;
    assert.ok(entry.bytes.buffer === accumulator.buffer);
    assert.equal(entry.bytes.length, jpeg.length);
    if (entry.bytes.toBase64) {
        entry.bytes.set(bigEndianHeader);
        entry.bytes.toBase64 = undefined;
        assert.ok(jpegUrl.correctedJpegUrl(entry) === expected);
    }
});

test("reuses a full JPEG chunk for correction without allocating or copying the payload", async t => {
    const jpeg = new Uint8Array(8 * 1024 * 1024);
    jpeg.set([0xff, 0xd8, 0xff, ...app1.subarray(0, -2)]);
    jpeg.set([0xff, 0xd9], jpeg.length - 2);
    mockJpegResponse(t, [jpeg]);
    const set = t.mock.method(Uint8Array.prototype, "set");
    const arrays = t.mock.method(globalThis, "Uint8Array");

    const encode = t.mock.method(jpegUrl, "correctedJpegUrl", () => "encoded");
    const result = await request();
    assert.equal(result.url, "encoded");
    const { bytes } = encode.mock.calls[0].arguments[0];

    assert.ok(arrays.mock.calls.every(call => call.result.byteLength < jpeg.byteLength));
    assert.ok(set.mock.calls.every(call => call.arguments[0].length < jpeg.byteLength));
    assert.ok(bytes.buffer === jpeg.buffer);
});

for (const [description, createChunk] of [
    ["an offset view", size => new Uint8Array(size + 2).subarray(1, -1)],
    ["a shared buffer", size => new Uint8Array(new SharedArrayBuffer(size))],
    ["a resizable buffer", size => new Uint8Array(new ArrayBuffer(size, { maxByteLength: size * 2 }))]
]) {
    test(`isolates a JPEG received in ${description} before correction`, async t => {
        const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, ...app1);
        const chunk = createChunk(jpeg.length);
        chunk.set(jpeg);
        mockJpegResponse(t, [chunk]);

        const encode = t.mock.method(jpegUrl, "correctedJpegUrl", () => "encoded");
        const result = await request();
        assert.equal(result.url, "encoded");
        const { bytes } = encode.mock.calls[0].arguments[0];

        assert.notEqual(bytes.buffer, chunk.buffer);
        assert.deepEqual(bytes, jpeg);
    });
}

for (const [description, split] of [
    ["in the first nonempty chunk", 0],
    ["across chunks", 3]
]) {
    test(`skips payload allocation and copying when the start of scan arrives ${description}`, async t => {
        const jpeg = new Uint8Array(8 * 1024 * 1024 + 1).subarray(1);
        jpeg.set([0xff, 0xd8, 0xff, 0xda]);
        const chunk = jpeg.subarray(split);
        const { reader } = mockJpegResponse(t, [jpeg.slice(0, split), chunk]);
        const set = t.mock.method(Uint8Array.prototype, "set");
        const arrays = t.mock.method(globalThis, "Uint8Array");

        const result = await request();

        assert.deepEqual(result, unchanged);
        assert.equal(reader.read.mock.callCount(), 2);
        assert.ok(arrays.mock.calls.every(call => call.result.byteLength < chunk.byteLength));
        assert.ok(set.mock.calls.every(call => call.arguments[0].length < chunk.byteLength));
    });
}

for (const [description, chunks] of [
    ["a short APP1 length", [Buffer.from("ffd8ffe1000f", "hex")]],
    ["an http signature", [Buffer.from("ffd8ffe1ffff68747470", "hex")]],
    ["a split signature", [Buffer.from("ffd8ffe1ffff4578", "hex"), Buffer.from("ip")]],
    ["a mismatched first byte", [Buffer.from("ffd8ffe1ffff68", "hex")]]
]) {
    test(`stops reading APP1 as soon as it sees ${description}`, async t => {
        const { reader, fetch } = mockJpegResponse(t, [...chunks, Buffer.alloc(65529)]);
        const result = await new Promise(resolve => requestOrientation("photo.jpg", requestOptions, resolve));

        assert.deepEqual(result, unchanged);
        assert.equal(reader.read.mock.callCount(), chunks.length);
        assert.equal(reader.releaseLock.mock.callCount(), 1);
        assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
    });
}

test("stops after the last directory tag when none specifies orientation", async t => {
    const jpeg = Buffer.from(bigEndianHeader);
    jpeg.writeUInt16BE(0xffff, 4);
    jpeg.writeUInt16BE(2, 20);
    jpeg.writeUInt16BE(0x0100, 22);
    jpeg.writeUInt16BE(0x0101, 34);
    const { reader } = mockJpegResponse(t, [jpeg.subarray(0, 35), jpeg.subarray(35, 36), Buffer.alloc(65503)]);

    assert.deepEqual(await request(), unchanged);
    assert.equal(reader.read.mock.callCount(), 2);
});

test("ignores a supported correction when EOF truncates the APP1 segment", async t => {
    mockJpegResponse(t, [bigEndianHeader.subarray(0, 32)]);
    assert.deepEqual(await request(), unchanged);
});

test("preserves the entire JPEG when the orientation value spans chunks", async t => {
    const jpeg = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff]),
        app1.subarray(0, -2),
        Buffer.alloc(65536, 0xab),
        Buffer.from([0xff, 0xd9])
    ]);
    const split = jpeg.indexOf(Buffer.from([0x00, 0x06])) + 1;
    assert.ok(split > 0);
    mockJpegResponse(t, [Uint8Array.from(jpeg.subarray(0, split)), jpeg.subarray(split)]);

    const result = await request();

    assert.equal(result.url, correctedUrl(jpeg));
});

test("respects both ends of an offset first chunk when reading a split EXIF header", async t => {
    const prefix = Uint8Array.of(0, 0xff, 0xd8, 0xff, 0xda);
    const first = prefix.subarray(1, 4);
    mockJpegResponse(t, [first, app1]);

    const result = await request();

    assert.equal(result.url, correctedUrl(Buffer.concat([first, app1])));
});

for (const [name, marker] of [
    ["APP1", app1],
    ["start of scan", startOfScan]
]) {
    for (const [description, prefix] of [
        ["fill bytes", fillBytes],
        ["empty comments", comments]
    ]) {
        for (const split of [false, true]) {
            test(`scans JPEG ${description} ${split ? "across chunks" : "in one chunk"} before ${name}`, async t => {
                const jpeg = Buffer.concat([prefix, marker]);
                const chunks = split
                    ? [prefix.subarray(0, 1023), prefix.subarray(1023, 1025), prefix.subarray(1025), marker]
                    : [jpeg];
                const { reader, fetch } = mockJpegResponse(t, chunks);
                const complete = t.mock.fn();
                const expectedReads = marker === app1 ? chunks.length + 1 : chunks.length;
                requestOrientation("photo.jpg", requestOptions, complete);

                // Allow stream and parser continuations, but not a microtask per fill byte or segment.
                for (let turn = 0; turn < 100 && !complete.mock.callCount(); turn++) await Promise.resolve();
                assert.equal(complete.mock.callCount(), 1);
                assert.equal(reader.read.mock.callCount(), expectedReads);
                assert.equal(reader.releaseLock.mock.callCount(), 1);
                assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
                const [result] = complete.mock.calls[0].arguments;
                if (marker === app1) assert.equal(result.url, correctedUrl(jpeg, prefix.length + 27));
                else assert.deepEqual(result, unchanged);
            });
        }
    }
}

function mockJpegResponse(t, chunks) {
    const read = t.mock.fn(async () => (chunks.length ? { value: chunks.shift() } : { done: true }));
    const reader = { read, releaseLock: t.mock.fn() };
    const fetch = t.mock.method(globalThis, "fetch", async () => ({
        ok: true,
        headers: new Headers({ "content-type": "image/jpeg" }),
        body: { getReader: () => reader }
    }));
    return { reader, fetch };
}
