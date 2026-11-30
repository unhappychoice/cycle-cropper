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

test("accepts null props and preserves the legacy wheel zoom option", () => {
    const defaultRatio = mount(null).cropper.options.wheelZoomRatio;
    assert.equal(mount().cropper.options.wheelZoomRatio, defaultRatio);
    assert.equal(mount({ wheelZoomRation: 0.25 }).cropper.options.wheelZoomRatio, 0.25);
    assert.equal(
        mount({ wheelZoomRation: 0.25, wheelZoomRatio: 0.5 }).cropper.options.wheelZoomRatio,
        0.5
    );
});

test("disposing a cropper releases its shared image subscription", async t => {
    let starts = 0;
    let stops = 0;
    let notifyStopped;
    const stopped = new Promise(resolve => { notifyStopped = resolve; });
    const image$ = Stream.create({
        start() {
            starts++;
        },
        stop() {
            stops++;
            notifyStopped();
        }
    });

    const previous = mount({}, image$);
    const active = mount({}, image$);
    const previousLoad = t.mock.method(previous.cropper, "load", () => {});
    const activeLoad = t.mock.method(active.cropper, "load", () => {});

    assert.equal(starts, 1);
    image$.shamefullySendNext("initial.png");
    previous.sinks.dispose();
    previous.sinks.dispose();
    image$.shamefullySendNext("replacement.png");
    assert.equal(previous.element.src, "initial.png");
    assert.equal(active.element.src, "replacement.png");
    assert.equal(stops, 0);

    active.sinks.dispose();
    image$.shamefullySendNext("after-disposal.png");
    await stopped;
    assert.equal(stops, 1);
    assert.deepEqual(previousLoad.mock.calls.map(call => call.arguments), [["initial.png"]]);
    assert.deepEqual(activeLoad.mock.calls.map(call => call.arguments), [["initial.png"], ["replacement.png"]]);
});
