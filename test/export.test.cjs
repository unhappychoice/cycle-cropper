const assert = require("node:assert/strict");
const { test } = require("node:test");
const { drawCrop } = require("../dist/draw-crop");
const { mountImage } = require("./image-lifecycle.cjs");
const { setImmediate } = require("node:timers/promises");
const { createCanvas } = require("@napi-rs/canvas");
const { trackExportCanvases, decodePixels } = require("./export-canvas.cjs");
const { JSDOM } = require("jsdom");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { default: Stream } = require("xstream");

test("beforeDraw receives the cropper instance emitted by cropper$", t => {
    const { window, element, cropper } = mountExport(t, {
        imageData: { width: 16, naturalWidth: 16, naturalHeight: 16, aspectRatio: 1 },
        canvasData: { naturalWidth: 16, naturalHeight: 16, aspectRatio: 1 },
        cropBoxData: { left: 0, top: 0, width: 16, height: 16 }
    });
    trackExportCanvases(t, window, element, () => createCanvas(16, 16));

    let receiver;
    cropper.getCroppedCanvas({
        beforeDraw() {
            receiver = this;
        }
    });
    assert.equal(receiver, cropper);
});

test("exports a small PNG with the selected pixels and only one output canvas", async t => {
    const source = createCanvas(4096, 2048);
    const context = source.getContext("2d");
    context.fillStyle = "#ff0000";
    context.fillRect(123, 321, 32, 64);
    context.fillStyle = "#00ff00";
    context.fillRect(155, 321, 32, 64);

    const { window, element, export$, results } = mountExport(t, {
        imageData: { width: 2048, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        canvasData: { naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        cropBoxData: { left: 61.75, top: 160.75, width: 32.25, height: 32.25 }
    });
    const allocations = trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(
        allocations.map(canvas => [canvas.width, canvas.height]),
        [[64, 64]]
    );
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    const data = await decodePixels(blob, 64, 64);
    const expected = Buffer.concat([
        Buffer.alloc(128, Buffer.from([255, 0, 0, 255])),
        Buffer.alloc(128, Buffer.from([0, 255, 0, 255]))
    ]);
    assert.deepEqual(Buffer.from(data), Buffer.alloc(64 * expected.length, expected));
});

test("exports a crop crossing the left edge of a large image with only the output canvas", async t => {
    const source = createCanvas(4096, 2048);
    source.getContext("2d").fillRect(0, 0, 64, 64);
    const { window, element, export$, results } = mountExport(t, {
        props: { viewMode: 0 },
        imageData: { width: 4096, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        canvasData: { naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        cropBoxData: { left: -10, top: 0, width: 64, height: 64 }
    });
    const allocations = trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(
        allocations.map(canvas => [canvas.width, canvas.height]),
        [[64, 64]]
    );
    assert.equal(results[0].ok, true);
    const pixels = await decodePixels(results[0].blob, 64, 64);
    const row = Buffer.concat([Buffer.alloc(10 * 4), Buffer.alloc(54 * 4, Buffer.from([0, 0, 0, 255]))]);
    assert.deepEqual(Buffer.from(pixels), Buffer.alloc(64 * row.length, row));
});

test("a rounded crop entirely outside the image only draws for origin checks", async t => {
    const canvas = createCanvas(1, 1);
    const context = canvas.getContext("2d");
    const drawImage = t.mock.method(context, "drawImage");
    const beginPath = t.mock.method(context, "beginPath");
    const fill = t.mock.method(context, "fill");
    const image = createCanvas(32, 24);
    image.getContext("2d").fillRect(0, 0, 32, 24);
    image.ownerDocument = { createElement: () => canvas };
    const cropper = { image, options: { borderRadius: "50%" } };
    const source = { naturalWidth: 32, naturalHeight: 24 };
    const crop = { x: 32, y: 0, width: 32, height: 24 };

    const output = drawCrop(cropper, source, source, crop, crop.width);

    assert.deepEqual(
        drawImage.mock.calls.map(call => call.arguments),
        [[image, 0, 0, 0, 0]]
    );
    assert.equal(beginPath.mock.callCount(), 0);
    assert.equal(fill.mock.callCount(), 0);
    const pixels = await decodePixels(output.toBuffer("image/png"), 32, 24);
    assert.deepEqual(pixels, new Uint8ClampedArray(32 * 24 * 4));
});

for (const [borderRadius, width, height, masks] of [
    ["0px", 32, 24, 0],
    ["0 0 0 0 / 0% 0%", 32, 24, 0],
    ["0px", 32.5, 24, 1],
    ["0%", 32, 24.5, 1],
    ["0 / 0 5%", 32, 24, 1],
    ["0 5px / 0", 32, 24, 1]
]) {
    test(`a ${width} × ${height} crop with radius ${borderRadius} ${masks ? "applies" : "skips"} the mask`, t => {
        const canvas = createCanvas(1, 1);
        const context = canvas.getContext("2d");
        const drawImage = t.mock.method(context, "drawImage");
        const beginPath = t.mock.method(context, "beginPath");
        const curve = t.mock.method(context, "bezierCurveTo");
        const fill = t.mock.method(context, "fill");
        const image = createCanvas(64, 48);
        image.ownerDocument = { createElement: () => canvas };
        const source = { naturalWidth: 64, naturalHeight: 48 };
        const crop = { x: 0, y: 0, width, height };

        drawCrop({ image, options: { borderRadius } }, source, source, crop, width);

        assert.equal(drawImage.mock.callCount(), 1);
        assert.equal(beginPath.mock.callCount(), masks);
        assert.equal(curve.mock.callCount(), 4 * masks);
        assert.equal(fill.mock.callCount(), masks);
    });
}

for (const [borderRadius, cropBoxHeight, outputHeight, cornerAlpha = 0] of [
    ["0px", 32, 64, 255],
    ["0 0 0 0 / 0% 0%", 32, 64, 255],
    ["50%", 32, 64],
    [12, 24.25, 48],
    ["5px 12%", 24.25, 48],
    ["12px 0 20%", 24.25, 48],
    ["12px invalid 20% 0", 24.25, 48],
    ["160% 0 0 0", 24.25, 48],
    ["40px 10% 20px / 55% 10px 25% 5px", 24.25, 48]
]) {
    test(`exports a PNG with radius ${borderRadius} using only the output canvas`, async t => {
        const source = createCanvas(4096, 2048);
        const context = source.getContext("2d");
        context.fillStyle = "#ff0000";
        context.fillRect(123, 321, 32, 64);
        context.fillStyle = "rgba(0, 255, 0, 0.5)";
        context.fillRect(155, 321, 32, 64);
        context.clearRect(150, 342, 10, 5);

        const { window, element, export$, results, cropper } = mountExport(t, {
            props: { borderRadius },
            imageData: { width: 2048, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
            canvasData: { naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
            cropBoxData: { left: 61.75, top: 160.75, width: 32, height: cropBoxHeight }
        });
        const allocations = trackExportCanvases(t, window, element, () => source);

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.deepEqual(
            allocations.map(canvas => [canvas.width, canvas.height]),
            [[64, outputHeight]]
        );
        assert.equal(results.length, 1);
        assert.equal(results[0].ok, true);
        const { blob } = results[0];
        assert.equal(blob.type, "image/png");
        const pixels = await decodePixels(blob, 64, outputHeight);
        const reference = cropper.getCroppedCanvas();
        const expected = await decodePixels(reference.toBuffer("image/png"), 64, outputHeight);
        assert.deepEqual(pixels, expected);
        assert.equal(pixels[3], cornerAlpha);
        assert.equal(pixels[(25 * 64 + 30) * 4 + 3], 0);
        const translucentPixel = (20 * 64 + 40) * 4;
        assert.deepEqual(
            pixels.subarray(translucentPixel, translucentPixel + 4),
            new Uint8ClampedArray([0, 255, 0, 128])
        );
    });
}

test("rounds only the bottom-right corner of an exported PNG when the other radii are zero", async t => {
    const source = createCanvas(64, 48);
    source.getContext("2d").fillRect(0, 0, 64, 48);
    const { window, element, export$, results } = mountExport(t, {
        props: { borderRadius: "0 0 12px 0" },
        imageData: { width: 64, naturalWidth: 64, naturalHeight: 48, aspectRatio: 4 / 3 },
        canvasData: { naturalWidth: 64, naturalHeight: 48, aspectRatio: 4 / 3 },
        cropBoxData: { left: 0, top: 0, width: 64, height: 48 }
    });
    const allocations = trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(allocations.length, 1);
    assert.equal(results[0].ok, true);
    const pixels = await decodePixels(results[0].blob, 64, 48);
    const alpha = (x, y) => pixels[(y * 64 + x) * 4 + 3];
    assert.equal(alpha(0, 0), 255);
    assert.equal(alpha(63, 0), 255);
    assert.equal(alpha(0, 47), 255);
    assert.equal(alpha(63, 47), 0);
});

test("exports a 64 × 64 crop of a 4096 × 2048 image rotated 90° using only the output canvas", async t => {
    const source = createCanvas(4096, 2048);
    source.getContext("2d").fillRect(3000, 1848, 64, 64);
    const { window, element, export$, results } = mountExport(t, {
        imageData: { width: 4096, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2, rotate: 90 },
        canvasData: { naturalWidth: 2048, naturalHeight: 4096, aspectRatio: 0.5 },
        cropBoxData: { left: 136, top: 3000, width: 64, height: 64 }
    });
    const allocations = trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(
        allocations.map(canvas => [canvas.width, canvas.height]),
        [[64, 64]]
    );
    assert.equal(results[0].ok, true);
    const pixels = await decodePixels(results[0].blob, 64, 64);
    assert.deepEqual(Buffer.from(pixels), Buffer.alloc(64 * 64 * 4, Buffer.from([0, 0, 0, 255])));
});

for (const [rotate, scaleX, borderRadius, left = 3.75, top = 7.25] of [
    [0, 1, 0, -14, 7.25],
    [0, 1, 0, -13.5, 7.25],
    [0, 1, 0, 32, 7.25],
    [0, 1, 0, 33, 7.25],
    [0, 1, 0, 3.75, -9],
    [0, 1, 0, 3.75, -8.75],
    [0, 1, 0, 3.75, 24],
    [0, 1, 0, 3.75, 25],
    [90, -1, "50%", 24, 7.25],
    [0, 1, 0, -3.75, 7.25],
    [0, 1, 0, 22.75, 7.25],
    [0, 1, 0, 31.75, 7.25],
    [0, 1, 0, 3.75, -2.25],
    [0, 1, 0, 3.75, 18.25],
    [0, 1, "50%", -3.75, -2.25],
    [90, -1, "5px 0 2px 0", -3.75, -2.25],
    [90, 1, 0],
    [180, 1, 0],
    [270, 1, 0],
    [-90, -1, "5px 0 2px 0"]
]) {
    test(`exports a ${rotate}° PNG crop at (${left}, ${top}) matching Cropper.js with one canvas`, async t => {
        const source = createCanvas(32, 24);
        const context = source.getContext("2d");
        const pixels = context.createImageData(32, 24);
        pixels.data.set(pixels.data.map((_, i) => (i % 4 === 3 ? 255 : i % 251)));
        context.putImageData(pixels, 0, 0);

        const [naturalWidth, naturalHeight] = rotate % 180 === 0 ? [32, 24] : [24, 32];
        const { window, element, export$, results, cropper } = mountExport(t, {
            props: { borderRadius, viewMode: 0 },
            imageData: { width: 32, naturalWidth: 32, naturalHeight: 24, aspectRatio: 4 / 3, rotate, scaleX },
            canvasData: { naturalWidth, naturalHeight, aspectRatio: naturalWidth / naturalHeight },
            cropBoxData: { left, top, width: 13.5, height: 8.75 }
        });
        const allocations = trackExportCanvases(t, window, element, () => source);

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.deepEqual(
            allocations.map(canvas => [canvas.width, canvas.height]),
            [[13, 8]]
        );
        assert.equal(results[0].ok, true);
        const actual = await decodePixels(results[0].blob, 13, 8);
        const expected = await decodePixels(cropper.getCroppedCanvas().toBuffer("image/png"), 13, 8);
        assert.deepEqual(actual, expected);
    });
}

test("exports the selected pixels from a rotated PNG crop", async t => {
    const source = createCanvas(8, 6);
    const context = source.getContext("2d");
    context.fillStyle = "#ff0000";
    context.fillRect(0, 0, 4, 6);
    context.fillStyle = "#00ff00";
    context.fillRect(4, 0, 4, 6);
    context.fillStyle = "#0000ff";
    context.fillRect(4, 3, 1, 1);

    const { window, element, export$, results } = mountExport(t, {
        imageData: { width: 8, naturalWidth: 8, naturalHeight: 6, aspectRatio: 4 / 3, rotate: 90 },
        canvasData: { naturalWidth: 6, naturalHeight: 8, aspectRatio: 3 / 4 },
        cropBoxData: { left: 1, top: 2, width: 3, height: 4 }
    });
    trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    const pixels = await decodePixels(blob, 3, 4);
    const red = Buffer.alloc(24, Buffer.from([255, 0, 0, 255]));
    const green = Buffer.alloc(24, Buffer.from([0, 255, 0, 255]));
    green.set([0, 0, 255, 255], 4);
    assert.deepEqual(Buffer.from(pixels), Buffer.concat([red, green]));
});

test("exports the selected pixels from a horizontally flipped PNG crop", async t => {
    const source = createCanvas(8, 6);
    const context = source.getContext("2d");
    context.fillStyle = "#ff0000";
    context.fillRect(4, 1, 2, 3);
    context.fillStyle = "#00ff00";
    context.fillRect(6, 1, 1, 3);

    const { window, element, export$, results } = mountExport(t, {
        imageData: { width: 8, naturalWidth: 8, naturalHeight: 6, aspectRatio: 4 / 3, scaleX: -1 },
        canvasData: { naturalWidth: 8, naturalHeight: 6, aspectRatio: 4 / 3 },
        cropBoxData: { left: 1, top: 1, width: 3, height: 3 }
    });
    trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    const pixels = await decodePixels(blob, 3, 3);
    const expectedRow = Buffer.from([0, 255, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
    assert.deepEqual(Buffer.from(pixels), Buffer.alloc(3 * expectedRow.length, expectedRow));
});

for (const [scaleX, scaleY, height, borderRadius] of [
    [-1, 1, 64, 0],
    [1, -1, 48, 0],
    [-1, -1, 48, "15px 0 5px 10px"]
]) {
    test(`exports a flipped PNG (${scaleX}, ${scaleY}) matching Cropper.js with one canvas`, async t => {
        const source = createCanvas(4096, 2048);
        const context = source.getContext("2d");
        context.fillStyle = "#ff0000";
        context.fillRect(123, 321, 64, height);
        context.fillStyle = "#00ff00";
        context.fillRect(129, 332, 17, 9);

        const { window, element, export$, results, cropper } = mountExport(t, {
            props: { borderRadius },
            imageData: { width: 4096, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2, scaleX, scaleY },
            canvasData: { naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
            cropBoxData: {
                left: scaleX === -1 ? 3909.5 : 123.5,
                top: scaleY === -1 ? 1679.5 : 321.5,
                width: 64.5,
                height: height + 0.5
            }
        });
        const allocations = trackExportCanvases(t, window, element, () => source);

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.deepEqual(
            allocations.map(canvas => [canvas.width, canvas.height]),
            [[64, height]]
        );
        assert.equal(results[0].ok, true);
        const pixels = await decodePixels(results[0].blob, 64, height);
        const reference = cropper.getCroppedCanvas();
        const expected = await decodePixels(reference.toBuffer("image/png"), 64, height);
        assert.deepEqual(pixels, expected);
    });
}

for (const [width, height] of [
    [0.5, 32],
    [32, 0.5]
]) {
    test(`skips canvas allocation for a ${width} by ${height} crop on an odd-sized image`, async t => {
        const { window, export$, results } = mountExport(t, {
            imageData: { width: 8190, naturalWidth: 4095, naturalHeight: 2048, aspectRatio: 4095 / 2048 },
            canvasData: { naturalWidth: 4095, naturalHeight: 2048, aspectRatio: 4095 / 2048 },
            cropBoxData: { left: 0, top: 0, width: width * 2, height: height * 2 }
        });
        const createElement = t.mock.method(window.document, "createElement");

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.deepEqual(results, [{ ok: false, reason: "encoding-failed" }]);
        assert.equal(
            createElement.mock.calls.some(call => call.arguments[0] === "canvas"),
            false
        );
    });
}

test("exports an odd-sized image crop that Cropper.js normalizes to one pixel", async t => {
    const { window, element, export$, results } = mountExport(t, {
        imageData: { width: 65, naturalWidth: 65, naturalHeight: 64, aspectRatio: 65 / 64 },
        canvasData: { naturalWidth: 65, naturalHeight: 64, aspectRatio: 65 / 64 },
        cropBoxData: { left: 0, top: 0, width: 0.9999999999999, height: 1 }
    });
    trackExportCanvases(t, window, element, () => createCanvas(65, 64));

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(results[0].ok, true);
    await decodePixels(results[0].blob, 1, 1);
});

test("releases slots immediately when a direct crop cannot get a canvas context", async t => {
    const { window, export$, results, cropper } = mountExport(t, {
        imageData: { width: 160, naturalWidth: 320, naturalHeight: 240, aspectRatio: 4 / 3 },
        canvasData: { naturalWidth: 320, naturalHeight: 240, aspectRatio: 4 / 3 },
        cropBoxData: { left: 10, top: 20, width: 50, height: 30 }
    });
    const fallback = t.mock.method(cropper, "getCroppedCanvas");
    const prototype = window.HTMLCanvasElement.prototype;
    const getContext = t.mock.method(prototype, "getContext", () => ({ drawImage() {} }));
    const failCapture = () => {
        throw new Error("Canvas capture failed");
    };
    getContext.mock.mockImplementationOnce(failCapture, 0);
    getContext.mock.mockImplementationOnce(() => null, 1);
    const blob = new Blob(["crop"], { type: "image/png" });
    t.mock.method(prototype, "toBlob", callback => callback(blob));

    Array.from({ length: 3 }, () => export$.shamefullySendNext(null));
    await setImmediate();

    assert.equal(fallback.mock.callCount(), 0);
    assert.deepEqual(results, [
        { ok: false, reason: "encoding-failed" },
        { ok: false, reason: "encoding-failed" },
        { ok: true, blob }
    ]);
});

test("keeps the rounded mask when a crop partially overlaps the right edge", async t => {
    const source = createCanvas(64, 32);
    source.getContext("2d").fillRect(0, 0, 64, 32);
    const { window, element, export$, results } = mountExport(t, {
        props: { viewMode: 0, borderRadius: "50%" },
        imageData: { width: 64, naturalWidth: 64, naturalHeight: 32, aspectRatio: 2 },
        canvasData: { naturalWidth: 64, naturalHeight: 32, aspectRatio: 2 },
        cropBoxData: { left: 48, top: 0, width: 32, height: 32 }
    });
    trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    const pixels = await decodePixels(results[0].blob, 32, 32);
    const alpha = (x, y) => pixels[(y * 32 + x) * 4 + 3];
    assert.equal(alpha(0, 0), 0);
    assert.equal(alpha(15, 16), 255);
    assert.equal(alpha(16, 16), 0);
});

test("a rounded crop touching the right edge from outside only draws for origin checks", async t => {
    const { window, element, export$, results } = mountExport(t, {
        props: { viewMode: 0, borderRadius: "50%" },
        imageData: { width: 4096, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        canvasData: { naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        cropBoxData: { left: 4096, top: 0, width: 4096, height: 2048 }
    });
    const context = { drawImage: t.mock.fn(), beginPath: t.mock.fn(), fill: t.mock.fn() };
    const prototype = window.HTMLCanvasElement.prototype;
    t.mock.method(prototype, "getContext", () => context);
    t.mock.method(prototype, "toBlob", callback => callback(new Blob()));

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(context.drawImage.mock.callCount(), 1);
    assert.deepEqual(context.drawImage.mock.calls[0].arguments, [element, 0, 0, 0, 0]);
    assert.equal(context.beginPath.mock.callCount(), 0);
    assert.equal(context.fill.mock.callCount(), 0);
    assert.equal(results[0].ok, true);
});

test("exports a transparent PNG fully left of a large image with only the output canvas", async t => {
    const { window, element, export$, results } = mountExport(t, {
        props: { viewMode: 0, borderRadius: "50%" },
        imageData: { width: 4096, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        canvasData: { naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2 },
        cropBoxData: { left: -65, top: 0, width: 64, height: 64 }
    });
    const source = createCanvas(4096, 2048);
    source.getContext("2d").fillRect(0, 0, 4096, 2048);
    const allocations = trackExportCanvases(t, window, element, () => source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(
        allocations.map(canvas => [canvas.width, canvas.height]),
        [[64, 64]]
    );
    assert.equal(results[0].ok, true);
    const pixels = await decodePixels(results[0].blob, 64, 64);
    assert.deepEqual(pixels, new Uint8ClampedArray(64 * 64 * 4));
});

for (const [edge, naturalWidth, naturalHeight, left, top, borderRadius] of [
    ["right", 4095, 2048, 4094.5, 100, 0],
    ["bottom", 2048, 4095, 100, 4094.5, "50%"]
]) {
    test(`exports a transparent PNG with one canvas for a half-pixel overlap at the ${edge} edge`, async t => {
        const dimensions = { naturalWidth, naturalHeight, aspectRatio: naturalWidth / naturalHeight };
        const { window, element, export$, results } = mountExport(t, {
            props: { viewMode: 0, borderRadius },
            imageData: { width: naturalWidth, ...dimensions },
            canvasData: dimensions,
            cropBoxData: { left, top, width: 64, height: 64 }
        });
        const source = createCanvas(naturalWidth, naturalHeight);
        source.getContext("2d").fillRect(0, 0, naturalWidth, naturalHeight);
        const resolveSource = t.mock.fn(() => source);
        const allocations = trackExportCanvases(t, window, element, resolveSource);

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.deepEqual(
            allocations.map(canvas => [canvas.width, canvas.height]),
            [[64, 64]]
        );
        assert.equal(resolveSource.mock.callCount(), 1);
        assert.equal(results[0].ok, true);
        const pixels = await decodePixels(results[0].blob, 64, 64);
        assert.deepEqual(pixels, new Uint8ClampedArray(64 * 64 * 4));
    });
}

for (const [edge, left, top, borderRadius] of [
    ["right", 30.0000000000001, 0, 0],
    ["bottom", 0, 30, "50%"]
]) {
    test(`matches Cropper.js when the ${edge} overlap normalizes to one pixel`, async t => {
        const dimensions = { naturalWidth: 31, naturalHeight: 31, aspectRatio: 1 };
        const { window, element, export$, results, cropper } = mountExport(t, {
            props: { viewMode: 0, borderRadius },
            imageData: { width: 31, ...dimensions },
            canvasData: dimensions,
            cropBoxData: { left, top, width: 16, height: 16 }
        });
        const source = createCanvas(31, 31);
        source.getContext("2d").fillRect(0, 0, 31, 31);
        trackExportCanvases(t, window, element, () => source);

        export$.shamefullySendNext(null);
        await setImmediate();

        const pixels = await decodePixels(results[0].blob, 16, 16);
        const expected = await decodePixels(cropper.getCroppedCanvas().toBuffer("image/png"), 16, 16);
        assert.ok(expected.some(value => value > 0));
        assert.deepEqual(pixels, expected);
    });
}

for (const [left, width, height] of [
    [31.5, 16, 16],
    [32, 16, 16],
    [32, 16, 8],
    [-8, 8, 16]
]) {
    test(`matches Cropper.js for ${width} × ${height} crops at x = ${left} when source width rounds up`, async t => {
        const naturalWidth = 31.9999999999999;
        const { window, element, export$, results, cropper } = mountExport(t, {
            props: { viewMode: 0 },
            imageData: { width: 32, naturalWidth: 32, naturalHeight: 32, aspectRatio: 1, scaleX: naturalWidth / 32 },
            canvasData: { naturalWidth, naturalHeight: 32, aspectRatio: naturalWidth / 32 },
            cropBoxData: { left, top: 0, width, height }
        });
        const source = createCanvas(32, 32);
        source.getContext("2d").fillRect(0, 0, 32, 32);
        const allocations = trackExportCanvases(t, window, element, () => source);

        export$.shamefullySendNext(null);
        await setImmediate();

        if (left >= naturalWidth || left <= -width) assert.equal(allocations.length, 1);
        const reference = cropper.getCroppedCanvas();
        const pixels = await decodePixels(results[0].blob, reference.width, reference.height);
        const expected = await decodePixels(reference.toBuffer("image/png"), reference.width, reference.height);
        assert.ok(expected.every(value => value === 0));
        assert.deepEqual(pixels, expected);
    });
}

for (const [label, imageChanges] of [
    ["arbitrarily rotated", { rotate: 45 }],
    ["inconsistent rotated dimensions", { rotate: 90 }],
    ["horizontally stretched", { scaleX: -2 }],
    ["vertically compressed", { scaleY: 0.5 }],
    ["odd-sized source", { naturalHeight: 241 }]
]) {
    test(`uses Cropper.js for ${label} crops`, async t => {
        const { window, export$, results, cropper } = mountExport(t, {
            imageData: { width: 160, naturalWidth: 320, naturalHeight: 240, aspectRatio: 4 / 3, ...imageChanges },
            canvasData: { naturalWidth: 320, naturalHeight: imageChanges.naturalHeight ?? 240, aspectRatio: 4 / 3 },
            cropBoxData: { left: 10, top: 20, width: 50, height: 30 }
        });
        const fallback = t.mock.method(cropper, "getCroppedCanvas");
        const blob = new Blob(["crop"], { type: "image/png" });
        const noop = () => {};
        const prototype = window.HTMLCanvasElement.prototype;
        t.mock.method(prototype, "getContext", () => ({
            fillRect: noop,
            save: noop,
            translate: noop,
            rotate: noop,
            scale: noop,
            drawImage: noop,
            restore: noop
        }));
        t.mock.method(prototype, "toBlob", function (callback, type) {
            assert.deepEqual([this.width, this.height, type], [100, 60, "image/png"]);
            callback(blob);
        });

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.equal(fallback.mock.callCount(), 1);
        assert.deepEqual(results, [{ ok: true, blob }]);
    });
}

function mountExport(t, { props = null, imageData, canvasData, cropBoxData }) {
    const { window } = new JSDOM("<img>", { pretendToBeVisual: true });
    const { document } = window;
    installDOMGlobals(t, window);

    const { CropperComponent } = require("..");
    const element = document.querySelector("img");
    const export$ = Stream.never();
    const sinks = CropperComponent({
        DOM: {},
        image$: Stream.never(),
        props$: Stream.of(props),
        export$
    });
    let cropper;
    sinks.cropper$.addListener({
        next(instance) {
            cropper = Object.assign(instance, {
                ready: true,
                sized: true,
                cropped: true,
                image: element,
                imageData,
                canvasData: { left: 0, top: 0, ...canvasData },
                cropBoxData
            });
        }
    });
    mountImage(sinks, element);
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });
    return { window, element, export$, results, cropper };
}
