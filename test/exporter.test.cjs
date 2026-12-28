const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createExporter } = require("../dist/exporter");

test("exporters track pending PNGs independently and release each slot only once", async () => {
    const callbacks = [];
    const cropper = makeCropper(callback => callbacks.push(callback));
    const exportCrop = createExporter();
    const otherExport = createExporter();
    const first = resultOf(exportCrop(cropper));
    const second = resultOf(exportCrop(cropper));
    const other = resultOf(otherExport(cropper));
    assert.equal(callbacks.length, 3);

    const blob = new Blob([], { type: "image/png" });
    callbacks[0](blob);
    callbacks[0](null);
    const retry = resultOf(exportCrop(cropper));
    assert.deepEqual(await resultOf(exportCrop(cropper)), { ok: false, reason: "busy" });

    callbacks[1](null);
    callbacks[2](blob);
    callbacks[3](blob);
    assert.deepEqual(await first, { ok: true, blob });
    assert.deepEqual(await second, { ok: false, reason: "encoding-failed" });
    assert.deepEqual(await other, { ok: true, blob });
    assert.deepEqual(await retry, { ok: true, blob });
});

test("rejects oversized crops before requesting a fallback canvas", async t => {
    const cropper = makeCropper();
    cropper.getData = () => ({ width: 4096, height: 2048.1 });
    const render = t.mock.method(cropper, "getCroppedCanvas");
    const exportCrop = createExporter();

    assert.deepEqual(await resultOf(exportCrop(cropper)), { ok: false, reason: "pixel-budget-exceeded" });
    assert.equal(render.mock.callCount(), 0);
});

test("releases slots immediately when normalized output rounds to zero pixels", async t => {
    const cropper = makeCropper();
    cropper.getCanvasData = () => ({ naturalWidth: 31.9999999999999, naturalHeight: 32 });
    cropper.getData = () => ({ x: 0, y: 0, width: 1, height: 64 });
    const createElement = t.mock.fn();
    cropper.image = { ownerDocument: { createElement } };
    const render = t.mock.method(cropper, "getCroppedCanvas");
    const exportCrop = createExporter();

    const results = await Promise.all(Array.from({ length: 3 }, () => resultOf(exportCrop(cropper))));
    assert.deepEqual(results, Array(3).fill({ ok: false, reason: "encoding-failed" }));
    assert.equal(createElement.mock.callCount(), 0);
    assert.equal(render.mock.callCount(), 0);
});

test("rejects oversized normalized output before allocating a canvas", async t => {
    const cropper = makeCropper();
    // A source height that truncates to zero makes Cropper.js derive output height from width alone.
    cropper.getCanvasData = () => ({ naturalWidth: 31.9999999999999, naturalHeight: 0.5 });
    cropper.getData = () => ({ x: 32, y: 0, width: 1, height: 8193 });
    const createElement = t.mock.fn();
    cropper.image = { ownerDocument: { createElement } };
    const render = t.mock.method(cropper, "getCroppedCanvas");

    assert.deepEqual(await resultOf(createExporter()(cropper)), { ok: false, reason: "pixel-budget-exceeded" });
    assert.equal(createElement.mock.callCount(), 0);
    assert.equal(render.mock.callCount(), 0);
});

function makeCropper(toBlob) {
    return {
        getCanvasData: () => ({ naturalWidth: 64, naturalHeight: 64 }),
        getImageData: () => ({ naturalWidth: 64, naturalHeight: 64 }),
        getCropBoxData: () => ({ width: 32, height: 32 }),
        getData: () => ({ width: 32, height: 32 }),
        getCroppedCanvas: () => ({ toBlob })
    };
}

function resultOf(stream) {
    return new Promise((next, error) => stream.addListener({ next, error }));
}
