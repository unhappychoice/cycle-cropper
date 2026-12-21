const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mountImage } = require("./image-lifecycle.cjs");
const { setImmediate } = require("node:timers/promises");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { JSDOM } = require("jsdom");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { default: Stream } = require("xstream");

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
    const allocations = [];
    const createElement = window.document.createElement.bind(window.document);
    t.mock.method(window.document, "createElement", (tag, ...args) => {
        const node = createElement(tag, ...args);
        if (tag === "canvas") allocations.push(node);
        return node;
    });
    const canvases = new WeakMap();
    const prototype = window.HTMLCanvasElement.prototype;
    t.mock.method(prototype, "getContext", function () {
        const output = createCanvas(this.width, this.height);
        canvases.set(this, output);
        return {
            drawImage(image, ...rectangle) {
                assert.equal(image, element);
                output.getContext("2d").drawImage(source, ...rectangle);
            }
        };
    });
    t.mock.method(prototype, "toBlob", function (callback, type) {
        assert.equal(type, "image/png");
        callback(new Blob([canvases.get(this).toBuffer(type)], { type }));
    });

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
    const png = await loadImage(Buffer.from(await blob.arrayBuffer()));
    assert.deepEqual([png.width, png.height], [64, 64]);
    const decoded = createCanvas(png.width, png.height).getContext("2d");
    decoded.drawImage(png, 0, 0);
    const { data } = decoded.getImageData(0, 0, png.width, png.height);
    const expected = Buffer.concat([
        Buffer.alloc(128, Buffer.from([255, 0, 0, 255])),
        Buffer.alloc(128, Buffer.from([0, 255, 0, 255]))
    ]);
    assert.deepEqual(Buffer.from(data), Buffer.alloc(64 * expected.length, expected));
});

