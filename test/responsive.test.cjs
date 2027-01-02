const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const { setImmediate } = require("node:timers/promises");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { default: Stream } = require("xstream");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { trackExportCanvases, decodePixels } = require("./export-canvas.cjs");
const { mountImage, finishLoading } = require("./image-lifecycle.cjs");

function mountCropper(t, size, options) {
    const { window } = new JSDOM('<div><img src="/image.png"></div><div class="preview"></div>', {
        pretendToBeVisual: true
    });
    const { document } = window;
    let sinks;
    t.after(() => sinks?.dispose());
    installDOMGlobals(t, window, "CustomEvent");

    const { CropperComponent } = require("..");
    const element = document.querySelector("img");
    Object.defineProperties(element.parentNode, {
        offsetWidth: { configurable: true, get: () => size.width },
        offsetHeight: { configurable: true, get: () => size.height }
    });

    const preview = document.querySelector(".preview");
    Object.defineProperties(preview, { offsetWidth: { value: 160 }, offsetHeight: { value: 120 } });
    const aspectRatio$ = Stream.never();
    const export$ = Stream.never();
    sinks = CropperComponent({
        DOM: {},
        aspectRatio$,
        image$: Stream.of("/image.png"),
        props$: Stream.of({ responsive: true, restore: true, checkOrientation: false, ...options }),
        export$
    });
    let cropper;
    sinks.cropper$.addListener({ next: value => (cropper = value) });
    mountImage(sinks, element);
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
    return {
        window,
        cropper,
        sinks,
        aspectRatio$,
        preview,
        export$,
        resize: () => window.dispatchEvent(new window.Event("resize"))
    };
}

for (const angle of [0, 30]) {
    test(`preserves a scaled crop and PNG dimensions after resizing at ${angle} degrees`, async t => {
        const size = { width: 320, height: 240 };
        const { cropper, window, sinks, resize } = mountCropper(t, size, { aspectRatio: 1 });
        cropper.scale(2).rotate(angle);
        const source = createCanvas(320, 240);
        trackExportCanvases(t, window, cropper.image, () => source);

        const snapshot = async () => {
            const { naturalWidth, naturalHeight } = cropper.getCanvasData();
            const png = await loadImage(cropper.getCroppedCanvas().toBuffer("image/png"));
            return { naturalWidth, naturalHeight, crop: cropper.getData(), png: [png.width, png.height] };
        };
        const before = await snapshot();
        assert.deepEqual(before.png, [192, 192]);
        const crops = [];
        sinks.crop$.addListener({ next: ({ detail }) => crops.push(detail) });
        size.width *= 2;
        size.height *= 2;
        resize();
        assert.deepEqual(crops, [before.crop]);
        assert.deepEqual(await snapshot(), before);
    });
}

function exportFirstCrop(sinks, export$) {
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });
    const crops = [];
    sinks.crop$.addListener({
        next: ({ detail }) => {
            crops.push(detail);
            if (crops.length === 1) export$.shamefullySendNext(null);
        }
    });

    return { crops, results };
}

async function exportedPNG(results) {
    await setImmediate();
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    return blob;
}

test("exports the restored selection from the first crop after a proportional resize", async t => {
    const size = { width: 320, height: 240 };
    const { window, cropper, sinks, export$, resize } = mountCropper(t, size, { autoCropArea: 0.8 });
    cropper.setCropBoxData({ left: 40, top: 60, width: 80, height: 80 });
    const selection = cropper.getData();
    const source = createCanvas(320, 240);
    source.getContext("2d").fillRect(40, 60, 80, 80);
    trackExportCanvases(t, window, cropper.image, () => source);
    const { crops, results } = exportFirstCrop(sinks, export$);

    Object.assign(size, { width: 640, height: 480 });
    resize();
    assert.deepEqual(crops, [selection]);
    const blob = await exportedPNG(results);
    assert.deepEqual(await decodePixels(blob, 80, 80), source.getContext("2d").getImageData(40, 60, 80, 80).data);
});

