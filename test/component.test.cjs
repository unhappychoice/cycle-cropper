const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mountImage } = require("./image-lifecycle.cjs");
const { setImmediate, setTimeout } = require("node:timers/promises");
const { CropperComponent } = require("..");
const Cropper = require("cropperjs");
const { default: Stream } = require("xstream");

function capture(stream) {
    const values = [];
    stream.addListener({ next: value => values.push(value) });
    return values;
}

function setup(props$, export$, image$ = Stream.never()) {
    const element = { tagName: "IMG", getAttribute: () => null };
    const sinks = CropperComponent({
        DOM: {},
        image$,
        props$,
        export$
    });
    return { element, image$, sinks };
}

function mount(props, export$, imageSource$) {
    const { element, image$, sinks } = setup(Stream.of(props), export$, imageSource$);
    const croppers = capture(sinks.cropper$);
    assert.deepEqual(croppers, []);
    mountImage(sinks, element);

    assert.equal(croppers.length, 1);
    const [cropper] = croppers;
    assert.ok(cropper instanceof Cropper);
    assert.equal(cropper.element, element);
    const lateCroppers = capture(sinks.cropper$);
    assert.equal(lateCroppers.length, 1);
    assert.equal(lateCroppers[0], cropper);
    return { cropper, element, image$, sinks };
}

function mountForExport(t, export$) {
    const mounted = mount(null, export$);
    mockExportGeometry(t, mounted.cropper);
    return mounted;
}

function mockExportGeometry(t, cropper) {
    const source = { naturalWidth: 320, naturalHeight: 240 };
    const crop = { width: 160, height: 120 };
    t.mock.method(cropper, "getImageData", () => source);
    t.mock.method(cropper, "getCanvasData", () => source);
    t.mock.method(cropper, "getData", () => crop);
    t.mock.method(cropper, "getCropBoxData", () => ({ width: 80, height: 60 }));
}

