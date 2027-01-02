const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate, setTimeout } = require("node:timers/promises");
const { mountImage, unmountImage } = require("./image-lifecycle.cjs");
const { default: Stream, MemoryStream } = require("xstream");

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

    stop() {}

    destroy() {
        assert.equal(this.destroyed, undefined);
        this.destroyed = true;
    }
};

const { CropperComponent } = require("../dist/component");

const setup = (export$, keyboard) => {
    const image$ = Stream.create();
    const props$ = Stream.create();
    const sinks = CropperComponent({ DOM: {}, image$, props$, export$, keyboard });
    const croppers = [];
    const subscription = sinks.cropper$.subscribe({ next: cropper => croppers.push(cropper) });

    return { image$, props$, sinks, croppers, subscription };
};

test("replays the cropper only while its image is mounted", () => {
    const { props$, sinks, croppers } = setup();
    const mounted = [];
    const unmounted = [];
    const firstImage = {};
    const secondImage = {};
    props$.shamefullySendNext({});
    assert.deepEqual(croppers, []);
    mountImage(sinks, firstImage);
    const firstCropper = croppers[0];
    assert.equal(firstCropper.element, firstImage);

    sinks.cropper$.addListener({ next: cropper => mounted.push(cropper) });
    assert.deepEqual(mounted, [firstCropper]);

    unmountImage(sinks);
    assert.equal(firstCropper.destroyed, true);
    sinks.cropper$.addListener({ next: cropper => unmounted.push(cropper) });
    assert.deepEqual(unmounted, []);

    mountImage(sinks, secondImage);
    const secondCropper = croppers[1];
    assert.equal(secondCropper.element, secondImage);
    assert.notEqual(secondCropper, firstCropper);
    assert.deepEqual(croppers, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
});

test("remounts the source image with keyboard controls enabled", t => {
    const { props$, sinks, croppers } = setup(undefined, true);
    t.after(sinks.dispose);
    const first = {};
    const second = {};
    props$.shamefullySendNext({});
    mountImage(sinks, first);
    assert.equal(croppers[0].element, first);
    unmountImage(sinks);
    assert.equal(croppers[0].destroyed, true);
    mountImage(sinks, second);
    assert.equal(croppers[1].element, second);
});

const memoryOperators = {
    map: stream => stream.map(cropper => cropper),
    mapTo: stream => stream.mapTo("mounted"),
    take: stream => stream.take(3),
    endWhen: stream => stream.endWhen(Stream.never()),
    replaceError: stream => stream.replaceError(() => Stream.never()),
    debug: stream => stream.debug(() => {})
};

test("direct and derived subscriptions follow the imitated cropper across remounts", t => {
    const props$ = Stream.create();
    const original = CropperComponent({ DOM: {}, image$: Stream.create(), props$ });
    const target = setup();
    t.after(original.dispose);
    t.after(target.sinks.dispose);
    const { cropper$ } = original;
    cropper$.imitate(target.sinks.cropper$);

    const listen = stream => {
        const values = [];
        stream.addListener({ next: value => values.push(value) });
        return values;
    };
    const recovered$ = target.sinks.cropper$
        .map(() => {
            throw new Error("Projection failed");
        })
        .replaceError(() => cropper$);
    const remembered$ = cropper$.remember();
    const subscriptions = [
        cropper$,
        cropper$.map(value => value),
        cropper$.filter(() => true),
        remembered$,
        recovered$,
        cropper$.drop(0),
        cropper$.startWith(null).drop(1),
        ...["take", "endWhen", "replaceError", "debug"].map(name => memoryOperators[name](cropper$))
    ].map(listen);

    target.props$.shamefullySendNext({});
    mountImage(target.sinks, {});
    subscriptions.forEach(values => assert.equal(values[0], target.croppers[0]));
    unmountImage(target.sinks);
    const waiting = listen(remembered$);
    assert.deepEqual(waiting, []);

    props$.shamefullySendNext({});
    mountImage(original, {});
    subscriptions.forEach(values => assert.equal(values.length, 1));
    original.dispose();
    mountImage(target.sinks, {});
    subscriptions.forEach(values => {
        assert.equal(values.length, 2);
        assert.equal(values[1], target.croppers[1]);
    });
    assert.deepEqual(waiting, [target.croppers[1]]);
    assert.deepEqual(listen(remembered$), [target.croppers[1]]);
});

Object.entries(memoryOperators).forEach(([name, apply]) => {
    test(`preserves remembered mount replay through ${name}`, t => {
        const { props$, sinks, croppers } = setup();
        t.after(sinks.dispose);
        const stream = apply(sinks.cropper$.remember());
        assert.ok(stream instanceof MemoryStream);
        assert.equal(stream.remember(), stream);

        const listen = () => {
            const values = [];
            stream.addListener({ next: value => values.push(value) });
            return values;
        };
        const active = listen();
        props$.shamefullySendNext({});
        mountImage(sinks, {});
        const first = name === "mapTo" ? "mounted" : croppers[0];
        assert.deepEqual(active, [first]);
        assert.deepEqual(listen(), [first]);

        unmountImage(sinks);
        const waiting = listen();
        assert.deepEqual(waiting, []);

        mountImage(sinks, {});
        const current = name === "mapTo" ? "mounted" : croppers[1];
        assert.deepEqual(active, [first, current]);
        assert.deepEqual(waiting, [current]);
        assert.deepEqual(listen(), [current]);
    });
});

test("clears startWith replay after the cropper is unmounted", () => {
    const { props$, sinks, croppers } = setup();
    const initial = { cropper: null };
    const started$ = sinks.cropper$.map(cropper => ({ cropper })).startWith(initial);
    const listen = () => {
        const values = [];
        started$.addListener({ next: value => values.push(value) });
        return values;
    };

    assert.ok(started$ instanceof MemoryStream);
    const first = listen();
    assert.deepEqual(first, [initial]);
    assert.deepEqual(listen(), [initial]);

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    const firstCropper = croppers[0];
    assert.deepEqual(first, [initial, { cropper: firstCropper }]);
    assert.deepEqual(listen(), [{ cropper: firstCropper }]);

    unmountImage(sinks);
    assert.equal(firstCropper.destroyed, true);
    const waiting = listen();
    assert.deepEqual(waiting, []);

    mountImage(sinks, {});
    const secondCropper = croppers[1];
    assert.notEqual(secondCropper, firstCropper);
    assert.deepEqual(first, [initial, { cropper: firstCropper }, { cropper: secondCropper }]);
    assert.deepEqual(waiting, [{ cropper: secondCropper }]);

    sinks.dispose();
    assert.deepEqual(listen(), []);
    const afterDispose = [];
    sinks.cropper$.startWith(null).addListener({ next: value => afterDispose.push(value) });
    assert.deepEqual(afterDispose, [null]);
});

test("clears cropper and remembered map replay after imperative destruction", () => {
    const { image$, props$, sinks, croppers } = setup();
    const mapped$ = sinks.cropper$.map(cropper => cropper.element).remember();
    const listen = stream => {
        const values = [];
        stream.addListener({ next: value => values.push(value) });
        return values;
    };
    const firstImage = {};
    const secondImage = {};
    const mapped = listen(mapped$);
    const cropEvents = listen(sinks.crop$);
    props$.shamefullySendNext({});
    mountImage(sinks, firstImage);
    const firstCropper = croppers[0];
    assert.deepEqual(mapped, [firstImage]);

    firstCropper.destroy();
    assert.equal(firstCropper.destroyed, true);
    firstCropper.options.crop({ type: "crop" });
    assert.deepEqual(cropEvents, []);
    const waitingCroppers = listen(sinks.cropper$);
    const waitingImages = listen(mapped$);
    assert.deepEqual(waitingCroppers, []);
    assert.deepEqual(waitingImages, []);

    image$.shamefullySendNext("/next.png");
    assert.deepEqual(croppers, [firstCropper]);
    unmountImage(sinks);
    mountImage(sinks, secondImage);
    const secondCropper = croppers[1];
    assert.notEqual(secondCropper, firstCropper);
    assert.equal(secondCropper.element, secondImage);
    assert.equal(secondImage.src, "/next.png");
    assert.deepEqual(waitingCroppers, [secondCropper]);
    assert.deepEqual(waitingImages, [secondImage]);
    assert.deepEqual(mapped, [firstImage, secondImage]);
    assert.deepEqual(listen(sinks.cropper$), [secondCropper]);
    assert.deepEqual(listen(mapped$), [secondImage]);
});

test("stops delivering a cropper destroyed in a mount listener", t => {
    const { props$, sinks } = setup();
    const destroy = t.mock.fn(cropper => cropper.destroy());
    const direct = t.mock.fn();
    const project = t.mock.fn(cropper => cropper.element);
    const mapped = t.mock.fn();
    const mapped$ = sinks.cropper$.map(project).remember();
    sinks.cropper$.addListener({ next: destroy });
    sinks.cropper$.addListener({ next: direct });
    mapped$.addListener({ next: mapped });

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    sinks.cropper$.addListener({ next: direct });
    mapped$.addListener({ next: mapped });

    assert.equal(destroy.mock.callCount(), 1);
    assert.equal(direct.mock.callCount(), 0);
    assert.equal(project.mock.callCount(), 0);
    assert.equal(mapped.mock.callCount(), 0);
});

test("replays the synchronous remount after the previous mount notification resumes", t => {
    const { props$, sinks, croppers } = setup();
    const firstImage = {};
    const secondImage = {};
    const project = t.mock.fn(cropper => cropper.element);
    const active = t.mock.fn();
    const late = t.mock.fn();
    const mapped$ = sinks.cropper$.map(project).remember();
    sinks.cropper$.addListener({
        next: cropper => {
            if (cropper.element !== firstImage) return;
            cropper.destroy();
            unmountImage(sinks);
            mountImage(sinks, secondImage);
        }
    });
    mapped$.addListener({ next: active });

    props$.shamefullySendNext({});
    mountImage(sinks, firstImage);
    mapped$.addListener({ next: late });

    assert.equal(croppers[0].destroyed, true);
    assert.deepEqual(
        project.mock.calls.map(call => call.arguments),
        [[croppers[1]]]
    );
    assert.deepEqual(
        active.mock.calls.map(call => call.arguments),
        [[secondImage]]
    );
    assert.deepEqual(
        late.mock.calls.map(call => call.arguments),
        [[secondImage]]
    );
});

test("keeps the synchronous remount when the previous mount's predicate returns false", () => {
    const { props$, sinks, croppers } = setup();
    const firstImage = {};
    const secondImage = {};
    const filtered$ = sinks.cropper$
        .filter(cropper => {
            if (cropper.element === secondImage) return true;
            cropper.destroy();
            unmountImage(sinks);
            mountImage(sinks, secondImage);
            return false;
        })
        .remember();
    const active = [];
    const late = [];
    filtered$.addListener({ next: cropper => active.push(cropper) });

    props$.shamefullySendNext({});
    mountImage(sinks, firstImage);
    filtered$.addListener({ next: cropper => late.push(cropper) });

    assert.equal(croppers[0].destroyed, true);
    assert.deepEqual(active, [croppers[1]]);
    assert.deepEqual(late, [croppers[1]]);
});

test("keeps later subscribers on the empty state after synchronous destruction until remount", async t => {
    const export$ = Stream.never();
    const { props$, sinks, croppers } = setup(export$);
    t.after(sinks.dispose);
    const mounts = [];
    const events = [];
    const results = [];
    const readCanvas = t.mock.fn(() => ({}));
    let destroyedCropper;
    sinks.cropper$.addListener({
        next: cropper => {
            if (destroyedCropper) return;
            destroyedCropper = cropper;
            cropper.getCanvasData = readCanvas;
            cropper.destroy();
        }
    });
    sinks.cropper$.addListener({ next: cropper => mounts.push(cropper) });
    sinks.crop$.addListener({ next: event => events.push(event) });
    sinks.exportResult$.addListener({ next: result => results.push(result) });

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    const staleEvent = { type: "crop" };
    destroyedCropper.options.crop(staleEvent);
    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(mounts, []);
    assert.deepEqual(
        { events, canvasReads: readCanvas.mock.callCount(), results },
        {
            events: [],
            canvasReads: 0,
            results: [{ ok: false, reason: "not-ready" }]
        }
    );

    mountImage(sinks, {});
    const current = croppers[1];
    assert.deepEqual(mounts, [current]);
    const currentEvent = { type: "crop" };
    current.options.crop(currentEvent);
    current.getCanvasData = () => ({ naturalWidth: 320 });
    current.getCropBoxData = () => ({ width: 0, height: 0 });
    export$.shamefullySendNext(null);
    await setImmediate();

    assert.deepEqual(events, [currentEvent]);
    assert.deepEqual(results.at(-1), { ok: false, reason: "no-crop" });
});

test("replays filtered croppers only during matching mounts", t => {
    const { props$, sinks, croppers } = setup();
    const predicate = t.mock.fn(cropper => cropper.element.matches);
    const filtered$ = sinks.cropper$.filter(predicate).remember();
    const listen = () => {
        const values = [];
        filtered$.addListener({ next: cropper => values.push(cropper) });
        return values;
    };
    const active = listen();

    props$.shamefullySendNext({});
    mountImage(sinks, { matches: true });
    const firstCropper = croppers[0];
    assert.deepEqual(active, [firstCropper]);
    assert.deepEqual(listen(), [firstCropper]);

    unmountImage(sinks);
    assert.equal(firstCropper.destroyed, true);
    const betweenMounts = listen();
    assert.deepEqual(betweenMounts, []);

    mountImage(sinks, { matches: false });
    assert.deepEqual(active, [firstCropper]);
    assert.deepEqual(betweenMounts, []);
    assert.deepEqual(listen(), []);

    mountImage(sinks, { matches: true });
    const currentCropper = croppers[2];
    assert.deepEqual(active, [firstCropper, currentCropper]);
    assert.deepEqual(betweenMounts, [currentCropper]);
    assert.deepEqual(listen(), [currentCropper]);
    assert.deepEqual(
        predicate.mock.calls.map(call => call.arguments),
        croppers.map(cropper => [cropper])
    );
});

test("replays debugged croppers only while mounted", t => {
    const { props$, sinks, croppers } = setup();
    const spy = t.mock.fn();
    const log = t.mock.method(console, "log", () => {});
    const debugged$ = sinks.cropper$.debug(spy);
    const debugged = [debugged$, sinks.cropper$.debug("cropper"), sinks.cropper$.debug()];

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    const firstCropper = croppers[0];
    const listen = stream => {
        const values = [];
        stream.addListener({ next: cropper => values.push(cropper) });
        return values;
    };
    const initial = debugged.map(listen);
    const mounted = debugged.map(listen);
    const remembered$ = debugged$.remember();
    const remembered = listen(remembered$);
    assert.deepEqual(initial, [[firstCropper], [firstCropper], [firstCropper]]);
    assert.deepEqual(mounted, initial);
    assert.deepEqual(remembered, [firstCropper]);

    unmountImage(sinks);
    assert.equal(firstCropper.destroyed, true);
    const unmounted = debugged.map(listen);
    assert.deepEqual(unmounted, [[], [], []]);
    const betweenMounts = listen(remembered$);
    assert.deepEqual(betweenMounts, []);

    mountImage(sinks, {});
    const secondCropper = croppers[1];
    assert.deepEqual(
        initial,
        debugged.map(() => [firstCropper, secondCropper])
    );
    assert.deepEqual(mounted, initial);
    assert.deepEqual(remembered, [firstCropper, secondCropper]);
    assert.deepEqual(betweenMounts, [secondCropper]);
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
    const { props$, sinks, croppers, subscription } = setup();
    props$.shamefullySendNext({});
    mountImage(sinks, {});
    subscription.unsubscribe();
    await setTimeout(0);

    const current = [];
    mountImage(sinks, {});
    sinks.cropper$.addListener({ next: cropper => current.push(cropper) });
    assert.equal(current.length, 1);
    assert.equal(current[0].destroyed, undefined);
    assert.notEqual(current[0], croppers[0]);
});

test("replays mapped values only while the cropper is mounted", () => {
    const { props$, sinks } = setup();
    const firstImage = { id: "first" };
    const secondImage = { id: "second" };
    const mapped$ = sinks.cropper$.map(cropper => cropper.element);
    const original = [];
    const mounted = [];
    const unmounted = [];
    mapped$.addListener({ next: image => original.push(image) });

    props$.shamefullySendNext({});
    mountImage(sinks, firstImage);
    mapped$.addListener({ next: image => mounted.push(image) });
    assert.deepEqual(original, [firstImage]);
    assert.deepEqual(mounted, [firstImage]);

    unmountImage(sinks);
    mapped$.addListener({ next: image => unmounted.push(image) });
    assert.deepEqual(unmounted, []);

    mountImage(sinks, secondImage);
    assert.deepEqual(original, [firstImage, secondImage]);
    assert.deepEqual(mounted, [firstImage, secondImage]);
    assert.deepEqual(unmounted, [secondImage]);
});

test("stops delivering the mount when the first subscriber disposes the component", t => {
    const props$ = Stream.create();
    const sinks = CropperComponent({ DOM: {}, image$: Stream.never(), props$ });
    const disposeOnMount = t.mock.fn(() => sinks.dispose());
    const project = t.mock.fn(cropper => cropper);
    const mapped$ = sinks.cropper$.map(project);
    const remaining = t.mock.fn();
    const mapped = t.mock.fn();
    const late = t.mock.fn();
    sinks.cropper$.addListener({ next: disposeOnMount });
    mapped$.addListener({ next: mapped });
    sinks.cropper$.addListener({ next: remaining });

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    mapped$.addListener({ next: late });

    assert.equal(disposeOnMount.mock.callCount(), 1);
    assert.equal(disposeOnMount.mock.calls[0].arguments[0].destroyed, true);
    assert.equal(mapped.mock.callCount(), 0);
    assert.equal(late.mock.callCount(), 0);
    assert.equal(project.mock.callCount(), 0);
    assert.equal(remaining.mock.callCount(), 0);
});

test("replays croppers through replaceError only while mounted", () => {
    const { props$, sinks, croppers } = setup();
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
    mountImage(sinks, {});
    const firstCropper = croppers[0];
    plainFallback$.shamefullySendNext("fallback");
    assert.deepEqual(active, [[firstCropper], [firstCropper], ["fallback"]]);
    assert.deepEqual(listen(ordinaryFallback$), ["fallback"]);
    assert.deepEqual(listen(mountedFallback$), [firstCropper]);

    unmountImage(sinks);
    const unmounted = [recovered$, mountedFallback$].map(listen);
    assert.deepEqual(unmounted, [[], []]);

    mountImage(sinks, {});
    assert.deepEqual(unmounted, [[croppers[1]], [croppers[1]]]);
    sinks.dispose();
    assert.deepEqual(listen(mountedFallback$), []);
});

test("keeps mounted and ordinary replaceError fallbacks active after source disposal", () => {
    const source = setup();
    const fallback = setup();
    const plain$ = Stream.create();
    const failed$ = source.sinks.cropper$.map(() => {
        throw new Error("Projection failed");
    });
    const recovered$ = failed$.replaceError(() => fallback.sinks.cropper$);
    const mounted = [];
    const ordinary = [];
    recovered$.addListener({ next: cropper => mounted.push(cropper) });
    failed$.replaceError(() => plain$).addListener({ next: value => ordinary.push(value) });

    source.props$.shamefullySendNext({});
    fallback.props$.shamefullySendNext({});
    mountImage(source.sinks, {});
    mountImage(fallback.sinks, {});
    assert.deepEqual(mounted, [fallback.croppers[0]]);

    source.sinks.dispose();
    unmountImage(fallback.sinks);
    mountImage(fallback.sinks, {});
    assert.deepEqual(mounted, [fallback.croppers[0], fallback.croppers[1]]);

    fallback.sinks.dispose();
    const replayed = [];
    recovered$.addListener({ next: cropper => replayed.push(cropper) });
    assert.deepEqual(replayed, []);
    plain$.shamefullySendNext("still active");
    assert.deepEqual(ordinary, ["still active"]);
});

test("supports xstream operators on the mounted cropper stream", () => {
    const { props$, sinks, croppers } = setup();
    const stop$ = Stream.create();
    const taken = [];
    const untilStop = [];
    let completions = 0;

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    unmountImage(sinks);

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

    mountImage(sinks, {});
    const current = croppers.at(-1);
    assert.deepEqual(taken, [current]);
    assert.deepEqual(untilStop, [current]);
    assert.equal(completions, 1);

    stop$.shamefullySendNext();
    mountImage(sinks, {});
    assert.deepEqual(taken, [current]);
    assert.deepEqual(untilStop, [current]);
    assert.equal(completions, 2);
    sinks.dispose();
});

test("replays a taken cropper only while mounted and completes after two mounts", () => {
    const { props$, sinks, croppers } = setup();
    const taken$ = sinks.cropper$.take(2);
    const first = [];
    const mounted = [];
    const unmounted = [];
    let completions = 0;
    const listen = values =>
        taken$.addListener({ next: cropper => values.push(cropper), complete: () => completions++ });

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    const firstCropper = croppers[0];
    listen(first);
    listen(mounted);
    assert.deepEqual(first, [firstCropper]);
    assert.deepEqual(mounted, [firstCropper]);

    unmountImage(sinks);
    assert.equal(firstCropper.destroyed, true);
    listen(unmounted);
    assert.deepEqual(unmounted, []);
    assert.equal(completions, 0);

    mountImage(sinks, {});
    const secondCropper = croppers[1];
    assert.deepEqual(first, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
    assert.equal(completions, 3);
});

test("resets take and drop counts after unsubscribing from both streams", async () => {
    const { props$, sinks, croppers } = setup();
    const taken$ = sinks.cropper$.take(2);
    const dropped$ = sinks.cropper$.drop(1);
    const taken = [];
    const dropped = [];
    let completions = 0;
    const listenTake = () => taken$.subscribe({ next: cropper => taken.push(cropper), complete: () => completions++ });
    const listenDrop = () => dropped$.subscribe({ next: cropper => dropped.push(cropper) });
    const takeSubscription = listenTake();
    const dropSubscription = listenDrop();

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    assert.deepEqual(taken, [croppers[0]]);
    assert.deepEqual(dropped, []);
    takeSubscription.unsubscribe();
    dropSubscription.unsubscribe();
    // xstream stops the outer stream and its producer on successive ticks.
    await setTimeout(0);
    await setTimeout(0);
    unmountImage(sinks);

    listenTake();
    listenDrop();
    mountImage(sinks, {});
    assert.deepEqual(taken, [croppers[0], croppers[1]]);
    assert.deepEqual(dropped, []);
    assert.equal(completions, 0);

    unmountImage(sinks);
    mountImage(sinks, {});
    assert.deepEqual(taken, croppers);
    assert.deepEqual(dropped, [croppers[2]]);
    assert.equal(completions, 1);
    sinks.dispose();
});

test("drops only live croppers and clears remembered replay on unmount", () => {
    const { props$, sinks, croppers } = setup();
    const remembered$ = sinks.cropper$.drop(1).remember();
    const listen = () => {
        const values = [];
        remembered$.addListener({ next: cropper => values.push(cropper) });
        return values;
    };

    const first = listen();
    props$.shamefullySendNext({});
    mountImage(sinks, {});
    assert.deepEqual(first, []);
    unmountImage(sinks);

    mountImage(sinks, {});
    const secondCropper = croppers[1];
    assert.deepEqual(first, [secondCropper]);
    assert.deepEqual(listen(), [secondCropper]);

    unmountImage(sinks);
    assert.equal(secondCropper.destroyed, true);
    const unmounted = listen();
    assert.deepEqual(unmounted, []);

    mountImage(sinks, {});
    const thirdCropper = croppers[2];
    assert.deepEqual(first, [secondCropper, thirdCropper]);
    assert.deepEqual(unmounted, [thirdCropper]);
    sinks.dispose();
});

test("replays the current cropper to operators added to an active drop stream", () => {
    const { props$, sinks, croppers } = setup();
    const dropped$ = sinks.cropper$.drop(1);
    const listen = stream => {
        const values = [];
        stream.addListener({ next: cropper => values.push(cropper) });
        return values;
    };
    const listenLate = () =>
        [dropped$, dropped$.map(cropper => cropper), dropped$.filter(() => true), dropped$.remember()].map(listen);

    assert.equal(dropped$.constructor, Stream);
    const first = listen(dropped$);
    props$.shamefullySendNext({});
    mountImage(sinks, {});
    unmountImage(sinks);
    assert.deepEqual(first, []);

    mountImage(sinks, {});
    const mounted = [first, ...listenLate()];
    mounted.forEach(values => {
        assert.equal(values.length, 1);
        assert.equal(values[0], croppers[1]);
    });

    unmountImage(sinks);
    assert.equal(croppers[1].destroyed, true);
    const unmounted = listenLate();
    unmounted.forEach(values => assert.deepEqual(values, []));

    mountImage(sinks, {});
    mounted.forEach(values => assert.deepEqual(values, [croppers[1], croppers[2]]));
    unmounted.forEach(values => assert.deepEqual(values, [croppers[2]]));
    sinks.dispose();
});

test("replays a cropper before the stop signal only while mounted", () => {
    const { props$, sinks, croppers } = setup();
    const stop$ = Stream.create();
    const untilStop$ = sinks.cropper$.endWhen(stop$);
    const first = [];
    const mounted = [];
    const unmounted = [];
    let completions = 0;
    const listen = values =>
        untilStop$.addListener({ next: cropper => values.push(cropper), complete: () => completions++ });

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    const firstCropper = croppers[0];
    listen(first);
    listen(mounted);
    assert.deepEqual(first, [firstCropper]);
    assert.deepEqual(mounted, [firstCropper]);

    unmountImage(sinks);
    assert.equal(firstCropper.destroyed, true);
    listen(unmounted);
    assert.deepEqual(unmounted, []);

    mountImage(sinks, {});
    const secondCropper = croppers[1];
    assert.deepEqual(first, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
    assert.equal(completions, 0);

    stop$.shamefullySendNext();
    assert.equal(completions, 3);
    mountImage(sinks, {});
    assert.deepEqual(first, [firstCropper, secondCropper]);
    assert.deepEqual(mounted, [firstCropper, secondCropper]);
    assert.deepEqual(unmounted, [secondCropper]);
});

test("stops mount delivery when the first listener synchronously completes the stream", () => {
    const { props$, sinks } = setup();
    const stop$ = Stream.create();
    const untilStop$ = sinks.cropper$.endWhen(stop$);
    const events = [];
    untilStop$.addListener({
        next: () => {
            events.push("A next");
            stop$.shamefullySendNext();
        },
        complete: () => events.push("A complete")
    });
    untilStop$.addListener({
        next: () => events.push("B next"),
        complete: () => events.push("B complete")
    });

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    assert.deepEqual(events, ["A next", "A complete", "B complete"]);
    sinks.dispose();
});

test("rebinds the cropper and its events when the image is remounted", async () => {
    const { image$, props$, sinks, croppers } = setup();
    const subscriptions = ["crop", "cropEnd", "cropMove", "cropStart", "zoom"].map(name => {
        const events = [];
        sinks[`${name}$`].addListener({ next: event => events.push(event) });
        return { callback: name.toLowerCase(), events };
    });

    const firstImage = {};
    const secondImage = {};
    props$.shamefullySendNext({ aspectRatio: 1 });
    mountImage(sinks, firstImage);
    const firstCropper = croppers.at(-1);
    image$.shamefullySendNext("/first.png");
    await Promise.resolve();

    unmountImage(sinks);
    assert.equal(firstCropper.destroyed, true);
    assert.deepEqual(croppers, [firstCropper]);
    image$.shamefullySendNext("/hidden.png");

    mountImage(sinks, secondImage);
    const secondCropper = croppers.at(-1);
    assert.notEqual(secondCropper, firstCropper);
    assert.deepEqual(croppers, [firstCropper, secondCropper]);
    assert.equal(secondImage.src, "/hidden.png");
    image$.shamefullySendNext("/hidden.png");
    await Promise.resolve();
    assert.deepEqual(secondCropper.replacements, []);
    image$.shamefullySendNext("/second.png");
    await Promise.resolve();
    assert.equal(firstImage.src, "/first.png");
    assert.equal(secondImage.src, "/second.png");

    subscriptions.forEach(({ callback, events }) => {
        const event = { type: callback };
        firstCropper.options[callback]({ type: callback });
        secondCropper.options[callback](event);
        assert.equal(events.length, 1, callback);
        assert.strictEqual(events[0], event);
    });
});

test("only recreates the cropper when the selected element changes", () => {
    const { props$, sinks, croppers } = setup();
    const firstImage = {};
    const secondImage = {};
    mountImage(sinks, firstImage);
    props$.shamefullySendNext({ aspectRatio: 1 });
    const firstCropper = croppers.at(-1);
    assert.equal(firstCropper.options.aspectRatio, 1);

    mountImage(sinks, firstImage);
    props$.shamefullySendNext({ aspectRatio: 2 });
    assert.deepEqual(croppers, [firstCropper]);
    assert.equal(firstCropper.destroyed, undefined);

    mountImage(sinks, secondImage);
    assert.equal(firstCropper.destroyed, true);
    assert.equal(croppers.at(-1).element, secondImage);
    assert.equal(croppers.at(-1).options.aspectRatio, 2);
});

test("waits for a URL across element changes before applying the first saved crop", () => {
    const { image$, props$, sinks, croppers } = setup();
    const savedCrop = { x: 20, y: 30, width: 100, height: 80 };
    const firstImage = {};
    const secondImage = {};
    props$.shamefullySendNext({ data: savedCrop });
    mountImage(sinks, firstImage);
    props$.shamefullySendNext({ aspectRatio: 2 });
    unmountImage(sinks);
    mountImage(sinks, secondImage);
    assert.deepEqual(croppers, []);

    image$.shamefullySendNext("/first.png");
    assert.equal(firstImage.src, undefined);
    assert.equal(secondImage.src, "/first.png");
    assert.deepEqual(croppers[0].options.data, savedCrop);

    mountImage(sinks, {});
    assert.equal(croppers[0].destroyed, true);
    assert.equal(croppers[1].options.aspectRatio, 2);
});

test("clears the previous cropper while a replacement element waits for a saved crop URL", async t => {
    const export$ = Stream.create();
    const { image$, props$, sinks, croppers } = setup(export$);
    t.after(sinks.dispose);
    const results = [];
    sinks.exportResult$.addListener({ next: result => results.push(result) });
    props$.shamefullySendNext({});
    mountImage(sinks, {});
    const [previous] = croppers;
    previous.getCanvasData = t.mock.fn();

    const replacement = {};
    const data = { x: 20, y: 30, width: 100, height: 80 };
    props$.shamefullySendNext({ data });
    mountImage(sinks, replacement);
    const waiting = [];
    sinks.cropper$.addListener({ next: cropper => waiting.push(cropper) });
    export$.shamefullySendNext(null);
    await setImmediate();

    assert.equal(previous.destroyed, true);
    assert.equal(previous.getCanvasData.mock.callCount(), 0);
    assert.deepEqual(results, [{ ok: false, reason: "not-ready" }]);
    assert.deepEqual(croppers, [previous]);
    assert.deepEqual(waiting, []);

    image$.shamefullySendNext("/first.png");
    assert.deepEqual(waiting, [croppers[1]]);
    assert.equal(croppers[1].element, replacement);
    assert.equal(replacement.src, "/first.png");
    assert.deepEqual(croppers[1].options.data, data);
});

test("uses a null first props emission and resets options on a later mount", () => {
    const { props$, sinks, croppers } = setup();
    props$.shamefullySendNext(null);
    props$.shamefullySendNext({ aspectRatio: 2 });

    mountImage(sinks, {});
    assert.equal(croppers.at(-1).options.aspectRatio, undefined);
    mountImage(sinks, {});
    assert.equal(croppers.at(-1).options.aspectRatio, 2);

    props$.shamefullySendNext(undefined);
    mountImage(sinks, {});
    assert.equal(croppers.at(-1).options.aspectRatio, undefined);
});

for (const [description, latestProps] of [
    ["updated saved crop data", { data: { x: 20 } }],
    ["defaults after null props", null]
]) {
    test(`uses ${description} when a deferred remount receives its first URL`, t => {
        const { image$, props$, sinks, croppers } = setup();
        t.after(() => sinks.dispose());
        props$.shamefullySendNext({});
        mountImage(sinks, {});
        unmountImage(sinks);

        const secondImage = {};
        props$.shamefullySendNext({ data: { x: 10 }, aspectRatio: 2 });
        mountImage(sinks, secondImage);
        props$.shamefullySendNext(latestProps);
        assert.equal(croppers.length, 1);

        image$.shamefullySendNext("/first.png");
        assert.equal(croppers.length, 2);
        assert.equal(croppers[1].element, secondImage);
        assert.equal(secondImage.src, "/first.png");
        assert.deepEqual(croppers[1].options.data, latestProps?.data);
        assert.equal(croppers[1].options.aspectRatio, undefined);
    });
}

test("exports from the current cropper after remounting", async () => {
    const export$ = Stream.never();
    const { props$, sinks, croppers } = setup(export$);
    const results = [];
    const blob = new Blob(["current"], { type: "image/png" });
    sinks.exportResult$.addListener({ next: result => results.push(result) });

    props$.shamefullySendNext({});
    mountImage(sinks, {});
    const firstCropper = croppers.at(-1);
    firstCropper.getCanvasData = () => assert.fail("The previous cropper was used");
    unmountImage(sinks);
    export$.shamefullySendNext(null);

    mountImage(sinks, {});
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
    const { image$, props$, sinks, croppers } = setup();
    let replacements = 0;
    props$.shamefullySendNext({
        error() {
            image$.shamefullySendNext("/fallback.png");
        }
    });
    mountImage(sinks, {});
    const firstCropper = croppers.at(-1);
    firstCropper.replace = () => replacements++;
    firstCropper.options.error({ type: "error" });

    const secondImage = {};
    mountImage(sinks, secondImage);
    await setImmediate();

    assert.equal(firstCropper.destroyed, true);
    assert.equal(replacements, 0);
    assert.equal(secondImage.src, "/fallback.png");
});