test("continues a dragStart face drag from the restored box and exports the moved selection", async t => {
    const size = { width: 320, height: 240 };
    const { window, cropper, sinks, export$, resize } = mountCropper(t, size, {
        autoCropArea: 0.8,
        cropBoxMoveMode: "dragStart"
    });
    const pointer = (target, type, clientX, clientY) =>
        target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, clientX, clientY, pointerId: 1 }));
    pointer(cropper.face, "pointerdown", 100, 100);
    pointer(window.document, "pointermove", 105, 104);
    Object.assign(size, { width: 640, height: 480 });
    resize();
    const restored = cropper.getCropBoxData();
    assert.deepEqual(restored, { left: 74, top: 56, width: 512, height: 384 });

    pointer(window.document, "pointermove", 111, 112);
    const moved = { ...restored, left: restored.left + 6, top: restored.top + 8 };
    assert.deepEqual(cropper.getCropBoxData(), moved);
    pointer(window.document, "pointerup", 111, 112);
    assert.deepEqual(cropper.getCropBoxData(), moved);

    const source = createCanvas(320, 240);
    const context = source.getContext("2d");
    context.fillRect(40, 32, 256, 192);
    trackExportCanvases(t, window, cropper.image, () => source);
    const result = new Promise(next => sinks.exportResult$.take(1).addListener({ next }));
    export$.shamefullySendNext(null);
    const { blob } = await result;
    assert.deepEqual(await decodePixels(blob, 256, 192), context.getImageData(40, 32, 256, 192).data);
});

test("restores output without publishing a crop when geometry restoration throws", t => {
    const size = { width: 320, height: 240 };
    const { cropper } = mountCropper(t, size);
    const output = t.mock.method(cropper, "output");
    const error = new Error("Failed to restore the crop box");
    t.mock.method(cropper, "setCropBoxData", () => {
        throw error;
    });

    Object.assign(size, { width: 640, height: 480 });
    assert.throws(() => cropper.resize(), error);
    assert.equal(cropper.output, output);
    assert.equal(output.mock.callCount(), 0);
});

test("publishes the automatic crop on resize when restoration is disabled", t => {
    const size = { width: 320, height: 240 };
    const { cropper, sinks, resize } = mountCropper(t, size, { restore: false, autoCropArea: 0.8 });
    const automatic = cropper.getData();
    cropper.setCropBoxData({ left: 40, top: 60, width: 80, height: 80 });
    const crops = [];
    sinks.crop$.addListener({ next: ({ detail }) => crops.push(detail) });

    Object.assign(size, { width: 640, height: 480 });
    resize();
    assert.deepEqual(crops, [automatic]);
});

for (const [scenario, scale, angle, recover] of [
    ["scaling with restore disabled", 2, 0, false],
    ["rotation with restore disabled", 1, 30, false],
    ["recovering from zero width", 2, 30, true]
]) {
    test(`exports the first automatic crop on resize after ${scenario}`, async t => {
        const size = { width: 320, height: 240 };
        const { window, cropper, sinks, export$, resize } = mountCropper(t, size, {
            restore: recover,
            minContainerWidth: 0,
            autoCropArea: 0.8
        });
        cropper.scale(scale).rotate(angle);
        const { naturalWidth, naturalHeight } = cropper.getCanvasData();
        const automatic = cropper.getData();
        cropper.setCropBoxData({ left: 40, top: 60, width: 80, height: 80 });
        if (recover) {
            size.width = 0;
            resize();
        }

        const source = createCanvas(320, 240);
        source.getContext("2d").fillRect(150, 110, 20, 20);
        trackExportCanvases(t, window, cropper.image, () => source);
        const { crops, results } = exportFirstCrop(sinks, export$);
        Object.assign(size, { width: 640, height: 480 });
        resize();

        assert.equal(cropper.getCanvasData().naturalWidth, naturalWidth);
        assert.equal(cropper.getCanvasData().naturalHeight, naturalHeight);
        assert.deepEqual(crops, [automatic]);
        const { width, height } = crops[0];
        const pixels = await decodePixels(await exportedPNG(results), width, height);
        assert.equal(pixels[((height / 2) * width + width / 2) * 4 + 3], 255);
    });
}

for (const restore of [true, false]) {
    test(`measures each dimension once per resize with restore: ${restore}`, t => {
        const size = { width: 320, height: 240 };
        const { cropper, resize } = mountCropper(t, size, { restore });
        const width = t.mock.getter(cropper.container, "offsetWidth");
        const height = t.mock.getter(cropper.container, "offsetHeight");

        size.width = 400;
        resize();
        assert.deepEqual(cropper.getContainerData(), size);
        assert.equal(width.mock.callCount(), 1);
        assert.equal(height.mock.callCount(), 1);

        size.height = 300;
        cropper.render();
        assert.deepEqual(cropper.getContainerData(), size);
    });
}