test("renders the image and applies URL changes to the mounted cropper", async t => {
    const { cropper, element, image$, sinks } = mount({ aspectRatio: 2 });
    const [view] = capture(sinks.DOM);
    assert.equal(view.sel, "div.cropper-container");
    assert.match(view.children[0].sel, /^img#cropper-image-\d+$/);
    assert.equal(cropper.options.aspectRatio, 2);

    // Stop at the image-loading boundary so the test needs no browser or network.
    const load = t.mock.method(cropper, "load", () => {});
    const url = "https://example.test/image.png";
    image$.shamefullySendNext(url);
    await Promise.resolve();
    assert.equal(element.src, url);
    assert.deepEqual(
        load.mock.calls.map(call => call.arguments),
        [[url]]
    );
});

test("leaves the mounted image unchanged when an empty URL is emitted", async t => {
    const { cropper, element, image$ } = mount();
    const load = t.mock.method(cropper, "load", () => {});
    image$.shamefullySendNext("https://example.test/image.png");
    await Promise.resolve();
    const currentImage = element.src;

    image$.shamefullySendNext("");
    await Promise.resolve();

    assert.equal(element.src, currentImage);
    assert.equal(load.mock.callCount(), 1);
});

test("keeps accepting images after a malformed JPEG data URL with orientation checking enabled", async t => {
    const { cropper, element, image$ } = mount({ checkOrientation: true });
    globalThis.window = { ArrayBuffer };
    t.after(() => {
        delete globalThis.window;
    });
    // Use Cropper's real load path up to the point where it creates a browser image.
    const clone = t.mock.method(cropper, "clone", () => {});
    const validUrl =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";

    assert.doesNotThrow(() => image$.shamefullySendNext("data:image/jpeg;base64,A"));
    await Promise.resolve();
    assert.equal(clone.mock.callCount(), 0);

    image$.shamefullySendNext(validUrl);
    await Promise.resolve();
    assert.equal(element.src, validUrl);
    assert.equal(cropper.url, validUrl);
    assert.equal(clone.mock.callCount(), 1);
});

test("shares the mounted cropper and its events with late subscribers", async t => {
    const element = { tagName: "IMG", getAttribute: () => null };
    const image$ = Stream.never();
    const init = t.mock.method(Cropper.prototype, "init");
    const sinks = CropperComponent({
        DOM: {},
        image$,
        props$: Stream.of({})
    });
    mountImage(sinks, element);
    const mountedCropper = element.cropper;
    assert.ok(mountedCropper instanceof Cropper);

    const croppers = capture(sinks.cropper$);
    assert.equal(croppers.length, 1);
    assert.equal(croppers[0], mountedCropper);
    const events = capture(sinks.crop$);

    const load = t.mock.method(mountedCropper, "load", () => {});
    const url = "https://example.test/late.png";
    image$.shamefullySendNext(url);
    await Promise.resolve();
    assert.deepEqual(
        load.mock.calls.map(call => call.arguments),
        [[url]]
    );
    assert.equal(element.src, url);

    const event = { type: "crop" };
    mountedCropper.options.crop(event);
    assert.deepEqual(events, [event]);
    assert.equal(init.mock.callCount(), 1);
});

test("applies the latest queued image update after the error callback", async t => {
    const fallback = "https://example.test/fallback.png";
    const next = "https://example.test/next.png";
    const { cropper, element, image$ } = mount({
        error() {
            image$.shamefullySendNext(fallback);
            image$.shamefullySendNext(fallback);
        }
    });
    const load = t.mock.method(cropper, "load", () => {});
    cropper.options.error.call(element, { type: "error" });
    image$.shamefullySendNext(next);
    assert.equal(load.mock.callCount(), 0);

    await Promise.resolve();
    assert.deepEqual(
        load.mock.calls.map(call => call.arguments),
        [[next]]
    );
    assert.equal(element.src, next);
});

test("rebuilds only when the URL changes and tracks each cropper separately", async t => {
    const { cropper, image$ } = mount();
    const load = t.mock.method(cropper, "load", () => {});
    for (const url of ["A", "A", "B", "B", "A"]) {
        image$.shamefullySendNext(url);
        await Promise.resolve();
    }
    assert.deepEqual(
        load.mock.calls.map(call => call.arguments),
        [["A"], ["B"], ["A"]]
    );

    const second = mount(undefined, undefined, image$);
    const secondLoad = t.mock.method(second.cropper, "load", () => {});
    image$.shamefullySendNext("A");
    await Promise.resolve();
    assert.equal(load.mock.callCount(), 3);
    assert.deepEqual(
        secondLoad.mock.calls.map(call => call.arguments),
        [["A"]]
    );
});

test("retries a URL emitted while the cropper was disabled", async t => {
    const { cropper, element, image$ } = mount();
    const load = t.mock.method(cropper, "load", () => {});
    image$.shamefullySendNext("A");
    await Promise.resolve();

    cropper.ready = true;
    cropper.cropper = { classList: { add() {}, remove() {} } };
    cropper.disable();
    image$.shamefullySendNext("B");
    assert.equal(element.src, "A");

    cropper.enable();
    await Promise.resolve();
    assert.equal(element.src, "A");
    assert.equal(load.mock.callCount(), 1);
    t.mock.method(cropper, "uncreate", () => {});
    image$.shamefullySendNext("B");
    image$.shamefullySendNext("B");
    await Promise.resolve();
    assert.equal(element.src, "B");
    assert.deepEqual(
        load.mock.calls.map(call => call.arguments),
        [["A"], ["B"]]
    );
});

test("reports requests before mounting and while the image is loading", async () => {
    const export$ = Stream.never();
    const { element, sinks } = setup(Stream.of(null), export$);
    const results = capture(sinks.exportResult$);
    export$.shamefullySendNext(null);
    export$.shamefullySendNext(null);
    export$.shamefullySendNext(null);
    mountImage(sinks, element);
    export$.shamefullySendNext(null);
    await setImmediate();
    assert.deepEqual(results, Array(4).fill({ ok: false, reason: "not-ready" }));
});

test("completes the result stream without an export source", () => {
    const { sinks } = mount(null);
    const events = [];
    sinks.exportResult$.addListener({
        next: result => events.push(result),
        complete: () => events.push("complete")
    });
    assert.deepEqual(events, ["complete"]);
});

test("exports a PNG after the initial image stream completes", async t => {
    const init = t.mock.method(Cropper.prototype, "init");
    const export$ = Stream.never();
    const { element, sinks } = setup(Stream.of(null), export$, Stream.of("/initial.png"));
    const croppers = capture(sinks.cropper$);
    mountImage(sinks, element);
    const cropper = croppers.at(-1);
    assert.equal(element.src, "/initial.png");
    assert.deepEqual(capture(sinks.cropper$), [cropper]);

    const blob = new Blob(["crop"], { type: "image/png" });
    const toBlob = t.mock.fn(callback => callback(blob));
    t.mock.method(cropper, "getCroppedCanvas", () => ({ toBlob }));
    mockExportGeometry(t, cropper);

    await setTimeout(0);

    const results = capture(sinks.exportResult$);
    export$.shamefullySendNext(null);
    await setImmediate();
    assert.equal(toBlob.mock.calls[0].arguments[1], "image/png");
    assert.deepEqual(results, [{ ok: true, blob }]);
    assert.equal(init.mock.callCount(), 1);
});

test("captures only on request and delivers pending PNG exports after requests complete", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    const callbacks = [];
    const toBlob = t.mock.fn(callback => callbacks.push(callback));
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas", () => ({ toBlob }));
    const events = [];
    sinks.exportResult$.addListener({
        next: result => events.push(result),
        complete: () => events.push("complete")
    });

    cropper.options.crop({ type: "crop" });
    assert.equal(getCanvas.mock.callCount(), 0);
    export$.shamefullySendNext(null);
    export$.shamefullySendNext(null);
    assert.equal(getCanvas.mock.callCount(), 2);
    assert.deepEqual(
        toBlob.mock.calls.map(call => call.arguments[1]),
        ["image/png", "image/png"]
    );
    export$.shamefullySendComplete();
    await setImmediate();
    assert.deepEqual(events, []);

    const first = new Blob(["first"], { type: "image/png" });
    const second = new Blob(["second"], { type: "image/png" });
    callbacks[1](second);
    await setImmediate();
    assert.deepEqual(events, [{ ok: true, blob: second }]);

    callbacks[0](first);
    await setImmediate();
    assert.deepEqual(events, [{ ok: true, blob: second }, { ok: true, blob: first }, "complete"]);
});