for (const [borderRadius, cropBoxHeight, outputHeight] of [
    ["50%", 32, 64],
    [12, 24.25, 48],
    ["5px 12%", 24.25, 48],
    ["12px 0 20%", 24.25, 48],
    ["12px invalid 20% 0", 24.25, 48],
    ["160% 0 0 0", 24.25, 48],
    ["40px 10% 20px / 55% 10px 25% 5px", 24.25, 48]
]) {
    test(`exports a rounded PNG with radius ${borderRadius} using only the output canvas`, async t => {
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
        const allocations = trackExportCanvases(t, window, element, source);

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
        const pixels = await decodePixels(Buffer.from(await blob.arrayBuffer()), 64, outputHeight);
        const reference = cropper.getCroppedCanvas();
        const expected = await decodePixels(reference.toBuffer("image/png"), 64, outputHeight);
        assert.deepEqual(pixels, expected);
        assert.equal(pixels[3], 0);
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
    const allocations = trackExportCanvases(t, window, element, source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(allocations.length, 1);
    assert.equal(results[0].ok, true);
    const pixels = await decodePixels(Buffer.from(await results[0].blob.arrayBuffer()), 64, 48);
    const alpha = (x, y) => pixels[(y * 64 + x) * 4 + 3];
    assert.equal(alpha(0, 0), 255);
    assert.equal(alpha(63, 0), 255);
    assert.equal(alpha(0, 47), 255);
    assert.equal(alpha(63, 47), 0);
});

function trackExportCanvases(t, window, element, source) {
    const allocations = [];
    const createElement = window.document.createElement.bind(window.document);
    t.mock.method(window.document, "createElement", (tag, ...args) => {
        if (tag !== "canvas") return createElement(tag, ...args);
        const canvas = createCanvas(300, 150);
        allocations.push(canvas);
        const context = canvas.getContext("2d");
        const drawImage = context.drawImage.bind(context);
        context.drawImage = (image, ...rectangle) => drawImage(image === element ? source : image, ...rectangle);
        canvas.toBlob = (callback, type) => callback(new Blob([canvas.toBuffer(type)], { type }));
        return canvas;
    });
    return allocations;
}

async function decodePixels(buffer, width, height) {
    const png = await loadImage(buffer);
    assert.deepEqual([png.width, png.height], [width, height]);
    const decoded = createCanvas(width, height).getContext("2d");
    decoded.drawImage(png, 0, 0);
    return decoded.getImageData(0, 0, width, height).data;
}

test("exports a 64 × 64 crop of a 4096 × 2048 image rotated 90° using only the output canvas", async t => {
    const source = createCanvas(4096, 2048);
    source.getContext("2d").fillRect(3000, 1848, 64, 64);
    const { window, element, export$, results } = mountExport(t, {
        imageData: { width: 4096, naturalWidth: 4096, naturalHeight: 2048, aspectRatio: 2, rotate: 90 },
        canvasData: { naturalWidth: 2048, naturalHeight: 4096, aspectRatio: 0.5 },
        cropBoxData: { left: 136, top: 3000, width: 64, height: 64 }
    });
    const allocations = trackExportCanvases(t, window, element, source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(
        allocations.map(canvas => [canvas.width, canvas.height]),
        [[64, 64]]
    );
    assert.equal(results[0].ok, true);
    const pixels = await decodePixels(Buffer.from(await results[0].blob.arrayBuffer()), 64, 64);
    assert.deepEqual(Buffer.from(pixels), Buffer.alloc(64 * 64 * 4, Buffer.from([0, 0, 0, 255])));
});

for (const [rotate, scaleX, borderRadius] of [
    [90, 1, 0],
    [180, 1, 0],
    [270, 1, 0],
    [-90, -1, "5px 0 2px 0"]
]) {
    test(`exports a ${rotate}° PNG crop matching Cropper.js with one canvas`, async t => {
        const source = createCanvas(32, 24);
        const context = source.getContext("2d");
        const pixels = context.createImageData(32, 24);
        pixels.data.set(pixels.data.map((_, i) => (i % 4 === 3 ? 255 : i % 251)));
        context.putImageData(pixels, 0, 0);

        const [naturalWidth, naturalHeight] = rotate === 180 ? [32, 24] : [24, 32];
        const { window, element, export$, results, cropper } = mountExport(t, {
            props: { borderRadius },
            imageData: { width: 32, naturalWidth: 32, naturalHeight: 24, aspectRatio: 4 / 3, rotate, scaleX },
            canvasData: { naturalWidth, naturalHeight, aspectRatio: naturalWidth / naturalHeight },
            cropBoxData: { left: 3.75, top: 7.25, width: 13.5, height: 8.75 }
        });
        const allocations = trackExportCanvases(t, window, element, source);

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.deepEqual(
            allocations.map(canvas => [canvas.width, canvas.height]),
            [[13, 8]]
        );
        assert.equal(results[0].ok, true);
        const actual = await decodePixels(Buffer.from(await results[0].blob.arrayBuffer()), 13, 8);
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
    trackExportCanvases(t, window, element, source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    const pixels = await decodePixels(Buffer.from(await blob.arrayBuffer()), 3, 4);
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
    trackExportCanvases(t, window, element, source);

    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    const pixels = await decodePixels(Buffer.from(await blob.arrayBuffer()), 3, 3);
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
        const allocations = trackExportCanvases(t, window, element, source);

        export$.shamefullySendNext(null);
        await setImmediate();

        assert.deepEqual(
            allocations.map(canvas => [canvas.width, canvas.height]),
            [[64, height]]
        );
        assert.equal(results[0].ok, true);
        const pixels = await decodePixels(Buffer.from(await results[0].blob.arrayBuffer()), 64, height);
        const reference = cropper.getCroppedCanvas();
        const expected = await decodePixels(reference.toBuffer("image/png"), 64, height);
        assert.deepEqual(pixels, expected);
    });
}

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

for (const [label, imageChanges, boxChanges] of [
    ["arbitrarily rotated", { rotate: 45 }, {}],
    ["inconsistent rotated dimensions", { rotate: 90 }, {}],
    ["horizontally stretched", { scaleX: -2 }, {}],
    ["vertically compressed", { scaleY: 0.5 }, {}],
    ["out-of-bounds", {}, { left: -10 }],
    ["odd-sized source", { naturalHeight: 241 }, {}]
]) {
    test(`uses Cropper.js for ${label} crops`, async t => {
        const { window, export$, results, cropper } = mountExport(t, {
            imageData: { width: 160, naturalWidth: 320, naturalHeight: 240, aspectRatio: 4 / 3, ...imageChanges },
            canvasData: { naturalWidth: 320, naturalHeight: imageChanges.naturalHeight ?? 240, aspectRatio: 4 / 3 },
            cropBoxData: { left: 10, top: 20, width: 50, height: 30, ...boxChanges }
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
