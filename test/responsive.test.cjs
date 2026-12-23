const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const { setImmediate } = require("node:timers/promises");
const { createCanvas } = require("@napi-rs/canvas");
const { default: Stream } = require("xstream");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { trackExportCanvases, decodePixels } = require("./export-canvas.cjs");
const { mountImage, finishLoading } = require("./image-lifecycle.cjs");

function mountCropper(t, size, options) {
    const { window } = new JSDOM('<div><img src="/image.png"></div>', { pretendToBeVisual: true });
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

    const export$ = Stream.never();
    sinks = CropperComponent({
        DOM: {},
        image$: Stream.of("/image.png"),
        props$: Stream.of({ responsive: true, restore: true, checkOrientation: false, ...options }),
        export$
    });
    let cropper;
    sinks.cropper$.addListener({ next: value => (cropper = value) });
    mountImage(sinks, element);
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
    return { window, cropper, sinks, export$, resize: () => window.dispatchEvent(new window.Event("resize")) };
}

test("exports the restored selection from the first crop after a proportional resize", async t => {
    const size = { width: 320, height: 240 };
    const mounted = mountCropper(t, size, { autoCropArea: 0.8 });
    const { cropper } = mounted;
    cropper.setCropBoxData({ left: 40, top: 60, width: 80, height: 80 });
    await verifyResizeExport(t, size, mounted);
});

test("preserves a zoomed-out selection and its first resize export in view mode 1", async t => {
    const size = { width: 320, height: 240 };
    const mounted = mountCropper(t, size, { viewMode: 1, autoCropArea: 0.8 });
    const { cropper } = mounted;
    cropper.setCropBoxData({ left: 10, top: 10, width: 80, height: 60 });
    cropper.setCanvasData({ left: 10, top: 10, width: 160 });
    const { x, y, width, height } = cropper.getData();
    assert.deepEqual({ x, y, width, height }, { x: 0, y: 0, width: 160, height: 120 });

    await verifyResizeExport(t, size, mounted);
    assert.equal(cropper.getCanvasData().width, 320);
    cropper.setCropBoxData({ left: 0, top: 0 });
    assert.deepEqual(cropper.getCropBoxData(), { left: 20, top: 20, width: 160, height: 120 });
});

async function verifyResizeExport(t, size, { window, cropper, sinks, export$, resize }) {
    const selection = cropper.getData();
    const { x, y, width, height } = selection;
    const source = createCanvas(320, 240);
    source.getContext("2d").fillRect(x, y, width, height);
    trackExportCanvases(t, window, cropper.image, () => source);
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });
    const crops = [];
    sinks.crop$.addListener({
        next: ({ detail }) => {
            crops.push(detail);
            if (crops.length === 1) export$.shamefullySendNext(null);
        }
    });

    Object.assign(size, { width: 640, height: 480 });
    resize();
    assert.deepEqual(crops, [selection]);
    assert.deepEqual(cropper.getData(), selection);
    await setImmediate();
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    assert.deepEqual(
        await decodePixels(blob, width, height),
        source.getContext("2d").getImageData(x, y, width, height).data
    );
}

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