test("releases export requests on disposal while delivering an accepted PNG", async t => {
    const start = t.mock.fn(listener => listener.next(null));
    const stop = t.mock.fn();
    const export$ = Stream.create({ start, stop });
    const { cropper, sinks } = mountForExport(t, export$);
    const toBlob = t.mock.fn();
    t.mock.method(cropper, "getCroppedCanvas", () => ({ toBlob }));
    const destroy = cropper.destroy.bind(cropper);
    t.mock.method(cropper, "destroy", () => {
        export$.shamefullySendNext(null);
        destroy();
    });
    const results = capture(sinks.exportResult$);
    assert.equal(start.mock.callCount(), 1);

    sinks.dispose();
    export$.shamefullySendNext(null);
    await setTimeout(0);
    assert.equal(stop.mock.callCount(), 1);
    assert.deepEqual(results, []);
    assert.equal(toBlob.mock.callCount(), 1);

    const blob = new Blob(["accepted"], { type: "image/png" });
    toBlob.mock.calls[0].arguments[0](blob);
    await setImmediate();
    assert.deepEqual(results, [{ ok: true, blob }]);
    assert.deepEqual(capture(sinks.exportResult$), []);
    assert.equal(start.mock.callCount(), 1);
});

test("does not subscribe to export requests when first observed after disposal", async t => {
    const start = t.mock.fn(listener => listener.next(null));
    const export$ = Stream.create({ start, stop() {} });
    const { sinks } = mountForExport(t, export$);

    sinks.dispose();
    const results = capture(sinks.exportResult$);
    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(start.mock.callCount(), 0);
    assert.deepEqual(results, []);
});

