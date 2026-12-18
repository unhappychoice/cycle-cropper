const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const { setImmediate } = require("node:timers/promises");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { default: Stream } = require("xstream");
const { mountImage } = require("./image-lifecycle.cjs");

function mountCropper(t, size, options) {
    const { window } = new JSDOM('<div><img src="/image.png"></div>', { pretendToBeVisual: true });
    const { document } = window;
    const { CustomEvent } = globalThis;
    Object.assign(globalThis, { window, document, CustomEvent: window.CustomEvent });

    const { CropperComponent } = require("..");
    const element = document.querySelector("img");
    Object.defineProperties(element.parentNode, {
        offsetWidth: { configurable: true, get: () => size.width },
        offsetHeight: { configurable: true, get: () => size.height }
    });

    const export$ = Stream.never();
    const sinks = CropperComponent({
        DOM: {},
        image$: Stream.of("/image.png"),
        props$: Stream.of({ responsive: true, restore: true, checkOrientation: false, ...options }),
        export$
    });
    let cropper;
    sinks.cropper$.addListener({ next: value => (cropper = value) });
    mountImage(sinks, element);
    t.after(() => {
        sinks.dispose();
        delete globalThis.window;
        delete globalThis.document;
        globalThis.CustomEvent = CustomEvent;
        window.close();
    });
    cropper.image.dispatchEvent(new window.Event("load"));
    cropper.sizingImage.width = 320;
    cropper.sizingImage.height = 240;
    cropper.sizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(cropper.ready, true);
    return { window, cropper, sinks, export$, resize: () => window.dispatchEvent(new window.Event("resize")) };
}

test("exports the restored selection from the first crop after a proportional resize", async t => {
    const size = { width: 320, height: 240 };
    const { window, cropper, sinks, export$, resize } = mountCropper(t, size, { autoCropArea: 0.8 });
    cropper.setCropBoxData({ left: 40, top: 60, width: 80, height: 80 });
    const selection = cropper.getData();
    const source = createCanvas(320, 240);
    source.getContext("2d").fillRect(40, 60, 80, 80);
    const prototype = window.HTMLCanvasElement.prototype;
    let output;
    t.mock.method(prototype, "getContext", function () {
        output = createCanvas(this.width, this.height);
        return { drawImage: (_, ...args) => output.getContext("2d").drawImage(source, ...args) };
    });
    t.mock.method(prototype, "toBlob", (callback, type) => callback(new Blob([output.toBuffer(type)], { type })));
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
    await setImmediate();
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const { blob } = results[0];
    assert.equal(blob.type, "image/png");
    const png = await loadImage(Buffer.from(await blob.arrayBuffer()));
    assert.deepEqual([png.width, png.height], [80, 80]);
    const decoded = createCanvas(80, 80).getContext("2d");
    decoded.drawImage(png, 0, 0);
    assert.deepEqual(
        decoded.getImageData(0, 0, 80, 80).data,
        source.getContext("2d").getImageData(40, 60, 80, 80).data
    );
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

    size.height = 300;
    cropper.disable();
    resize();
    assert.equal(render.mock.callCount(), 1);

    cropper.enable();
    cropper.options.restore = false;
    resize();
    assert.equal(render.mock.callCount(), 2);
    assert.deepEqual(cropper.getContainerData(), { width: 250, height: 300 });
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
