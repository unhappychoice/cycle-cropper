const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");

function mountCropper(t, size, options) {
    const { window } = new JSDOM('<div><img src="/image.png"></div>', { url: "https://example.test/" });
    const { document } = window;
    const { CustomEvent } = globalThis;
    Object.assign(globalThis, { window, document, CustomEvent: window.CustomEvent });

    const { DOMCropper } = require("../dist/dom-cropper");
    const element = document.querySelector("img");
    Object.defineProperties(element.parentNode, {
        offsetWidth: { configurable: true, get: () => size.width },
        offsetHeight: { configurable: true, get: () => size.height }
    });

    const cropper = new DOMCropper(element, {
        responsive: true,
        restore: true,
        checkOrientation: false,
        ...options
    });
    t.after(() => {
        cropper.destroy();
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