test("bounds a burst of exports and frees capacity after success and failure", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    const callbacks = [];
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas", () => ({
        toBlob: callback => callbacks.push(callback)
    }));
    const results = capture(sinks.exportResult$);
    const busy = { ok: false, reason: "busy" };

    Array.from({ length: 20 }, () => export$.shamefullySendNext(null));
    assert.equal(getCanvas.mock.callCount(), 2);
    assert.equal(callbacks.length, 2);
    assert.equal(cropper.getCanvasData.mock.callCount(), 2);
    assert.deepEqual(results, Array(18).fill(busy));

    const blob = new Blob(["crop"], { type: "image/png" });
    callbacks[1](blob);
    export$.shamefullySendNext(null);
    assert.equal(callbacks.length, 3);
    await setImmediate();
    assert.deepEqual(results.at(-1), { ok: true, blob });

    callbacks[2](null);
    await setImmediate();
    assert.deepEqual(results.at(-1), { ok: false, reason: "encoding-failed" });
    export$.shamefullySendNext(null);
    assert.equal(callbacks.length, 4);
    callbacks[3](blob);
    callbacks[0](blob);
    await setImmediate();
    assert.deepEqual(results.slice(-2), [
        { ok: true, blob },
        { ok: true, blob }
    ]);
});

test("keeps PNG export capacity and results separate for each cropper", async t => {
    const firstExport$ = Stream.never();
    const secondExport$ = Stream.never();
    const first = mountForExport(t, firstExport$);
    const second = mountForExport(t, secondExport$);
    const firstCallbacks = [];
    const blob = new Blob(["second crop"], { type: "image/png" });
    t.mock.method(first.cropper, "getCroppedCanvas", () => ({
        toBlob: callback => firstCallbacks.push(callback)
    }));
    t.mock.method(second.cropper, "getCroppedCanvas", () => ({ toBlob: callback => callback(blob) }));
    const firstResults = capture(first.sinks.exportResult$);
    const secondResults = capture(second.sinks.exportResult$);

    firstExport$.shamefullySendNext(null);
    firstExport$.shamefullySendNext(null);
    firstExport$.shamefullySendNext(null);
    assert.equal(firstCallbacks.length, 2);
    const busy = { ok: false, reason: "busy" };
    assert.deepEqual(firstResults, [busy]);
    assert.deepEqual(secondResults, []);

    secondExport$.shamefullySendNext(null);
    await setImmediate();
    assert.deepEqual(secondResults, [{ ok: true, blob }]);
    assert.deepEqual(firstResults, [busy]);

    const firstBlob = new Blob(["first crop"], { type: "image/png" });
    firstCallbacks.forEach(callback => callback(firstBlob));
    await setImmediate();
    assert.deepEqual(firstResults, [busy, { ok: true, blob: firstBlob }, { ok: true, blob: firstBlob }]);
    assert.deepEqual(secondResults, [{ ok: true, blob }]);
});

test("ignores pending PNG exports from a stopped subscription", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    const callbacks = [];
    t.mock.method(cropper, "getCroppedCanvas", () => ({
        toBlob: callback => callbacks.push(callback)
    }));
    const previousResults = [];
    const previousListener = { next: result => previousResults.push(result) };
    sinks.exportResult$.addListener(previousListener);
    export$.shamefullySendNext(null);
    sinks.exportResult$.removeListener(previousListener);
    await setTimeout(0);

    const events = [];
    sinks.exportResult$.addListener({
        next: result => events.push(result),
        complete: () => events.push("complete")
    });
    export$.shamefullySendNext(null);
    export$.shamefullySendNext(null);
    export$.shamefullySendComplete();
    assert.equal(callbacks.length, 2);
    const busy = { ok: false, reason: "busy" };

    callbacks[0](new Blob(["previous"], { type: "image/png" }));
    await setImmediate();
    assert.deepEqual(previousResults, []);
    assert.deepEqual(events, [busy]);

    const blob = new Blob(["current"], { type: "image/png" });
    callbacks[1](blob);
    await setImmediate();
    assert.deepEqual(events, [busy, { ok: true, blob }, "complete"]);
});

