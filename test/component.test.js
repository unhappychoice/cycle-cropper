const assert = require("node:assert/strict");
const {test} = require("node:test");
const Cropper = require("cropperjs");
const Stream = require("xstream").default;
const {CropperComponent} = require("../dist/component");

test("cropper$ emits the Cropper instance only after mount", () => {
    const element$ = Stream.create();
    const image = { tagName: "IMG", getAttribute: () => null };
    const sinks = CropperComponent({
        DOM: { select: () => ({ element: () => element$ }) },
        image$: Stream.never(),
        props$: Stream.of({})
    });
    const received = [];
    sinks.cropper$.addListener({ next: cropper => received.push(cropper) });
    assert.deepEqual(received, []);

    sinks.DOM.addListener({ next: () => element$.shamefullySendNext(image) });

    assert.equal(received.length, 1);
    assert.ok(received[0] instanceof Cropper);
    assert.equal(received[0].element, image);
});
