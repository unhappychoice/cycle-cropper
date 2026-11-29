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

    const element = {
        tagName: "IMG",
        getAttribute(name) { return this[name]; },
        setAttribute(name, value) { this[name] = value; }
    };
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
    image$.shamefullySendNext("first.png");
    image$.shamefullySendNext("second.png");

    assert.deepEqual(loads, [
        { url: "first.png", data: savedCrop },
        { url: "second.png", data: null }
    ]);
    assert.equal(instances.length, 1);
});