test("reports failed encoding and restores capacity for later requests", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    const blob = new Blob(["crop"], { type: "image/png" });
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas", () => ({
        toBlob(callback) {
            callback(blob);
        }
    }));
    getCanvas.mock.mockImplementationOnce(() => ({ toBlob: callback => callback(null) }), 0);
    getCanvas.mock.mockImplementationOnce(
        () => ({
            toBlob() {
                throw new Error("Canvas is tainted");
            }
        }),
        1
    );
    const results = capture(sinks.exportResult$);

    export$.shamefullySendNext(null);
    export$.shamefullySendNext(null);
    await setImmediate();
    assert.deepEqual(results, [
        { ok: false, reason: "encoding-failed" },
        { ok: false, reason: "encoding-failed" }
    ]);

    export$.shamefullySendNext(null);
    export$.shamefullySendNext(null);
    await setImmediate();
    assert.deepEqual(results.slice(2), [
        { ok: true, blob },
        { ok: true, blob }
    ]);
});

test("rejects oversized export geometry before capture and allows retry at the limit", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    const image = cropper.getImageData();
    const source = { ...image };
    const crop = cropper.getData();
    cropper.getCanvasData.mock.mockImplementation(() => source);
    const blob = new Blob(["crop"], { type: "image/png" });
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas", () => ({
        toBlob: callback => callback(blob)
    }));
    const results = capture(sinks.exportResult$);

    Object.assign(image, { naturalWidth: 8000, naturalHeight: 8000 });
    export$.shamefullySendNext(null);
    Object.assign(image, source);
    await setImmediate();

    source.naturalWidth = 9000;
    source.naturalHeight = 9000;
    export$.shamefullySendNext(null);
    Object.assign(source, image);
    await setImmediate();

    Object.assign(crop, { width: 4095, height: 2048.4 });
    export$.shamefullySendNext(null);
    await setImmediate();
    assert.equal(getCanvas.mock.callCount(), 0);
    assert.deepEqual(results, Array(3).fill({ ok: false, reason: "pixel-budget-exceeded" }));

    Object.assign(crop, { width: 4096, height: 2048 });
    export$.shamefullySendNext(null);
    await setImmediate();
    assert.deepEqual(
        getCanvas.mock.calls.map(call => call.arguments),
        [[]]
    );
    assert.deepEqual(results.at(-1), { ok: true, blob });
});

test("skips PNG capture when geometry is incomplete", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas", () => null);
    const results = capture(sinks.exportResult$);

    cropper.getCanvasData.mock.mockImplementationOnce(() => ({ naturalWidth: 320 }));
    cropper.getImageData.mock.mockImplementationOnce(() => ({}));
    Array.from({ length: 2 }, () => export$.shamefullySendNext(null));
    await setImmediate();

    assert.deepEqual(results, Array(2).fill({ ok: false, reason: "not-ready" }));
    assert.equal(getCanvas.mock.callCount(), 0);
});

test("rejects invalid transformed image dimensions before capturing the PNG", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas", () => null);
    const results = capture(sinks.exportResult$);
    const overLimit = 8 * 1024 * 1024 + 1;

    for (const [naturalWidth, naturalHeight] of [
        [-1, 0],
        [0, -1],
        [overLimit, 0],
        [0, overLimit]
    ]) {
        cropper.getCanvasData.mock.mockImplementation(() => ({ naturalWidth, naturalHeight }));
        export$.shamefullySendNext(null);
        await setImmediate();
        assert.deepEqual(
            results.shift(),
            { ok: false, reason: "pixel-budget-exceeded" },
            `${naturalWidth} × ${naturalHeight}`
        );
        assert.deepEqual(results, []);
    }

    assert.equal(getCanvas.mock.callCount(), 0);
});

test("reports unavailable and failed canvas captures and allows a later PNG export", async t => {
    const export$ = Stream.never();
    const { cropper, sinks } = mountForExport(t, export$);
    cropper.getCanvasData.mock.mockImplementationOnce(() => undefined, 0);
    const blob = new Blob(["crop"], { type: "image/png" });
    const getCanvas = t.mock.method(cropper, "getCroppedCanvas", () => ({
        toBlob(callback) {
            callback(blob);
        }
    }));
    getCanvas.mock.mockImplementationOnce(() => null, 0);
    getCanvas.mock.mockImplementationOnce(() => {
        throw new Error("Canvas capture failed");
    }, 1);
    const results = capture(sinks.exportResult$);

    Array.from({ length: 4 }, () => export$.shamefullySendNext(null));
    assert.equal(getCanvas.mock.callCount(), 3);
    await setImmediate();
    assert.deepEqual(results, [
        { ok: false, reason: "not-ready" },
        { ok: false, reason: "not-ready" },
        { ok: false, reason: "encoding-failed" },
        { ok: true, blob }
    ]);
});

