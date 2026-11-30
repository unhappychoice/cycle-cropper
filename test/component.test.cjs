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
    const element = { tagName: "IMG", getAttribute: () => null };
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

test("rebuilds only when the URL changes and tracks each cropper separately", t => {
    const { cropper, image$ } = mount();
    const load = t.mock.method(cropper, "load", () => {});
    ["A", "A", "B", "B", "A"].forEach(url => image$.shamefullySendNext(url));
    assert.deepEqual(load.mock.calls.map(call => call.arguments), [["A"], ["B"], ["A"]]);

    const second = mount(undefined, image$);
    const secondLoad = t.mock.method(second.cropper, "load", () => {});
    image$.shamefullySendNext("A");
    assert.equal(load.mock.callCount(), 3);
    assert.deepEqual(secondLoad.mock.calls.map(call => call.arguments), [["A"]]);
});

test("retries a URL emitted while the cropper was disabled", t => {
    const { cropper, element, image$ } = mount();
    const load = t.mock.method(cropper, "load", () => {});
    image$.shamefullySendNext("A");

    cropper.ready = true;
    cropper.cropper = { classList: { add() {}, remove() {} } };
    cropper.disable();
    image$.shamefullySendNext("B");
    assert.equal(element.src, "A");

    cropper.enable();
    t.mock.method(cropper, "uncreate", () => {});
    image$.shamefullySendNext("B");
    image$.shamefullySendNext("B");
    assert.equal(element.src, "B");
    assert.deepEqual(load.mock.calls.map(call => call.arguments), [["A"], ["B"]]);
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
