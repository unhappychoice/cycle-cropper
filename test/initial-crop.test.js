const assert = require("node:assert/strict");
const test = require("node:test");
const Cropper = require("cropperjs");
const {default: Stream} = require("xstream");
const {CropperComponent} = require("../dist/component");

test("passes saved crop data to the first load and clears it on replacement", t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const loads = [];
    t.mock.method(Cropper.prototype, "load", function (url) {
        loads.push({ url, data: this.options.data });
    });

    const element = createImageElement();
    const element$ = Stream.create();
    const image$ = Stream.create();
    const {cropper$} = CropperComponent({
        DOM: { select: () => ({ element: () => element$ }) },
        image$,
        props$: Stream.of({ data: savedCrop })
    });
    const instances = [];
    cropper$.filter(Boolean).addListener({ next: cropper => instances.push(cropper) });

    element$.shamefullySendNext(element);
    assert.deepEqual(instances, []);
    image$.shamefullySendNext("first.png");
    image$.shamefullySendNext("second.png");

    assert.deepEqual(loads, [
        { url: "first.png", data: savedCrop },
        { url: "second.png", data: null }
    ]);
    assert.equal(instances.length, 1);
});

test("keeps the cropper available when the image URL arrives before mount", t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const element$ = Stream.create();
    const load = t.mock.method(Cropper.prototype, "load", () => {});
    const {cropper$} = CropperComponent({
        DOM: { select: () => ({ element: () => element$ }) },
        image$: Stream.of("first.png"),
        props$: Stream.of({ data: savedCrop })
    });

    element$.shamefullySendNext(createImageElement());
    const instances = [];
    cropper$.addListener({ next: cropper => instances.push(cropper) });

    assert.equal(load.mock.callCount(), 1);
    assert.deepEqual(load.mock.calls[0].arguments, ["first.png"]);
    assert.deepEqual(instances, [load.mock.calls[0].this]);
    assert.deepEqual(instances[0].options.data, savedCrop);
});

function createImageElement() {
    return {
        tagName: "IMG",
        getAttribute(name) { return this[name]; },
        setAttribute(name, value) { this[name] = value; }
    };
}
