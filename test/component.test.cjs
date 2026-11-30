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

function mount(props) {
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

test("shares the mounted cropper and its events with late subscribers", t => {
    const element = { tagName: "IMG", getAttribute: () => null };
    const image$ = Stream.never();
    const init = t.mock.method(Cropper.prototype, "init");
    const sinks = CropperComponent({
        DOM: { select: () => ({ element: () => Stream.of(element) }) },
        image$,
        props$: Stream.of({})
    });
    const mountedCropper = element.cropper;
    assert.ok(mountedCropper instanceof Cropper);

    const croppers = capture(sinks.cropper$);
    assert.equal(croppers.length, 1);
    assert.equal(croppers[0], mountedCropper);
    const events = capture(sinks.crop$);

    const load = t.mock.method(mountedCropper, "load", () => {});
    const url = "https://example.test/late.png";
    image$.shamefullySendNext(url);
    assert.deepEqual(load.mock.calls.map(call => call.arguments), [[url]]);
    assert.equal(element.src, url);

    const event = { type: "crop" };
    mountedCropper.options.crop(event);
    assert.deepEqual(events, [event]);
    assert.equal(init.mock.callCount(), 1);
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

test("preserves explicit zero and false cropper options", () => {
    const { cropper } = mount({
        autoCrop: false,
        zoomOnWheel: false,
        wheelZoomRation: 0.25,
        wheelZoomRatio: 0
    });

    assert.equal(cropper.options.autoCrop, false);
    assert.equal(cropper.options.zoomOnWheel, false);
    assert.equal(cropper.options.wheelZoomRatio, 0);
    assert.equal(mount({ wheelZoomRation: 0 }).cropper.options.wheelZoomRatio, 0);
});
