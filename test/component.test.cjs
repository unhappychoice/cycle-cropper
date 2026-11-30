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

function mount(props, image$ = Stream.never()) {
    const element = {
        tagName: "IMG",
        getAttribute(name) {
            return name === "src" ? this.src ?? null : null;
        }
    };
    const element$ = Stream.never();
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
    const crops = capture(sinks.crop$);
    element$.shamefullySendNext(element);

    const cropper = croppers.at(-1);
    assert.ok(cropper instanceof Cropper);
    assert.equal(cropper.element, element);
    return { cropper, crops, element, image$, selectors, sinks };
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

test("forwards crop events from the mounted cropper", () => {
    const { cropper, crops } = mount({});
    const event = { type: "crop" };

    cropper.options.crop(event);

    assert.deepEqual(crops, [event]);
});

const firstImage = "https://example.test/first.png";
const latestImage = "https://example.test/latest.png";

test("loads a one-shot URL emitted before the image element mounts", t => {
    const load = t.mock.method(Cropper.prototype, "load", () => {});
    const { element } = mount({}, Stream.of(firstImage));

    assert.equal(element.src, firstImage);
    assert.deepEqual(load.mock.calls.map(call => call.arguments), [[firstImage]]);
});

test("loads only the latest URL emitted before mount", t => {
    const load = t.mock.method(Cropper.prototype, "load", () => {});
    const { element } = mount({}, Stream.of(firstImage, latestImage));

    assert.equal(element.src, latestImage);
    assert.deepEqual(load.mock.calls.map(call => call.arguments), [[latestImage]]);
});
