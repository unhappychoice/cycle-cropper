const assert = require("node:assert/strict");
const { test } = require("node:test");
const Cropper = require("cropperjs");
const Stream = require("xstream").default;
const { CropperComponent } = require("../dist/component");

function mountCropper(image$) {
    const element$ = Stream.create();

    CropperComponent({
        DOM: { select: () => ({ element: () => element$ }) },
        props$: Stream.of({}),
        image$
    });

    return () => element$.shamefullySendNext({ tagName: "IMG", getAttribute: () => null });
}

test("replaces the image only when the URL changes on an initialized cropper", t => {
    const replace = t.mock.method(Cropper.prototype, "replace", () => {});
    const image$ = Stream.create();
    mountCropper(image$)();

    ["A", "A", "B", "B", "A"].forEach(url => image$.shamefullySendNext(url));

    assert.deepEqual(replace.mock.calls.map(call => call.arguments), [["A"], ["B"], ["A"]]);
});

test("applies the same URL to each cropper even if it was emitted before initialization", t => {
    const replace = t.mock.method(Cropper.prototype, "replace", () => {});
    const image$ = Stream.create();
    const initializeFirst = mountCropper(image$);
    image$.shamefullySendNext("A");
    assert.equal(replace.mock.callCount(), 0);

    initializeFirst();
    image$.shamefullySendNext("A");
    mountCropper(image$)();
    image$.shamefullySendNext("A");

    assert.deepEqual(replace.mock.calls.map(call => call.arguments), [["A"], ["A"]]);
    assert.notEqual(replace.mock.calls[0].this, replace.mock.calls[1].this);
});
