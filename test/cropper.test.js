const assert = require("node:assert/strict");
const test = require("node:test");
const Cropper = require("cropperjs");
const Stream = require("xstream").default;

// The CSS import belongs to the browser bundle.
require.extensions[".css"] = () => {};
const {CropperComponent} = require("../dist");
delete require.extensions[".css"];

test("cropper$ emits an instance only after mounting", () => {
    const element$ = Stream.create();
    const element = { tagName: "IMG", getAttribute: () => null };
    const sinks = CropperComponent({
        DOM: { select: () => ({ element: () => element$ }) },
        image$: Stream.never(),
        props$: Stream.of({})
    });
    const values = [];
    const subscription = sinks.cropper$.subscribe({ next: cropper => values.push(cropper) });

    try {
        assert.deepEqual(values, []);

        sinks.DOM.addListener({ next: () => element$.shamefullySendNext(element) });

        assert.equal(values.length, 1);
        assert.ok(values[0] instanceof Cropper);
        assert.equal(values[0].element, element);
    } finally {
        subscription.unsubscribe();
    }
});