test("accepts null props and preserves the legacy wheel zoom option", () => {
    const defaultRatio = mount(null).cropper.options.wheelZoomRatio;
    assert.equal(mount().cropper.options.wheelZoomRatio, defaultRatio);
    const legacyOptions = mount({ wheelZoomRation: 0.25 }).cropper.options;
    assert.equal(legacyOptions.wheelZoomRatio, 0.25);
    assert.equal(Object.hasOwn(legacyOptions, "wheelZoomRation"), false);
    assert.equal(mount({ wheelZoomRation: 0.35, wheelZoomRatio: undefined }).cropper.options.wheelZoomRatio, 0.35);
    assert.equal(mount({ wheelZoomRation: 0.25, wheelZoomRatio: 0.5 }).cropper.options.wheelZoomRatio, 0.5);
});

test("forwards the original Cropper.js events to their matching sinks", () => {
    const { cropper, sinks } = mount();
    const events = [
        ["crop", sinks.crop$, { x: 10, width: 100 }],
        ["cropend", sinks.cropEnd$, { action: "crop" }],
        ["cropmove", sinks.cropMove$, { action: "move" }],
        ["cropstart", sinks.cropStart$, { action: "crop" }],
        ["zoom", sinks.zoom$, { oldRatio: 1, ratio: 2 }]
    ];
    const subscriptions = events.map(([callback, sink, detail]) => ({
        callback,
        received: capture(sink),
        event: new CustomEvent(callback, { detail })
    }));

    subscriptions.forEach(({ callback, event }) => cropper.options[callback](event));
    subscriptions.forEach(({ received, event }) => {
        assert.equal(received.length, 1);
        assert.strictEqual(received[0], event);
    });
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

test("disposing before mount prevents any later cropper from being created", t => {
    const init = t.mock.method(Cropper.prototype, "init");
    const { element, image$, sinks } = setup(Stream.of({}));
    const croppers = capture(sinks.cropper$);

    image$.shamefullySendNext("buffered.png");
    sinks.dispose();
    mountImage(sinks, element);

    assert.deepEqual(croppers, []);
    assert.deepEqual(capture(sinks.cropper$), []);
    assert.equal(element.src, undefined);
    assert.equal(init.mock.callCount(), 0);
});

test("disposing a mounted cropper releases the props subscription and destroys it once", async t => {
    const start = t.mock.fn();
    const stop = t.mock.fn();
    const stopped = new Promise(resolve => stop.mock.mockImplementation(resolve));
    const props$ = Stream.create({ start, stop });
    const { element, sinks } = setup(props$);
    const croppers = capture(sinks.cropper$);
    props$.shamefullySendNext({});
    mountImage(sinks, element);
    assert.equal(croppers.length, 1);
    const [cropper] = croppers;
    const destroy = t.mock.method(cropper, "destroy");
    const init = t.mock.method(Cropper.prototype, "init");

    sinks.dispose();
    sinks.dispose();
    const newElement = { tagName: "IMG", getAttribute: () => null };
    props$.shamefullySendNext({ aspectRatio: 2 });
    mountImage(sinks, newElement);
    await stopped;

    assert.equal(destroy.mock.callCount(), 1);
    assert.equal(element.cropper, undefined);
    assert.equal(init.mock.callCount(), 0);
    assert.deepEqual(croppers, [cropper]);
    assert.equal(start.mock.callCount(), 1);
    assert.equal(stop.mock.callCount(), 1);
});

test("disposing a cropper releases its shared image subscription", async t => {
    let starts = 0;
    let stops = 0;
    let notifyStopped;
    const stopped = new Promise(resolve => {
        notifyStopped = resolve;
    });
    const image$ = Stream.create({
        start() {
            starts++;
        },
        stop() {
            stops++;
            notifyStopped();
        }
    });

    const previous = mount({}, undefined, image$);
    const active = mount({}, undefined, image$);
    const previousLoad = t.mock.method(previous.cropper, "load", () => {});
    const activeLoad = t.mock.method(active.cropper, "load", () => {});

    assert.equal(starts, 1);
    image$.shamefullySendNext("initial.png");
    await Promise.resolve();
    previous.sinks.dispose();
    previous.sinks.dispose();
    const disposedImage = previous.element.src;
    image$.shamefullySendNext("replacement.png");
    await Promise.resolve();
    assert.equal(previous.element.src, disposedImage);
    assert.equal(active.element.src, "replacement.png");
    assert.equal(stops, 0);

    active.sinks.dispose();
    image$.shamefullySendNext("after-disposal.png");
    await stopped;
    assert.equal(stops, 1);
    assert.deepEqual(
        previousLoad.mock.calls.map(call => call.arguments),
        [["initial.png"]]
    );
    assert.deepEqual(
        activeLoad.mock.calls.map(call => call.arguments),
        [["initial.png"], ["replacement.png"]]
    );
});

for (const failedInput of ["image$", "props$"]) {
    for (const sink of ["cropper$", "crop$"]) {
        test(`disposal after an error from ${failedInput} prevents restart through ${sink}`, async t => {
            const startImage = t.mock.fn();
            const startProps = t.mock.fn();
            const image$ = Stream.create({ start: startImage, stop() {} });
            const props$ = Stream.create({ start: startProps, stop() {} });
            const { element, sinks } = setup(props$, undefined, image$);
            const errors = [];
            sinks[sink].addListener({ error: error => errors.push(error) });
            props$.shamefullySendNext({});
            mountImage(sinks, element);
            image$.shamefullySendNext("initial.png");
            assert.ok(element.cropper instanceof Cropper);
            const destroy = t.mock.method(element.cropper, "destroy");
            const init = t.mock.method(Cropper.prototype, "init");

            const error = new Error("Input failed");
            (failedInput === "image$" ? image$ : props$).shamefullySendError(error);
            assert.deepEqual(errors, [error]);
            await setTimeout(0);

            sinks.dispose();
            sinks.dispose();
            const values = capture(sinks[sink]);
            const newElement = { tagName: "IMG", getAttribute: () => null };
            mountImage(sinks, newElement);
            props$.shamefullySendNext({ aspectRatio: 2 });
            image$.shamefullySendNext("replacement.png");

            assert.equal(destroy.mock.callCount(), 1);
            assert.equal(element.cropper, undefined);
            assert.equal(init.mock.callCount(), 0);
            assert.equal(newElement.cropper, undefined);
            assert.deepEqual(values, []);
            assert.equal(startImage.mock.callCount(), 1);
            assert.equal(startProps.mock.callCount(), 1);
        });
    }
}

test("initializes the current image when props arrive after the image mounts", () => {
    const props$ = Stream.never();
    const image$ = Stream.never();
    const { element, sinks } = setup(props$, undefined, image$);
    const croppers = capture(sinks.cropper$);

    mountImage(sinks, element);
    const currentElement = { ...element };
    mountImage(sinks, currentElement);
    assert.deepEqual(croppers, []);

    image$.shamefullySendNext("/while-waiting.png");
    props$.shamefullySendNext({ aspectRatio: 2 });
    const [cropper] = croppers;
    assert.ok(cropper instanceof Cropper);
    assert.equal(cropper.element, currentElement);
    assert.equal(currentElement.src, "/while-waiting.png");
    assert.equal(cropper.options.aspectRatio, 2);

    props$.shamefullySendNext({ aspectRatio: 3 });
    mountImage(sinks, currentElement);
    assert.deepEqual(croppers, [cropper]);
});

test("initializes with the first props when they arrive before the image", () => {
    const props$ = Stream.never();
    const { element, sinks } = setup(props$);
    const croppers = capture(sinks.cropper$);

    props$.shamefullySendNext({ aspectRatio: 2 });
    props$.shamefullySendNext({ aspectRatio: 3 });
    assert.deepEqual(croppers, []);

    mountImage(sinks, element);
    assert.equal(croppers.length, 1);
    const [cropper] = croppers;
    assert.ok(cropper instanceof Cropper);
    assert.equal(cropper.element, element);
    assert.equal(cropper.options.aspectRatio, 2);
});
