const assert = require("node:assert/strict");
const test = require("node:test");
const { setImmediate } = require("node:timers/promises");
const Cropper = require("cropperjs");
const { default: Stream } = require("xstream");
const { CropperComponent } = require("../dist/component");

test("passes saved crop data to the first load and clears it on replacement", t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const loads = [];
    t.mock.method(Cropper.prototype, "load", function (url) {
        loads.push({ url, data: this.options.data });
    });

    const element = createImageElement();
    const elements$ = Stream.create();
    const image$ = Stream.create();
    const props$ = Stream.create();
    const { cropper$ } = CropperComponent({
        DOM: { select: () => ({ elements: () => elements$ }) },
        image$,
        props$
    });
    const instances = [];
    cropper$.filter(Boolean).addListener({ next: cropper => instances.push(cropper) });

    props$.shamefullySendNext({ data: savedCrop });
    elements$.shamefullySendNext([element]);
    props$.shamefullySendNext(null);
    image$.shamefullySendNext("");
    assert.deepEqual(instances, []);
    image$.shamefullySendNext("first.png");
    image$.shamefullySendNext("first.png");
    image$.shamefullySendNext("second.png");

    assert.deepEqual(loads, [
        { url: "first.png", data: savedCrop },
        { url: "second.png", data: null }
    ]);
    assert.equal(instances.length, 1);
});

test("keeps the cropper available when the image URL arrives before mount and props arrive later", t => {
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const elements$ = Stream.create();
    const props$ = Stream.create();
    const load = t.mock.method(Cropper.prototype, "load", () => {});
    const { cropper$ } = CropperComponent({
        DOM: { select: () => ({ elements: () => elements$ }) },
        image$: Stream.of("first.png"),
        props$
    });

    elements$.shamefullySendNext([createImageElement()]);
    assert.equal(load.mock.callCount(), 0);
    props$.shamefullySendNext({ data: savedCrop });
    const instances = [];
    cropper$.addListener({ next: cropper => instances.push(cropper) });

    assert.equal(load.mock.callCount(), 1);
    assert.deepEqual(load.mock.calls[0].arguments, ["first.png"]);
    assert.deepEqual(instances, [load.mock.calls[0].this]);
    assert.deepEqual(instances[0].options.data, savedCrop);
});

test("exports from the first cropper after waiting for an image with saved crop data", async t => {
    const image$ = Stream.create();
    const export$ = Stream.create();
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const blob = new Blob(["crop"], { type: "image/png" });
    t.mock.method(Cropper.prototype, "load", () => {});
    t.mock.method(Cropper.prototype, "getCanvasData", () => ({ naturalWidth: 320, naturalHeight: 240 }));
    t.mock.method(Cropper.prototype, "getImageData", () => ({ naturalWidth: 320, naturalHeight: 240 }));
    t.mock.method(Cropper.prototype, "getData", () => savedCrop);
    t.mock.method(Cropper.prototype, "getCropBoxData", () => ({ width: 100, height: 80 }));
    t.mock.method(Cropper.prototype, "getCroppedCanvas", function () {
        assert.deepEqual(this.options.data, savedCrop);
        return {
            toBlob(callback, type) {
                assert.equal(type, "image/png");
                callback(blob);
            }
        };
    });
    const { exportResult$ } = CropperComponent({
        DOM: { select: () => ({ elements: () => Stream.of([createImageElement()]) }) },
        image$,
        props$: Stream.of({ data: savedCrop }),
        export$
    });
    const results = [];
    exportResult$.addListener({ next: result => results.push(result) });

    export$.shamefullySendNext(null);
    image$.shamefullySendNext("first.png");
    export$.shamefullySendNext(null);

    await setImmediate();
    assert.deepEqual(results, [
        { ok: false, reason: "not-ready" },
        { ok: true, blob }
    ]);
});

function createImageElement() {
    return {
        tagName: "IMG",
        getAttribute(name) {
            return this[name];
        },
        setAttribute(name, value) {
            this[name] = value;
        }
    };
}
