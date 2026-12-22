const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const { installDOMGlobals } = require("./dom-globals.cjs");
const { finishLoading } = require("./image-lifecycle.cjs");

function mountCropper(t, size, options) {
    const { window } = new JSDOM('<div><img src="/image.png"></div>', { url: "https://example.test/" });
    const { document } = window;
    let cropper;
    t.after(() => cropper?.destroy());
    installDOMGlobals(t, window, "CustomEvent");

    const { DOMCropper } = require("../dist/dom-cropper");
    const element = document.querySelector("img");
    Object.defineProperties(element.parentNode, {
        offsetWidth: { configurable: true, get: () => size.width },
        offsetHeight: { configurable: true, get: () => size.height }
    });

    cropper = new DOMCropper(element, {
        responsive: true,
        restore: true,
        checkOrientation: false,
        ...options
    });
    finishLoading(cropper, 320, 240);
    assert.equal(cropper.ready, true);
    return { cropper, resize: () => window.dispatchEvent(new window.Event("resize")) };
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

test("restores the canvas without setting a missing crop box on resize", t => {
    const size = { width: 320, height: 240 };
    const { cropper, resize } = mountCropper(t, size, { autoCrop: false });
    const setCropBox = t.mock.method(cropper, "setCropBoxData");
    cropper.zoomTo(2);
    size.width *= 2;
    size.height *= 2;
    resize();

    assert.equal(cropper.getCanvasData().width, 1280);
    assert.equal(setCropBox.mock.callCount(), 0);
    assert.deepEqual(cropper.getCropBoxData(), {});
});
