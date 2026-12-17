const assert = require("node:assert/strict");
const { test } = require("node:test");
const { queryObjects } = require("node:v8");
const { requestOrientation } = require("../dist/orientation");
const requestOptions = { credentials: "omit", referrerPolicy: "no-referrer" };

test("keeps bounded live chunks while reading a fragmented JPEG for correction", async t => {
    class Chunk extends Uint8Array {}
    const jpeg = Buffer.concat([
        Buffer.from("ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000", "hex"),
        Buffer.alloc(16384, 0xab),
        Buffer.from("ffd9", "hex")
    ]);
    const headers = { "content-type": "image/jpeg" };
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(jpeg, { headers }));
    const read = () =>
        new Promise(resolve => requestOrientation("https://images.test/photo.jpg", requestOptions, resolve));
    const contiguous = await read();
    const { credentials, referrerPolicy } = fetch.mock.calls[0].arguments[1];
    assert.deepEqual({ credentials, referrerPolicy }, requestOptions);
    assert.deepEqual(contiguous, Uint8Array.from(jpeg).buffer);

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
                if (marker === app1) assert.deepEqual(Buffer.from(result), jpeg);
                else assert.equal(result, null);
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
