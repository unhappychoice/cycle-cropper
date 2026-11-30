const assert = require("node:assert/strict");
const { test } = require("node:test");
const Cropper = require("cropperjs");
const { default: Stream } = require("xstream");

require.extensions[".css"] = () => {};
const { CropperComponent } = require("..");
delete require.extensions[".css"];

function capture(stream) {
    const values = [];
    stream.addListener({ next: value => values.push(value) });
    return values;
}

function mount(props, onSinks = () => {}) {
    const element = { tagName: "IMG", getAttribute: () => null };
    const element$ = Stream.never();
    const image$ = Stream.never();
    const selectors = [];
    const sinks = CropperComponent({
        DOM: {
            select(selector) {
                selectors.push(selector);
                return { element: () => element$ };
            }
        },
        image$,
        props$: Stream.of(props)
    });
    onSinks(sinks);
    const croppers = capture(sinks.cropper$);
    element$.shamefullySendNext(element);

    const cropper = croppers.at(-1);
    assert.ok(cropper instanceof Cropper);
    assert.equal(cropper.element, element);
    return { cropper, element, image$, selectors, sinks };
}

test("renders the image and applies URL changes to the mounted cropper", t => {
    const { cropper, element, image$, selectors, sinks } = mount({ aspectRatio: 2 });
    const [view] = capture(sinks.DOM);
    assert.equal(view.sel, "div.cropper-container");
    assert.equal(view.children[0].sel, "img#cropper-image");
    assert.deepEqual(selectors, ["#cropper-image"]);
    assert.equal(cropper.options.aspectRatio, 2);

    // Stop at the image-loading boundary so the test needs no browser or network.
    const load = t.mock.method(cropper, "load", () => {});
    const url = "https://example.test/image.png";
    image$.shamefullySendNext(url);
    assert.equal(element.src, url);
    assert.deepEqual(load.mock.calls.map(call => call.arguments), [[url]]);
});

test("accepts null props and preserves the legacy wheel zoom option", () => {
    const defaultRatio = mount(null).cropper.options.wheelZoomRatio;
    assert.equal(mount().cropper.options.wheelZoomRatio, defaultRatio);
    assert.equal(mount({ wheelZoomRation: 0.25 }).cropper.options.wheelZoomRatio, 0.25);
    assert.equal(
        mount({ wheelZoomRation: 0.25, wheelZoomRatio: 0.5 }).cropper.options.wheelZoomRatio,
        0.5
    );
});

test("forwards the original Cropper.js events to their matching sinks", () => {
    const subscriptions = [];
    const { cropper } = mount(undefined, sinks => {
        const events = [
            ["crop", sinks.crop$, { x: 10, width: 100 }],
            ["cropend", sinks.cropEnd$, { action: "crop" }],
            ["cropmove", sinks.cropMove$, { action: "move" }],
            ["cropstart", sinks.cropStart$, { action: "crop" }],
            ["zoom", sinks.zoom$, { oldRatio: 1, ratio: 2 }]
        ];
        events.forEach(([callback, sink, detail]) => subscriptions.push({
            callback,
            received: capture(sink),
            event: new CustomEvent(callback, { detail })
        }));
    });

    subscriptions.forEach(({ callback, event }) => cropper.options[callback](event));
    subscriptions.forEach(({ received, event }) => {
        assert.equal(received.length, 1);
        assert.strictEqual(received[0], event);
    });
});