test("uses default container minimums for negative and NaN dimensions on mount and resize", t => {
    const size = { width: 120, height: 80 };
    const { cropper, resize } = mountCropper(t, size, { minContainerWidth: -1, minContainerHeight: NaN });
    assert.deepEqual(cropper.getContainerData(), { width: 200, height: 100 });

    Object.assign(size, { width: 320, height: 240 });
    resize();
    assert.deepEqual(cropper.getContainerData(), size);

    Object.assign(size, { width: 160, height: 90 });
    resize();
    assert.deepEqual(cropper.getContainerData(), { width: 200, height: 100 });
});

test("renders on window resize only when the effective container size changes", t => {
    const size = { width: 120, height: 240 };
    const { cropper, resize } = mountCropper(t, size, { minContainerWidth: 200, minContainerHeight: 240 });
    assert.deepEqual(cropper.getContainerData(), { width: 200, height: 240 });

    cropper.setCropBoxData({ left: 40, top: 60, width: 80, height: 80 });
    const selection = cropper.getData();
    const render = t.mock.method(cropper, "render");

    for (let index = 0; index < 20; index++) resize();
    size.width = 140;
    resize();
    assert.equal(render.mock.callCount(), 0);

    size.width = 250;
    size.height = 120;
    resize();
    resize();
    assert.equal(render.mock.callCount(), 1);
    assert.deepEqual(cropper.getContainerData(), { width: 250, height: 240 });
    assert.deepEqual(cropper.getCropBoxData(), { left: 50, top: 75, width: 100, height: 100 });
    assert.deepEqual(cropper.getData(), selection);

    cropper.disable();
    size.height = 300;
    resize();
    assert.equal(render.mock.callCount(), 1);

    cropper.enable();
    assert.equal(render.mock.callCount(), 2);
    assert.deepEqual(cropper.getContainerData(), { width: 250, height: 300 });
    assert.deepEqual(cropper.getData(), selection);

    cropper.disable();
    cropper.enable();
    assert.equal(render.mock.callCount(), 2);
});

test("keeps the original dimensions on enable when responsive is false", t => {
    const size = { width: 320, height: 240 };
    const { cropper, resize } = mountCropper(t, size, { responsive: false });
    const render = t.mock.method(cropper, "render");

    cropper.disable();
    size.height = 300;
    resize();
    cropper.enable();

    assert.equal(render.mock.callCount(), 0);
    assert.deepEqual(cropper.getContainerData(), { width: 320, height: 240 });
});

for (const [scenario, responsive, resized, scale] of [
    ["a larger container", true, true, 2],
    ["unchanged dimensions", true, false, 1],
    ["responsive disabled", false, true, 1]
]) {
    test(`applies a queued ratio once on enable with ${scenario}`, t => {
        const size = { width: 320, height: 240 };
        const { cropper, sinks, aspectRatio$, preview } = mountCropper(t, size, {
            responsive,
            preview: ".preview",
            aspectRatio: 1,
            autoCropArea: 1
        });
        const setRatio = t.mock.method(cropper, "setAspectRatio");
        const crops = [];
        const domCrops = [];
        sinks.crop$.addListener({ next: event => crops.push(event.detail) });
        cropper.element.addEventListener("crop", event => domCrops.push(event.detail));

        cropper.disable();
        if (resized) Object.assign(size, { width: 640, height: 480 });
        aspectRatio$.shamefullySendNext(2);
        assert.equal(setRatio.mock.callCount(), 0);
        assert.equal(cropper.enable(), cropper);

        assert.deepEqual(cropper.getContainerData(), { width: 320 * scale, height: 240 * scale });
        assert.deepEqual(cropper.getCropBoxData(), {
            left: 0,
            top: 40 * scale,
            width: 320 * scale,
            height: 160 * scale
        });
        assert.deepEqual(crops, [cropper.getData()]);
        assert.deepEqual(domCrops, crops);
        assert.equal(preview.style.width, "160px");
        assert.equal(preview.style.height, "80px");

        assert.equal(cropper.enable(), cropper);
        assert.equal(setRatio.mock.callCount(), 1);
        assert.equal(crops.length, 1);
        assert.equal(domCrops.length, 1);
    });
}

test("rebuilds usable geometry after a container dimension collapses to zero", t => {
    const size = { width: 200, height: 240 };
    const { cropper, resize } = mountCropper(t, size, { minContainerWidth: 0, minContainerHeight: 0 });
    const canvas = cropper.getCanvasData();
    const selection = cropper.getCropBoxData();

    for (const axis of ["width", "height"]) {
        const original = size[axis];
        size[axis] = 0;
        resize();
        assert.equal(cropper.getContainerData()[axis], 0);

        size[axis] = original;
        resize();
        assert.deepEqual(cropper.getCanvasData(), canvas);
        assert.deepEqual(cropper.getCropBoxData(), selection);
    }
});
