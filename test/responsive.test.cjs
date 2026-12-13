const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");

test("renders on window resize only when the effective container size changes", t => {
    const { window } = new JSDOM('<div><img src="/image.png"></div>', { url: "https://example.test/" });
    const { document } = window;
    const { CustomEvent } = globalThis;
    Object.assign(globalThis, { window, document, CustomEvent: window.CustomEvent });
    t.after(() => {
        delete globalThis.window;
        delete globalThis.document;
        globalThis.CustomEvent = CustomEvent;
        window.close();
    });

    const { DOMCropper } = require("../dist/dom-cropper");
    const element = document.querySelector("img");
    let width = 120;
    let height = 240;
    Object.defineProperties(element.parentNode, {
        offsetWidth: { get: () => width },
        offsetHeight: { get: () => height }
    });

    const cropper = new DOMCropper(element, {
        responsive: true,
        restore: true,
        checkOrientation: false,
        minContainerWidth: 200,
        minContainerHeight: 240
    });
    cropper.image.dispatchEvent(new window.Event("load"));
    cropper.sizingImage.width = 320;
    cropper.sizingImage.height = 240;
    cropper.sizingImage.dispatchEvent(new window.Event("load"));
    assert.equal(cropper.ready, true);
    assert.deepEqual(cropper.getContainerData(), { width: 200, height: 240 });

    cropper.setCropBoxData({ left: 40, top: 60, width: 80, height: 80 });
    const selection = cropper.getData();
    const render = t.mock.method(cropper, "render");
    const resize = () => window.dispatchEvent(new window.Event("resize"));

    for (let index = 0; index < 20; index++) resize();
    width = 140;
    resize();
    assert.equal(render.mock.callCount(), 0);

    width = 250;
    height = 120;
    resize();
    resize();
    assert.equal(render.mock.callCount(), 1);
    assert.deepEqual(cropper.getContainerData(), { width: 250, height: 240 });
    assert.deepEqual(cropper.getCropBoxData(), { left: 50, top: 75, width: 100, height: 100 });
    assert.deepEqual(cropper.getData(), selection);

    height = 300;
    cropper.disable();
    resize();
    assert.equal(render.mock.callCount(), 1);

    cropper.enable();
    cropper.options.restore = false;
    resize();
    assert.equal(render.mock.callCount(), 2);
    assert.deepEqual(cropper.getContainerData(), { width: 250, height: 300 });
    cropper.destroy();
});
