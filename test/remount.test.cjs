const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate, setTimeout } = require("node:timers/promises");
const Stream = require("xstream").default;

const cropperModule = require.resolve("cropperjs");
require(cropperModule);
require.cache[cropperModule].exports = class {
    constructor(element, options) {
        this.element = element;
        this.options = options;
        this.replacements = [];
    }

    replace(url) {
        assert.equal(this.destroyed, undefined);
        this.replacements.push(url);
        this.element.src = url;
    }

    start() {}

    destroy() {
        assert.equal(this.destroyed, undefined);
        this.destroyed = true;
    }
};

const { CropperComponent } = require("../dist/component");

const setup = export$ => {
    const elements$ = Stream.create();
    const image$ = Stream.create();
    const props$ = Stream.create();
    const DOM = {
        select(selector) {
            assert.match(selector, /^#cropper-image-\d+$/);
            return { elements: () => elements$ };
        }
    };
    const sinks = CropperComponent({ DOM, image$, props$, export$ });
    const croppers = [];
    const subscription = sinks.cropper$.subscribe({ next: cropper => croppers.push(cropper) });

    return { elements$, image$, props$, sinks, croppers, subscription };
};

test("replays the cropper only while its image is mounted", () => {
    const { elements$, props$, sinks, croppers } = setup();
    const mounted = [];
    const unmounted = [];
    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers[0];

    sinks.cropper$.addListener({ next: cropper => mounted.push(cropper) });
    assert.deepEqual(mounted, [firstCropper]);

    elements$.shamefullySendNext([]);
    assert.equal(firstCropper.destroyed, true);
    sinks.cropper$.addListener({ next: cropper => unmounted.push(cropper) });
    assert.deepEqual(unmounted, []);

    elements$.shamefullySendNext([{}]);
    const secondCropper = croppers[1];
    assert.notEqual(secondCropper, firstCropper);
    assert.deepEqual(croppers, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
});

test("replays debugged croppers only while mounted", t => {
    const { elements$, props$, sinks, croppers } = setup();
    const spy = t.mock.fn();
    const log = t.mock.method(console, "log", () => {});
    const debugged = [sinks.cropper$.debug(spy), sinks.cropper$.debug("cropper"), sinks.cropper$.debug()];

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers[0];
    const listen = stream => {
        const values = [];
        stream.addListener({ next: cropper => values.push(cropper) });
        return values;
    };
    const initial = debugged.map(listen);
    const mounted = debugged.map(listen);
    assert.deepEqual(initial, [[firstCropper], [firstCropper], [firstCropper]]);
    assert.deepEqual(mounted, initial);

    elements$.shamefullySendNext([]);
    assert.equal(firstCropper.destroyed, true);
    const unmounted = debugged.map(listen);
    assert.deepEqual(unmounted, [[], [], []]);

    elements$.shamefullySendNext([{}]);
    const secondCropper = croppers[1];
    assert.deepEqual(
        initial,
        debugged.map(() => [firstCropper, secondCropper])
    );
    assert.deepEqual(mounted, initial);
    assert.deepEqual(
        unmounted,
        debugged.map(() => [secondCropper])
    );
    assert.deepEqual(
        spy.mock.calls.map(call => call.arguments),
        [[firstCropper], [secondCropper]]
    );
    assert.deepEqual(
        log.mock.calls.map(call => call.arguments),
        [["cropper:", firstCropper], [firstCropper], ["cropper:", secondCropper], [secondCropper]]
    );
});

test("replays the current mount once when cropper subscriptions restart", async () => {
    const { elements$, props$, sinks, croppers, subscription } = setup();
    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    subscription.unsubscribe();
    await setTimeout(0);

    const current = [];
    elements$.shamefullySendNext([{}]);
    sinks.cropper$.addListener({ next: cropper => current.push(cropper) });
    assert.equal(current.length, 1);
    assert.equal(current[0].destroyed, undefined);
    assert.notEqual(current[0], croppers[0]);
});

test("replays mapped values only while the cropper is mounted", () => {
    const { elements$, props$, sinks } = setup();
    const firstImage = { id: "first" };
    const secondImage = { id: "second" };
    const mapped$ = sinks.cropper$.map(cropper => cropper.element);
    const original = [];
    const mounted = [];
    const unmounted = [];
    mapped$.addListener({ next: image => original.push(image) });

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([firstImage]);
    mapped$.addListener({ next: image => mounted.push(image) });
    assert.deepEqual(original, [firstImage]);
    assert.deepEqual(mounted, [firstImage]);

    elements$.shamefullySendNext([]);
    mapped$.addListener({ next: image => unmounted.push(image) });
    assert.deepEqual(unmounted, []);

    elements$.shamefullySendNext([secondImage]);
    assert.deepEqual(original, [firstImage, secondImage]);
    assert.deepEqual(mounted, [firstImage, secondImage]);
    assert.deepEqual(unmounted, [secondImage]);
});

test("replays croppers through replaceError only while mounted", () => {
    const { elements$, props$, sinks, croppers } = setup();
    const recovered$ = sinks.cropper$.replaceError(() => Stream.never());
    const plainFallback$ = Stream.create();
    const error = new Error("Projection failed");
    const failed$ = sinks.cropper$.map(() => {
        throw error;
    });
    const mountedFallback$ = failed$.replaceError(cause => {
        assert.equal(cause, error);
        return recovered$;
    });
    const ordinaryFallback$ = failed$.replaceError(() => plainFallback$);
    const listen = stream => {
        const values = [];
        stream.addListener({ next: value => values.push(value) });
        return values;
    };
    const active = [recovered$, mountedFallback$, ordinaryFallback$].map(listen);

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers[0];
    plainFallback$.shamefullySendNext("fallback");
    assert.deepEqual(active, [[firstCropper], [firstCropper], ["fallback"]]);
    assert.deepEqual(listen(ordinaryFallback$), ["fallback"]);
    assert.deepEqual(listen(mountedFallback$), [firstCropper]);

    elements$.shamefullySendNext([]);
    const unmounted = [recovered$, mountedFallback$].map(listen);
    assert.deepEqual(unmounted, [[], []]);

    elements$.shamefullySendNext([{}]);
    assert.deepEqual(unmounted, [[croppers[1]], [croppers[1]]]);
    sinks.dispose();
    assert.deepEqual(listen(mountedFallback$), []);
});

test("supports xstream operators on the mounted cropper stream", () => {
    const { elements$, props$, sinks, croppers } = setup();
    const stop$ = Stream.create();
    const taken = [];
    const untilStop = [];
    let completions = 0;

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    elements$.shamefullySendNext([]);

    assert.equal(sinks.cropper$.constructor, Stream);
    sinks.cropper$.take(1).addListener({
        next: cropper => taken.push(cropper),
        complete: () => completions++
    });
    sinks.cropper$.endWhen(stop$).addListener({
        next: cropper => untilStop.push(cropper),
        complete: () => completions++
    });
    assert.deepEqual(taken, []);
    assert.deepEqual(untilStop, []);

    elements$.shamefullySendNext([{}]);
    const current = croppers.at(-1);
    assert.deepEqual(taken, [current]);
    assert.deepEqual(untilStop, [current]);
    assert.equal(completions, 1);

    stop$.shamefullySendNext();
    elements$.shamefullySendNext([{}]);
    assert.deepEqual(taken, [current]);
    assert.deepEqual(untilStop, [current]);
    assert.equal(completions, 2);
    sinks.dispose();
});

test("replays a taken cropper only while mounted and completes after two mounts", () => {
    const { elements$, props$, sinks, croppers } = setup();
    const taken$ = sinks.cropper$.take(2);
    const first = [];
    const mounted = [];
    const unmounted = [];
    let completions = 0;
    const listen = values =>
        taken$.addListener({ next: cropper => values.push(cropper), complete: () => completions++ });

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers[0];
    listen(first);
    listen(mounted);
    assert.deepEqual(first, [firstCropper]);
    assert.deepEqual(mounted, [firstCropper]);

    elements$.shamefullySendNext([]);
    assert.equal(firstCropper.destroyed, true);
    listen(unmounted);
    assert.deepEqual(unmounted, []);
    assert.equal(completions, 0);

    elements$.shamefullySendNext([{}]);
    const secondCropper = croppers[1];
    assert.deepEqual(first, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
    assert.equal(completions, 3);
});

test("replays a cropper before the stop signal only while mounted", () => {
    const { elements$, props$, sinks, croppers } = setup();
    const stop$ = Stream.create();
    const untilStop$ = sinks.cropper$.endWhen(stop$);
    const first = [];
    const mounted = [];
    const unmounted = [];
    let completions = 0;
    const listen = values =>
        untilStop$.addListener({ next: cropper => values.push(cropper), complete: () => completions++ });

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers[0];
    listen(first);
    listen(mounted);
    assert.deepEqual(first, [firstCropper]);
    assert.deepEqual(mounted, [firstCropper]);

    elements$.shamefullySendNext([]);
    assert.equal(firstCropper.destroyed, true);
    listen(unmounted);
    assert.deepEqual(unmounted, []);

    elements$.shamefullySendNext([{}]);
    const secondCropper = croppers[1];
    assert.deepEqual(first, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
    assert.equal(completions, 0);

    stop$.shamefullySendNext();
    assert.equal(completions, 3);
    elements$.shamefullySendNext([{}]);
    assert.deepEqual(first, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
});

test("rebinds the cropper and its events when the image is remounted", () => {
    const { elements$, image$, props$, sinks, croppers } = setup();
    const events = [];
    sinks.crop$.addListener({ next: event => events.push(event) });

    const firstImage = {};
    const secondImage = {};
    props$.shamefullySendNext({ aspectRatio: 1 });
    elements$.shamefullySendNext([firstImage]);
    const firstCropper = croppers.at(-1);
    image$.shamefullySendNext("/first.png");

    elements$.shamefullySendNext([]);
    assert.equal(firstCropper.destroyed, true);
    assert.deepEqual(croppers, [firstCropper]);
    image$.shamefullySendNext("/hidden.png");

    elements$.shamefullySendNext([secondImage]);
    const secondCropper = croppers.at(-1);
    assert.notEqual(secondCropper, firstCropper);
    assert.deepEqual(croppers, [firstCropper, secondCropper]);
    assert.equal(secondImage.src, "/hidden.png");
    image$.shamefullySendNext("/hidden.png");
    assert.deepEqual(secondCropper.replacements, []);
    image$.shamefullySendNext("/second.png");
    assert.equal(firstImage.src, "/first.png");
    assert.equal(secondImage.src, "/second.png");

    const event = { type: "crop" };
    firstCropper.options.crop({ type: "crop" });
    secondCropper.options.crop(event);
    assert.deepEqual(events, [event]);
});

test("only recreates the cropper when the selected element changes", () => {
    const { elements$, props$, croppers } = setup();
    const firstImage = {};
    const secondImage = {};
    elements$.shamefullySendNext([firstImage]);
    props$.shamefullySendNext({ aspectRatio: 1 });
    const firstCropper = croppers.at(-1);
    assert.equal(firstCropper.options.aspectRatio, 1);

    elements$.shamefullySendNext([firstImage]);
    props$.shamefullySendNext({ aspectRatio: 2 });
    assert.deepEqual(croppers, [firstCropper]);
    assert.equal(firstCropper.destroyed, undefined);

    elements$.shamefullySendNext([secondImage]);
    assert.equal(firstCropper.destroyed, true);
    assert.equal(croppers.at(-1).element, secondImage);
    assert.equal(croppers.at(-1).options.aspectRatio, 2);
});

test("uses a null first props emission and resets options on a later mount", () => {
    const { elements$, props$, croppers } = setup();
    props$.shamefullySendNext(null);
    props$.shamefullySendNext({ aspectRatio: 2 });

    elements$.shamefullySendNext([{}]);
    assert.equal(croppers.at(-1).options.aspectRatio, undefined);
    elements$.shamefullySendNext([{}]);
    assert.equal(croppers.at(-1).options.aspectRatio, 2);

    props$.shamefullySendNext(undefined);
    elements$.shamefullySendNext([{}]);
    assert.equal(croppers.at(-1).options.aspectRatio, undefined);
});

test("exports from the current cropper after remounting", async () => {
    const export$ = Stream.never();
    const { elements$, props$, sinks, croppers } = setup(export$);
    const results = [];
    const blob = new Blob(["current"], { type: "image/png" });
    sinks.exportResult$.addListener({ next: result => results.push(result) });

    props$.shamefullySendNext({});
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers.at(-1);
    firstCropper.getCanvasData = () => assert.fail("The previous cropper was used");
    elements$.shamefullySendNext([]);
    export$.shamefullySendNext(null);

    elements$.shamefullySendNext([{}]);
    const currentCropper = croppers.at(-1);
    currentCropper.getCanvasData = () => ({ naturalWidth: 320, naturalHeight: 240 });
    currentCropper.getImageData = currentCropper.getCanvasData;
    currentCropper.getData = () => ({ width: 240, height: 240 });
    currentCropper.getCropBoxData = currentCropper.getData;
    currentCropper.getCroppedCanvas = () => ({
        toBlob(callback, type) {
            assert.equal(type, "image/png");
            callback(blob);
        }
    });
    export$.shamefullySendNext(null);

    await setImmediate();
    assert.deepEqual(results, [
        { ok: false, reason: "not-ready" },
        { ok: true, blob }
    ]);
});

test("drops queued replacements for the previous cropper when the image is remounted", async () => {
    const { elements$, image$, props$, croppers } = setup();
    let replacements = 0;
    props$.shamefullySendNext({
        error() {
            image$.shamefullySendNext("/fallback.png");
        }
    });
    elements$.shamefullySendNext([{}]);
    const firstCropper = croppers.at(-1);
    firstCropper.replace = () => replacements++;
    firstCropper.options.error({ type: "error" });

    const secondImage = {};
    elements$.shamefullySendNext([secondImage]);
    await setImmediate();

    assert.equal(firstCropper.destroyed, true);
    assert.equal(replacements, 0);
    assert.equal(secondImage.src, "/fallback.png");
});
