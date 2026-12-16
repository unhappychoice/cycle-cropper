const assert = require("node:assert/strict");
const { test } = require("node:test");
const { queryObjects } = require("node:v8");
const { requestOrientation } = require("../dist/orientation");

test("keeps bounded live chunks while reading a fragmented JPEG for correction", async t => {
    class Chunk extends Uint8Array {}
    const jpeg = Buffer.concat([
        Buffer.from("ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000", "hex"),
        Buffer.alloc(16384, 0xab),
        Buffer.from("ffd9", "hex")
    ]);
    const headers = { "content-type": "image/jpeg" };
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(jpeg, { headers }));
    const read = () => new Promise(resolve => requestOrientation("https://images.test/photo.jpg", "omit", resolve));
    const contiguous = await read();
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
